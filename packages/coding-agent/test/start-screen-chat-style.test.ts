import { afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import * as path from "node:path";
import { Agent } from "@linxiraos/pi-agent-core";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import { CHAT_COLUMN_ROLE, type ChatStyle, chatColumnWidth } from "@linxiraos/zeta/config/chat-style";
import { InteractiveMode } from "@linxiraos/zeta/modes/interactive-mode";
import { AgentSession } from "@linxiraos/zeta/session/agent-session";
import { AuthStorage } from "@linxiraos/zeta/session/auth-storage";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { jsx } from "@linxiraos/pi-tui";
import { CONSERVATIVE_EMOJI } from "@linxiraos/pi-tui/theme/contract";
import { createTestTerminal } from "@linxiraos/pi-tui/testing/terminal";
import { TempDir } from "@linxiraos/pi-utils";
import { initTheme } from "../src/ui/theme/service";
import { createModeTerminal, type ModeTerminal } from "./helpers/mode-terminal";

/**
 * `display.chatStyle` gives the first screen and the conversation the same
 * three column compositions: reader centers a narrow column, main keeps the
 * content of a narrower column at its left edge, console centers the narrowest
 * terminal-native column. The transcript, its prose and the composer share
 * the column; the status line stays full width.
 */
const DARK_TRUECOLOR = {
	truecolor: true,
	colors: 16_777_216,
	dark: true,
	emoji: CONSERVATIVE_EMOJI,
	styledUnderlines: false,
} as const;

const COLUMNS = 120;
const PROSE = "conversation-column-probe";

/** Cells `row` leaves blank before its first glyph. */
function leading(row: string): number {
	return row.length - row.trimStart().length;
}

describe("chat style columns", () => {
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

	async function start(style: ChatStyle, columns = COLUMNS): Promise<void> {
		tempDir = TempDir.createSync("@pi-chat-style-");
		const overrides = {
			"git.enabled": false,
			"display.chatStyle": style,
			"composer.shape": "box",
			"tui.sidebar": false,
		} as const;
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
		term = createModeTerminal({ columns, rows: 32 });
		mode = new InteractiveMode(session, "test", () => {}, undefined, undefined, undefined, term.frame);
		await mode.init({ suppressWelcomeIntro: true, screen: "inline" });
		void mode.getUserInput();
		await term.waitFor(screen => screen.some(row => row.includes("vtest")));
		await term.settle();
	}

	/** End the start screen with one settled prose block, drawing the real composer. */
	async function beginConversation(): Promise<void> {
		term.frame.hideWelcome();
		const block = mode.shell.transcript.append(() => jsx("text", { text: PROSE }));
		mode.shell.transcript.settle(block);
		await term.waitFor(screen => !screen.some(row => row.includes("vtest")));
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
		const cardLeading = leading(cardLine);
		expect(cardLeading).toBe(expectedLeft);
		expect(cardLine.trimEnd().length).toBe(expectedLeft + cardWidth);

		const versionRow = screen.find(row => row.includes("vtest"));
		if (!versionRow) throw new Error("version row missing");
		const versionLeading = leading(versionRow);
		if (leftAligned) expect(versionLeading).toBe(expectedLeft);
		else expect(versionLeading).toBeGreaterThan(expectedLeft);
	});

	it.each([
		["reader", 88],
		["main", 76],
		["console", 68],
	] as const)("%s keeps the transcript and composer in the conversation column", async (style, cardWidth) => {
		await start(style);
		await beginConversation();
		const expectedLeft = Math.floor((COLUMNS - cardWidth) / 2);

		const proseRow = term
			.text()
			.split("\n")
			.find(row => row.includes(PROSE));
		if (!proseRow) throw new Error(`prose row missing; text:\n${term.text()}`);
		// A bare prose block is set one cell in from the column's edge.
		expect(leading(proseRow)).toBe(expectedLeft + 1);

		// The bottom border carries no status emoji, so its cells are exactly the column's.
		const composerRow = term.screen().find(row => row.includes("╰"));
		if (!composerRow) throw new Error(`composer missing; screen:\n${term.screen().join("\n")}`);
		expect(leading(composerRow)).toBe(expectedLeft);
		expect(composerRow.trimEnd().length).toBe(expectedLeft + cardWidth);
	});

	it("falls back to the usable width below 48 cells", async () => {
		await start("reader", 40);
		await beginConversation();
		const proseRow = term
			.text()
			.split("\n")
			.find(row => row.includes(PROSE));
		if (!proseRow) throw new Error(`prose row missing; text:\n${term.text()}`);
		expect(leading(proseRow)).toBe(2);
		const composerRow = term.screen().find(row => row.includes("╰"));
		if (!composerRow) throw new Error(`composer missing; screen:\n${term.screen().join("\n")}`);
		expect(leading(composerRow)).toBe(1);
		expect(composerRow.trimEnd().length).toBe(1 + 38);
	});

	it("centers the column in the cells beside the side rail", () => {
		const term = createTestTerminal(
			() => ({
				main: [
					jsx("col", {
						role: CHAT_COLUMN_ROLE,
						max: { w: `${chatColumnWidth("reader", COLUMNS - 24)}ch` },
						children: jsx("text", { text: PROSE }),
					}),
				],
				side: [jsx("col", { basis: 24, children: jsx("text", { text: "rail" }) })],
			}),
			{ columns: COLUMNS, rows: 8 },
		);
		const row = term.screen().find(line => line.includes(PROSE));
		if (!row) throw new Error(`prose row missing; screen:\n${term.screen().join("\n")}`);
		const mainWidth = COLUMNS - 24;
		const columnWidth = chatColumnWidth("reader", mainWidth);
		// The column centers in the 96 cells main keeps beside the rail; the rail starts at column 96.
		expect(leading(row)).toBe(Math.floor((mainWidth - columnWidth) / 2) + 1);
		expect(row.indexOf("rail")).toBe(mainWidth);
	});
});
