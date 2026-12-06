// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

// Contract test: the external @linxiraos/tsp SDK (guest side) talks to TspHost (terminal side).
// Set TSP_SDK_DIR to the SDK's typescript/ directory; without it the suite is skipped.
// Only src/wire.ts and src/input.ts are loaded: index.ts pulls session.ts (node:child_process).

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { SURFACE_INPUT_FEATURE, TspHost, type TspHostOptions } from "./host";
import { TSP_KINDS, TSP_MAX_BLOB_BYTES, TSP_VERSION } from "./protocol";

// Local views of the SDK surface this test touches. The SDK lives outside the repo, so its
// types cannot be imported; these pin the shape and the dynamic imports are cast to them.
interface SdkReply {
	readonly r: string;
	readonly v?: number;
	readonly term?: string;
	readonly have?: readonly string[];
}

interface SdkEvent {
	readonly ev: string;
}

type SdkInputItem =
	| { readonly type: "keys"; readonly bytes: Uint8Array }
	| { readonly type: "reply"; readonly reply: SdkReply }
	| { readonly type: "event"; readonly event: SdkEvent }
	| { readonly type: "da1" };

interface SdkBlob {
	readonly id: string;
	readonly bytes: Uint8Array;
}

interface SdkWire {
	readonly KINDS: readonly string[];
	readonly TERMINAL_FEATURES: readonly string[];
	encodeJson(message: { verb: string; body: unknown }): Uint8Array;
	encodeBlob(bytes: Uint8Array, mime?: string): SdkBlob;
	decodeEvent(raw: Record<string, unknown>): { readonly ev: string };
}

interface SdkInput {
	InputParser: new () => { feed(data: Uint8Array): SdkInputItem[] };
}

const sdkDir = process.env.TSP_SDK_DIR ?? "";
const wirePath = sdkDir ? resolve(sdkDir, "src", "wire.ts") : "";
const inputPath = sdkDir ? resolve(sdkDir, "src", "input.ts") : "";
const available = wirePath !== "" && existsSync(wirePath) && existsSync(inputPath);

// Vite serves files outside the project root under /@fs/; a bare C:/ path or a file:// URL is
// resolved against the root and fails to load.
const wireId = `/@fs/${wirePath.replace(/\\/g, "/")}`;
const inputId = `/@fs/${inputPath.replace(/\\/g, "/")}`;

let wire: SdkWire;
let input: SdkInput;
const hosts: TspHost[] = [];

function link(options: Partial<TspHostOptions> = {}) {
	const sent: string[] = [];
	const host = new TspHost({
		send: data => sent.push(data),
		cols: 100,
		dark: true,
		reduceMotion: false,
		activationTimeoutMs: 1000,
		...options,
	});
	hosts.push(host);
	const parser = new input.InputParser();
	const encoder = new TextEncoder();
	return {
		host,
		say(verb: string, body: unknown): void {
			host.accept(wire.encodeJson({ verb, body }));
		},
		/** Pass the console's reconstructed bytes through the SDK parser. */
		hear(): SdkInputItem[] {
			const bytes = encoder.encode(sent.splice(0).join("").split("\x1b[0;0;27;1;0;1_").join("\x1b"));
			return parser.feed(bytes);
		},
	};
}

function replyOf(items: readonly SdkInputItem[], r: string): SdkReply | undefined {
	for (const item of items) {
		if (item.type === "reply" && item.reply.r === r) return item.reply;
	}
	return undefined;
}

describe.skipIf(!available)("TSP SDK <-> TspHost contract", () => {
	beforeAll(async () => {
		// The import is untyped because the path is dynamic; SdkWire/SdkInput pin the shape used here.
		wire = (await import(/* @vite-ignore */ wireId)) as SdkWire;
		input = (await import(/* @vite-ignore */ inputId)) as SdkInput;
	});

	afterEach(() => {
		for (const host of hosts.splice(0)) host.dispose();
	});

	it("answers the SDK hello and covers every SDK kind", () => {
		const t = link();
		t.say("q", { q: "hello", v: [1], app: "contract" });
		const hello = replyOf(t.hear(), "hello");
		expect(hello).toBeDefined();
		expect(hello?.v).toBe(TSP_VERSION);
		expect(hello?.term).toBe("zeta");
		const missing = wire.KINDS.filter(kind => !(TSP_KINDS as readonly string[]).includes(kind));
		expect(missing).toEqual([]);
	});

	it("opens a surface, applies a frame and a stylesheet without protocol errors", () => {
		const t = link();
		t.say("q", { q: "hello", v: [1] });
		t.hear();
		t.say("o", { id: "s1", mode: "screen", title: "contract", font: "sans", closable: true });
		t.say("f", {
			sf: "s1",
			s: 1,
			ops: [["add", "n1", "s1", null, { id: "n1", k: "text", p: { text: "hi" } }]],
		});
		t.say("s", { sf: "s1", name: "theme", css: ".x{color:red}" });

		const surface = t.host.getSnapshot().surfaces[0]!;
		expect(surface.id).toBe("s1");
		expect(surface.font).toBe("sans");
		expect(surface.nodes.get("n1")?.p.text).toBe("hi");
		expect(surface.styles?.get("theme")).toBe(".x{color:red}");

		const seen = t.hear().flatMap(item => (item.type === "event" ? [item.event] : []));
		expect(seen.filter(e => e.ev === "error" || e.ev === "unknown")).toEqual([]);

		t.say("s", { sf: "s1", name: "theme" });
		expect(t.host.getSnapshot().surfaces[0]?.styles?.has("theme")).toBe(false);
	});

	it("decodes addressed Windows input without returning clipboard keys", () => {
		const t = link({ features: [SURFACE_INPUT_FEATURE], replyFraming: "conpty" });
		t.say("q", { q: "hello", v: [1], features: [SURFACE_INPUT_FEATURE] });
		const hello = t.hear();
		expect(hello.map(item => item.type)).toEqual(["reply"]);
		t.say("o", { id: "s1", mode: "screen" });
		const text = "行🧲\n".repeat(20_000);
		t.host.sendEvent({ ev: "paste", sf: "s1", id: "edit", text, cursor: 7, anchor: 3 });
		t.host.sendKey("s1", "\r");
		expect(t.hear()).toMatchObject([
			{ type: "event", event: { ev: "paste", sf: "s1", id: "edit", text, cursor: 7, anchor: 3 } },
			{ type: "event", event: { ev: "key", sf: "s1", seq: "\r" } },
		]);
	});

	it("stores a small SDK blob and reports it back to q blobs", () => {
		const t = link();
		t.say("q", { q: "hello", v: [1] });
		t.hear();
		const blob = wire.encodeBlob(new Uint8Array(1024).fill(7), "image/png");
		t.host.accept(blob.bytes);
		t.say("q", { q: "blobs", ids: [blob.id] });
		expect(replyOf(t.hear(), "blobs")?.have).toEqual([blob.id]);
	});

	it("carries window/range and parses a chunk-split host message", () => {
		const t = link({ features: ["window"] });
		expect(wire.TERMINAL_FEATURES).toContain("window");
		expect(wire.decodeEvent({ ev: "range", sf: "s1", id: "p", from: 1, to: 3 }).ev).toBe("range");

		const hello = wire.encodeJson({ verb: "q", body: { q: "hello", v: [1] } });
		for (const byte of hello) t.host.accept(new Uint8Array([byte]));
		expect(replyOf(t.hear(), "hello")).toBeDefined();

		t.say("o", { id: "s1", mode: "screen" });
		t.host.sendEvent({ ev: "range", sf: "s1", id: "p", from: 1, to: 3 });
		expect(t.hear()).toMatchObject([
			{ type: "event", event: { ev: "range", sf: "s1", id: "p", from: 1, to: 3 } },
		]);
	});

	it("drops an SDK blob over the host limit instead of storing it", () => {
		const t = link();
		t.say("q", { q: "hello", v: [1] });
		t.hear();
		// SDK allows 16 MiB, host allows TSP_MAX_BLOB_BYTES: the host must drop, never partially keep.
		const blob = wire.encodeBlob(new Uint8Array(TSP_MAX_BLOB_BYTES + 1).fill(7), "image/png");
		t.host.accept(blob.bytes);
		t.say("q", { q: "blobs", ids: [blob.id] });
		expect(replyOf(t.hear(), "blobs")?.have).toEqual([]);
	});
});
