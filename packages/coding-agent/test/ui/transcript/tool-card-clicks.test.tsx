/** @jsxImportSource @linxiraos/pi-tui */
/**
 * Tool card mouse folds: a concise row and a detailed card's header toggle the
 * card through the tool widget's toggle event (the same event a native TSP
 * fold sends), while body rows stay unclickable so text selection is intact.
 */
import { expect, test } from "bun:test";
import { createRoot } from "@linxiraos/pi-tui";
import { paintNode, staticEnvironment } from "@linxiraos/pi-tui/term/paint";
import { createTestTerminal, type TestTerminal } from "@linxiraos/pi-tui/testing/terminal";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";
import "../../../src/ui/styles/tools";
import { TOOL_TOGGLE_ACTION } from "../../../src/ui/styles/tools/block";
import { defineToolLook } from "../../../src/ui/styles/tools/look";
import { ToolBlock, ToolCall } from "../../../src/ui/transcript/tool-block";
import { single } from "./messages/harness";

const THEME = loadThemeSync("dark");
const BODY_ACTION = "clickprobe.body";

defineToolLook("clickprobe", {
	paint(node) {
		return {
			rows: ["ClickProbe header", "body target"],
			heading: 1,
			hits: [{ row: 1, col: 0, width: 20, height: 1, node, act: BODY_ACTION }],
		};
	},
});

function probeCall(): ToolCall {
	const call = new ToolCall({
		id: "call1",
		name: "probe",
		label: "Probe",
		args: { path: "src/a.ts" },
		now: () => 0,
	});
	call.updateResult({ content: [{ type: "text", text: "alpha beta\ngamma delta" }] }, false);
	call.seal();
	return call;
}

function click(term: TestTerminal, row: number, col: number): void {
	term.mouse({ row, col, button: "left", action: "press", mods: [] });
}

function findRow(term: TestTerminal, needle: string | RegExp): number {
	return term.screen().findIndex(line => (typeof needle === "string" ? line.includes(needle) : needle.test(line)));
}

test("a concise row is one full-width click target that opens the full card", () => {
	const call = probeCall();
	call.setPresentation("concise");
	createRoot(dispose => {
		try {
			const node = single(<ToolBlock call={call} />);
			const block = paintNode(staticEnvironment(THEME), node, 80);
			expect(block.hits?.filter(hit => hit.act === TOOL_TOGGLE_ACTION)).toMatchObject([
				{ row: 0, col: 0, width: 80, height: 1 },
			]);
			const term = createTestTerminal(() => ({ main: [node] }), { columns: 80, rows: 12, theme: THEME });
			try {
				expect(findRow(term, /probe/i)).toBeGreaterThanOrEqual(0);
				expect(term.screen().join("\n")).not.toContain("Args");
				click(term, findRow(term, /probe/i), 4);
				expect(call.state().expanded).toBe(true);
				expect(term.screen().join("\n")).toContain("Args");
				// Clicking the card header folds it back to its concise row.
				click(term, findRow(term, /probe/i), 4);
				expect(call.state().expanded).toBe(false);
				expect(term.screen().join("\n")).not.toContain("Args");
			} finally {
				term.dispose();
			}
		} finally {
			dispose();
		}
	});
});

test("a collapsed detailed card header expands it and clicking again collapses it", () => {
	const call = probeCall();
	call.toggle(true);
	createRoot(dispose => {
		try {
			const node = single(<ToolBlock call={call} />);
			const term = createTestTerminal(() => ({ main: [node] }), { columns: 80, rows: 12, theme: THEME });
			try {
				expect(call.state().expanded).toBe(false);
				expect(term.screen().join("\n")).toContain("Expand");
				const header = findRow(term, /probe/i);
				expect(header).toBeGreaterThanOrEqual(0);
				click(term, header, 4);
				expect(call.state().expanded).toBe(true);
				expect(term.screen().join("\n")).toContain("Args");
				click(term, findRow(term, /probe/i), 4);
				expect(call.state().expanded).toBe(false);
				expect(term.screen().join("\n")).not.toContain("Args");
			} finally {
				term.dispose();
			}
		} finally {
			dispose();
		}
	});
});

test("a body hit keeps its own action instead of being swallowed as a toggle", () => {
	const call = new ToolCall({
		id: "clickprobe",
		name: "clickprobe",
		label: "ClickProbe",
		presenter: { call: () => ({}) },
		now: () => 0,
	});
	createRoot(dispose => {
		try {
			const node = single(<ToolBlock call={call} />);
			const seen: string[] = [];
			node.handlers.onAction = act => void seen.push(act);
			const term = createTestTerminal(() => ({ main: [node] }), { columns: 80, rows: 8, theme: THEME });
			try {
				const bodyRow = findRow(term, "body target");
				expect(bodyRow).toBeGreaterThanOrEqual(0);
				click(term, bodyRow, 4);
				expect(seen).toEqual([BODY_ACTION]);
				expect(call.state().expanded).toBe(false);
			} finally {
				term.dispose();
			}
		} finally {
			dispose();
		}
	});
});

test("clicking a card body row does not toggle or swallow the interaction", () => {
	const call = probeCall();
	call.toggle(false);
	createRoot(dispose => {
		try {
			const node = single(<ToolBlock call={call} />);
			const block = paintNode(staticEnvironment(THEME), node, 80);
			const toggleHits = block.hits?.filter(hit => hit.act === TOOL_TOGGLE_ACTION) ?? [];
			expect(toggleHits).toHaveLength(1);
			const term = createTestTerminal(() => ({ main: [node] }), { columns: 80, rows: 12, theme: THEME });
			try {
				const bodyRow = findRow(term, "alpha beta");
				expect(bodyRow).toBeGreaterThanOrEqual(0);
				expect(bodyRow).toBeGreaterThanOrEqual(toggleHits[0]!.row + toggleHits[0]!.height);
				click(term, bodyRow, 6);
				expect(call.state().expanded).toBe(true);
				expect(term.screen().join("\n")).toContain("Args");
			} finally {
				term.dispose();
			}
		} finally {
			dispose();
		}
	});
});
