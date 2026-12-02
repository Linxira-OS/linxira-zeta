// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
	AMBIENT_STATE_ROLE,
	activeAmbientSurface,
	evaluateAmbientEligibility,
	readAmbientGuestState,
} from "./ambient-eligibility";
import { TspHost } from "./host";
import type { TspHostNode, TspHostSnapshot, TspSurfaceSnapshot } from "./host";

const ESC = "\x1b";
const SURFACE_ID = "session";

function guest(verb: string, body: unknown): string {
	return `${ESC}_tsp;${verb};${JSON.stringify(body)}${ESC}\\`;
}

function node(
	id: string,
	kind: TspHostNode["k"],
	props: Record<string, unknown> = {},
	children: readonly string[] = [],
): TspHostNode {
	return { id, k: kind, p: props, children, parentId: null, settled: false };
}

interface SurfaceParts {
	readonly id?: string;
	readonly role?: string | null;
	readonly mode?: "inline" | "screen" | "flow";
	readonly main?: readonly TspHostNode[];
	readonly dock?: readonly TspHostNode[];
	readonly layer?: readonly TspHostNode[];
	readonly side?: readonly TspHostNode[];
	readonly flat?: readonly TspHostNode[];
}

function makeSurface(parts: SurfaceParts = {}): TspSurfaceSnapshot {
	const main = parts.main ?? [];
	const dock = parts.dock ?? [];
	const layer = parts.layer ?? [];
	const side = parts.side ?? [];
	const flat = parts.flat;
	const regions = { main, dock, layer, side };
	const regionNames = ["main", "dock", "layer", "side"] as const;
	const root = node("root", "col", {}, flat ? flat.map(item => item.id) : [...regionNames]);
	const nodes = [
		root,
		...(flat
			? []
			: regionNames.map(name =>
					node(
						name,
						"col",
						{},
						regions[name].map(item => item.id),
					),
				)),
		...main,
		...dock,
		...layer,
		...side,
		...(flat ?? []),
	];
	return {
		id: parts.id ?? SURFACE_ID,
		rootId: "root",
		mode: parts.mode ?? "inline",
		...(parts.role === null ? {} : { role: parts.role ?? "zeta.session" }),
		seq: 1,
		focusedId: null,
		nodes: new Map(nodes.map(item => [item.id, item])),
		revision: 1,
		suspended: false,
		kept: false,
	};
}

function makeSnapshot(surface: TspSurfaceSnapshot, overrides: Partial<TspHostSnapshot> = {}): TspHostSnapshot {
	return {
		active: true,
		helloSeen: true,
		fallback: false,
		disposed: false,
		revision: 1,
		activeSurfaceId: surface.id,
		surfaces: [surface],
		cols: 100,
		dark: true,
		reduceMotion: false,
		visible: true,
		features: [],
		...overrides,
	};
}

const welcome = node("welcome", "card", { role: "zeta.welcome" });
const composer = node("composer", "col", { role: "zeta.composer" });
const userMessage = node("user", "card", { role: "zeta.user" });
const assistantMessage = node("assistant", "card", { role: "zeta.assistant" });
const errorCard = node("error", "card", { role: "zeta.error", tone: "error" });
const toolCard = node("tool", "card", { role: "zeta.tool.bash" });

describe("ambient eligibility", () => {
	it("shows the tank on a blank session with only welcome and composer chrome", () => {
		const result = evaluateAmbientEligibility(makeSnapshot(makeSurface({ main: [welcome], dock: [composer] })));
		expect(result).toMatchObject({ eligible: true, reason: "eligible", source: "nodes" });
		expect(result.conversation).toEqual({ blank: true, messages: 0, error: false, tools: false });
	});

	it("waits for the welcome card instead of flashing on an empty surface frame", () => {
		expect(evaluateAmbientEligibility(makeSnapshot(makeSurface({ main: [] }))).reason).toBe("unconfirmed");
		expect(evaluateAmbientEligibility(makeSnapshot(makeSurface({ main: [composer] }))).reason).toBe("unconfirmed");
		const welcomeBlock = node("welcome-block", "col", { role: "zeta.welcome.block" });
		expect(evaluateAmbientEligibility(makeSnapshot(makeSurface({ main: [welcomeBlock] }))).eligible).toBe(true);
	});

	it("never shows outside TSP mode, on fallback, after dispose, or without a surface", () => {
		const surface = makeSurface({ main: [welcome] });
		expect(evaluateAmbientEligibility(makeSnapshot(surface, { active: false })).reason).toBe("inactive");
		expect(evaluateAmbientEligibility(makeSnapshot(surface, { fallback: true })).reason).toBe("fallback");
		expect(evaluateAmbientEligibility(makeSnapshot(surface, { disposed: true })).reason).toBe("disposed");
		expect(evaluateAmbientEligibility(makeSnapshot(surface, { activeSurfaceId: null, surfaces: [] })).reason).toBe(
			"no-surface",
		);
	});

	it("hides when a screen page owns the viewport even if a blank inline session exists", () => {
		const inline = makeSurface({ main: [welcome] });
		const screen = makeSurface({ id: "setup", role: "zeta.setup", mode: "screen" });
		const snapshot = makeSnapshot(screen, { activeSurfaceId: screen.id, surfaces: [inline, screen] });
		expect(evaluateAmbientEligibility(snapshot).reason).toBe("screen-surface");
	});

	it("requires a zetacode session without a guest signal", () => {
		const surface = makeSurface({ role: "zeta.other", main: [welcome] });
		expect(evaluateAmbientEligibility(makeSnapshot(surface)).reason).toBe("not-session");
	});

	it("stays eligible across resize, side rail and dialog changes", () => {
		const surface = makeSurface({
			main: [welcome],
			dock: [composer],
			side: [
				node("rail", "col", { role: "zeta.sidebar" }, ["rail-row"]),
				node("rail-row", "text", { text: "session" }),
			],
			layer: [
				node("ask", "overlay", { role: "zeta.ask" }, ["ask-body"]),
				node("ask-body", "text", { text: "Run it?" }),
			],
		});
		expect(evaluateAmbientEligibility(makeSnapshot(surface))).toMatchObject({ eligible: true, source: "nodes" });
		const resized = makeSnapshot(surface, { cols: 140, revision: 7 });
		expect(evaluateAmbientEligibility(resized)).toMatchObject({ eligible: true, source: "nodes" });
	});

	it("hides for an error banner in the layer", () => {
		const surface = makeSurface({
			main: [welcome],
			layer: [node("banner", "card", { role: "zeta.errorBanner", tone: "error" })],
		});
		expect(evaluateAmbientEligibility(makeSnapshot(surface)).reason).toBe("error");
	});

	it("hides on the first history message and shows again after the conversation is cleared", () => {
		const blank = makeSnapshot(makeSurface({ main: [welcome], dock: [composer] }));
		expect(evaluateAmbientEligibility(blank).eligible).toBe(true);

		const withUser = makeSnapshot(makeSurface({ main: [welcome, userMessage], dock: [composer] }));
		expect(evaluateAmbientEligibility(withUser)).toMatchObject({ eligible: false, reason: "history" });

		const withAssistant = makeSnapshot(makeSurface({ main: [welcome, assistantMessage] }));
		expect(evaluateAmbientEligibility(withAssistant).reason).toBe("history");

		const cleared = makeSnapshot(makeSurface({ main: [welcome], dock: [composer] }));
		expect(evaluateAmbientEligibility(cleared)).toMatchObject({ eligible: true, source: "nodes" });
	});

	it("hides for errors, including nested dock errors", () => {
		const topLevel = evaluateAmbientEligibility(makeSnapshot(makeSurface({ main: [welcome, errorCard] })));
		expect(topLevel.reason).toBe("error");
		const nestedDock = makeSurface({
			main: [welcome],
			dock: [
				node("hud", "col", { role: "zeta.hud" }, ["hud-error"]),
				node("hud-error", "text", { role: "zeta.error" }),
			],
		});
		expect(evaluateAmbientEligibility(makeSnapshot(nestedDock)).reason).toBe("error");
	});

	it("hides for tool and background activity, but ignores hidden nodes", () => {
		expect(evaluateAmbientEligibility(makeSnapshot(makeSurface({ main: [welcome, toolCard] }))).reason).toBe(
			"tool-activity",
		);
		const working = makeSurface({
			main: [welcome],
			dock: [
				node("status", "row", { role: "zeta.hud.status" }, ["working"]),
				node("working", "row", { role: "zeta.working" }),
			],
		});
		expect(evaluateAmbientEligibility(makeSnapshot(working)).reason).toBe("tool-activity");

		const hidden = node("hidden-user", "card", { role: "zeta.user", hidden: true });
		expect(evaluateAmbientEligibility(makeSnapshot(makeSurface({ main: [welcome, hidden] }))).eligible).toBe(true);
	});

	it("prefers the guest state node and still rejects a non-zero history", () => {
		const signal = (props: Record<string, unknown>) =>
			node("ambient-state", "status", { role: AMBIENT_STATE_ROLE, hidden: true, ...props });
		const empty = makeSurface({
			role: "zeta.other",
			main: [signal({ blank: true, messages: 0, error: false, tools: false })],
		});
		const emptyResult = evaluateAmbientEligibility(makeSnapshot(empty));
		expect(emptyResult).toMatchObject({ eligible: true, reason: "eligible", source: "guest" });
		expect(readAmbientGuestState(empty)).toEqual({ blank: true, messages: 0, error: false, tools: false });

		const liveDock = makeSurface({
			main: [welcome],
			dock: [signal({ blank: true, messages: 0, error: false, tools: false })],
		});
		expect(evaluateAmbientEligibility(makeSnapshot(liveDock))).toMatchObject({ eligible: true, source: "guest" });

		const history = makeSurface({ main: [signal({ blank: false, messages: 3, error: false, tools: false })] });
		expect(evaluateAmbientEligibility(makeSnapshot(history)).reason).toBe("history");

		const errored = makeSurface({ main: [signal({ blank: true, messages: 0, error: true, tools: false })] });
		expect(evaluateAmbientEligibility(makeSnapshot(errored)).reason).toBe("error");

		const busy = makeSurface({ main: [signal({ blank: true, messages: 0, error: false, tools: true })] });
		expect(evaluateAmbientEligibility(makeSnapshot(busy)).reason).toBe("tool-activity");
	});

	it("rejects a malformed guest signal and still lets visible content win", () => {
		const malformed = makeSurface({
			role: "zeta.other",
			main: [
				node("ambient-state", "status", { role: AMBIENT_STATE_ROLE, hidden: true, blank: true, messages: "0" }),
			],
		});
		expect(readAmbientGuestState(malformed)).toBeNull();
		expect(evaluateAmbientEligibility(makeSnapshot(malformed)).reason).toBe("not-session");

		const signal = node("ambient-state", "status", {
			role: AMBIENT_STATE_ROLE,
			hidden: true,
			blank: true,
			messages: 0,
			error: false,
			tools: false,
		});
		const contradictory = makeSurface({ main: [signal, userMessage] });
		expect(evaluateAmbientEligibility(makeSnapshot(contradictory)).reason).toBe("history");
	});

	it("finds the active surface the same way the mount does", () => {
		const first = makeSurface({ main: [welcome] });
		const second = { ...makeSurface({ main: [welcome] }), id: "second" };
		const snapshot = makeSnapshot(first, { activeSurfaceId: "second", surfaces: [first, second] });
		expect(activeAmbientSurface(snapshot)?.id).toBe("second");
	});
});

describe("ambient eligibility on live TspHost snapshots", () => {
	it("tracks open, first message and clear from real host frames", () => {
		const host = new TspHost({
			send: () => {},
			cols: () => 100,
			dark: true,
			activationTimeoutMs: 60_000,
		});
		try {
			host.accept(guest("q", { q: "hello", v: [1], app: "zetacode" }));
			host.accept(guest("o", { id: SURFACE_ID, mode: "inline", role: "zeta.session" }));
			host.accept(
				guest("f", {
					sf: SURFACE_ID,
					s: 1,
					ops: [
						["add", "main", SURFACE_ID, null, { id: "main", k: "col" }],
						["add", "welcome", "main", null, { id: "welcome", k: "card", p: { role: "zeta.welcome" } }],
						["add", "dock", SURFACE_ID, null, { id: "dock", k: "col" }],
					],
				}),
			);
			expect(evaluateAmbientEligibility(host.getSnapshot())).toMatchObject({
				eligible: true,
				source: "nodes",
			});

			host.accept(
				guest("f", {
					sf: SURFACE_ID,
					s: 2,
					ops: [["add", "user", "main", null, { id: "user", k: "card", p: { role: "zeta.user" } }]],
				}),
			);
			expect(evaluateAmbientEligibility(host.getSnapshot())).toMatchObject({
				eligible: false,
				reason: "history",
			});

			host.accept(guest("f", { sf: SURFACE_ID, s: 3, ops: [["del", "user"]] }));
			expect(evaluateAmbientEligibility(host.getSnapshot())).toMatchObject({
				eligible: true,
				source: "nodes",
			});
		} finally {
			host.dispose();
		}
	});
});
