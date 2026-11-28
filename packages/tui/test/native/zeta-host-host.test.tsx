/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The byte contract between a real zetacode guest (`startHost`) and the real
 * Zeta Terminal host (`TspHost`): hello, native open/frame, ack, resize,
 * theme/motion/visibility events and close, over one in-memory pty. The guest
 * is the production `TspConnection`/`NativeBackend`; the terminal is the
 * production TSP host the Zeta Terminal renderer mounts.
 */
import { afterEach, describe, expect, it } from "bun:test";
import { createSurface, type Host, startHost, type Surface } from "@linxiraos/pi-tui";
import { encodeTsp } from "@linxiraos/pi-tui/native/apc";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";
import type { TspEvent, TspFrame, TspOpen, TspQuery, TspReply } from "@linxiraos/pi-wire";
import { TspHost } from "../../../../terminal/frontend/app/view/term/tsp/host";
import { TspStreamParser, type RawTspMessage } from "../../../../terminal/frontend/app/view/term/tsp/protocol";
import { FakeZetaHost } from "./fake-zeta-host";

const running: { host: Host; surface: Surface }[] = [];
const hosts: TspHost[] = [];

afterEach(async () => {
	for (const entry of running.splice(0)) {
		await entry.host.stop();
		entry.surface.dispose();
	}
	for (const host of hosts.splice(0)) host.dispose();
});

function decodeSent(sent: readonly string[]): RawTspMessage[] {
	const parser = new TspStreamParser();
	const messages: RawTspMessage[] = [];
	// Replies use the ConPTY-safe OSC framing in this test; normalize to APC for
	// the host's own stream parser, which is what the guest does internally.
	const normalize = (chunk: string): string => chunk.split("\x1b]877;tsp;").join("\x1b_tsp;");
	for (const chunk of sent) messages.push(...parser.accept(normalize(chunk)).messages);
	return messages;
}

async function start() {
	const sent: string[] = [];
	const zeta = new TspHost({
		send: data => {
			sent.push(data);
			terminal.feed(data);
		},
		cols: () => 80,
		dark: true,
		reduceMotion: false,
		visible: true,
		activationTimeoutMs: 1000,
		// The Windows path: replies travel as OSC 877, which the guest decoder reads.
		replyFraming: "osc",
	});
	hosts.push(zeta);
	const terminal = new FakeZetaHost({
		answerHello: false,
		autoAck: false,
		cols: 80,
		onMessage: message => {
			zeta.accept(encodeTsp(message.verb as Parameters<typeof encodeTsp>[0], message.body, message.params));
		},
	});
	const surface = createSurface(() => ({ main: <text>hello there</text> }));
	const guest = await startHost({
		surface,
		theme: () => loadThemeSync("dark"),
		driver: {
			env: { TERM_PROGRAM: "waveterm" },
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
	running.push({ host: guest, surface });
	return { zeta, guest, terminal, sent };
}

function events(sent: readonly string[]): TspEvent[] {
	return decodeSent(sent)
		.filter(message => message.verb === "e")
		.map(message => JSON.parse(message.body) as TspEvent);
}

describe("zetacode guest ↔ Zeta Terminal host", () => {
	it("answers hello, applies the first frame, acknowledges it, and reports live state", async () => {
		const { zeta, guest, terminal, sent } = await start();

		expect(terminal.sent("q")[0]).toMatchObject({ q: "hello", app: "zetacode" });
		const reply = decodeSent(sent).find(message => message.verb === "r");
		expect(reply).toBeDefined();
		expect(JSON.parse(reply!.body) as TspReply).toMatchObject({ r: "hello", v: 1, term: "zeta" });
		expect(zeta.getSnapshot()).toMatchObject({ helloSeen: true, active: true });

		const opens = terminal.sent("o") as TspOpen[];
		const frames = terminal.sent("f") as TspFrame[];
		expect(opens[0]).toMatchObject({ mode: "inline" });
		expect(frames[0]?.sf).toBe(opens[0]!.id);
		expect(frames[0]!.ops.length).toBeGreaterThan(0);

		const active = zeta.getSnapshot().surfaces.find(surface => surface.id === opens[0]!.id)!;
		expect(active.nodes.size).toBeGreaterThan(1);
		expect(guest.native).toBe(true);
		// The frame was acknowledged, so the guest's credit was returned.
		expect(events(sent).some(event => event.ev === "ack" && event.sf === opens[0]!.id)).toBe(true);
	});

	it("forwards resize, theme, motion and visibility changes as events", async () => {
		const { zeta, sent } = await start();
		zeta.resize(120);
		zeta.setTheme(false);
		zeta.setReduceMotion(true);
		zeta.setVisible(false);
		const reported = events(sent);
		expect(reported).toContainEqual(expect.objectContaining({ ev: "resize", cols: 120 }));
		expect(reported).toContainEqual(expect.objectContaining({ ev: "theme", dark: false }));
		expect(reported).toContainEqual(expect.objectContaining({ ev: "motion", reduce: true }));
		expect(reported).toContainEqual(expect.objectContaining({ ev: "visible", visible: false }));
	});

	it("returns the viewport to ANSI after the guest closes", async () => {
		const { zeta, guest } = await start();
		expect(zeta.getSnapshot().active).toBe(true);
		await guest.stop();
		expect(zeta.getSnapshot().active).toBe(false);
		expect(zeta.getSnapshot().disposed).toBe(false);
	});
});
