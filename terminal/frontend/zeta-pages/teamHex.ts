/**
 * Pure, deterministic hexagonal layout and bounded message-arc derivation for
 * the Team graph. No React or DOM imports: the page and unit tests share it.
 *
 * Positions are derived from clusters and the owner/spawn tree membership.
 * Ordering uses stable node keys so polling the same graph version never
 * reshuffles nodes. Room event bodies are never read or returned here.
 */
import type {
  TeamAgentNode,
  TeamGraphNode,
  TeamGraphReadModel,
  TeamRoomNode,
} from "@linxiraos/pages-contract";
import { isRecord } from "./typeGuards";

/** Bounded node count rendered by the Hex view (the Host may return up to 2000). */
export const TEAM_HEX_MAX_NODES = 160;
/** Recent room events read per room for message arcs. */
export const TEAM_HEX_MAX_ROOM_EVENTS = 16;
/** Total recent room events read across the graph for message arcs. */
export const TEAM_HEX_MAX_EVENTS = 160;
/** Maximum aggregated message arcs returned. */
export const TEAM_HEX_MAX_ARCS = 96;
/** Maximum topology edges rendered by the Hex view. */
export const TEAM_HEX_MAX_EDGES = 320;
/** Maximum distinct recipients considered per explicit event. */
export const TEAM_HEX_MAX_TARGETS = 16;
/** Axial cell radius in SVG pixels. */
export const TEAM_HEX_CELL_SIZE = 46;

export interface TeamHexAxial {
  readonly q: number;
  readonly r: number;
}

export interface TeamHexPoint extends TeamHexAxial {
  readonly x: number;
  readonly y: number;
}

export interface TeamHexNodeLayout {
  /** Normalized topology node; room event bodies are intentionally omitted. */
  readonly node: TeamGraphNode;
  readonly nodeId: string;
  /** Stable node/generation identity key. */
  readonly identity: string;
  readonly clusterId: string;
  readonly clusterIndex: number;
  readonly q: number;
  readonly r: number;
  readonly x: number;
  readonly y: number;
  /** Hex ring radius inside the cluster (0 is the center). */
  readonly ring: number;
}

export interface TeamHexClusterLayout {
  readonly clusterId: string;
  readonly kind: "team" | "unassigned";
  readonly label?: string;
  readonly q: number;
  readonly r: number;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly memberCount: number;
}

export interface TeamHexBounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly width: number;
  readonly height: number;
}

export interface TeamHexLayout {
  readonly nodes: readonly TeamHexNodeLayout[];
  readonly clusters: readonly TeamHexClusterLayout[];
  readonly bounds: TeamHexBounds;
  readonly truncated: boolean;
  readonly nodeById: ReadonlyMap<string, TeamHexNodeLayout>;
}

export interface TeamHexLayoutOptions {
  /** Clamped to `TEAM_HEX_MAX_NODES`. */
  readonly maxNodes?: number;
  readonly cellSize?: number;
}

export interface TeamHexMessageArcOptions extends TeamHexLayoutOptions {
  /** Reuse an already-built layout so arcs only target rendered nodes. */
  readonly layout?: TeamHexLayout;
  readonly maxEventsPerRoom?: number;
  readonly maxEvents?: number;
  readonly maxArcs?: number;
}

export type TeamHexMessageArcKind = "direct" | "room-default";

export interface TeamHexMessageArc {
  /** Keyed by room + source/target node-generation identities. */
  readonly arcId: string;
  readonly kind: TeamHexMessageArcKind;
  readonly sourceNodeId: string;
  readonly sourceIdentity: string;
  readonly targetNodeId: string;
  readonly targetIdentity: string;
  readonly roomNodeId: string;
  readonly roomIdentity: string;
  readonly senderId: string;
  readonly senderName: string;
  /** Present only for an explicit target; absent for the room default. */
  readonly targetAgentId?: string;
  readonly count: number;
  readonly latestSeq: number;
  readonly latestSentAt: string;
}

const HEX_DIRECTIONS: readonly TeamHexAxial[] = [
  { q: 1, r: 0 },
  { q: 1, r: -1 },
  { q: 0, r: -1 },
  { q: -1, r: 0 },
  { q: -1, r: 1 },
  { q: 0, r: 1 },
];

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function clampInteger(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

export function teamHexToPixel(
  q: number,
  r: number,
  size: number = TEAM_HEX_CELL_SIZE,
): { readonly x: number; readonly y: number } {
  const safeQ = Number.isFinite(q) ? q : 0;
  const safeR = Number.isFinite(r) ? r : 0;
  const safeSize = Number.isFinite(size) && size > 0 ? size : TEAM_HEX_CELL_SIZE;
  return {
    x: safeSize * Math.sqrt(3) * (safeQ + safeR / 2),
    y: safeSize * 1.5 * safeR,
  };
}

/** Stable identity for layout, selection and message-arc keys. */
export function teamHexIdentity(node: TeamGraphNode): string {
  if (node.kind === "agent" || node.kind === "subagent") {
    const generation = node.worker?.generation;
    if (typeof generation === "number" && Number.isFinite(generation)) {
      return `${node.nodeId}#g${generation}`;
    }
  }
  return node.nodeId;
}

function normalizeNode(raw: unknown): TeamGraphNode | undefined {
  if (!isRecord(raw)) return undefined;
  const nodeId = asString(raw.nodeId).trim();
  if (!nodeId) return undefined;
  const clusterId = asString(raw.clusterId).trim() || "unassigned";
  const displayName = asString(raw.displayName).trim() || nodeId;
  const parentNodeId = asString(raw.parentNodeId).trim();
  const workspaceId = asString(raw.workspaceId);
  const workspaceName = asString(raw.workspaceName);
  const createdAt = asString(raw.createdAt);
  const lastActivityAt = asString(raw.lastActivityAt);
  const base = {
    nodeId,
    clusterId,
    displayName,
    ...(parentNodeId ? { parentNodeId } : {}),
    ...(workspaceId ? { workspaceId: workspaceId as NonNullable<TeamGraphNode["workspaceId"]> } : {}),
    ...(workspaceName ? { workspaceName } : {}),
    createdAt,
    lastActivityAt,
  };
  if (raw.kind === "db-room") {
    const objectId = asString(raw.objectId);
    const memberCount =
      typeof raw.memberCount === "number" && Number.isFinite(raw.memberCount)
        ? Math.max(0, Math.trunc(raw.memberCount))
        : undefined;
    const lastSeq =
      typeof raw.lastSeq === "number" && Number.isFinite(raw.lastSeq)
        ? Math.max(0, Math.trunc(raw.lastSeq))
        : undefined;
    const roomKind =
      raw.roomKind === "team" || raw.roomKind === "mains" || raw.roomKind === "leader"
        ? raw.roomKind
        : undefined;
    const room: TeamRoomNode = {
      ...base,
      kind: "db-room",
      ...(objectId ? { objectId } : {}),
      ...(roomKind ? { roomKind } : {}),
      ...(memberCount === undefined ? {} : { memberCount }),
      ...(lastSeq === undefined ? {} : { lastSeq }),
      // Events carry bodies; topology layout never copies them.
    };
    return room;
  }
  const kind = raw.kind === "subagent" ? "subagent" : "agent";
  const agentId = asString(raw.agentId).trim() || nodeId;
  const sessionId = asString(raw.sessionId);
  const role = raw.role === "owner" || raw.role === "worker" || raw.role === "unknown" ? raw.role : "unknown";
  const status =
    raw.status === "running" ||
    raw.status === "idle" ||
    raw.status === "parked" ||
    raw.status === "aborted" ||
    raw.status === "offline"
      ? raw.status
      : "offline";
  const executionMode =
    raw.executionMode === "team" ||
    raw.executionMode === "vibe" ||
    raw.executionMode === "normal" ||
    raw.executionMode === "unknown"
      ? raw.executionMode
      : "unknown";
  const lifetime = raw.lifetime === "ephemeral" ? "ephemeral" : "persistent";
  const assignment = asString(raw.assignment);
  const activity = asString(raw.activity);
  let worker: TeamAgentNode["worker"];
  if (isRecord(raw.worker)) {
    const workerRole = asString(raw.worker.role);
    const workerLifecycle =
      raw.worker.lifecycle === "resident" || raw.worker.lifecycle === "ephemeral"
        ? raw.worker.lifecycle
        : undefined;
    const workerCli = raw.worker.cli === "fast" || raw.worker.cli === "good" ? raw.worker.cli : undefined;
    const workerModel = asString(raw.worker.model);
    const workerThinking = asString(raw.worker.thinking);
    const workerPersonaId = asString(raw.worker.personaId);
    const workerGeneration =
      typeof raw.worker.generation === "number" && Number.isFinite(raw.worker.generation)
        ? Math.trunc(raw.worker.generation)
        : undefined;
    const workerQueued =
      typeof raw.worker.queued === "number" && Number.isFinite(raw.worker.queued)
        ? Math.max(0, Math.trunc(raw.worker.queued))
        : undefined;
    worker = {
      ...(workerRole ? { role: workerRole } : {}),
      ...(workerGeneration === undefined ? {} : { generation: workerGeneration }),
      ...(workerLifecycle ? { lifecycle: workerLifecycle } : {}),
      ...(workerCli ? { cli: workerCli } : {}),
      ...(workerModel ? { model: workerModel } : {}),
      ...(workerThinking ? { thinking: workerThinking } : {}),
      ...(workerPersonaId ? { personaId: workerPersonaId } : {}),
      ...(workerQueued === undefined ? {} : { queued: workerQueued }),
    };
  }
  const agent: TeamAgentNode = {
    ...base,
    kind,
    agentId: agentId as TeamAgentNode["agentId"],
    ...(sessionId ? { sessionId: sessionId as NonNullable<TeamAgentNode["sessionId"]> } : {}),
    role,
    status,
    executionMode,
    lifetime,
    ...(assignment ? { assignment } : {}),
    ...(activity ? { activity } : {}),
    ...(worker ? { worker } : {}),
  };
  return agent;
}

function isRoomNode(node: TeamGraphNode): node is TeamRoomNode {
  return node.kind === "db-room";
}

function compareNodeStable(left: TeamGraphNode, right: TeamGraphNode): number {
  return (
    compareText(left.clusterId, right.clusterId) ||
    compareText(left.createdAt, right.createdAt) ||
    compareText(left.displayName, right.displayName) ||
    compareText(left.nodeId, right.nodeId) ||
    compareText(teamHexIdentity(left), teamHexIdentity(right))
  );
}

function compareTreeNodes(left: TeamGraphNode, right: TeamGraphNode): number {
  return (
    compareText(left.createdAt, right.createdAt) ||
    compareText(left.displayName, right.displayName) ||
    compareText(left.nodeId, right.nodeId) ||
    compareText(teamHexIdentity(left), teamHexIdentity(right))
  );
}

function hexRing(radius: number): TeamHexAxial[] {
  if (radius <= 0) return [{ q: 0, r: 0 }];
  const cells: TeamHexAxial[] = [];
  // Start at the ring corner (-radius, radius) and walk the six sides.
  let q = -radius;
  let r = radius;
  for (let side = 0; side < 6; side += 1) {
    const direction = HEX_DIRECTIONS[side]!;
    for (let step = 0; step < radius; step += 1) {
      cells.push({ q, r });
      q += direction.q;
      r += direction.r;
    }
  }
  return cells;
}

function compareClusters(left: ClusterDescriptor, right: ClusterDescriptor): number {
  return (
    (left.kind === "team" ? 0 : 1) - (right.kind === "team" ? 0 : 1) ||
    compareText(left.clusterId, right.clusterId)
  );
}

interface ClusterDescriptor {
  readonly clusterId: string;
  readonly kind: "team" | "unassigned";
  readonly label?: string;
  readonly teamId?: string;
}

interface PlacedNode {
  readonly node: TeamGraphNode;
  readonly q: number;
  readonly r: number;
  readonly ring: number;
}

function readClusterDescriptors(graph: Record<string, unknown>): Map<string, ClusterDescriptor> {
  const descriptors = new Map<string, ClusterDescriptor>();
  const rawClusters = Array.isArray(graph.clusters) ? graph.clusters : [];
  for (const raw of rawClusters) {
    if (!isRecord(raw)) continue;
    const clusterId = asString(raw.clusterId).trim();
    if (!clusterId || descriptors.has(clusterId)) continue;
    const kind = raw.kind === "team" ? "team" : "unassigned";
    const label = asString(raw.label).trim();
    const teamId = asString(raw.teamId).trim();
    descriptors.set(clusterId, {
      clusterId,
      kind,
      ...(label ? { label } : {}),
      ...(teamId ? { teamId } : {}),
    });
  }
  return descriptors;
}

function buildParentMap(
  nodes: readonly TeamGraphNode[],
  rawEdges: readonly unknown[],
  edgeScanLimit: number,
): Map<string, string> {
  const byId = new Map(nodes.map(node => [node.nodeId, node]));
  const parentByChild = new Map<string, string>();
  for (const node of nodes) {
    if (isRoomNode(node) || node.parentNodeId === undefined) continue;
    const parent = byId.get(node.parentNodeId);
    if (parent === undefined || parent.nodeId === node.nodeId || isRoomNode(parent)) continue;
    parentByChild.set(node.nodeId, parent.nodeId);
  }
  let scanned = 0;
  for (const raw of rawEdges) {
    if (scanned >= edgeScanLimit) break;
    scanned += 1;
    if (!isRecord(raw) || raw.kind !== "spawn") continue;
    const from = asString(raw.from);
    const to = asString(raw.to);
    if (!from || !to || from === to || parentByChild.has(to)) continue;
    const fromNode = byId.get(from);
    const toNode = byId.get(to);
    if (fromNode === undefined || toNode === undefined || isRoomNode(fromNode) || isRoomNode(toNode)) continue;
    parentByChild.set(to, from);
  }
  return parentByChild;
}

function placeClusterNodes(clusterNodes: readonly TeamGraphNode[], rawEdges: readonly unknown[]): PlacedNode[] {
  const agents = clusterNodes.filter((node): node is TeamAgentNode => !isRoomNode(node));
  const rooms = clusterNodes.filter(isRoomNode).sort(compareTreeNodes);
  const nodeById = new Map(clusterNodes.map(node => [node.nodeId, node]));
  const edgeScanLimit = Math.max(clusterNodes.length * 16, 256);
  const parentByChild = buildParentMap(clusterNodes, rawEdges, edgeScanLimit);
  const childrenByParent = new Map<string, TeamGraphNode[]>();
  for (const node of agents) {
    const parentId = parentByChild.get(node.nodeId);
    if (parentId === undefined || parentId === node.nodeId || !nodeById.has(parentId)) continue;
    const list = childrenByParent.get(parentId);
    if (list === undefined) childrenByParent.set(parentId, [node]);
    else list.push(node);
  }
  for (const children of childrenByParent.values()) children.sort(compareTreeNodes);

  const sortedAgents = [...agents].sort((left, right) => {
    const leftOwner = left.role === "owner";
    const rightOwner = right.role === "owner";
    if (leftOwner !== rightOwner) return Number(rightOwner) - Number(leftOwner);
    const leftMain = left.kind === "agent";
    const rightMain = right.kind === "agent";
    if (leftMain !== rightMain) return Number(rightMain) - Number(leftMain);
    return compareTreeNodes(left, right);
  });

  const orderedAgents: Array<{ readonly node: TeamGraphNode; readonly depth: number }> = [];
  const visited = new Set<string>();
  const visit = (start: TeamGraphNode, startDepth: number): void => {
    const queue: Array<{ readonly node: TeamGraphNode; readonly depth: number }> = [
      { node: start, depth: startDepth },
    ];
    visited.add(start.nodeId);
    let cursor = 0;
    while (cursor < queue.length) {
      const current = queue[cursor]!;
      cursor += 1;
      orderedAgents.push(current);
      const children = childrenByParent.get(current.node.nodeId) ?? [];
      for (const child of children) {
        if (visited.has(child.nodeId)) continue;
        visited.add(child.nodeId);
        queue.push({ node: child, depth: current.depth + 1 });
      }
    }
  };

  if (sortedAgents.length > 0) {
    visit(sortedAgents[0]!, 0);
    for (const agent of sortedAgents) {
      if (!visited.has(agent.nodeId)) visit(agent, 1);
    }
  }

  const placed: PlacedNode[] = [];
  let cursor = { ring: 0, slot: 0 };
  const placeAt = (node: TeamGraphNode, minRing: number): PlacedNode => {
    const requestedRing = Math.max(0, minRing);
    if (cursor.ring < requestedRing) cursor = { ring: requestedRing, slot: 0 };
    if (cursor.slot >= 6 * cursor.ring) cursor = { ring: cursor.ring + 1, slot: 0 };
    const ring = cursor.ring;
    const cells = hexRing(ring);
    const cell = cells[cursor.slot] ?? cells[cells.length - 1]!;
    cursor = { ring, slot: cursor.slot + 1 };
    const result: PlacedNode = { node, q: cell.q, r: cell.r, ring };
    placed.push(result);
    return result;
  };

  let maxAgentRing = 0;
  if (orderedAgents.length > 0) {
    const anchor = orderedAgents[0]!;
    placed.push({ node: anchor.node, q: 0, r: 0, ring: 0 });
    cursor = { ring: 0, slot: 1 };
    for (const entry of orderedAgents.slice(1)) {
      const minRing = entry.depth <= 1 ? 1 : 2;
      const result = placeAt(entry.node, minRing);
      if (result.ring > maxAgentRing) maxAgentRing = result.ring;
    }
    const roomStartRing = maxAgentRing + 1;
    for (const room of rooms) {
      placeAt(room, roomStartRing);
    }
  } else if (rooms.length > 0) {
    placed.push({ node: rooms[0]!, q: 0, r: 0, ring: 0 });
    cursor = { ring: 0, slot: 1 };
    for (const room of rooms.slice(1)) {
      placeAt(room, 1);
    }
  }
  return placed;
}

export function buildTeamHexLayout(
  graph: TeamGraphReadModel,
  options: TeamHexLayoutOptions = {},
): TeamHexLayout {
  const rawGraph: Record<string, unknown> = isRecord(graph) ? graph : {};
  const safeOptions: TeamHexLayoutOptions = isRecord(options) ? options : {};
  const maxNodes = clampInteger(safeOptions.maxNodes, TEAM_HEX_MAX_NODES, 1, TEAM_HEX_MAX_NODES);
  const cellSize = clampInteger(safeOptions.cellSize, TEAM_HEX_CELL_SIZE, 12, 200);
  const descriptors = readClusterDescriptors(rawGraph);
  const rawNodes = Array.isArray(rawGraph.nodes) ? rawGraph.nodes : [];
  const rawEdges = Array.isArray(rawGraph.edges) ? rawGraph.edges : [];
  const scanLimit = Math.max(maxNodes * 8, 256);
  const seen = new Set<string>();
  const validNodes: TeamGraphNode[] = [];
  let scanned = 0;
  for (const raw of rawNodes) {
    if (scanned >= scanLimit) break;
    scanned += 1;
    const node = normalizeNode(raw);
    if (node === undefined || seen.has(node.nodeId)) continue;
    seen.add(node.nodeId);
    if (!descriptors.has(node.clusterId)) {
      descriptors.set(node.clusterId, {
        clusterId: node.clusterId,
        kind: node.clusterId.startsWith("team:") ? "team" : "unassigned",
      });
    }
    validNodes.push(node);
  }
  const clusters = [...descriptors.values()].sort(compareClusters);
  const clusterIndexById = new Map(clusters.map((cluster, index) => [cluster.clusterId, index]));
  const sortedNodes = [...validNodes].sort((left, right) => {
    const leftCluster = clusterIndexById.get(left.clusterId) ?? Number.MAX_SAFE_INTEGER;
    const rightCluster = clusterIndexById.get(right.clusterId) ?? Number.MAX_SAFE_INTEGER;
    return leftCluster - rightCluster || compareNodeStable(left, right);
  });
  const kept = sortedNodes.slice(0, maxNodes);
  const truncated =
    rawGraph.truncated === true || rawNodes.length > kept.length || scanned < rawNodes.length;
  const keptByCluster = new Map<string, TeamGraphNode[]>();
  for (const node of kept) {
    const list = keptByCluster.get(node.clusterId);
    if (list === undefined) keptByCluster.set(node.clusterId, [node]);
    else list.push(node);
  }

  const localClusters: Array<{
    readonly descriptor: ClusterDescriptor;
    readonly placed: readonly PlacedNode[];
    readonly radius: number;
  }> = [];
  let maxRadius = 0;
  for (const descriptor of clusters) {
    const clusterNodes = keptByCluster.get(descriptor.clusterId);
    if (clusterNodes === undefined || clusterNodes.length === 0) continue;
    const placed = placeClusterNodes(clusterNodes, rawEdges);
    const radius = placed.reduce((max, item) => Math.max(max, item.ring), 0);
    if (radius > maxRadius) maxRadius = radius;
    localClusters.push({ descriptor, placed, radius });
  }

  const spacing = 2 * maxRadius + 2;
  const layoutNodes: TeamHexNodeLayout[] = [];
  const layoutClusters: TeamHexClusterLayout[] = [];
  for (let index = 0; index < localClusters.length; index += 1) {
    const entry = localClusters[index]!;
    const row = Math.floor(index / 3);
    const column = index % 3;
    const offsetQ = column * spacing;
    const offsetR = row * spacing;
    const center = teamHexToPixel(offsetQ, offsetR, cellSize);
    layoutClusters.push({
      clusterId: entry.descriptor.clusterId,
      kind: entry.descriptor.kind,
      ...(entry.descriptor.label === undefined ? {} : { label: entry.descriptor.label }),
      q: offsetQ,
      r: offsetR,
      x: center.x,
      y: center.y,
      radius: entry.radius,
      memberCount: entry.placed.length,
    });
    for (const item of entry.placed) {
      const q = offsetQ + item.q;
      const r = offsetR + item.r;
      const point = teamHexToPixel(q, r, cellSize);
      layoutNodes.push({
        node: item.node,
        nodeId: item.node.nodeId,
        identity: teamHexIdentity(item.node),
        clusterId: item.node.clusterId,
        clusterIndex: index,
        q,
        r,
        x: point.x,
        y: point.y,
        ring: item.ring,
      });
    }
  }

  const nodeById = new Map(layoutNodes.map(node => [node.nodeId, node]));
  if (layoutNodes.length === 0) {
    return {
      nodes: layoutNodes,
      clusters: layoutClusters,
      bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 },
      truncated,
      nodeById,
    };
  }
  const margin = cellSize * 1.15;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const node of layoutNodes) {
    minX = Math.min(minX, node.x - margin);
    minY = Math.min(minY, node.y - margin);
    maxX = Math.max(maxX, node.x + margin);
    maxY = Math.max(maxY, node.y + margin);
  }
  const bounds: TeamHexBounds = {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX,
    height: maxY - minY,
  };
  return { nodes: layoutNodes, clusters: layoutClusters, bounds, truncated, nodeById };
}

function readMessageRecipients(event: Record<string, unknown>): {
  readonly explicit: boolean;
  readonly targets: readonly string[];
} {
  const rawTargets = Array.isArray(event.targets) && event.targets.length > 0 ? event.targets : undefined;
  const rawMentions = Array.isArray(event.mentions) && event.mentions.length > 0 ? event.mentions : undefined;
  const source = rawTargets ?? rawMentions;
  if (source === undefined) return { explicit: false, targets: [] };
  const targets: string[] = [];
  const seen = new Set<string>();
  for (const value of source) {
    if (typeof value !== "string" || value === "" || seen.has(value)) continue;
    seen.add(value);
    targets.push(value);
    if (targets.length >= TEAM_HEX_MAX_TARGETS) break;
  }
  return { explicit: true, targets };
}

function isLayout(value: unknown): value is TeamHexLayout {
  return isRecord(value) && Array.isArray(value.nodes) && Array.isArray(value.clusters);
}

function clusterLookup(layout: TeamHexLayout): {
  readonly agentById: (clusterId: string, agentId: string) => TeamHexNodeLayout | undefined;
  readonly byNodeId: (clusterId: string, nodeId: string) => TeamHexNodeLayout | undefined;
} {
  const agentsByCluster = new Map<string, Map<string, TeamHexNodeLayout>>();
  const nodeByCluster = new Map<string, Map<string, TeamHexNodeLayout>>();
  for (const item of layout.nodes) {
    let nodeMap = nodeByCluster.get(item.clusterId);
    if (nodeMap === undefined) {
      nodeMap = new Map();
      nodeByCluster.set(item.clusterId, nodeMap);
    }
    if (!nodeMap.has(item.nodeId)) nodeMap.set(item.nodeId, item);
    if (isRoomNode(item.node)) continue;
    let agentMap = agentsByCluster.get(item.clusterId);
    if (agentMap === undefined) {
      agentMap = new Map();
      agentsByCluster.set(item.clusterId, agentMap);
    }
    if (!agentMap.has(item.node.agentId)) agentMap.set(item.node.agentId, item);
  }
  return {
    agentById: (clusterId, agentId) => agentsByCluster.get(clusterId)?.get(agentId),
    byNodeId: (clusterId, nodeId) => nodeByCluster.get(clusterId)?.get(nodeId),
  };
}

export function deriveTeamMessageArcs(
  graph: TeamGraphReadModel,
  layoutOrOptions?: TeamHexLayout | TeamHexMessageArcOptions,
): TeamHexMessageArc[] {
  const options: TeamHexMessageArcOptions = isLayout(layoutOrOptions) ? {} : (isRecord(layoutOrOptions) ? layoutOrOptions : {});
  const layout = isLayout(layoutOrOptions)
    ? layoutOrOptions
    : options.layout ?? buildTeamHexLayout(graph, options);
  if (layout.nodes.length === 0) return [];
  const maxEventsPerRoom = clampInteger(
    options.maxEventsPerRoom,
    TEAM_HEX_MAX_ROOM_EVENTS,
    1,
    TEAM_HEX_MAX_ROOM_EVENTS,
  );
  const maxEvents = clampInteger(options.maxEvents, TEAM_HEX_MAX_EVENTS, 1, TEAM_HEX_MAX_EVENTS);
  const maxArcs = clampInteger(options.maxArcs, TEAM_HEX_MAX_ARCS, 1, TEAM_HEX_MAX_ARCS);
  const rawGraph: Record<string, unknown> = isRecord(graph) ? graph : {};
  const rawNodes = Array.isArray(rawGraph.nodes) ? rawGraph.nodes : [];
  const neededRoomIds = new Set(
    layout.nodes.filter(item => isRoomNode(item.node)).map(item => item.nodeId),
  );
  const rawById = new Map<string, Record<string, unknown>>();
  const rawScanLimit = Math.max(TEAM_HEX_MAX_NODES * 8, 256);
  let scannedRawNodes = 0;
  for (const raw of rawNodes) {
    if (scannedRawNodes >= rawScanLimit || rawById.size >= neededRoomIds.size) break;
    scannedRawNodes += 1;
    if (!isRecord(raw)) continue;
    const nodeId = asString(raw.nodeId).trim();
    if (nodeId && neededRoomIds.has(nodeId) && !rawById.has(nodeId)) rawById.set(nodeId, raw);
  }
  const lookup = clusterLookup(layout);
  const arcsById = new Map<string, TeamHexMessageArc>();
  let remainingEvents = maxEvents;

  for (const room of layout.nodes) {
    if (!isRoomNode(room.node) || remainingEvents <= 0) continue;
    const rawRoom = rawById.get(room.nodeId);
    if (rawRoom === undefined || !Array.isArray(rawRoom.events) || rawRoom.events.length === 0) continue;
    const tail = rawRoom.events.slice(Math.max(0, rawRoom.events.length - maxEventsPerRoom));
    for (const rawEvent of tail) {
      if (remainingEvents <= 0) break;
      if (!isRecord(rawEvent)) continue;
      remainingEvents -= 1;
      const senderId = asString(rawEvent.senderId);
      if (!senderId) continue;
      const sender =
        lookup.agentById(room.clusterId, senderId) ?? lookup.byNodeId(room.clusterId, senderId);
      if (sender === undefined) continue;
      const seq =
        typeof rawEvent.seq === "number" && Number.isFinite(rawEvent.seq) ? Math.trunc(rawEvent.seq) : 0;
      const sentAt = asString(rawEvent.sentAt);
      const senderName = asString(rawEvent.senderName) || sender.node.displayName;
      const recipients = readMessageRecipients(rawEvent);

      const pushArc = (
        kind: TeamHexMessageArcKind,
        target: TeamHexNodeLayout,
        targetAgentId?: string,
      ): void => {
        const arcId = `${kind}:${room.identity}:${sender.identity}->${target.identity}`;
        const existing = arcsById.get(arcId);
        if (existing !== undefined) {
          const latest =
            seq > existing.latestSeq || (seq === existing.latestSeq && compareText(sentAt, existing.latestSentAt) > 0);
          arcsById.set(arcId, {
            ...existing,
            count: existing.count + 1,
            ...(latest ? { latestSeq: seq, latestSentAt: sentAt, senderId, senderName } : {}),
            ...(targetAgentId === undefined ? {} : { targetAgentId }),
          });
          return;
        }
        arcsById.set(arcId, {
          arcId,
          kind,
          sourceNodeId: sender.nodeId,
          sourceIdentity: sender.identity,
          targetNodeId: target.nodeId,
          targetIdentity: target.identity,
          roomNodeId: room.nodeId,
          roomIdentity: room.identity,
          senderId,
          senderName,
          ...(targetAgentId === undefined ? {} : { targetAgentId }),
          count: 1,
          latestSeq: seq,
          latestSentAt: sentAt,
        });
      };

      if (!recipients.explicit) {
        pushArc("room-default", room);
        continue;
      }
      const resolvedTargets = new Set<string>();
      for (const targetId of recipients.targets) {
        const target =
          lookup.agentById(room.clusterId, targetId) ?? lookup.byNodeId(room.clusterId, targetId);
        if (target === undefined || resolvedTargets.has(target.nodeId)) continue;
        resolvedTargets.add(target.nodeId);
        const targetAgentId = isRoomNode(target.node) ? undefined : target.node.agentId;
        pushArc("direct", target, targetAgentId);
      }
    }
  }

  return [...arcsById.values()]
    .sort((left, right) => right.latestSeq - left.latestSeq || compareText(left.arcId, right.arcId))
    .slice(0, maxArcs);
}

/** Curved SVG path between two layout points; self targets render a small loop. */
export function teamHexArcPath(
  from: { readonly x: number; readonly y: number },
  to: { readonly x: number; readonly y: number },
): string {
  const round = (value: number): string => (Number.isFinite(value) ? value.toFixed(1) : "0");
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  if (length < 1) {
    const x = from.x + 16;
    return `M ${round(from.x)} ${round(from.y - 8)} C ${round(x)} ${round(from.y - 34)} ${round(x + 22)} ${round(from.y + 34)} ${round(from.x)} ${round(from.y + 8)}`;
  }
  const middleX = (from.x + to.x) / 2;
  const middleY = (from.y + to.y) / 2;
  const bend = Math.min(38, length * 0.14);
  const normalX = -dy / length;
  const normalY = dx / length;
  const controlX = middleX + normalX * bend;
  const controlY = middleY + normalY * bend;
  return `M ${round(from.x)} ${round(from.y)} Q ${round(controlX)} ${round(controlY)} ${round(to.x)} ${round(to.y)}`;
}
