/**
 * The hidden conversation-state node zetacode publishes to Tern: Terminal's
 * ambient tank reads it to decide whether the conversation is pristine. It is
 * one `status` node in the dock, hidden from layout and focus; it is reset by
 * a new/cleared session and turns non-blank on the first message, tool call or
 * error.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import * as path from "node:path";
import { Agent } from "@linxiraos/pi-agent-core";
import type { AssistantMessage, UserMessage } from "@linxiraos/pi-ai";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import { InteractiveMode } from "@linxiraos/zeta/modes/interactive-mode";
import { AgentSession } from "@linxiraos/zeta/session/agent-session";
import { AuthStorage } from "@linxiraos/zeta/session/auth-storage";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { TempDir } from "@linxiraos/pi-utils";
import { AMBIENT_STATE_ROLE } from "../src/ui/shell/ambient";
import { initTheme } from "../src/ui/theme/service";
import { createModeTerminal } from "./helpers/mode-terminal";
import { nativeShell } from "./helpers/native-shell";

function user(text: string): UserMessage {
	return { role: "user", content: text, timestamp: 1 };
}

function assistant(stop: "stop" | "error"): AssistantMessage {
	return {
		role: "assistant",
		content: [{ type: "text", text: stop === "error" ? "failed" : "ok" }],
		api: "anthropic-messages",
		provider: "anthropic",
		model: "claude-sonnet-4-5",
		stopReason: stop,
		...(stop === "error" ? { errorMessage: "provider failed" } : {}),
		usage: {
			input: 10,
			output: 5,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 15,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		timestamp: 2,
	};
}

describe("ambient conversation signal in a Tern terminal", () => {
	let tempDir: TempDir;
	let authStorage: AuthStorage;
	let session: AgentSession;
	let mode: InteractiveMode;

	beforeAll(() => {
		initTheme();
	});

	beforeEach(async () => {
		resetSettingsForTest();
		tempDir = TempDir.createSync("@zeta-ambient-signal-");
		await Settings.init({ inMemory: true, cwd: tempDir.path() });
		authStorage = await AuthStorage.create(path.join(tempDir.path(), "testauth.db"));
		const modelRegistry = new ModelRegistry(authStorage);
		const model = modelRegistry.find("anthropic", "claude-sonnet-4-5");
		if (!model) throw new Error("Expected claude-sonnet-4-5 to exist in registry");
		session = new AgentSession({
			agent: new Agent({ initialState: { model, systemPrompt: ["Test"], tools: [], messages: [] } }),
			sessionManager: SessionManager.create(tempDir.path(), tempDir.path()),
			settings: Settings.isolated({}),
			modelRegistry,
		});
		mode = new InteractiveMode(
			session,
			"test",
			undefined,
			undefined,
			undefined,
			undefined,
			createModeTerminal().frame,
		);
	});

	afterEach(async () => {
		mode?.stop();
		await session?.dispose();
		authStorage?.close();
		tempDir?.removeSync();
		resetSettingsForTest();
	});

	it("publishes one hidden dock node, not a surface, and flips as the conversation changes", async () => {
		await using ui = await nativeShell(mode.shell);
		const signal = () => ui.node("status", "ambient");
		const props = () => signal().p;

		const initial = signal();
		expect(initial.parent).toBe("dock");
		expect(props()).toMatchObject({
			role: AMBIENT_STATE_ROLE,
			hidden: true,
			blank: true,
			messages: 0,
			error: false,
			tools: false,
		});
		// The same session surface holds it; the node never takes focus.
		const surface = ui.surface("inline");
		expect(surface?.id).toBe(ui.sf);
		expect(surface?.focus).not.toBe(initial.id);
		expect(ui.surface("screen")).toBeUndefined();

		// The first prompt counts before message_end commits it, so the tank
		// never outlives the user's keystroke. A session event republishes it.
		session.agent.state.streamMessage = user("hello");
		mode.isInitialized = true;
		await mode.eventController.handleEvent({ type: "state_version_changed", stateVersion: 1 });
		expect(props()).toMatchObject({ blank: false, messages: 1, error: false, tools: false });

		session.agent.state.streamMessage = null;
		session.agent.appendMessage(user("hello"));
		mode.syncAmbientState();
		session.agent.appendMessage(assistant("stop"));
		mode.syncAmbientState();
		expect(props()).toMatchObject({ blank: false, messages: 2, error: false, tools: false });

		// A live tool call is activity even when no message is in flight.
		session.agent.state.pendingToolCalls.add("call-1");
		mode.syncAmbientState();
		expect(props()).toMatchObject({ blank: false, messages: 2, error: false, tools: true });
		session.agent.state.pendingToolCalls.delete("call-1");

		session.agent.appendMessage({ ...assistant("error"), timestamp: 3 });
		mode.syncAmbientState();
		expect(props()).toMatchObject({ blank: false, messages: 3, error: true, tools: false });
	});

	it("restores blank after /clear, and a resumed conversation starts non-blank", async () => {
		session.agent.appendMessage(user("old prompt"));
		session.agent.appendMessage(assistant("stop"));
		mode.syncAmbientState();

		await using ui = await nativeShell(mode.shell);
		const props = () => ui.node("status", "ambient").p;
		expect(props()).toMatchObject({ blank: false, messages: 2 });

		await mode.handleClearCommand();
		expect(props()).toMatchObject({ blank: true, messages: 0, error: false, tools: false });
		expect(ui.surface("inline")?.focus).not.toBe(ui.node("status", "ambient").id);
	});
});
