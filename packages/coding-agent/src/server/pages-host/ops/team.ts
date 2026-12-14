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
import { gatewayJson, invalid, requiredString } from "../gateway.js";
import type { PagesFamily } from "../registry.js";
import { TeamGraphVersionCache } from "./team-graph-cache.js";
import {
	LIFETIMES,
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
	const rooms = teams
		.map(team =>
			[
				team.teamKey,
				team.team.roomId,
				team.team.lastSeq,
				team.team.updatedAt,
				team.mains.roomId,
				team.mains.lastSeq,
				team.mains.updatedAt,
				team.leader?.roomId ?? "",
				team.leader?.lastSeq ?? 0,
				team.leader?.updatedAt ?? "",
				team.ownerScope.ownerId,
				team.ownerScope.parentSessionId,
				team.ownerScope.parentSessionFile ?? "",
			].join("\u0000"),
		)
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

const graphCache = new TeamGraphVersionCache<TeamGraphReadModel>();

async function buildTeamGraph(record: Readonly<Record<string, unknown>>, version: string): Promise<TeamGraphReadModel> {
	const [mains, snapshots] = await Promise.all([readMains(), Promise.resolve(listTeamSnapshots({ limit: 100 }))]);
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
			const root = registry.get(source.ownerId);
			const cwd =
				root?.session?.sessionManager.getSessionId() === source.parentSessionId
					? root.session.sessionManager.getCwd()
					: source.parentSessionFile
						? await sessionCwd(source.parentSessionFile)
						: undefined;
			return {
				snapshot: projectActiveTeamHub(rooms, vibe.view(source), registry),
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

async function readTeamGraph(input: unknown): Promise<TeamGraphReadModel> {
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

	// Version facts are far cheaper than the projection: room lastSeq/owners
	// and registry generations, with no event bodies and no transcript scan.
	const version = teamGraphVersion(mainGraphSignature(), listTeamSnapshots({ limit: 1 }));
	const queryKey = [record.workspaceId ?? "", lifetime ?? "", record.clusterId ?? ""].join("\u0000");
	const sinceVersion = record.sinceVersion as string | undefined;
	const cached = graphCache.lookup(queryKey, version, sinceVersion);
	const generatedAt = new Date().toISOString();
	if (cached === "unchanged") {
		return { generatedAt, version, unchanged: true, nodes: [], edges: [], clusters: [], gaps: [] };
	}
	if (cached !== undefined) return { ...cached, generatedAt, version };

	const graph = await buildTeamGraph(record, version);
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
async function postTeamRoom(input: unknown): Promise<{ readonly seq: number }> {
	if (typeof input !== "object" || input === null || Array.isArray(input)) {
		throw invalid("team.room.post input must be an object");
	}
	const record = input as Readonly<Record<string, unknown>>;
	const roomId = requiredString(record, "roomId");
	const body = requiredString(record, "body");
	if (!body.trim()) throw invalid("body must not be empty");
	const targets = optionalStringArray(record, "targets");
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
	const room = found.team.roomId === roomId ? "team" : found.mains.roomId === roomId ? "mains" : "leader";
	try {
		const result = await post(found.ownerScope, found.ownerScope.ownerId, body, room, targets);
		return { seq: result.event.seq };
	} catch (error) {
		if (error instanceof RoomError) throw invalid(`team.room.post: ${error.message}`);
		throw error;
	}
}
