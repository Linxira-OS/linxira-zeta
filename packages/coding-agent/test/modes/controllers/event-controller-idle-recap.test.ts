import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import { Settings } from "@linxiraos/zeta/config/settings";
import { EventController } from "@linxiraos/zeta/modes/controllers/event-controller";
import type { AgentSessionEventListener } from "@linxiraos/zeta/session/agent-session-events";
import { IdleMaintenance, type IdleMaintenanceSession } from "@linxiraos/zeta/session/idle-maintenance";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { createInteractiveModeContext } from "../../helpers/interactive-mode-context";
import { beginSettingsTest, restoreSettingsTestState, type SettingsTestState } from "../../helpers/settings-test-state";
import { transcriptText } from "../../helpers/transcript-text";
import { makeAssistantMessage } from "../../session-manager/helpers";

let settingsState: SettingsTestState | undefined;
beforeEach(async () => {
	settingsState = beginSettingsTest();
	await Settings.init({ inMemory: true });
});
afterEach(() => {
	vi.restoreAllMocks();
	restoreSettingsTestState(settingsState);
	settingsState = undefined;
});

describe("EventController idle recap presentation", () => {
	it("renders one recap notice with the existing single-line whitespace normalization", () => {
		const ctx = createInteractiveModeContext();
		const controller = new EventController(ctx);
		try {
			controller.presentIdleRecap("Where\tthings\nstand;  next step");
			expect(ctx.shell.transcript.blocks()).toHaveLength(1);
			expect(transcriptText(ctx.shell, 200)).toContain("Where things stand; next step");
		} finally {
			controller.dispose();
		}
	});

	it("does not mount a blank recap notice", () => {
		const ctx = createInteractiveModeContext();
		const controller = new EventController(ctx);
		try {
			controller.presentIdleRecap("\n \t");
			expect(ctx.shell.transcript.blocks()).toHaveLength(0);
		} finally {
			controller.dispose();
		}
	});
});

describe("Idle recap generation language", () => {
	it.each(["en", "zh"] as const)("uses the session's %s setting at request time", async language => {
		const assistant = makeAssistantMessage();
		const sessionManager = SessionManager.inMemory();
		sessionManager.setSessionName("Review src/index.ts");
		let onEvent: AgentSessionEventListener | undefined;
		const runEphemeralTurn = vi.fn<IdleMaintenanceSession["runEphemeralTurn"]>(async () => ({
			replyText: "Recap",
			assistantMessage: assistant,
		}));
		const session: IdleMaintenanceSession = {
			settings: Settings.isolated({ language, "recap.enabled": true, "recap.idleSeconds": 1 }),
			sessionManager,
			model: getBundledModel("anthropic", "claude-sonnet-4-5"),
			messages: [assistant],
			isCompacting: false,
			isSessionTransitioning: false,
			isRunActive: false,
			isStreaming: false,
			hasAdmittedSubmission: false,
			queuedMessageCount: 0,
			promptCacheEntry: undefined,
			subscribe: listener => {
				onEvent = listener;
				return () => {
					onEvent = undefined;
				};
			},
			waitForRunEnd: async () => {},
			waitForAdmittedSubmissions: async () => {},
			getContextUsage: () => undefined,
			getGoalModeState: () => undefined,
			getTodoPhases: () => [],
			runIdleCompaction: async () => {},
			runEphemeralTurn,
		};
		vi.useFakeTimers();
		const maintenance = new IdleMaintenance(session, {});
		try {
			onEvent?.({ type: "agent_end", messages: [assistant] });
			await Promise.resolve();
			vi.advanceTimersByTime(1000);
			const request = runEphemeralTurn.mock.calls[0]?.[0];
			expect(request?.promptText).toContain("Review src/index.ts");
			if (language === "zh") expect(request?.promptText).toContain("Write the recap in Simplified Chinese");
			else expect(request?.promptText).not.toContain("Simplified Chinese");
		} finally {
			maintenance.dispose();
			vi.useRealTimers();
		}
	});
});
