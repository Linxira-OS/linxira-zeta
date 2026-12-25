/**
 * The sidebar's todo panel draws the dock HUD's own stage window as a tree:
 * one parent row per phase with its tasks under it, every phase when the plan
 * is opened (a completed phase's tasks stay visible instead of folding to one
 * row), and a folded window that the `… n more` row's click opens.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { UiNode } from "@linxiraos/pi-tui";
import type { TspText, TspTreeNode } from "@linxiraos/pi-wire";
import { resetSettingsForTest, Settings } from "../../../src/config/settings";
import { SidebarComponent } from "../../../src/modes/components/sidebar";
import type { SegmentContext } from "../../../src/modes/view-model/status-line/types";
import { type TodoItem, type TodoPhase } from "../../../src/tools/details/todo";

/** Only the context gauge and plan mode are read from the full bar context. */
const CONTEXT = { contextPercent: null, contextWindow: null, planMode: null } as unknown as SegmentContext;

const TODOS_TOGGLE = "sidebar.todos.toggle";

/** The props the assertions read; a `UiNode`'s own props type is the union of every kind. */
interface ReadProps {
	role?: string;
	text?: string;
	nodes?: readonly TspTreeNode[];
	actions?: { click?: string };
}

/** `[task, status]…` as the phases the session serves. */
function phase(name: string, ...tasks: readonly (readonly [string, TodoItem["status"]])[]): TodoPhase {
	return { name, tasks: tasks.map(([content, status]) => ({ content, status })) };
}

function props(node: UiNode): ReadProps {
	return node.props() as ReadProps;
}

function findAll(node: UiNode, role: string, out: UiNode[] = []): UiNode[] {
	if (props(node).role === role) out.push(node);
	for (const child of node.children()) findAll(child, role, out);
	return out;
}

/** The panel's one node carrying `role`. */
function one(root: UiNode, role: string): UiNode {
	const hits = findAll(root, role);
	expect(hits).toHaveLength(1);
	return hits[0]!;
}

function build(sidebar: SidebarComponent): UiNode {
	const root = sidebar.build(CONTEXT);
	expect(root).not.toBeNull();
	return root!;
}

/** What a click on the node runs: the handler set the pointer's hit bubbles to. */
function click(node: UiNode, act: string): void {
	node.handlers.onAction?.(act, { type: "action", key: "", act, mods: [] });
}

function treeNodes(root: UiNode): readonly TspTreeNode[] {
	return props(one(root, "zeta.sidebar.todos.tree")).nodes ?? [];
}

function labelText(label: TspText): string {
	return typeof label === "string" ? label : label.map(span => span.t).join("");
}

/** Rows the tree paints: a folded node's children do not count. */
function rows(nodes: readonly TspTreeNode[]): number {
	return nodes.reduce((total, node) => total + 1 + (node.open ? rows(node.children ?? []) : 0), 0);
}

beforeEach(async () => {
	await Settings.init({ inMemory: true, overrides: { "startup.quiet": true } });
});

afterEach(() => {
	resetSettingsForTest();
});

describe("sidebar todo panel", () => {
	it("renders a parent row per phase with that phase's tasks beneath it", () => {
		const sidebar = new SidebarComponent({
			session: {
				getTodoPhases: () => [
					phase("Investigate", ["read the rail", "completed"], ["trace the HUD", "in_progress"]),
					phase("Ship", ["wire the click", "pending"]),
				],
			},
		});

		const root = build(sidebar);
		expect(props(root).role).toBe("zeta.sidebar");
		expect(props(one(root, "zeta.sidebar.todos.header")).text).toContain("1/3");

		const nodes = treeNodes(root);
		expect(nodes.map(node => node.id)).toEqual(["0", "1"]);
		expect(labelText(nodes[0]!.label)).toBe("I. Investigate · 1/2");
		expect(nodes[0]!.open).toBe(true);
		expect(nodes[0]!.children?.map(child => labelText(child.label))).toEqual(["read the rail", "trace the HUD"]);
		// The second phase stays a row of its own: the rail never flattens the
		// plan into one phase's tasks.
		expect(labelText(nodes[1]!.label)).toBe("II. Ship · 0/1");
		expect(nodes[1]!.open).toBe(false);
	});

	it("keeps a completed phase's tasks visible when opened instead of folding them to one row", () => {
		const sidebar = new SidebarComponent({
			session: {
				getTodoPhases: () => [
					phase("Done", ["cut the old rows", "completed"], ["keep the roles", "completed"]),
					phase("Now", ["draw the tree", "in_progress"]),
				],
			},
		});

		const root = build(sidebar);
		// Folded, the window starts at the phase holding the current work.
		expect(treeNodes(root).map(node => node.id)).toEqual(["1"]);
		click(one(root, "zeta.sidebar.todos.header"), TODOS_TOGGLE);

		const nodes = treeNodes(build(sidebar));
		expect(nodes.map(node => node.id)).toEqual(["0", "1"]);
		expect(nodes[0]!.children?.map(child => labelText(child.label))).toEqual(["cut the old rows", "keep the roles"]);
		expect(nodes[1]!.children?.map(child => labelText(child.label))).toEqual(["draw the tree"]);
	});

	it("opens the folded window when the more row is clicked", () => {
		const phases = Array.from({ length: 6 }, (_, index) =>
			phase(`Stage ${index + 1}`, [`task ${index + 1}`, "pending"]),
		);
		const sidebar = new SidebarComponent({ session: { getTodoPhases: () => [...phases] } });

		const root = build(sidebar);
		const folded = treeNodes(root);
		const more = folded.at(-1);
		expect(more?.id).toBe("more");
		expect(labelText(more!.label)).toBe("… 1 more stage");
		const before = rows(folded);

		// The tree's hit covers the more row it paints, so its click is the more
		// row's click.
		const tree = one(root, "zeta.sidebar.todos.tree");
		expect(props(tree).actions?.click).toBe(TODOS_TOGGLE);
		click(tree, TODOS_TOGGLE);

		const opened = treeNodes(build(sidebar));
		expect(opened.some(entry => entry.id === "more")).toBe(false);
		expect(rows(opened)).toBeGreaterThan(before);
		expect(opened.map(entry => labelText(entry.label))).toEqual([
			"I. Stage 1 · 0/1",
			"II. Stage 2 · 0/1",
			"III. Stage 3 · 0/1",
			"IV. Stage 4 · 0/1",
			"V. Stage 5 · 0/1",
			"VI. Stage 6 · 0/1",
		]);
	});

	it("always folds and unfolds from the header, even when the window hides no rows", () => {
		const sidebar = new SidebarComponent({
			session: { getTodoPhases: () => [phase("Only", ["one task", "pending"])] },
		});
		const folded = one(build(sidebar), "zeta.sidebar.todos.header");
		expect(props(folded).text).toContain("▸");
		expect(props(folded).actions?.click).toBe(TODOS_TOGGLE);

		click(folded, TODOS_TOGGLE);
		const expanded = one(build(sidebar), "zeta.sidebar.todos.header");
		expect(props(expanded).text).toContain("▾");
		expect(props(expanded).actions?.click).toBe(TODOS_TOGGLE);

		click(expanded, TODOS_TOGGLE);
		expect(props(one(build(sidebar), "zeta.sidebar.todos.header")).text).toContain("▸");
	});

	it("keeps the full task text as the tree row's hover title", () => {
		const sidebar = new SidebarComponent({
			session: {
				getTodoPhases: () => [phase("Long", ["a task whose text is much wider than the rail", "pending"])],
			},
		});
		const task = treeNodes(build(sidebar))[0]?.children?.[0];
		expect(labelText(task!.label)).toBe("a task whose text is much wider than the rail");
		expect(task!.title).toBe("a task whose text is much wider than the rail");
	});
});
