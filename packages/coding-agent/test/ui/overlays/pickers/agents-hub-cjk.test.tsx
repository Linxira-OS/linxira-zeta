/** @jsxImportSource @linxiraos/pi-tui */
import { expect, test } from "bun:test";
import { createTestTerminal } from "@linxiraos/pi-tui/testing/terminal";
import { stripEscapes } from "@linxiraos/pi-tui/text/ansi";
import { visibleWidth } from "@linxiraos/pi-tui/text/width";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";
import type { AgentsHubTerm } from "../../../../src/ui/styles/pickers/agents-hub";
import "../../../../src/ui/styles/pickers/agents-hub";

test("aligns the agent source column by cell width for CJK names", () => {
	const term = {
		look: "zeta.agents",
		role: "zeta.agents",
		height: 20,
		sidebar: [],
		activeEntryId: "all",
		sidebarFocused: false,
		status: [{ t: "All agents · 2", s: "muted" }],
		body: {
			kind: "list",
			search: { text: "", cursor: 0 },
			rows: [
				{ id: "agent:cjk", name: "代码助手", source: "project" },
				{ id: "agent:dev", name: "dev", source: "project" },
			],
			selected: 0,
			scroll: 0,
			focused: true,
		},
		footer: { kind: "hints", hints: [] },
		inert: false,
	} as unknown as AgentsHubTerm;
	const screen = createTestTerminal(() => ({ main: <card role="zeta.hub.agents" term={term} /> }), {
		columns: 100,
		rows: 20,
		theme: loadThemeSync("dark"),
	});
	try {
		screen.render();
		const lines = screen.screen().map(stripEscapes);
		const cjk = lines.find(line => line.includes("代码助手"));
		const ascii = lines.find(line => line.includes(" dev "));
		expect(cjk).toBeDefined();
		expect(ascii).toBeDefined();
		const column = (line: string): number => visibleWidth(line.slice(0, line.indexOf("project")));
		expect(column(cjk!)).toBeGreaterThan(0);
		expect(column(cjk!)).toBe(column(ascii!));
	} finally {
		screen.dispose();
	}
});
