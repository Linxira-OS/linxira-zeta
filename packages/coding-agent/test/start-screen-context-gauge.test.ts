import { afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import * as path from "node:path";
import { Agent } from "@linxiraos/pi-agent-core";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import { InteractiveMode } from "@linxiraos/zeta/modes/interactive-mode";
import { AgentSession } from "@linxiraos/zeta/session/agent-session";
import { AuthStorage } from "@linxiraos/zeta/session/auth-storage";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { jsx } from "@linxiraos/pi-tui";
import { CONSERVATIVE_EMOJI } from "@linxiraos/pi-tui/theme/contract";
import { TempDir } from "@linxiraos/pi-utils";
import { initTheme } from "../src/ui/theme/service";
import { createModeTerminal, type ModeTerminal } from "./helpers/mode-terminal";

/** Truecolor so the painter and the later terminal assertions stay on RGB cells. */
const DARK_TRUECOLOR = {
	truecolor: true,
	colors: 16_777_216,
	dark: true,
	emoji: CONSERVATIVE_EMOJI,
	styledUnderlines: false,
} as const;

/**
 * The context gauge lives above the composer (first screen and status band);
 * the sidebar must not repeat it. Before this change the empty first screen had
 * no gauge at all (the rail is hidden there) and the regular screen showed it
 * twice (rail + composer band).
 */
describe("context gauge placement", () => {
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

	async function start(): Promise<void> {
		tempDir = TempDir.createSync("@pi-context-gauge-");
		await Settings.init({ inMemory: true, cwd: tempDir.path(), overrides: { "git.enabled": false } });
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
	}

	it("draws the gauge directly above the first-screen composer", async () => {
		await start();
		await term.waitFor(screen => screen.some(row => row.includes("▱")));
		const screen = term.screen();
		const gaugeRow = screen.findIndex(row => row.includes("▱") && row.includes("0%"));
		expect(gaugeRow).toBeGreaterThanOrEqual(0);
		expect(screen[gaugeRow]).toContain("200K");
		// The band's gauge is the composer's top line; the input is its first content row.
		const composerRow = screen.findIndex((row, index) => index > gaugeRow && row.includes("Ask anything"));
		expect(composerRow).toBe(gaugeRow + 2);
	});

	it("keeps the status-band reading after a turn and no second gauge in the sidebar", async () => {
		await start();
		mode.present(() => jsx("text", { text: "HELLO TURN" }));
		await term.waitFor(screen => screen.some(row => row.includes("HELLO TURN")));
		await term.settle();
		const screen = term.screen();
		// The composer's own band still reads the occupancy; the old rail gauge (▰/▱ cells) is gone.
		expect(screen.some(row => row.includes("0.0%"))).toBe(true);
		expect(screen.some(row => row.includes("200K"))).toBe(true);
		expect(screen.join("\n")).not.toContain("▱");
	});
});
