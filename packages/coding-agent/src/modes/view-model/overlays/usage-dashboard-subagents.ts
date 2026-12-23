/**
 * Subagent usage projection for `/usage`: one row per subagent in the current
 * session tree, with its outcome and direct usage, plus the averages the
 * dashboard shows beside the main agent's own spend.
 */
import { MAIN_AGENT_ID } from "../../../registry/agent-hub-types";
import { sessionFileBelongsToRoot } from "../../../registry/persisted-agents";
import type { AgentRef } from "../../../registry/agent-registry";
import type { SessionObserverRegistry } from "../../../task/session-observer-registry";
import type {
	UsageDashboardSubagentOutcome,
	UsageDashboardSubagentRow,
	UsageDashboardSubagentsSummary,
} from "../../../ui/overlays/panels/usage-dashboard-model";
import { type AgentMetrics, hubRowMetrics } from "./agent-hub-projection";

function finite(value: number | undefined): number {
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

function outcomeOf(
	ref: AgentRef,
	observed: ReturnType<SessionObserverRegistry["getSession"]>,
): UsageDashboardSubagentOutcome {
	if (observed?.status === "active") return "running";
	if (observed?.status === "completed") return "completed";
	if (observed?.status === "failed") return "failed";
	if (observed?.status === "aborted") return "aborted";
	if (ref.status === "aborted") return "aborted";
	if (ref.status === "running") return "running";
	if (ref.lifecycle?.acceptedAt !== undefined || ref.lifecycle?.responseAt !== undefined) return "completed";
	if (ref.status === "parked" || ref.status === "idle") return "completed";
	return "running";
}

/** Summarize the subagents of `rootSessionFile` for the usage dashboard. */
export function summarizeUsageSubagents(args: {
	readonly refs: readonly AgentRef[];
	readonly observers?: SessionObserverRegistry;
	readonly rootSessionFile: string | undefined;
}): UsageDashboardSubagentsSummary {
	const mainIds = new Set([MAIN_AGENT_ID]);
	for (const ref of args.refs) if (ref.kind === "main") mainIds.add(ref.id);
	const sessionMetrics = new WeakMap<object, { metrics: AgentMetrics | undefined }>();
	const rows: UsageDashboardSubagentRow[] = [];
	for (const ref of args.refs) {
		if (ref.kind !== "sub" || mainIds.has(ref.id)) continue;
		const observed = args.observers?.getSession(ref.id);
		const inTree =
			args.rootSessionFile !== undefined
				? ref.sessionFile
					? sessionFileBelongsToRoot(ref.sessionFile, args.rootSessionFile)
					: observed !== undefined
				: observed !== undefined || ref.session !== null;
		if (!inTree) continue;
		const metrics = hubRowMetrics(ref, observed, sessionMetrics);
		const progress = observed?.progress;
		const tokens = finite(metrics?.tokens);
		const durationMs = finite(metrics?.durationMs);
		const outcome = outcomeOf(ref, observed);
		rows.push({
			id: ref.id,
			name: ref.displayName || progress?.agent || ref.history?.agent || ref.id,
			...(progress?.modelRole || ref.history?.modelRole
				? { role: progress?.modelRole ?? ref.history?.modelRole }
				: {}),
			...(progress?.resolvedModel || ref.history?.resolvedModel
				? { model: progress?.resolvedModel ?? ref.history?.resolvedModel }
				: {}),
			outcome,
			tokens,
			requests: finite(metrics?.requests),
			tools: finite(metrics?.tools),
			cost: finite(metrics?.cost),
			durationMs,
			...(tokens > 0 && durationMs > 0 ? { speed: tokens / (durationMs / 1000) } : {}),
			...(metrics?.contextTokens !== undefined ? { contextTokens: metrics.contextTokens } : {}),
			...(metrics?.contextWindow !== undefined ? { contextWindow: metrics.contextWindow } : {}),
		});
	}
	rows.sort((a, b) => {
		const active = Number(a.outcome === "running") - Number(b.outcome === "running");
		return active !== 0 ? -active : a.id.localeCompare(b.id);
	});
	let running = 0;
	let completed = 0;
	let failed = 0;
	let aborted = 0;
	let cost = 0;
	let tokens = 0;
	let requests = 0;
	for (const row of rows) {
		if (row.outcome === "running") running++;
		else if (row.outcome === "completed") completed++;
		else if (row.outcome === "failed") failed++;
		else aborted++;
		cost += row.cost;
		tokens += row.tokens;
		requests += row.requests;
	}
	const finished = completed + failed + aborted;
	const count = rows.length;
	return {
		rows,
		count,
		running,
		completed,
		failed,
		aborted,
		...(finished > 0 ? { successRate: completed / finished } : {}),
		cost,
		tokens,
		requests,
		averageCost: count > 0 ? cost / count : 0,
		averageTokens: count > 0 ? tokens / count : 0,
		averageRequests: count > 0 ? requests / count : 0,
	};
}
