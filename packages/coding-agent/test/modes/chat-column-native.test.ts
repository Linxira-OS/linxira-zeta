import { afterEach, beforeAll, describe, expect, it } from "bun:test";
import { jsx } from "@linxiraos/pi-tui";
import { CHAT_COLUMN_ROLE } from "@linxiraos/zeta/config/chat-style";
import { resetSettingsForTest } from "@linxiraos/zeta/config/settings";
import { initTheme } from "../../src/ui/theme/service";
import { createModeTerminal } from "../helpers/mode-terminal";
import { nativeShell } from "../helpers/native-shell";

/**
 * The conversation column reaches a TSP host through the same surface tree
 * the terminal paints: transcript blocks carry the column's `max.w` (and its
 * alignment on column/row content) while keeping their own kind and role, so
 * the host's tool grouping is untouched; the composer is wrapped in a
 * `zeta.chat.column` node of its own.
 */
describe("chat column on TSP", () => {
	beforeAll(() => {
		initTheme();
	});

	afterEach(() => {
		resetSettingsForTest();
	});

	it.each([
		["reader", "78ch", "center"],
		["main", "76ch", "start"],
		["console", "68ch", "center"],
	] as const)("%s sends the column with the transcript and the composer", async (style, cells, align) => {
		const frame = createModeTerminal({ columns: 120 }).frame;
		frame.setChatStyle(style);
		const answer = frame.shell.transcript.append(() =>
			jsx("col", { role: "zeta.test.answer", children: jsx("text", { text: "hello" }) }),
		);
		frame.shell.transcript.settle(answer);
		const tool = frame.shell.transcript.append(() =>
			jsx("tool", { role: "zeta.tool.bash", title: "Bash", status: "done" }),
		);
		frame.shell.transcript.settle(tool);

		await using ui = await nativeShell(frame.shell);
		const main = ui.surface().main;
		expect(main.map(node => node.k)).toEqual(["col", "tool"]);
		expect(main[0]!.p).toMatchObject({ role: "zeta.test.answer", max: { w: cells }, align });
		// A tool keeps its kind and role, so the host still groups it; only the column cap travels.
		expect(main[1]!.p).toMatchObject({ role: "zeta.tool.bash", max: { w: cells } });
		expect(main[1]!.p.align).toBeUndefined();

		const column = ui.surface().dock.find(node => node.p.role === CHAT_COLUMN_ROLE);
		if (!column) throw new Error("composer column missing from the TSP dock");
		expect(column.p.max).toEqual({ w: cells });
		expect(column.p.align).toBe("stretch");
		const containsEditor = (node: typeof column): boolean =>
			node.p.role === "zeta.editor" || ui.children(node).some(containsEditor);
		expect(containsEditor(column)).toBe(true);
	});
});
