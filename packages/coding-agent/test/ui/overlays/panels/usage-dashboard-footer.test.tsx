/** @jsxImportSource @linxiraos/pi-tui */
/** Clicking the terminal `/usage` footer hints runs the same actions as their keys. */
import { afterEach, describe, expect, it } from "bun:test";
import { setTuiTextSource } from "@linxiraos/pi-tui";
import { visibleWidth } from "@linxiraos/pi-tui/text/width";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";
import { createTestTerminal } from "@linxiraos/pi-tui/testing/terminal";
import { M, setLanguage } from "../../../../src/i18n";
import { wireTuiTexts } from "../../../../src/i18n/wire-tui";
import { UsageDashboard } from "../../../../src/ui/overlays/panels/usage-dashboard";
import { UsageDashboardModel } from "../../../../src/ui/overlays/panels/usage-dashboard-model";

const DARK = loadThemeSync("dark");

afterEach(() => {
	setLanguage("en");
	setTuiTextSource(undefined);
});

async function mountUsage() {
	let refreshed = 0;
	let closed = 0;
	const model = new UsageDashboardModel({
		reports: [],
		renderDetail: () => "",
		loadActivity: async push => push([]),
		refresh: async () => {
			refreshed++;
			return null;
		},
		onClose: () => {
			closed++;
		},
		terminalRows: () => 20,
		now: () => 0,
	});
	await model.loaded;
	const term = createTestTerminal(() => ({ layer: <UsageDashboard model={model} /> }), {
		columns: 100,
		rows: 24,
		theme: DARK,
	});
	term.render();
	return { term, model, refreshed: () => refreshed, closed: () => closed };
}

function clickText(term: ReturnType<typeof createTestTerminal>, label: string): void {
	const rows = term.screen();
	const row = rows.findIndex(line => line.includes(label));
	if (row < 0) throw new Error(`No row contains ${JSON.stringify(label)}:\n${rows.join("\n")}`);
	const at = rows[row]!.indexOf(label);
	const col = visibleWidth(rows[row]!.slice(0, at));
	term.mouse({ row, col, button: "left", action: "press", mods: [] });
	term.render();
}

describe("terminal /usage footer", () => {
	it("clicks 刷新, 详情, 返回 and 关闭 to run refresh/detail/back/close", async () => {
		setLanguage("zh");
		wireTuiTexts();
		const { term, model, refreshed, closed } = await mountUsage();
		try {
			clickText(term, M.udRefreshAction.toLowerCase());
			await Bun.sleep(1);
			term.render();
			expect(refreshed()).toBe(1);

			clickText(term, M.udDetailsTab);
			expect(model.view).toBe("detail");
			expect(term.screen().some(line => line.includes(M.adBack))).toBe(true);

			clickText(term, M.adBack);
			expect(model.view).toBe("overview");
			expect(term.screen().some(line => line.includes(M.adCloseItem))).toBe(true);

			clickText(term, M.adCloseItem);
			expect(closed()).toBe(1);
		} finally {
			term.dispose();
		}
	});

	it("leaves the border and informational footer text inert", async () => {
		setLanguage("en");
		wireTuiTexts();
		const { term, model, refreshed, closed } = await mountUsage();
		try {
			const line = term.screen().find(row => row.includes(M.udRefreshAction.toLowerCase()))!;
			const col = line.indexOf("│");
			term.mouse({ row: term.screen().indexOf(line), col, button: "left", action: "press", mods: [] });
			term.render();
			expect(refreshed()).toBe(0);
			expect(closed()).toBe(0);
			expect(model.view).toBe("overview");
		} finally {
			term.dispose();
		}
	});
});
