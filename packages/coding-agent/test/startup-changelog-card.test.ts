import { afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import * as path from "node:path";
import { Agent } from "@linxiraos/pi-agent-core";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import { InteractiveMode } from "@linxiraos/zeta/modes/interactive-mode";
import { AgentSession } from "@linxiraos/zeta/session/agent-session";
import { AuthStorage } from "@linxiraos/zeta/session/auth-storage";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import type { StartupChangelogSelection } from "@linxiraos/zeta/utils/changelog";
import { CONSERVATIVE_EMOJI } from "@linxiraos/pi-tui/theme/contract";
import { currentTheme } from "@linxiraos/pi-tui/theme/runtime";
import { createTestTerminal } from "@linxiraos/pi-tui/testing/terminal";
import { TempDir } from "@linxiraos/pi-utils";
import { initTheme } from "../src/ui/theme/service";
import { createModeTerminal, type ModeTerminal } from "./helpers/mode-terminal";

/**
 * The launch's update notice is a first-screen card (wordmark → What's New →
 * composer) instead of a transcript header the start screen pushes above the
 * fold. Expanded mode keeps the full notes in the transcript as well; hidden
 * mode shows neither surface.
 */
const selection: StartupChangelogSelection = {
	markdown: "## [9.9.9]\n\n### Fixed\n\n- Something",
	persistCurrentVersion: true,
	truncated: false,
	selectedEntries: 1,
	totalUnseenEntries: 1,
	latestVersion: "9.9.9",
	changeCount: 1,
	categoryCounts: { Fixed: 1 },
};

/** Truecolor so the painter and the later terminal assertions stay on RGB cells. */
const DARK_TRUECOLOR = {
	truecolor: true,
	colors: 16_777_216,
	dark: true,
	emoji: CONSERVATIVE_EMOJI,
	styledUnderlines: false,
} as const;

describe("startup changelog placement", () => {
	let tempDir: TempDir;
	let authStorage: AuthStorage;
	let session: AgentSession;
	let mode: InteractiveMode;
	let term: ModeTerminal;

	beforeAll(() => {
		initTheme({ dark: "dark", light: "light", capabilities: DARK_TRUECOLOR });
	});

	beforeEach(() => {
		resetSettingsForTest();
	});

	afterEach(async () => {
		mode?.stop();
		await mode?.shell.stop();
		term?.dispose();
		await session?.dispose();
		authStorage?.close();
		tempDir?.removeSync();
		resetSettingsForTest();
	});

	async function start(changelogMode: "summary" | "expanded" | "hidden"): Promise<void> {
		tempDir = TempDir.createSync("@pi-startup-changelog-");
		await Settings.init({
			inMemory: true,
			cwd: tempDir.path(),
			overrides: { "git.enabled": false, "startup.changelogMode": changelogMode },
		});
		authStorage = await AuthStorage.create(path.join(tempDir.path(), "testauth.db"));
		const modelRegistry = new ModelRegistry(authStorage);
		const model = modelRegistry.find("anthropic", "claude-sonnet-4-5");
		if (!model) throw new Error("Expected claude-sonnet-4-5 to exist in registry");
		session = new AgentSession({
			agent: new Agent({ initialState: { model, systemPrompt: ["Test"], tools: [], messages: [] } }),
			sessionManager: SessionManager.create(tempDir.path(), tempDir.path()),
			settings: Settings.isolated(),
			modelRegistry,
		});
		term = createModeTerminal({ columns: 120, rows: 32 });
		mode = new InteractiveMode(session, "test", () => {}, undefined, undefined, undefined, term.frame);
		await mode.init({ suppressWelcomeIntro: true, screen: "inline" });
		void mode.getUserInput();
		await term.settle();
		mode.showStartupChangelog(selection);
		await term.settle();
	}

	/** Rendered transcript rows, sans escapes, for the no-duplicate assertions. */
	function transcriptText(): string {
		const terminal = createTestTerminal(() => ({ main: mode.shell.transcript.nodes }), {
			columns: 120,
			rows: 200,
			theme: currentTheme(),
		});
		const text = terminal
			.rows()
			.map(row => Bun.stripANSI(row))
			.join("\n");
		terminal.dispose();
		return text;
	}

	it("draws the summary card on the empty first screen and not in the transcript", async () => {
		await start("summary");
		const screen = term.screen().join("\n");
		expect(screen).toContain("What's New · v9.9.9");
		expect(screen).toContain("Updated to v9.9.9 · 1 change in 1 release");
		expect(screen).toContain("1 fixed · Use /changelog for details.");
		expect(transcriptText()).not.toContain("What's New");
	});

	it("keeps the expanded full notes in the transcript while the card carries the counts", async () => {
		await start("expanded");
		expect(term.screen().join("\n")).toContain("What's New · v9.9.9");
		expect(transcriptText()).toContain("What's New");
		expect(transcriptText()).toContain("Something");
	});

	it("shows neither surface in hidden mode", async () => {
		await start("hidden");
		expect(term.screen().join("\n")).not.toContain("What's New");
		expect(transcriptText()).not.toContain("What's New");
	});
});
