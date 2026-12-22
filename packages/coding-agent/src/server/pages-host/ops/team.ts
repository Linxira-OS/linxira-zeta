/** Active Team graph reads mesh room membership, Vibe worker views and registry mains. */
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import type { TeamGraphReadModel, TeamNodeLifetime, WorkspaceId } from "../contract/index.js";
import { AgentRegistry, isRootAgentRef, type AgentRef } from "../../../registry/agent-registry.js";
import { VibeSessionRegistry } from "../../../vibe/runtime.js";
import { ensureLeader, listTeamSnapshots, post, type TeamRoomSnapshot } from "../../../vibe/team-rooms.js";
import { RoomError } from "../../../rooms/errors.js";
import { projectActiveTeamHub } from "../../../vibe/team-hub-data.js";
import { readSessionInfo } from "../../../session/session-listing.js";
import { getRpcSession } from "../../web-gateway/agents.js";
import { isLocalAgentSession } from "../../../session/agent-session-handle.js";
import type { AgentSession } from "../../../session/agent-session.js";
import type { ToolSession } from "../../../tools/index.js";
import { normalizeTeamModelSelector, normalizeTeamThinkingLevel } from "../../../team/catalog.js";
import { validatePersonaId } from "../../../team/personas.js";
import {
	agentSessionToolSession,
	configureWorkerSession,
	defaultTeamSpawnPrompt,
	spawnWorkerSession,
} from "../../../team/worker-service.js";
import { gatewayJson, invalid, optionalString, PagesOpError, requiredString } from "../gateway.js";
import type { PagesFamily, PagesHostContext } from "../registry.js";
import { currentPagesSelection } from "../selection.js";
import { TeamGraphVersionCache } from "./team-graph-cache.js";
import { workspaceIdFor } from "./workspace-id.js";
import {
	LIFETIMES,
	TEAM_GRAPH_ROOM_EVENT_CAP,
	TEAM_STATUS,
	projectTeamGraph,
	workspaceNamesForCwds,
	type TeamGraphQuery,
	type TeamMainFact,
} from "./team-projection.js";

const AGENTS_ROUTE = "/api/agents";

function mainFact(value: unknown): TeamMainFact | undefined {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
	const record = value as Readonly<Record<string, unknown>>;
	const id = typeof record.id === "string" && record.id !== "" ? record.id : undefined;
	const displayName = typeof record.displayName === "string" ? record.displayName.trim() : undefined;
	const status = typeof record.status === "string" ? TEAM_STATUS[record.status] : undefined;
	const createdAt = record.createdAt;
	const lastActivity = record.lastActivity;
	if (
		id === undefined ||
		displayName === undefined ||
		displayName === "" ||
		status === undefined ||
		typeof createdAt !== "number" ||
		!Number.isFinite(createdAt) ||
		typeof lastActivity !== "number" ||
		!Number.isFinite(lastActivity)
	) {
		return undefined;
	}
	const sessionId = typeof record.sessionId === "string" && record.sessionId !== "" ? record.sessionId : undefined;
	const cwd = typeof record.cwd === "string" && record.cwd !== "" ? record.cwd : undefined;
	const activity = typeof record.activity === "string" && record.activity !== "" ? record.activity : undefined;
	return {
		id,
		...(sessionId ? { sessionId } : {}),
		displayName,
		status,
		createdAt,
		lastActivity,
		live: record.live === true,
		hasTranscript: record.hasTranscript === true,
		teamEnabled: record.teamEnabled === true,
		modeKnown: record.modeKnown === true,
		vibeEnabled: record.vibeEnabled === true,
		...(cwd ? { cwd } : {}),
		...(activity ? { activity } : {}),
	};
}

/** `GET /api/agents` → validated root facts; undefined rows are dropped, not guessed. */
async function readMains(): Promise<TeamMainFact[]> {
	const body = await gatewayJson<unknown>(AGENTS_ROUTE);
	if (typeof body !== "object" || body === null || !("agents" in body) || !Array.isArray(body.agents)) {
		throw invalid(`${AGENTS_ROUTE} did not return an agents array`);
	}
	const mains: TeamMainFact[] = [];
	for (const value of body.agents) {
		const fact = mainFact(value);
		if (fact !== undefined) mains.push(fact);
	}
	return mains;
}

/** Live session fields the registry handle interface does not expose. */
interface GraphSessionExtras {
	readonly sessionName?: string | undefined;
	getVibeModeState?: () => { enabled?: boolean } | undefined;
	getTeamModeState?: () => { enabled?: boolean } | undefined;
}

/**
 * Cheap registry signature for graph polling. It covers every fact the
 * projection reads without scanning transcripts or the workspace inventory.
 */
function mainGraphSignature(): string {
	const refs: AgentRef[] = AgentRegistry.global()
		.list()
		.filter(isRootAgentRef)
		.sort((left, right) => left.id.localeCompare(right.id) || left.generation - right.generation);
	return refs
		.map(ref => {
			const session = ref.session;
			const extras = session === null ? undefined : (session as unknown as GraphSessionExtras);
			return [
				ref.id,
				ref.generation,
				ref.status,
				ref.createdAt,
				ref.lastActivity,
				ref.sessionFile ?? "",
				ref.activity ?? "",
				session?.sessionManager.getSessionId() ?? "",
				session?.sessionManager.getCwd() ?? "",
				extras?.sessionName?.trim() ?? "",
				extras?.getVibeModeState?.()?.enabled === true ? "1" : "0",
				extras?.getTeamModeState?.()?.enabled === true ? "1" : "0",
			].join("\u0000");
		})
		.join("\u001e");
}

/** Room/owner state without reading event bodies; the graph only needs lastSeq. */
function teamGraphVersion(mainSignature: string, teams: readonly TeamRoomSnapshot[]): string {
	const registry = AgentRegistry.global();
	const vibe = VibeSessionRegistry.global();
	const memberSignature = (room: TeamRoomSnapshot["team"] | TeamRoomSnapshot["mains"]): string =>
		room.members
			.map(member =>
				[
					member.agentId,
					member.role,
					member.label,
					member.moduleRole ?? "",
					member.generation ?? "",
					member.lifecycle ?? "",
					member.homeSessionId ?? "",
				].join("\u0000"),
			)
			.join("\u0001");
	const rooms = teams
		.map(team => {
			const workers = vibe.view(team.ownerScope).sort((left, right) => left.id.localeCompare(right.id));
			const workerFacts = workers
				.map(worker =>
					[
						worker.id,
						worker.state,
						worker.model ?? "",
						worker.thinking ?? "",
						worker.personaId ?? "",
						worker.lastActivity ?? "",
						worker.lastSummary ?? "",
						worker.currentTool ?? "",
						worker.queued,
						worker.identity.role ?? "",
						worker.identity.generation,
						worker.identity.lifecycle,
						worker.cli,
						worker.turnMessage ?? "",
						worker.lastActivityAt,
						(worker.violations ?? []).join("\u0003"),
						worker.lease
							? `${worker.lease.projectId}/${worker.lease.modules.join("+")}:${worker.lease.status}`
							: "",
					].join("\u0000"),
				)
				.join("\u0001");
			const memberIds = new Set<string>([
				...team.team.members.map(member => member.agentId),
				...team.mains.members.map(member => member.agentId),
				...(team.leader?.members.map(member => member.agentId) ?? []),
				...workers.map(worker => worker.id),
			]);
			const registryFacts = [...memberIds]
				.sort()
				.map(id => {
					const ref = registry.get(id);
					return ref
						? [
								id,
								ref.kind,
								ref.parentId ?? "",
								ref.status,
								ref.generation,
								ref.lastActivity,
								ref.activity ?? "",
								ref.sessionFile ?? "",
								ref.session ? "1" : "0",
							].join("\u0000")
						: `${id}\u0000missing`;
				})
				.join("\u0001");
			return [
				team.teamKey,
				team.team.roomId,
				team.team.lastSeq,
				team.team.updatedAt,
				memberSignature(team.team),
				team.mains.roomId,
				team.mains.lastSeq,
				team.mains.updatedAt,
				memberSignature(team.mains),
				team.leader?.roomId ?? "",
				team.leader?.lastSeq ?? 0,
				team.leader?.updatedAt ?? "",
				team.leader ? memberSignature(team.leader) : "",
				team.ownerScope.ownerId,
				team.ownerScope.parentSessionId,
				team.ownerScope.parentSessionFile ?? "",
				workerFacts,
				registryFacts,
			].join("\u0000");
		})
		.sort();
	return createHash("sha256").update(mainSignature).update("\u001f").update(rooms.join("\u001e")).digest("hex");
}

interface SessionCwdEntry {
	readonly mtimeMs: number;
	readonly size: number;
	readonly cwd?: string;
}

const SESSION_CWD_CACHE_MAX = 256;
const sessionCwdCache = new Map<string, SessionCwdEntry>();

/** Session-header cwd memoized by (path, mtime, size); same rule as session scanning. */
async function sessionCwd(file: string): Promise<string | undefined> {
	const stat = await fs.promises.stat(file).catch(() => undefined);
	if (stat === undefined) return undefined;
	const cached = sessionCwdCache.get(file);
	if (cached !== undefined && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.cwd;
	const info = await readSessionInfo(file);
	const entry: SessionCwdEntry = {
		mtimeMs: stat.mtimeMs,
		size: stat.size,
		...(info?.cwd ? { cwd: info.cwd } : {}),
	};
	if (sessionCwdCache.size >= SESSION_CWD_CACHE_MAX) sessionCwdCache.clear();
	sessionCwdCache.set(file, entry);
	return entry.cwd;
}

/** Real cwd of a Team snapshot: live owner session first, durable transcript header second. */
async function snapshotCwd(rooms: TeamRoomSnapshot): Promise<string | undefined> {
	const source = rooms.ownerScope;
	const root = AgentRegistry.global().get(source.ownerId);
	const activeOwnerSessionId = VibeSessionRegistry.global().activeTeamHolder(source);
	const live = root?.session?.sessionManager;
	const liveId = live?.getSessionId();
	if (
		live &&
		(liveId === source.parentSessionId || (activeOwnerSessionId !== undefined && liveId === activeOwnerSessionId))
	) {
		return live.getCwd();
	}
	return source.parentSessionFile ? await sessionCwd(source.parentSessionFile) : undefined;
}

const graphCache = new TeamGraphVersionCache<TeamGraphReadModel>();

async function buildTeamGraph(record: Readonly<Record<string, unknown>>, version: string): Promise<TeamGraphReadModel> {
	const [mains, snapshots] = await Promise.all([
		readMains(),
		Promise.resolve(listTeamSnapshots({ limit: TEAM_GRAPH_ROOM_EVENT_CAP })),
	]);
	const registry = AgentRegistry.global();
	const vibe = VibeSessionRegistry.global();
	const teams = await Promise.all(
		snapshots.map(async rooms => {
			const source = rooms.ownerScope;
			try {
				ensureLeader(source);
			} catch {
				// A transient registry change must not take down the graph; the next poll retries.
			}
			const activeOwnerSessionId = vibe.activeTeamHolder(source);
			const cwd = await snapshotCwd(rooms);
			return {
				snapshot: projectActiveTeamHub(
					rooms,
					vibe.view(source),
					registry,
					activeOwnerSessionId === undefined ? {} : { activeOwnerSessionId },
				),
				sourceSessionId: source.parentSessionId,
				...(cwd ? { cwd } : {}),
			};
		}),
	);
	// Names come from the cwds actually present; a 2s poll must not scan the
	// whole resume directory just to label the project filter.
	const workspaceNames = workspaceNamesForCwds([...mains.map(main => main.cwd), ...teams.map(team => team.cwd)]);
	const query: TeamGraphQuery = {
		...(record.workspaceId !== undefined ? { workspaceId: record.workspaceId as WorkspaceId } : {}),
		...(record.lifetime !== undefined ? { lifetime: record.lifetime as TeamNodeLifetime } : {}),
		...(record.clusterId !== undefined ? { clusterId: record.clusterId as string } : {}),
	};
	return projectTeamGraph({ mains, teams, workspaceNames, version, generatedAt: new Date() }, query);
}

async function readTeamGraph(input: unknown, context?: PagesHostContext): Promise<TeamGraphReadModel> {
	if (typeof input !== "object" || input === null || Array.isArray(input)) throw invalid("input must be an object");
	const record = input as Readonly<Record<string, unknown>>;
	if (record.workspaceId !== undefined && typeof record.workspaceId !== "string") {
		throw invalid("workspaceId must be a string");
	}
	if (record.clusterId !== undefined && (typeof record.clusterId !== "string" || record.clusterId === "")) {
		throw invalid("clusterId must be a non-empty string");
	}
	if (record.sinceVersion !== undefined && typeof record.sinceVersion !== "string") {
		throw invalid("sinceVersion must be a string");
	}
	const lifetime = record.lifetime;
	if (lifetime !== undefined && !(LIFETIMES as readonly unknown[]).includes(lifetime)) {
		throw invalid(`lifetime must be one of: ${LIFETIMES.join(", ")}`);
	}

	// A conversation context fixes the workspace: the graph may narrow within
	// it, never widen to another workspace's Teams.
	const selection = context?.selection ?? currentPagesSelection();
	const requestedWorkspaceId = record.workspaceId as string | undefined;
	if (selection !== undefined) {
		if (requestedWorkspaceId !== undefined && requestedWorkspaceId !== selection.workspaceId) {
			throw invalid("workspaceId does not belong to this conversation context");
		}
	}
	const effectiveWorkspaceId = selection?.workspaceId ?? requestedWorkspaceId;
	const scopedRecord: Readonly<Record<string, unknown>> =
		effectiveWorkspaceId === undefined ? record : { ...record, workspaceId: effectiveWorkspaceId };

	// Version facts are far cheaper than the projection: room lastSeq/owners
	// and registry generations, with no event bodies and no transcript scan.
	const version = teamGraphVersion(mainGraphSignature(), listTeamSnapshots({ limit: 1 }));
	const queryKey = [effectiveWorkspaceId ?? "", lifetime ?? "", record.clusterId ?? ""].join("\u0000");
	const sinceVersion = record.sinceVersion as string | undefined;
	const cached = graphCache.lookup(queryKey, version, sinceVersion);
	const generatedAt = new Date().toISOString();
	if (cached === "unchanged") {
		return { generatedAt, version, unchanged: true, nodes: [], edges: [], clusters: [], gaps: [] };
	}
	if (cached !== undefined) return { ...cached, generatedAt, version };

	const graph = await buildTeamGraph(scopedRecord, version);
	graphCache.store(queryKey, version, graph);
	return graph;
}

/** Team family: the active Team graph read and internal room post. */
export const teamOps: PagesFamily = {
	id: "team",
	queries: {
		"team.graph.get": readTeamGraph,
	},
	commands: {
		"team.room.post": postTeamRoom,
		"team.worker.spawn": spawnTeamWorker,
		"team.worker.configure": configureTeamWorker,
	},
};

function optionalStringArray(input: Readonly<Record<string, unknown>>, field: string): string[] | undefined {
	const value = input[field];
	if (value === undefined) return undefined;
	if (!Array.isArray(value) || value.some(item => typeof item !== "string" || item === "")) {
		throw invalid(`${field} must be an array of non-empty strings`);
	}
	return value;
}

/**
 * Post into one live Team room as its captured owner. `targets` is an exact
 * first-level recipient list; omitting it keeps the room default (the main).
 */
async function postTeamRoom(input: unknown, context?: PagesHostContext): Promise<{ readonly seq: number }> {
	if (typeof input !== "object" || input === null || Array.isArray(input)) {
		throw invalid("team.room.post input must be an object");
	}
	const record = input as Readonly<Record<string, unknown>>;
	const roomId = requiredString(record, "roomId");
	const body = requiredString(record, "body");
	if (!body.trim()) throw invalid("body must not be empty");
	const targets = optionalStringArray(record, "targets");
	const declaredWorkspaceId = optionalString(record, "workspaceId");
	const declaredSessionId = optionalString(record, "sessionId");
	const selection = context?.selection ?? currentPagesSelection();
	if (selection !== undefined) {
		if (declaredWorkspaceId !== undefined && declaredWorkspaceId !== selection.workspaceId) {
			throw invalid("workspaceId does not belong to this conversation context");
		}
		if (
			declaredSessionId !== undefined &&
			selection.sessionId !== undefined &&
			declaredSessionId !== selection.sessionId
		) {
			throw invalid("sessionId does not belong to this conversation context");
		}
	}
	const found = listTeamSnapshots({ limit: 100 }).find(team => {
		const room =
			team.team.roomId === roomId
				? "team"
				: team.mains.roomId === roomId
					? "mains"
					: team.leader?.roomId === roomId
						? "leader"
						: undefined;
		return room !== undefined;
	});
	if (!found) throw invalid("team.room.post: active Team room not found");

	// A caller-declared or context-selected target must describe the room's
	// real workspace and owner; an arbitrary roomId from another Team/workspace
	// is refused instead of posted as its captured owner.
	const targetWorkspaceId = selection?.workspaceId ?? declaredWorkspaceId;
	if (targetWorkspaceId !== undefined) {
		const cwd = await snapshotCwd(found);
		const roomWorkspaceId = cwd === undefined ? undefined : workspaceIdFor(cwd);
		if (roomWorkspaceId === undefined || roomWorkspaceId !== targetWorkspaceId) {
			throw invalid("team.room.post: room does not belong to the selected workspace");
		}
	}
	const targetSessionId = selection?.sessionId ?? declaredSessionId;
	if (targetSessionId !== undefined) {
		const activeOwnerSessionId = VibeSessionRegistry.global().activeTeamHolder(found.ownerScope);
		if (targetSessionId !== found.ownerScope.parentSessionId && targetSessionId !== activeOwnerSessionId) {
			throw invalid("team.room.post: room does not belong to the selected owner");
		}
	}
	const room = found.team.roomId === roomId ? "team" : found.mains.roomId === roomId ? "mains" : "leader";
	try {
		const result = await post(found.ownerScope, found.ownerScope.ownerId, body, room, targets);
		return { seq: result.event.seq };
	} catch (error) {
		if (error instanceof RoomError) throw invalid(`team.room.post: ${error.message}`);
		throw error;
	}
}

interface TeamWorkerContext {
	readonly found: TeamRoomSnapshot;
	readonly live: AgentSession;
	readonly toolSession: ToolSession;
}

function liveOwnerSession(found: TeamRoomSnapshot, holderId: string): AgentSession | undefined {
	const wrapper = getRpcSession(holderId) ?? getRpcSession(found.ownerScope.parentSessionId);
	if (wrapper?.isAlive()) {
		const live = wrapper.getSession();
		if (!live.isDisposed) return live;
	}
	const ref = AgentRegistry.global().get(found.ownerScope.ownerId);
	const handle = ref?.session;
	if (handle && isLocalAgentSession(handle)) {
		const id = handle.sessionManager.getSessionId();
		if (id === holderId || id === found.ownerScope.parentSessionId) return handle;
	}
	return undefined;
}

/**
 * Resolve the active Team owner session for a user-initiated worker operation.
 * Mirrors `team.room.post` scope checks: a conversation selection fixes the
 * workspace/session, declared ids must agree, and the live owner must be in
 * Team mode and own the durable scope.
 */
async function resolveTeamWorkerContext(
	record: Readonly<Record<string, unknown>>,
	context: PagesHostContext | undefined,
	op: string,
): Promise<TeamWorkerContext> {
	const declaredWorkspaceId = optionalString(record, "workspaceId");
	const declaredSessionId = optionalString(record, "sessionId");
	const selection = context?.selection ?? currentPagesSelection();
	if (selection !== undefined) {
		if (declaredWorkspaceId !== undefined && declaredWorkspaceId !== selection.workspaceId) {
			throw invalid(`${op}: workspaceId does not belong to this conversation context`);
		}
		if (
			declaredSessionId !== undefined &&
			selection.sessionId !== undefined &&
			declaredSessionId !== selection.sessionId
		) {
			throw invalid(`${op}: sessionId does not belong to this conversation context`);
		}
	}
	const targetWorkspaceId = selection?.workspaceId ?? declaredWorkspaceId;
	const targetSessionId = selection?.sessionId ?? declaredSessionId;
	if (targetWorkspaceId === undefined && targetSessionId === undefined) {
		throw invalid(`${op}: workspaceId or sessionId is required`);
	}
	const vibe = VibeSessionRegistry.global();
	const matches: TeamRoomSnapshot[] = [];
	for (const team of listTeamSnapshots({ limit: 100 })) {
		const holder = vibe.activeTeamHolder(team.ownerScope);
		if (
			targetSessionId !== undefined &&
			team.ownerScope.parentSessionId !== targetSessionId &&
			holder !== targetSessionId
		) {
			continue;
		}
		if (targetWorkspaceId !== undefined) {
			const cwd = await snapshotCwd(team);
			if (cwd === undefined || workspaceIdFor(cwd) !== targetWorkspaceId) continue;
		}
		matches.push(team);
	}
	if (matches.length === 0) throw invalid(`${op}: active Team not found for the selected workspace/session`);
	if (matches.length > 1) {
		throw invalid(`${op}: selection matches multiple Teams; include the owner sessionId`);
	}
	const found = matches[0]!;
	const holderId = vibe.activeTeamHolder(found.ownerScope) ?? found.ownerScope.parentSessionId;
	const live = liveOwnerSession(found, holderId);
	if (!live) throw invalid(`${op}: the Team owner session is not live in this host`);
	if (live.getTeamModeState()?.enabled !== true) {
		throw invalid(`${op}: Team mode is not active on the owner session`);
	}
	if (targetWorkspaceId !== undefined && workspaceIdFor(live.sessionManager.getCwd()) !== targetWorkspaceId) {
		throw invalid(`${op}: live owner session does not belong to the selected workspace`);
	}
	const source = {
		getAgentId: () => live.getAgentId() ?? found.ownerScope.ownerId,
		getSessionId: () => live.sessionManager.getSessionId(),
		getSessionFile: () => live.sessionManager.getSessionFile() ?? null,
	};
	if (!vibe.ownsScope(source, found.ownerScope)) {
		throw invalid(`${op}: live session is not the active owner of this Team`);
	}
	return { found, live, toolSession: agentSessionToolSession(live) };
}

function rethrowTeamWorkerError(op: string, error: unknown): never {
	if (error instanceof PagesOpError) throw error;
	throw invalid(`${op}: ${error instanceof Error ? error.message : String(error)}`);
}

/** Spawn one direct first-level Team worker from the role catalog (ADR-0184). */
async function spawnTeamWorker(input: unknown, context?: PagesHostContext) {
	if (typeof input !== "object" || input === null || Array.isArray(input)) {
		throw invalid("team.worker.spawn input must be an object");
	}
	const record = input as Readonly<Record<string, unknown>>;
	const op = "team.worker.spawn";
	try {
		const rawRole = requiredString(record, "role").trim().toLowerCase();
		if (!/^[a-z][a-z0-9-]{0,31}$/.test(rawRole)) {
			throw invalid(`${op}: role must be a lowercase slug (1-32 letters, digits, hyphens; starts with a letter)`);
		}
		const rawPrompt = optionalString(record, "prompt");
		if (rawPrompt !== undefined && !rawPrompt.trim()) throw invalid(`${op}: prompt must not be empty`);
		const lifecycle = optionalString(record, "lifecycle");
		if (lifecycle !== undefined && lifecycle !== "resident" && lifecycle !== "ephemeral") {
			throw invalid(`${op}: lifecycle must be "resident" or "ephemeral"`);
		}
		const rawPersona = optionalString(record, "persona");
		const persona = rawPersona === undefined ? undefined : validatePersonaId(rawPersona, "persona");
		const rawModel = optionalString(record, "model");
		const model = rawModel === undefined ? undefined : normalizeTeamModelSelector(rawModel, "model");
		const rawThinking = optionalString(record, "thinking");
		const thinking = rawThinking === undefined ? undefined : normalizeTeamThinkingLevel(rawThinking, "thinking");
		const rawName = optionalString(record, "name");
		const name = rawName?.trim() || undefined;
		if (name !== undefined && name.length > 48) throw invalid(`${op}: name must be at most 48 characters`);
		const rawCwd = optionalString(record, "cwd");
		const cwd = rawCwd?.trim() || undefined;
		if (rawCwd !== undefined && cwd === undefined) throw invalid(`${op}: cwd must not be empty`);
		const rawCli = optionalString(record, "cli");
		if (rawCli !== undefined && rawCli !== "fast" && rawCli !== "good") {
			throw invalid(`${op}: cli must be "fast" or "good"`);
		}
		const cli = (rawCli as "fast" | "good" | undefined) ?? "good";
		const target = await resolveTeamWorkerContext(record, context, op);
		const registry = VibeSessionRegistry.global();
		const outcome = await spawnWorkerSession(target.toolSession, {
			cli,
			role: rawRole,
			...(lifecycle === undefined ? {} : { lifecycle }),
			...(persona === undefined ? {} : { persona }),
			...(model === undefined ? {} : { model }),
			...(thinking === undefined ? {} : { thinking }),
			...(name === undefined ? {} : { name }),
			...(cwd === undefined ? {} : { cwd }),
			prompt: rawPrompt?.trim() || defaultTeamSpawnPrompt(rawRole, persona),
		});
		const scope = registry.ownerScope(target.toolSession);
		const worker = registry.view(scope).find(candidate => candidate.id === outcome.id);
		return {
			workerId: outcome.id,
			jobId: outcome.jobId,
			role: worker?.identity.role ?? rawRole,
			cli: worker?.cli ?? cli,
			...(worker ? { lifecycle: worker.identity.lifecycle } : {}),
			...(worker?.personaId ? { personaId: worker.personaId } : persona ? { personaId: persona } : {}),
			...(worker?.model ? { model: worker.model } : model ? { model } : {}),
			...(worker?.thinking ? { thinking: worker.thinking } : thinking ? { thinking } : {}),
		};
	} catch (error) {
		rethrowTeamWorkerError(op, error);
	}
}

/** Change model/thinking on an existing first-level worker; updates live session and rehydrate state. */
async function configureTeamWorker(input: unknown, context?: PagesHostContext) {
	if (typeof input !== "object" || input === null || Array.isArray(input)) {
		throw invalid("team.worker.configure input must be an object");
	}
	const record = input as Readonly<Record<string, unknown>>;
	const op = "team.worker.configure";
	try {
		const workerId = requiredString(record, "workerId").trim();
		if (!workerId) throw invalid(`${op}: workerId must not be empty`);
		const rawModel = optionalString(record, "model");
		const model = rawModel === undefined ? undefined : normalizeTeamModelSelector(rawModel, "model");
		const rawThinking = optionalString(record, "thinking");
		const thinking = rawThinking === undefined ? undefined : normalizeTeamThinkingLevel(rawThinking, "thinking");
		if (model === undefined && thinking === undefined) {
			throw invalid(`${op}: model or thinking is required`);
		}
		const target = await resolveTeamWorkerContext(record, context, op);
		const outcome = await configureWorkerSession(target.toolSession, {
			session: workerId,
			...(model === undefined ? {} : { model }),
			...(thinking === undefined ? {} : { thinking }),
		});
		return {
			workerId: outcome.id,
			...(outcome.model === undefined ? {} : { model: outcome.model }),
			...(outcome.thinking === undefined ? {} : { thinking: outcome.thinking }),
			liveUpdated: outcome.liveUpdated,
		};
	} catch (error) {
		rethrowTeamWorkerError(op, error);
	}
}
