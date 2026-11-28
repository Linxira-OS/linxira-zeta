/**
 * Contract: exiting plan mode while a model turn is streaming interrupts that
 * turn immediately, rather than only affecting the next turn.
 *
 * Regression for #9699: `#enterPlanMode` steers a fresh plan context into a live
 * turn, but `#exitPlanMode` used to clear state without touching the in-flight
 * turn. The turn-start `plan-mode-active.md` block orders the model to keep
 * planning until it writes a plan, so a mid-turn user exit appeared to do nothing
 * — the agent kept acting in plan mode until it produced a plan. Exit must now
 * abort the streaming turn (mirroring `#exitVibeMode`).
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "bun:test";
import { Agent, type StreamFn } from "@linxiraos/pi-agent-core";
import { AssistantMessageEventStream } from "@linxiraos/pi-ai/utils/event-stream";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import { InteractiveMode } from "@linxiraos/zeta/modes/interactive-mode";
import { AgentSession } from "@linxiraos/zeta/session/agent-session";
import type { AuthStorage } from "@linxiraos/zeta/session/auth-storage";
import { USER_INTERRUPT_LABEL } from "@linxiraos/zeta/session/messages";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { EventBus } from "@linxiraos/zeta/utils/event-bus";
import { TempDir } from "@linxiraos/pi-utils";
import { createAssistantMessage, createInMemoryAuthStorage } from "./helpers/agent-session-setup";
import { initTheme } from "../src/ui/theme/service";
import { createModeTerminal } from "./helpers/mode-terminal";

describe("InteractiveMode plan mode exit", () => {
	let tempDir: TempDir;
	let authStorage: AuthStorage;
	let session: AgentSession;
	let streamFn: StreamFn | undefined;
	let mode: InteractiveMode;
	let modelRegistry: ModelRegistry;

	beforeAll(async () => {
		initTheme();
		tempDir = TempDir.createSync("@pi-plan-exit-");
		authStorage = createInMemoryAuthStorage();
		modelRegistry = new ModelRegistry(authStorage);
	});

	beforeEach(async () => {
		resetSettingsForTest();
		await Settings.init({ inMemory: true, cwd: tempDir.path() });
		const model = modelRegistry.find("anthropic", "claude-sonnet-4-5");
		if (!model) throw new Error("Expected claude-sonnet-4-5 to exist in registry");
		// prompt() preflights credentials via modelRegistry.getApiKey; the in-memory
		// auth storage has no anthropic key, so stub it.
		vi.spyOn(modelRegistry, "getApiKey").mockResolvedValue("test-key");
		streamFn = undefined;
		session = new AgentSession({
			agent: new Agent({
				initialState: { model, systemPrompt: ["Test"], tools: [], messages: [] },
				streamFn: (...args) => {
					if (!streamFn) throw new Error("No test stream configured");
					return streamFn(...args);
				},
			}),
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
			new EventBus(),
			createModeTerminal().frame,
		);
	});

	afterEach(async () => {
		mode?.stop();
		await session?.dispose();
		vi.restoreAllMocks();
		resetSettingsForTest();
	});

	afterAll(() => {
		authStorage.close();
		tempDir.removeSync();
	});

	it("aborts the in-flight turn when exited mid-stream", async () => {
		const started = Promise.withResolvers<void>();
		let abortReason: unknown;
		streamFn = (_model, _context, options) => {
			const stream = new AssistantMessageEventStream();
			queueMicrotask(() => {
				stream.push({ type: "start", partial: createAssistantMessage("") });
				options?.signal?.addEventListener(
					"abort",
					() => {
						abortReason = options.signal?.reason;
						stream.push({ type: "error", reason: "aborted", error: createAssistantMessage("Aborted") });
					},
					{ once: true },
				);
				started.resolve();
			});
			return stream;
		};

		await mode.handlePlanModeCommand();
		expect(mode.planModeEnabled).toBe(true);

		const prompt = session.prompt("Investigate and plan");
		await started.promise;
		expect(session.isStreaming).toBe(true);

		// Exit plan mode while the turn is still streaming.
		await mode.handlePlanModeCommand();
		await prompt;

		expect(mode.planModeEnabled).toBe(false);
		expect(session.isStreaming).toBe(false);
		expect(session.getPlanModeState()).toBeUndefined();
		expect(abortReason).toBe(USER_INTERRUPT_LABEL);
	});

	it("journals the ultra workflow and keeps it when plan mode pauses", async () => {
		await mode.handlePlanModeCommand(undefined, undefined, "ultra");
		expect(mode.planModeEnabled).toBe(true);
		const planEntry = session.sessionManager
			.getBranch()
			.filter(entry => entry.type === "mode_change")
			.at(-1);
		expect(planEntry?.mode).toBe("plan");
		expect((planEntry?.data as { workflow?: unknown } | undefined)?.workflow).toBe("ultra");

		await mode.handlePlanModeCommand();
		expect(mode.planModeEnabled).toBe(false);
		expect(mode.planModePaused).toBe(true);
		const pausedEntry = session.sessionManager
			.getBranch()
			.filter(entry => entry.type === "mode_change")
			.at(-1);
		expect(pausedEntry?.mode).toBe("plan_paused");
		expect((pausedEntry?.data as { workflow?: unknown } | undefined)?.workflow).toBe("ultra");
	});
});
