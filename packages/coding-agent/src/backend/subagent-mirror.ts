/**
 * Mirror the backend session's subagent roster into the attached TUI.
 *
 * The gateway already projects the same rows the Agent Hub renders and streams
 * them at `/api/agent/:id/subagents/events` (snapshot + lifecycle/progress in
 * the RPC frame vocabulary). The attached client re-emits those payloads on
 * the local observability bus, so the existing `SessionObserverRegistry`,
 * `/agents`, `/hub`, the subagent HUD and the pinned badge all work unchanged.
 *
 * Rows that only exist on disk (persisted/parked) are part of the snapshot for
 * the web roster; the TUI's live registry intentionally lists only sessions it
 * has seen start, so a terminal row is emitted once and then left alone.
 */

import { AgentRegistry, type AgentRegistryApi } from "../registry/agent-registry";
import type { AgentStatus } from "../registry/agent-hub-types";
import { TASK_SUBAGENT_LIFECYCLE_CHANNEL, TASK_SUBAGENT_PROGRESS_CHANNEL } from "../task/session-observer-registry";
import type { AgentProgress, AgentSource } from "../task/task-details";
import { logger } from "@linxiraos/pi-utils";
import type { SubagentLifecyclePayload, SubagentProgressPayload } from "../task";
import { emitSubagentFrame, type EventBus } from "../utils/event-bus";
import type { BackendClient } from "./client";

/** The subset of a gateway roster row this mirror consumes. */
export interface BackendSubagentRow {
	id: string;
	displayName?: string;
	kind?: "sub" | "advisor";
	status: AgentStatus;
	taskStatus?: AgentProgress["status"];
	parentId?: string | null;
	depth?: number;
	index?: number;
	agent?: string;
	agentSource?: string;
	description?: string;
	task?: string;
	assignment?: string;
	sessionFile?: string | null;
	/** Registry row with no live session (finished and pruned). */
	persisted?: boolean;
	detached?: boolean;
	parentToolCallId?: string;
	createdAt?: number;
	lastActivity?: number;
	activity?: string;
	lifecycle?: { responseAt?: number; acceptedAt?: number; terminalAt?: number };
	/** Accepted-but-still-running leak the backend flags for a finished run. */
	staleAcceptedRun?: boolean;
	progress?: Partial<AgentProgress> & {
		lastIntent?: string;
		currentTool?: string;
		toolCount?: number;
		requests?: number;
		tokens?: number;
		contextTokens?: number;
		contextWindow?: number;
		cost?: number;
		durationMs?: number;
		recentOutput?: string[];
	};
}

/** Gateway SSE frames (see `server/web-gateway/subagents.ts`). */
type MirrorFrame =
	| ({ type: "subagent_snapshot"; subagents?: BackendSubagentRow[] } & Record<string, unknown>)
	| { type: "subagent_lifecycle"; payload: SubagentLifecyclePayload }
	| { type: "subagent_progress"; payload: SubagentProgressPayload }
	| { type: "subagent_status"; subagent: BackendSubagentRow }
	| { type: "subagent_removed"; id: string };

const AGENT_SOURCES: ReadonlySet<string> = new Set([
	"builtin",
	"user",
	"project",
	"extension",
	"plugin",
	"mcp",
	"unknown",
] as const);

function agentSource(value: string | undefined): AgentSource {
	return (value && AGENT_SOURCES.has(value) ? value : "unknown") as AgentSource;
}

/** Registry status → observer lifecycle status. */
export function lifecycleStatus(
	row: Pick<BackendSubagentRow, "status" | "taskStatus" | "persisted" | "lifecycle" | "staleAcceptedRun">,
): SubagentLifecyclePayload["status"] {
	// The task record is authoritative for a terminal outcome; the roster
	// status only says where the worker sits between turns (`idle`/`parked`).
	// Checking idle/parked first reported every finished parked agent as
	// "started", so the HUD counted them as running forever.
	if (row.taskStatus === "aborted" || row.status === "aborted") return "aborted";
	if (row.taskStatus === "failed") return "failed";
	if (row.taskStatus === "completed") return "completed";
	// The registry's terminal stamp survives the later idle/parked status frame;
	// without reading it, that frame resurrects a finished row as "started" and
	// the running HUD keeps the agent until the session is parked for good.
	if (row.staleAcceptedRun === true) return "completed";
	if (row.lifecycle?.terminalAt !== undefined && row.status !== "running") return "completed";
	// A pruned registry row has no live session to run another turn: its idle
	// or parked status is the tombstone of a finished run, not activity.
	if (row.persisted === true && (row.status === "idle" || row.status === "parked")) return "completed";
	// A live worker with an idle/parked last turn is still a listed subagent;
	// only an actually terminal row disappears.
	if (row.status === "running" || row.status === "idle" || row.status === "parked") return "started";
	if (row.taskStatus === "pending" || row.taskStatus === "running") return "started";
	return "completed";
}

/** Project one roster row onto the lifecycle payload the observer registry consumes. */
export function lifecycleFromRow(row: BackendSubagentRow): SubagentLifecyclePayload {
	const status = lifecycleStatus(row);
	return {
		id: row.id,
		agent: row.agent ?? row.displayName ?? row.kind ?? "subagent",
		agentSource: agentSource(row.agentSource),
		description: row.description ?? row.task,
		status,
		sessionFile: row.sessionFile ?? undefined,
		parentToolCallId: row.parentToolCallId,
		index: row.index ?? 0,
		detached: row.detached,
		...(status === "started" && (row.status === "running" || row.status === "idle" || row.status === "parked")
			? { activity: row.status }
			: {}),
	};
}

/** Project a roster row's bounded progress onto an `AgentProgress` snapshot. */
export function progressFromRow(row: BackendSubagentRow): SubagentProgressPayload | undefined {
	const raw = row.progress;
	if (!raw) return undefined;
	const status = row.taskStatus ?? (row.status === "running" ? "running" : "completed");
	const progress: AgentProgress = {
		index: row.index ?? raw.index ?? 0,
		id: row.id,
		agent: row.agent ?? row.displayName ?? "subagent",
		agentSource: agentSource(row.agentSource),
		status,
		task: row.task ?? row.description ?? "",
		assignment: row.assignment,
		description: row.description,
		lastIntent: raw.lastIntent,
		currentTool: raw.currentTool,
		recentTools: raw.recentTools ?? [],
		recentOutput: raw.recentOutput ?? [],
		toolCount: raw.toolCount ?? 0,
		requests: raw.requests ?? 0,
		tokens: raw.tokens ?? 0,
		contextTokens: raw.contextTokens,
		contextWindow: raw.contextWindow,
		cost: raw.cost ?? 0,
		durationMs: raw.durationMs ?? 0,
		...(raw as Partial<AgentProgress>),
	};
	return {
		index: progress.index,
		agent: progress.agent,
		agentSource: progress.agentSource,
		task: progress.task,
		parentToolCallId: row.parentToolCallId,
		assignment: row.assignment,
		progress,
		sessionFile: row.sessionFile ?? undefined,
		detached: row.detached,
	};
}

/**
 * Mirror one backend roster row into the process-global agent registry. The
 * Agent Hub lists registry refs, not observer sessions, so a video of the
 * roster is not enough: without this, the HUD shows agents while the hub says
 * "No agents in this session". `register` mints a generation on first sight;
 * later frames only update status/activity so a progress snapshot cannot reset
 * a live run.
 */
function syncRegistryRow(registry: AgentRegistryApi | undefined, row: BackendSubagentRow): void {
	if (!registry) return;
	const id = row.id;
	const existing = registry.get(id);
	// Never mutate a local ref that happens to share an id; mirror-owned refs
	// carry the backend transcript path from their first frame.
	if (existing && row.sessionFile != null && existing.sessionFile !== row.sessionFile) return;
	const status = row.staleAcceptedRun === true && row.status === "running" ? "idle" : row.status;
	if (!existing) {
		registry.register({
			id,
			displayName: row.displayName ?? row.agent ?? id,
			kind: row.kind ?? "sub",
			...(row.parentId ? { parentId: row.parentId } : {}),
			status,
			session: null,
			sessionFile: row.sessionFile ?? null,
			...(row.createdAt !== undefined ? { createdAt: row.createdAt } : {}),
			...(row.lastActivity !== undefined ? { lastActivity: row.lastActivity } : {}),
			...(row.activity || row.progress?.currentTool
				? { activity: row.activity ?? row.progress?.currentTool ?? "" }
				: {}),
		});
		return;
	}
	if (existing.status !== status) registry.setStatus(id, status);
	const activity = row.activity ?? row.progress?.currentTool;
	if (activity) registry.setActivity(id, activity);
}

/** Drop the refs this mirror owns; used when its stream closes or a session is left. */
function releaseRegistryRows(
	registry: AgentRegistryApi | undefined,
	known: ReadonlyMap<string, BackendSubagentRow>,
): void {
	if (!registry) return;
	for (const [id, row] of known) {
		const ref = registry.get(id);
		// A local ref with the same id is not ours to delete.
		if (!ref || (row.sessionFile != null && ref.sessionFile !== row.sessionFile)) continue;
		registry.unregister(id, ref);
	}
}

/** Feed one parsed SSE frame into the local observer buses. */
export function applySubagentFrame(
	frame: MirrorFrame,
	eventBus: EventBus | undefined,
	subagentEventBus: EventBus | undefined,
	known: Map<string, BackendSubagentRow>,
	registry: AgentRegistryApi | undefined = AgentRegistry.global(),
): void {
	switch (frame.type) {
		case "subagent_snapshot": {
			const rows = frame.subagents ?? [];
			const seen = new Set<string>();
			for (const row of rows) {
				seen.add(row.id);
				const previous = known.get(row.id);
				known.set(row.id, row);
				syncRegistryRow(registry, row);
				const status = lifecycleStatus(row);
				if (status !== "started") {
					// Retire a row that was previously live, but never resurrect a
					// terminal one: the registry's progress handler creates unseen
					// ids as active, so progress frames for finished rows must not
					// be emitted.
					if (previous && lifecycleStatus(previous) === "started") {
						emitSubagentFrame(eventBus, subagentEventBus, TASK_SUBAGENT_LIFECYCLE_CHANNEL, lifecycleFromRow(row));
					}
					continue;
				}
				emitSubagentFrame(eventBus, subagentEventBus, TASK_SUBAGENT_LIFECYCLE_CHANNEL, lifecycleFromRow(row));
				const progress = progressFromRow(row);
				if (progress) {
					emitSubagentFrame(eventBus, subagentEventBus, TASK_SUBAGENT_PROGRESS_CHANNEL, progress);
				}
			}
			// A row that vanished from the authoritative roster while it was live
			// ended without a lifecycle frame (backend restart or registry prune).
			for (const [id, row] of known) {
				if (seen.has(id)) continue;
				if (lifecycleStatus(row) === "started") {
					emitSubagentFrame(eventBus, subagentEventBus, TASK_SUBAGENT_LIFECYCLE_CHANNEL, {
						...lifecycleFromRow(row),
						status: "aborted",
					});
				}
				known.delete(id);
				const ref = registry?.get(id);
				if (ref) registry?.unregister(id, ref);
			}
			return;
		}
		case "subagent_lifecycle":
			known.set(frame.payload.id, {
				...(known.get(frame.payload.id) ?? {
					id: frame.payload.id,
					status: "running",
				}),
				status:
					frame.payload.status === "started" ? "running" : frame.payload.status === "aborted" ? "aborted" : "idle",
				taskStatus:
					frame.payload.status === "started"
						? "running"
						: frame.payload.status === "completed"
							? "completed"
							: frame.payload.status === "failed"
								? "failed"
								: "aborted",
			});
			emitSubagentFrame(eventBus, subagentEventBus, TASK_SUBAGENT_LIFECYCLE_CHANNEL, frame.payload);
			return;
		case "subagent_progress":
			emitSubagentFrame(eventBus, subagentEventBus, TASK_SUBAGENT_PROGRESS_CHANNEL, frame.payload);
			return;
		case "subagent_status": {
			const row = frame.subagent;
			const previous = known.get(row.id);
			known.set(row.id, row);
			syncRegistryRow(registry, row);
			// Status is the authoritative row state; emit a lifecycle transition
			// only when it changed, so repeated snapshots do not restart rows.
			if (!previous || lifecycleStatus(row) !== lifecycleStatus(previous)) {
				emitSubagentFrame(eventBus, subagentEventBus, TASK_SUBAGENT_LIFECYCLE_CHANNEL, lifecycleFromRow(row));
			}
			return;
		}
		case "subagent_removed": {
			const row = known.get(frame.id);
			known.delete(frame.id);
			const ref = registry?.get(frame.id);
			if (ref) registry?.unregister(frame.id, ref);
			if (!row) return;
			if (lifecycleStatus(row) === "started") {
				emitSubagentFrame(eventBus, subagentEventBus, TASK_SUBAGENT_LIFECYCLE_CHANNEL, {
					...lifecycleFromRow(row),
					status: "aborted",
				});
			}
			return;
		}
	}
}

/** Tail the roster SSE stream until `signal` aborts. */
export async function mirrorSubagents(options: {
	client: BackendClient;
	sessionId: string;
	eventBus?: EventBus;
	subagentEventBus?: EventBus;
	signal: AbortSignal;
	registry?: AgentRegistryApi;
	/** Called after the initial roster snapshot has been applied. */
	onSnapshot?: () => void;
}): Promise<void> {
	const known = new Map<string, BackendSubagentRow>();
	const registry = options.registry ?? AgentRegistry.global();
	try {
		let snapshotSeen = false;
		for await (const frame of options.client.subagentEvents(options.sessionId, { signal: options.signal })) {
			applySubagentFrame(
				frame as unknown as MirrorFrame,
				options.eventBus,
				options.subagentEventBus,
				known,
				registry,
			);
			if (!snapshotSeen && frame.type === "subagent_snapshot") {
				snapshotSeen = true;
				options.onSnapshot?.();
			}
		}
	} catch (error) {
		if (options.signal.aborted) return;
		logger.debug("backend subagent mirror closed", { error: String(error) });
	} finally {
		releaseRegistryRows(registry, known);
	}
}
