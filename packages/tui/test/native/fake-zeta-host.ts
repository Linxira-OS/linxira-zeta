/**
 * A deterministic Zeta Terminal host for `startHost` integration tests, and
 * the exact TSP bytes a future Zeta Terminal host must understand.
 *
 * TSP travels in-band as APC strings on the pty:
 *
 *     ESC _ tsp ; <verb> [; <key>=<value>]* ; <body> ESC \
 *
 * Handshake and first surface, byte for byte (the body is UTF-8 JSON):
 *
 *     program → terminal  q  ESC _ tsp;q;{"q":"hello","v":[1],"app":"zetacode","features":["edit","undo","send"]} ESC \
 *     terminal → program  r  ESC _ tsp;r;{"r":"hello","v":1,"term":"zeta","kinds":[...],"features":[],"apc":65536,"credits":2,"cols":80,"dark":true,"reduceMotion":false} ESC \
 *     program → terminal  o  ESC _ tsp;o;{"id":"s:1","mode":"inline"} ESC \
 *     program → terminal  f  ESC _ tsp;f;{"sf":"s:1","s":0,"ops":[...]} ESC \
 *     terminal → program  e  ESC _ tsp;e;{"ev":"ack","sf":"s:1","s":0} ESC \
 *
 * The real `kinds` list is `TSP_KINDS`; a host may advertise any subset it
 * draws. zetacode passes its own version, so its real query also carries
 * `"ver":"<program version>"`; a host ignores fields it does not know. The
 * exported `ZETA_*` strings are complete messages a host parser can be driven
 * with without running a program:
 *
 *     ZETA_HELLO_QUERY  →  ZETA_HELLO_REPLY
 *     ZETA_OPEN         →  ZETA_FRAME
 *     ZETA_FRAME        →  ZETA_ACK
 *
 * The `FakeZetaHost` class below plays the terminal side for `startHost`: it
 * parses the program's APC strings, answers `q hello`, acknowledges frames and
 * answers the driver's startup DA1 probes. Inputs go back through
 * {@link FakeZetaHost.feed} / {@link FakeZetaHost.reply}.
 */
import { TSP_KINDS, type TspEvent } from "@linxiraos/pi-wire";
import { encodeHelloQuery, encodeTspJson, parseTspApc, TspChunkReader } from "@linxiraos/pi-tui/native/apc";

/** The program's default `hello` query, as written to the pty. */
export const ZETA_HELLO_QUERY = encodeHelloQuery();

/** The Zeta Terminal `hello` reply body. */
export const ZETA_HELLO = {
	r: "hello",
	v: 1,
	term: "zeta",
	kinds: TSP_KINDS,
	features: [] as const,
	apc: 65_536,
	credits: 2,
	cols: 80,
	dark: true,
	reduceMotion: false,
} as const;

/** A complete `r hello` reply, as read from the pty's input side. */
export const ZETA_HELLO_REPLY = encodeTspJson("r", ZETA_HELLO);

/** A complete `o` open for the fixture surface. */
export const ZETA_OPEN = encodeTspJson("o", { id: "s:fixture", mode: "inline" });

/** A complete frame that adds the fixture surface's `main` region. */
export const ZETA_FRAME = encodeTspJson("f", {
	sf: "s:fixture",
	s: 0,
	ops: [["add", "main", "s:fixture", null, { id: "main", k: "col", c: [] }]],
});

/** The acknowledgement Zeta Terminal sends for {@link ZETA_FRAME}. */
export const ZETA_ACK = encodeTspJson("e", { ev: "ack", sf: "s:fixture", s: 0 });

type Listener = (...args: never[]) => void;

/** A minimal event source with the `on`/`off` shape the process driver needs. */
class Emitter {
	readonly #listeners = new Map<string, Set<Listener>>();

	on(event: string, listener: Listener): this {
		let set = this.#listeners.get(event);
		if (!set) {
			set = new Set();
			this.#listeners.set(event, set);
		}
		set.add(listener);
		return this;
	}

	off(event: string, listener: Listener): this {
		this.#listeners.get(event)?.delete(listener);
		return this;
	}

	emit(event: string, ...args: unknown[]): void {
		for (const listener of this.#listeners.get(event) ?? []) (listener as (...values: unknown[]) => void)(...args);
	}
}

/** The pty's input side (`process.stdin`): tests feed terminal replies here. */
export class FakeHostStdin extends Emitter {
	readonly isTTY = true;
	isRaw = false;

	setRawMode(mode: boolean): this {
		this.isRaw = mode;
		return this;
	}

	resume(): this {
		return this;
	}

	pause(): this {
		return this;
	}
}

/** The pty's output side (`process.stdout`): the host reads geometry and resize events here. */
export class FakeHostStdout extends Emitter {
	columns: number;
	rows = 10;

	constructor(columns?: number) {
		super();
		this.columns = columns ?? 80;
	}
}

/** Process-level events (`SIGWINCH`, `exit`). */
export class FakeHostEvents extends Emitter {}

/** A message the program wrote, chunks joined. */
export interface ReceivedTspMessage {
	readonly verb: string;
	readonly params: Readonly<Record<string, string>>;
	readonly body: string;
}

export interface FakeZetaHostOptions {
	/** Answer `q hello` (default true). */
	readonly answerHello?: boolean;
	/** Protocol version in the `hello` reply; default 1. */
	readonly version?: number;
	/** Answer the driver's DA1 (`ESC[c`) startup probes (default true). */
	readonly answerDa1?: boolean;
	/** Acknowledge frames as they arrive (default true). */
	readonly autoAck?: boolean;
	readonly cols?: number;
	readonly kinds?: readonly string[];
	readonly term?: string;
	/** Observes every decoded program message (the real host's parser sits here). */
	readonly onMessage?: (message: ReceivedTspMessage) => void;
}

const DA1_QUERY = "\x1b[c";
const DA1_REPLY = "\x1b[?62c";
const APC_START = "\x1b_tsp;";
const APC_END = "\x1b\\";

/** A fake Zeta Terminal on in-memory streams, driven by a real `startHost`. */
export class FakeZetaHost {
	readonly stdin: FakeHostStdin;
	readonly stdout: FakeHostStdout;
	readonly events = new FakeHostEvents();
	readonly options: FakeZetaHostOptions;
	/** Every write the program made, in order. */
	readonly writes: string[] = [];
	/** Every complete TSP message the program wrote. */
	readonly messages: ReceivedTspMessage[] = [];
	/** DA1 startup probes seen. */
	da1 = 0;
	readonly #reader = new TspChunkReader();
	#buffer = "";
	#draining = false;

	constructor(options: FakeZetaHostOptions = {}) {
		this.options = options;
		this.stdin = new FakeHostStdin();
		this.stdout = new FakeHostStdout(options.cols);
	}

	/** The driver sink: appends program output and answers what the test host answers. */
	readonly write = (data: string): void => {
		this.writes.push(data);
		this.#buffer += data;
		this.#drain();
	};

	/** The driver sink's flush. */
	readonly flush = (): Promise<void> => Promise.resolve();

	/** Queue one terminal → program chunk (usually a reply or event). */
	feed(data: string): void {
		this.stdin.emit("data", Buffer.from(data));
	}

	/** Send an `r` reply. */
	reply(value: unknown): void {
		this.feed(encodeTspJson("r", value));
	}

	/** Send an `e` event. */
	event(event: TspEvent): void {
		this.feed(encodeTspJson("e", event));
	}

	/** Messages of `verb`, bodies JSON-decoded (blob bodies stay base64). */
	sent(verb: string): unknown[] {
		return this.messages
			.filter(message => message.verb === verb)
			.map(message => {
				if (verb === "b") return message.body;
				return JSON.parse(message.body) as unknown;
			});
	}

	/** The program's output with APC strings removed: what a terminal would draw as rows. */
	rows(): string {
		return this.writes.join("").replace(/\x1b_[\s\S]*?\x1b\\/g, "");
	}

	/** Parse everything received so far; reentrant writes are appended and handled by the outer loop. */
	#drain(): void {
		if (this.#draining) return;
		this.#draining = true;
		try {
			for (;;) {
				const apcAt = this.#buffer.indexOf(APC_START);
				const da1At = this.#buffer.indexOf(DA1_QUERY);
				if (apcAt === -1 && da1At === -1) break;
				if (apcAt !== -1 && (da1At === -1 || apcAt < da1At)) {
					const end = this.#buffer.indexOf(APC_END, apcAt + APC_START.length);
					if (end === -1) break;
					const sequence = this.#buffer.slice(apcAt, end + APC_END.length);
					this.#buffer = this.#buffer.slice(end + APC_END.length);
					this.#receive(sequence);
				} else {
					this.#buffer = this.#buffer.slice(da1At + DA1_QUERY.length);
					this.da1++;
					if (this.options.answerDa1 !== false) this.feed(DA1_REPLY);
				}
			}
		} finally {
			this.#draining = false;
		}
	}

	#receive(sequence: string): void {
		const raw = parseTspApc(sequence);
		if (!raw) return;
		const message = this.#reader.feed(raw);
		if (!message) return;
		this.messages.push(message);
		this.options.onMessage?.(message);
		switch (message.verb) {
			case "q": {
				const query = JSON.parse(message.body) as { q?: unknown };
				if (query.q === "hello" && this.options.answerHello !== false) this.reply(this.#hello());
				return;
			}
			case "f": {
				if (this.options.autoAck === false) return;
				const frame = JSON.parse(message.body) as { sf: string; s: number };
				this.event({ ev: "ack", sf: frame.sf, s: frame.s });
				return;
			}
		}
	}

	#hello(): {
		readonly r: "hello";
		readonly v: number;
		readonly term: string;
		readonly kinds: readonly string[];
		readonly features: readonly string[];
		readonly apc: number;
		readonly credits: number;
		readonly cols: number;
		readonly dark: boolean;
		readonly reduceMotion: boolean;
	} {
		return {
			r: "hello",
			v: this.options.version ?? 1,
			term: this.options.term ?? "zeta",
			kinds: this.options.kinds ?? TSP_KINDS,
			features: [],
			apc: 65_536,
			credits: 2,
			cols: this.options.cols ?? 80,
			dark: true,
			reduceMotion: false,
		};
	}
}
