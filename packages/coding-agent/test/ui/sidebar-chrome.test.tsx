/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The sidebar rail's chrome: the panel background, the drag divider between
 * the rail and the transcript, and the corner toggles that close and reopen
 * it — standalone (`zeta`) and attached (`zetacode`, whose header is a tab bar).
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { signal, type UiNode } from "@linxiraos/pi-tui";
import { CONSERVATIVE_EMOJI } from "@linxiraos/pi-tui/theme/contract";
import { currentTheme } from "@linxiraos/pi-tui/theme/runtime";
import type { BackendTabsState } from "../../src/backend/client";
import type { BackendTabsController } from "../../src/backend/attach-tabs";
import { resetSettingsForTest, Settings } from "../../src/config/settings";
import { SidebarComponent } from "../../src/modes/components/sidebar";
import { initTheme } from "../../src/ui/theme/service";
import {
	SIDEBAR_MAX_WIDTH,
	SIDEBAR_MIN_WIDTH,
	SIDEBAR_TOGGLE_LEFT_ROLE,
	SIDEBAR_TOGGLE_RIGHT_ROLE,
} from "../../src/modes/components/sidebar-rail";
import type { StatusLineSettings } from "../../src/modes/view-model/status-line/types";
import type { StatusFacts } from "../../src/ui/status/facts";
import { createModeTerminal, type ModeTerminal } from "../helpers/mode-terminal";
import { corpusStatusFacts } from "./status/fixture";

let term: ModeTerminal | undefined;

const RAIL_TEXT = "ship the sidebar";

function mountSidebar(frame: ModeTerminal["frame"]): void {
	const sidebar = new SidebarComponent({
		session: {
			getTodoPhases: () => [{ name: "Plan", tasks: [{ content: RAIL_TEXT, status: "pending" }] }],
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

/** Every `role` under `nodes`, depth first. */
function roles(nodes: readonly UiNode[]): string[] {
	const out: string[] = [];
	const walk = (node: UiNode): void => {
		const props = node.props();
		if ("role" in props && typeof props.role === "string") out.push(props.role);
		for (const child of node.children()) walk(child);
	};
	for (const node of nodes) walk(node);
	return out;
}

/** One terminal cell's character (cell-exact, unlike a string index across wide glyphs). */
function cell(x: number, y: number): string {
	return term!.engine.cell(x, y)?.ch ?? "";
}

/** The theme's `selectedBg` as the packed rgb the terminal cells report. */
function panelRgb(): number {
	return Number.parseInt(currentTheme().hex("selectedBg").slice(1), 16);
}

function tabsController(): {
	controller: BackendTabsController;
	emit: (next: BackendTabsState) => void;
	activated: string[];
} {
	const activated: string[] = [];
	let current: BackendTabsState = {
		revision: 1,
		tabs: [],
		activeTabId: null,
		activeSessionId: null,
		updatedAt: "2026-12-20T00:00:00.000Z",
		warnings: [],
	};
	const listeners = new Set<(next: BackendTabsState) => void>();
	const controller = {
		active: false,
		get state() {
			return current;
		},
		subscribe(listener: (next: BackendTabsState) => void) {
			listeners.add(listener);
			listener(current);
			return () => listeners.delete(listener);
		},
		async activateTab(tabId: string) {
			activated.push(tabId);
			return true;
		},
		async closeTab() {},
		openResumePage() {},
	} as unknown as BackendTabsController;
	return {
		controller,
		activated,
		emit(next: BackendTabsState) {
			current = next;
			for (const listener of listeners) listener(next);
		},
	};
}

/** Truecolor so cell backgrounds are RGB regardless of a previous test file. */
const DARK_TRUECOLOR = {
	truecolor: true,
	colors: 16_777_216,
	dark: true,
	emoji: CONSERVATIVE_EMOJI,
	styledUnderlines: false,
} as const;

beforeEach(() => {
	initTheme({ dark: "dark", light: "light", capabilities: DARK_TRUECOLOR });
});

afterEach(async () => {
	if (term) {
		await term.frame.shell.stop().catch(() => undefined);
		term.dispose();
		term = undefined;
	}
	resetSettingsForTest();
});

describe("sidebar chrome", () => {
	it("paints the rail's whole rectangle on the panel background", async () => {
		await Settings.init({ inMemory: true, overrides: { "startup.quiet": true } });
		term = createModeTerminal({ columns: 130, rows: 24 });
		term.frame.screen.set("fullscreen");
		mountSidebar(term.frame);
		await term.start();
		await term.waitFor(rows => rows.some(row => row.includes(RAIL_TEXT)));

		const width = term.frame.sidebarWidth();
		const bodyRow = term.screen().findIndex(row => row.includes(RAIL_TEXT));
		expect(bodyRow).toBeGreaterThanOrEqual(0);
		const panel = panelRgb();
		// The rail's content row and its empty rows below the widgets are both panel cells.
		const lastRow = term.screen().length - 1;
		for (const row of [bodyRow, Math.floor((bodyRow + lastRow) / 2), lastRow]) {
			for (let x = 130 - width + 1; x < 130; x++) expect(term.engine.cell(x, row)?.bg).toEqual({ rgb: panel });
		}
		// The transcript beside it stays on the terminal's own background.
		expect(term.engine.cell(10, bodyRow)?.bg).not.toEqual({ rgb: panel });
	});

	it("draws the divider on the rail's inner edge and leaves plain clicks alone", async () => {
		await Settings.init({ inMemory: true, overrides: { "startup.quiet": true } });
		term = createModeTerminal({ columns: 130, rows: 24 });
		term.frame.screen.set("fullscreen");
		mountSidebar(term.frame);
		await term.start();
		await term.waitFor(rows => rows.some(row => row.includes(RAIL_TEXT)));

		const divider = 130 - term.frame.sidebarWidth();
		const vertical = currentTheme().symbols.box.vertical;
		for (const row of [4, 10, 20]) expect(cell(divider, row)).toBe(vertical);
		// It is a panel column, not a gap.
		expect(term.engine.cell(divider, 10)?.bg).toEqual({ rgb: panelRgb() });

		// A click on it (press and release, no motion) changes nothing and does not steal the rail.
		term.mouse({ x: divider, y: 10 });
		term.mouse({ x: divider, y: 10, action: "release" });
		await term.settle();
		expect(term.frame.sidebarWidth()).toBe(36);
		expect(term.frame.sidebarVisible()).toBe(true);
	});

	it("hides the rail from the top-right × and reopens it from a corner toggle", async () => {
		await Settings.init({ inMemory: true, overrides: { "startup.quiet": true } });
		term = createModeTerminal({ columns: 130, rows: 24 });
		term.frame.screen.set("fullscreen");
		mountSidebar(term.frame);
		await term.start();
		await term.waitFor(rows => rows.some(row => row.includes(RAIL_TEXT)));
		expect(roles(term.frame.shell.surface.header?.() ?? [])).toContain(SIDEBAR_TOGGLE_RIGHT_ROLE);

		const row = term.screen().findIndex(line => line.includes("×"));
		expect(row).toBeGreaterThanOrEqual(0);
		term.mouse({ x: term.screen()[row]!.indexOf("×"), y: row });
		await term.waitFor(rows => !rows.some(line => line.includes(RAIL_TEXT)));
		expect(term.frame.sidebarVisible()).toBe(false);

		// The toggles survive the hide (the defect was a rail with no way back).
		const reopenRow = term.screen().findIndex(line => line.includes("◫"));
		expect(reopenRow).toBeGreaterThanOrEqual(0);
		expect(roles(term.frame.shell.surface.header?.() ?? [])).toContain(SIDEBAR_TOGGLE_LEFT_ROLE);
		term.mouse({ x: term.screen()[reopenRow]!.indexOf("◫"), y: reopenRow });
		await term.waitFor(rows => rows.some(line => line.includes(RAIL_TEXT)));
		expect(term.frame.sidebarVisible()).toBe(true);
	});

	it("resizes the rail by dragging the divider, clamped at both ends", async () => {
		await Settings.init({ inMemory: true, overrides: { "startup.quiet": true } });
		term = createModeTerminal({ columns: 160, rows: 24 });
		term.frame.screen.set("fullscreen");
		mountSidebar(term.frame);
		await term.start();
		await term.waitFor(rows => rows.some(row => row.includes(RAIL_TEXT)));
		const frame = term.frame;
		const row = 8;
		const drag = (x: number): void => {
			term!.mouse({ x: 160 - frame.sidebarWidth(), y: row });
			term!.mouse({ x, y: row, button: "left", action: "move" });
			term!.mouse({ x, y: row, action: "release" });
		};

		drag(70);
		await term.waitFor(() => frame.sidebarWidth() === SIDEBAR_MAX_WIDTH);
		await term.waitFor(() => cell(160 - SIDEBAR_MAX_WIDTH, row) === currentTheme().symbols.box.vertical);
		expect(term.frame.sidebarVisible()).toBe(true);
		expect(cell(160 - SIDEBAR_MAX_WIDTH, row)).toBe(currentTheme().symbols.box.vertical);

		drag(158);
		await term.waitFor(() => frame.sidebarWidth() === SIDEBAR_MIN_WIDTH);
		await term.waitFor(() => cell(160 - SIDEBAR_MIN_WIDTH, row) === currentTheme().symbols.box.vertical);
		expect(cell(160 - SIDEBAR_MIN_WIDTH, row)).toBe(currentTheme().symbols.box.vertical);
		// The transcript never gives up its floor: at 160 columns the drag cannot reach past it.
		expect(160 - frame.sidebarWidth()).toBeGreaterThanOrEqual(64);
	});

	it("keeps the attached tab bar in its own row under the corner toggles", async () => {
		await Settings.init({ inMemory: true, overrides: { "startup.quiet": true } });
		term = createModeTerminal({ columns: 130, rows: 24 });
		term.frame.screen.set("fullscreen");
		const frame = term.frame;
		frame.startScreen.setCwd("/work/zeta");
		mountSidebar(frame);
		const tabs = tabsController();
		frame.setSessionTabs(tabs.controller);
		tabs.emit({
			revision: 1,
			tabs: [
				{
					id: "tab-a",
					sessionId: "s-a",
					sessionFile: "/sessions/s-a.jsonl",
					cwd: "/work/zeta",
					workspace: "/work/zeta",
					projectRoot: "/work/zeta",
					repoName: "zeta",
					order: 0,
					title: "Title tab-a",
					createdAt: "2026-12-20T00:00:00.000Z",
					updatedAt: "2026-12-20T00:00:00.000Z",
					active: true,
					available: true,
					live: true,
				},
			],
			activeTabId: "tab-a",
			activeSessionId: "s-a",
			updatedAt: "2026-12-20T00:00:00.000Z",
			warnings: [],
		});
		await term.start();
		await term.waitFor(rows => rows.some(row => row.includes("▸ zeta")));
		await term.waitFor(rows => rows.some(row => row.includes(RAIL_TEXT)));
		await term.settle();

		const header = frame.shell.surface.header?.() ?? [];
		const headerRoles = roles(header);
		expect(headerRoles).toContain("zeta.sidebar.corners");
		expect(headerRoles).toContain("zeta.session.tabs");
		// The corner row is its own header row above the tab strip, never the same row.
		const screen = term.screen();
		expect(screen[0]).toContain("×");
		expect(screen[1]).toContain("▸ zeta");
		expect(screen[0]).not.toContain("▸ zeta");
		// The tab hit is on the row the tab is painted on (the corner row above
		// must not shift it); the row below is not a hit.
		const tabX = screen[1]!.indexOf("▸ zeta");
		term.mouse({ x: tabX, y: 1 });
		await term.settle();
		expect(tabs.activated).toEqual(["tab-a"]);
		term.mouse({ x: tabX, y: 2 });
		await term.settle();
		expect(tabs.activated).toEqual(["tab-a"]);
		// Hiding the rail leaves the tab bar exactly where it was.
		const row = screen.findIndex(line => line.includes("×"));
		term.mouse({ x: screen[row]!.indexOf("×"), y: row });
		await term.waitFor(rows => !rows.some(line => line.includes(RAIL_TEXT)));
		expect(term.screen()[1]).toContain("▸ zeta");
	});
});
