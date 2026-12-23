/** @jsxImportSource @linxiraos/pi-tui */
import { afterEach, describe, expect, it } from "bun:test";
import { signal } from "@linxiraos/pi-tui";
import { resetSettingsForTest, Settings } from "../../src/config/settings";
import { SidebarComponent } from "../../src/modes/components/sidebar";
import type { StatusLineSettings } from "../../src/modes/view-model/status-line/types";
import type { StatusFacts } from "../../src/ui/status/facts";
import { createModeTerminal, type ModeTerminal } from "../helpers/mode-terminal";
import { corpusStatusFacts } from "./status/fixture";

let term: ModeTerminal | undefined;

function mountSidebar(frame: ModeTerminal["frame"]): void {
	const sidebar = new SidebarComponent({
		session: {
			getTodoPhases: () => [
				{
					name: "Plan",
					tasks: [{ content: "ship the sidebar", status: "pending" }],
				},
			],
		},
	});
	const facts = signal<StatusFacts>({
		...corpusStatusFacts(),
		context: { tokens: 50_000, window: 200_000, percent: 25 },
	});
	frame.setStatusLine(
		{
			settings: signal({ preset: "default" } satisfies StatusLineSettings),
			facts,
		},
		null,
	);
	frame.setSidebar(sidebar);
	frame.setSidebarEnabled(true);
}

afterEach(async () => {
	if (term) {
		await term.frame.shell.stop().catch(() => undefined);
		term.dispose();
		term = undefined;
	}
	resetSettingsForTest();
});

describe("plain terminal sidebar rail", () => {
	it("renders in the terminal TUI only at the width gate", async () => {
		await Settings.init({ inMemory: true, overrides: { "startup.quiet": true } });
		term = createModeTerminal({ columns: 130, rows: 24 });
		term.frame.screen.set("fullscreen");
		mountSidebar(term.frame);
		await term.start();
		await term.waitFor(rows => rows.some(row => row.includes("ship the sidebar")));
		expect(term.frame.sidebarVisible()).toBe(true);

		term.resize(99, 24);
		await term.waitFor(rows => !rows.some(row => row.includes("ship the sidebar")));
		expect(term.frame.sidebarVisible()).toBe(false);

		term.resize(100, 24);
		await term.waitFor(rows => rows.some(row => row.includes("ship the sidebar")));
		expect(term.frame.sidebarVisible()).toBe(true);
	});

	it("hides the rail from its compact top control without touching widget settings", async () => {
		await Settings.init({ inMemory: true, overrides: { "startup.quiet": true } });
		term = createModeTerminal({ columns: 130, rows: 24 });
		term.frame.screen.set("fullscreen");
		mountSidebar(term.frame);
		await term.start();
		await term.waitFor(rows => rows.some(row => row.includes("ship the sidebar")));
		const screen = term.screen();
		const row = screen.findIndex(line => line.includes("×"));
		expect(row).toBeGreaterThanOrEqual(0);
		const col = screen[row]!.indexOf("×");
		term.mouse({ x: col, y: row });
		await term.waitFor(rows => !rows.some(line => line.includes("ship the sidebar")));
		expect(term.frame.sidebarVisible()).toBe(false);
	});
});
