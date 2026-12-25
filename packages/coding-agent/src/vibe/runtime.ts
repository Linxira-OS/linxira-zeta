import {
	type VibeSessionState,
	type VibeScreenSnapshot,
	type VibeSpawnOutcome,
	type VibeSendOutcome,
	type VibeKillOutcome,
	type VibeWaitOutcome,
} from "../tools/details/vibe";
/**
 * Vibe mode worker-session runtime.
 *
 * Owns the persistent, addressable worker sessions ("CLIs") the vibe director
 * drives. Each worker is a real task-executor subagent with full tool access:
 * spawned once through {@link runSubprocess} (keep-alive), continued
 * turn-by-turn through {@link runSubagentFollowUpTurn}. Between turns the
 * worker lives in the AgentRegistry / AgentLifecycleManager as an adopted idle
 * agent (TTL park + JSONL revive), so its conversation context survives across
 * turns and even across parking.
 *
 * Every turn runs as an AsyncJobManager job, so a completed turn self-delivers
 * into the director's conversation exactly like an async `task` result, and
 * `vibe_wait` can block on the first settling turn with `hub`-wait semantics.
 */
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { escapeXmlAttribute, isRecord, logger, prompt, Snowflake } from "@linxiraos/pi-utils";
import {
	AsyncJobError,
	type AsyncJob,
	type AsyncJobManagerApi,
	type AsyncJobOrigin,
	type AsyncJobRunResult,
} from "../async/job-manager";
import { validateAgentAccountPools } from "../config/account-pools";
import { resolveAgentModelSelection, resolveExplicitModelRole } from "../config/model-resolver";
import {
	assignWorkerGoal,
	clearWorkerGoal,
	restoreWorkerGoalFromJournal,
	workerGoalSnapshot,
} from "../goals/worker-goal";
import { removeLocalAgentScratch, sessionLocalProtocolOptions } from "../internal-urls";
import { registerArtifactsDir } from "../internal-urls/registry-helpers";
import { MCPManager } from "../mcp/manager";
import vibeTurnResultTemplate from "../prompts/tools/vibe-turn-result.md" with { type: "text" };
import { AgentLifecycleManager, persistAgentTombstone } from "../registry/agent-lifecycle";
import { type AgentRef, AgentRegistry, MAIN_AGENT_ID } from "../registry/agent-registry";
import { registerPersistedSubagents, sessionFileBelongsToRoot } from "../registry/persisted-agents";
import { isLocalAgentSession } from "../session/agent-session-handle";
import type { AgentSession } from "../session/agent-session";
import { SessionManager, SessionPersistenceIndeterminateError } from "../session/session-manager";
import type { Model } from "@linxiraos/pi-catalog/types";
import { getBundledAgent } from "../task/agents";
import {
	type VibeLifecycleClass,
	type VibeWorkerIdentity,
	parseLifecycleEvent,
	VIBE_LIFECYCLE_CUSTOM_TYPE,
	VIBE_LIFECYCLE_VERSION,
	type VibeLifecycleBase,
	type VibeLifecycleEvent,
	type VibeSpawnLifecycleEvent,
	type VibeTombstoneReason,
} from "./lifecycle";
import { CLI_THINKING_LEVELS, parseCliThinkingLevel } from "../thinking/levels";
import { resolveSubagentModelOverride } from "../task/model-switch";
import { resolveTaskAgentIdentity, type TaskAgentIdentity } from "../task/agent-identity";
import type { ConfiguredThinkingLevel } from "../utils/render-utils";
import {
	attachStructuredOutputMetadata,
	type ExecutorOptions,
	runSubagentFollowUpTurn,
	runSubprocess,
} from "../task/executor";
import { generateTaskName, sanitizeAgentId } from "../task/name-generator";
import { AgentOutputManager } from "../task/output-manager";
import { type AgentDefinition, TASK_SUBAGENT_LIFECYCLE_CHANNEL } from "../task/types";
import {
	type AgentProgress,
	oneLineLabel,
	type SingleResult,
	type StructuredSubagentSchemaMode,
} from "../task/task-details";
import { teamWriteLaunchGuard } from "../team/entry";
import { resolveTeamPersonaForRole } from "../team/personas";
import { presetForTeamRole } from "../team/role-presets";
import { findCatalogRole, readTeamCatalogSync, type TeamRole, type TeamUpgradeWorker } from "../team/catalog";
import { appendTeamAudit } from "../team/audit";
import {
	acquireRoleModuleLeases,
	assertTeamSpawnAdmitted,
	buildTeamWorkerScope,
	isTeamWorkerCwdInRoleProject,
	releaseTeamModuleLeases,
	resolveRoleProject,
	resolveTeamSpawnCatalog,
	revalidateTeamWorkerScope,
	teamLeaseHeartbeatIntervalMs,
	TeamLeaseManager,
	type TeamModuleLease,
	type TeamWorkerScope,
} from "../team/scope";
import {
	auditAndRevertTeamTurn,
	captureTeamWorkspaceSnapshot,
	formatTeamViolationNotice,
	prepareTeamWorkerWorkspace,
	type TeamTurnViolationReport,
	type TeamWorkspaceSnapshot,
} from "../team/workspace";
import { loadTeamIdentity, loadTeamPersona, type TeamPersonaPack } from "../team/identity";
import type { ToolSession } from "../tools";
import { buildOutputValidator } from "../tools/output-schema-validator";
import { formatDuration } from "@linxiraos/pi-tui/term/painters/elapsed";
import { ToolError } from "../tools/tool-errors";
import type { EventBus } from "../utils/event-bus";
import { calculateTokensPerSecond } from "../utils/token-rate";

import { type VibeBroadcastOutcome, type VibeCli, type VibeGoalOp, type VibeGoalOutcome } from "../tools/details/vibe";

import { cfgTaskAgentAccountPools, cfgTaskEnableLsp } from "../task/settings";
import {
	deliverPendingTeamRoomEvents,
	isActiveTeamScope,
	leaveTeam,
	post as postTeamRoom,
	syncMembers,
} from "./team-rooms";
/**
 * CLI flavor → bundled agent type. This IS the model-tier mapping: `sonic`
 * carries `model: "@smol"` (the configured fast/low-latency role) and `task`
 * carries `model: "@task"` (inherits the session's strong model).
 * Resolution goes through {@link resolveAgentModelSelection} exactly like a
 * `task` spawn, so `task.agentModelOverrides` and model-role settings apply.
 */
export const VIBE_CLI_AGENT: Record<VibeCli, string> = {
	fast: "sonic",
	good: "task",
};

/**
 * Thinking level for a worker when no explicit selector applies. A role preset
 * that declares its own `thinking-level` wins; otherwise the CLI tier's level
 * still applies, so an opt-in preset does not silently drop `sonic`'s effort.
 */
function workerDefaultThinkingLevel(
	agent: { readonly name: string; readonly thinkingLevel?: ConfiguredThinkingLevel },
	cli: VibeCli,
): ConfiguredThinkingLevel | undefined {
	if (agent.thinkingLevel !== undefined) return agent.thinkingLevel;
	const tier = getBundledAgent(VIBE_CLI_AGENT[cli]);
	return tier && tier.name !== agent.name ? tier.thinkingLevel : undefined;
}

/** Validate an explicit worker model selector; empty/absent stays undefined. */
function workerModelSelector(value: unknown): string | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== "string") throw new ToolError("model must be a model selector string.");
	const trimmed = value.trim();
	if (!trimmed) throw new ToolError("model must not be empty.");
	if (trimmed.length > 256 || /[\r\n\0]/.test(trimmed)) {
		throw new ToolError("model must be a single-line selector up to 256 characters.");
	}
	return trimmed;
}

/** Validate an explicit worker thinking selector; `inherit` is not a valid worker override. */
function workerThinkingSelector(value: unknown): ConfiguredThinkingLevel | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== "string") throw new ToolError("thinking must be a thinking selector string.");
	const trimmed = value.trim();
	const parsed = trimmed ? parseCliThinkingLevel(trimmed) : undefined;
	if (parsed === undefined) {
		throw new ToolError(`Invalid thinking level "${trimmed}". Expected one of: ${CLI_THINKING_LEVELS.join(", ")}.`);
	}
	return parsed;
}

/** Lenient restore helper for persisted lifecycle metadata; malformed old data is ignored. */
function restoredThinkingSelector(value: string | undefined): ConfiguredThinkingLevel | undefined {
	if (typeof value !== "string" || !value.trim()) return undefined;
	return parseCliThinkingLevel(value.trim());
}

/** Display fallback for a worker's configured model before the first resolved progress. */
function modelSelectorFromOverride(override: string | string[] | undefined): string | undefined {
	if (typeof override === "string") return override.trim() || undefined;
	const first = override?.[0];
	return typeof first === "string" && first.trim() ? first.trim() : undefined;
}

interface WorkerModelDefaults {
	readonly identity?: TaskAgentIdentity;
	readonly model?: string;
	readonly thinkingLevel?: ConfiguredThinkingLevel;
}

/** Bundled agent's model role, used to key fallback scopes while resolving a worker target. */
function bundledWorkerRole(target: string): string | undefined {
	const agent = getBundledAgent(target);
	return agent?.model ? resolveExplicitModelRole(agent.model) : undefined;
}

/**
 * Configured defaults for a worker from the same resolver as a normal task
 * spawn: `modelAgents` first, legacy `task.agentModelOverrides` second, then the
 * bundled agent definition. Checks the role id first, then the virtual
 * `worker` target, then the bundled agent name.
 */
function configuredWorkerModelDefaults(
	settings: ToolSession["settings"],
	targets: readonly string[],
): WorkerModelDefaults {
	let fallbackOnly: TaskAgentIdentity | undefined;
	for (const target of targets) {
		if (!target) continue;
		const role = bundledWorkerRole(target);
		const identity = resolveTaskAgentIdentity(settings, target, "vibe", role === undefined ? {} : { role });
		const model = identity.model ?? identity.legacyModel;
		if (model !== undefined || identity.thinkingLevel !== undefined) {
			return {
				identity,
				...(identity.model === undefined ? {} : { model: identity.model }),
				...(identity.thinkingLevel === undefined ? {} : { thinkingLevel: identity.thinkingLevel }),
			};
		}
		if (identity.fallback !== undefined && fallbackOnly === undefined) fallbackOnly = identity;
	}
	return fallbackOnly === undefined ? {} : { identity: fallbackOnly };
}

/** Rebuild a persisted worker's Team scope from lifecycle metadata + current catalog. */
function restoreTeamScopeFromSpawn(spawn: VibeSpawnLifecycleEvent): TeamWorkerScope | undefined {
	const team = spawn.team;
	if (!team) return undefined;
	try {
		const catalog = readTeamCatalogSync(team.teamRoot)?.catalog;
		if (!catalog) return undefined;
		const role = findCatalogRole(catalog, team.roleId);
		if (!role) return undefined;
		const workspaceRoot =
			team.workspaceRoot ?? spawn.cwd ?? path.join(team.teamRoot, "worktrees", team.projectId, team.roleId, "home");
		return buildTeamWorkerScope({
			teamRoot: team.teamRoot,
			catalog,
			role,
			projectId: team.projectId,
			workspaceRoot,
			inPlace: team.inPlace === true,
			personaId: team.personaId,
		});
	} catch {
		return undefined;
	}
}

/** One completed tool call in the per-turn activity trace. */
interface VibeTraceEntry {
	tool: string;
	args: string;
	endMs: number;
}

/** Cap on trace entries retained per turn (the run monitor keeps 5; we widen the window). */
const TURN_TRACE_CAP = 40;
/** Cap on a single rendered trace line. */
const TRACE_LINE_MAX = 120;
/** Default `vibe_wait` window when no timeout was given (ms). */
const DEFAULT_WAIT_TIMEOUT_MS = 30_000;
/** Response text cap inside a delivered turn result; full output stays at agent://<id>. */
const RESPONSE_PREVIEW_MAX = 6000;
/** Grace period for Vibe cancellation/release cleanup before teardown detaches (ms). */
const VIBE_TEARDOWN_GRACE_MS = 5_000;
/** Ephemeral workers may never outlive this bound, including failed/interrupted turns. */
const VIBE_EPHEMERAL_TTL_MS = 30 * 60_000;

export interface VibeOwnerScope {
	ownerId: string;
	parentSessionId: string;
	parentSessionFile: string | null;
}

/** Rollback snapshot for a Team scope's bindings, holder, and source writer. */
export interface TeamScopeOwnershipSnapshot {
	active: boolean;
	holderSessionId?: string;
	source?: VibeSourceSession;
	bindings: Array<{ sessionId: string; scope: VibeOwnerScope }>;
	displaced: Array<[string, string]>;
}

/** Minimal session shape needed to resolve a Vibe/Team owner scope. */
export interface VibeScopeSource {
	getAgentId?: () => string | null | undefined;
	getSessionId?: () => string | null | undefined;
	getSessionFile: () => string | null | undefined;
}

/** Session-like shape whose owner scope may be overridden by `/team attach`. */
export interface VibeScopedSession {
	getAgentId?: () => string | null | undefined;
	readonly sessionManager?: {
		getSessionId?: () => string | null | undefined;
		getSessionFile?: () => string | null | undefined;
	};
}

/** Read-only worker facts shared by Team room and host projections. */
export interface VibeWorkerView {
	id: string;
	/** Internal join key; host projections must strip the path before transport. */
	sessionFile?: string;
	identity: VibeWorkerIdentity;
	cli: VibeCli;
	state: VibeSessionState;
	createdAt: number;
	lastActivityAt: number;
	lastActivity?: string;
	turnMessage?: string;
	currentTool?: string;
	model?: string;
	thinking?: string;
	turns: number;
	queued: number;
	/** Team catalog project/module/lease/lifecycle facts (ADR-0128). */
	projectId?: string;
	modules?: readonly string[];
	lease?: {
		readonly projectId: string;
		readonly modules: readonly string[];
		readonly status: "held" | "released" | "violation";
	};
	lastSummary?: string;
	violations?: readonly string[];
	personaId?: string;
}

/** Result of configuring model/thinking on an existing first-level worker. */
export interface VibeConfigureOutcome {
	id: string;
	model?: string;
	thinking?: string;
	/** True when the change was applied to a live local child session as well as persisted. */
	liveUpdated: boolean;
}

interface ResolvedWorkerModelSelection {
	model?: Model;
	thinkingLevel?: ConfiguredThinkingLevel;
	explicitThinkingLevel?: boolean;
	problem?: string;
}

export interface VibeParentSession {
	getAgentId?: () => string | null;
	getSessionId?: () => string | null;
	getSessionFile: () => string | null;
	sessionManager?: ToolSession["sessionManager"] &
		Partial<
			Pick<
				SessionManager,
				"appendModeChange" | "appendEntriesAtomically" | "recoverPersistenceFromCurrentState" | "getBranch"
			>
		>;
	asyncJobManager?: AsyncJobManagerApi;
	settings: ToolSession["settings"];
	getActiveModelString?: () => string | undefined;
	getModelString?: () => string | undefined;
	/**
	 * Serialize a source-transcript write with the result writer and the
	 * session-switch gates. `work` receives the manager to write through: the
	 * live one when the pinned source is active again, otherwise the pinned
	 * clone. Only AgentSession's synthetic pinned parent supplies this.
	 */
	serializePersistence?: (
		work: (sessionManager: NonNullable<VibeParentSession["sessionManager"]>) => Promise<boolean>,
	) => Promise<boolean>;
}

/**
 * A source transcript pinned for workers whose parent session navigated away.
 * The manager is the clone an `AgentSession` takes at the switch (the same
 * `SessionManager.cloneCurrentSession` ownership snapshot the bash runner
 * uses), so lifecycle writes and queued follow-up turns keep landing in the
 * transcript the worker was spawned from instead of the active one.
 */
export interface VibeSourceSession {
	parentSessionId: string;
	parentSessionFile: string | null;
	leafId?: string | null;
	sessionManager: NonNullable<VibeParentSession["sessionManager"]>;
	serializePersistence?: VibeParentSession["serializePersistence"];
	/** Model selector active when the source was left, for a spawn whose first turn starts after the switch. */
	activeModelString?: string;
}

interface VibeRestoreCandidate {
	spawn: VibeSpawnLifecycleEvent;
	turnCount: number;
	lastActivityAt: number;
	inFlight: boolean;
	accepted?: boolean;
	tombstoneReason?: VibeTombstoneReason;
}

interface ResolvedVibeWorker {
	agent: AgentDefinition;
	modelOverride?: string | string[];
	/** Pre-expansion role alias behind {@link modelOverride}, when the worker agent named one. */
	modelRole?: string;
	/** Explicit fallback chain from `modelAgents`/`fallbackScopes` for this worker. */
	modelFallbackChain?: readonly string[];
	/** Selected thinking level with identity priority when the worker model came from config. */
	identityThinkingLevel?: ConfiguredThinkingLevel;
}

interface VibeTurnSchema {
	readonly outputSchema: unknown;
	readonly schemaMode: StructuredSubagentSchemaMode;
}

interface VibeHandoffOutcome {
	readonly to: string;
	readonly mode: VibeSendOutcome["mode"] | "failed";
	readonly jobId?: string;
	readonly error?: string;
}

interface VibeTurn {
	jobId: string;
	message: string;
	startedAt: number;
	/** Structured verdict contract requested for this turn, when any. */
	schema?: VibeTurnSchema;
	/** Explicit verifier worker that receives this turn's settled compact result, when any. */
	handoffTo?: string;
	/** Trace of tool calls completed during this turn, oldest first. */
	trace: VibeTraceEntry[];
	/** Total completed tool calls (trace may be narrower than this). */
	toolCount: number;
}

interface VibeRecord {
	id: string;
	cli: VibeCli;
	ownerId: string;
	parentSessionId: string;
	parentSessionFile: string | null;
	childSessionFile?: string;
	/** Checkout cwd the worker was spawned in (resolved for turn guards after revival). */
	cwd?: string;
	/** Team catalog worker scope (role modules, workspace, leases), fixed at spawn. */
	teamScope?: TeamWorkerScope;
	teamLeases?: TeamModuleLease[];
	personaId?: string;
	/** Rendered identity-layer prompt passed to the worker's first turn. */
	identityPrompt?: string;
	identityApplied?: string;
	lastSummary?: string;
	violations?: string[];
	violationsReverted?: string[];
	lastAudit?: TeamTurnViolationReport;
	identity: VibeWorkerIdentity;
	agent: AgentDefinition;
	/** Configured model selector from args/persona/role/configure (not expanded). */
	modelSelector?: string;
	/** Configured thinking selector from args/persona/role/configure. */
	thinking?: ConfiguredThinkingLevel;
	/** Last resolved thinking metadata reported by the executor, for display when no selector was set. */
	resolvedThinking?: ConfiguredThinkingLevel;
	modelOverride?: string | string[];
	/** Pre-expansion role alias behind {@link modelOverride}, when the worker agent named one. */
	modelRole?: string;
	/** Explicit fallback chain from `modelAgents`/`fallbackScopes` for this worker. */
	modelFallbackChain?: readonly string[];
	/** Selected thinking level with identity priority when the worker model came from config. */
	identityThinkingLevel?: ConfiguredThinkingLevel;
	state: VibeSessionState;
	createdAt: number;
	lastActivityAt: number;
	/** One-line gist of the latest activity (intent, tool, or result preview). */
	lastActivity?: string;
	/** Resolved model display string once known. */
	resolvedModel?: string;
	turn?: VibeTurn;
	/** Live view of the in-flight turn (current tool, intent, streamed text tail). */
	live?: {
		currentTool?: string;
		currentToolArgs?: string;
		lastIntent?: string;
		/** Latest streamed assistant text lines, oldest first. */
		outputTail: string[];
	};
	/** Job id of the most recently settled turn (wait snapshots after settle). */
	lastJobId?: string;
	/** Messages queued while a turn was in flight; drained into the next turn. */
	queue: string[];
	turnCount: number;
	killed: boolean;
	/** True while a parent switch is detaching this process-local record without terminating it. */
	suspended: boolean;
	/** Source transcript pinned across a parent-session switch; live again when that session returns. */
	source?: VibeSourceSession;
	/** Lifecycle writes in flight; keeps its source writer alive across reattach/close. */
	pendingPersistence: number;
	/** True only after a terminal lifecycle event has durably flushed. */
	terminalPersisted: boolean;
	/** Persisted absolute bound for ephemeral workers; residents use the executor's idle parking TTL. */
	expiresAt?: number;
	expiryTimer?: NodeJS.Timeout;
	/** Prevent a settling turn from starting more work during asynchronous terminal persistence. */
	terminating?: boolean;
	terminalCleanupComplete?: boolean;
}

type VibeTeardownStatus = "pending" | "settled" | "failed";

interface TrackedVibeTeardown {
	promise: Promise<void>;
	status: () => VibeTeardownStatus;
}

/** Observe cleanup without propagating a detached late rejection. */
function trackVibeTeardown(promise: Promise<unknown>, onError: (error: unknown) => void): TrackedVibeTeardown {
	let status: VibeTeardownStatus = "pending";
	return {
		promise: promise.then(
			() => {
				status = "settled";
			},
			error => {
				status = "failed";
				onError(error);
			},
		),
		status: () => status,
	};
}

/** Wait for cleanup only until the caller's shared absolute deadline. */
async function waitForVibeTeardown(tasks: readonly TrackedVibeTeardown[], deadline: number): Promise<boolean> {
	if (tasks.every(task => task.status() !== "pending")) return true;
	const remainingMs = deadline - Date.now();
	if (remainingMs <= 0) return false;
	const timeout = Promise.withResolvers<void>();
	const timer = setTimeout(timeout.resolve, remainingMs);
	timer.unref?.();
	try {
		return await Promise.race([
			Promise.allSettled(tasks.map(task => task.promise)).then(() => true),
			timeout.promise.then(() => false),
		]);
	} finally {
		clearTimeout(timer);
	}
}

/** Normalize a text fragment to one bounded roster/trace line. */
function firstLine(text: string, max = 100): string {
	return oneLineLabel(text, max);
}

function scopeKey(scope: VibeOwnerScope, id: string): string {
	return `${scope.parentSessionId}\0${scope.parentSessionFile ?? ""}\0${scope.ownerId}\0${id}`;
}

/**
 * Identity of an owner across transcript segments: compaction rotates the
 * session file while the canonical conversation id and agent stay the same.
 * A real session/agent change is what invalidates an owner.
 */
function stableScopeKey(scope: VibeOwnerScope): string {
	return `${scope.ownerId}\0${scope.parentSessionId}`;
}

/** Resolve equivalent scopes across path spelling/segments. */
export function sameOwnerScope(left: VibeOwnerScope, right: VibeOwnerScope): boolean {
	if (left.ownerId !== right.ownerId || left.parentSessionId !== right.parentSessionId) return false;
	if (left.parentSessionFile === right.parentSessionFile) return true;
	if (left.parentSessionFile === null || right.parentSessionFile === null) return false;
	return path.resolve(left.parentSessionFile) === path.resolve(right.parentSessionFile);
}

/** Resolve a session-like handle through the global registry's attach overrides. */
export function resolveSessionOwnerScope(session: VibeScopedSession): VibeOwnerScope | undefined {
	const parentSessionId = session.sessionManager?.getSessionId?.();
	if (!parentSessionId) return undefined;
	return VibeSessionRegistry.global().ownerScope({
		getAgentId: () => session.getAgentId?.() ?? null,
		getSessionId: () => parentSessionId,
		getSessionFile: () => session.sessionManager?.getSessionFile?.() ?? null,
	});
}

function matchesScope(record: VibeRecord, scope: VibeOwnerScope): boolean {
	return (
		record.ownerId === scope.ownerId &&
		record.parentSessionId === scope.parentSessionId &&
		record.parentSessionFile === scope.parentSessionFile
	);
}

/** Mark the settled turn envelope with the direct verifier delivery outcome. */
function withHandoffResult(text: string, outcome: VibeHandoffOutcome): string {
	const attrs = [
		`to="${escapeXmlAttribute(outcome.to)}"`,
		`mode="${escapeXmlAttribute(outcome.mode)}"`,
		...(outcome.jobId === undefined ? [] : [`job="${escapeXmlAttribute(outcome.jobId)}"`]),
		...(outcome.error === undefined ? [] : [`error="${escapeXmlAttribute(outcome.error)}"`]),
	].join(" ");
	const tag = `<handoff ${attrs} />`;
	const close = text.lastIndexOf("</vibe-turn>");
	return close >= 0 ? `${text.slice(0, close)}${tag}\n${text.slice(close)}` : `${text}\n${tag}`;
}
/** Merge the monitor's rolling `recentTools` window (newest first) into the per-turn trace (oldest first). */
function mergeTrace(turn: VibeTurn, progress: AgentProgress): void {
	turn.toolCount = progress.toolCount;
	for (let i = progress.recentTools.length - 1; i >= 0; i--) {
		const entry = progress.recentTools[i];
		if (turn.trace.some(seen => seen.endMs === entry.endMs && seen.tool === entry.tool && seen.args === entry.args)) {
			continue;
		}
		turn.trace.push({ tool: entry.tool, args: entry.args, endMs: entry.endMs });
		if (turn.trace.length > TURN_TRACE_CAP) turn.trace.shift();
	}
}

/** Thrown from a turn job body so the job manager marks the job failed while carrying the formatted result. */
export class VibeTurnError extends AsyncJobError {}

/**
 * Resolve an optional per-turn structured verdict contract. Absent
 * `outputSchema` leaves the turn on the default prose path; an invalid caller
 * schema is rejected before any worker or job is started, matching task
 * structured-subagent preflight.
 */
function resolveVibeTurnSchema(args: {
	outputSchema?: unknown;
	schemaMode?: StructuredSubagentSchemaMode;
}): VibeTurnSchema | undefined {
	if (!Object.hasOwn(args, "outputSchema") || args.outputSchema === undefined) return undefined;
	const schemaMode = args.schemaMode ?? "permissive";
	if (schemaMode !== "permissive" && schemaMode !== "strict") {
		throw new ToolError(`Invalid schemaMode "${String(schemaMode)}"; expected "permissive" or "strict".`);
	}
	const { error } = buildOutputValidator(args.outputSchema);
	if (error) {
		const scope = schemaMode === "strict" ? "strict caller" : "caller";
		throw new ToolError(`Invalid ${scope} output schema: ${error}`);
	}
	return { outputSchema: args.outputSchema, schemaMode };
}

/**
 * Process-global registry of vibe worker sessions, scoped by both owner agent
 * id and stable parent session id. Persisted lifecycle events rebuild idle
 * records after a process restart; live turn jobs remain process-local.
 */
export class VibeSessionRegistry {
	static #global: VibeSessionRegistry | undefined;

	static global(): VibeSessionRegistry {
		if (!VibeSessionRegistry.#global) {
			VibeSessionRegistry.#global = new VibeSessionRegistry();
		}
		return VibeSessionRegistry.#global;
	}

	/** Reset the global registry. Test-only. */
	static resetGlobalForTests(): void {
		const registry = VibeSessionRegistry.#global;
		if (registry) {
			for (const record of registry.#records.values()) clearTimeout(record.expiryTimer);
			for (const watch of registry.#teamReadyWatches.values()) watch.unsubscribe();
		}
		VibeSessionRegistry.#global = undefined;
	}

	/**
	 * Insert a bare worker record without the spawn machinery. Test-only —
	 * lets focused runtime tests attach an optional synthetic in-flight job.
	 * Keyed like a real spawn in the `test-parent-session` scope (null file), so
	 * id lookups (`vibe_wait` with named sessions, `vibe_kill`) resolve.
	 */
	registerRecordForTests(record: {
		id: string;
		cli?: VibeCli;
		ownerId: string;
		state?: VibeSessionState;
		killed?: boolean;
		jobId?: string;
		parentSessionId?: string;
		parentSessionFile?: string | null;
		queue?: string[];
		childSessionFile?: string;
		role?: string;
		generation?: number;
		lifecycle?: VibeLifecycleClass;
		personaId?: string;
		model?: string;
		thinking?: string;
	}): void {
		const now = Date.now();
		const scope: VibeOwnerScope = {
			ownerId: record.ownerId,
			parentSessionId: record.parentSessionId ?? "test-parent-session",
			parentSessionFile: record.parentSessionFile ?? null,
		};
		this.#records.set(scopeKey(scope, record.id), {
			id: record.id,
			cli: record.cli ?? "fast",
			ownerId: record.ownerId,
			parentSessionId: scope.parentSessionId,
			parentSessionFile: scope.parentSessionFile,
			childSessionFile: record.childSessionFile,
			agent: getBundledAgent(record.cli === "good" ? "task" : "sonic")!,
			identity: {
				role: record.role ?? "test",
				generation: record.generation ?? 1,
				lifecycle: record.lifecycle ?? "resident",
			},
			...(record.personaId ? { personaId: record.personaId } : {}),
			...(record.model ? { modelSelector: record.model } : {}),
			...(record.thinking ? { thinking: restoredThinkingSelector(record.thinking) } : {}),
			state: record.state ?? "running",
			createdAt: now,
			lastActivityAt: now,
			turn: record.jobId
				? { jobId: record.jobId, message: "test turn", startedAt: now, trace: [], toolCount: 0 }
				: undefined,
			queue: [...(record.queue ?? [])],
			turnCount: 0,
			killed: record.killed ?? false,
			suspended: false,
			pendingPersistence: 0,
			terminalPersisted: false,
		});
	}

	readonly #records = new Map<string, VibeRecord>();
	readonly #listeners = new Set<() => void>();
	readonly #terminationTails = new Map<string, Promise<void>>();
	readonly #terminatedScopes = new Set<string>();
	readonly #failedExitScopes = new Set<string>();
	readonly #teamScopes = new Set<string>();
	/** Team scope key → workers whose first live session still owes pending room rounds a drain. */
	readonly #teamReadyWaiters = new Map<string, Set<string>>();
	/** Team scope key → the parent bus subscription watching those workers' `started` frames. */
	readonly #teamReadyWatches = new Map<string, { bus: EventBus; unsubscribe: () => void }>();
	#teardownGraceMs = VIBE_TEARDOWN_GRACE_MS;
	#ephemeralTtlMs = VIBE_EPHEMERAL_TTL_MS;
	readonly #roleGenerations = new Map<string, number>();

	/** Subscribe to worker roster/state changes; returns the unsubscribe function. */
	onChange(listener: () => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	#notifyChanged(): void {
		for (const listener of this.#listeners) {
			try {
				listener();
			} catch {
				// A UI subscriber must never break the runtime transition.
			}
		}
	}

	/** Override the teardown grace period for deterministic lifecycle tests. */
	setTeardownGraceForTesting(timeoutMs: number): void {
		this.#teardownGraceMs = Math.max(1, timeoutMs);
	}

	/** Override the bounded ephemeral lifetime before spawning in deterministic tests. */
	setEphemeralTtlForTesting(timeoutMs: number): void {
		this.#ephemeralTtlMs = Math.max(1, timeoutMs);
	}

	#armEphemeralExpiry(session: VibeParentSession, record: VibeRecord): void {
		clearTimeout(record.expiryTimer);
		if (record.expiresAt === undefined || record.state === "dead") return;
		record.expiryTimer = setTimeout(
			() => {
				record.expiryTimer = undefined;
				const scope: VibeOwnerScope = record;
				void this.#withTerminationLock(scope, async () => {
					if (
						this.#records.get(scopeKey(scope, record.id)) !== record ||
						record.terminating ||
						record.state === "dead"
					)
						return;
					await this.#killRecord(record, session.asyncJobManager, session, "ttl-exceeded");
				}).catch(error => {
					logger.warn("vibe: failed to expire ephemeral worker", { id: record.id, error: String(error) });
				});
			},
			Math.max(1, record.expiresAt - Date.now()),
		);
		record.expiryTimer.unref?.();
	}

	/** Session id → Team owner scope bound by team attach (ADR 0123). */
	readonly #scopeOverrides = new Map<string, VibeOwnerScope>();
	/** Team scope key → the live session id currently holding its admission. */
	readonly #teamScopeHolders = new Map<string, string>();
	/** Displaced session id → Team scope key it may no longer act on. */
	readonly #displacedHolders = new Map<string, string>();
	/** Team scope key → source transcript writer adopted by an attached session. */
	readonly #scopeSources = new Map<string, VibeSourceSession>();

	ownerScope(session: VibeScopeSource): VibeOwnerScope {
		const sessionId = session.getSessionId?.();
		const bound = sessionId ? this.#scopeOverrides.get(sessionId) : undefined;
		const scope =
			bound ??
			(() => {
				if (!sessionId) {
					throw new ToolError("Vibe sessions require a stable parent session id.");
				}
				const parentSessionFile = session.getSessionFile();
				return {
					ownerId: session.getAgentId?.() ?? MAIN_AGENT_ID,
					parentSessionId: sessionId,
					parentSessionFile: parentSessionFile ? path.resolve(parentSessionFile) : null,
				};
			})();
		if (sessionId && this.#displacedHolders.has(sessionId)) {
			throw new ToolError("This Team scope was taken over by another live session.");
		}
		return scope;
	}

	/** Raw attach binding for a session id, without deriving a session scope. */
	boundOwnerScope(sessionId: string): VibeOwnerScope | undefined {
		return this.#scopeOverrides.get(sessionId);
	}

	/** Bind one session to an existing Team scope (ADR 0123 attach). */
	bindOwnerScope(session: VibeScopeSource, scope: VibeOwnerScope): void {
		const id = session.getSessionId?.();
		if (!id) throw new ToolError("Team attach requires a stable parent session id.");
		for (const [otherId, otherScope] of this.#scopeOverrides) {
			if (otherId !== id && sameOwnerScope(otherScope, scope)) this.#scopeOverrides.delete(otherId);
		}
		this.#scopeOverrides.set(id, scope);
		this.#displacedHolders.delete(id);
		this.#notifyChanged();
	}

	unbindOwnerScope(session: VibeScopeSource): void {
		const id = session.getSessionId?.();
		if (!id) return;
		this.#scopeOverrides.delete(id);
		this.#notifyChanged();
	}

	/**
	 * Carry an attach binding and Team holder across whole-session fork/branch
	 * where the same AgentSession mints a new session id. Returns whether a
	 * binding moved.
	 */
	rebindOwnerScopeSession(previousSessionId: string, nextSessionId: string): boolean {
		if (!previousSessionId || !nextSessionId || previousSessionId === nextSessionId) return false;
		const bound = this.#scopeOverrides.get(previousSessionId);
		if (!bound) return false;
		this.#scopeOverrides.delete(previousSessionId);
		this.#scopeOverrides.set(nextSessionId, bound);
		for (const [key, holder] of this.#teamScopeHolders) {
			if (holder === previousSessionId) this.#teamScopeHolders.set(key, nextSessionId);
		}
		const displaced = this.#displacedHolders.get(previousSessionId);
		if (displaced) {
			this.#displacedHolders.delete(previousSessionId);
			this.#displacedHolders.set(nextSessionId, displaced);
		}
		this.#notifyChanged();
		return true;
	}

	/** Whether this process currently admits spawns for a Team scope (any lead). */
	isTeamScopeActive(scope: VibeOwnerScope): boolean {
		return this.#teamScopes.has(scopeKey(scope, ""));
	}

	/** Live holder session id of an admitted Team scope, when one is tracked. */
	activeTeamHolder(scope: VibeOwnerScope): string | undefined {
		const key = scopeKey(scope, "");
		if (!this.#teamScopes.has(key)) return undefined;
		return this.#teamScopeHolders.get(key) ?? scope.parentSessionId;
	}

	/**
	 * Whether `session` is the live owner of `scope`. Attached scopes resolve the
	 * stored scope through the binding; displaced/old holders reject so they can
	 * never kill or leave the new owner's workers/rooms.
	 */
	ownsScope(session: VibeScopeSource, scope: VibeOwnerScope): boolean {
		const sessionId = session.getSessionId?.();
		if (!sessionId) return false;
		const key = scopeKey(scope, "");
		if (this.#displacedHolders.get(sessionId) === key) return false;
		const holder = this.#teamScopeHolders.get(key);
		if (holder !== undefined) return holder === sessionId;
		try {
			const resolved = this.ownerScope(session);
			return resolved.ownerId === scope.ownerId && resolved.parentSessionId === scope.parentSessionId;
		} catch {
			return false;
		}
	}

	/** Register the source transcript writer for an attached Team scope. */
	registerScopeSource(scope: VibeOwnerScope, source: VibeSourceSession): void {
		const key = scopeKey(scope, "");
		if (this.#scopeSources.get(key) === source) return;
		this.#scopeSources.set(key, source);
		this.#notifyChanged();
	}

	unregisterScopeSource(scope: VibeOwnerScope, source: VibeSourceSession): void {
		const key = scopeKey(scope, "");
		if (this.#scopeSources.get(key) !== source) return;
		this.#scopeSources.delete(key);
		this.#notifyChanged();
	}

	/** Snapshot Team ownership for atomic attach rollback. */
	captureScopeOwnership(scope: VibeOwnerScope): TeamScopeOwnershipSnapshot {
		const key = scopeKey(scope, "");
		const bindings: Array<{ sessionId: string; scope: VibeOwnerScope }> = [];
		for (const [sessionId, bound] of this.#scopeOverrides) {
			if (sameOwnerScope(bound, scope)) bindings.push({ sessionId, scope: bound });
		}
		return {
			active: this.#teamScopes.has(key),
			...(this.#teamScopeHolders.has(key) ? { holderSessionId: this.#teamScopeHolders.get(key)! } : {}),
			...(this.#scopeSources.has(key) ? { source: this.#scopeSources.get(key)! } : {}),
			bindings,
			displaced: [...this.#displacedHolders],
		};
	}

	restoreScopeOwnership(scope: VibeOwnerScope, snapshot: TeamScopeOwnershipSnapshot): void {
		const key = scopeKey(scope, "");
		for (const [sessionId, bound] of this.#scopeOverrides) {
			if (sameOwnerScope(bound, scope)) this.#scopeOverrides.delete(sessionId);
		}
		for (const binding of snapshot.bindings) this.#scopeOverrides.set(binding.sessionId, binding.scope);
		this.#displacedHolders.clear();
		for (const [sessionId, displacedKey] of snapshot.displaced) this.#displacedHolders.set(sessionId, displacedKey);
		if (snapshot.active) {
			this.#teamScopes.add(key);
			if (snapshot.holderSessionId) this.#teamScopeHolders.set(key, snapshot.holderSessionId);
			else this.#teamScopeHolders.delete(key);
		} else {
			this.#teamScopes.delete(key);
			this.#teamScopeHolders.delete(key);
		}
		if (snapshot.source) this.#scopeSources.set(key, snapshot.source);
		else this.#scopeSources.delete(key);
		this.#notifyChanged();
	}

	/**
	 * Whether a previous mode exit failed before its workers were persisted and
	 * terminated. Keyed to the canonical owner (agent + conversation id), so a
	 * compaction segment rotation between the failure and the retry does not
	 * strand the pending teardown. Re-entering the mode retries teardown before
	 * admitting new workers so a failed exit cannot duplicate the old roster.
	 */
	hasFailedModeExit(scope: VibeOwnerScope): boolean {
		return this.#failedExitScopes.has(stableScopeKey(scope));
	}

	/** Re-open spawn admission after an explicit Vibe-mode entry. */
	activateScope(scope: VibeOwnerScope, team = false, holderSession?: VibeScopeSource): void {
		const key = scopeKey(scope, "");
		this.#terminatedScopes.delete(key);
		if (team) {
			const holderId = holderSession?.getSessionId?.();
			if (holderId) {
				const previous = this.#teamScopeHolders.get(key);
				if (previous && previous !== holderId) this.#displacedHolders.set(previous, key);
				this.#teamScopeHolders.set(key, holderId);
				this.#displacedHolders.delete(holderId);
			}
			this.#teamScopes.add(key);
			this.#notifyChanged();
		}
	}

	deactivateTeamScope(scope: VibeOwnerScope): void {
		const key = scopeKey(scope, "");
		this.#teamScopes.delete(key);
		this.#teamScopeHolders.delete(key);
		for (const [sessionId, displacedKey] of this.#displacedHolders) {
			if (displacedKey === key) this.#displacedHolders.delete(sessionId);
		}
		this.#teamReadyWaiters.delete(key);
		this.#teamReadyWatches.get(key)?.unsubscribe();
		this.#teamReadyWatches.delete(key);
		this.#notifyChanged();
	}

	/**
	 * A Team worker's session is not attached when its spawn reconciles the
	 * roster, so a room post that lands during startup has no live target to
	 * inject into and stays pending; nothing else drains it when the session
	 * does attach. Watch the parent bus for that worker's `started` lifecycle
	 * frame — emitted after the child session is attached to its registry ref —
	 * and retry the registered rounds then. Scoped to an admitted Team scope, so
	 * plain Vibe never opens the room service.
	 */
	#awaitTeamWorkerReady(scope: VibeOwnerScope, bus: EventBus | undefined, id: string): void {
		if (!bus || !this.#teamScopes.has(scopeKey(scope, ""))) return;
		const key = scopeKey(scope, "");
		let waiters = this.#teamReadyWaiters.get(key);
		if (!waiters) this.#teamReadyWaiters.set(key, (waiters = new Set()));
		waiters.add(id);
		const watch = this.#teamReadyWatches.get(key);
		if (watch?.bus === bus) return;
		watch?.unsubscribe();
		const unsubscribe = bus.on(TASK_SUBAGENT_LIFECYCLE_CHANNEL, data => {
			this.#drainTeamRoomsForStartedWorker(scope, data);
		});
		this.#teamReadyWatches.set(key, { bus, unsubscribe });
	}

	/** Retry pending Team rounds once the awaited worker's session is attached, matching its exact source. */
	#drainTeamRoomsForStartedWorker(scope: VibeOwnerScope, data: unknown): void {
		if (!isRecord(data) || Reflect.get(data, "status") !== "started") return;
		const id = Reflect.get(data, "id");
		const frameSessionFile = Reflect.get(data, "sessionFile");
		if (typeof id !== "string" || typeof frameSessionFile !== "string") return;
		const key = scopeKey(scope, "");
		if (!this.#teamReadyWaiters.get(key)?.has(id)) return;
		const record = this.#records.get(scopeKey(scope, id));
		if (!record || !matchesScope(record, scope)) return;
		// The source match is this record's registered child: its own agent id,
		// owner, and exact transcript. A record without a persisted child file
		// (an in-memory parent) matches through the ref's transcript instead.
		const ref = this.#registeredAgent(record);
		if (!ref?.session) return;
		const sourceSessionFile = record.childSessionFile ?? ref.sessionFile;
		if (sourceSessionFile && path.resolve(frameSessionFile) !== path.resolve(sourceSessionFile)) return;
		this.#forgetTeamWorkerReady(scope, id);
		void this.#drainTeamRooms(scope).catch(error => {
			logger.warn("vibe: pending Team room delivery retry failed", {
				id,
				error: error instanceof Error ? error.message : String(error),
			});
		});
	}

	/** Drop a worker's ready waiter; the scope's bus subscription goes with its last waiter. */
	#forgetTeamWorkerReady(scope: VibeOwnerScope, id: string): void {
		const key = scopeKey(scope, "");
		const waiters = this.#teamReadyWaiters.get(key);
		if (!waiters?.delete(id)) return;
		if (waiters.size > 0) return;
		this.#teamReadyWaiters.delete(key);
		this.#teamReadyWatches.get(key)?.unsubscribe();
		this.#teamReadyWatches.delete(key);
	}

	/** Retry the durable rounds a just-ready worker could not receive while its session was starting. */
	async #drainTeamRooms(scope: VibeOwnerScope): Promise<void> {
		if (!this.#teamScopes.has(scopeKey(scope, "")) || !isActiveTeamScope(scope)) return;
		await deliverPendingTeamRoomEvents(scope);
		await deliverPendingTeamRoomEvents(scope, "mains");
	}

	/** Reconcile only the Team owner whose exact source owns these direct workers. */
	async syncTeamMembers(scope: VibeOwnerScope): Promise<void> {
		if (!this.#teamScopes.has(scopeKey(scope, "")) || !isActiveTeamScope(scope)) return;
		const workers = [...this.#records.values()]
			.filter(record => matchesScope(record, scope) && record.state !== "dead")
			.sort((a, b) => a.createdAt - b.createdAt)
			.map(record => ({
				id: record.id,
				parentId: scope.ownerId,
				role: record.identity.role,
				generation: record.identity.generation,
				lifecycle: record.identity.lifecycle,
				label: record.id,
				// Keep the worker membership's live home session populated:
				// updateMember writes home_session_id NULL when this is omitted.
				sessionId: scope.parentSessionId,
				...(record.childSessionFile ? { sessionFile: record.childSessionFile } : {}),
			}));
		syncMembers(scope, workers);
		await deliverPendingTeamRoomEvents(scope);
		await deliverPendingTeamRoomEvents(scope, "mains");
	}

	/**
	 * Pin every live record of this scope to the transcript it belongs to when
	 * the parent session navigates away. Workers keep running: their turns are
	 * not cancelled, queued directives stay queued for the next turn, and
	 * lifecycle entries are appended to the pinned manager rather than to the
	 * newly active session. Returns the number of records pinned.
	 */
	pinScopeToSource(scope: VibeOwnerScope, source: VibeSourceSession): number {
		let pinned = 0;
		for (const record of this.#records.values()) {
			if (!matchesScope(record, scope)) continue;
			record.source = source;
			pinned++;
		}
		return pinned;
	}

	/**
	 * Clear the source pins whose transcript is active again. Records keep their
	 * queues and in-flight turns; only the write destination changes, back to
	 * the live parent session.
	 */
	reattachScopeToLive(parentSessionId: string, parentSessionFile: string | null): number {
		const targetFile = parentSessionFile ? path.resolve(parentSessionFile) : null;
		let reattached = 0;
		for (const record of this.#records.values()) {
			const source = record.source;
			if (!source) continue;
			if (source.parentSessionId !== parentSessionId) continue;
			const sourceFile = source.parentSessionFile ? path.resolve(source.parentSessionFile) : null;
			if (sourceFile !== targetFile) continue;
			record.source = undefined;
			reattached++;
		}
		return reattached;
	}

	/** Whether the scope owns a turn in flight or a queued follow-up that can still write. */
	hasPendingWork(scope: VibeOwnerScope): boolean {
		for (const record of this.#records.values()) {
			if (!matchesScope(record, scope)) continue;
			if (
				record.turn ||
				record.queue.length > 0 ||
				record.pendingPersistence > 0 ||
				(record.expiresAt !== undefined && !record.terminalCleanupComplete) ||
				(record.terminating === true && !record.terminalCleanupComplete) ||
				record.state === "running" ||
				record.state === "starting"
			) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Whether this parent transcript still owns a turn or queue that can write
	 * lifecycle entries, regardless of whether the record currently carries a
	 * source pin. Lets a source writer be released only after its workers are
	 * quiescent.
	 */
	hasPendingWorkForTranscript(parentSessionId: string, parentSessionFile: string | null): boolean {
		const targetFile = parentSessionFile ? path.resolve(parentSessionFile) : null;
		for (const record of this.#records.values()) {
			if (record.parentSessionId !== parentSessionId) continue;
			const recordFile = record.parentSessionFile ? path.resolve(record.parentSessionFile) : null;
			if (recordFile !== targetFile) continue;
			if (
				record.turn ||
				record.queue.length > 0 ||
				record.pendingPersistence > 0 ||
				(record.expiresAt !== undefined && !record.terminalCleanupComplete) ||
				(record.terminating === true && !record.terminalCleanupComplete) ||
				record.state === "running" ||
				record.state === "starting"
			) {
				return true;
			}
		}
		return false;
	}

	async #withTerminationLock<T>(scope: VibeOwnerScope, operation: () => Promise<T>): Promise<T> {
		const key = scopeKey(scope, "");
		const predecessor = this.#terminationTails.get(key) ?? Promise.resolve();
		const released = Promise.withResolvers<void>();
		const tail = predecessor.then(() => released.promise);
		this.#terminationTails.set(key, tail);
		await predecessor;
		try {
			return await operation();
		} finally {
			released.resolve();
			if (this.#terminationTails.get(key) === tail) this.#terminationTails.delete(key);
		}
	}

	/** Release a record's Team module leases; keep the view honest until they are gone. */
	async #releaseRecordLeases(record: VibeRecord): Promise<void> {
		const leases = record.teamLeases;
		if (!leases?.length) return;
		try {
			await releaseTeamModuleLeases(leases);
		} catch (error) {
			logger.warn("vibe: failed to release Team module leases on terminal cleanup", {
				id: record.id,
				error: error instanceof Error ? error.message : String(error),
			});
		} finally {
			if (record.teamLeases === leases) record.teamLeases = undefined;
		}
	}

	/** Reconcile room membership after a terminal record change without masking the caller's error. */
	async #syncTeamMembersForRecord(record: VibeRecord): Promise<void> {
		try {
			await this.syncTeamMembers(record);
		} catch (error) {
			logger.warn("vibe: failed to sync Team room membership after terminal transition", {
				id: record.id,
				error: error instanceof Error ? error.message : String(error),
			});
		}
	}

	/**
	 * Central terminal transition: mark dead, release leases, optionally drop
	 * the record, and reconcile Team room membership exactly once.
	 */
	async #markRecordDead(record: VibeRecord, options: { remove?: boolean; sync?: boolean } = {}): Promise<void> {
		clearTimeout(record.expiryTimer);
		record.expiryTimer = undefined;
		record.queue.length = 0;
		record.state = "dead";
		this.#forgetTeamWorkerReady(record, record.id);
		await this.#releaseRecordLeases(record);
		if (options.remove) this.#records.delete(scopeKey(record, record.id));
		this.#notifyChanged();
		if (options.sync !== false) await this.#syncTeamMembersForRecord(record);
	}

	#resolveWorker(
		session: VibeParentSession,
		cli: VibeCli,
		model?: string,
		options: {
			role?: string;
			/** Catalog role id when this spawn came from a Team catalog (ADR-0128/0147). */
			catalogRole?: string;
			identity?: TaskAgentIdentity;
			identityThinkingLevel?: ConfiguredThinkingLevel;
		} = {},
	): ResolvedVibeWorker {
		const cliAgentName = VIBE_CLI_AGENT[cli];
		const cliAgent = getBundledAgent(cliAgentName);
		if (!cliAgent) {
			throw new ToolError(`Bundled agent "${cliAgentName}" for vibe cli "${cli}" is unavailable.`);
		}
		// ADR-0147: a Team catalog role that names a bundled capability preset
		// runs that preset's task contract, tools, spawn policy, and host-grant
		// declarations instead of the generic CLI tier. Plain-Vibe roles keep the
		// CLI tier behavior. Catalog scope/write authority is unaffected; the
		// lease guard still enforces the role.
		const presetAgent = options.catalogRole ? presetForTeamRole(options.catalogRole) : undefined;
		const agent = presetAgent ?? cliAgent;
		const agentName = agent.name;
		// Model/effort still inherits from the CLI tier unless the preset
		// deliberately pins a model, so an opt-in role does not silently move a
		// worker onto the session's strongest model.
		const modelSourceAgent = presetAgent?.model === undefined ? cliAgent : presetAgent;
		if (model?.trim()) {
			if (options.identity === undefined) return { agent, modelOverride: model.trim(), modelRole: "persona" };
			const identity = options.identity;
			const identityThinkingLevel = options.identityThinkingLevel ?? identity.thinkingLevel;
			return {
				agent,
				modelOverride: model.trim(),
				modelRole: resolveExplicitModelRole(model, session.settings),
				...(identity.fallback === undefined ? {} : { modelFallbackChain: identity.fallback }),
				...(identityThinkingLevel === undefined ? {} : { identityThinkingLevel }),
			};
		}
		const identity =
			options.identity ??
			configuredWorkerModelDefaults(session.settings, [options.role ?? "", "worker", agentName]).identity;
		// Same contract as the task spawn path: the expansion discards the role
		// alias (`@task`, `@smol`), so patterns and role identity come from one
		// call — the child's inherited retry-fallback chain is keyed off the role.
		const settingsOverride = identity?.model ?? identity?.legacyModel ?? model?.trim();
		const { patterns, role } = resolveAgentModelSelection({
			settingsOverride,
			agentModel: modelSourceAgent.model,
			settings: session.settings,
			activeModelPattern: session.getActiveModelString?.(),
			fallbackModelPattern: session.getModelString?.(),
		});
		const identityThinkingLevel =
			identity === undefined ? undefined : (options.identityThinkingLevel ?? identity.thinkingLevel);
		return {
			agent,
			modelOverride: patterns,
			modelRole: role,
			...(identity?.fallback === undefined ? {} : { modelFallbackChain: identity.fallback }),
			...(identityThinkingLevel === undefined ? {} : { identityThinkingLevel }),
		};
	}

	/**
	 * Write destination for a record: the live parent while it is the record's
	 * own transcript, otherwise the source session pinned at the switch. Without
	 * this, a turn that settles after the director resumed another session would
	 * journal its turn-settled event into the wrong transcript, and a queued
	 * follow-up would inherit the new session's artifact directory.
	 */
	#parentForRecord(record: VibeRecord, session: VibeParentSession): VibeParentSession {
		const currentSessionId = session.getSessionId?.();
		const currentSessionFile = session.getSessionFile();
		const currentFile = currentSessionFile ? path.resolve(currentSessionFile) : null;
		const recordFile = record.parentSessionFile ? path.resolve(record.parentSessionFile) : null;
		if (currentSessionId === record.parentSessionId && currentFile === recordFile) return session;
		const source = this.#scopeSources.get(scopeKey(record, "")) ?? record.source;
		if (source) {
			const sourceFile = source.parentSessionFile ? path.resolve(source.parentSessionFile) : null;
			if (currentSessionId === source.parentSessionId && currentFile === sourceFile) return session;
			return {
				getAgentId: () => record.ownerId,
				getSessionId: () => source.parentSessionId,
				getSessionFile: () => source.parentSessionFile,
				sessionManager: source.sessionManager,
				asyncJobManager: session.asyncJobManager,
				settings: session.settings,
				getActiveModelString: () => source.activeModelString,
				getModelString: () => source.activeModelString,
				serializePersistence: source.serializePersistence,
			};
		}
		if (record.parentSessionFile === null) {
			// A fileless Team scope has no durable transcript writer: keep the
			// record's own name/file identity so an attached session's unrelated
			// transcript is never used as the worker parent.
			return {
				getAgentId: () => record.ownerId,
				getSessionId: () => record.parentSessionId,
				getSessionFile: () => null,
				asyncJobManager: session.asyncJobManager,
				settings: session.settings,
				getActiveModelString: () => session.getActiveModelString?.(),
				getModelString: () => session.getModelString?.(),
			};
		}
		return session;
	}

	#originForRecord(record: VibeRecord, session: VibeParentSession): AsyncJobOrigin | undefined {
		const parent = this.#parentForRecord(record, session);
		if (parent === session) return undefined;
		return { sessionId: record.parentSessionId, sessionFile: record.parentSessionFile };
	}

	async #appendLifecycleEvent(
		session: VibeParentSession,
		event: VibeLifecycleEvent,
		expectedParentSessionFile: string | null,
		record: VibeRecord,
	): Promise<boolean> {
		const parent = this.#parentForRecord(record, session);
		record.pendingPersistence += 1;
		try {
			return await this.#appendLifecycleEventLocked(parent, event, expectedParentSessionFile);
		} finally {
			record.pendingPersistence -= 1;
		}
	}

	async #appendLifecycleEventLocked(
		session: VibeParentSession,
		event: VibeLifecycleEvent,
		expectedParentSessionFile: string | null,
	): Promise<boolean> {
		const manager = session.sessionManager;
		if (!expectedParentSessionFile || !manager) return false;
		const matchesCurrentScope = (): boolean => {
			const currentSessionFile = session.getSessionFile();
			return (
				session.getSessionId?.() === event.parentSessionId &&
				(session.getAgentId?.() ?? MAIN_AGENT_ID) === event.ownerId &&
				currentSessionFile !== null &&
				path.resolve(currentSessionFile) === expectedParentSessionFile
			);
		};
		const write = async (writeManager: NonNullable<VibeParentSession["sessionManager"]>): Promise<boolean> => {
			if (!matchesCurrentScope()) return false;
			await writeManager.ensureOnDisk();
			if (!matchesCurrentScope()) return false;
			writeManager.appendCustomEntry(VIBE_LIFECYCLE_CUSTOM_TYPE, event);
			await writeManager.flush();
			return true;
		};
		return session.serializePersistence ? session.serializePersistence(write) : write(manager);
	}

	#eventBase(record: VibeRecord): VibeLifecycleBase {
		return {
			version: VIBE_LIFECYCLE_VERSION,
			id: record.id,
			ownerId: record.ownerId,
			parentSessionId: record.parentSessionId,
		};
	}

	async #appendTombstone(
		session: VibeParentSession,
		record: VibeRecord,
		reason: VibeTombstoneReason,
	): Promise<boolean> {
		return this.#appendLifecycleEvent(
			session,
			{
				...this.#eventBase(record),
				action: "tombstone",
				reason,
			},
			record.parentSessionFile,
			record,
		);
	}

	#hasInMemoryTombstone(session: VibeParentSession, record: VibeRecord): boolean {
		let terminalReason: VibeTombstoneReason | undefined;
		for (const entry of session.sessionManager?.getEntries() ?? []) {
			if (entry.type !== "custom" || entry.customType !== VIBE_LIFECYCLE_CUSTOM_TYPE) continue;
			const event = parseLifecycleEvent(entry.data);
			if (
				!event ||
				event.id !== record.id ||
				event.ownerId !== record.ownerId ||
				event.parentSessionId !== record.parentSessionId
			) {
				continue;
			}
			if (event.action === "tombstone") terminalReason = event.reason;
			else if (event.action === "tombstone-revoked" && terminalReason === "mode-exit") terminalReason = undefined;
		}
		return terminalReason !== undefined;
	}

	async #persistModeExit(
		session: VibeParentSession,
		scope: VibeOwnerScope,
		records: readonly VibeRecord[],
	): Promise<void> {
		const pending = records.filter(record => !record.terminalPersisted);
		let targetManager = session.sessionManager;
		let serializePersistence: VibeParentSession["serializePersistence"];
		// Attached sessions write lifecycle records into the source transcript
		// that owns the workers, never into the transcript that happened to
		// attach to the Team.
		if (session.getSessionId?.() !== scope.parentSessionId) {
			const source = this.#scopeSources.get(scopeKey(scope, ""));
			if (source) {
				targetManager = source.sessionManager;
				serializePersistence = source.serializePersistence;
			} else if (scope.parentSessionFile !== null) {
				if (pending.some(record => record.childSessionFile !== undefined)) {
					throw new ToolError(`Team source transcript "${scope.parentSessionId}" is not attached.`);
				}
				for (const record of pending) record.terminalPersisted = true;
				return;
			}
		}
		const sessionManager = targetManager;
		if (!sessionManager) {
			if (pending.some(record => record.childSessionFile)) {
				throw new ToolError("Vibe mode exit cannot persist worker tombstones without the parent session manager.");
			}
			for (const record of pending) record.terminalPersisted = true;
			return;
		}
		const currentScope = this.ownerScope(session);
		// Segment rotation and /move keep the canonical conversation id and owner;
		// only a real session/agent change invalidates the exit target. The
		// parentSessionFile guard used to reject a same-conversation segment
		// change (e.g. compaction while a mode was active), leaving the mode
		// permanently unexitable after the first tombstone write failed.
		if (currentScope.ownerId !== scope.ownerId || currentScope.parentSessionId !== scope.parentSessionId) {
			throw new ToolError("Vibe parent session changed before mode exit could be persisted.");
		}
		const persistedPending = pending.filter(record => record.childSessionFile !== undefined);
		for (const record of persistedPending) {
			const recordParentFile = record.parentSessionFile;
			if (
				!recordParentFile ||
				path.resolve(recordParentFile.slice(0, -6), `${record.id}.jsonl`) !== record.childSessionFile
			) {
				throw new ToolError(`Vibe session "${record.id}" changed parent scope before termination.`);
			}
		}
		// A retry after a failed exit re-runs this path while the journal already
		// records the mode exit; writing another `none` would only duplicate it.
		const branch = sessionManager.getBranch?.() ?? [];
		let modeExitNeeded = true;
		for (let index = branch.length - 1; index >= 0; index--) {
			const entry = branch[index];
			if (entry.type !== "mode_change") continue;
			modeExitNeeded = entry.mode !== "none";
			break;
		}
		if (pending.length === 0 && !modeExitNeeded) return;
		const writeAtomic = async (manager: NonNullable<VibeParentSession["sessionManager"]>): Promise<boolean> => {
			const appendEntriesAtomically = manager.appendEntriesAtomically;
			if (!appendEntriesAtomically) {
				throw new ToolError("Vibe mode exit requires atomic parent-session persistence.");
			}
			await appendEntriesAtomically.call(manager, () => {
				for (const record of persistedPending) {
					manager.appendCustomEntry(VIBE_LIFECYCLE_CUSTOM_TYPE, {
						...this.#eventBase(record),
						action: "tombstone",
						reason: "mode-exit",
					});
				}
				if (modeExitNeeded) manager.appendModeChange?.("none");
			});
			return true;
		};
		if (serializePersistence) {
			const written = await serializePersistence(writeAtomic);
			if (!written) throw new ToolError(`Team source transcript "${scope.parentSessionId}" is unavailable.`);
		} else {
			await writeAtomic(sessionManager);
		}
		for (const record of pending) record.terminalPersisted = true;
	}

	#manager(session: ToolSession): AsyncJobManagerApi {
		const manager = session.asyncJobManager;
		if (!manager) {
			throw new ToolError("Vibe sessions require async execution (no background job manager is available).");
		}
		return manager;
	}

	#record(scope: VibeOwnerScope, id: string): VibeRecord {
		const record = this.#records.get(scopeKey(scope, id.trim()));
		if (!record || !matchesScope(record, scope)) {
			const roster = this.#listIds(scope);
			throw new ToolError(
				`Unknown vibe session "${id}".${roster.length > 0 ? ` Active sessions: ${roster.join(", ")}` : " No sessions — spawn one with vibe_spawn."}`,
			);
		}
		return record;
	}

	/**
	 * Resolve an explicit direct-worker handoff target in the same owner scope.
	 * Unknown, self, dead, killed, suspended, or terminating targets reject before
	 * the source turn starts; the target's later availability is rechecked when
	 * the result is delivered.
	 */
	#resolveHandoffTarget(
		scope: VibeOwnerScope,
		sourceId: string | undefined,
		input: string | undefined,
	): string | undefined {
		if (input === undefined) return undefined;
		const targetId = input.trim();
		if (!targetId) throw new ToolError("handoffTo must name a direct worker session id.");
		const target = this.#record(scope, targetId);
		if (sourceId !== undefined && target.id === sourceId) {
			throw new ToolError(`Vibe session "${sourceId}" cannot hand off a turn to itself.`);
		}
		if (target.state === "dead" || target.killed || target.suspended || target.terminating) {
			throw new ToolError(`Handoff target vibe session "${target.id}" is not available.`);
		}
		return target.id;
	}

	#registeredAgent(record: VibeRecord): AgentRef | undefined {
		const ref = AgentRegistry.global().get(record.id);
		if (ref?.kind !== "sub" || ref.parentId !== record.ownerId) return undefined;
		if (record.childSessionFile && ref.sessionFile !== record.childSessionFile) return undefined;
		return ref;
	}

	#listIds(scope: VibeOwnerScope): string[] {
		const ids: string[] = [];
		for (const record of this.#records.values()) {
			if (matchesScope(record, scope) && record.state !== "dead") ids.push(record.id);
		}
		return ids;
	}

	listIds(session: ToolSession): string[] {
		return this.#listIds(this.ownerScope(session));
	}

	/** Ids of every live worker owned by `ownerId`, across all parent scopes (status-line tok/s aggregation). */
	listIdsByOwner(ownerId: string): string[] {
		const ids: string[] = [];
		for (const record of this.#records.values()) {
			if (record.ownerId === ownerId && record.state !== "dead") ids.push(record.id);
		}
		return ids;
	}

	/** Scopes include inactive source transcripts retained across /resume. */
	ownerScopes(): VibeOwnerScope[] {
		const scopes = new Map<string, VibeOwnerScope>();
		for (const record of this.#records.values()) {
			const scope = {
				ownerId: record.ownerId,
				parentSessionId: record.parentSessionId,
				parentSessionFile: record.parentSessionFile,
			};
			scopes.set(scopeKey(scope, ""), scope);
		}
		return [...scopes.values()];
	}

	/** Copies metadata only; consumers cannot mutate identity or hold live sessions. */
	view(scope: VibeOwnerScope): VibeWorkerView[] {
		return [...this.#records.values()]
			.filter(record => matchesScope(record, scope))
			.sort((a, b) => a.createdAt - b.createdAt)
			.map(record => ({
				id: record.id,
				sessionFile: record.childSessionFile,
				identity: { ...record.identity },
				cli: record.cli,
				state: record.state,
				createdAt: record.createdAt,
				lastActivityAt: record.lastActivityAt,
				lastActivity: record.lastActivity,
				turnMessage: record.turn ? firstLine(record.turn.message, 80) : undefined,
				currentTool: record.live?.currentTool,
				model: record.resolvedModel ?? record.modelSelector ?? modelSelectorFromOverride(record.modelOverride),
				thinking:
					record.thinking ?? record.resolvedThinking ?? workerDefaultThinkingLevel(record.agent, record.cli),
				turns: record.turnCount,
				queued: record.queue.length,
				...(record.teamScope
					? {
							projectId: record.teamScope.projectId,
							modules: record.teamScope.modules,
							lease: {
								projectId: record.teamScope.projectId,
								modules: record.teamScope.modules,
								status: (record.violations?.length
									? "violation"
									: record.teamLeases?.length
										? "held"
										: "released") as "held" | "released" | "violation",
							},
						}
					: {}),
				...(record.lastSummary ? { lastSummary: record.lastSummary } : {}),
				...(record.violations?.length ? { violations: record.violations } : {}),
				...(record.personaId ? { personaId: record.personaId } : {}),
			}));
	}

	/**
	 * Live screen snapshots for rich rendering (the "TV wall"): one entry per
	 * session in creation order, carrying the in-flight turn's trace, current
	 * tool, and streamed text tail. All strings are one-line sanitized here so
	 * renderers can print them verbatim.
	 */
	screens(session: ToolSession, ids?: string[]): VibeScreenSnapshot[] {
		const scope = this.ownerScope(session);
		const wanted = ids?.length ? new Set(ids.map(id => id.trim())) : undefined;
		const records: VibeRecord[] = [];
		for (const record of this.#records.values()) {
			if (!matchesScope(record, scope)) continue;
			if (wanted && !wanted.has(record.id)) continue;
			records.push(record);
		}
		// Stable TV-wall ordering: spawn order, not activity order.
		records.sort((a, b) => a.createdAt - b.createdAt);
		return records.map(record => {
			// Read-only goal projection: the roster shows whether an assigned goal
			// is active or complete without another control call. Parked workers
			// have no live session here; `vibe_goal get` revives and reports them.
			const liveSession = AgentRegistry.global().get(record.id)?.session;
			const goalState = liveSession && isLocalAgentSession(liveSession) ? liveSession.getGoalModeState() : undefined;
			return {
				id: record.id,
				identity: record.identity,
				cli: record.cli,
				state: record.state,
				killed: record.killed,
				model: record.resolvedModel,
				turns: record.turnCount,
				queued: record.queue.length,
				turnStartedAt: record.turn?.startedAt,
				turnMessage: record.turn ? firstLine(record.turn.message, 80) : undefined,
				currentTool: record.live?.currentTool,
				currentToolArgs: record.live?.currentToolArgs ? firstLine(record.live.currentToolArgs, 60) : undefined,
				lastIntent: record.live?.lastIntent ? firstLine(record.live.lastIntent, 80) : undefined,
				trace: record.turn
					? record.turn.trace
							.slice(-6)
							.map(entry => firstLine(`${entry.tool}${entry.args ? `(${entry.args})` : ""}`, TRACE_LINE_MAX))
					: [],
				outputTail: (record.live?.outputTail ?? []).map(line => firstLine(line, 100)),
				role: record.identity.role,
				generation: record.identity.generation,
				lifecycle: record.identity.lifecycle,
				...(record.teamScope
					? {
							projectId: record.teamScope.projectId,
							modules: record.teamScope.modules,
							lease: `${record.teamScope.projectId}/${record.teamScope.modules.join("+") || "(none)"}:${
								record.violations?.length ? "violation" : record.teamLeases?.length ? "held" : "released"
							}`,
						}
					: {}),
				...(record.lastSummary ? { lastSummary: record.lastSummary } : {}),
				...(record.violations?.length ? { violations: record.violations } : {}),
				lastActivity: record.lastActivity,
				lastActivityAt: record.lastActivityAt,
				...(goalState?.goal ? { goal: { status: goalState.goal.status, enabled: goalState.enabled } } : {}),
			};
		});
	}

	#persistedIds(session: VibeParentSession, scope: VibeOwnerScope): Set<string> {
		const ids = new Set<string>();
		for (const entry of session.sessionManager?.getEntries() ?? []) {
			if (entry.type !== "custom" || entry.customType !== VIBE_LIFECYCLE_CUSTOM_TYPE) continue;
			const event = parseLifecycleEvent(entry.data);
			if (event?.ownerId === scope.ownerId && event.parentSessionId === scope.parentSessionId) ids.add(event.id);
		}
		for (const record of this.#records.values()) {
			if (matchesScope(record, scope)) ids.add(record.id);
		}
		return ids;
	}

	async #resolvePersistedChild(
		parentSessionFile: string,
		spawn: VibeSpawnLifecycleEvent,
		options?: { requireAgentMatch?: boolean },
	): Promise<string | undefined> {
		if (options?.requireAgentMatch !== false && spawn.agent !== VIBE_CLI_AGENT[spawn.cli]) {
			// ADR-0147: a Team catalog role served by a bundled preset journals that
			// preset as the spawn agent; accept it alongside the CLI tier agent.
			if (presetForTeamRole(spawn.team?.roleId)?.name !== spawn.agent) return undefined;
		}
		if (!/^[A-Za-z0-9_-]+$/.test(spawn.id) || spawn.childSessionFile !== `${spawn.id}.jsonl`) return undefined;
		const artifactsDir = path.resolve(parentSessionFile.slice(0, -6));
		const childSessionFile = path.resolve(artifactsDir, spawn.childSessionFile);
		const relative = path.relative(artifactsDir, childSessionFile);
		if (!relative || path.isAbsolute(relative) || relative.startsWith(`..${path.sep}`) || relative === "..") {
			return undefined;
		}
		try {
			const persisted = await SessionManager.peekSessionInit(childSessionFile);
			return persisted?.init ? childSessionFile : undefined;
		} catch {
			return undefined;
		}
	}

	#trackAgentRelease(id: string, ref: AgentRef, action: "detach" | "release"): TrackedVibeTeardown {
		return trackVibeTeardown(AgentLifecycleManager.global().release(id, ref), error => {
			logger.warn(`vibe: failed to ${action} worker session`, {
				id,
				error: error instanceof Error ? error.message : String(error),
			});
		});
	}

	#finishAgentRelease(id: string, ref: AgentRef, task: TrackedVibeTeardown, action: "detach" | "release"): void {
		if (task.status() === "settled") return;
		if (task.status() === "pending") {
			logger.warn(`vibe: timed out waiting to ${action} worker session; detaching registry ref`, { id });
		}
		AgentRegistry.global().unregister(id, ref);
	}

	async #releaseRefWithinDeadline(
		id: string,
		ref: AgentRef,
		deadline: number,
		action: "detach" | "release",
	): Promise<void> {
		const task = this.#trackAgentRelease(id, ref, action);
		await waitForVibeTeardown([task], deadline);
		this.#finishAgentRelease(id, ref, task, action);
	}

	#trackJobSettlement(record: VibeRecord, job: AsyncJob): TrackedVibeTeardown {
		return trackVibeTeardown(job.promise, error => {
			logger.warn("vibe: cancelled worker turn cleanup failed", {
				id: record.id,
				jobId: job.id,
				error: error instanceof Error ? error.message : String(error),
			});
		});
	}

	async #markTerminalRef(
		id: string,
		ownerId: string,
		childSessionFile: string,
		expected?: AgentRef | null,
		teardownDeadline?: number,
	): Promise<void> {
		const registry = AgentRegistry.global();
		const existing = registry.get(id);
		if (expected !== undefined && existing !== undefined && existing !== expected) return;
		if (
			existing &&
			(existing.kind !== "sub" || existing.parentId !== ownerId || existing.sessionFile !== childSessionFile)
		) {
			return;
		}
		if (existing?.status === "aborted" && !existing.session) return;
		if (existing && !registry.setStatus(id, "aborted", existing)) return;
		if (existing && teardownDeadline !== undefined) {
			await this.#releaseRefWithinDeadline(id, existing, teardownDeadline, "release");
		} else if (existing && AgentLifecycleManager.global().has(id, existing)) {
			await AgentLifecycleManager.global().release(id, existing);
		} else if (existing?.session) {
			await existing.session.dispose();
		}
		const current = registry.get(id);
		if (current && current !== existing) return;
		if (current) registry.unregister(id, current);
		registry.register({
			id,
			displayName: id,
			kind: "sub",
			parentId: ownerId,
			session: null,
			sessionFile: childSessionFile,
			status: "aborted",
		});
	}

	#restoredRecord(
		session: VibeParentSession,
		scope: VibeOwnerScope,
		spawn: VibeSpawnLifecycleEvent,
		childSessionFile: string,
	): VibeRecord {
		const teamScope = restoreTeamScopeFromSpawn(spawn);
		let personaPack: TeamPersonaPack | undefined;
		if (spawn.team?.personaId && spawn.team.teamRoot) {
			try {
				personaPack = loadTeamPersona(spawn.team.teamRoot, spawn.team.personaId, "worker").pack;
			} catch {
				personaPack = undefined;
			}
		}
		const restoredModel = spawn.model ?? spawn.team?.model ?? personaPack?.model;
		const restoredThinking = restoredThinkingSelector(
			spawn.thinking ?? spawn.team?.thinking ?? personaPack?.thinking,
		);
		const role = spawn.identity?.role;
		const workerDefaults = configuredWorkerModelDefaults(session.settings, [
			role ?? "",
			"worker",
			VIBE_CLI_AGENT[spawn.cli],
		]);
		const restoredIdentity =
			workerDefaults.identity !== undefined &&
			(restoredModel === undefined || restoredModel === workerDefaults.model)
				? workerDefaults.identity
				: undefined;
		const resolvedWorker = this.#resolveWorker(session, spawn.cli, restoredModel, {
			...(role === undefined ? {} : { role }),
			...(spawn.team ? { catalogRole: spawn.team.roleId } : {}),
			...(restoredIdentity === undefined
				? {}
				: {
						identity: restoredIdentity,
						...((restoredThinking ?? workerDefaults.thinkingLevel)
							? { identityThinkingLevel: restoredThinking ?? workerDefaults.thinkingLevel }
							: {}),
					}),
		});
		return {
			id: spawn.id,
			cli: spawn.cli,
			...scope,
			childSessionFile,
			cwd: spawn.cwd,
			...(teamScope ? { teamScope } : {}),
			...(spawn.team?.personaId ? { personaId: spawn.team.personaId } : {}),
			...(spawn.team?.identityPrompt ? { identityPrompt: spawn.team.identityPrompt } : {}),
			...(spawn.team?.identityApplied ? { identityApplied: spawn.team.identityApplied } : {}),
			identity: spawn.identity ?? { role: "worker", generation: 1, lifecycle: "resident" },
			...(restoredModel ? { modelSelector: restoredModel } : {}),
			...(restoredThinking ? { thinking: restoredThinking } : {}),
			...resolvedWorker,
			state: "idle",
			createdAt: spawn.createdAt,
			expiresAt:
				spawn.identity?.lifecycle === "ephemeral"
					? (spawn.expiresAt ?? spawn.createdAt + VIBE_EPHEMERAL_TTL_MS)
					: undefined,
			lastActivityAt: spawn.createdAt,
			queue: [],
			turnCount: 0,
			killed: false,
			suspended: false,
			pendingPersistence: 0,
			terminalPersisted: false,
		};
	}

	/** Release any durable Team module leases a rehydrated spawn may have left behind. */
	async #releaseLeasesForSpawn(session: VibeParentSession, spawn: VibeSpawnLifecycleEvent): Promise<void> {
		const managerWithCwd = session.sessionManager as { getCwd?: () => string } | undefined;
		const sessionWithCwd = session as VibeParentSession & { cwd?: string };
		const cwd = spawn.cwd ?? sessionWithCwd.cwd ?? managerWithCwd?.getCwd?.();
		let teamRoot = spawn.team?.teamRoot;
		if (!teamRoot) {
			if (!cwd) return;
			const resolution = resolveTeamSpawnCatalog(cwd);
			if (resolution.kind === "none") return;
			teamRoot = resolution.teamRoot;
		}
		try {
			const manager = new TeamLeaseManager(teamRoot);
			await manager.releaseAgentLeases(spawn.id, { sessionId: spawn.parentSessionId });
			const remaining = (await manager.list()).filter(entry => entry.agentId === spawn.id);
			if (remaining.length > 0) {
				logger.warn("vibe: rehydrated worker still holds Team module leases after reconcile", {
					id: spawn.id,
					remaining: remaining.length,
				});
			}
		} catch (error) {
			logger.warn("vibe: failed to release leases for rehydrated worker", {
				id: spawn.id,
				error: error instanceof Error ? error.message : String(error),
			});
		}
	}

	/**
	 * Close a spawn record that never began a turn (crash between the durable
	 * spawn entry and the first turn started): tombstone it and release the
	 * module leases/registry state it may have reserved.
	 */
	async #retireNeverStartedSpawn(
		session: VibeParentSession,
		scope: VibeOwnerScope,
		spawn: VibeSpawnLifecycleEvent,
		childSessionFile: string | undefined,
	): Promise<void> {
		await this.#releaseLeasesForSpawn(session, spawn);
		const syntheticChildFile =
			childSessionFile ?? path.resolve(session.getSessionFile()!.slice(0, -6), `${spawn.id}.jsonl`);
		const record = this.#restoredRecord(session, scope, spawn, syntheticChildFile);
		record.state = "dead";
		record.killed = true;
		record.turnCount = 0;
		try {
			record.terminalPersisted = await this.#appendTombstone(session, record, "spawn-failed");
		} catch (error) {
			logger.warn("vibe: failed to persist tombstone for never-started worker", {
				id: spawn.id,
				error: error instanceof Error ? error.message : String(error),
			});
		}
		const ref = this.#registeredAgent(record);
		if (ref) {
			try {
				await AgentLifecycleManager.global().release(record.id, ref);
			} catch (error) {
				logger.warn("vibe: failed to release never-started worker ref", {
					id: spawn.id,
					error: error instanceof Error ? error.message : String(error),
				});
			}
		}
	}

	/** Reconcile resumable and terminal workers from the persisted parent journal. */
	async rehydrate(session: VibeParentSession): Promise<number> {
		const sessionFile = session.getSessionFile();
		const sessionManager = session.sessionManager;
		if (!sessionFile || !sessionManager) return 0;
		const scope = this.ownerScope(session);
		const allSpawns = new Map<string, VibeSpawnLifecycleEvent>();
		const terminalIntents = new Map<string, VibeTombstoneReason>();
		for (const entry of sessionManager.getEntries()) {
			if (entry.type !== "custom" || entry.customType !== VIBE_LIFECYCLE_CUSTOM_TYPE) continue;
			const event = parseLifecycleEvent(entry.data);
			if (!event || event.ownerId !== scope.ownerId || event.parentSessionId !== scope.parentSessionId) continue;
			if (event.action === "spawn") allSpawns.set(event.id, event);
			else if (event.action === "tombstone") terminalIntents.set(event.id, event.reason);
			else if (event.action === "tombstone-revoked" && terminalIntents.get(event.id) === "mode-exit") {
				terminalIntents.delete(event.id);
			}
		}

		const candidates = new Map<string, VibeRestoreCandidate>();
		for (const entry of sessionManager.getBranch()) {
			if (entry.type !== "custom" || entry.customType !== VIBE_LIFECYCLE_CUSTOM_TYPE) continue;
			const event = parseLifecycleEvent(entry.data);
			if (!event || event.ownerId !== scope.ownerId || event.parentSessionId !== scope.parentSessionId) continue;
			const eventTime = Date.parse(entry.timestamp);
			if (event.action === "spawn") {
				candidates.set(event.id, {
					spawn: event,
					turnCount: 0,
					lastActivityAt: Number.isFinite(eventTime) ? eventTime : event.createdAt,
					inFlight: false,
				});
				continue;
			}
			const candidate = candidates.get(event.id);
			if (!candidate) continue;
			candidate.lastActivityAt = Number.isFinite(eventTime) ? eventTime : candidate.lastActivityAt;
			if (event.action === "configure") {
				candidate.spawn = {
					...candidate.spawn,
					...(event.model === undefined ? {} : { model: event.model }),
					...(event.thinking === undefined ? {} : { thinking: event.thinking }),
				};
			} else if (event.action === "turn-started" && event.turn >= candidate.turnCount) {
				candidate.turnCount = event.turn;
				candidate.inFlight = true;
				candidate.accepted = false;
			} else if (event.action === "turn-settled" && event.turn >= candidate.turnCount) {
				candidate.turnCount = event.turn;
				candidate.inFlight = false;
				candidate.accepted = event.accepted;
			} else if (event.action === "tombstone") {
				candidate.tombstoneReason = event.reason;
			} else if (event.action === "tombstone-revoked" && candidate.tombstoneReason === "mode-exit") {
				candidate.tombstoneReason = undefined;
			}
		}

		for (const id of terminalIntents.keys()) {
			const spawn = allSpawns.get(id);
			if (!spawn) continue;
			const childSessionFile = await this.#resolvePersistedChild(sessionFile, spawn, { requireAgentMatch: false });
			if (!childSessionFile) {
				// A terminal intent whose child transcript never materialized still
				// owns any module lease acquired before the spawn journal entry.
				await this.#releaseLeasesForSpawn(session, spawn);
				const retained = this.#records.get(scopeKey(scope, id));
				if (retained) {
					await this.#markRecordDead(retained, { remove: true, sync: true });
				}
				continue;
			}
			const retained = this.#records.get(scopeKey(scope, id));
			if (retained?.terminalCleanupComplete) {
				clearTimeout(retained.expiryTimer);
				this.#records.delete(scopeKey(scope, id));
				continue;
			}
			const record = retained ?? this.#restoredRecord(session, scope, spawn, childSessionFile);
			if (!retained) await this.#releaseLeasesForSpawn(session, spawn);
			record.terminalPersisted = true;
			await this.#killRecord(record, session.asyncJobManager, session, terminalIntents.get(id)!);
			clearTimeout(record.expiryTimer);
			this.#records.delete(scopeKey(scope, id));
		}

		let restored = 0;
		for (const candidate of candidates.values()) {
			const { spawn } = candidate;
			if (candidate.tombstoneReason || terminalIntents.has(spawn.id)) continue;
			const key = scopeKey(scope, spawn.id);
			if (this.#records.has(key)) continue;
			const childSessionFile = await this.#resolvePersistedChild(sessionFile, spawn);
			if (candidate.turnCount < 1) {
				// A spawn entry with no turn-started is a crash before the worker
				// ever ran; close it with a synthetic tombstone instead of leaving
				// its role/leases reserved forever.
				await this.#retireNeverStartedSpawn(session, scope, spawn, childSessionFile);
				continue;
			}
			if (!childSessionFile) continue;
			const record = this.#restoredRecord(session, scope, spawn, childSessionFile);
			await this.#releaseLeasesForSpawn(session, spawn);
			if (record.identity.lifecycle === "ephemeral" && (candidate.accepted || record.expiresAt! <= Date.now())) {
				await this.#killRecord(
					record,
					session.asyncJobManager,
					session,
					candidate.accepted ? "completed" : "ttl-exceeded",
				);
				continue;
			}
			const existing = AgentRegistry.global().get(spawn.id);
			const existingIsResumable =
				existing?.kind === "sub" &&
				existing.parentId === scope.ownerId &&
				existing.sessionFile === childSessionFile &&
				(existing.status === "idle" || existing.status === "parked");
			const blockedByCollision = Boolean(existing && !existingIsResumable);
			Object.assign(record, {
				lastActivityAt: candidate.lastActivityAt,
				lastActivity: blockedByCollision
					? "blocked by an agent id collision"
					: candidate.inFlight
						? `turn ${candidate.turnCount} interrupted by process restart`
						: undefined,
				turnCount: candidate.turnCount,
			});
			if (!existing) {
				AgentRegistry.global().register({
					id: spawn.id,
					displayName: spawn.id,
					kind: "sub",
					parentId: scope.ownerId,
					session: null,
					sessionFile: childSessionFile,
					status: "parked",
				});
			}
			this.#records.set(key, record);
			this.#armEphemeralExpiry(session, record);
			restored++;
		}

		await this.syncTeamMembers(scope);
		return restored;
	}

	#nextRoleGeneration(session: VibeParentSession, scope: VibeOwnerScope, role: string): number {
		const key = `${scopeKey(scope, "")}${role}`;
		let generation = this.#roleGenerations.get(key) ?? 0;
		for (const entry of this.#records.values()) {
			if (matchesScope(entry, scope) && entry.identity.role === role)
				generation = Math.max(generation, entry.identity.generation);
		}
		for (const entry of session.sessionManager?.getEntries() ?? []) {
			if (entry.type !== "custom" || entry.customType !== VIBE_LIFECYCLE_CUSTOM_TYPE) continue;
			const event = parseLifecycleEvent(entry.data);
			if (
				event?.action === "spawn" &&
				event.ownerId === scope.ownerId &&
				event.parentSessionId === scope.parentSessionId &&
				event.identity?.role === role
			) {
				generation = Math.max(generation, event.identity.generation);
			}
		}
		generation += 1;
		this.#roleGenerations.set(key, generation);
		return generation;
	}

	/** Live/parked worker identities for `team.upgrade` role seeding. */
	upgradeWorkerInputs(session?: VibeParentSession): TeamUpgradeWorker[] {
		let scope: VibeOwnerScope | undefined;
		if (session) {
			try {
				scope = this.ownerScope(session);
			} catch {
				scope = undefined;
			}
		}
		const workers: TeamUpgradeWorker[] = [];
		for (const record of this.#records.values()) {
			if (scope && !matchesScope(record, scope)) continue;
			if (record.killed || record.state === "dead") continue;
			workers.push({
				role: record.identity.role ?? "worker",
				lifecycle: record.identity.lifecycle,
				...(record.cwd ? { cwd: record.cwd } : {}),
			});
		}
		return workers;
	}

	/** Newest worker record for a durable role in this owner scope (including a retired generation). */
	#latestRoleRecord(scope: VibeOwnerScope, role: string): VibeRecord | undefined {
		const normalized = role.trim().toLowerCase();
		let latest: VibeRecord | undefined;
		for (const record of this.#records.values()) {
			if (record.identity.role !== normalized) continue;
			if (!matchesScope(record, scope)) continue;
			if (!latest || record.identity.generation > latest.identity.generation) latest = record;
		}
		return latest;
	}

	/** Existing non-terminal worker for a durable role in this owner scope. */
	findRole(session: ToolSession, role: string): { id: string; state: VibeSessionState } | undefined {
		const scope = this.ownerScope(session);
		const normalized = role.trim().toLowerCase();
		let latest: VibeRecord | undefined;
		for (const record of this.#records.values()) {
			if (record.killed || record.identity.role !== normalized) continue;
			if (!matchesScope(record, scope)) continue;
			// A role may have several generations after a replace; the newest one owns it.
			if (!latest || record.identity.generation > latest.identity.generation) latest = record;
		}
		return latest ? { id: latest.id, state: latest.state } : undefined;
	}

	/** Spawn a persistent worker session and start its first turn in the background. */
	async spawn(
		session: ToolSession,
		args: {
			cli: VibeCli;
			role?: string;
			lifecycle?: VibeLifecycleClass;
			name?: string;
			prompt: string;
			/** Explicit lead-only model selector; overrides persona/role/bundled default. */
			model?: string;
			/** Explicit lead-only thinking selector; overrides persona/role/bundled default. */
			thinking?: string;
			/** Optional worker checkout; defaults to the director's cwd. */
			cwd?: string;
			/** Optional Team persona role-pack id (ADR-0092). */
			persona?: string;
			/** Explicit replacement generation after the role's worker is idle/dead. */
			newGeneration?: boolean;
			/** Optional structured verdict schema for the first turn. */
			outputSchema?: unknown;
			schemaMode?: StructuredSubagentSchemaMode;
			/** Optional direct verifier worker that receives this first turn's compact result. */
			handoffTo?: string;
		},
	): Promise<VibeSpawnOutcome> {
		const scope = this.ownerScope(session);
		return this.#withTerminationLock(scope, () => this.#spawnLocked(session, scope, args));
	}

	/**
	 * Change model/thinking on an existing first-level worker. Updates the live
	 * child session when possible and persists a configure lifecycle record for
	 * rehydrate/next generation; other owners, nested agents and dead workers
	 * are refused.
	 */
	async configure(
		session: ToolSession,
		args: { session: string; model?: string; thinking?: string },
	): Promise<VibeConfigureOutcome> {
		const scope = this.ownerScope(session);
		const record = this.#record(scope, args.session);
		if (record.killed || record.terminating || record.state === "dead") {
			throw new ToolError(`Vibe session "${record.id}" is dead. Spawn a new one with vibe_spawn.`);
		}
		const ref = AgentRegistry.global().get(record.id);
		if (ref && (ref.kind !== "sub" || ref.parentId !== record.ownerId)) {
			throw new ToolError(`Vibe session "${record.id}" is not a direct first-level worker of this session.`);
		}
		if (args.model === undefined && args.thinking === undefined) {
			throw new ToolError("vibe_configure requires model and/or thinking.");
		}
		const requestedModel = workerModelSelector(args.model);
		const requestedThinking = workerThinkingSelector(args.thinking);
		const nextModel = args.model === undefined ? record.modelSelector : requestedModel;
		const nextThinking = args.thinking === undefined ? record.thinking : requestedThinking;
		const registered = this.#registeredAgent(record);
		const liveHandle = registered?.session;
		const localLive = liveHandle && isLocalAgentSession(liveHandle) ? liveHandle : undefined;
		const resolved = requestedModel
			? this.#resolveWorkerModelSelection(requestedModel, session, localLive)
			: undefined;
		if (resolved?.problem) throw new ToolError(resolved.problem);
		let liveUpdated = false;
		if (localLive && this.#supportsModelControls(localLive)) {
			await this.#applyConfigToLocalSession(localLive, {
				modelSelector: args.model === undefined ? undefined : nextModel,
				thinking: args.thinking === undefined ? undefined : nextThinking,
				applyModel: args.model !== undefined,
				applyThinking: args.thinking !== undefined,
				resolved,
			});
			liveUpdated = true;
		}
		if (record.childSessionFile) {
			const persisted = await this.#appendLifecycleEvent(
				session,
				{
					...this.#eventBase(record),
					action: "configure",
					...(args.model === undefined || nextModel === undefined ? {} : { model: nextModel }),
					...(args.thinking === undefined || nextThinking === undefined ? {} : { thinking: nextThinking }),
				},
				record.parentSessionFile,
				record,
			);
			if (!persisted) {
				throw new ToolError(`Vibe session "${record.id}" changed parent scope before it could be configured.`);
			}
		}
		if (args.model !== undefined) {
			record.modelSelector = nextModel;
			record.resolvedModel = undefined;
			const resolvedWorker = this.#resolveWorker(session, record.cli, nextModel, {
				role: record.identity.role,
				...(record.teamScope ? { catalogRole: record.teamScope.roleId } : {}),
			});
			record.modelOverride = resolvedWorker.modelOverride;
			record.modelRole = resolvedWorker.modelRole;
			record.modelFallbackChain = undefined;
			record.identityThinkingLevel = undefined;
		}
		if (args.thinking !== undefined) {
			record.thinking = nextThinking;
			if (record.identityThinkingLevel !== undefined) record.identityThinkingLevel = nextThinking;
		}
		this.#notifyChanged();
		return {
			id: record.id,
			...(record.modelSelector ? { model: record.modelSelector } : {}),
			...(record.thinking ? { thinking: record.thinking } : {}),
			liveUpdated,
		};
	}

	#supportsModelControls(session: {
		setModelTemporary?: unknown;
		setThinkingLevel?: unknown;
		configuredThinkingLevel?: unknown;
		settings?: unknown;
		modelRegistry?: unknown;
	}): boolean {
		return (
			typeof session.setModelTemporary === "function" &&
			typeof session.setThinkingLevel === "function" &&
			typeof session.configuredThinkingLevel === "function" &&
			session.settings !== undefined &&
			session.modelRegistry !== undefined
		);
	}

	#resolveWorkerModelSelection(
		selector: string,
		session: ToolSession,
		liveSession?: AgentSession,
	): ResolvedWorkerModelSelection | undefined {
		const host =
			liveSession !== undefined
				? { settings: liveSession.settings, modelRegistry: liveSession.modelRegistry }
				: session.modelRegistry !== undefined
					? { settings: session.settings, modelRegistry: session.modelRegistry }
					: undefined;
		if (!host) return undefined;
		return resolveSubagentModelOverride(selector, host);
	}

	/** Apply configured model/thinking to a live local child session; no-op when already matching. */
	async #applyConfigToLocalSession(
		live: AgentSession,
		config: {
			modelSelector?: string;
			thinking?: ConfiguredThinkingLevel;
			applyModel: boolean;
			applyThinking: boolean;
			resolved?: ResolvedWorkerModelSelection;
		},
	): Promise<void> {
		const resolved =
			config.applyModel && config.modelSelector
				? (config.resolved ?? resolveSubagentModelOverride(config.modelSelector, live))
				: undefined;
		if (resolved?.problem) throw new ToolError(resolved.problem);
		const current = live.model;
		const target = resolved?.model;
		const sameModel =
			!config.applyModel ||
			(current !== undefined &&
				target !== undefined &&
				current.provider === target.provider &&
				current.id === target.id);
		const currentThinking = live.configuredThinkingLevel();
		const desiredThinking = config.thinking;
		const thinkingChanged =
			config.applyThinking && desiredThinking !== undefined && currentThinking !== desiredThinking;
		if (!sameModel && target) {
			try {
				await live.setModelTemporary(target, desiredThinking ?? resolved?.thinkingLevel);
			} catch (error) {
				throw new ToolError(error instanceof Error ? error.message : String(error));
			}
			return;
		}
		if (thinkingChanged && desiredThinking !== undefined) {
			live.setThinkingLevel(desiredThinking);
		}
	}

	/** Reconcile a worker's persisted model/thinking onto its revived session before a follow-up turn. */
	async #applyWorkerConfigBeforeTurn(record: VibeRecord): Promise<void> {
		if (record.modelSelector === undefined && record.thinking === undefined) return;
		const registered = this.#registeredAgent(record);
		if (!registered) return;
		const live = registered.session ?? (await AgentLifecycleManager.global().ensureLive(record.id));
		if (!isLocalAgentSession(live) || !this.#supportsModelControls(live)) return;
		await this.#applyConfigToLocalSession(live, {
			...(record.modelSelector === undefined ? {} : { modelSelector: record.modelSelector }),
			...(record.thinking === undefined ? {} : { thinking: record.thinking }),
			applyModel: record.modelSelector !== undefined,
			applyThinking: record.thinking !== undefined,
		});
	}

	#residentCount(scope: VibeOwnerScope): number {
		let count = 0;
		for (const record of this.#records.values()) {
			if (!matchesScope(record, scope)) continue;
			if (record.killed || record.state === "dead") continue;
			if (record.identity.lifecycle === "resident") count++;
		}
		return count;
	}

	async #spawnLocked(
		session: ToolSession,
		scope: VibeOwnerScope,
		args: {
			cli: VibeCli;
			role?: string;
			lifecycle?: VibeLifecycleClass;
			name?: string;
			prompt: string;
			model?: string;
			thinking?: string;
			cwd?: string;
			persona?: string;
			newGeneration?: boolean;
			outputSchema?: unknown;
			schemaMode?: StructuredSubagentSchemaMode;
			handoffTo?: string;
		},
	): Promise<VibeSpawnOutcome> {
		if (this.#terminatedScopes.has(scopeKey(scope, ""))) {
			throw new ToolError("Vibe mode has exited; enter Vibe mode again before spawning a worker.");
		}
		const schema = resolveVibeTurnSchema(args);
		const handoffTo = this.#resolveHandoffTarget(scope, undefined, args.handoffTo);
		const manager = this.#manager(session);
		const role = (args.role ?? "worker").trim().toLowerCase();
		if (!/^[a-z][a-z0-9-]{0,31}$/.test(role)) {
			throw new ToolError("Worker role must be a stable module slug (1-32 lowercase letters, digits, or hyphens).");
		}
		const teamResolution = resolveTeamSpawnCatalog(session.cwd);
		const catalog = teamResolution.kind === "catalog" ? teamResolution.catalog : undefined;
		let catalogRole: TeamRole | undefined;
		try {
			// Plain Vibe (no Team marker) keeps its programmatic duplicate-role
			// behavior: the director tool boundary enforces one worker per role
			// (ADR-0127), while direct registry spawns in a plain checkout do not.
			const existing = catalog ? this.findRole(session, role) : undefined;
			assertTeamSpawnAdmitted(teamResolution, role, {
				...(args.newGeneration === undefined ? {} : { newGeneration: args.newGeneration }),
				...(existing ? { existing } : {}),
			});
			if (catalog) catalogRole = findCatalogRole(catalog, role);
		} catch (error) {
			if (teamResolution.kind === "catalog") {
				appendTeamAudit(teamResolution.teamRoot, {
					action: "generation.assign",
					outcome: "error",
					role,
					error: error instanceof Error ? error.message : String(error),
				});
			}
			throw error;
		}
		let lifecycle: VibeLifecycleClass = args.lifecycle ?? "resident";
		let workerCwd: string;
		let teamScope: TeamWorkerScope | undefined;
		let personaId: string | undefined;
		let personaPack: TeamPersonaPack | undefined;
		let identityPrompt: string | undefined;
		let identityApplied: string | undefined;
		if (catalog && catalogRole && teamResolution.kind === "catalog") {
			lifecycle = args.lifecycle ?? catalogRole.lifecycle ?? catalog.policy.defaultLifecycle;
			if (lifecycle === "resident") {
				const residents = this.#residentCount(scope);
				if (residents >= catalog.policy.maxResidents) {
					throw new ToolError(
						`Team resident cap reached (${residents}/${catalog.policy.maxResidents}). ` +
							"Retire an idle resident or spawn this role as ephemeral.",
					);
				}
			}
			const project = resolveRoleProject(catalog, catalogRole, {
				...(args.cwd?.trim() ? { cwd: args.cwd.trim(), teamRoot: teamResolution.teamRoot } : {}),
				teamRoot: teamResolution.teamRoot,
			});
			if (!project) {
				throw new ToolError(
					`Role "${catalogRole.id}" has no resolvable project scope. Add one with team_config role.put.`,
				);
			}
			const explicitCwd = args.cwd?.trim();
			if (explicitCwd) {
				workerCwd = path.resolve(session.cwd, explicitCwd);
				const stat = await fs.stat(workerCwd).catch(() => undefined);
				if (!stat?.isDirectory()) {
					throw new ToolError(`Worker cwd does not exist or is not a directory: ${explicitCwd}`);
				}
				const launchGuard = teamWriteLaunchGuard(workerCwd);
				if (!launchGuard.allowed) {
					throw new ToolError(launchGuard.reason ?? "This Team checkout is not an agent workspace.");
				}
				if (
					!isTeamWorkerCwdInRoleProject({
						teamRoot: teamResolution.teamRoot,
						project,
						role: catalogRole,
						cwd: workerCwd,
					})
				) {
					throw new ToolError(
						`Worker cwd "${explicitCwd}" is outside role "${catalogRole.id}" project "${project.id}" binding. ` +
							`Use the project root or a worktree under worktrees/${project.id}/${catalogRole.id}/.`,
					);
				}
			} else {
				const workspace = await prepareTeamWorkerWorkspace({
					teamRoot: teamResolution.teamRoot,
					catalog,
					role: catalogRole,
					projectId: project.id,
				});
				workerCwd = workspace.workspaceRoot;
				const launchGuard = teamWriteLaunchGuard(workerCwd);
				if (!launchGuard.allowed) {
					throw new ToolError(launchGuard.reason ?? "This Team checkout is not an agent workspace.");
				}
			}
			personaId = args.persona?.trim() || catalogRole.id;
			teamScope = buildTeamWorkerScope({
				teamRoot: teamResolution.teamRoot,
				catalog,
				role: catalogRole,
				projectId: project.id,
				workspaceRoot: workerCwd,
				inPlace: project.inPlace === true && !explicitCwd,
				personaId,
			});
			personaPack = loadTeamPersona(teamResolution.teamRoot, personaId, "worker").pack;
			const identity = loadTeamIdentity({
				teamRoot: teamResolution.teamRoot,
				cwd: workerCwd,
				role: "worker",
				roleId: catalogRole.id,
				personaId,
				assignment: args.prompt,
				projectId: project.id,
				modules: teamScope.modules,
				lifecycle,
				workspaceRoot: workerCwd,
				sessionId: scope.parentSessionId,
			});
			identityPrompt = identity.prompt || undefined;
			identityApplied = identity.applied.map(layer => `${layer.id}@${layer.revision}`).join(", ");
			if (identity.warnings.length > 0) {
				logger.warn("vibe: team identity warnings", { role, warnings: identity.warnings });
			}
		} else {
			workerCwd = args.cwd?.trim() ? path.resolve(session.cwd, args.cwd.trim()) : session.cwd;
			const workerCwdStat = await fs.stat(workerCwd).catch(() => undefined);
			if (!workerCwdStat?.isDirectory()) {
				throw new ToolError(`Worker cwd does not exist or is not a directory: ${args.cwd ?? workerCwd}`);
			}
			const launchGuard = teamWriteLaunchGuard(workerCwd);
			if (!launchGuard.allowed) {
				throw new ToolError(launchGuard.reason ?? "This Team checkout is not an agent workspace.");
			}
		}
		const generation = this.#nextRoleGeneration(session, scope, role);
		// Precedence: explicit args > previous-generation config (newGeneration only) > persona > role > CLI default.
		const explicitModel = workerModelSelector(args.model);
		const explicitThinking = workerThinkingSelector(args.thinking);
		const previous = args.newGeneration ? this.#latestRoleRecord(scope, role) : undefined;
		const personaModel = personaPack?.model;
		const personaThinking = personaPack?.thinking;
		const roleModel = catalogRole?.model;
		const roleThinking = catalogRole?.thinking;
		const agentDefaults = configuredWorkerModelDefaults(session.settings, [role, "worker", VIBE_CLI_AGENT[args.cli]]);
		const higherModel =
			explicitModel ??
			previous?.modelSelector ??
			(personaModel === undefined ? undefined : workerModelSelector(personaModel)) ??
			(roleModel === undefined ? undefined : workerModelSelector(roleModel));
		const modelSelector =
			higherModel ?? (agentDefaults.model === undefined ? undefined : workerModelSelector(agentDefaults.model));
		const thinking =
			explicitThinking ??
			previous?.thinking ??
			(personaThinking === undefined ? undefined : workerThinkingSelector(personaThinking)) ??
			(roleThinking === undefined ? undefined : workerThinkingSelector(roleThinking)) ??
			agentDefaults.thinkingLevel;
		const workerIdentity = higherModel === undefined ? agentDefaults.identity : undefined;
		const { agent, modelOverride, modelRole, modelFallbackChain, identityThinkingLevel } = this.#resolveWorker(
			session,
			args.cli,
			modelSelector,
			{
				role,
				...(catalog && catalogRole ? { catalogRole: catalogRole.id } : {}),
				...(workerIdentity === undefined
					? {}
					: {
							identity: workerIdentity,
							...(thinking === undefined ? {} : { identityThinkingLevel: thinking }),
						}),
			},
		);
		const requested = sanitizeAgentId(args.name);
		const baseName = requested ?? (args.name ? generateTaskName() : `${role}-${generation}`);
		if (!session.agentOutputManager) {
			session.agentOutputManager = new AgentOutputManager(session.getArtifactsDir ?? (() => null));
		}
		const reservedIds = this.#persistedIds(session, scope);
		for (const ref of AgentRegistry.global().list()) reservedIds.add(ref.id);
		await session.agentOutputManager.reserve(reservedIds);
		const id = await session.agentOutputManager.allocate(baseName);
		const identity: VibeWorkerIdentity = { role, generation, lifecycle };
		if (catalog && teamResolution.kind === "catalog") {
			appendTeamAudit(teamResolution.teamRoot, {
				action: "generation.assign",
				outcome: "ok",
				role,
				generation,
				agentId: id,
				parentSessionId: scope.parentSessionId,
				lifecycle,
				...(teamScope ? { projectId: teamScope.projectId, modules: teamScope.modules } : {}),
			});
		}

		const parentSessionFile = scope.parentSessionFile;
		const childSessionName = `${id}.jsonl`;
		const childSessionFile = parentSessionFile
			? path.resolve(parentSessionFile.slice(0, -6), childSessionName)
			: undefined;
		const createdAt = Date.now();
		const expiresAt = lifecycle === "ephemeral" ? createdAt + this.#ephemeralTtlMs : undefined;
		const record: VibeRecord = {
			id,
			cli: args.cli,
			ownerId: scope.ownerId,
			parentSessionId: scope.parentSessionId,
			parentSessionFile,
			childSessionFile,
			cwd: workerCwd,
			...(teamScope ? { teamScope } : {}),
			...(personaId ? { personaId } : {}),
			...(identityPrompt ? { identityPrompt } : {}),
			...(identityApplied ? { identityApplied } : {}),
			identity,
			agent,
			...(modelSelector ? { modelSelector } : {}),
			...(thinking ? { thinking } : {}),
			modelOverride,
			modelRole,
			...(modelFallbackChain === undefined ? {} : { modelFallbackChain }),
			...(identityThinkingLevel === undefined ? {} : { identityThinkingLevel }),
			state: "starting",
			createdAt,
			expiresAt,
			lastActivityAt: createdAt,
			queue: [],
			turnCount: 0,
			killed: false,
			suspended: false,
			pendingPersistence: 0,
			terminalPersisted: false,
		};
		const key = scopeKey(scope, id);
		this.#records.set(key, record);
		let spawnPersisted = false;
		let jobId: string | undefined;
		try {
			if (childSessionFile) {
				spawnPersisted = await this.#appendLifecycleEvent(
					session,
					{
						...this.#eventBase(record),
						action: "spawn",
						cli: args.cli,
						agent: agent.name,
						identity,
						childSessionFile: childSessionName,
						...(record.cwd ? { cwd: record.cwd } : {}),
						...(modelSelector ? { model: modelSelector } : {}),
						...(thinking ? { thinking } : {}),
						...(teamScope
							? {
									team: {
										teamRoot: teamScope.teamRoot,
										projectId: teamScope.projectId,
										roleId: teamScope.roleId,
										...(personaId ? { personaId } : {}),
										workspaceRoot: workerCwd,
										...(teamScope.inPlace ? { inPlace: true } : {}),
										...(identityPrompt ? { identityPrompt } : {}),
										...(identityApplied ? { identityApplied } : {}),
										...(modelSelector ? { model: modelSelector } : {}),
										...(thinking ? { thinking } : {}),
									},
								}
							: {}),
						createdAt,
						...(expiresAt === undefined ? {} : { expiresAt }),
					},
					record.parentSessionFile,
					record,
				);
				if (!spawnPersisted) throw new ToolError("Vibe parent session changed before the worker could start.");
			}
			// The roster sync below runs before the executor creates the child
			// session; arm the ready watch first so a room post landing in that
			// window is retried at the `started` frame instead of waiting for the
			// next room event or a navigation to drain it.
			this.#awaitTeamWorkerReady(scope, session.eventBus, id);
			jobId = this.#registerTurnJob(session, manager, record, args.prompt, {
				first: true,
				...(schema === undefined ? {} : { schema }),
				...(handoffTo === undefined ? {} : { handoffTo }),
			});
			this.#armEphemeralExpiry(session, record);
			await this.syncTeamMembers(scope);
			this.#notifyChanged();
			return { id, jobId };
		} catch (error) {
			this.#forgetTeamWorkerReady(scope, id);
			record.killed = true;
			record.lastActivityAt = Date.now();
			record.lastActivity = "spawn failed";
			// A job registered before the failure must not outlive the rejected
			// spawn: cancel it and wait for its settlement before deleting state.
			if (jobId !== undefined) {
				try {
					manager.cancel(jobId, { ownerId: record.ownerId });
				} catch (cleanupError) {
					logger.warn("vibe: failed to cancel spawn job after spawn failure", {
						id,
						jobId,
						error: cleanupError instanceof Error ? cleanupError.message : String(cleanupError),
					});
				}
				try {
					const job = manager.getJob(jobId);
					if (job) {
						const task = this.#trackJobSettlement(record, job);
						const settled = await waitForVibeTeardown([task], Date.now() + this.#teardownGraceMs);
						if (!settled) {
							logger.warn("vibe: timed out waiting for cancelled spawn job to settle", { id, jobId });
						}
					}
				} catch (cleanupError) {
					logger.warn("vibe: failed to await cancelled spawn job settlement", {
						id,
						jobId,
						error: cleanupError instanceof Error ? cleanupError.message : String(cleanupError),
					});
				}
			}
			let persisted = !childSessionFile;
			if (childSessionFile) {
				// A rejected terminal write leaves this dead record in the map so mode exit can retry it.
				try {
					persisted = await this.#appendTombstone(session, record, "spawn-failed");
				} catch (cleanupError) {
					logger.warn("vibe: failed to persist spawn-failure tombstone", {
						id,
						error: cleanupError instanceof Error ? cleanupError.message : String(cleanupError),
					});
					persisted = false;
				}
				if (!persisted) {
					logger.warn("vibe: spawn-failure tombstone was not persisted; mode exit will retry", { id });
				}
			}
			record.terminalPersisted = persisted;
			if (catalog && teamResolution.kind === "catalog") {
				appendTeamAudit(teamResolution.teamRoot, {
					action: "generation.assign",
					outcome: "error",
					phase: "spawn",
					role,
					generation,
					agentId: id,
					error: error instanceof Error ? error.message : String(error),
				});
			}
			// The original error wins even if cleanup (tombstone, sync, leases) fails.
			await this.#markRecordDead(record, { remove: persisted, sync: true });
			throw error;
		}
	}

	/**
	 * Send one message to every live direct worker in scope, or to an explicit
	 * `sessions` subset. In an active Team scope, when no live worker accepts it
	 * directly, record one room-only fallback event so revived workers can read
	 * it from the Team room; an explicit subset never widens to that fallback.
	 */
	async broadcast(session: ToolSession, message: string, sessions?: readonly string[]): Promise<VibeBroadcastOutcome> {
		const scope = this.ownerScope(session);
		const text = message.trim();
		if (!text) throw new ToolError("Message must not be empty.");
		const delivered: Array<VibeBroadcastOutcome["delivered"][number]> = [];
		const failed: Array<{ id: string; error: string }> = [];
		let records: VibeRecord[];
		if (sessions === undefined) {
			records = [...this.#records.values()].filter(
				record => matchesScope(record, scope) && record.state !== "dead" && !record.killed && !record.terminating,
			);
		} else {
			const ids = [...new Set(sessions.map(id => id.trim()).filter(id => id !== ""))];
			if (ids.length === 0) throw new ToolError("Broadcast sessions must name at least one worker.");
			records = [];
			for (const id of ids) {
				try {
					records.push(this.#record(scope, id));
				} catch (error) {
					failed.push({ id, error: error instanceof Error ? error.message : String(error) });
				}
			}
		}
		for (const record of records) {
			try {
				delivered.push(await this.send(session, { session: record.id, message: text }));
			} catch (error) {
				failed.push({ id: record.id, error: error instanceof Error ? error.message : String(error) });
			}
		}
		let roomEventSeq: number | undefined;
		if (
			delivered.length === 0 &&
			sessions === undefined &&
			this.#teamScopes.has(scopeKey(scope, "")) &&
			isActiveTeamScope(scope)
		) {
			const posted = await postTeamRoom(scope, scope.ownerId, text, "team");
			roomEventSeq = posted.event.seq;
		}
		return {
			delivered,
			failed,
			...(roomEventSeq === undefined ? {} : { roomEventSeq }),
		};
	}

	/**
	 * Send a message to a worker. Mid-turn and streaming → steering; mid-turn
	 * otherwise → queued for the next turn; idle/parked → starts a new
	 * background turn immediately.
	 */
	async send(
		session: ToolSession,
		args: {
			session: string;
			message: string;
			outputSchema?: unknown;
			schemaMode?: StructuredSubagentSchemaMode;
			/** Optional direct verifier worker that receives this new turn's compact result. */
			handoffTo?: string;
		},
	): Promise<VibeSendOutcome> {
		const scope = this.ownerScope(session);
		return this.#send(scope, session, args);
	}

	async #send(
		scope: VibeOwnerScope,
		session: ToolSession,
		args: {
			session: string;
			message: string;
			outputSchema?: unknown;
			schemaMode?: StructuredSubagentSchemaMode;
			handoffTo?: string;
		},
	): Promise<VibeSendOutcome> {
		const record = this.#record(scope, args.session);
		if (record.state === "dead" || record.terminating) {
			throw new ToolError(`Vibe session "${record.id}" is dead. Spawn a new one with vibe_spawn.`);
		}
		const message = args.message.trim();
		if (!message) throw new ToolError("Message must not be empty.");
		const schema = resolveVibeTurnSchema(args);
		const handoffTo = this.#resolveHandoffTarget(scope, record.id, args.handoffTo);
		if (schema && record.turn) {
			throw new ToolError(
				`Vibe session "${record.id}" already has a turn in flight. outputSchema/schemaMode only apply when starting a new turn; wait for this turn to finish.`,
			);
		}
		if (handoffTo && record.turn) {
			throw new ToolError(
				`Vibe session "${record.id}" already has a turn in flight. handoffTo only applies when starting a new turn; wait for this turn to finish.`,
			);
		}
		const registered = this.#registeredAgent(record);
		if (AgentRegistry.global().get(record.id) && !registered) {
			throw new ToolError(`Vibe session "${record.id}" no longer resolves to this parent session.`);
		}

		if (record.turn) {
			const live = registered?.session;
			if (live?.isStreaming) {
				await live.steer(message, undefined, { attribution: "agent" });
				record.lastActivityAt = Date.now();
				return { id: record.id, mode: "steered" };
			}
			record.queue.push(message);
			record.lastActivityAt = Date.now();
			return { id: record.id, mode: "queued" };
		}

		if (!registered || (registered.status !== "idle" && registered.status !== "parked")) {
			throw new ToolError(`Vibe session "${record.id}" no longer resolves to this parent session.`);
		}

		const manager = this.#manager(session);
		const jobId = this.#registerTurnJob(session, manager, record, message, {
			first: false,
			...(schema === undefined ? {} : { schema }),
			...(handoffTo === undefined ? {} : { handoffTo }),
		});
		return { id: record.id, mode: "turn", jobId };
	}

	/**
	 * Set, inspect, or clear the goal of a direct first-level worker by stable
	 * worker id. Goal mode is entered on the worker's own session, journaled in
	 * its child transcript, and restored when the worker is revived, so the
	 * goal survives idle turns and park/revive. Only the owning parent session
	 * can address its own direct workers; nested and foreign workers reject.
	 */
	async goal(
		session: ToolSession,
		args: { session: string; op: VibeGoalOp; objective?: string; tokenBudget?: number },
	): Promise<VibeGoalOutcome> {
		const scope = this.ownerScope(session);
		const record = this.#record(scope, args.session);
		if (record.killed || record.terminating || record.state === "dead") {
			throw new ToolError(`Vibe session "${record.id}" is dead. Spawn a new one with vibe_spawn.`);
		}
		const ref = AgentRegistry.global().get(record.id);
		if (ref && (ref.kind !== "sub" || ref.parentId !== record.ownerId)) {
			throw new ToolError(
				`Vibe session "${record.id}" is not a direct first-level worker of this session. A goal can only be assigned to a direct worker.`,
			);
		}
		const registered = this.#registeredAgent(record);
		if (!registered || registered.status === "aborted") {
			throw new ToolError(`Vibe session "${record.id}" no longer resolves to this parent session.`);
		}
		const live = await AgentLifecycleManager.global().ensureLive(record.id);
		if (
			!isLocalAgentSession(live) ||
			typeof live.sessionManager?.buildSessionContext !== "function" ||
			typeof live.getGoalModeState !== "function" ||
			typeof live.enterGoalMode !== "function" ||
			typeof live.exitGoalMode !== "function"
		) {
			throw new ToolError(
				`Vibe session "${record.id}" does not expose goal control on this thread; only locally homed worker sessions can carry a goal.`,
			);
		}
		await restoreWorkerGoalFromJournal(live);
		let goalState = live.getGoalModeState();
		let goal = goalState?.goal ?? null;
		if (args.op === "set") {
			const objective = args.objective?.trim();
			if (!objective) throw new ToolError("objective is required when op=set");
			goalState = await assignWorkerGoal(live, { objective, tokenBudget: args.tokenBudget });
			goal = goalState.goal;
		} else if (args.op === "clear") {
			goal = await clearWorkerGoal(live);
			goalState = live.getGoalModeState();
		}
		const snapshot = workerGoalSnapshot(goalState);
		return {
			id: record.id,
			op: args.op,
			// `clear` reports the dropped record so the director can name what it removed.
			goal: args.op === "clear" ? goal : snapshot.goal,
			enabled: snapshot.enabled,
			active: snapshot.active,
			complete: snapshot.complete,
			...(snapshot.mode ? { mode: snapshot.mode } : {}),
			remainingTokens: snapshot.remainingTokens,
			turnInFlight: record.turn !== undefined,
		};
	}

	/**
	 * Block until one watched session's in-flight turn settles, the timeout
	 * elapses, or `signal` aborts — `hub` wait semantics. Settled turns are
	 * acknowledged against the job manager so their results are not delivered
	 * a second time as async follow-ups.
	 */
	async wait(
		session: ToolSession,
		args: { sessions?: string[]; timeoutMs?: number; signal?: AbortSignal },
	): Promise<VibeWaitOutcome> {
		const scope = this.ownerScope(session);
		const manager = this.#manager(session);
		// Named sessions are watched regardless of state (a just-settled turn is
		// reported from its retained job); the no-args form watches every
		// session with a turn actually in flight.
		const watched = args.sessions?.length
			? args.sessions.map(id => this.#record(scope, id))
			: [...this.#records.values()].filter(record => matchesScope(record, scope) && record.turn !== undefined);

		// Snapshot each watched turn's job at entry: #finishTurn installs a
		// queued follow-up turn inside the settling job's callback (before that
		// job's promise resolves), so re-reading record.turn after the race
		// would inspect the *next* running job and silently drop the settled
		// result — whose async delivery watchJobs is suppressing on our behalf.
		const snapshots: Array<{ record: VibeRecord; jobId: string }> = [];
		for (const record of watched) {
			const jobId = record.turn?.jobId ?? record.lastJobId;
			if (jobId) snapshots.push({ record, jobId });
		}

		const collectSettled = (): VibeWaitOutcome["settled"] => {
			const settled: VibeWaitOutcome["settled"] = [];
			for (const { record, jobId } of snapshots) {
				const job = manager.getJob(jobId);
				if (!job || job.status === "running") continue;
				settled.push({
					id: record.id,
					jobId,
					status: job.status,
					resultText: job.resultText ?? job.errorText ?? "(no output)",
				});
			}
			return settled;
		};

		const runningJobs: AsyncJob[] = [];
		for (const { jobId } of snapshots) {
			const job = manager.getJob(jobId);
			if (job?.status === "running") runningJobs.push(job);
		}

		let waitEndedByTimeout = false;
		if (runningJobs.length > 0 && collectSettled().length === 0) {
			const timeoutMs = Math.max(1, Math.trunc(args.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS));
			const watchedJobIds = runningJobs.map(job => job.id);
			manager.watchJobs(watchedJobIds);
			const { promise: timeoutPromise, resolve: timeoutResolve } = Promise.withResolvers<"timeout">();
			const timeoutHandle = setTimeout(() => timeoutResolve("timeout"), timeoutMs);
			const racePromises: Array<Promise<"settled" | "timeout" | "aborted">> = [
				...runningJobs.map(job => job.promise.then(() => "settled" as const)),
				timeoutPromise,
			];
			let abortCleanup: (() => void) | undefined;
			if (args.signal) {
				const { promise: abortPromise, resolve: abortResolve } = Promise.withResolvers<"aborted">();
				const onAbort = () => abortResolve("aborted");
				if (args.signal.aborted) {
					onAbort();
				} else {
					args.signal.addEventListener("abort", onAbort, { once: true });
					abortCleanup = () => args.signal?.removeEventListener("abort", onAbort);
				}
				racePromises.push(abortPromise);
			}
			try {
				waitEndedByTimeout = (await Promise.race(racePromises)) === "timeout";
			} finally {
				manager.unwatchJobs(watchedJobIds);
				clearTimeout(timeoutHandle);
				abortCleanup?.();
			}
		}

		const settled = collectSettled();
		manager.consumeJobResults(settled.map(entry => entry.jobId));
		// Current in-flight state, independent of the snapshot: a session whose
		// watched turn settled may already be mid queued follow-up.
		const stillRunning = watched.filter(record => record.turn !== undefined).map(record => record.id);
		return { settled, stillRunning, timedOut: waitEndedByTimeout && settled.length === 0 };
	}

	/** Detach one parent's process-local workers without tombstoning their persisted conversations. */
	async suspendScope(scope: VibeOwnerScope, manager?: AsyncJobManagerApi): Promise<number> {
		const records = [...this.#records.values()].filter(record => matchesScope(record, scope));
		const key = scopeKey(scope, "");
		const wasTeamScope =
			this.#teamScopes.has(key) ||
			records.some(record => record.teamScope !== undefined || record.teamLeases !== undefined);
		const teardown = records.map(record => ({
			record,
			ref: this.#registeredAgent(record),
			job: record.turn && manager ? manager.getJob(record.turn.jobId) : undefined,
		}));
		for (const { record } of teardown) {
			clearTimeout(record.expiryTimer);
			record.expiryTimer = undefined;
			record.suspended = true;
			record.queue.length = 0;
			record.state = "dead";
			record.lastActivityAt = Date.now();
			record.lastActivity = "suspended for parent-session switch";
			this.#forgetTeamWorkerReady(scope, record.id);
			this.#records.delete(scopeKey(scope, record.id));
			if (record.turn && manager) manager.cancel(record.turn.jobId, { ownerId: record.ownerId });
		}
		// Team module leases are process-local ownership too: a suspended scope
		// must not leave their files held while its records are gone.
		await Promise.all(records.map(record => this.#releaseRecordLeases(record)));
		if (teardown.length > 0) this.#notifyChanged();
		const deadline = Date.now() + this.#teardownGraceMs;
		const cleanup = teardown.map(entry => ({
			...entry,
			releaseTask: entry.ref ? this.#trackAgentRelease(entry.record.id, entry.ref, "detach") : undefined,
			jobTask: entry.job ? this.#trackJobSettlement(entry.record, entry.job) : undefined,
		}));
		await waitForVibeTeardown(
			cleanup.flatMap(entry => [entry.releaseTask, entry.jobTask].filter(task => task !== undefined)),
			deadline,
		);
		for (const { record, ref, releaseTask, job, jobTask } of cleanup) {
			if (ref && releaseTask) this.#finishAgentRelease(record.id, ref, releaseTask, "detach");
			if (job && jobTask?.status() === "pending") {
				logger.warn("vibe: timed out waiting for cancelled worker turn; cleanup continues in the background", {
					id: record.id,
					jobId: job.id,
				});
				this.#continueSuspendedCleanup(scope, record, jobTask);
			}
			if (this.#records.has(scopeKey(scope, record.id))) continue;
			const lateRef = this.#registeredAgent(record);
			if (lateRef && lateRef !== ref) {
				await this.#releaseRefWithinDeadline(record.id, lateRef, deadline, "detach");
			}
		}
		if (wasTeamScope) {
			// Suspending a Team no longer has process-local workers to observe;
			// retire their room memberships and close the admission so no stale
			// member or lease survives (the durable key remains attachable).
			try {
				await this.syncTeamMembers(scope);
			} catch (error) {
				logger.warn("vibe: failed to sync Team room membership during suspend", {
					error: error instanceof Error ? error.message : String(error),
				});
			}
			try {
				leaveTeam(scope);
			} catch (error) {
				logger.warn("vibe: failed to leave Team rooms during suspend", {
					error: error instanceof Error ? error.message : String(error),
				});
			}
			this.deactivateTeamScope(scope);
		}
		return records.length;
	}

	/**
	 * Terminate every worker owned by a deprecated scope after a reset
	 * transition (fork/branch) re-anchored the session to a new transcript.
	 */
	async retireScope(scope: VibeOwnerScope, manager?: AsyncJobManagerApi): Promise<number> {
		return this.#withTerminationLock(scope, async () => {
			const records = [...this.#records.values()].filter(record => matchesScope(record, scope));
			const teardown = records.map(record => ({
				record,
				ref: this.#registeredAgent(record),
				jobId: record.turn?.jobId,
				job: record.turn && manager ? manager.getJob(record.turn.jobId) : undefined,
			}));
			for (const { record, jobId } of teardown) {
				clearTimeout(record.expiryTimer);
				record.expiryTimer = undefined;
				record.terminating = true;
				record.killed = true;
				record.queue.length = 0;
				record.state = "dead";
				record.turn = undefined;
				record.live = undefined;
				record.lastActivityAt = Date.now();
				record.lastActivity = "abandoned by session reset";
				this.#forgetTeamWorkerReady(scope, record.id);
				if (jobId && manager) manager.cancel(jobId, { ownerId: record.ownerId });
			}
			await Promise.all(records.map(record => this.#releaseRecordLeases(record)));
			if (teardown.length > 0) this.#notifyChanged();
			const deadline = Date.now() + this.#teardownGraceMs;
			const cleanup = teardown.map(entry => ({
				...entry,
				releaseTask: entry.ref ? this.#trackAgentRelease(entry.record.id, entry.ref, "release") : undefined,
				jobTask: entry.job ? this.#trackJobSettlement(entry.record, entry.job) : undefined,
			}));
			await waitForVibeTeardown(
				cleanup.flatMap(entry => [entry.releaseTask, entry.jobTask].filter(task => task !== undefined)),
				deadline,
			);
			for (const { record, ref, releaseTask, job, jobTask } of cleanup) {
				if (ref && releaseTask) this.#finishAgentRelease(record.id, ref, releaseTask, "release");
				if (job && jobTask?.status() === "pending") {
					logger.warn("vibe: timed out waiting for abandoned worker turn; cleanup continues in the background", {
						id: record.id,
						jobId: job.id,
					});
				}
				record.state = "dead";
				record.turn = undefined;
				record.live = undefined;
				record.queue.length = 0;
				record.terminalCleanupComplete = true;
			}
			try {
				await this.syncTeamMembers(scope);
			} catch (error) {
				logger.warn("vibe: failed to sync Team room membership after retiring scope", {
					error: error instanceof Error ? error.message : String(error),
				});
			}
			return records.length;
		});
	}

	#continueSuspendedCleanup(scope: VibeOwnerScope, record: VibeRecord, jobTask: TrackedVibeTeardown): void {
		void jobTask.promise
			.then(async () => {
				if (this.#records.has(scopeKey(scope, record.id))) return;
				const lateRef = this.#registeredAgent(record);
				if (!lateRef) return;
				await this.#releaseRefWithinDeadline(record.id, lateRef, Date.now() + this.#teardownGraceMs, "detach");
			})
			.catch(error => {
				logger.warn("vibe: failed to finish suspended worker cleanup", {
					id: record.id,
					error: error instanceof Error ? error.message : String(error),
				});
			});
	}

	/** Terminate one worker only after durable terminal intent, retaining failed cleanup for retry. */
	async kill(session: ToolSession, id: string): Promise<VibeKillOutcome> {
		const scope = this.ownerScope(session);
		return this.#withTerminationLock(scope, () => {
			const record = this.#record(scope, id);
			return this.#killRecord(record, session.asyncJobManager, session, "explicit-kill");
		});
	}

	/** Kill every live session in one parent scope after durably recording the complete mode-exit intent. */
	async killAll(session: VibeParentSession, ownerScope?: VibeOwnerScope): Promise<number> {
		const scope = ownerScope ?? this.ownerScope(session);
		if (!this.ownsScope(session, scope)) {
			throw new ToolError("Team scope is no longer owned by this session.");
		}
		const key = scopeKey(scope, "");
		const failedKey = stableScopeKey(scope);
		return this.#withTerminationLock(scope, async () => {
			try {
				const killed = await this.#killAllLocked(session, scope);
				this.#failedExitScopes.delete(failedKey);
				this.#terminatedScopes.add(key);
				return killed;
			} catch (error) {
				this.#failedExitScopes.add(failedKey);
				if (error instanceof SessionPersistenceIndeterminateError) {
					this.#terminatedScopes.add(key);
				}
				throw error;
			}
		});
	}

	async #killAllLocked(session: VibeParentSession, scope: VibeOwnerScope): Promise<number> {
		// Worker records keep the file they were spawned from, while a compaction
		// rotates the lead's segment: the mode-exit teardown follows the canonical
		// conversation, so a retry after rotation still finds every record.
		const records = [...this.#records.values()].filter(
			record =>
				record.ownerId === scope.ownerId &&
				record.parentSessionId === scope.parentSessionId &&
				!record.terminalCleanupComplete,
		);
		if (records.length === 0) {
			const entries = session.sessionManager?.getBranch() ?? [];
			for (let index = entries.length - 1; index >= 0; index--) {
				const entry = entries[index];
				if (entry.type !== "mode_change") continue;
				if (entry.mode === "none") return 0;
				break;
			}
		}
		for (const record of records) record.terminating = true;
		let trees: AgentRef[][];
		try {
			await this.#persistModeExit(session, scope, records);
			trees = [];
			for (const record of records) trees.push(await this.#prepareTerminalTree(record));
		} catch (error) {
			for (const record of records) record.terminating = record.terminalPersisted;
			throw error;
		}
		const teardownDeadline = Date.now() + this.#teardownGraceMs;
		await Promise.all(
			records.map((record, index) =>
				this.#killRecord(record, session.asyncJobManager, session, "mode-exit", teardownDeadline, trees[index]),
			),
		);
		return records.length;
	}

	/** Discover offline descendants through the task roster; never follow a same-id ref into another root. */
	async #prepareTerminalTree(record: VibeRecord): Promise<AgentRef[]> {
		const registry = AgentRegistry.global();
		const transcripts = new Map<string, string>();
		if (record.childSessionFile) {
			await registerPersistedSubagents(registry, record.childSessionFile, {
				ownerId: record.id,
				hydrateHistory: false,
				replaceForeignParked: false,
				onSubagentTranscript: (id, file) => {
					transcripts.set(file, id);
				},
			});
		}
		const children = new Map<string, AgentRef[]>();
		for (const ref of registry.list()) {
			if (ref.kind !== "sub" || !ref.parentId) continue;
			if (
				record.childSessionFile &&
				(!ref.sessionFile || !sessionFileBelongsToRoot(ref.sessionFile, record.childSessionFile))
			)
				continue;
			const siblings = children.get(ref.parentId) ?? [];
			siblings.push(ref);
			children.set(ref.parentId, siblings);
		}
		const seen = new Set([record.id]);
		const parents = [record.id, ...transcripts.values()];
		const descendants: AgentRef[] = [];
		for (let index = 0; index < parents.length; index++) {
			for (const ref of children.get(parents[index]) ?? []) {
				if (seen.has(ref.id)) continue;
				seen.add(ref.id);
				parents.push(ref.id);
				descendants.push(ref);
			}
		}
		// All intent writes finish before any release. Deepest first also protects
		// grandchildren from a parent's dispose/unregister hooks.
		descendants
			.reverse()
			.sort((a, b) => (b.sessionFile?.split(path.sep).length ?? 0) - (a.sessionFile?.split(path.sep).length ?? 0));
		for (const ref of descendants) {
			if (ref.sessionFile) transcripts.set(ref.sessionFile, ref.id);
		}
		const files = [...transcripts.keys()].sort((a, b) => b.split(path.sep).length - a.split(path.sep).length);
		for (const file of files) await persistAgentTombstone(file);
		if (record.childSessionFile) {
			let exists = true;
			try {
				await fs.access(record.childSessionFile);
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
				exists = false;
			}
			if (exists) await persistAgentTombstone(record.childSessionFile);
		}
		return descendants;
	}

	async #releaseTerminalTree(
		record: VibeRecord,
		descendants: readonly AgentRef[],
		manager: AsyncJobManagerApi | undefined,
		deadline: number,
	): Promise<void> {
		for (const ref of descendants) {
			manager?.cancelAll({ ownerId: ref.id });
			const task = trackVibeTeardown(
				AgentLifecycleManager.global().release(ref.id, ref, { tombstone: true }),
				error => logger.warn("vibe: descendant release failed", { id: ref.id, error: String(error) }),
			);
			await waitForVibeTeardown([task], deadline);
			if (ref.sessionFile) {
				await removeLocalAgentScratch({
					getArtifactsDir: () => record.parentSessionFile?.slice(0, -6) ?? null,
					getSessionId: () => record.parentSessionId,
					agentId: record.ownerId,
					callerAgentId: ref.id,
				});
			}
		}
	}

	async #killRecord(
		record: VibeRecord,
		manager: AsyncJobManagerApi | undefined,
		session: VibeParentSession,
		reason: VibeTombstoneReason,
		teardownDeadline?: number,
		preparedDescendants?: readonly AgentRef[],
	): Promise<VibeKillOutcome> {
		this.#forgetTeamWorkerReady(record, record.id);
		session = this.#parentForRecord(record, session);
		record.terminating = true;
		clearTimeout(record.expiryTimer);
		const registered = this.#registeredAgent(record);
		const settlingJobs = new Set<AsyncJob>();
		if (record.turn && manager) {
			const job = manager.getJob(record.turn.jobId);
			if (job) settlingJobs.add(job);
		}
		let persistenceError: unknown;
		if (!record.terminalPersisted) {
			try {
				if (record.killed) {
					const recover = session.sessionManager?.recoverPersistenceFromCurrentState;
					if (!recover) throw new ToolError("Vibe tombstone recovery requires parent-session persistence.");
					await recover.call(session.sessionManager);
				}
				if (record.childSessionFile) {
					if (!(await this.#appendTombstone(session, record, reason))) {
						throw new ToolError(`Vibe session "${record.id}" changed parent scope before termination.`);
					}
				}
				record.terminalPersisted = true;
			} catch (error) {
				persistenceError = error;
			}
		}
		if (persistenceError) {
			const recover = session.sessionManager?.recoverPersistenceFromCurrentState;
			try {
				if (!recover) throw persistenceError;
				await recover.call(session.sessionManager);
				if (record.childSessionFile && !this.#hasInMemoryTombstone(session, record)) {
					if (!(await this.#appendTombstone(session, record, reason))) throw persistenceError;
				}
				record.terminalPersisted = true;
			} catch (error) {
				record.terminating = false;
				throw error;
			}
		}
		let descendants: readonly AgentRef[];
		try {
			descendants = preparedDescendants ?? (await this.#prepareTerminalTree(record));
		} catch (error) {
			// Durable intent is a prerequisite: retain refs for a later retry.
			record.terminating = record.terminalPersisted;
			throw error;
		}
		record.killed = reason === "explicit-kill" || reason === "mode-exit";
		record.queue.length = 0;
		let cancelledTurn = false;
		if (record.turn && manager) {
			const job = manager.getJob(record.turn.jobId);
			if (job) settlingJobs.add(job);
			cancelledTurn = manager.cancel(record.turn.jobId, { ownerId: record.ownerId });
		}
		record.state = "dead";
		record.lastActivityAt = Date.now();
		record.lastActivity = reason === "completed" ? "completed" : reason === "ttl-exceeded" ? "TTL expired" : "killed";
		await this.#releaseRecordLeases(record);
		this.#notifyChanged();
		const deadline = teardownDeadline ?? Date.now() + this.#teardownGraceMs;
		await this.#releaseTerminalTree(record, descendants, manager, deadline);
		const releaseTask = registered ? this.#trackAgentRelease(record.id, registered, "release") : undefined;
		const jobCleanup = [...settlingJobs].map(job => ({ job, task: this.#trackJobSettlement(record, job) }));
		await waitForVibeTeardown(
			[releaseTask, ...jobCleanup.map(entry => entry.task)].filter(task => task !== undefined),
			deadline,
		);
		if (registered && releaseTask) this.#finishAgentRelease(record.id, registered, releaseTask, "release");
		const pendingJobs = jobCleanup.filter(entry => entry.task.status() === "pending");
		for (const { job } of pendingJobs) {
			logger.warn("vibe: timed out waiting for cancelled worker turn; cleanup continues in the background", {
				id: record.id,
				jobId: job.id,
			});
		}
		const terminalRef = registered ?? this.#registeredAgent(record) ?? null;
		await this.#markTerminalRecord(record, terminalRef, deadline);
		if (pendingJobs.length > 0) {
			this.#continueKilledCleanup(
				record,
				pendingJobs.map(entry => entry.task),
				registered,
			);
		}
		if (record.terminalPersisted) {
			await removeLocalAgentScratch({
				getArtifactsDir: () => record.parentSessionFile?.slice(0, -6) ?? null,
				getSessionId: () => record.parentSessionId,
				agentId: record.ownerId,
				callerAgentId: record.id,
			});
		}
		record.terminalCleanupComplete = true;
		await this.syncTeamMembers(record);
		return { id: record.id, cancelledTurn };
	}

	async #markTerminalRecord(
		record: VibeRecord,
		expected: AgentRef | null | undefined,
		teardownDeadline: number,
	): Promise<void> {
		if (!record.childSessionFile) return;
		const persisted = await SessionManager.peekSessionInit(record.childSessionFile);
		if (!persisted?.init) return;
		await this.#markTerminalRef(record.id, record.ownerId, record.childSessionFile, expected, teardownDeadline);
		await removeLocalAgentScratch({
			getArtifactsDir: () => record.parentSessionFile?.slice(0, -6) ?? null,
			getSessionId: () => record.parentSessionId,
			agentId: record.ownerId,
			callerAgentId: record.id,
		});
	}

	#continueKilledCleanup(
		record: VibeRecord,
		jobTasks: readonly TrackedVibeTeardown[],
		expected: AgentRef | undefined,
	): void {
		void Promise.allSettled(jobTasks.map(task => task.promise))
			.then(async () => {
				const deadline = Date.now() + this.#teardownGraceMs;
				const descendants = await this.#prepareTerminalTree(record);
				await this.#releaseTerminalTree(record, descendants, undefined, deadline);
				await this.#markTerminalRecord(record, expected, deadline);
			})
			.catch(error => {
				logger.warn("vibe: failed to finish killed worker cleanup", {
					id: record.id,
					error: error instanceof Error ? error.message : String(error),
				});
			});
	}

	/** Build the ExecutorOptions for a first spawn, mirroring the `task`/eval-bridge plumbing. */
	async #buildSpawnOptions(
		session: ToolSession,
		record: VibeRecord,
		message: string,
		signal: AbortSignal,
		onProgress: (progress: AgentProgress) => void,
		schema?: VibeTurnSchema,
	): Promise<ExecutorOptions> {
		// A first turn can start after the director switched away: the spawn was
		// admitted on the source transcript, so its artifacts and local:// root
		// stay there even though the live manager now reads another session.
		const parent = this.#parentForRecord(record, session);
		const sessionFile = parent.getSessionFile();
		const sessionArtifactsDir = sessionFile ? sessionFile.slice(0, -6) : null;
		const artifactsDir = sessionArtifactsDir ?? path.join(os.tmpdir(), `zetacode-vibe-${Snowflake.next()}`);
		await fs.mkdir(artifactsDir, { recursive: true });
		if (!sessionArtifactsDir) registerArtifactsDir(artifactsDir);
		const workerCwd = record.cwd ?? session.cwd;
		const sourceSession: ToolSession = {
			...session,
			cwd: workerCwd,
			getSessionFile: parent.getSessionFile,
			getSessionId: parent.getSessionId,
			getAgentId: parent.getAgentId,
			getArtifactsDir: () => sessionArtifactsDir,
		};
		const localProtocolOptions = {
			...sessionLocalProtocolOptions(sourceSession),
			agentId: parent.getAgentId?.() ?? MAIN_AGENT_ID,
			callerAgentId: record.id,
			canWriteShared: false,
			getArtifactsDir: () => sessionArtifactsDir,
			getSessionId: () => parent.getSessionId?.() ?? null,
		};
		// Same exact-name pool task dispatch and persisted revival apply, so a
		// worker is restricted from its first turn, not only after a revive.
		const agentAccountPools = validateAgentAccountPools(cfgTaskAgentAccountPools.get(session.settings));
		// ADR-0094: a Team main's first-level worker whose role matches an enabled
		// Team persona receives that persona's identity and scoped pack. Nested
		// workers (parent taskDepth > 0) never bind.
		const ownerScope: VibeOwnerScope = {
			ownerId: record.ownerId,
			parentSessionId: record.parentSessionId,
			parentSessionFile: record.parentSessionFile,
		};
		const teamPersona =
			(session.taskDepth ?? 0) === 0 && this.#teamScopes.has(scopeKey(ownerScope, ""))
				? resolveTeamPersonaForRole(workerCwd, record.personaId ?? record.identity.role ?? "worker")
				: undefined;
		return {
			cwd: workerCwd,
			costGate: session.costGate,
			agent: record.agent,
			task: message,
			assignment: message,
			description: `vibe ${record.cli} session`,
			index: 0,
			id: record.id,
			taskDepth: session.taskDepth ?? 0,
			...(teamPersona ? { teamPersona } : {}),
			// ADR-0147: a preset may declare which Host grants it may use, but only
			// the parent session can supply them. Forwarding the parent's explicit
			// grants lets a granted `release.*`/`external.*` capability reach a
			// preset-backed worker; an ungranted parent still forwards nothing.
			...(session.hostGrants === undefined ? {} : { hostGrants: session.hostGrants }),
			detached: true,
			modelOverride: record.modelOverride,
			modelRole: record.modelRole,
			...(record.modelFallbackChain === undefined ? {} : { modelFallbackChain: record.modelFallbackChain }),
			...(record.identityThinkingLevel === undefined ? {} : { identityThinkingLevel: record.identityThinkingLevel }),
			agentMode: "vibe",
			parentActiveModelPattern: parent.getActiveModelString?.(),
			thinkingLevel: record.thinking ?? workerDefaultThinkingLevel(record.agent, record.cli),
			...(schema === undefined
				? {}
				: {
						outputSchema: schema.outputSchema,
						outputSchemaMode: schema.schemaMode,
						outputSchemaSource: "caller" as const,
					}),
			sessionFile,
			persistArtifacts: Boolean(sessionFile),
			artifactsDir,
			enableLsp: (session.enableLsp ?? true) && cfgTaskEnableLsp.get(session.settings),
			signal,
			eventBus: session.eventBus,
			subagentEventBus: session.subagentEventBus,
			onProgress,
			authStorage: session.authStorage,
			modelRegistry: session.modelRegistry,
			settings: session.settings,
			asyncJobManager: session.asyncJobManager,
			inheritedSessionAgents: session.getSessionAgents?.(),
			mcpManager: session.mcpManager ?? MCPManager.instance(),
			mcpToolScope: session.mcpToolScope,
			...(record.identityPrompt ? { context: record.identityPrompt } : {}),
			...(record.teamScope
				? { teamWriteScope: record.teamScope, contextFiles: [], noContextFiles: true }
				: { contextFiles: session.contextFiles, noContextFiles: session.noContextFiles }),
			skills: [...(session.skills ?? [])],
			workspaceTree: session.workspaceTree,
			promptTemplates: session.promptTemplates,
			rules: session.rules,
			preloadedExtensionPaths: session.extensionPaths,
			preloadedPreparedExtensions: session.preparedExtensions,
			preloadedCustomToolPaths: session.customToolPaths,
			localProtocolOptions,
			parentArtifactManager: session.getArtifactManager?.() ?? undefined,
			parentHindsightSessionState: session.getHindsightSessionState?.(),
			parentMnemopiSessionState: session.getMnemopiSessionState?.(),
			parentTelemetry: session.getTelemetry?.(),
			parentAgentId: parent.getAgentId?.() ?? MAIN_AGENT_ID,
			parentPromptCacheKey: session.getPromptCacheKey?.(),
			parentServiceTier: session.getServiceTierByFamily ? (session.getServiceTierByFamily() ?? null) : undefined,
			oauthAccountPools: Object.hasOwn(agentAccountPools, record.agent.name)
				? agentAccountPools[record.agent.name]
				: undefined,
			keepAlive: true,
		};
	}

	/**
	 * Reconcile a revived worker's journaled goal onto its live session. A
	 * local worker session is restored before its next turn so goal context and
	 * continuation state do not silently vanish when an idle worker parks.
	 */
	async #restoreGoalForWorkerTurn(record: VibeRecord): Promise<void> {
		if (record.killed || record.terminating || record.state === "dead") return;
		const ref = this.#registeredAgent(record);
		if (!ref) return;
		const live = ref.session ?? (await AgentLifecycleManager.global().ensureLive(record.id));
		if (!isLocalAgentSession(live) || typeof live.sessionManager?.buildSessionContext !== "function") return;
		await restoreWorkerGoalFromJournal(live);
	}

	/** Register one background job that runs a single worker turn and self-delivers its result. */
	#registerTurnJob(
		session: ToolSession,
		manager: AsyncJobManagerApi,
		record: VibeRecord,
		message: string,
		options: { first: boolean; schema?: VibeTurnSchema; handoffTo?: string },
	): string {
		const turnIndex = record.turnCount + 1;
		const turn: VibeTurn = {
			jobId: "",
			message,
			startedAt: Date.now(),
			...(options.schema === undefined ? {} : { schema: options.schema }),
			...(options.handoffTo === undefined ? {} : { handoffTo: options.handoffTo }),
			trace: [],
			toolCount: 0,
		};
		const onProgress = (progress: AgentProgress): void => {
			mergeTrace(turn, progress);
			record.resolvedModel = progress.resolvedModel ?? record.resolvedModel;
			record.resolvedThinking = progress.resolvedThinkingLevel ?? record.resolvedThinking;
			// recentOutput is newest-first; keep the latest lines oldest-first for display.
			record.live = {
				currentTool: progress.currentTool,
				currentToolArgs: progress.currentToolArgs,
				lastIntent: progress.lastIntent,
				outputTail: progress.recentOutput.slice(0, 3).reverse(),
			};
			const gist =
				progress.lastIntent ??
				(progress.currentTool ? `${progress.currentTool} ${progress.currentToolArgs ?? ""}` : undefined);
			if (gist) record.lastActivity = firstLine(gist);
			record.lastActivityAt = Date.now();
		};

		// A follow-up turn starts while the parent is already pinned to its source
		// transcript (the director resumed another session). State that origin on
		// the job so its completion persists there even when no switch observation
		// has bound this job id yet.
		const origin = this.#originForRecord(record, session);
		const jobId = manager.register(
			"task",
			`vibe ${record.cli} ${record.id}: ${firstLine(message, 60)}`,
			async ({ jobId: ownJobId, signal }) => {
				record.state = "running";
				record.turnCount = turnIndex;
				record.lastActivityAt = Date.now();
				this.#notifyChanged();
				try {
					record.lastAudit = undefined;
					record.violations = undefined;
					record.violationsReverted = undefined;
					const parent = this.#parentForRecord(record, session);
					const turnStartedPersisted = await this.#appendLifecycleEvent(
						parent,
						{
							...this.#eventBase(record),
							action: "turn-started",
							turn: turnIndex,
						},
						record.parentSessionFile,
						record,
					);
					if (record.childSessionFile && !turnStartedPersisted) {
						throw new ToolError(`Vibe session "${record.id}" changed parent scope before its turn started.`);
					}
					const followUpParent = this.#parentForRecord(record, session);
					const turnAbort = new AbortController();
					const onParentAbort = () => turnAbort.abort(signal.reason);
					if (signal?.aborted) onParentAbort();
					else signal?.addEventListener("abort", onParentAbort, { once: true });
					const turnSignal = turnAbort.signal;
					let teamLeases: TeamModuleLease[] | undefined;
					let teamSnapshot: TeamWorkspaceSnapshot | undefined;
					let result: SingleResult | undefined;
					let runError: unknown;
					let leaseFailure: unknown;
					let heartbeatTimer: NodeJS.Timeout | undefined;
					let heartbeatRunning = false;
					let heartbeatStopped = false;
					const heartbeatLeases = async (): Promise<void> => {
						if (!teamLeases?.length) return;
						await Promise.all(teamLeases.map(lease => lease.heartbeat()));
					};
					try {
						// Re-resolve a live Team worker's scope against the current
						// catalog before every turn: role.put narrowing/retirement takes
						// effect without waiting for a new spawn.
						if (record.teamScope) {
							const previous = record.teamScope;
							try {
								const next = revalidateTeamWorkerScope(previous);
								record.teamScope = next;
								appendTeamAudit(next.teamRoot, {
									action: "worker.revalidate",
									outcome: "ok",
									roleId: next.roleId,
									agentId: record.id,
									projectId: next.projectId,
									modules: next.modules,
								});
							} catch (error) {
								appendTeamAudit(previous.teamRoot, {
									action: "worker.revalidate",
									outcome: "error",
									roleId: previous.roleId,
									agentId: record.id,
									error: error instanceof Error ? error.message : String(error),
								});
								throw error;
							}
						}
						if (record.teamScope) {
							const scope = record.teamScope;
							const catalog = readTeamCatalogSync(scope.teamRoot)?.catalog;
							if (catalog) {
								teamLeases = await acquireRoleModuleLeases(
									new TeamLeaseManager(scope.teamRoot),
									catalog,
									scope.roleId,
									{ agentId: record.id, sessionId: record.parentSessionId },
								);
							} else if (scope.write) {
								throw new ToolError(
									`Team catalog is unavailable at ${scope.teamRoot}; cannot verify the write lease for role "${scope.roleId}".`,
								);
							}
							if (teamLeases?.length) {
								record.teamLeases = teamLeases;
								await heartbeatLeases();
								heartbeatTimer = setInterval(() => {
									if (heartbeatRunning || leaseFailure !== undefined) return;
									heartbeatRunning = true;
									void (async () => {
										try {
											await heartbeatLeases();
										} catch (error) {
											if (heartbeatStopped) return;
											leaseFailure ??= error;
											turnAbort.abort(error);
										} finally {
											heartbeatRunning = false;
										}
									})();
								}, teamLeaseHeartbeatIntervalMs());
								heartbeatTimer.unref?.();
							}
						}
						// Workers share a checkout optimistically (no whole-run writer
						// lease, ADR-0171). The Team base-repo guard still applies to the
						// resolved turn cwd before any worker writes.
						const turnCwd = resolveVibeWorkerTurnCwd(session.cwd, record.id, record.cwd);
						const turnGuard = teamWriteLaunchGuard(turnCwd);
						if (!turnGuard.allowed) {
							throw new ToolError(turnGuard.reason ?? "This Team checkout is not an agent workspace.");
						}
						if (record.teamScope) teamSnapshot = await captureTeamWorkspaceSnapshot(record.teamScope);
						// A revived worker starts a fresh AgentSession; reconcile its
						// journaled goal and configured model/thinking before the executor
						// builds the turn request so both apply to this turn.
						if (!options.first) {
							await this.#applyWorkerConfigBeforeTurn(record);
							await this.#restoreGoalForWorkerTurn(record);
						}
						result = options.first
							? await runSubprocess(
									await this.#buildSpawnOptions(session, record, message, turnSignal, onProgress, turn.schema),
								)
							: await runSubagentFollowUpTurn({
									id: record.id,
									agent: record.agent,
									message,
									description: `vibe ${record.cli} session`,
									signal: turnSignal,
									onProgress,
									eventBus: session.eventBus,
									subagentEventBus: session.subagentEventBus,
									// Queued follow-up artifacts stay with the transcript that
									// owns the worker, not with whichever session is active now.
									artifactsDir: followUpParent.getSessionFile()?.slice(0, -6),
									...(turn.schema === undefined
										? {}
										: {
												outputSchema: turn.schema.outputSchema,
												outputSchemaMode: turn.schema.schemaMode,
												outputSchemaSource: "caller" as const,
											}),
								});
					} catch (error) {
						runError = error;
					} finally {
						heartbeatStopped = true;
						clearInterval(heartbeatTimer);
						signal?.removeEventListener("abort", onParentAbort);
						const auditedScope = record.teamScope;
						if (auditedScope && teamSnapshot) {
							const audit = await auditAndRevertTeamTurn(auditedScope, teamSnapshot).catch(error => {
								logger.warn("vibe: post-turn Team scope audit failed", {
									id: record.id,
									error: error instanceof Error ? error.message : String(error),
								});
								return undefined;
							});
							if (audit) {
								record.lastAudit = audit;
								record.violations = audit.violations;
								record.violationsReverted = audit.reverted;
								// Lease violations must outlive the in-memory record so
								// `/team status` still reports them after a restart.
								if (audit.violations.length > 0) {
									appendTeamAudit(auditedScope.teamRoot, {
										action: "worker.violation",
										outcome: "error",
										roleId: auditedScope.roleId,
										agentId: record.id,
										projectId: auditedScope.projectId,
										modules: auditedScope.modules,
										violations: audit.violations,
										reverted: audit.reverted,
										unreverted: audit.unreverted,
									});
								}
							}
						}
						if (teamLeases?.length) {
							try {
								await releaseTeamModuleLeases(teamLeases);
							} catch (error) {
								logger.warn("vibe: failed to release Team module leases after turn", {
									id: record.id,
									error: error instanceof Error ? error.message : String(error),
								});
								if (leaseFailure === undefined) leaseFailure = error;
							}
							if (record.teamLeases === teamLeases) record.teamLeases = undefined;
						}
					}
					if (runError !== undefined) throw runError;
					if (leaseFailure !== undefined) throw leaseFailure;
					return await this.#settleTurn(session, manager, record, turn, ownJobId, turnIndex, result!);
				} catch (error) {
					if (error instanceof VibeTurnError) throw error;
					if (record.turn?.jobId === ownJobId) await this.#finishTurn(session, manager, record, ownJobId);
					const reason = error instanceof Error ? error.message : String(error);
					record.lastActivity = firstLine(`turn failed: ${reason}`);
					const notice = record.lastAudit ? formatTeamViolationNotice(record.lastAudit) : "";
					throw new VibeTurnError(
						`[vibe:${record.id} cli=${record.cli} turn=${turnIndex}] turn failed: ${reason}${notice ? `\n\n${notice}` : ""}`,
					);
				}
			},
			{
				id: `${record.id}-t${turnIndex}`,
				agentId: record.id,
				ownerId: record.ownerId,
				...(origin ? { origin } : {}),
			},
		);
		turn.jobId = jobId;
		record.turn = turn;
		return jobId;
	}

	/** Post-turn bookkeeping shared by success and failure paths: clear the in-flight turn, flush the queue. */
	async #finishTurn(
		session: ToolSession,
		manager: AsyncJobManagerApi,
		record: VibeRecord,
		settledJobId: string,
		accepted = false,
	): Promise<void> {
		record.lastJobId = settledJobId;
		record.turn = undefined;
		record.live = undefined;
		record.lastActivityAt = Date.now();
		if (record.killed || record.suspended) {
			await this.#markRecordDead(record, { remove: record.suspended, sync: true });
			return;
		}
		if (record.terminating) return;
		// A pinned record writes its settle/tombstone entries to the source
		// transcript, never to the session the director has resumed since.
		const parent = this.#parentForRecord(record, session);
		// Only an idle/parked ref with this parent's exact child file is resumable.
		const registered = this.#registeredAgent(record);
		record.state = registered && (registered.status === "idle" || registered.status === "parked") ? "idle" : "dead";
		this.#notifyChanged();
		if (record.state === "dead" && !(accepted && record.identity.lifecycle === "ephemeral")) {
			await this.#killRecord(record, manager, parent, "unrecoverable");
			return;
		}
		let settledPersisted = false;
		let settlePersistenceError: unknown;
		try {
			settledPersisted = await this.#appendLifecycleEvent(
				parent,
				{
					...this.#eventBase(record),
					action: "turn-settled",
					turn: record.turnCount,
					accepted: accepted && record.queue.length === 0,
				},
				record.parentSessionFile,
				record,
			);
		} catch (error) {
			settlePersistenceError = error;
			logger.warn("vibe: failed to persist worker turn settlement", {
				id: record.id,
				error: error instanceof Error ? error.message : String(error),
			});
		}
		if (record.childSessionFile && !settledPersisted) {
			// Terminal cleanup must not be bypassed because the parent journal
			// rejected the settle entry: release leases and retire the room member
			// first, then try the durable tombstone path.
			await this.#markRecordDead(record, { sync: true });
			try {
				await this.#killRecord(record, manager, parent, "unrecoverable");
			} catch (error) {
				logger.warn("vibe: failed to finalize unrecoverable worker after settle persistence failure", {
					id: record.id,
					error: error instanceof Error ? error.message : String(error),
				});
			}
			return;
		}
		if (settlePersistenceError) throw settlePersistenceError;
		if (record.terminating) return;
		if (accepted && record.identity.lifecycle === "ephemeral" && record.queue.length === 0) {
			await this.#killRecord(record, manager, parent, "completed");
			return;
		}
		if (record.queue.length === 0) return;
		const nextMessage = record.queue.splice(0, record.queue.length).join("\n\n");
		try {
			this.#registerTurnJob(session, manager, record, nextMessage, { first: false });
		} catch (error) {
			// Leave the messages recoverable: a later vibe_send flushes again.
			record.queue.unshift(nextMessage);
			logger.warn("vibe: failed to start queued follow-up turn", {
				id: record.id,
				error: error instanceof Error ? error.message : String(error),
			});
		}
	}

	/** Format a settled turn into the self-delivering result text (activity trace + response). */
	async #settleTurn(
		session: ToolSession,
		manager: AsyncJobManagerApi,
		record: VibeRecord,
		turn: VibeTurn,
		settledJobId: string,
		turnIndex: number,
		result: SingleResult,
	): Promise<AsyncJobRunResult> {
		const failed = result.exitCode !== 0 || result.aborted === true;
		if (turn.schema) {
			attachStructuredOutputMetadata(result, { source: "caller", mode: turn.schema.schemaMode });
		}
		await this.#finishTurn(session, manager, record, settledJobId, !failed);
		const status = result.aborted ? "aborted" : failed ? "failed" : "completed";
		record.lastActivity = firstLine(
			failed
				? `turn ${turnIndex} ${status}: ${result.abortReason ?? result.error ?? ""}`
				: (result.lastIntent ?? result.output),
		);
		record.lastSummary = firstLine(
			failed
				? `turn ${turnIndex} ${status}: ${result.abortReason ?? result.error ?? ""}`
				: result.output || "(no output)",
			160,
		);

		let response = result.output.trim() || "(no output)";
		let responseTruncated = false;
		if (response.length > RESPONSE_PREVIEW_MAX) {
			const slice = response.slice(0, RESPONSE_PREVIEW_MAX);
			const lastNewline = slice.lastIndexOf("\n");
			response = lastNewline > 0 ? slice.slice(0, lastNewline) : slice;
			responseTruncated = true;
		}
		// The delivered turn result stays compact: activity counts, the response
		// preview, and artifact handles. The per-tool trace lives on the live
		// screen and in the transcript (`history://<id>`) instead of being
		// replayed into the director's context on every turn.
		const outputRef = result.outputPath ? `agent://${record.id}` : undefined;
		const structured = result.structuredOutput
			? {
					status: result.structuredOutput.status,
					source: result.structuredOutput.source,
					mode: result.structuredOutput.mode,
					...(result.outputPath
						? {
								payload: `agent://${record.id}`,
								fields: `agent://${record.id}/<field>`,
							}
						: {}),
				}
			: undefined;
		let text: string;
		try {
			text = prompt
				.render(vibeTurnResultTemplate, {
					id: record.id,
					cli: record.cli,
					turn: turnIndex,
					status,
					duration: formatDuration(result.durationMs),
					requests: result.requests,
					toolCount: turn.toolCount,
					model: result.resolvedModel ?? record.resolvedModel ?? "",
					response,
					responseTruncated,
					outputRef,
					structured,
					error: failed ? (result.abortReason ?? result.error ?? result.stderr ?? "") : "",
					alive: record.state !== "dead",
				})
				.trim();
		} catch (error) {
			// A formatting bug must never turn a finished worker turn into a false
			// failure — the work is done; degrade to a plain-text assembly.
			logger.warn("vibe: turn-result template render failed; using plain fallback", {
				id: record.id,
				error: error instanceof Error ? error.message : String(error),
			});
			text = [
				`[vibe:${record.id} cli=${record.cli} turn=${turnIndex} status=${status}]`,
				`Activity: ${turn.toolCount} tool calls, ${result.requests} requests.`,
				...(structured
					? [
							`Structured: ${structured.status} source=${structured.source} mode=${structured.mode}${structured.payload ? ` payload=${structured.payload} fields=${structured.fields}` : ""}`,
						]
					: []),
				"",
				"Response:",
				response,
				...(outputRef ? [`Output: ${outputRef}`] : []),
			].join("\n");
		}
		const violationNotice = record.lastAudit ? formatTeamViolationNotice(record.lastAudit) : "";
		if (violationNotice) text = `${text}\n\n${violationNotice}`;
		if (failed) throw new VibeTurnError(text, result.structuredOutput);
		if (turn.handoffTo !== undefined) {
			try {
				const outcome = await this.#send(record, session, {
					session: turn.handoffTo,
					message: `Worker turn result from \`${record.id}\` for verification:\n\n${text}`,
				});
				text = withHandoffResult(text, {
					to: turn.handoffTo,
					mode: outcome.mode,
					...(outcome.jobId === undefined ? {} : { jobId: outcome.jobId }),
				});
			} catch (error) {
				const reason = error instanceof Error ? error.message : String(error);
				throw new VibeTurnError(
					withHandoffResult(text, { to: turn.handoffTo, mode: "failed", error: reason }),
					result.structuredOutput,
				);
			}
		}
		// A vibe turn job's id is never the agent id, so the delivery names the
		// agent's handles. A follow-up turn that ends in prose writes no
		// `<id>.md`, leaving an earlier turn's output under `agent://<id>`.
		return {
			text,
			agentOutputPublished: result.outputPath !== undefined,
			...(result.structuredOutput ? { structured: result.structuredOutput } : {}),
		};
	}
}

/**
 * Aggregate tok/s across every live vibe worker session owned by `ownerId`.
 * Returns null when no workers are streaming (so callers can fall back to
 * their own rate unchanged). The director is often idle while workers stream,
 * so without this aggregation the status-line tok/s badge would show a stale
 * value while parallel work is actively generating tokens.
 *
 * Reads each worker's last assistant message via {@link calculateTokensPerSecond}
 * — the same leaf calculator the main status line uses — so worker rates are
 * computed identically to the main session's rate.
 */
export function aggregateVibeWorkerTokensPerSecond(ownerId: string): number | null {
	const ids = VibeSessionRegistry.global().listIdsByOwner(ownerId);
	if (ids.length === 0) return null;
	let total = 0;
	let any = false;
	const registry = AgentRegistry.global();
	for (const id of ids) {
		const workerSession = registry.get(id)?.session;
		if (!workerSession?.isStreaming) continue;
		const rate = calculateTokensPerSecond(workerSession.messages, true);
		if (rate !== null) {
			total += rate;
			any = true;
		}
	}
	return any ? total : null;
}

/**
 * Resolve the checkout a Vibe worker turn runs in for guards: its live session
 * cwd (a revived worker may sit in its own worktree), then the cwd recorded at
 * spawn, then the director cwd for legacy records.
 */
export function resolveVibeWorkerTurnCwd(fallbackCwd: string, workerAgentId: string, recordedCwd?: string): string {
	const liveCwd = AgentRegistry.global().get(workerAgentId)?.session?.sessionManager?.getCwd?.();
	return liveCwd ?? recordedCwd ?? fallbackCwd;
}
