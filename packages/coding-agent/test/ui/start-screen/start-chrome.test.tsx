/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The first screen owns the whole terminal: while it is up, the fullscreen
 * transcript keeps no scrollbar lane and the side rail stays hidden. Both
 * return on the first real turn, from the same reactive gates (so a `/clear`
 * that brings the first screen back hides them again).
 */
import { afterEach, beforeAll, describe, expect, it } from "bun:test";
import { signal } from "@linxiraos/pi-tui";
import { resetSettingsForTest, Settings } from "../../../src/config/settings";
import { SidebarComponent } from "../../../src/modes/components/sidebar";
import type { StatusLineSettings } from "../../../src/modes/view-model/status-line/types";
import type { StatusFacts } from "../../../src/ui/status/facts";
import { initTheme } from "../../../src/ui/theme/service";
import { createModeTerminal, type ModeTerminal } from "../../helpers/mode-terminal";
import { corpusStatusFacts } from "../status/fixture";

const COLUMNS = 130;
const RAIL_TEXT = "ship the sidebar";
/** The rail's compact hide control: nothing else prints it on the first screen. */
const RAIL_MARK = "×";
/** The scrollbar's handle: the rail's own separator shares the lane's column, the handle does not. */
const GUTTER = "┃";

let term: ModeTerminal | undefined;

/** Mount a session rail with one todo, as the interactive mode does once a session binds. */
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

/**
 * What the screen shows of the two chromes: the rail's own text (or its
 * compact hide control) and the scrollbar's handle.
 */
function chrome(): { rail: boolean; gutter: boolean } {
	const rows = term!.screen();
	return {
		rail: rows.some(row => row.includes(RAIL_TEXT) || row.includes(RAIL_MARK)),
		gutter: rows.some(row => row.includes(GUTTER)),
	};
}

beforeAll(() => {
	initTheme();
});

afterEach(async () => {
	if (term) {
		await term.frame.shell.stop().catch(() => undefined);
		term.dispose();
		term = undefined;
	}
	resetSettingsForTest();
});

describe("the first screen's chrome", () => {
	it("hides the scrollbar and the rail, and restores both on the first turn", async () => {
		await Settings.init({ inMemory: true, overrides: { "startup.quiet": false } });
		term = createModeTerminal({
			columns: COLUMNS,
			rows: 24,
			settings: Settings.isolated({ "startup.quiet": false }),
		});
		term.frame.screen.set("fullscreen");
		mountSidebar(term.frame);
		await term.start();
		await term.waitFor(rows => rows.some(row => row.includes("Ask anything…")));
		// A head block keeps the first screen on (only conversation blocks end it) while the
		// transcript outgrows the window: enough rows for a real scrollbar.
		term.frame.shell.transcript.append(() => <rows lines={Array.from({ length: 40 }, (_, i) => `head ${i}`)} />, {
			head: true,
		});
		await term.waitFor(rows => rows.some(row => row.includes("head 39")));
		await term.settle();

		expect(term.frame.startScreen.active()).toBe(true);
		expect(term.frame.sidebarVisible()).toBe(false);
		expect(chrome()).toEqual({ rail: false, gutter: false });

		// The first real turn: a conversation block ends the first screen.
		term.frame.shell.transcript.append(() => <text>the first answer</text>);
		await term.waitFor(rows => rows.some(row => row.includes(RAIL_TEXT)));
		await term.settle();

		expect(term.frame.startScreen.active()).toBe(false);
		expect(term.frame.sidebarVisible()).toBe(true);
		expect(chrome()).toEqual({ rail: true, gutter: true });
	});

	it("leaves the lane off after the first turn while the scrollbar is configured off", async () => {
		await Settings.init({ inMemory: true, overrides: { "startup.quiet": false } });
		term = createModeTerminal({
			columns: COLUMNS,
			rows: 24,
			settings: Settings.isolated({ "startup.quiet": false }),
		});
		term.frame.screen.set("fullscreen");
		// `tui.scrollbar: false` as the interactive mode applies it to the frame.
		term.frame.scrollbar.set(false);
		mountSidebar(term.frame);
		await term.start();
		await term.waitFor(rows => rows.some(row => row.includes("Ask anything…")));
		term.frame.shell.transcript.append(() => <rows lines={Array.from({ length: 40 }, (_, i) => `head ${i}`)} />, {
			head: true,
		});
		await term.waitFor(rows => rows.some(row => row.includes("head 39")));
		expect(chrome()).toEqual({ rail: false, gutter: false });

		term.frame.shell.transcript.append(() => <text>the first answer</text>);
		await term.waitFor(rows => rows.some(row => row.includes(RAIL_TEXT)));
		await term.settle();

		// The rail is back, but the lane stays off: the setting, not the first screen, keeps it.
		expect(term.frame.sidebarVisible()).toBe(true);
		expect(chrome()).toEqual({ rail: true, gutter: false });
	});
});
