/**
 * Pure Team graph helpers shared by the page and its unit test.
 *
 * The read model is already filtered by the Host for workspace/lifetime; this
 * module turns the flat node/edge/cluster arrays into display containers,
 * derives facts, and applies the optional PM/room/repo focus filters without
 * inventing a container, node or edge.
 */
import type {
  TeamAgentNode,
  TeamEdgeKind,
  TeamExecutionMode,
  TeamGraphEdge,
  TeamGraphNode,
  TeamGraphReadModel,
  TeamNodeLifetime,
  TeamNodeStatus,
} from "@linxiraos/pages-contract";

/** Agent/subagent nodes carry an AgentId; path objects do not. */
export function isAgentNode(node: TeamGraphNode): node is TeamAgentNode {
  return node.kind === "agent" || node.kind === "subagent";
}

export interface TeamNodeLifecycle {
  readonly status: TeamNodeStatus;
  readonly executionMode: TeamExecutionMode;
  readonly lifetime: TeamNodeLifetime;
}

/** Lifecycle facts are required on live agent and subagent nodes. */
export function nodeLifecycle(node: TeamGraphNode): TeamNodeLifecycle | undefined {
  if (node.kind === "agent" || node.kind === "subagent") {
    return {
      status: node.status,
      executionMode: node.executionMode,
      lifetime: node.lifetime,
    };
  }
  return undefined;
}

/** Role badge for a live agent or subagent. */
export function nodeRole(node: TeamGraphNode): TeamAgentNode["role"] {
  return node.kind === "agent" || node.kind === "subagent" ? (node.role ?? "unknown") : undefined;
}

/**
 * A teacher worker is a first-class peer identified by the bundled `teacher`
 * role slug and/or persona binding. The Host never hides manager authority in
 * it, so the page shows an ordinary worker badge plus this marker.
 */
export function teamWorkerIsTeacher(node: TeamAgentNode): boolean {
  const role = node.worker?.role?.trim().toLowerCase();
  const persona = node.worker?.personaId?.trim().toLowerCase();
  return role === "teacher" || persona === "teacher";
}

export interface TeamLane {
  readonly clusterId: string;
  readonly kind: "team" | "unassigned";
  /** Team label; absent for the unassigned boundary. */
  readonly label?: string;
  /** Agent nodes first, then subagents by creation time. */
  readonly nodes: readonly TeamGraphNode[];
  readonly edges: readonly TeamGraphEdge[];
  /** The container's agent execution mode, when one agent anchors it. */
  readonly executionMode: TeamExecutionMode;
}

export interface TeamProjectOption {
  readonly workspaceId: string;
  /** Host workspace basename; absent when the inventory did not name it. */
  readonly name?: string;
  readonly nodes: number;
}

/** One selectable room object; `id` is the node id, never a path. */
export interface TeamObjectOption {
  readonly id: string;
  readonly label: string;
  readonly relations: number;
}

export interface TeamFilterOptions {
  readonly rooms: readonly TeamObjectOption[];
}

export interface TeamFocusFilter {
  readonly roomId?: string;
}

/** Group nodes and edges under their container, preserving the Host's order. */
export function buildTeamLanes(graph: TeamGraphReadModel): TeamLane[] {
  const byCluster = new Map<string, TeamGraphNode[]>();
  for (const node of graph.nodes) {
    const list = byCluster.get(node.clusterId);
    if (list === undefined) byCluster.set(node.clusterId, [node]);
    else list.push(node);
  }
  const clusterOfNode = new Map(graph.nodes.map(node => [node.nodeId, node.clusterId]));
  const edgesByCluster = new Map<string, TeamGraphEdge[]>();
  for (const edge of graph.edges) {
    const clusterId = clusterOfNode.get(edge.from) ?? clusterOfNode.get(edge.to);
    if (clusterId === undefined) continue;
    const list = edgesByCluster.get(clusterId);
    if (list === undefined) edgesByCluster.set(clusterId, [edge]);
    else list.push(edge);
  }

  return graph.clusters.map(cluster => {
    const nodeRank = (node: TeamGraphNode): number =>
      node.kind === "agent" ? 0 : node.kind === "subagent" ? 1 : 2;
    const nodes = [...(byCluster.get(cluster.clusterId) ?? [])].sort((a, b) => {
      const aOwner = isAgentNode(a) && a.role === "owner";
      const bOwner = isAgentNode(b) && b.role === "owner";
      return (
        nodeRank(a) - nodeRank(b) ||
        Number(bOwner) - Number(aOwner) ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.displayName.localeCompare(b.displayName) ||
        a.nodeId.localeCompare(b.nodeId)
      );
    });
    const anchor = nodes.find(node => isAgentNode(node) && node.role === "owner") ?? nodes.find(node => isAgentNode(node) && node.kind === "agent");
    return {
      clusterId: cluster.clusterId,
      kind: cluster.kind,
      ...(cluster.label === undefined ? {} : { label: cluster.label }),
      nodes,
      edges: edgesByCluster.get(cluster.clusterId) ?? [],
      executionMode: anchor !== undefined && isAgentNode(anchor) ? anchor.executionMode : "unknown",
    };
  });
}

/** One option per workspace owning a node, labelled without a path. */
export function teamProjectOptions(graph: TeamGraphReadModel): TeamProjectOption[] {
  const options = new Map<string, TeamProjectOption>();
  for (const node of graph.nodes) {
    if (node.workspaceId === undefined) continue;
    const existing = options.get(node.workspaceId);
    if (existing === undefined) {
      options.set(node.workspaceId, {
        workspaceId: node.workspaceId,
        ...(node.workspaceName === undefined ? {} : { name: node.workspaceName }),
        nodes: 1,
      });
    } else {
      options.set(node.workspaceId, { ...existing, nodes: existing.nodes + 1 });
    }
  }
  return [...options.values()].sort((a, b) => (a.name ?? a.workspaceId).localeCompare(b.name ?? b.workspaceId));
}

function objectOptions(graph: TeamGraphReadModel, kind: TeamGraphNode["kind"]): TeamObjectOption[] {
  const options: TeamObjectOption[] = [];
  for (const node of graph.nodes) {
    if (node.kind !== kind) continue;
    options.push({
      id: node.nodeId,
      label: node.displayName,
      relations: graph.edges.filter(edge => edge.from === node.nodeId || edge.to === node.nodeId).length,
    });
  }
  return options.sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
}

/** Room options for the focus filter. */
export function teamFilterOptions(graph: TeamGraphReadModel): TeamFilterOptions {
  return { rooms: objectOptions(graph, "db-room") };
}

/**
 * Focus the graph on one room. Selected nodes are the room plus the peers
 * reachable through real membership edges. Edges survive only when both
 * endpoints survive, and containers keep their real labels.
 */
export function filterTeamGraph(graph: TeamGraphReadModel, filter: TeamFocusFilter): TeamGraphReadModel {
  const nodeById = new Map(graph.nodes.map(node => [node.nodeId, node]));
  const keep = new Set<string>();

  const addEdges = (kind: TeamEdgeKind, direction: "outgoing" | "incoming") => {
    let added = true;
    while (added) {
      added = false;
      for (const edge of graph.edges) {
        if (edge.kind !== kind) continue;
        const source = direction === "outgoing" ? edge.from : edge.to;
        const target = direction === "outgoing" ? edge.to : edge.from;
        if (!keep.has(source) || keep.has(target) || !nodeById.has(source) || !nodeById.has(target)) continue;
        keep.add(target);
        added = true;
      }
    }
  };

  if (filter.roomId !== undefined && nodeById.has(filter.roomId)) {
    keep.add(filter.roomId);
    addEdges("room", "incoming");
  }

  if (keep.size === 0) return graph;

  const nodes = graph.nodes.filter(node => keep.has(node.nodeId));
  const ids = new Set(nodes.map(node => node.nodeId));
  const edges = graph.edges.filter(edge => ids.has(edge.from) && ids.has(edge.to));
  const counts = new Map<string, number>();
  for (const node of nodes) counts.set(node.clusterId, (counts.get(node.clusterId) ?? 0) + 1);
  const clusters = graph.clusters
    .filter(cluster => (counts.get(cluster.clusterId) ?? 0) > 0)
    .map(cluster => ({ ...cluster, memberCount: counts.get(cluster.clusterId) ?? 0 }));

  return {
    ...graph,
    nodes,
    edges,
    clusters,
  };
}

/** Edge totals per kind; a zero count means no producer emitted that relation. */
export function teamEdgeCounts(edges: readonly TeamGraphEdge[]): Record<TeamEdgeKind, number> {
  const counts: Record<TeamEdgeKind, number> = { spawn: 0, room: 0 };
  for (const edge of edges) counts[edge.kind] += 1;
  return counts;
}

/** Lifetime totals over nodes that carry agent lifecycle facts. */
export function teamLifetimeCounts(nodes: readonly TeamGraphNode[]): Record<TeamNodeLifetime, number> {
  const counts: Record<TeamNodeLifetime, number> = { persistent: 0, ephemeral: 0 };
  for (const node of nodes) {
    const lifecycle = nodeLifecycle(node);
    if (lifecycle !== undefined) counts[lifecycle.lifetime] += 1;
  }
  return counts;
}

/** Object-kind totals used by the ownership legend. */
export function teamKindCounts(nodes: readonly TeamGraphNode[]): Record<TeamGraphNode["kind"], number> {
  const counts: Record<TeamGraphNode["kind"], number> = {
    agent: 0,
    subagent: 0,
    "db-room": 0,
  };
  for (const node of nodes) counts[node.kind] += 1;
  return counts;
}
