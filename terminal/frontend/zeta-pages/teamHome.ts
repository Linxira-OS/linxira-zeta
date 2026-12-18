/**
 * Pure Team Home roster/helper projections.
 *
 * The active Team graph is the only roster source. This module separates the
 * chat-app contacts into rooms, mains and direct first-level workers (the DM
 * contacts), keeps nested descendants out of the first-level DM set, and
 * resolves the root session used to read a worker's canonical transcript.
 */
import type {
  TeamAgentNode,
  TeamGraphReadModel,
  TeamRoomNode,
} from "@linxiraos/pages-contract";
import { isAgentNode } from "./teamGraph";

export interface TeamHomeRoster {
  /** Team rooms, ordered team → mains → leader, then by display name. */
  readonly rooms: readonly TeamRoomNode[];
  /** Root/main agents, owner first. */
  readonly mains: readonly TeamAgentNode[];
  /** Direct first-level Vibe workers of a main (DM contacts). */
  readonly directWorkers: readonly TeamAgentNode[];
  /** Nested descendants; surfaced in status but not first-level DMs. */
  readonly nestedAgents: readonly TeamAgentNode[];
}

export function teamHomeContactKey(node: Pick<TeamGraphReadModel["nodes"][number], "kind" | "nodeId">): string {
  return `${node.kind}:${node.nodeId}`;
}

const ROOM_RANK: Record<NonNullable<TeamRoomNode["roomKind"]>, number> = {
  team: 0,
  mains: 1,
  leader: 2,
};

function compareAgents(a: TeamAgentNode, b: TeamAgentNode): number {
  const aOwner = a.kind === "agent" && a.role === "owner";
  const bOwner = b.kind === "agent" && b.role === "owner";
  return (
    Number(bOwner) - Number(aOwner) ||
    Number(b.status === "running") - Number(a.status === "running") ||
    a.displayName.localeCompare(b.displayName) ||
    a.nodeId.localeCompare(b.nodeId)
  );
}

function isDirectFirstLevel(node: TeamAgentNode, agentById: ReadonlyMap<string, TeamAgentNode>): boolean {
  if (node.kind !== "subagent") return false;
  if (node.parentNodeId !== undefined) {
    const parent = agentById.get(node.parentNodeId);
    return parent?.kind === "agent";
  }
  return node.role === "worker";
}

/** Split the active Team graph into chat contacts without inventing any member. */
export function buildTeamHomeRoster(graph: TeamGraphReadModel): TeamHomeRoster {
  const agents = graph.nodes.filter(isAgentNode);
  const agentById = new Map(agents.map(agent => [agent.nodeId, agent]));
  const rooms = graph.nodes
    .filter((node): node is TeamRoomNode => node.kind === "db-room")
    .sort(
      (a, b) =>
        (ROOM_RANK[a.roomKind ?? "team"] ?? 9) - (ROOM_RANK[b.roomKind ?? "team"] ?? 9) ||
        a.displayName.localeCompare(b.displayName) ||
        a.nodeId.localeCompare(b.nodeId),
    );
  const mains = agents.filter(agent => agent.kind === "agent").sort(compareAgents);
  const directWorkers = agents.filter(agent => isDirectFirstLevel(agent, agentById)).sort(compareAgents);
  const nestedAgents = agents
    .filter(agent => agent.kind === "subagent" && !isDirectFirstLevel(agent, agentById))
    .sort(compareAgents);
  return { rooms, mains, directWorkers, nestedAgents };
}

/** Agents that are members of one room through real room-membership edges. */
export function teamHomeRoomMembers(graph: TeamGraphReadModel, room: TeamRoomNode): TeamAgentNode[] {
  const memberIds = new Set(
    graph.edges.filter(edge => edge.kind === "room" && edge.to === room.nodeId).map(edge => edge.from),
  );
  return graph.nodes
    .filter((node): node is TeamAgentNode => isAgentNode(node) && memberIds.has(node.nodeId))
    .sort(compareAgents);
}

/**
 * Root session id for an agent conversation.
 *
 * A main owns its own session id. A worker's transcript is read under its
 * parent main's session id with the worker agent id as the subagent segment.
 */
export function teamHomeParentSessionId(
  graph: TeamGraphReadModel,
  agent: TeamAgentNode,
): string | undefined {
  if (agent.kind === "agent") return agent.sessionId;
  const byId = new Map(graph.nodes.map(node => [node.nodeId, node]));
  let cursor: TeamGraphReadModel["nodes"][number] | undefined = agent;
  const seen = new Set<string>();
  while (cursor !== undefined && !seen.has(cursor.nodeId)) {
    seen.add(cursor.nodeId);
    if (cursor.kind === "agent") return cursor.sessionId;
    cursor = cursor.parentNodeId === undefined ? undefined : byId.get(cursor.parentNodeId);
  }
  return undefined;
}

/** Running agents, most recent activity first. */
export function teamHomeRunningAgents(graph: TeamGraphReadModel): TeamAgentNode[] {
  return graph.nodes
    .filter((node): node is TeamAgentNode => isAgentNode(node) && node.status === "running")
    .sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt) || a.displayName.localeCompare(b.displayName));
}

/** The owning main id of a cluster, when one is present; used for palette identity. */
export function teamHomeOwnerId(graph: TeamGraphReadModel, clusterId: string): string | undefined {
  const agents = graph.nodes.filter(
    (node): node is TeamAgentNode => isAgentNode(node) && node.clusterId === clusterId,
  );
  return (
    agents.find(agent => agent.kind === "agent" && agent.role === "owner")?.agentId ??
    agents.find(agent => agent.kind === "agent")?.agentId
  );
}

/** The durable Team room, used for first-level worker DMs via room targeting. */
export function teamHomeTeamRoom(graph: TeamGraphReadModel): TeamRoomNode | undefined {
  return graph.nodes.find(
    (node): node is TeamRoomNode => node.kind === "db-room" && node.roomKind === "team",
  );
}
