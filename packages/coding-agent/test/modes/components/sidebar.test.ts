import { afterEach, beforeAll, describe, expect, it } from "bun:test";
import { UiNode } from "@linxiraos/pi-tui";
import { Settings, settings } from "@linxiraos/zeta/config/settings";
import { cfgTuiSidebarWidgets } from "@linxiraos/zeta/modes/settings";
import { publishBtwQueueUnread } from "../../../src/modes/view-model/overlays/btw-queue-badge";
import { SIDEBAR_WIDTH, SidebarComponent, type SidebarSources } from "../../../src/modes/components/sidebar";
import type { ObservableSession } from "../../../src/task/session-observer-registry";
import type { TodoPhase } from "../../../src/tools/details/todo";
import type { SegmentContext } from "../../../src/modes/view-model/status-line/types";

beforeAll(async () => {
	await Settings.init({ inMemory: true });
});

afterEach(() => {
	cfgTuiSidebarWidgets.clearOverride(settings);
	publishBtwQueueUnread(0);
});

function context(
	update: Partial<Pick<SegmentContext, "contextPercent" | "contextWindow" | "planMode">>,
): SegmentContext {
	return {
		contextPercent: null,
		contextWindow: 0,
		planMode: null,
		...update,
	} as unknown as SegmentContext;
}

function flatten(node: UiNode): UiNode[] {
	return [node, ...node.children().flatMap(flatten)];
}

function rolesOf(node: UiNode): string[] {
	return flatten(node)
		.map(child => {
			const props = child.props();
			return "role" in props ? props.role : undefined;
		})
		.filter((role): role is string => typeof role === "string");
}

function textOf(node: UiNode): string {
	return flatten(node)
		.map(child => {
			const props = child.props();
			return "text" in props ? props.text : undefined;
		})
		.filter((text): text is string => typeof text === "string")
		.join("\n");
}

const PHASES: TodoPhase[] = [
	{
		name: "Build",
		tasks: [
			{ content: "Wire the side region", status: "in_progress" },
			{ content: "Ship the sidebar", status: "completed" },
		],
	},
];

const SUBAGENT = {
	id: "sub-1",
	kind: "subagent",
	label: "Scout",
	agent: "scout",
	status: "active",
	lastUpdate: 0,
	progress: { currentTool: "rg" },
} as ObservableSession;

function fullSources(): SidebarSources {
	return {
		session: { getTodoPhases: () => PHASES },
		subagents: () => [SUBAGENT],
		mcp: {
			pending: new Set(["mcp-pending"]),
			connected: new Set(["mcp-connected"]),
			failed: new Map(),
		},
		git: () => ({
			branch: "feat/sidebar-mount",
			ahead: 1,
			behind: 0,
			staged: 1,
			unstaged: 2,
			untracked: 3,
			commits: [{ shortSha: "abc1234", subject: "Restore the rail", age: "now" }],
		}),
	};
}

describe("SidebarComponent", () => {
	it("builds context, todo, agent, MCP and Git panels from its sources", () => {
		const sidebar = new SidebarComponent(fullSources());
		const tree = sidebar.build(context({ contextPercent: 42, contextWindow: 200_000 }));

		expect(tree).not.toBeNull();
		const roles = rolesOf(tree!);
		expect(roles).toContain("zeta.sidebar");
		expect(roles).toContain("zeta.sidebar.separator");
		expect(roles).toContain("zeta.sidebar.context");
		expect(roles).toContain("zeta.sidebar.todos");
		expect(roles).toContain("zeta.sidebar.subagents");
		expect(roles).toContain("zeta.sidebar.mcp");
		expect(roles).toContain("zeta.sidebar.git");

		const text = textOf(tree!);
		expect(text).toContain("42%");
		expect(text).toContain("Wire the side region");
		expect(text).toContain("Ship the sidebar");
		expect(text).toContain("Scout");
		expect(text).toContain("MCP · 2 servers");
		expect(text).toContain("feat/sidebar-mount");
		expect(text).toContain("Restore the rail");
	});

	it("labels the todo panel as Plan Mode while plan mode is on", () => {
		const sidebar = new SidebarComponent({ session: { getTodoPhases: () => PHASES } });
		const text = textOf(sidebar.build(context({ planMode: { enabled: true, paused: false } }))!);
		expect(text).toContain("Plan Mode");
	});

	it("renders nothing when every source is empty", () => {
		const sidebar = new SidebarComponent({
			session: { getTodoPhases: () => [] },
			subagents: () => [],
			mcp: { pending: new Set(), connected: new Set(), failed: new Map() },
			git: () => null,
		});

		expect(sidebar.build(context({ contextPercent: null, contextWindow: 0 }))).toBeNull();
	});

	it("shows unread side questions and opens the queue from the entry", () => {
		let opened = 0;
		const sidebar = new SidebarComponent({
			session: { getTodoPhases: () => [] },
			openBtwQueue: () => {
				opened++;
			},
		});
		expect(sidebar.build(context({}))).toBeNull();

		publishBtwQueueUnread(3);
		const tree = sidebar.build(context({}));
		expect(tree).not.toBeNull();
		expect(rolesOf(tree!)).toContain("zeta.sidebar.btw");
		expect(textOf(tree!)).toContain("?3");
		expect(textOf(tree!)).toContain("3 unread");

		const entry = flatten(tree!).find(child => child.props().role === "zeta.sidebar.btw");
		expect(entry).toBeDefined();
		entry!.handlers.onAction?.("btw.queue", {} as never);
		expect(opened).toBe(1);

		publishBtwQueueUnread(0);
		expect(sidebar.build(context({}))).toBeNull();
	});

	it("keeps its fixed rail width", () => {
		expect(SIDEBAR_WIDTH).toBe(36);
	});

	it("registers third-party widgets only while tui.sidebarWidgets is on", () => {
		const sidebar = new SidebarComponent({ session: { getTodoPhases: () => [] } });
		sidebar.registerWidget({
			id: "custom",
			title: "Custom",
			order: 5,
			build: () => new UiNode("text", { text: "custom widget", role: "test.sidebar.custom" }),
		});
		expect(sidebar.build(context({}))).toBeNull();

		cfgTuiSidebarWidgets.override(settings, true);
		expect(textOf(sidebar.build(context({}))!)).toContain("custom widget");

		sidebar.unregisterWidget("custom");
		expect(sidebar.build(context({}))).toBeNull();
	});
});
