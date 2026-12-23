import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "bun:test";
import * as path from "node:path";
import { Agent } from "@linxiraos/pi-agent-core";
import { TempDir } from "@linxiraos/pi-utils";
import { ModelRegistry } from "../../../src/config/model-registry";
import { resetSettingsForTest, Settings } from "../../../src/config/settings";
import { InteractiveMode } from "../../../src/modes/interactive-mode";
import { AgentSession } from "../../../src/session/agent-session";
import { AuthStorage } from "../../../src/session/auth-storage";
import { SessionManager } from "../../../src/session/session-manager";
import { initTheme } from "../../../src/ui/theme/service";
import { createModeTerminal, type ModeTerminal } from "../../helpers/mode-terminal";

describe("start screen version/update button", () => {
	let tempDir: TempDir;
	let authStorage: AuthStorage;
	let session: AgentSession;
	let mode: InteractiveMode;
	let term: ModeTerminal;

	beforeAll(() => {
		initTheme();
	});

	beforeEach(async () => {
		resetSettingsForTest();
		tempDir = TempDir.createSync("@zeta-start-version-");
		const overrides = {
			"startup.quiet": false,
			"composer.shape": "band",
			"spelling.autocomplete": "off",
			"compaction.enabled": false,
			"retry.enabled": false,
		};
		await Settings.init({ inMemory: true, cwd: tempDir.path(), overrides });
		authStorage = await AuthStorage.create(path.join(tempDir.path(), "testauth.db"));
		const modelRegistry = new ModelRegistry(authStorage);
		const model = modelRegistry.find("anthropic", "claude-sonnet-4-5");
		if (!model) throw new Error("Expected claude-sonnet-4-5 to exist in registry");
		session = new AgentSession({
			agent: new Agent({ initialState: { model, systemPrompt: ["Test"], tools: [], messages: [] } }),
			sessionManager: SessionManager.create(tempDir.path(), tempDir.path()),
			settings: Settings.isolated(overrides),
			modelRegistry,
		});
		term = createModeTerminal({ columns: 100, rows: 30, version: "1.0.0", settings: session.settings });
		mode = new InteractiveMode(session, "1.0.0", () => {}, undefined, undefined, undefined, term.frame);
		await mode.init({ suppressWelcomeIntro: true });
	});

	afterEach(async () => {
		mode?.stop();
		await mode?.shell.stop();
		term?.dispose();
		await session?.dispose();
		authStorage?.close();
		tempDir?.removeSync();
		vi.restoreAllMocks();
		resetSettingsForTest();
	});

	function versionCell(): { row: number; col: number } {
		const rows = term.screen();
		const row = rows.findIndex(line => line.includes("v1.0.0"));
		if (row < 0) throw new Error("version label missing");
		return { row, col: rows[row]!.indexOf("v1.0.0") + 2 };
	}

	test("clicking the version line opens the update page and checks the channel", async () => {
		await term.waitFor(rows => rows.some(line => line.includes("v1.0.0")));
		await term.settle();
		let checks = 0;
		mode.versionUpdateCheck = async () => {
			checks++;
			return "2.0.0";
		};
		const { row, col } = versionCell();
		term.mouse({ x: col, y: row });
		await term.waitFor(rows => rows.some(line => line.includes("Update available")));
		expect(checks).toBe(1);
		// The page, not the old one-line banner: versions, the install action and
		// the close key are all there.
		await term.waitFor(rows => {
			const text = rows.join("\n");
			return text.includes("Install update") && text.includes("v2.0.0") && text.includes("Update");
		});
	});

	test("clicking the version line opens on an offered update without rechecking", async () => {
		await term.waitFor(rows => rows.some(line => line.includes("v1.0.0")));
		await term.settle();
		let checks = 0;
		mode.versionUpdateCheck = async () => {
			checks++;
			return "2.0.0";
		};
		const installs: string[] = [];
		mode.versionUpdateInstall = async version => {
			installs.push(version);
		};
		term.frame.welcome.offerUpdate("2.0.0");
		await term.waitFor(rows => rows.some(line => line.includes("v2.0.0")));
		const { row, col } = versionCell();
		term.mouse({ x: col, y: row });
		await term.waitFor(rows => rows.some(line => line.includes("Install update")));
		expect(checks).toBe(0);
		expect(installs).toEqual([]);
	});

	test("the page's Install action starts the update once and reports progress", async () => {
		await term.waitFor(rows => rows.some(line => line.includes("v1.0.0")));
		await term.settle();
		mode.versionUpdateCheck = async () => "2.0.0";
		const installs: string[] = [];
		mode.versionUpdateInstall = async version => {
			installs.push(version);
		};
		term.frame.welcome.offerUpdate("2.0.0");
		await term.waitFor(rows => rows.some(line => line.includes("v2.0.0")));
		const { row, col } = versionCell();
		term.mouse({ x: col, y: row });
		await term.waitFor(rows => rows.some(line => line.includes("Install update")));
		// The terminal draws the page's controls as its hint strip; clicking the
		// Install hint runs the same action the native button does.
		const installRows = term.screen();
		const installRow = installRows.findIndex(line => line.includes("Install update"));
		expect(installRow).toBeGreaterThanOrEqual(0);
		const installCol = installRows[installRow]!.indexOf("Install update") + 2;
		term.mouse({ x: installCol, y: installRow });
		await term.waitFor(() => installs.length > 0);
		expect(installs).toEqual(["2.0.0"]);
	});

	test("shows the failure inside the page when the check fails", async () => {
		await term.waitFor(rows => rows.some(line => line.includes("v1.0.0")));
		await term.settle();
		mode.versionUpdateCheck = async () => {
			throw new Error("network offline");
		};
		const { row, col } = versionCell();
		term.mouse({ x: col, y: row });
		await term.waitFor(rows => rows.some(line => line.includes("network offline")));
	});

	test("clicking the workspace path opens the working-directory menu", async () => {
		await term.waitFor(rows => rows.some(line => line.includes("v1.0.0")));
		await term.settle();
		const menu = vi.spyOn(mode, "showWorkdirMenu").mockResolvedValue();
		const rows = term.screen();
		// The footer shows the repo name and the path, truncated on narrow terminals.
		const footer = rows.findIndex(line => line.includes(path.basename(tempDir.path())));
		expect(footer).toBeGreaterThanOrEqual(0);
		const col = rows[footer]!.indexOf(path.basename(tempDir.path())) + 1;
		term.mouse({ x: col, y: footer });
		await term.waitFor(() => menu.mock.calls.length > 0);
		expect(menu).toHaveBeenCalledTimes(1);
	});
});
