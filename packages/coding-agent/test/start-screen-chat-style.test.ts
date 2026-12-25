import { afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import * as path from "node:path";
import { Agent } from "@linxiraos/pi-agent-core";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import type { ChatStyle } from "@linxiraos/zeta/config/chat-style";
import { InteractiveMode } from "@linxiraos/zeta/modes/interactive-mode";
import { AgentSession } from "@linxiraos/zeta/session/agent-session";
import { AuthStorage } from "@linxiraos/zeta/session/auth-storage";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { CONSERVATIVE_EMOJI } from "@linxiraos/pi-tui/theme/contract";
import { TempDir } from "@linxiraos/pi-utils";
import { initTheme } from "../src/ui/theme/service";
import { createModeTerminal, type ModeTerminal } from "./helpers/mode-terminal";

/**
 * `display.chatStyle` gives the first screen three compositions (the same
 * setting later drives the conversation column): reader centers a narrow
 * column, main column left-aligns the same column, console centers a narrower
 * console card.
 */
const DARK_TRUECOLOR = {
	truecolor: true,
	colors: 16_777_216,
	dark: true,
	emoji: CONSERVATIVE_EMOJI,
	styledUnderlines: false,
} as const;

const COLUMNS = 120;

describe("chat style start screen", () => {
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

	async function start(style: ChatStyle): Promise<void> {
		tempDir = TempDir.createSync("@pi-chat-style-");
		await Settings.init({
			inMemory: true,
			cwd: tempDir.path(),
			overrides: { "git.enabled": false, "display.chatStyle": style, "composer.shape": "box" },
		});
		authStorage = await AuthStorage.create(path.join(tempDir.path(), "testauth.db"));
		const modelRegistry = new ModelRegistry(authStorage);
		const model = modelRegistry.find("anthropic", "claude-sonnet-4-5");
		if (!model) throw new Error("Expected claude-sonnet-4-5 to exist in registry");
		session = new AgentSession({
			agent: new Agent({ initialState: { model, systemPrompt: ["Test"], tools: [], messages: [] } }),
			sessionManager: SessionManager.create(tempDir.path(), tempDir.path()),
			settings: Settings.isolated({ "display.chatStyle": style, "composer.shape": "box" }),
			modelRegistry,
		});
		term = createModeTerminal({ columns: COLUMNS, rows: 32 });
		mode = new InteractiveMode(session, "test", () => {}, undefined, undefined, undefined, term.frame);
		await mode.init({ suppressWelcomeIntro: true, screen: "inline" });
		void mode.getUserInput();
		await term.waitFor(screen => screen.some(row => row.includes("vtest")));
		await term.settle();
	}

	it.each([
		["reader", 88, false],
		["main", 76, true],
		["console", 68, false],
	] as const)("%s uses its own column", async (style, cardWidth, leftAligned) => {
		await start(style);
		const screen = term.screen();
		const cardRow = screen.findIndex(row => row.includes("╭"));
		expect(cardRow).toBeGreaterThanOrEqual(0);
		const cardLine = screen[cardRow]!;
		const expectedLeft = Math.floor((COLUMNS - cardWidth) / 2);
		const leading = cardLine.length - cardLine.trimStart().length;
		expect(leading).toBe(expectedLeft);
		expect(cardLine.trimEnd().length).toBe(expectedLeft + cardWidth);

		const versionRow = screen.find(row => row.includes("vtest"));
		if (!versionRow) throw new Error("version row missing");
		const versionLeading = versionRow.length - versionRow.trimStart().length;
		if (leftAligned) expect(versionLeading).toBe(expectedLeft);
		else expect(versionLeading).toBeGreaterThan(expectedLeft);
	});
});
