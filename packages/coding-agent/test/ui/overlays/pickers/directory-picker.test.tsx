/** @jsxImportSource @linxiraos/pi-tui */
import { afterEach, describe, expect, test, vi } from "bun:test";
import { Settings, resetSettingsForTest } from "../../../../src/config/settings";
import { SelectorController } from "../../../../src/modes/controllers/selector-controller";
import type { InteractiveModeContext } from "../../../../src/modes/types";
import type {
	DirectoryPickerListing,
	DirectoryPickerSource,
} from "../../../../src/modes/view-model/overlays/directory-picker";
import { WorkdirMenuModel } from "../../../../src/modes/view-model/overlays/workdir-menu";
import { DirectoryPickerOverlay } from "../../../../src/ui/overlays/pickers/directory-picker";
import { WorkdirMenuOverlay } from "../../../../src/ui/overlays/pickers/workdir-menu";
import { setLinkSchemes } from "@linxiraos/pi-tui/term/painters/md";
import { initTheme } from "../../../../src/ui/theme/service";
import { createModeTerminal, type ModeTerminal } from "../../../helpers/mode-terminal";

const QUICK = { name: "Home", path: "/home/me", detail: "/home/me", icon: "folder" };
const RECENT = { name: "repo", path: "/work/repo", detail: "/work/repo", icon: "folder" };

function pickerListing(directory: string | null): DirectoryPickerListing {
	return {
		current: directory,
		parent: null,
		rootsKind: "mounts",
		roots: [],
		pins: [],
		quick: [QUICK],
		recent: [RECENT],
		directories: [],
		selectable: directory !== null,
	};
}

function fakeSource(overrides: Partial<DirectoryPickerListing> = {}): DirectoryPickerSource {
	return {
		list: directory => ({
			...pickerListing(directory),
			quick: overrides.quick ?? [QUICK],
			recent: overrides.recent ?? [RECENT],
			pins: overrides.pins ?? [],
		}),
		togglePin: async () => false,
	};
}

describe("centered directory picker and working-directory menu", () => {
	let term: ModeTerminal | undefined;

	afterEach(() => {
		term?.dispose();
		term = undefined;
		vi.restoreAllMocks();
		setLinkSchemes([]);
		resetSettingsForTest();
	});

	test("the /cd picker renders centered and selects a quick location through /cd", async () => {
		initTheme();
		term = createModeTerminal({
			columns: 100,
			rows: 30,
			settings: Settings.isolated({ "startup.quiet": true }),
		});
		await term.start();
		term.frame.shell.setInlineMouse("any");
		await term.settle();

		const source = fakeSource();
		const selected: string[] = [];
		const handle = term.frame.shell.overlays.show(() =>
			DirectoryPickerOverlay({
				source,
				initialPath: "/start",
				home: "/home",
				onSelect: directory => {
					selected.push(directory);
					handle.close();
				},
				onResume: () => {},
				onCancel: () => handle.close(),
			}),
		);
		await term.waitFor(rows => rows.some(row => row.includes("Change directory")));
		await term.settle();

		const rows = term.screen();
		const titleRow = rows.findIndex(row => row.includes("Change directory"));
		expect(titleRow).toBeGreaterThan(0);
		expect(titleRow).toBeLessThan(15);
		const indent = rows[titleRow]!.search(/\S/);
		expect(indent).toBeGreaterThan(0);
		expect(rows[titleRow]!.trimEnd().length).toBeLessThan(100);
		const homeRow = rows.findIndex(row => row.includes("Home"));
		expect(homeRow).toBeGreaterThan(titleRow);
		expect(rows.some(row => row.includes("repo"))).toBe(true);

		const homeCol = rows[homeRow]!.indexOf("Home") + 1;
		term.mouse({ x: homeCol, y: homeRow });
		await term.waitFor(screen => screen.some(row => row.includes("/home/me")));
		await term.settle();
		term.press("enter");
		await term.waitFor(() => selected.length > 0);
		expect(selected).toEqual(["/home/me"]);
		expect(handle.closed).toBe(true);
	});

	test("typing a target path into the clickable /cd path field moves directly", async () => {
		initTheme();
		term = createModeTerminal({
			columns: 100,
			rows: 30,
			settings: Settings.isolated({ "startup.quiet": true }),
		});
		await term.start();
		term.frame.shell.setInlineMouse("any");
		await term.settle();

		const source = fakeSource();
		const selected: string[] = [];
		const handle = term.frame.shell.overlays.show(() =>
			DirectoryPickerOverlay({
				source,
				initialPath: "/start",
				home: "/home",
				onSelect: directory => {
					selected.push(directory);
					handle.close();
				},
				onResume: () => {},
				onCancel: () => handle.close(),
			}),
		);
		await term.waitFor(rows => rows.some(row => row.includes("Change directory")));
		await term.settle();
		const rows = term.screen();
		const pathRow = rows.findIndex(row => row.includes("Path:"));
		expect(pathRow).toBeGreaterThan(0);
		const pathCol = rows[pathRow]!.indexOf("Path:") + 2;
		term.mouse({ x: pathCol, y: pathRow });
		await term.settle();
		term.type("/tmp/target");
		await term.waitFor(screen => screen.some(row => row.includes("/tmp/target")));
		term.press("enter");
		await term.waitFor(() => selected.length > 0);
		expect(selected).toEqual(["/tmp/target"]);
		expect(handle.closed).toBe(true);
	});

	test("the working-directory menu renders centered and selecting a quick location switches via handleCdCommand", async () => {
		initTheme();
		term = createModeTerminal({
			columns: 100,
			rows: 30,
			settings: Settings.isolated({ "startup.quiet": true }),
		});
		await term.start();
		term.frame.shell.setInlineMouse("any");
		await term.settle();

		const selected: string[] = [];
		const showError = vi.fn();
		const ctx = {
			shell: term.frame.shell,
			sessionManager: { getCwd: () => "/start" },
			backendAttach: undefined,
			handleCdCommand: async (directory: string) => {
				selected.push(directory);
			},
			showStatus: vi.fn(),
			showWarning: vi.fn(),
			showError,
		} as unknown as InteractiveModeContext;

		await new SelectorController(ctx).showWorkdirMenu(fakeSource());
		await term.waitFor(rows => rows.some(row => row.includes("Working directory")));
		await term.settle();

		const rows = term.screen();
		const titleRow = rows.findIndex(row => row.includes("Working directory"));
		expect(titleRow).toBeGreaterThan(0);
		expect(titleRow).toBeLessThan(Math.floor(rows.length / 2));
		expect(rows[titleRow]!.search(/\S/)).toBeGreaterThan(0);
		expect(rows[titleRow]!.trimEnd().length).toBeLessThan(100);
		const text = rows.join("\n");
		expect(text).toContain("Copy path");
		expect(text).toContain("Reveal in");
		expect(text).toContain("Switch working directory…");
		expect(text).toContain("Recent workspaces");
		expect(text).toContain("Quick locations");
		expect(text).toContain("/start");

		const homeRow = rows.findIndex(row => row.includes("Home"));
		expect(homeRow).toBeGreaterThan(titleRow);
		const homeCol = rows[homeRow]!.indexOf("Home") + 1;
		term.mouse({ x: homeCol, y: homeRow });
		await term.waitFor(() => selected.length > 0);
		expect(selected).toEqual(["/home/me"]);
		expect(showError).not.toHaveBeenCalled();
	});

	test("typing a target path into the working-directory menu path field moves directly", async () => {
		initTheme();
		term = createModeTerminal({
			columns: 100,
			rows: 30,
			settings: Settings.isolated({ "startup.quiet": true }),
		});
		await term.start();
		term.frame.shell.setInlineMouse("any");
		await term.settle();

		const selected: string[] = [];
		const ctx = {
			shell: term.frame.shell,
			sessionManager: { getCwd: () => "/start" },
			backendAttach: undefined,
			handleCdCommand: async (directory: string) => {
				selected.push(directory);
			},
			showStatus: vi.fn(),
			showWarning: vi.fn(),
			showError: vi.fn(),
		} as unknown as InteractiveModeContext;

		await new SelectorController(ctx).showWorkdirMenu(fakeSource());
		await term.waitFor(rows => rows.some(row => row.includes("Working directory")));
		await term.settle();
		const rows = term.screen();
		const pathRow = rows.findIndex(row => row.includes("Path:"));
		expect(pathRow).toBeGreaterThan(0);
		const pathCol = rows[pathRow]!.indexOf("Path:") + 2;
		term.mouse({ x: pathCol, y: pathRow });
		await term.settle();
		term.type("/tmp/menupath");
		await term.waitFor(screen => screen.some(row => row.includes("/tmp/menupath")));
		term.press("enter");
		await term.waitFor(() => selected.length > 0);
		expect(selected).toEqual(["/tmp/menupath"]);
	});

	test("the working-directory menu owns its cells and clicks over a linked transcript row", async () => {
		initTheme();
		resetSettingsForTest();
		term = createModeTerminal({
			columns: 100,
			rows: 30,
			settings: Settings.isolated({ "startup.quiet": true }),
		});
		await term.start();
		term.frame.shell.setInlineMouse("any");
		term.frame.hyperlinks.set(true);
		setLinkSchemes(["file"]);
		await term.settle();

		const url = "https://example.com/a/very/long/path/that/spans/the/overlay/left/edge/and/keeps/going";
		const opened: string[] = [];
		term.frame.shell.transcript.onSelect = href => opened.push(href);
		for (let i = 0; i < 6; i++) term.frame.shell.transcript.append(() => <md text={`# ${url}`} />);
		for (let i = 0; i < 14; i++)
			term.frame.shell.transcript.append(() => (
				<md text={`[src/some/longer/path/to/file${i}.ts:12:8](file:///C:/src/file${i}.ts#L12)`} />
			));
		for (let i = 0; i < 6; i++) term.frame.shell.transcript.append(() => <md text={`[${url}](${url})`} />);
		await term.waitFor(rows => rows.some(row => row.includes("file3.ts:12")));
		await term.settle();

		const calls: string[] = [];
		const handle = term.frame.shell.overlays.show(() =>
			WorkdirMenuOverlay({
				data: {
					cwd: "/start",
					quick: [{ name: "Home", path: "/home/me" }],
					recent: [{ name: "repo", path: "/work/repo" }],
				},
				platform: "win32",
				onCopyPath: () => calls.push("copy"),
				onReveal: () => calls.push("reveal"),
				onSwitch: () => calls.push("switch"),
				onSelectDirectory: directory => calls.push(`cd:${directory}`),
				onCancel: () => calls.push("cancel"),
			}),
		);
		await term.waitFor(rows => rows.some(row => row.includes("Working directory")));
		await term.settle();
		const rows = term.screen();
		const top = rows.findIndex(row => row.includes("╭"));
		const bottom = rows.findIndex((row, i) => i > top && row.includes("╰"));
		const left = rows[top]!.indexOf("╭");
		const right = rows[top]!.lastIndexOf("╮");
		expect(top).toBeGreaterThan(-1);
		expect(bottom).toBeGreaterThan(top);
		expect(left).toBeGreaterThan(-1);

		// (a) Every cell of the sheet, borders and padding included, belongs to the sheet: neither an
		// underline nor an OSC 8 hyperlink from the transcript row beneath may leak into it.
		const leaked: { x: number; y: number; underline: number; link: number }[] = [];
		for (let y = top; y <= bottom; y++)
			for (let x = left; x <= right; x++) {
				const cell = term.engine.cell(x, y);
				if (cell && (cell.underline !== 0 || cell.hyperlinkId !== 0))
					leaked.push({ x, y, underline: cell.underline, link: cell.hyperlinkId });
			}
		expect(leaked).toEqual([]);

		// A sheet row without a widget hit does not reach the clickable file:line span under it.
		const currentRow = rows.findIndex(row => row.includes("Current:"));
		term.mouse({ x: left + 8, y: currentRow });
		await term.settle();
		expect(calls).toEqual([]);
		expect(opened).toEqual([]);

		// (b) A click on a row runs that row's action, not the clickable span beneath the sheet.
		const copyRow = rows.findIndex(row => row.includes("Copy path"));
		term.mouse({ x: rows[copyRow]!.indexOf("Copy path") + 2, y: copyRow });
		await term.settle();
		expect(calls).toEqual(["copy"]);
		expect(opened).toEqual([]);
		handle.close();
		await term.settle();

		// The menu closes on activation, so the second action row gets its own sheet.
		const switched: string[] = [];
		const second = term.frame.shell.overlays.show(() =>
			WorkdirMenuOverlay({
				data: {
					cwd: "/start",
					quick: [{ name: "Home", path: "/home/me" }],
					recent: [{ name: "repo", path: "/work/repo" }],
				},
				platform: "win32",
				onCopyPath: () => switched.push("copy"),
				onReveal: () => switched.push("reveal"),
				onSwitch: () => switched.push("switch"),
				onSelectDirectory: directory => switched.push(`cd:${directory}`),
				onCancel: () => switched.push("cancel"),
			}),
		);
		await term.waitFor(rows => rows.some(row => row.includes("Working directory")));
		await term.settle();
		const switchRows = term.screen();
		const switchRow = switchRows.findIndex(row => row.includes("Switch working directory…"));
		term.mouse({ x: switchRows[switchRow]!.indexOf("Switch") + 2, y: switchRow });
		await term.settle();
		expect(switched).toEqual(["switch"]);
		expect(opened).toEqual([]);
		second.close();
		await term.settle();
		expect(term.screen().some(row => row.includes("Working directory"))).toBe(false);

		// (c) Closing restores the transcript's own styles and clicks.
		const baseRows = term.screen();
		const fileRow = baseRows.findIndex(row => row.includes("file3.ts:12"));
		expect(fileRow).toBeGreaterThan(-1);
		const labelCol = baseRows[fileRow]!.indexOf("src/some");
		expect(term.engine.cell(labelCol, fileRow)!.underline).toBeGreaterThan(0);
		term.mouse({ x: labelCol + 2, y: fileRow });
		await term.settle();
		expect(opened).toContain("file:///C:/src/file3.ts#L12");
	});

	test("workdir menu model routes copy, reveal, switch and directory rows", () => {
		const calls: string[] = [];
		const model = new WorkdirMenuModel({
			data: { cwd: "/start", quick: [QUICK], recent: [RECENT] },
			platform: "linux",
			onCopyPath: () => calls.push("copy"),
			onReveal: () => calls.push("reveal"),
			onSwitch: () => calls.push("switch"),
			onSelectDirectory: directory => calls.push(`cd:${directory}`),
			onCancel: () => calls.push("cancel"),
		});
		const activate = (id: string): void => {
			model.activate(model.rows.findIndex(row => row.id === id));
		};
		activate("copy");
		const reveal = new WorkdirMenuModel({
			data: { cwd: "/start", quick: [QUICK], recent: [RECENT] },
			platform: "linux",
			onCopyPath: () => {},
			onReveal: () => calls.push("reveal"),
			onSwitch: () => {},
			onSelectDirectory: () => {},
			onCancel: () => {},
		});
		reveal.activate(reveal.rows.findIndex(row => row.id === "reveal"));
		const switchMenu = new WorkdirMenuModel({
			data: { cwd: "/start", quick: [QUICK], recent: [RECENT] },
			platform: "linux",
			onCopyPath: () => {},
			onReveal: () => {},
			onSwitch: () => calls.push("switch"),
			onSelectDirectory: () => {},
			onCancel: () => {},
		});
		switchMenu.activate(switchMenu.rows.findIndex(row => row.id === "switch"));
		const cd = new WorkdirMenuModel({
			data: { cwd: "/start", quick: [QUICK], recent: [RECENT] },
			platform: "linux",
			onCopyPath: () => {},
			onReveal: () => {},
			onSwitch: () => {},
			onSelectDirectory: directory => calls.push(`cd:${directory}`),
			onCancel: () => {},
		});
		cd.activate(cd.rows.findIndex(row => row.id === "quick:0"));
		expect(calls).toEqual(["copy", "reveal", "switch", "cd:/home/me"]);
	});
});
