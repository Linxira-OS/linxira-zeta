/**
 * The work tape: one lane per tray item in glance order, spans from recorded calls and job
 * lifetimes with real starts and ends, an empty tape with nothing in flight, and the feed's
 * open/close/navigation actions.
 */
import { describe, expect, it, vi } from "bun:test";
import { isUiNode, type JSXNode, type UiNode } from "@linxiraos/pi-tui";
import type { AsyncJob } from "@linxiraos/zeta/async/job-manager";
import {
	buildTape,
	buildTrayItems,
	TrayFeed,
	type TrayHost,
	type TrayInput,
	TrayMemory,
} from "@linxiraos/zeta/modes/tray";
import type { AgentRecordLike } from "@linxiraos/zeta/registry/agent-hub-types";
import type { ObservableSession } from "@linxiraos/zeta/task/session-observer-registry";
import type { AgentProgress } from "@linxiraos/zeta/task/task-details";
import { Tape, type TapeView } from "../../src/ui/dock/tape";
import { TrayModel } from "../../src/ui/dock/tray";

/** Every node under `value` (accessors read, lists flattened), depth first. */
function nodes(value: JSXNode): UiNode[] {
	if (value === undefined || value === null || typeof value === "boolean" || value === "") return [];
	if (Array.isArray(value)) return value.flatMap(item => nodes(item as JSXNode));
	if (typeof value === "function") return nodes(value());
	if (!isUiNode(value)) return [];
	return [value, ...value.children().flatMap(child => nodes(child))];
}

function byRole(value: JSXNode, role: string): UiNode[] {
	return nodes(value).filter(node => node.props().role === role);
}

function progress(id: string, overrides: Partial<AgentProgress> = {}): AgentProgress {
	return {
		index: 0,
		id,
		agent: "task",
		agentSource: "bundled",
		status: "running",
		task: `${id}'s assignment`,
		recentTools: [],
		recentOutput: [],
		toolCount: 2,
		requests: 1,
		tokens: 100,
		cost: 0.25,
		durationMs: 4_000,
		...overrides,
	};
}

function observed(
	id: string,
	status: ObservableSession["status"],
	overrides: Partial<AgentProgress> = {},
	extra: Partial<ObservableSession> = {},
): ObservableSession {
	return {
		id,
		kind: "subagent",
		label: id,
		description: `${id} work`,
		status,
		lastUpdate: 6_000,
		progress: progress(id, overrides),
		progressAt: 5_000,
		...extra,
	};
}

function ref(id: string, status: AgentRecordLike["status"]): AgentRecordLike {
	return {
		id,
		displayName: id,
		kind: "sub",
		parentId: "Main",
		status,
		session: null,
		sessionFile: null,
		createdAt: 1_000,
		lastActivity: 6_000,
	};
}

function job(id: string, overrides: Partial<AsyncJob> = {}): AsyncJob {
	return {
		id,
		type: "bash",
		status: "running",
		startTime: 2_000,
		label: id,
		ownerId: "Main",
		...overrides,
	} as AsyncJob;
}

function input(parts: {
	sessions?: ObservableSession[];
	refs?: AgentRecordLike[];
	jobs?: AsyncJob[];
	now?: number;
}): TrayInput {
	return {
		sessions: parts.sessions ?? [],
		refs: parts.refs ?? [],
		unread: () => 0,
		agentJob: () => undefined,
		jobs: parts.jobs ?? [],
		consumed: () => true,
		widget: () => undefined,
		showAgents: true,
		canOpen: () => true,
		reviving: () => false,
		now: parts.now ?? 7_000,
	};
}

/** The `Scout` calls: read then a failed edit, with a bash call open at the live edge. */
function scoutProgress(): AgentProgress {
	return progress("Scout", {
		recentTools: [
			{ tool: "edit", args: "b.ts", argsKey: "path", isError: true, endMs: 3_000 },
			{ tool: "read", args: "a.ts", argsKey: "path", endMs: 2_000 },
		],
		currentTool: "bash",
		currentToolArgs: "ls",
		currentToolArgsKey: "command",
		currentToolStartMs: 4_000,
	});
}

describe("work tape", () => {
	it("records each call's real bounds and leaves the running call open at the live edge", () => {
		const memory = new TrayMemory();
		const sessions = [observed("Scout", "active", scoutProgress())];
		const refs = [ref("Scout", "running")];
		const now = 7_000;
		const built = buildTrayItems(input({ sessions, refs, now }), memory);
		const view = buildTape(input({ sessions, refs, now }), memory, built.items);

		expect(view.start).toBe(1_000);
		expect(view.now).toBe(now);
		const lane = view.lanes.find(candidate => candidate.ref === "Scout");
		expect(lane).toBeDefined();
		expect(lane!.spans).toEqual([
			{ t0: 1_000, t1: 2_000, state: "ok", label: "Read a.ts", target: { kind: "file", value: "a.ts" } },
			{ t0: 2_000, t1: 3_000, state: "err", label: "Edit b.ts", target: { kind: "file", value: "b.ts" } },
			{ t0: 4_000, t1: undefined, state: "run", label: "Bash ls", target: undefined },
		]);
		expect(lane!.meta).toContain("6.0s");
	});

	it("closes the open call and records the result when the agent settles", () => {
		const memory = new TrayMemory();
		const refs = [ref("Scout", "running")];
		const live = [observed("Scout", "active", scoutProgress())];
		buildTrayItems(input({ sessions: live, refs, now: 7_000 }), memory);

		const settledProgress = scoutProgress();
		settledProgress.status = "completed";
		settledProgress.currentTool = undefined;
		settledProgress.currentToolStartMs = undefined;
		settledProgress.recentOutput = ["All set"];
		settledProgress.durationMs = 5_000;
		const settled = [observed("Scout", "completed", settledProgress, { lastUpdate: 6_000, progressAt: 6_000 })];
		const idle = [ref("Scout", "idle")];
		const built = buildTrayItems(input({ sessions: settled, refs: idle, now: 7_000 }), memory);
		const view = buildTape(input({ sessions: settled, refs: idle, now: 7_000 }), memory, built.items);
		const lane = view.lanes.find(candidate => candidate.ref === "Scout")!;

		expect(lane.spans).toHaveLength(4);
		expect(lane.spans[2]).toMatchObject({ t0: 4_000, t1: 6_000, state: "ok", label: "Bash ls" });
		expect(lane.spans[3]).toEqual({ t0: 6_000, t1: 6_000, state: "ok", label: "Done: All set", target: undefined });
		for (const span of lane.spans) expect(span.t1 === undefined || span.t1 >= span.t0).toBe(true);
	});

	it("keeps the tray's lane order, with the done card's agents in the card's place", () => {
		const memory = new TrayMemory();
		const items = buildTrayItems(
			input({
				sessions: [observed("Scout", "active", scoutProgress())],
				refs: [ref("Scout", "running")],
				jobs: [job("bg_1")],
				now: 7_000,
			}),
			memory,
		).items;
		const view = buildTape(input({ now: 7_000 }), memory, items);
		expect(view.lanes.map(lane => `${lane.kind}:${lane.ref}`)).toEqual(
			items.flatMap(item =>
				item.item === "done" ? item.entries.map(entry => `agent:${entry.id}`) : [`${item.item}:${item.ref}`],
			),
		);
		// The job's lifetime is its own span, still open while it runs.
		const bg = view.lanes.find(lane => lane.ref === "bg_1")!;
		expect(bg.spans).toEqual([
			{ t0: 2_000, t1: undefined, state: "run", label: "bg_1", target: undefined },
		]);
	});

	it("is empty, with the axis at now, when the tray has nothing", () => {
		expect(buildTape(input({ now: 9_000 }), new TrayMemory(), [])).toEqual({ start: 9_000, now: 9_000, lanes: [] });
	});

	it("sends a lane's thread act with its ref and follows the live view", () => {
		const calls: [string, string][] = [];
		const view: TapeView = {
			start: 1_000,
			now: 6_000,
			lanes: [
				{
					ref: "Scout",
					name: "Scout",
					kind: "agent",
					status: "running",
					meta: "5s",
					spans: [{ t0: 1_000, t1: undefined, state: "run", label: "Read a.ts", target: undefined }],
				},
			],
		};
		const root = Tape({ view: () => view, onAction: (act, value) => calls.push([act, value]) });
		const tape = byRole(root, "zeta.tape")[0]!;
		expect(tape.props()).toMatchObject({ start: 1_000, now: 6_000, follow: true });
		const lane = byRole(root, "zeta.tape.lane")[0]!;
		expect(lane.props()).toMatchObject({ ref: "Scout", name: "Scout", kind: "agent", status: "running", meta: "5s" });
		expect(byRole(root, "zeta.tape.span")[0]!.props()).toMatchObject({
			t0: 1_000,
			state: "run",
			label: "Read a.ts",
		});
		tape.handlers.onAction?.("tray.thread=Scout", {
			type: "action",
			key: "",
			act: "tray.thread=Scout",
			mods: [],
		});
		expect(calls).toEqual([["tray.thread", "Scout"]]);
	});
});

describe("the tray feed's tape", () => {
	function setup() {
		const sessions = [observed("Scout", "active", scoutProgress())];
		const refs = [ref("Scout", "running")];
		const host: TrayHost = {
			input: () => input({ sessions, refs, jobs: [job("bg_1")], now: 7_000 }),
			main: () => "working",
			focusAgent: vi.fn(),
			showJobsSheet: vi.fn(),
			openThread: vi.fn(() => true),
			showTape: vi.fn(),
			steer: vi.fn(),
			stopTurn: vi.fn(),
			killAgent: vi.fn(),
			retryAgent: vi.fn(),
			retryJob: vi.fn(),
			cancelJob: vi.fn(),
		};
		const model = new TrayModel();
		const feed = new TrayFeed(host, model);
		return { feed, model, host };
	}

	it("opens on `fleet.tape=on` and closes on `fleet.tape=off`, mounting and unmounting the sheet", () => {
		const { feed, model, host } = setup();
		feed.refresh();
		expect(model.tape()).toBeUndefined();

		feed.act("fleet.tape", "on");
		expect(host.showTape).toHaveBeenLastCalledWith(true);
		expect(feed.tapeOpen).toBe(true);
		expect(model.tape()!.lanes.map(lane => lane.ref)).toEqual(["Scout", "bg_1"]);

		// A second `on` changes nothing.
		feed.act("fleet.tape", "on");
		expect(host.showTape).toHaveBeenCalledTimes(1);

		feed.act("fleet.tape", "off");
		expect(host.showTape).toHaveBeenLastCalledWith(false);
		expect(feed.tapeOpen).toBe(false);
		expect(model.tape()).toBeUndefined();
		feed.dispose();
	});

	it("takes the tape's lane act as the tray's thread act", () => {
		const { feed, host } = setup();
		feed.refresh();
		feed.act("fleet.tape", "on");
		feed.act("tray.thread", "Scout");
		expect(host.openThread).toHaveBeenCalledWith("Scout");
		feed.dispose();
	});
});
