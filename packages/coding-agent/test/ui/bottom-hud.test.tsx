/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The closed sidebar's bottom HUD (ADR-0207 D7): the plan on the left and the
 * running agents on the right in one composite slot. The halves split 50/50
 * with a one-cell gap, stack under 60 columns, keep only their headers under
 * 40, peek the active TODO stage on hover and pin it on a click.
 *
 * The last case is the regression: with the rail configured but collapsed,
 * both halves must be on screen (the old `#railShown()` gate hid the agents).
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createRoot, resolveChildren, setNativeRenderingForTest, signal, type UiNode } from "@linxiraos/pi-tui";
import { type Block, paintNode, staticEnvironment } from "@linxiraos/pi-tui/term/paint";
import { stripEscapes } from "@linxiraos/pi-tui/text/ansi";
import { CONSERVATIVE_EMOJI } from "@linxiraos/pi-tui/theme/contract";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";
import { resetSettingsForTest, Settings } from "../../src/config/settings";
import { SidebarComponent } from "../../src/modes/components/sidebar";
import type { StatusLineSettings } from "../../src/modes/view-model/status-line/types";
import type { TodoPhase } from "../../src/tools/details/todo";
import { BottomHud, SubagentHudModel, type SubagentEntry, TodoHudModel } from "../../src/ui/dock";
import { initTheme } from "../../src/ui/theme/service";
import { createModeTerminal, type ModeTerminal } from "../helpers/mode-terminal";
import { corpusStatusFacts } from "./status/fixture";

const PHASES: readonly TodoPhase[] = [
	{
		name: "Investigate",
		tasks: [
			{ content: "Read greet.ts", status: "completed" },
			{ content: "List callers", status: "in_progress" },
			{ content: "Trace the call", status: "pending" },
		],
	},
	{
		name: "Change",
		tasks: [{ content: "Rename it", status: "pending" }],
	},
];

const AGENTS: readonly SubagentEntry[] = [
	{ id: "Alpha", displayId: "Alpha", description: "Read the parser" },
	{ id: "Beta", displayId: "Beta", description: "Run the tests" },
];

const env = staticEnvironment(loadThemeSync("dark"));

/** The HUD's nodes at `width`, plus plain rows. */
function paint(
	width: number,
	todo = todoModel(),
	agents = agentsModel(),
): { root: UiNode; block: Block; rows: string[] } {
	return createRoot(dispose => {
		try {
			const root = resolveChildren(<BottomHud todo={todo} agents={agents} />)()[0]!;
			const block = paintNode(env, root, width);
			return { root, block, rows: block.rows.map(row => stripEscapes(row)) };
		} finally {
			dispose();
		}
	});
}

function todoModel(): TodoHudModel {
	const model = new TodoHudModel();
	model.phases.set(PHASES);
	return model;
}

function agentsModel(): SubagentHudModel {
	const model = new SubagentHudModel();
	model.entries.set(AGENTS);
	return model;
}

/** The TODO half's node below the composite root. */
function todoHalf(root: UiNode): UiNode {
	const half = root.children().find(node => node.props().role === "zeta.hud.bottom.todo");
	if (!half) throw new Error("no TODO half");
	return half;
}

let term: ModeTerminal | undefined;

beforeEach(() => {
	setNativeRenderingForTest(false);
	initTheme({
		dark: "dark",
		light: "light",
		capabilities: {
			truecolor: true,
			colors: 16_777_216,
			dark: true,
			emoji: CONSERVATIVE_EMOJI,
			styledUnderlines: false,
		},
	});
});

afterEach(async () => {
	if (term) {
		await term.frame.shell.stop().catch(() => undefined);
		term.dispose();
		term = undefined;
	}
	resetSettingsForTest();
	env.setHover(null);
});

describe("bottom HUD", () => {
	test("splits 50/50 with a one-cell gap and both headers on one row", () => {
		const { rows, block } = paint(80);
		expect(rows.length).toBeGreaterThanOrEqual(1);
		const header = rows[0]!;
		// The TODO half's content starts after the horizontal inset; the agents
		// half begins at column 40 (39 cells + the one-cell gap).
		expect(header.indexOf("TODO")).toBe(1);
		expect(header.indexOf("Subagents")).toBe(41);
		expect(header).toContain("List callers");
		expect(header).toContain("2 running");
		// Both headers and the agent rows are clickable with the canonical ids.
		const acts = new Set(block.hits?.map(hit => hit.act));
		expect(acts.has("hud.bottom.todo.toggle")).toBe(true);
		expect(acts.has("agents.hub.open")).toBe(true);
		expect(acts.has("agents.agent.open:Alpha")).toBe(true);
		expect(acts.has("agents.agent.open:Beta")).toBe(true);
	});

	test("stacks the halves under 60 columns", () => {
		const { rows } = paint(55);
		expect(rows[0]).toContain("TODO");
		expect(rows[0]).not.toContain("Subagents");
		expect(rows[1]).toBe("");
		expect(rows[2]).toContain("Subagents");
		expect(rows[2]).not.toContain("TODO");
	});

	test("draws only the headers under 40 columns", () => {
		const { rows } = paint(39);
		expect(rows).toHaveLength(3);
		expect(rows[0]).toContain("TODO");
		expect(rows[2]).toContain("Subagents");
		// The summary row is the header: stage tasks and agent rows are cropped.
		expect(rows.join("\n")).not.toContain("Trace the call");
		expect(rows.join("\n")).not.toContain("Read greet.ts");
		expect(rows.join("\n")).not.toContain("Alpha");
	});

	test("hover peeks the active stage and bands the half, without pinning it", () => {
		const collapsed = paint(80);
		expect(collapsed.rows.join("\n")).not.toContain("Trace the call");

		createRoot(dispose => {
			try {
				const root = resolveChildren(<BottomHud todo={todoModel()} agents={agentsModel()} />)()[0]!;
				env.setHover({ node: todoHalf(root) });
				const hovered = paintNode(env, root, 80);
				const plain = hovered.rows.map(row => stripEscapes(row));
				expect(plain.join("\n")).toContain("Trace the call");
				expect(plain.join("\n")).toContain("Read greet.ts");
				expect(hovered.rows[0]).toContain("\x1b[48;");
				env.setHover(null);
				const cleared = paintNode(env, root, 80);
				expect(cleared.rows.map(row => stripEscapes(row)).join("\n")).not.toContain("Trace the call");
			} finally {
				dispose();
			}
		});
	});

	test("a click pins the active stage and a second click folds it", () => {
		const model = todoModel();
		const agents = agentsModel();
		createRoot(dispose => {
			try {
				const root = resolveChildren(<BottomHud todo={model} agents={agents} />)()[0]!;
				const collapsed = paintNode(env, root, 80)
					.rows.map(row => stripEscapes(row))
					.join("\n");
				expect(collapsed).not.toContain("Trace the call");
				root.handlers.onAction?.("hud.bottom.todo.toggle", {} as never);
				const pinned = paintNode(env, root, 80)
					.rows.map(row => stripEscapes(row))
					.join("\n");
				expect(pinned).toContain("Trace the call");
				root.handlers.onAction?.("hud.bottom.todo.toggle", {} as never);
				const folded = paintNode(env, root, 80)
					.rows.map(row => stripEscapes(row))
					.join("\n");
				expect(folded).not.toContain("Trace the call");
			} finally {
				dispose();
			}
		});
	});

	test("routes the hub header and each agent row through the HUD model", () => {
		const model = todoModel();
		const agents = agentsModel();
		const opened: string[] = [];
		agents.onHub = () => opened.push("hub");
		agents.onOpenAgent = id => opened.push(id);
		createRoot(dispose => {
			try {
				const root = resolveChildren(<BottomHud todo={model} agents={agents} />)()[0]!;
				root.handlers.onAction?.("agents.hub.open", {} as never);
				root.handlers.onAction?.("agents.agent.open:Beta", {} as never);
				expect(opened).toEqual(["hub", "Beta"]);
			} finally {
				dispose();
			}
		});
	});

	test("natively folds the plan until a click pins it and peeks it as a hover card", () => {
		setNativeRenderingForTest(true);
		try {
			createRoot(dispose => {
				try {
					const root = resolveChildren(<BottomHud todo={todoModel()} agents={agentsModel()} />)()[0]!;
					const half = todoHalf(root);
					const treeNode = half.children().find(node => node.props().role === "zeta.hud.bottom.todo.tree");
					expect(treeNode).toBeDefined();
					expect(treeNode!.props().hidden).toBe(true);
					expect(half.props().hovercard).toMatchObject({ k: "tree" });
					root.handlers.onAction?.("hud.bottom.todo.toggle", {} as never);
					const pinnedTree = todoHalf(root)
						.children()
						.find(node => node.props().role === "zeta.hud.bottom.todo.tree");
					expect(pinnedTree).toBeDefined();
					expect(pinnedTree!.props().hidden).toBeUndefined();
				} finally {
					dispose();
				}
			});
		} finally {
			setNativeRenderingForTest(false);
		}
	});

	test("a collapsed sidebar shows both halves in the dock (regression)", async () => {
		await Settings.init({ inMemory: true, overrides: { "startup.quiet": true } });
		term = createModeTerminal({ columns: 130, rows: 24 });
		term.frame.hud.todo.phases.set(PHASES);
		term.frame.hud.subagents.entries.set(AGENTS);
		const facts = signal({ ...corpusStatusFacts(), context: { tokens: 50_000, window: 200_000, percent: 25 } });
		term.frame.setStatusLine({ settings: signal({ preset: "default" } satisfies StatusLineSettings), facts }, null);
		term.frame.setSidebar(
			new SidebarComponent({
				session: { getTodoPhases: () => [...PHASES] },
				subagents: () => [],
			}),
		);
		term.frame.setSidebarEnabled(true);
		await term.start();
		await term.settle();
		expect(term.frame.sidebarVisible()).toBe(true);
		expect(term.screen().some(row => row.includes("TODO"))).toBe(false);

		term.frame.toggleAgentPanel();
		expect(term.frame.sidebarVisible()).toBe(false);
		await term.waitFor(rows => rows.some(row => row.includes("TODO") && row.includes("Subagents")));
		const row = term.screen().find(line => line.includes("TODO") && line.includes("Subagents"));
		expect(row).toBeDefined();
		// The plan is left of the agents half on the same row.
		expect(row!.indexOf("TODO")).toBeLessThan(row!.indexOf("Subagents"));
	});
});
