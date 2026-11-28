import { describe, expect, it } from "bun:test";
import { setLanguage } from "../src/i18n";
import { settingsScreen, setupSettingsWindow } from "./helpers/settings-window";

const mountSettings = setupSettingsWindow();

describe("settings section layout", () => {
	it("keeps the zh split sidebar aligned with the section headings", () => {
		setLanguage("zh");
		const screen = settingsScreen(mountSettings({}, { columns: 200, rows: 80 }));
		const lines = screen.split("\n");
		const headingLine = (title: string) => lines.findIndex(line => line.includes(`│   ${title}`));

		// Each sidebar name sits on its own section heading, not all at the top.
		expect(headingLine("通用")).toBeGreaterThan(-1);
		expect(headingLine("主题")).toBeGreaterThan(headingLine("通用"));
		expect(headingLine("输入编辑器")).toBeGreaterThan(headingLine("主题"));
		expect(headingLine("状态栏")).toBeGreaterThan(headingLine("输入编辑器"));
		// Sidebar and body agree on the heading row.
		expect(lines[headingLine("主题")]!.match(/主题/g)?.length).toBeGreaterThanOrEqual(2);
		// Values are right-aligned in the pane, not glued to the label column.
		const themeRow = lines.find(line => line.includes("深色主题"))!;
		expect(themeRow.indexOf("titanium")).toBeGreaterThan(themeRow.indexOf("深色主题") + 30);
	});

	it("truncates an oversized English label instead of spilling into the value", () => {
		setLanguage("en");
		const screen = settingsScreen(mountSettings({}, { columns: 200, rows: 80 }));
		const line = screen.split("\n").find(value => value.includes("Render Embedded Images"));
		expect(line).toBeDefined();
		expect(line).toContain("…");
		expect(line).not.toContain("Pages  true");
	});
});
