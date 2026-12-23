// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it, vi } from "vitest";
import { SURFACE_INPUT_FEATURE, TspHost, type TspHostOptions } from "./host";
import { TSP_MAX_STYLESHEET_BYTES, TSP_MAX_STYLESHEET_TOTAL_BYTES } from "./style-scope";
import {
	TSP_KINDS,
	TSP_MAX_BLOBS,
	TSP_MAX_BLOB_BYTES,
	TSP_MAX_NODES_PER_SURFACE,
	TSP_MAX_OPS_PER_FRAME,
	TSP_MAX_SURFACES,
	TspStreamParser,
	type RawTspMessage,
} from "./protocol";

const ESC = "\x1b";
const CONPTY_ESCAPE = "\x1b[0;0;27;1;0;1_";

function guest(verb: string, body: unknown): string {
	return `${ESC}_tsp;${verb};${JSON.stringify(body)}${ESC}\\`;
}

function guestParams(verb: string, params: Readonly<Record<string, string>>, body: string): string {
	let head = `${ESC}_tsp;${verb};`;
	for (const [key, value] of Object.entries(params)) {
		head += `${key}=${value};`;
	}
	return `${head}${body}${ESC}\\`;
}

function uploadBlob(host: TspHost, id: string, bytes: Uint8Array, mime = "image/png"): void {
	const body = Buffer.from(bytes).toString("base64");
	host.accept(guestParams("b", { id, mime }, body));
}

function decodeSent(sent: readonly string[]): RawTspMessage[] {
	const parser = new TspStreamParser();
	const messages: RawTspMessage[] = [];
	for (const chunk of sent) {
		messages.push(...parser.accept(chunk).messages);
	}
	return messages;
}

function bodyOf(message: RawTspMessage | undefined): unknown {
	return message ? (JSON.parse(message.body) as unknown) : undefined;
}

function sentBodies(sent: readonly string[]): unknown[] {
	return decodeSent(sent).map(message => bodyOf(message));
}

function createHost(overrides: Partial<TspHostOptions> = {}): { host: TspHost; sent: string[] } {
	const sent: string[] = [];
	const host = new TspHost({
		send: data => sent.push(data),
		cols: () => 100,
		dark: true,
		reduceMotion: false,
		activationTimeoutMs: 1000,
		...overrides,
	});
	return { host, sent };
}

function hello(host: TspHost): void {
	host.accept(guest("q", { q: "hello", v: [1], app: "zetacode" }));
}

afterEach(() => {
	vi.useRealTimers();
});

describe("TspHost hello", () => {
	it("advertises configured features over APC by default", () => {
		const { host, sent } = createHost({ features: ["adopt", "", "scroll"] });
		hello(host);

		expect(sent).toHaveLength(1);
		expect(sent[0]?.startsWith(`${ESC}_tsp;r;`)).toBe(true);
		expect(bodyOf(decodeSent(sent)[0])).toMatchObject({ features: ["adopt", "scroll"] });
		host.dispose();
	});

	it("frames replies and events as OSC 877 when asked", () => {
		const { host, sent } = createHost({ replyFraming: "osc" });
		hello(host);
		host.resize(120);

		expect(sent).toHaveLength(2);
		for (const message of sent) {
			expect(message.startsWith(`${ESC}]877;tsp;`)).toBe(true);
			expect(message.endsWith(`${ESC}\\`)).toBe(true);
		}
		expect(sentBodies(sent)).toMatchObject([
			{ r: "hello", v: 1, term: "zeta" },
			{ ev: "resize", cols: 120 },
		]);
		host.dispose();
	});

	it("delivers a ConPTY hello via Unicode escape records without a guest feature claim", () => {
		const { host, sent } = createHost({ replyFraming: "conpty" });
		hello(host);

		expect(sent).toHaveLength(1);
		expect(sent[0]?.startsWith(`${CONPTY_ESCAPE}]877;tsp;r;`)).toBe(true);
		expect(sent[0]?.endsWith(`${CONPTY_ESCAPE}\\`)).toBe(true);
		expect(sentBodies(sent.map(text => text.split(CONPTY_ESCAPE).join(ESC)))).toMatchObject([
			{ r: "hello", term: "zeta" },
		]);
		host.dispose();
	});

	it("addresses keys to a negotiated page and uses raw keys for a legacy active page", () => {
		const { host, sent } = createHost({ features: [SURFACE_INPUT_FEATURE], replyFraming: "conpty" });
		hello(host);
		host.accept(guest("o", { id: "first" }));
		host.accept(guest("o", { id: "second" }));
		sent.length = 0;
		host.sendKey("first", "x");
		host.sendKey("second", "\r");
		expect(sent).toEqual(["\r"]);
		host.accept(guest("q", { q: "hello", v: [1], app: "zetacode", features: [SURFACE_INPUT_FEATURE] }));
		sent.length = 0;
		host.sendKey("first", "\r");
		expect(sent[0]).toContain(`${CONPTY_ESCAPE}]877;tsp;e;`);
		expect(sentBodies(sent.map(text => text.split(CONPTY_ESCAPE).join(ESC)))).toEqual([
			{ ev: "key", sf: "first", seq: "\r" },
		]);
		host.dispose();
	});

	it("answers a hello query with the Zeta v1 capabilities", () => {
		const { host, sent } = createHost();
		hello(host);

		const replies = decodeSent(sent);
		expect(replies).toHaveLength(1);
		expect(replies[0]?.verb).toBe("r");
		expect(bodyOf(replies[0])).toMatchObject({
			r: "hello",
			v: 1,
			term: "zeta",
			ver: expect.stringMatching(/^\d+\.\d+\.\d+/),
			features: [],
			cell: { w: 8, h: 16 },
			hour12: false,
			apc: 65536,
			credits: 2,
			cols: 100,
			dark: true,
			reduceMotion: false,
			kinds: [...TSP_KINDS],
		});
		expect(host.getSnapshot().helloSeen).toBe(true);
		expect(host.getSnapshot().active).toBe(false);
		host.dispose();
	});

	it("answers a hello query split across writes", () => {
		const encoded = guest("q", { q: "hello", v: [1], app: "zetacode" });
		for (let split = 0; split <= encoded.length; split++) {
			const { host, sent } = createHost();
			host.accept(encoded.slice(0, split));
			host.accept(encoded.slice(split));

			const replies = decodeSent(sent);
			expect(replies, `split ${split}`).toHaveLength(1);
			expect(bodyOf(replies[0]), `split ${split}`).toMatchObject({ r: "hello", v: 1, term: "zeta" });
			host.dispose();
		}
	});

	it("reassembles a chunked hello query", () => {
		const query = JSON.stringify({ q: "hello", v: [1], app: "zetacode" });
		const head = `${ESC}_tsp;q;`;
		const split = Math.floor(query.length / 2);
		const firstChunk = `${head}c=1;m=1;${query.slice(0, split)}${ESC}\\`;
		const secondChunk = `${head}c=1;${query.slice(split)}${ESC}\\`;
		const { host, sent } = createHost();

		host.accept(firstChunk);
		expect(sent).toHaveLength(0);
		host.accept(secondChunk);
		expect(bodyOf(decodeSent(sent)[0])).toMatchObject({ r: "hello", v: 1, term: "zeta" });
		host.dispose();
	});
});

describe("TspHost blobs", () => {
	const blobId = "a".repeat(64);

	it("stores an uploaded blob and answers a blobs query with the ones it holds", () => {
		const { host, sent } = createHost();
		hello(host);
		uploadBlob(host, blobId, new Uint8Array([137, 80, 78, 71]));

		const stored = host.getBlobs().get(blobId);
		expect(stored?.mime).toBe("image/png");
		expect([...stored!.bytes]).toEqual([137, 80, 78, 71]);

		sent.length = 0;
		host.accept(guest("q", { q: "blobs", ids: [blobId, "missing", blobId] }));
		expect(sentBodies(sent)).toEqual([{ r: "blobs", have: [blobId] }]);
		host.dispose();
	});

	it("reassembles a chunked blob upload", () => {
		const { host } = createHost();
		hello(host);
		const bytes = new TextEncoder().encode("chunked-image-bytes");
		const body = Buffer.from(bytes).toString("base64");
		const half = Math.floor(body.length / 2);
		host.accept(guestParams("b", { id: blobId, mime: "image/webp", c: "z", m: "1" }, body.slice(0, half)));
		host.accept(guestParams("b", { c: "z" }, body.slice(half)));

		expect([...host.getBlobs().get(blobId)!.bytes]).toEqual([...bytes]);
		host.dispose();
	});

	it("returns the blob reply over the same ConPTY transport", () => {
		const { host, sent } = createHost({ replyFraming: "conpty" });
		hello(host);
		uploadBlob(host, blobId, new Uint8Array([1, 2, 3]));
		sent.length = 0;
		host.accept(guest("q", { q: "blobs", ids: [blobId] }));

		expect(sent).toHaveLength(1);
		expect(sentBodies(sent.map(text => text.split(CONPTY_ESCAPE).join(ESC)))).toEqual([{ r: "blobs", have: [blobId] }]);
		host.dispose();
	});

	it("ignores malformed and oversized uploads", () => {
		const { host } = createHost();
		hello(host);
		host.accept(guestParams("b", { id: blobId, mime: "image/png" }, "not base64!"));
		host.accept(guestParams("b", { id: "b2", mime: "not a mime" }, "AAAA"));
		host.accept(guestParams("b", { id: "b3", mime: "image/png" }, ""));
		const oversized = new Uint8Array(TSP_MAX_BLOB_BYTES + 1);
		uploadBlob(host, "b4", oversized);

		expect(host.getBlobs().size).toBe(0);
		host.dispose();
	});

	it("evicts the oldest blob when the store reaches its bound", () => {
		const { host } = createHost();
		hello(host);
		for (let index = 0; index <= TSP_MAX_BLOBS; index++) {
			uploadBlob(host, `blob-${index}`, new Uint8Array([index]));
		}

		const blobs = host.getBlobs();
		expect(blobs.size).toBe(TSP_MAX_BLOBS);
		expect(blobs.has("blob-0")).toBe(false);
		expect(blobs.has(`blob-${TSP_MAX_BLOBS}`)).toBe(true);
		host.dispose();
	});

	it("clears blobs on reset and dispose", () => {
		const { host } = createHost();
		hello(host);
		uploadBlob(host, blobId, new Uint8Array([9]));
		expect(host.getBlobs().size).toBe(1);
		host.reset();
		expect(host.getBlobs().size).toBe(0);

		uploadBlob(host, blobId, new Uint8Array([9]));
		host.dispose();
		expect(host.getBlobs().size).toBe(0);
	});
});

describe("TspHost frames", () => {
	it("carries the new contract fields through a frame unchanged", () => {
		const { host, sent } = createHost();
		const props = {
			kind: "donut",
			unit: "%",
			series: [
				{ label: "a", value: 30 },
				{ label: "b", value: 70 },
			],
			points: [{ id: "p1", x: 1, y: 2, group: "g", tag: "fastest", tone: "success" }],
			frontier: "up-right",
			xLog: true,
			xUnit: "ms",
			yUnit: "$",
			selected: "p1",
		};
		host.accept(
			guest("q", { q: "hello", v: [1], app: "zetacode" }) +
				guest("o", { id: "main", mode: "screen" }) +
				guest("f", {
					sf: "main",
					s: 2,
					ops: [
						["add", "n1", "main", null, { id: "n1", k: "chart", p: props }],
						[
							"add",
							"n2",
							"main",
							null,
							{
								id: "n2",
								k: "attachment",
								p: {
									name: "shot.png",
									variant: "tile",
									blob: "sha-abc",
									state: "uploading",
									progress: 0.4,
									error: "Upload failed",
									removable: true,
									actions: [{ act: "open", icon: "open", title: "Open" }],
								},
							},
						],
						[
							"add",
							"n3",
							"main",
							null,
							{
								id: "n3",
								k: "picker",
								p: { preview: "aside", title: "Models", query: "", items: [], order: [] },
							},
						],
						[
							"add",
							"n4",
							"main",
							null,
							{
								id: "n4",
								k: "text",
								p: {
									spans: [
										{
											t: "run",
											cite: { href: "https://example.com/a", title: "A", n: 1, site: "example.com" },
											status: "running",
										},
									],
									actions: { swipe: { left: "archive" } },
								},
							},
						],
					],
				}),
		);
		const nodes = host.getSnapshot().surfaces[0]!.nodes;
		expect(nodes.get("n1")?.p).toMatchObject({
			kind: "donut",
			points: [expect.objectContaining({ id: "p1", group: "g", tag: "fastest" })],
			frontier: "up-right",
			xLog: true,
			xUnit: "ms",
			yUnit: "$",
			selected: "p1",
		});
		expect(nodes.get("n2")?.p).toMatchObject({
			variant: "tile",
			blob: "sha-abc",
			state: "uploading",
			progress: 0.4,
			error: "Upload failed",
			removable: true,
			actions: [{ act: "open", icon: "open", title: "Open" }],
		});
		expect(nodes.get("n3")?.p.preview).toBe("aside");
		const span = (nodes.get("n4")?.p.spans as readonly Record<string, unknown>[])[0]!;
		expect(span.cite).toEqual({ href: "https://example.com/a", title: "A", n: 1, site: "example.com" });
		expect(span.status).toBe("running");
		expect(nodes.get("n4")?.p.actions).toEqual({ swipe: { left: "archive" } });
		expect(sentBodies(sent)).toContainEqual({ ev: "ack", sf: "main", s: 2 });
		host.dispose();
	});

	it("answers hello and acknowledges a frame from one fake-guest write", () => {
		const { host, sent } = createHost();
		host.accept(
			guest("q", { q: "hello", v: [1], app: "zetacode" }) +
				guest("o", { id: "main", mode: "screen" }) +
				guest("f", {
					sf: "main",
					s: 1,
					ops: [["add", "n1", "main", null, { id: "n1", k: "text", p: { text: "hi" } }]],
				}),
		);

		const messages = decodeSent(sent);
		expect(messages.some(message => message.verb === "r")).toBe(true);
		expect(sentBodies(sent)).toContainEqual({ ev: "ack", sf: "main", s: 1 });
		expect(host.getSnapshot().active).toBe(true);
		expect(host.getSnapshot().surfaces[0]?.nodes.get("n1")?.p.text).toBe("hi");
		host.dispose();
	});

	it("applies add/set/move/del/settle/reveal/scroll/focus to an immutable document", () => {
		const { host } = createHost();
		hello(host);
		host.accept(guest("o", { id: "main", mode: "screen", title: "Zeta" }));
		host.accept(
			guest("f", {
				sf: "main",
				s: 1,
				ops: [
					["add", "n1", "main", null, { id: "n1", k: "text", p: { text: "one" } }],
					["add", "n2", "main", null, { id: "n2", k: "card", p: { title: "two" } }],
					["move", "n2", "main", "n1"],
					["set", "n1", { text: "hello", tone: "accent" }],
					["settle", "n1"],
					["reveal", "n1", "end"],
					["scroll", "n1", "page-down"],
					["focus", "n2"],
				],
			}),
		);

		const snapshot = host.getSnapshot();
		expect(snapshot.active).toBe(true);
		expect(snapshot.activeSurfaceId).toBe("main");
		const surface = snapshot.surfaces[0]!;
		expect(surface.mode).toBe("screen");
		expect(surface.title).toBe("Zeta");
		expect(surface.seq).toBe(1);
		expect(surface.focusedId).toBe("n2");
		expect(surface.nodes.get("main")?.children).toEqual(["n2", "n1"]);
		const node = surface.nodes.get("n1")!;
		expect(node.p).toEqual({ text: "hello", tone: "accent" });
		expect(node.settled).toBe(true);
		expect(node.reveal).toBe("end");
		expect(node.scroll).toBe("page-down");

		host.accept(guest("f", { sf: "main", s: 2, ops: [["del", "n1"]] }));
		const current = host.getSnapshot().surfaces[0]!;
		expect(current.nodes.has("n1")).toBe(false);
		expect(current.nodes.get("main")?.children).toEqual(["n2"]);
		// The snapshot handed out before the delete still owns its own map.
		expect(surface.nodes.has("n1")).toBe(true);
		expect(surface.nodes.get("n1")?.settled).toBe(true);
		host.dispose();
	});

	it("accepts flow surfaces from the upstream SDK", () => {
		const { host } = createHost();
		hello(host);
		host.accept(guest("o", { id: "flow", mode: "flow", listen: false }));

		const surface = host.getSnapshot().surfaces[0]!;
		expect(surface.mode).toBe("flow");
		host.dispose();
	});

	it("activates a live page surface for the mount tab strip and keeps the covered inline conversation out", () => {
		const { host } = createHost();
		hello(host);
		host.accept(guest("o", { id: "first", mode: "inline" }));
		host.accept(guest("o", { id: "second", mode: "screen", title: "Second" }));
		host.accept(guest("o", { id: "third", mode: "screen", title: "Third" }));
		expect(host.getSnapshot().activeSurfaceId).toBe("third");
		host.activateSurface("second");
		expect(host.getSnapshot().activeSurfaceId).toBe("second");
		host.activateSurface("first");
		expect(host.getSnapshot().activeSurfaceId).toBe("second");
		host.dispose();
	});

	it("closes a closable chrome surface and notifies the guest", () => {
		const { host, sent } = createHost();
		hello(host);
		host.accept(guest("o", { id: "first", mode: "inline", closable: true }));
		host.accept(guest("o", { id: "second", mode: "screen", closable: true }));
		host.closeSurface("second");

		const snapshot = host.getSnapshot();
		expect(snapshot.surfaces.map(surface => surface.id)).toEqual(["first"]);
		expect(snapshot.activeSurfaceId).toBe("first");
		expect(sentBodies(sent)).toContainEqual({ ev: "gone", sf: "second", ids: ["second"] });
		host.dispose();
	});

	it("stores and removes program stylesheets", () => {
		const { host } = createHost();
		hello(host);
		host.accept(guest("o", { id: "styled", mode: "inline" }));
		host.accept(guest("s", { sf: "styled", name: "theme", css: ".x{color:red}" }));
		expect(host.getSnapshot().surfaces[0]?.styles?.get("theme")).toBe(".x{color:red}");
		host.accept(guest("s", { sf: "styled", name: "theme" }));
		expect(host.getSnapshot().surfaces[0]?.styles?.has("theme")).toBe(false);
		host.dispose();
	});

	it("caps one surface's stylesheets at 256 KiB and drops an oversized update whole", () => {
		const { host } = createHost();
		hello(host);
		host.accept(guest("o", { id: "styled", mode: "inline" }));
		const chunk = "a".repeat(60 * 1024);
		expect(chunk.length * 4).toBeLessThan(TSP_MAX_STYLESHEET_TOTAL_BYTES);
		for (let index = 0; index < 4; index++) {
			host.accept(guest("s", { sf: "styled", name: `sheet-${index}`, css: chunk }));
		}
		expect(host.getSnapshot().surfaces[0]?.styles?.size).toBe(4);

		// Four 60 KiB sheets fit; a fifth would exceed the per-surface total.
		host.accept(guest("s", { sf: "styled", name: "sheet-4", css: chunk }));
		let styles = host.getSnapshot().surfaces[0]?.styles;
		expect(styles?.size).toBe(4);
		expect(styles?.has("sheet-4")).toBe(false);

		// Removing a sheet frees the budget for the next one.
		host.accept(guest("s", { sf: "styled", name: "sheet-0" }));
		host.accept(guest("s", { sf: "styled", name: "sheet-4", css: chunk }));
		styles = host.getSnapshot().surfaces[0]?.styles;
		expect(styles?.size).toBe(4);
		expect(styles?.has("sheet-4")).toBe(true);

		// A single sheet over the per-sheet limit is dropped rather than
		// truncated; the previous value (here: absence) stays.
		host.accept(guest("s", { sf: "styled", name: "huge", css: "b".repeat(TSP_MAX_STYLESHEET_BYTES + 1) }));
		expect(host.getSnapshot().surfaces[0]?.styles?.has("huge")).toBe(false);

		// The limit counts UTF-8 bytes, not UTF-16 units.
		host.accept(guest("o", { id: "unicode", mode: "inline" }));
		host.accept(guest("s", { sf: "unicode", name: "fits", css: "界".repeat(20 * 1024) }));
		host.accept(guest("s", { sf: "unicode", name: "wide", css: "界".repeat(22 * 1024) }));
		const unicode = host.getSnapshot().surfaces.find(surface => surface.id === "unicode");
		expect(unicode?.styles?.has("fits")).toBe(true);
		expect(unicode?.styles?.has("wide")).toBe(false);
		host.dispose();
	});

	it("keeps stylesheets on their own surface and rejects malformed names", () => {
		const { host } = createHost();
		hello(host);
		host.accept(guest("o", { id: "first", mode: "inline" }));
		host.accept(guest("o", { id: "second", mode: "screen" }));
		host.accept(guest("s", { sf: "first", name: "theme", css: ".a{color:red}" }));
		host.accept(guest("s", { sf: "second", name: "theme", css: ".a{color:blue}" }));
		const surfaces = host.getSnapshot().surfaces;
		expect(surfaces.find(surface => surface.id === "first")?.styles?.get("theme")).toBe(".a{color:red}");
		expect(surfaces.find(surface => surface.id === "second")?.styles?.get("theme")).toBe(".a{color:blue}");

		host.accept(guest("s", { sf: "first", name: "bad name", css: ".x{}" }));
		host.accept(guest("s", { sf: "first", name: "x".repeat(65), css: ".x{}" }));
		const first = host.getSnapshot().surfaces.find(surface => surface.id === "first");
		expect(first?.styles?.size).toBe(1);
		expect(first?.styles?.has("bad name")).toBe(false);
		host.dispose();
	});

	it("adds the three regions under the surface root", () => {
		const { host } = createHost();
		hello(host);
		host.accept(guest("o", { id: "term-1", mode: "inline" }));
		host.accept(
			guest("f", {
				sf: "term-1",
				s: 1,
				ops: [
					["add", "main", "term-1", null, { id: "main", k: "col" }],
					["add", "dock", "term-1", null, { id: "dock", k: "col" }],
					["add", "layer", "term-1", null, { id: "layer", k: "col" }],
					["add", "text-1", "main", null, { id: "text-1", k: "text", p: { text: "hi" } }],
				],
			}),
		);

		const surface = host.getSnapshot().surfaces[0]!;
		expect(surface.rootId).toBe("term-1");
		expect(surface.nodes.get("term-1")?.children).toEqual(["main", "dock", "layer"]);
		expect(surface.nodes.get("main")?.children).toEqual(["text-1"]);
		expect(surface.nodes.get("text-1")?.p.text).toBe("hi");
		host.dispose();
	});

	it("acknowledges every applied frame and reports bad ops", () => {
		const { host, sent } = createHost();
		hello(host);
		host.accept(guest("o", { id: "main", mode: "inline" }));
		sent.length = 0;

		host.accept(guest("f", { sf: "main", s: 4, ops: [["bogus"]] }));
		let events = sentBodies(sent);
		expect(events).toContainEqual(expect.objectContaining({ ev: "error", sf: "main", s: 4, op: 0 }));
		expect(events).toContainEqual({ ev: "ack", sf: "main", s: 4 });

		sent.length = 0;
		host.accept(guest("f", { sf: "main", s: 5, ops: [] }));
		events = sentBodies(sent);
		expect(events).toEqual([{ ev: "ack", sf: "main", s: 5 }]);
		host.dispose();
	});

	it("opens a surface from a frame without an explicit open", () => {
		const { host } = createHost();
		host.accept(guest("f", { sf: "main", s: 1, ops: [] }));

		const snapshot = host.getSnapshot();
		expect(snapshot.active).toBe(true);
		expect(snapshot.surfaces[0]?.rootId).toBe("main");
		expect(snapshot.surfaces[0]?.nodes.get("main")?.k).toBe("col");
		host.dispose();
	});

	it("drops malformed frames without acknowledging them", () => {
		const { host, sent } = createHost();
		hello(host);
		const before = sent.length;

		host.accept(`${ESC}_tsp;f;;not-json${ESC}\\`);
		host.accept(guest("f", { sf: "main" }));
		host.accept(guest("f", { sf: "main", s: 1, ops: "nope" }));

		expect(sent.length).toBe(before);
		expect(host.getSnapshot().active).toBe(false);
		host.dispose();
	});

	it("closes a surface and returns the terminal to ANSI", () => {
		const { host } = createHost();
		host.accept(guest("o", { id: "main", mode: "screen" }));
		expect(host.getSnapshot().active).toBe(true);

		host.accept(guest("x", { id: "main", keep: false }));
		const snapshot = host.getSnapshot();
		expect(snapshot.active).toBe(false);
		expect(snapshot.surfaces).toHaveLength(0);
		host.dispose();
	});

	it("applies a background inline frame without covering the screen surface", () => {
		const { host, sent } = createHost();
		host.accept(guest("o", { id: "inline-1", mode: "inline" }));
		host.accept(guest("o", { id: "screen-1", mode: "screen" }));
		expect(host.getSnapshot().activeSurfaceId).toBe("screen-1");

		host.accept(
			guest("f", {
				sf: "inline-1",
				s: 1,
				ops: [["add", "background-1", "inline-1", null, { id: "background-1", k: "text" }]],
			}),
		);
		let snapshot = host.getSnapshot();
		expect(snapshot.activeSurfaceId).toBe("screen-1");
		expect(snapshot.surfaces.find(surface => surface.id === "inline-1")?.nodes.has("background-1")).toBe(true);
		expect(sentBodies(sent)).toEqual([{ ev: "ack", sf: "inline-1", s: 1 }]);

		host.accept(guest("x", { id: "screen-1", keep: false }));
		snapshot = host.getSnapshot();
		expect(snapshot.activeSurfaceId).toBe("inline-1");
		host.dispose();
	});

	it("closes a screen surface back to the inline surface underneath", () => {
		const { host } = createHost();
		host.accept(guest("o", { id: "inline-1", mode: "inline" }));
		host.accept(guest("o", { id: "screen-1", mode: "screen" }));
		expect(host.getSnapshot().activeSurfaceId).toBe("screen-1");

		host.accept(guest("x", { id: "screen-1", keep: false }));
		let snapshot = host.getSnapshot();
		expect(snapshot.active).toBe(true);
		expect(snapshot.activeSurfaceId).toBe("inline-1");
		expect(snapshot.surfaces.map(surface => surface.id)).toEqual(["inline-1"]);

		host.accept(guest("x", { id: "inline-1", keep: true }));
		snapshot = host.getSnapshot();
		expect(snapshot.active).toBe(false);
		expect(snapshot.activeSurfaceId).toBeNull();
		host.dispose();
	});

	it("keeps main on a keep-close and adopts it on the next open", () => {
		const { host } = createHost();
		hello(host);
		host.accept(guest("o", { id: "term-1", mode: "inline", title: "Zeta" }));
		host.accept(
			guest("f", {
				sf: "term-1",
				s: 1,
				ops: [
					["add", "main", "term-1", null, { id: "main", k: "col" }],
					["add", "dock", "term-1", null, { id: "dock", k: "col" }],
					["add", "layer", "term-1", null, { id: "layer", k: "col" }],
					["add", "text-1", "main", null, { id: "text-1", k: "text", p: { text: "kept" } }],
					["focus", "text-1"],
				],
			}),
		);

		host.accept(guest("x", { id: "term-1", keep: true }));
		let snapshot = host.getSnapshot();
		expect(snapshot.active).toBe(false);
		expect(snapshot.activeSurfaceId).toBeNull();
		const kept = snapshot.surfaces[0]!;
		expect(kept.kept).toBe(true);
		expect(kept.focusedId).toBeNull();
		expect(kept.nodes.has("main")).toBe(true);
		expect(kept.nodes.has("text-1")).toBe(true);
		expect(kept.nodes.has("dock")).toBe(false);
		expect(kept.nodes.has("layer")).toBe(false);

		host.accept(guest("o", { id: "term-1", mode: "inline", adopt: true }));
		snapshot = host.getSnapshot();
		expect(snapshot.active).toBe(true);
		expect(snapshot.activeSurfaceId).toBe("term-1");
		expect(snapshot.surfaces[0]?.kept).toBe(false);
		expect(snapshot.surfaces[0]?.title).toBe("Zeta");
		expect(snapshot.surfaces[0]?.nodes.get("text-1")?.p.text).toBe("kept");

		host.accept(guest("f", { sf: "term-1", s: 2, ops: [["add", "dock", "term-1", null, { id: "dock", k: "col" }]] }));
		expect(host.getSnapshot().surfaces[0]?.nodes.has("dock")).toBe(true);
		host.dispose();
	});

	it("resets documents and framing for a new pty stream", () => {
		const { host } = createHost();
		hello(host);
		host.accept(guest("o", { id: "main", mode: "inline" }));
		host.accept(guest("f", { sf: "main", s: 1, ops: [] }));
		expect(host.getSnapshot().active).toBe(true);

		host.reset();
		const snapshot = host.getSnapshot();
		expect(snapshot.active).toBe(false);
		expect(snapshot.helloSeen).toBe(false);
		expect(snapshot.surfaces).toHaveLength(0);
		host.dispose();
	});
});

describe("TspHost limits", () => {
	it("reports an oversized frame without acknowledging it", () => {
		const { host, sent } = createHost();
		hello(host);
		host.accept(guest("o", { id: "main", mode: "inline" }));
		sent.length = 0;

		const ops = Array.from({ length: TSP_MAX_OPS_PER_FRAME + 1 }, () => []);
		host.accept(guest("f", { sf: "main", s: 1, ops }));

		const events = sentBodies(sent);
		expect(events).toContainEqual(expect.objectContaining({ ev: "error", sf: "main", s: 1, msg: "frame op limit" }));
		expect(events).not.toContainEqual(expect.objectContaining({ ev: "ack" }));
		host.dispose();
	});

	it("reports a malformed oversized subtree without applying it", () => {
		const { host, sent } = createHost();
		hello(host);
		host.accept(guest("o", { id: "main", mode: "inline" }));
		sent.length = 0;

		const children = Array.from({ length: TSP_MAX_NODES_PER_SURFACE }, (_, i) => ({
			id: `n${i}`,
			k: "text",
		}));
		host.accept(
			guest("f", {
				sf: "main",
				s: 1,
				ops: [["add", "tree", "main", null, { id: "tree", k: "col", c: children }]],
			}),
		);

		const events = sentBodies(sent);
		expect(events).toContainEqual(
			expect.objectContaining({ ev: "error", sf: "main", s: 1, op: 0, msg: "node limit" }),
		);
		expect(events).toContainEqual({ ev: "ack", sf: "main", s: 1 });
		const surface = host.getSnapshot().surfaces[0]!;
		expect(surface.nodes.has("tree")).toBe(false);
		expect(surface.nodes.has("n0")).toBe(false);
		host.dispose();
	});

	it("refuses a ninth surface and reports a frame for it", () => {
		const { host, sent } = createHost();
		hello(host);
		for (let i = 0; i < TSP_MAX_SURFACES; i++) {
			host.accept(guest("o", { id: `sf-${i}`, mode: "inline" }));
		}
		expect(host.getSnapshot().surfaces).toHaveLength(TSP_MAX_SURFACES);
		host.accept(guest("o", { id: "sf-extra", mode: "inline" }));
		expect(host.getSnapshot().surfaces).toHaveLength(TSP_MAX_SURFACES);

		sent.length = 0;
		host.accept(guest("f", { sf: "sf-extra", s: 1, ops: [] }));
		expect(sentBodies(sent)).toEqual([
			expect.objectContaining({ ev: "error", sf: "sf-extra", msg: "surface limit" }),
		]);
		host.dispose();
	});

	it("rejects an add that duplicates a node outside the replaced subtree", () => {
		const { host, sent } = createHost();
		hello(host);
		host.accept(guest("o", { id: "main", mode: "inline" }));
		host.accept(
			guest("f", {
				sf: "main",
				s: 1,
				ops: [["add", "n1", "main", null, { id: "n1", k: "text", p: { text: "one" } }]],
			}),
		);
		sent.length = 0;

		host.accept(
			guest("f", {
				sf: "main",
				s: 2,
				ops: [["add", "n2", "main", null, { id: "n2", k: "col", c: [{ id: "n1", k: "text" }] }]],
			}),
		);
		expect(sentBodies(sent)).toContainEqual(expect.objectContaining({ ev: "error", sf: "main", s: 2, op: 0 }));
		const surface = host.getSnapshot().surfaces[0]!;
		expect(surface.nodes.has("n2")).toBe(false);
		expect(surface.nodes.get("n1")?.p.text).toBe("one");
		host.dispose();
	});
});

describe("TspHost events", () => {
	it("sends resize/theme/motion/visible/features only when the value changes", () => {
		const { host, sent } = createHost();
		hello(host);
		sent.length = 0;

		host.resize(120);
		host.resize(120);
		host.setTheme(false);
		host.setTheme(false);
		host.setReduceMotion(true);
		host.setReduceMotion(true);
		host.setVisible(false);
		host.setVisible(false);
		host.setFeatures(["alpha", "beta"]);
		host.setFeatures(["alpha", "beta"]);

		expect(sentBodies(sent)).toEqual([
			{ ev: "resize", cols: 120 },
			{ ev: "theme", dark: false },
			{ ev: "motion", reduce: true },
			{ ev: "visible", visible: false },
			{ ev: "features", features: ["alpha", "beta"] },
		]);
		host.dispose();
	});

	it("reports the live width in hello and in resize afterwards", () => {
		const { host, sent } = createHost();
		host.resize(120);
		expect(host.getSnapshot().cols).toBe(120);
		expect(sent).toHaveLength(0);

		hello(host);
		expect(bodyOf(decodeSent(sent)[0])).toMatchObject({ cols: 120 });

		sent.length = 0;
		host.resize(100);
		expect(sentBodies(sent)).toEqual([{ ev: "resize", cols: 100 }]);
		host.dispose();
	});
});

describe("TspHost fallback", () => {
	it("stays ANSI when no open/frame follows hello", () => {
		vi.useFakeTimers();
		const { host, sent } = createHost();
		hello(host);
		expect(host.getSnapshot().fallback).toBe(false);

		vi.advanceTimersByTime(999);
		expect(host.getSnapshot().fallback).toBe(false);
		vi.advanceTimersByTime(1);
		expect(host.getSnapshot().fallback).toBe(true);
		expect(host.getSnapshot().active).toBe(false);
		expect(decodeSent(sent)).toHaveLength(1);

		host.accept(guest("o", { id: "main", mode: "inline" }));
		expect(host.getSnapshot().active).toBe(true);
		expect(host.getSnapshot().fallback).toBe(false);
		host.dispose();
	});

	it("cancels a pending fallback on reset and stops events on dispose", () => {
		vi.useFakeTimers();
		const { host, sent } = createHost();
		hello(host);
		host.reset();
		vi.advanceTimersByTime(1000);
		expect(host.getSnapshot().fallback).toBe(false);
		expect(host.getSnapshot().helloSeen).toBe(false);

		hello(host);
		sent.length = 0;
		host.dispose();
		expect(host.getSnapshot().disposed).toBe(true);
		expect(host.getSnapshot().active).toBe(false);
		vi.advanceTimersByTime(1000);
		host.setTheme(true);
		host.resize(200);
		expect(sent).toHaveLength(0);
		host.dispose();
	});

	it("passes ordinary ANSI through untouched without sending anything", () => {
		const { host, sent } = createHost();
		const input = "\x1b[1;31mred\x1b[0m\r\nplain text\n";

		expect(new TextDecoder().decode(host.accept(input))).toBe(input);
		expect(sent).toHaveLength(0);
		expect(host.getSnapshot().active).toBe(false);
		host.dispose();
	});
});

describe("pane ownership", () => {
	it("gives a page one split owner, returns it on release, and closes closable pages through gone", () => {
		const { host, sent } = createHost();
		hello(host);
		host.accept(guest("o", { id: "page", mode: "screen", title: "Details", closable: true }));
		host.accept(guest("o", { id: "plain", mode: "screen", title: "Plain" }));
		expect(host.getSnapshot().surfaces.map(surface => surface.id)).toEqual(["page", "plain"]);

		expect(host.attachPagePane("page", "block-a")).toBe(true);
		expect(host.attachPagePane("page", "block-b")).toBe(false);
		expect(host.getSnapshot().detached?.get("page")).toBe("block-a");
		host.releasePagePane("page", "block-b");
		expect(host.getSnapshot().detached?.get("page")).toBe("block-a");
		host.releasePagePane("page", "block-a");
		expect(host.getSnapshot().detached?.has("page")).toBe(false);

		sent.length = 0;
		host.closeSurface("plain");
		expect(host.getSnapshot().surfaces.some(surface => surface.id === "plain")).toBe(true);
		host.closeSurface("page");
		expect(host.getSnapshot().surfaces.some(surface => surface.id === "page")).toBe(false);
		expect(sentBodies(sent)).toContainEqual({ ev: "gone", sf: "page", ids: ["page"] });

		// A queued frame for the closed page must not resurrect it as inline.
		sent.length = 0;
		host.accept(guest("f", { sf: "page", s: 90, ops: [] }));
		expect(host.getSnapshot().surfaces.some(surface => surface.id === "page")).toBe(false);
		expect(sentBodies(sent)).toContainEqual(expect.objectContaining({ ev: "error", sf: "page", msg: "unknown surface page" }));

		// A split owns its page: the source tabs cannot switch away.
		expect(host.attachPagePane("page", "block-a")).toBe(false);
		host.accept(guest("o", { id: "page", mode: "screen", title: "Details", closable: true }));
		expect(host.attachPagePane("page", "block-a")).toBe(true);
		host.activateSurface("plain");
		expect(host.getSnapshot().activeSurfaceId).toBe("page");
		host.releasePagePane("page", "block-a");
		host.dispose();
	});
});
