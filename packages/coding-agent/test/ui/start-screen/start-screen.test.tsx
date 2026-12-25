import { afterEach, describe, expect, test, vi } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Settings, resetSettingsForTest } from "../../../src/config/settings";
import { createModeTerminal, type ModeTerminal } from "../../helpers/mode-terminal";
import { initTheme } from "../../../src/ui/theme/service";

describe("OpenCode-style start screen", () => {
	let term: ModeTerminal | undefined;
	let root: string | undefined;

	afterEach(() => {
		term?.dispose();
		term = undefined;
		if (root) fs.rmSync(root, { recursive: true, force: true });
		root = undefined;
		resetSettingsForTest();
	});

	test.each(["band", "box"] as const)(
		"draws the selected %s shape's own composer chrome, workspace path and version below the logo",
		async shape => {
			initTheme();
			root = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-start-screen-"));
			const cwd = path.join(root, "Temp");
			fs.mkdirSync(cwd);
			term = createModeTerminal({
				columns: 100,
				rows: 30,
				version: "2.3.4",
				settings: Settings.isolated({ "startup.quiet": false, "composer.shape": shape }),
			});
			term.frame.startScreen.setCwd(cwd);
			await term.start();
			await term.waitFor(rows => rows.some(row => row.includes("v2.3.4")));
			await term.settle();

			const rows = term.screen();
			const text = rows.join("\n");
			expect(text).toContain("Ask anything…");
			expect(text).toContain(`${path.basename(cwd)}  ${cwd}`);
			expect(text).toContain("send");
			expect(text).toContain("commands");
			expect(text).toContain("v2.3.4");
			expect(text).not.toContain("Code");
			// The welcome composer draws the selected shape itself: band has only its curved
			// prompt gutter, box its own rounded frame. No extra frameCard surrounds either.
			expect(text).toContain("╰");
			if (shape === "box") expect(text).toContain("╭");
			else expect(text).not.toContain("╭");

			const footer = rows.findIndex(row => row.includes(cwd));
			expect(footer).toBe(rows.length - 1);
			expect(rows[footer]!.trimEnd().endsWith("v2.3.4")).toBe(false);
			const version = rows.findIndex(row => row.includes("v2.3.4"));
			const composer = rows.findIndex(row => row.includes("Ask anything…"));
			const logo = rows.findIndex(row => row.includes("██"));
			expect(logo).toBeGreaterThanOrEqual(0);
			expect(version).toBeGreaterThan(logo);
			expect(composer).toBeGreaterThan(version);
			expect(composer).toBeLessThan(footer);
			expect(rows.filter(row => row.includes("v2.3.4")).length).toBe(1);
			expect(rows[composer]!.search(/\S/)).toBeGreaterThan(0);
			expect(rows[composer]!.trimEnd().length).toBeLessThan(100);
		},
	);

	test("clicking the path opens the workdir menu and clicking the version activates it", async () => {
		initTheme();
		root = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-start-click-"));
		const cwd = path.join(root, "Temp");
		fs.mkdirSync(cwd);
		term = createModeTerminal({
			columns: 100,
			rows: 30,
			version: "2.3.4",
			settings: Settings.isolated({ "startup.quiet": false, "composer.shape": "band" }),
		});
		term.frame.startScreen.setCwd(cwd);
		const openWorkdir = vi.fn();
		const activateVersion = vi.fn();
		term.frame.startScreen.onOpenWorkdir = openWorkdir;
		term.frame.startScreen.onActivateVersion = activateVersion;
		await term.start();
		await term.waitFor(rows => rows.some(row => row.includes("v2.3.4")));
		term.frame.shell.setInlineMouse("any");
		await term.settle();

		const rows = term.screen();
		const footer = rows.findIndex(row => row.includes(cwd));
		expect(footer).toBeGreaterThanOrEqual(0);
		const pathCol = rows[footer]!.indexOf(path.basename(cwd)) + 1;
		term.mouse({ x: pathCol, y: footer });
		await term.waitFor(() => openWorkdir.mock.calls.length > 0);
		expect(openWorkdir).toHaveBeenCalledTimes(1);

		const versionRow = rows.findIndex(row => row.includes("v2.3.4"));
		const versionCol = rows[versionRow]!.indexOf("v2.3.4") + 2;
		term.mouse({ x: versionCol, y: versionRow });
		await term.waitFor(() => activateVersion.mock.calls.length > 0);
		expect(activateVersion).toHaveBeenCalledTimes(1);
	});
});
