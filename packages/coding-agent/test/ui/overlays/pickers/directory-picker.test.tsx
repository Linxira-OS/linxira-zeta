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
