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
 * The first screen shares the live composer's configurable status band; there
 * is no separate hardwired 1%/1M gauge, and the sidebar does not repeat the
 * context reading.
 */
describe("start-screen status band", () => {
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

	it("uses the configurable status band on the first screen and draws no separate gauge", async () => {
		await start();
		await term.waitFor(
			screen => screen.some(row => row.includes("0.0%")) && screen.some(row => row.includes("200K")),
		);
		const screen = term.screen();
		expect(screen.join("\n")).not.toContain("▱");
	});

	it("keeps the same band after a turn and adds no second gauge", async () => {
		await start();
		mode.present(() => jsx("text", { text: "HELLO TURN" }));
		await term.waitFor(screen => screen.some(row => row.includes("HELLO TURN")));
		await term.settle();
		const screen = term.screen();
		// The composer's own band reads the occupancy; no separate cell gauge exists.
		expect(screen.some(row => row.includes("0.0%"))).toBe(true);
		expect(screen.some(row => row.includes("200K"))).toBe(true);
		expect(screen.join("\n")).not.toContain("▱");
	});
});
