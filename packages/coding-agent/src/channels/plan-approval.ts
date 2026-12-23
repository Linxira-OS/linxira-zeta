/**
 * plan-approval — remote plan-approval execution for `zetacode serve` (no TUI).
 *
 * Replicates the core branches of interactive-mode's `#approvePlan` for the
 * web/IM path, operating directly on the `AgentSession`:
 *
 * - `preserve` — keep the transcript, inject the approved-plan synthetic prompt.
 * - `compact`  — distill the plan-mode transcript, then inject the prompt.
 * - `fresh`    — start a new conversation, persist the approved plan, inject.
 * - `cancel`   — do nothing; plan mode stays active.
 *
 * The synthetic approved-plan prompt (`plan-mode-approved.md`) makes the agent
 * read `planFilePath` and execute the plan with full tool access. Unlike the
 * interactive path this never touches TUI state — serve mode has no UI.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { isEnoent, logger, prompt } from "@linxiraos/pi-utils";
import { derivePlanGoalObjective } from "../goals/plan-objective";
import { cfgGoalEnabled } from "../goals/settings";
import { resolvePlanTitle } from "../plan-mode/approved-plan";
import { mirrorPlanToTracking } from "../tools/tracking";
import { type LocalProtocolOptions, resolveLocalUrlToPath } from "../internal-urls";
import planModeApprovedPrompt from "../prompts/system/plan-mode-approved.md" with { type: "text" };
import planModeCompactInstructionsPrompt from "../prompts/system/plan-mode-compact-instructions.md" with { type: "text" };
import type { AgentSession } from "../session/agent-session";

export type PlanApproveMode = "preserve" | "compact" | "fresh" | "cancel";

export interface PlanApprovalRequest {
	planFilePath: string;
	mode: PlanApproveMode;
}

export interface PlanApprovalResult {
	approved: boolean;
	error?: string;
}

/** Map an IM reply to a plan-approval mode: 1=preserve, 2=compact, 3=fresh, 4=cancel. */
export function parsePlanApprovalReply(body: string): PlanApproveMode | null {
	const reply = body.trim();
	if (reply === "1") return "preserve";
	if (reply === "2") return "compact";
	if (reply === "3") return "fresh";
	if (reply === "4") return "cancel";
	return null;
}

/** Exact conversation scope a pending plan approval belongs to. */
export interface PlanApprovalScope {
	instanceId: string;
	peer: string;
	threadId?: string;
	userId?: string;
}

export interface PendingPlanApprovalRecord {
	planFilePath: string;
	expiresAt: number;
	session: AgentSession;
}

export interface PlanApprovalMatch extends PendingPlanApprovalRecord {
	mode: PlanApproveMode;
}

/** Stable key: instance + chat + thread + sender (all four must match). */
export function planApprovalScopeKey(scope: PlanApprovalScope): string {
	return [scope.instanceId, scope.peer, scope.threadId ?? "", scope.userId ?? ""].join("\u0000");
}

/**
 * Pending remote plan approvals keyed by the exact conversation scope.
 *
 * Another sender or another thread replying "1"-"4" must never approve a plan
 * that was proposed to someone else, so lookup matches all of instance, chat,
 * thread and sender. A mismatched reply is ignored (the pending entry stays
 * intact) and falls through to normal message routing. Expired entries are
 * dropped; binding changes and explicit cancels clear the scope.
 */
export class PendingPlanApprovals {
	readonly #pending = new Map<string, PendingPlanApprovalRecord>();
	readonly #now: () => number;

	constructor(now: () => number = Date.now) {
		this.#now = now;
	}

	/** Register (or replace) the pending plan for one exact conversation scope. */
	register(scope: PlanApprovalScope, record: PendingPlanApprovalRecord): void {
		this.#pending.set(planApprovalScopeKey(scope), record);
	}

	/**
	 * Match and consume an approval reply for the exact scope. Returns
	 * undefined for a non-command reply, a different sender/thread (leaving
	 * the pending entry intact) or an expired approval.
	 */
	take(
		scope: PlanApprovalScope,
		body: string,
		options: { isValid?: (record: PendingPlanApprovalRecord) => boolean } = {},
	): PlanApprovalMatch | undefined {
		const now = this.#now();
		for (const [pendingKey, pending] of this.#pending) {
			if (now > pending.expiresAt) this.#pending.delete(pendingKey);
		}
		const key = planApprovalScopeKey(scope);
		const entry = this.#pending.get(key);
		if (!entry) return undefined;
		if (options.isValid && !options.isValid(entry)) {
			this.#pending.delete(key);
			return undefined;
		}
		const mode = parsePlanApprovalReply(body);
		if (!mode) return undefined;
		this.#pending.delete(key);
		return { ...entry, mode };
	}

	/** Drop a pending approval for one scope (cancel or binding/route change). */
	clearScope(scope: PlanApprovalScope): boolean {
		return this.#pending.delete(planApprovalScopeKey(scope));
	}

	/** Drop every pending approval (runtime stop/restart). */
	clear(): void {
		this.#pending.clear();
	}

	/** Remove all TTL-expired approvals; returns how many were dropped. */
	prune(): number {
		const now = this.#now();
		let dropped = 0;
		for (const [key, entry] of this.#pending) {
			if (now > entry.expiresAt) {
				this.#pending.delete(key);
				dropped += 1;
			}
		}
		return dropped;
	}

	get size(): number {
		return this.#pending.size;
	}

	has(scope: PlanApprovalScope): boolean {
		const entry = this.#pending.get(planApprovalScopeKey(scope));
		return entry !== undefined && this.#now() <= entry.expiresAt;
	}
}

async function readPlanFile(planFilePath: string, localProtocolOptions: LocalProtocolOptions): Promise<string | null> {
	try {
		const resolved = resolveLocalUrlToPath(planFilePath, localProtocolOptions);
		const content = await Bun.file(resolved).text();
		return content.trim() ? content : null;
	} catch (error) {
		if (isEnoent(error)) return null;
		throw error;
	}
}

async function writePlanFile(
	planFilePath: string,
	content: string,
	localProtocolOptions: LocalProtocolOptions,
): Promise<void> {
	const resolved = resolveLocalUrlToPath(planFilePath, localProtocolOptions);
	await fs.promises.mkdir(path.dirname(resolved), { recursive: true });
	await fs.promises.writeFile(resolved, content, "utf8");
}

/**
 * Execute the plan-approval decision for the given session. Resolves when the
 * approved-execution turn finishes (the prompt call blocks for the whole run).
 */
export async function approveRemotePlan(
	session: AgentSession,
	request: PlanApprovalRequest,
	localProtocolOptions: LocalProtocolOptions,
): Promise<PlanApprovalResult> {
	const { planFilePath, mode } = request;

	if (mode === "cancel") {
		return { approved: false };
	}

	const planContent = await readPlanFile(planFilePath, localProtocolOptions);
	if (planContent === null) {
		return { approved: false, error: `Plan file not found: ${planFilePath}` };
	}

	// The task stated at plan entry (when any) is the goal objective of the
	// execution round; captured before the plan state is cleared below.
	const goalObjective = derivePlanGoalObjective({
		statedTask: session.getPlanModeState()?.objective,
		planContent,
	});

	try {
		// Leave plan mode so the execution turn runs with the normal toolset.
		session.setPlanModeState(undefined);

		if (mode === "fresh") {
			// New conversation: clear the transcript, then persist the approved
			// plan at the (possibly re-keyed) artifacts path so the synthetic
			// prompt's read lands on disk.
			await session.newSession();
			await writePlanFile(planFilePath, planContent, localProtocolOptions);
		} else if (mode === "compact") {
			const compactionPrompt = prompt.render(planModeCompactInstructionsPrompt, { planFilePath });
			await session.compact(compactionPrompt);
		}

		// Approved plans execute as a goal: the execution turn carries the goal
		// context, and the goal's own continuation (`goal.continuationModes`,
		// "web" for the gateway) drives the remaining work instead of stopping
		// after the first turn. Entered after the `fresh` branch above, which
		// replaces the transcript, and before the execution prompt. A goal that
		// cannot start (goal mode disabled, a paused goal the runtime refuses to
		// replace) must not fail the approval — the plan is executed either way.
		if (goalObjective && cfgGoalEnabled.get(session.settings)) {
			try {
				await session.enterGoalMode({ objective: goalObjective });
			} catch (error) {
				logger.warn("Remote plan approval could not start goal mode", {
					error: error instanceof Error ? error.message : String(error),
				});
			}
		}

		session.setPlanReferencePath(planFilePath);
		session.markPlanReferenceSent();
		// Mirror the approved plan into project tracking. Best-effort and gated on
		// `tracking.enabled` inside the helper: a tracking miss must never fail an
		// approval. Slug comes from the shared title resolver so this path names
		// the mirror exactly like the yolo/TUI paths.
		await mirrorPlanToTracking({
			settings: session.settings,
			cwd: session.sessionManager.getCwd(),
			slug: resolvePlanTitle({ planContent, planFilePath }).title,
			planContent,
		});
		const approvedPrompt = prompt.render(planModeApprovedPrompt, {
			planFilePath,
			planContent,
			contextPreserved: mode !== "fresh",
			// `{{#has tools "…"}}` blocks (todo, tracking_update) need the live
			// active tool set; omitting it silently drops them.
			tools: session.getActiveToolNames(),
		});
		await session.prompt(approvedPrompt);
		return { approved: true };
	} catch (error) {
		logger.warn("Remote plan approval failed", {
			mode,
			error: error instanceof Error ? error.message : String(error),
		});
		return { approved: false, error: error instanceof Error ? error.message : String(error) };
	}
}
