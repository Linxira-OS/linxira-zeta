/**
 * Goal control for a first-level Vibe worker's own session.
 *
 * A worker is a real task-executor {@link AgentSession}; the only difference
 * from an interactive session is who owns goal mode. The main session assigns
 * (set), inspects (get), or removes (clear) the goal through
 * {@link VibeSessionRegistry}; this module performs the session-side work.
 *
 * Goal mode is journaled as the child transcript's `mode_change`, exactly like
 * a top-level session. {@link restoreWorkerGoalFromJournal} rebuilds the live
 * `GoalModeState` on a revived session, so a parked worker keeps its goal
 * across turns and across idle park/revive.
 */
import type { AgentSession } from "../session/agent-session";
import type { Goal } from "../tools/details/goal";
import { remainingTokens } from "./runtime";
import { cfgGoalEnabled } from "./settings";
import { type GoalModeState, goalFromModeData } from "./state";

/** Goal mode as the main session observes it on a worker. */
export interface WorkerGoalSnapshot {
	goal: Goal | null;
	/** Goal mode is armed and the worker's turns are goal turns. */
	enabled: boolean;
	/** `active` and still being pursued; false for paused/complete/budget-limited. */
	active: boolean;
	complete: boolean;
	/** Goal mode phase, `undefined` when no goal exists. */
	mode: GoalModeState["mode"] | undefined;
	remainingTokens: number | null;
}

const GOAL_TOOL = "goal";
/** Entry count at which each live session's transcript goal was last reconciled. */
const reconciledEntryCounts = new WeakMap<AgentSession, number>();

/** Detached, main-safe view of a worker's goal state. */
export function workerGoalSnapshot(state: GoalModeState | undefined): WorkerGoalSnapshot {
	const goal = state?.goal ? { ...state.goal } : null;
	return {
		goal,
		enabled: state?.enabled === true,
		active: state?.enabled === true && goal?.status === "active",
		complete: goal?.status === "complete",
		mode: state?.mode,
		remainingTokens: remainingTokens(goal),
	};
}

async function ensureGoalTool(session: AgentSession, previousTools: string[]): Promise<void> {
	const enabled = session.getEnabledToolNames();
	if (enabled.includes(GOAL_TOOL)) return;
	session.setGoalModePreviousTools(previousTools.filter(name => name !== GOAL_TOOL));
	await session.setActiveToolsByName([...new Set([...enabled, GOAL_TOOL])]);
}

/**
 * Rebuild goal mode from the worker's journal after a cold revive.
 *
 * A fresh `AgentSession` starts without `GoalModeState`; the top-level hosts
 * reconcile it from the transcript themselves. Workers have no host, so the
 * Vibe runtime calls this before a queued follow-up turn (and before every
 * main-facing goal operation). Idempotent per live session; `force` re-reads
 * the transcript after external tool changes.
 */
export async function restoreWorkerGoalFromJournal(
	session: AgentSession,
	options?: { force?: boolean },
): Promise<GoalModeState | undefined> {
	const current = session.getGoalModeState();
	if (!options?.force && current !== undefined) return current;
	const entryCount = session.sessionManager.getEntries().length;
	if (!options?.force && reconciledEntryCounts.get(session) === entryCount) return current;
	reconciledEntryCounts.set(session, entryCount);
	if (!cfgGoalEnabled.get(session.settings) || session.restrictToolNames) return current;
	const context = session.sessionManager.buildSessionContext();
	if (context.mode !== "goal" && context.mode !== "goal_paused") return session.getGoalModeState();
	const goal = goalFromModeData(context.modeData);
	if (!goal) return session.getGoalModeState();

	// A completed goal keeps its record visible to `get`/`clear` but never
	// re-arms continuation. A paused/budget-limited goal stays journaled for a
	// later resume; it does not advertise the goal tool until then.
	const terminal = goal.status === "complete" || goal.status === "dropped";
	const enabled = context.mode === "goal" && !terminal;
	const state: GoalModeState = {
		enabled,
		mode: goal.status === "complete" ? "exiting" : "active",
		...(goal.status === "complete" ? { reason: "completed" as const } : {}),
		goal,
	};
	session.setGoalModeState(state);
	const enabledTools = session.getEnabledToolNames();
	const withoutGoal = enabledTools.filter(name => name !== GOAL_TOOL);
	if (enabled) {
		session.setGoalModePreviousTools(withoutGoal);
		await ensureGoalTool(session, withoutGoal);
		// Workers keep pursuing an assigned goal across a revive, unlike a
		// resumed top-level session where the operator is asked to resume.
		await session.goalRuntime.onThreadResumed({ preserveActiveGoal: true });
	} else {
		session.goalRuntime.clearAccounting();
		if (enabledTools.includes(GOAL_TOOL)) await session.setActiveToolsByName(withoutGoal);
	}
	return session.getGoalModeState();
}

/**
 * Set (or replace) the worker's goal and enter Goal mode on its own session.
 * An identical objective with the same budget is a no-op, so retrying a set
 * does not reset accumulated goal usage.
 */
export async function assignWorkerGoal(
	session: AgentSession,
	input: { objective: string; tokenBudget?: number },
): Promise<GoalModeState> {
	const objective = input.objective.trim();
	if (!objective) throw new Error("goal objective is required");
	if (session.restrictToolNames)
		throw new Error("This worker session has a restricted toolset and cannot run a goal.");
	if (!cfgGoalEnabled.get(session.settings)) throw new Error("Goal mode is disabled in settings (goal.enabled).");

	await restoreWorkerGoalFromJournal(session);
	const existing = session.getGoalModeState();
	if (!existing?.goal || existing.goal.status === "complete" || existing.goal.status === "dropped") {
		await session.enterGoalMode({ objective, tokenBudget: input.tokenBudget });
		const next = session.getGoalModeState();
		if (!next?.enabled) throw new Error("Goal mode could not be entered on this worker session.");
		await session.sessionManager.ensureOnDisk();
		return next;
	}

	if (existing.goal.objective === objective) {
		if (existing.goal.tokenBudget !== input.tokenBudget) {
			const updated = await session.goalRuntime.onBudgetMutated(input.tokenBudget);
			if (updated) session.setGoalModeState(updated);
		} else if (!existing.enabled) {
			const resumed = await session.goalRuntime.resumeGoal();
			session.setGoalModeState(resumed);
			await ensureGoalTool(session, session.getEnabledToolNames());
		}
		await session.sessionManager.ensureOnDisk();
		return session.getGoalModeState()!;
	}

	// A different objective is an explicit replacement. Resume first when the
	// goal is paused so the runtime accepts the replace, then keep its budget
	// accounting semantics.
	const previousTools = session.getEnabledToolNames().filter(name => name !== GOAL_TOOL);
	if (!existing.enabled) {
		const resumed = await session.goalRuntime.resumeGoal();
		session.setGoalModeState(resumed);
	}
	const replaced = await session.goalRuntime.replaceGoal({
		objective,
		tokenBudget: input.tokenBudget,
	});
	session.setGoalModeState(replaced);
	await ensureGoalTool(session, previousTools);
	await session.sessionManager.ensureOnDisk();
	return replaced;
}

/** Remove the worker's goal and leave Goal mode. Returns the dropped goal, if any. */
export async function clearWorkerGoal(session: AgentSession): Promise<Goal | null> {
	await restoreWorkerGoalFromJournal(session);
	const current = session.getGoalModeState();
	const dropped = current?.goal ? await session.goalRuntime.dropGoal() : undefined;
	// `dropGoal` already cleared the state; exit restores the pre-goal toolset
	// and clears the snapshot (`#goalModePreviousTools`).
	await session.exitGoalMode({ reason: "dropped" });
	await session.sessionManager.ensureOnDisk();
	return dropped ?? current?.goal ?? null;
}
