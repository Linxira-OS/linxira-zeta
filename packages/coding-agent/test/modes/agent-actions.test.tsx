/** @jsxImportSource @linxiraos/pi-tui */
/**
 * ADR-0207 D8: every agent link is `agents.hub.open` or
 * `agents.agent.open:<id>`, on every surface, and the one routing table reads
 * those ids. The pre-D8 spellings (`subagents.*`, `agents.open`, `focus:<id>`)
 * may not come back into a dock, sidebar or pill renderer.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { createRoot, resolveChildren, type UiNode } from "@linxiraos/pi-tui";
import { paintNode, staticEnvironment } from "@linxiraos/pi-tui/term/paint";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";
import { Settings, resetSettingsForTest } from "../../src/config/settings";
import { SidebarComponent } from "../../src/modes/components/sidebar";
import type { SegmentContext } from "../../src/modes/view-model/status-line/types";
import { AGENTS_AGENT_OPEN, AGENTS_HUB_OPEN, agentOpenAction, parseAgentAction } from "../../src/ui/components/actions";
import { HudPills, HudPillsModel, SubagentHud, SubagentHudModel } from "../../src/ui/dock";

const CONTEXT = { contextPercent: null, contextWindow: null, planMode: null } as unknown as SegmentContext;
const ENV = staticEnvironment(loadThemeSync("dark"));

/** Every node under `nodes`, depth first. */
function walk(nodes: readonly UiNode[], out: UiNode[] = []): UiNode[] {
	for (const node of nodes) {
		out.push(node);
		walk(node.children(), out);
	}
	return out;
}

/** Every `actions.click` a node tree carries. */
function clicks(nodes: readonly UiNode[]): string[] {
	const acts: string[] = [];
	for (const node of walk(nodes)) {
		const click = node.props().actions?.click;
		if (typeof click === "string") acts.push(click);
	}
	return acts;
}

describe("agent action ids", () => {
	beforeEach(async () => {
		await Settings.init({ inMemory: true, overrides: { "startup.quiet": true } });
	});

	afterEach(() => {
		resetSettingsForTest();
	});

	it("reads the hub and a specific agent from the canonical ids only", () => {
		expect(parseAgentAction(AGENTS_HUB_OPEN)).toEqual({ hub: true });
		expect(parseAgentAction(agentOpenAction("Worker"))).toEqual({ agentId: "Worker" });
		expect(parseAgentAction(AGENTS_AGENT_OPEN)).toBeUndefined();
		expect(parseAgentAction("subagents.focus=Worker")).toBeUndefined();
		expect(parseAgentAction("subagents.hub")).toBeUndefined();
		expect(parseAgentAction("agents.open")).toBeUndefined();
		expect(parseAgentAction("focus:Worker")).toBeUndefined();
	});

	it("the dock HUD paints the canonical ids", () => {
		const model = new SubagentHudModel();
		model.entries.set([
			{ id: "Worker", displayId: "Worker", description: "building" },
			{ id: "Scout", displayId: "Scout", description: "reading" },
			{ id: "Tester", displayId: "Tester", description: "testing" },
			{ id: "Writer", displayId: "Writer", description: "writing" },
		]);
		model.onHub = () => {};
		model.onOpenAgent = () => {};
		createRoot(dispose => {
			try {
				const root = resolveChildren(<SubagentHud model={model} />)()[0]!;
				const acts = new Set((paintNode(ENV, root, 80).hits ?? []).map(hit => hit.act));
				expect(acts.has(AGENTS_HUB_OPEN)).toBe(true);
				expect(acts.has(agentOpenAction("Worker"))).toBe(true);
				expect(acts.has("hud.subagents.toggle")).toBe(true);
				for (const act of acts) expect(act?.startsWith("subagents.")).not.toBe(true);
			} finally {
				dispose();
			}
		});
	});

	it("the HUD pill and the sidebar use the same ids", () => {
		const pills = new HudPillsModel();
		pills.agentsRunning.set(1);
		pills.agentsInSession.set(1);
		createRoot(dispose => {
			try {
				const root = resolveChildren(HudPills({ model: pills }))()[0]!;
				const acts = clicks([root]);
				expect(acts).toContain(AGENTS_HUB_OPEN);
				expect(acts).not.toContain("agents.open");
			} finally {
				dispose();
			}
		});

		const sidebar = new SidebarComponent({
			session: { getTodoPhases: () => [] },
			subagents: () => [
				{
					id: "Worker",
					kind: "subagent",
					label: "Worker",
					status: "active",
					activity: "running",
					lastUpdate: 0,
				},
			],
			openSubagents: () => {},
			openSubagentActivity: () => {},
		});
		const tree = sidebar.build(CONTEXT);
		expect(tree).not.toBeNull();
		const acts = clicks([tree!]);
		expect(acts).toContain(AGENTS_HUB_OPEN);
		expect(acts).toContain(agentOpenAction("Worker"));
		expect(acts).not.toContain("open");
		expect(acts).not.toContain("activity");
	});

	it("no renderer outside the task-card boundary emits a pre-D8 spelling", () => {
		const surfaces = [
			"ui/dock/subagents.tsx",
			"ui/dock/pills.tsx",
			"ui/dock/bottom-hud.tsx",
			"ui/styles/dock/subagents.ts",
			"ui/styles/dock/bottom-hud.ts",
			"modes/components/sidebar.ts",
		];
		const legacy = ["subagents.focus", "subagents.activity", "subagents.hub", '"agents.open"', "focus:"];
		for (const file of surfaces) {
			const source = readFileSync(path.join(import.meta.dir, "../../src", file), "utf8");
			for (const spelling of legacy) expect(source).not.toContain(spelling);
		}
	});
});
