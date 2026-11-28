/** @jsxImportSource @linxiraos/pi-tui */
/**
 * `startHost` in a plain Zeta Terminal pane (`TERM_PROGRAM=waveterm`): the
 * program sends its TSP `hello` with the startup probes, a host that answers
 * gets a native surface (`o` + `f`), and a host that stays silent, answers
 * another version or misses `HELLO_TIMEOUT_MS` leaves the program on terminal
 * rows.
 */
import { afterEach, describe, expect, it } from "bun:test";
import { createSurface, type Host, nativeRendering, startHost, type Surface } from "@linxiraos/pi-tui";
import type { TspFrame, TspOpen, TspQuery } from "@linxiraos/pi-wire";
import { HELLO_TIMEOUT_MS } from "@linxiraos/pi-tui/native/connection";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";
import { FakeZetaHost, ZETA_ACK, ZETA_FRAME, ZETA_HELLO_QUERY, ZETA_HELLO_REPLY, ZETA_OPEN } from "./fake-zeta-host";

const ZETA_ENV = { TERM_PROGRAM: "waveterm", ZETA_TSP: "1" };
const running: { host: Host; surface: Surface }[] = [];

afterEach(async () => {
	for (const entry of running.splice(0)) {
		await entry.host.stop();
		entry.surface.dispose();
	}
});

interface StartOptions {
	readonly env?: Record<string, string>;
	readonly answerHello?: boolean;
	readonly answerDa1?: boolean;
	readonly version?: number;
	readonly cols?: number;
}

/** A host on in-memory streams, with the fake Zeta Terminal answering from its side. */
async function start(options: StartOptions = {}) {
	const terminal = new FakeZetaHost({
		...(options.answerHello === undefined ? {} : { answerHello: options.answerHello }),
		...(options.answerDa1 === undefined ? {} : { answerDa1: options.answerDa1 }),
		...(options.version === undefined ? {} : { version: options.version }),
		...(options.cols === undefined ? {} : { cols: options.cols }),
	});
	const surface = createSurface(() => ({ main: <text>hello there</text> }));
	const host = await startHost({
		surface,
		theme: () => loadThemeSync("dark"),
		driver: {
			env: options.env ?? ZETA_ENV,
			platform: "darwin",
			conpty: false,
			tmux: () => null,
			probeTimeoutMs: 50,
			sink: { write: terminal.write, flush: terminal.flush },
			stdin: terminal.stdin,
			stdout: terminal.stdout,
			events: terminal.events,
		},
	});
	running.push({ host, surface });
	return { host, terminal, surface };
}

describe("TSP handshake in a plain Zeta Terminal pane", () => {
	it("sends hello, answers a valid reply, and opens the surface natively", async () => {
		const h = await start({ cols: 120 });

		const query = h.terminal.sent("q")[0] as TspQuery;
		expect(query).toMatchObject({ q: "hello", v: [1], app: "zetacode" });
		expect(h.terminal.da1).toBeGreaterThan(0);
		expect(h.host.native).toBe(true);
		expect(nativeRendering()).toBe(true);

		const open = (h.terminal.sent("o") as TspOpen[])[0]!;
		expect(open).toMatchObject({ mode: "inline" });
		expect(typeof open.id).toBe("string");

		await Bun.sleep(10);
		const first = (h.terminal.sent("f") as TspFrame[])[0]!;
		expect(first.sf).toBe(open.id);
		expect(first.s).toBe(1);
		expect(first.ops.length).toBeGreaterThan(0);
		// Native rows carry no terminal-rendered copy of the surface.
		expect(h.terminal.rows()).not.toContain("hello there");
	});

	it("falls back to terminal rows when the host never answers hello", async () => {
		const h = await start({ answerHello: false, answerDa1: true });

		expect(h.terminal.sent("q")[0]).toMatchObject({ q: "hello" });
		expect(h.terminal.da1).toBeGreaterThan(0);
		expect(h.host.native).toBe(false);
		expect(nativeRendering()).toBe(false);
		expect(h.terminal.sent("o")).toEqual([]);
		await Bun.sleep(40);
		expect(h.terminal.rows()).toContain("hello there");
	});

	it("falls back to terminal rows when the host answers another TSP version", async () => {
		const h = await start({ version: 2 });

		expect(h.host.native).toBe(false);
		expect(h.terminal.sent("o")).toEqual([]);
		await Bun.sleep(40);
		expect(h.terminal.rows()).toContain("hello there");
	});

	it("falls back to terminal rows when no reply arrives within HELLO_TIMEOUT_MS", async () => {
		const started = performance.now();
		const h = await start({ answerHello: false, answerDa1: false });
		const elapsed = performance.now() - started;

		expect(elapsed).toBeGreaterThanOrEqual(HELLO_TIMEOUT_MS - 25);
		expect(h.host.native).toBe(false);
		expect(h.terminal.sent("o")).toEqual([]);
		await Bun.sleep(40);
		expect(h.terminal.rows()).toContain("hello there");
	});
});

describe("Zeta Terminal host fixture bytes", () => {
	it("documents the exact APC sequences a host must parse", () => {
		expect(ZETA_HELLO_QUERY).toBe(
			'\x1b_tsp;q;{"q":"hello","v":[1],"app":"zetacode","features":["edit","undo","send"]}\x1b\\',
		);
		expect(ZETA_HELLO_REPLY.startsWith('\x1b_tsp;r;{"r":"hello","v":1,"term":"zeta","kinds":[')).toBe(true);
		expect(
			ZETA_HELLO_REPLY.endsWith(
				'"features":[],"apc":65536,"credits":2,"cols":80,"dark":true,"reduceMotion":false}\x1b\\',
			),
		).toBe(true);
		expect(ZETA_OPEN).toBe('\x1b_tsp;o;{"id":"s:fixture","mode":"inline"}\x1b\\');
		expect(ZETA_FRAME.startsWith('\x1b_tsp;f;{"sf":"s:fixture","s":0,"ops":[["add","main","s:fixture",null,')).toBe(
			true,
		);
		expect(ZETA_ACK).toBe('\x1b_tsp;e;{"ev":"ack","sf":"s:fixture","s":0}\x1b\\');
	});
});
