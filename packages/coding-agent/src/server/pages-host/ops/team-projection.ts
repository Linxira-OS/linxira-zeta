/** Active Team graph: source-scoped mesh membership joined with Vibe and registry facts. */
import type { ActiveTeamHubSnapshot, ActiveTeamEventRow } from "../../../modes/view-model/overlays/active-team-hub";
import type { AgentId, SessionId } from "../protocol/index.js";
import type {
	TeamGraphNode,
	TeamGraphEdge,
	TeamGraphReadModel,
	TeamNodeLifetime,
	TeamNodeStatus,
	WorkspaceId,
} from "../contract/index.js";
import { workspaceIdFor } from "./workspace-id.js";

export const TEAM_STATUS: Readonly<Partial<Record<string, TeamNodeStatus>>> = {
	starting: "running",
	reviving: "running",
	running: "running",
	idle: "idle",
	parked: "parked",
	aborted: "aborted",
};
export const LIFETIMES: readonly TeamNodeLifetime[] = ["persistent", "ephemeral"];
export const UNASSIGNED_CLUSTER_ID = "unassigned";
/** Room-event tail cap per room in the Team graph read model. */
export const TEAM_GRAPH_ROOM_EVENT_CAP = 100;
/** Explicit recipient cap per projected event; protects the graph payload. */
export const TEAM_GRAPH_TARGET_CAP = 32;

/**
 * Project the bounded room-event tail without metadata. Explicit recipients are
 * preserved as a sanitized copy; message bodies stay only in the room detail
 * list and are never used by topology arc derivation.
 */
function projectRoomEvents(events: readonly ActiveTeamEventRow[] | undefined): ReadonlyArray<{
	readonly seq: number;
	readonly sentAt: string;
	readonly senderId: string;
	readonly senderName: string;
	readonly body: string;
	readonly targets?: readonly string[];
}> {
	if (!Array.isArray(events) || events.length === 0) return [];
	const bounded = events.length > TEAM_GRAPH_ROOM_EVENT_CAP ? events.slice(-TEAM_GRAPH_ROOM_EVENT_CAP) : events;
	const projected: Array<{
		readonly seq: number;
		readonly sentAt: string;
		readonly senderId: string;
		readonly senderName: string;
		readonly body: string;
		readonly targets?: readonly string[];
	}> = [];
	for (const event of bounded) {
		if (typeof event !== "object" || event === null) continue;
		const targets: string[] = [];
		const seen = new Set<string>();
		if (Array.isArray(event.targets)) {
			for (const target of event.targets) {
				if (typeof target !== "string" || target === "" || seen.has(target)) continue;
				seen.add(target);
				targets.push(target);
				if (targets.length >= TEAM_GRAPH_TARGET_CAP) break;
			}
		}
		projected.push({
			seq: event.seq,
			sentAt: event.sentAt,
			senderId: event.senderId,
			senderName: event.senderName,
			body: event.body,
			...(targets.length > 0 ? { targets } : {}),
		});
	}
	return projected;
}

/** Display label for a cwd; the workspace id is the only identity that crosses the wire. */
export interface WorkspaceLabel {
	readonly workspaceId: WorkspaceId;
	readonly workspaceName: string;
}

const WORKSPACE_LABEL_CACHE_MAX = 4096;
const workspaceLabels = new Map<WorkspaceId, WorkspaceLabel>();

/**
 * Path-free workspace label for one cwd, cached per stable workspace id. Graph
 * polling reads the same handful of cwds every two seconds; deriving the
 * basename here avoids a full resume-directory scan just to name a node.
 */
export function workspaceLabelForCwd(cwd: string): WorkspaceLabel {
	const workspaceId = workspaceIdFor(cwd);
	const cached = workspaceLabels.get(workspaceId);
	if (cached !== undefined) return cached;
	const trimmed = cwd.replace(/[\\/]+$/u, "");
	const separator = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
	const name = trimmed.slice(separator + 1) || trimmed;
	const label = Object.freeze({ workspaceId, workspaceName: name });
	if (workspaceLabels.size >= WORKSPACE_LABEL_CACHE_MAX) workspaceLabels.clear();
	workspaceLabels.set(workspaceId, label);
	return label;
}

/** Test-only: drop the cwd label cache. */
export function clearWorkspaceLabelCache(): void {
	workspaceLabels.clear();
}

/** Names for only the cwds a graph actually contains; never scans the inventory. */
export function workspaceNamesForCwds(cwds: Iterable<string | undefined>): ReadonlyMap<WorkspaceId, string> {
	const names = new Map<WorkspaceId, string>();
	for (const cwd of cwds) {
		if (cwd === undefined || cwd === "") continue;
		const label = workspaceLabelForCwd(cwd);
		if (!names.has(label.workspaceId)) names.set(label.workspaceId, label.workspaceName);
	}
	return names;
}

export interface TeamMainFact {
	readonly id: string;
	readonly sessionId?: string;
	readonly displayName: string;
	readonly status: TeamNodeStatus;
	readonly createdAt: number;
	readonly lastActivity: number;
	readonly live: boolean;
	readonly hasTranscript: boolean;
	readonly vibeEnabled: boolean;
	readonly teamEnabled?: boolean;
	readonly modeKnown?: boolean;
	readonly cwd?: string;
	readonly activity?: string;
}
export interface TeamGraphFacts {
	readonly mains: readonly TeamMainFact[];
	readonly teams: readonly {
		readonly snapshot: ActiveTeamHubSnapshot;
		readonly sourceSessionId: string;
		readonly cwd?: string;
	}[];
	readonly workspaceNames: ReadonlyMap<WorkspaceId, string>;
	readonly generatedAt: Date;
	/** Change token over room sequences and registry facts, when known. */
	readonly version?: string;
}
export interface TeamGraphQuery {
	readonly workspaceId?: WorkspaceId;
	readonly lifetime?: TeamNodeLifetime;
	readonly clusterId?: string;
}

/** A missing proxy mode API is unknown, never an ordinary-mode claim. */
function mainExecutionMode(main: TeamMainFact | undefined): "team" | "vibe" | "normal" | "unknown" {
	if (!main?.live || !main.modeKnown) return "unknown";
	return main.teamEnabled ? "team" : main.vibeEnabled ? "vibe" : "normal";
}

export function projectTeamGraph(facts: TeamGraphFacts, query: TeamGraphQuery): TeamGraphReadModel {
	const nodes: TeamGraphNode[] = [];
	const edges: TeamGraphEdge[] = [];
	const clusters: TeamGraphReadModel["clusters"][number][] = [];
	const claimed = new Set<string>();
	const mainById = new Map(facts.mains.map(main => [main.id, main]));
	for (const team of facts.teams) {
		const snapshot = team.snapshot;
		const clusterId = `team:${snapshot.teamKey}`;
		claimed.add(`${snapshot.ownerId}\0${team.sourceSessionId}`);
		if (query.clusterId !== undefined && query.clusterId !== clusterId) continue;
		const workspaceId = team.cwd ? workspaceIdFor(team.cwd) : undefined;
		if (query.workspaceId !== undefined && workspaceId !== query.workspaceId) continue;
		const workspaceName = workspaceId ? facts.workspaceNames.get(workspaceId) : undefined;
		const base = { clusterId, ...(workspaceId ? { workspaceId } : {}), ...(workspaceName ? { workspaceName } : {}) };
		const start = nodes.length;
		const idFor = (id: string) => `${clusterId}:agent:${id}`;
		const projectedIds = new Set<string>();
		for (const agent of snapshot.agents) {
			claimed.add(`${agent.id}\0${team.sourceSessionId}`);
			const lifetime = agent.lifecycle === "ephemeral" ? "ephemeral" : "persistent";
			if (agent.kind === "worker" && query.lifetime !== undefined && query.lifetime !== lifetime) continue;
			const main = mainById.get(agent.id);
			const root = main?.sessionId === team.sourceSessionId ? main : undefined;
			nodes.push({
				...base,
				nodeId: idFor(agent.id),
				kind: agent.kind === "main" ? "agent" : "subagent",
				agentId: agent.id as AgentId,
				...(agent.kind === "main" ? { sessionId: team.sourceSessionId as SessionId } : {}),
				displayName: agent.label,
				role: agent.kind === "main" ? "owner" : "worker",
				status: agent.status,
				lifetime,
				executionMode:
					agent.kind === "worker" ? "vibe" : agent.status !== "offline" ? mainExecutionMode(root) : "unknown",
				...(agent.kind === "worker"
					? {
							parentNodeId: idFor(snapshot.ownerId),
							worker: {
								role: agent.role,
								generation: agent.generation,
								lifecycle: agent.lifecycle,
								cli: agent.cli,
								model: agent.model,
								thinking: agent.thinking,
								personaId: agent.personaId,
								queued: agent.queued,
							},
						}
					: {}),
				...(agent.activity ? { activity: agent.activity } : {}),
				...(agent.assignment ? { assignment: agent.assignment } : {}),
				createdAt: agent.createdAt === undefined ? "" : new Date(agent.createdAt).toISOString(),
				lastActivityAt: agent.lastActivityAt === undefined ? "" : new Date(agent.lastActivityAt).toISOString(),
			});
			projectedIds.add(idFor(agent.id));
			if (agent.kind === "worker")
				edges.push({
					edgeId: `spawn:${clusterId}:${agent.id}`,
					kind: "spawn",
					from: idFor(snapshot.ownerId),
					to: idFor(agent.id),
				});
		}
		for (const room of snapshot.rooms) {
			const nodeId = `${clusterId}:room:${room.id}`;
			const createdAt = room.createdAt ?? "";
			const roomEvents = Array.isArray(room.events) ? room.events : [];
			nodes.push({
				...base,
				nodeId,
				kind: "db-room",
				objectId: room.id,
				displayName: `#${room.name}`,
				roomKind: room.room,
				memberCount: room.members.length,
				lastSeq: room.lastSeq,
				events: projectRoomEvents(roomEvents),
				createdAt,
				lastActivityAt: room.updatedAt ?? roomEvents.at(-1)?.sentAt ?? "",
			});
			for (const member of room.members) {
				// Mains rooms may include a peer whose Team lane is elsewhere. Keep that actual membership edge.
				const memberNodeId = idFor(member.agentId);
				if (!projectedIds.has(memberNodeId)) {
					const peer = mainById.get(member.agentId);
					if (room.room !== "mains" && room.room !== "leader") continue;
					nodes.push({
						...base,
						nodeId: memberNodeId,
						kind: "agent",
						agentId: member.agentId as AgentId,
						displayName: peer?.displayName ?? member.label,
						status: peer?.live ? peer.status : "offline",
						executionMode: mainExecutionMode(peer),
						lifetime: "persistent",
						...(peer?.sessionId ? { sessionId: peer.sessionId as SessionId } : {}),
						createdAt: peer ? new Date(peer.createdAt).toISOString() : "",
						lastActivityAt: peer ? new Date(peer.lastActivity).toISOString() : "",
					});
					projectedIds.add(memberNodeId);
				}
				edges.push({ edgeId: `room:${nodeId}:${member.agentId}`, kind: "room", from: memberNodeId, to: nodeId });
			}
		}
		clusters.push({
			clusterId,
			kind: "team",
			teamId: snapshot.teamKey,
			label: snapshot.label,
			memberCount: nodes.length - start,
		});
	}
	if (query.clusterId === undefined || query.clusterId === UNASSIGNED_CLUSTER_ID) {
		const start = nodes.length;
		for (const main of facts.mains) {
			if (claimed.has(`${main.id}\0${main.sessionId ?? ""}`)) continue;
			const workspaceId = main.cwd ? workspaceIdFor(main.cwd) : undefined;
			if (query.workspaceId !== undefined && workspaceId !== query.workspaceId) continue;
			nodes.push({
				nodeId: `main:${main.id}:${main.sessionId ?? ""}`,
				clusterId: UNASSIGNED_CLUSTER_ID,
				kind: "agent",
				agentId: main.id as AgentId,
				displayName: main.displayName,
				role: "unknown",
				status: main.live ? main.status : "offline",
				executionMode: mainExecutionMode(main),
				lifetime: "persistent",
				...(workspaceId ? { workspaceId, workspaceName: facts.workspaceNames.get(workspaceId) } : {}),
				...(main.sessionId ? { sessionId: main.sessionId as SessionId } : {}),
				...(main.activity ? { activity: main.activity } : {}),
				createdAt: new Date(main.createdAt).toISOString(),
				lastActivityAt: new Date(main.lastActivity).toISOString(),
			});
		}
		if (nodes.length > start)
			clusters.push({ clusterId: UNASSIGNED_CLUSTER_ID, kind: "unassigned", memberCount: nodes.length - start });
	}
	const truncated = nodes.length > 2000;
	const kept = truncated ? nodes.slice(0, 2000) : nodes;
	const ids = new Set(kept.map(node => node.nodeId));
	const counts = new Map<string, number>();
	for (const node of kept) counts.set(node.clusterId, (counts.get(node.clusterId) ?? 0) + 1);
	return {
		generatedAt: facts.generatedAt.toISOString(),
		...(facts.version === undefined ? {} : { version: facts.version }),
		nodes: kept,
		edges: edges.filter(edge => ids.has(edge.from) && ids.has(edge.to)),
		clusters: clusters.map(cluster => ({ ...cluster, memberCount: counts.get(cluster.clusterId) ?? 0 })),
		gaps: [],
		...(truncated ? { truncated: true } : {}),
	};
}
