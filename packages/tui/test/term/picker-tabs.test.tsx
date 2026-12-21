/** @jsxImportSource @linxiraos/pi-tui */
/** Picker tabs render inside the default sheet and take pointer hover and clicks. */
import { describe, expect, test } from "bun:test";
import type { UiEvent } from "../../src";
import { createTestTerminal } from "../../src/testing/terminal";
import { loadThemeSync } from "../../src/theme/loader";

describe("picker tabs", () => {
	test("hover highlights a non-active tab and a click emits the tab action", () => {
		const events: UiEvent[] = [];
		const term = createTestTerminal(
			() => ({
				layer: (
					<picker
						tabs={[
							{ id: "all", label: "All" },
							{ id: "chat", label: "Chat" },
						]}
						tab="all"
						items={[{ id: "a", label: "Alpha" }]}
						selected="a"
						onEvent={event => void events.push(event)}
					/>
				),
			}),
			{ columns: 60, rows: 20, theme: loadThemeSync("dark", { symbolPreset: "ascii" }) },
		);
		try {
			term.render();
			const screen = term.screen();
			const row = screen.findIndex(line => line.includes("All") && line.includes("Chat"));
			expect(row).toBeGreaterThanOrEqual(0);
			const col = screen[row]!.indexOf("Chat");
			expect(col).toBeGreaterThanOrEqual(0);

			const before = term.rows()[row]!;
			term.mouse({ row, col, action: "move", button: "none", mods: [] });
			expect(term.rows()[row]).not.toBe(before);

			term.mouse({ row, col, action: "press", button: "left", mods: [] });
			expect(events).toContainEqual(expect.objectContaining({ type: "action", act: "tab", value: "chat" }));
		} finally {
			term.dispose();
		}
	});
});
