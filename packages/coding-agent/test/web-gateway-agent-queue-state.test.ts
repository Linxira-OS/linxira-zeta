/**
 * Backend state contract for an attached TUI.
 *
 * `get_state` and the synthesized `queue_update` push must both carry the
 * backend's current `liveSteered` count. Otherwise an attached client retains
 * a stale count and paints steered input as still pending (or drops a live
 * steer from the queue band) even though the running turn already took it.
 */
import { describe, expect, it } from "bun:test";
import { Settings } from "../src/config/settings";
import type { AgentSession } from "../src/session/agent-session";
import { type AgentEvent, type AgentState, AgentSessionWrapper, queueState } from "../src/server/web-gateway/agents";

type QueueSnapshot = { steering: string[]; followUp: string[]; liveSteered: number };

/**
 * Minimal session surface the wrapper reads. The goal reconcile path runs
 * detached and is intentionally a no-op: this test is about the queue wire
 * shape, not goal restoration.
 */
function fakeSession(queued: { value: QueueSnapshot }) {
	const noop = (): void => {};
	const holder: { listener?: (event: AgentEvent) => void } = {};
	const session = {
		model: null,
		agent: { state: { systemPrompt: [], thinkingLevel: undefined } },
		isStreaming: false,
		isCompacting: false,
		isBashRunning: false,
		autoCompactionEnabled: true,
		autoRetryEnabled: true,
		settings: Settings.isolated({}),
		sessionManager: {
			getSessionName: () => "queue-state",
			onEntryAppended: undefined,
			buildSessionContext: () => ({ mode: "none" }),
			getLeafId: () => null,
			getCwd: () => process.cwd(),
		},
		goalRuntime: { clearAccounting: noop },
		getQueuedMessages: () => queued.value,
		getPlanModeState: () => undefined,
		getGoalModeState: () => undefined,
		getVibeModeState: () => undefined,
		getTeamModeState: () => undefined,
		isGuidedGoalInterviewActive: () => false,
		getTodoPhases: () => [],
		getActiveToolNames: () => [],
		getContextUsage: () => undefined,
		getStateVersion: () => 3,
		setGoalModeState: noop,
		subscribe: (listener: (event: AgentEvent) => void) => {
			holder.listener = listener;
			return noop;
		},
		setBeforeNextUserTurn: noop,
		setAfterUserTurn: noop,
		registerSessionChangeCallback: () => noop,
		addDisposer: noop,
	};
	return { session, holder };
}

function wrapperFor(queued: { value: QueueSnapshot }) {
	const { session, holder } = fakeSession(queued);
	const wrapper = new AgentSessionWrapper(session as unknown as AgentSession, "session-1", null);
	const events: AgentEvent[] = [];
	wrapper.onEvent(event => events.push(event));
	return {
		wrapper,
		events,
		emit: (event: Record<string, unknown>) => holder.listener?.(event as AgentEvent),
	};
}

describe("backend agent queue state", () => {
	it("reports liveSteered in get_state", async () => {
		const queued = { value: { steering: ["live", "later"], followUp: ["after"], liveSteered: 1 } };
		const { wrapper } = wrapperFor(queued);

		const state = (await wrapper.send({ type: "get_state" })) as AgentState;

		expect(state.queuedMessages).toEqual({
			steering: ["live", "later"],
			followUp: ["after"],
			liveSteered: 1,
		});
	});

	it("emits the current liveSteered count on the synthesized queue_update", () => {
		const queued = { value: { steering: ["live"], followUp: [], liveSteered: 1 } };
		const { emit, events } = wrapperFor(queued);

		emit({ type: "agent_end", messages: [] });
		expect(events.find(event => event.type === "queue_update")).toEqual({
			type: "queue_update",
			steering: ["live"],
			followUp: [],
			liveSteered: 1,
		});

		// The transcript recorded the steer: the same push now reports zero
		// instead of echoing the previous count.
		queued.value = { steering: [], followUp: [], liveSteered: 0 };
		emit({ type: "agent_end", messages: [] });
		expect(events.filter(event => event.type === "queue_update").at(-1)).toEqual({
			type: "queue_update",
			steering: [],
			followUp: [],
			liveSteered: 0,
		});
	});

	it("normalizes both wire surfaces through one shape", () => {
		const snapshot: { steering: string[]; followUp: string[]; liveSteered: number } = {
			steering: ["a"],
			followUp: ["b"],
			liveSteered: 1,
		};
		const normalized = queueState(snapshot);
		expect(normalized).toEqual({ steering: ["a"], followUp: ["b"], liveSteered: 1 });
		// Copies: a later runtime mutation must not rewrite an emitted frame.
		snapshot.steering.push("c");
		expect(normalized.steering).toEqual(["a"]);
	});
});
