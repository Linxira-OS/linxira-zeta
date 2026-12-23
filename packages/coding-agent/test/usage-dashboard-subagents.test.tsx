/** @jsxImportSource @linxiraos/pi-tui */
/**
 * Contract: `/usage` separates the main agent's own spend from subagents, and
 * its subagent rows summarize outcome/success and open the selected agent.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "bun:test";
import { visibleWidth } from "@linxiraos/pi-tui/text/width";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";
import { createTestTerminal } from "@linxiraos/pi-tui/testing/terminal";
import { AgentRegistry } from "../src/registry/agent-registry";
import { SessionObserverRegistry } from "../src/task/session-observer-registry";
import { summarizeUsageSubagents } from "../src/modes/view-model/overlays/usage-dashboard-subagents";
import { UsageDashboard } from "../src/ui/overlays/panels/usage-dashboard";
import {
	type UsageDashboardSubagentsSummary,
	type UsageDashboardSessionSummary,
	UsageDashboardModel,
} from "../src/ui/overlays/panels/usage-dashboard-model";

const DARK = loadThemeSync("dark");
const ROOT_SESSION = "/work/sessions/root.jsonl";
const CHILD_SESSION = "/work/sessions/root/worker.jsonl";
const FOREIGN_SESSION = "/work/sessions/other/worker.jsonl";

function summaryForTest(): UsageDashboardSubagentsSummary {
	return {
		rows: [
			{
				id: "Main/worker-a",
				name: "Worker A",
				outcome: "completed",
				tokens: 1_500,
				requests: 3,
				tools: 2,
				cost: 0.25,
				durationMs: 3_000,
				speed: 500,
			},
			{
				id: "Main/worker-b",
				name: "Worker B",
				outcome: "aborted",
				tokens: 500,
				requests: 1,
				tools: 1,
				cost: 0.05,
				durationMs: 1_000,
				speed: 500,
			},
		],
		count: 2,
		running: 0,
		completed: 1,
		failed: 0,
		aborted: 1,
		successRate: 0.5,
		cost: 0.3,
		tokens: 2_000,
		requests: 4,
		averageCost: 0.15,
		averageTokens: 1_000,
		averageRequests: 2,
	};
}

const session: UsageDashboardSessionSummary = {
	id: "root",
	title: "Usage test",
	model: "anthropic/claude-test",
	requests: 7,
	totalTokens: 4_000,
	cost: 1.25,
	ownCost: 0.95,
	ownTokens: 2_000,
	ownRequests: 7,
};

function click(term: ReturnType<typeof createTestTerminal>, label: string): void {
	term.render();
	const rows = term.screen();
	const row = rows.findIndex(line => line.includes(label));
	if (row < 0) throw new Error(`No row contains ${JSON.stringify(label)}:\n${rows.join("\n")}`);
	const col = visibleWidth(rows[row]!.slice(0, rows[row]!.indexOf(label)));
	term.mouse({ row, col, button: "left", action: "press", mods: [] });
	term.render();
}

describe("usage dashboard subagent summary", () => {
	beforeAll(() => {
		process.env.TZ = "UTC";
	});

	it("counts only the current session's subagents and separates main spend", () => {
		const registry = new AgentRegistry();
		registry.register({ id: "Main", displayName: "Main", kind: "main", session: null, status: "running" });
		registry.register({
			id: "Main/completed",
			displayName: "Completed",
			kind: "sub",
			parentId: "Main",
			session: null,
			sessionFile: CHILD_SESSION,
			status: "parked",
			history: { metrics: { tokens: 1_000, requests: 2, tools: 1, cost: 0.1, durationMs: 2_000 } },
			lifecycle: { acceptedAt: 10 },
		});
		registry.register({
			id: "Main/aborted",
			displayName: "Aborted",
			kind: "sub",
			parentId: "Main",
			session: null,
			sessionFile: `${CHILD_SESSION}.killed.jsonl`,
			status: "aborted",
			history: { metrics: { tokens: 300, requests: 1, tools: 0, cost: 0.05, durationMs: 1_000 } },
		});
		registry.register({
			id: "Main/advisor",
			displayName: "Advisor",
			kind: "advisor",
			parentId: "Main",
			session: null,
			sessionFile: `${CHILD_SESSION}.advisor.jsonl`,
			status: "parked",
		});
		registry.register({
			id: "Other/worker",
			displayName: "Other",
			kind: "sub",
			parentId: "Other",
			session: null,
			sessionFile: FOREIGN_SESSION,
			status: "parked",
			history: { metrics: { tokens: 9_999, requests: 99, tools: 99, cost: 9.99, durationMs: 1 } },
		});

		const observers = new SessionObserverRegistry();
		const summary = summarizeUsageSubagents({
			refs: registry.list(),
			observers,
			rootSessionFile: ROOT_SESSION,
		});
		expect(summary.count).toBe(2);
		expect(summary.completed).toBe(1);
		expect(summary.aborted).toBe(1);
		expect(summary.successRate).toBe(0.5);
		expect(summary.cost).toBeCloseTo(0.15);
		expect(summary.tokens).toBe(1_300);
		expect(summary.averageCost).toBeCloseTo(0.075);
		expect(summary.averageTokens).toBe(650);
	});

	it("renders main usage, subagent averages and a clickable subagent row", () => {
		const opened: string[] = [];
		const model = new UsageDashboardModel({
			reports: [],
			session,
			subagents: summaryForTest(),
			renderDetail: () => "",
			loadActivity: async push => push([]),
			onOpenSubagent: id => opened.push(id),
			onClose: () => {},
			terminalRows: () => 30,
			now: () => 0,
		});
		const term = createTestTerminal(() => ({ layer: <UsageDashboard model={model} /> }), {
			columns: 100,
			rows: 30,
			theme: DARK,
		});
		try {
			term.render();
			const text = term.screen().join("\n");
			expect(text).toContain("Main agent");
			expect(text).toContain("2 subagents");
			expect(text).toContain("avg $0.15 per subagent");
			expect(text).toContain("success rate 50%");
			expect(text).toContain("Worker A");
			click(term, "Worker A");
			expect(opened).toEqual(["Main/worker-a"]);
		} finally {
			term.dispose();
		}
	});

	afterAll(() => {
		vi.restoreAllMocks();
	});
});
