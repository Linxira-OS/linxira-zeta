/**
 * Agent-centric control graph for `/pages/models`.
 *
 * Unlike the broad provider/kind Blueprint, this projection keeps the graph
 * small and readable: selected model-control layers (scenario → agent/team/vibe
 * target → role → model/fallback) derived from the same read-only snapshot.
 * It is presentation logic only — no second state and no writer.
 */
import { selectorIdentity } from "./modelsBlueprint";
import type {
	ModelControlRole,
	ModelControlScenario,
	ModelControlTarget,
	ModelsControlSnapshot,
} from "./modelsControl";

export type AgentGraphNodeKind = "scenario" | "agent" | "team" | "vibe" | "role" | "model" | "fallback";
export type AgentGraphEdgeTone = "uses" | "selects" | "fallback" | "constraint";

export interface AgentGraphScenarioInfo {
	readonly name: string;
	readonly boundary: ModelControlScenario["boundary"];
	readonly failClosed: boolean;
	readonly allowedAgents: readonly string[];
	readonly appliesToAll: boolean;
}

export interface AgentGraphNode {
	readonly id: string;
	readonly kind: AgentGraphNodeKind;
	readonly label: string;
	readonly detail?: string;
	readonly source?: ModelControlTarget["source"];
	readonly selector?: string;
	readonly role?: string;
	readonly thinkingLevel?: string;
	readonly fallback?: readonly string[];
	readonly scenario?: AgentGraphScenarioInfo;
}

export interface AgentGraphEdge {
	readonly id: string;
	readonly from: string;
	readonly to: string;
	readonly label: string;
	readonly tone: AgentGraphEdgeTone;
}

export interface AgentControlGraph {
	readonly nodes: readonly AgentGraphNode[];
	readonly edges: readonly AgentGraphEdge[];
	readonly truncated: boolean;
}

export interface AgentGraphLayoutNode extends AgentGraphNode {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
	readonly column: number;
}

export interface AgentGraphLayoutEdge extends AgentGraphEdge {
	readonly path: string;
}

export interface AgentControlGraphLayout {
	readonly width: number;
	readonly height: number;
	readonly nodes: readonly AgentGraphLayoutNode[];
	readonly edges: readonly AgentGraphLayoutEdge[];
}

export interface AgentGraphExampleStep {
	readonly nodeId: string;
	readonly kind: AgentGraphNodeKind;
	readonly label: string;
	readonly detail?: string;
}

export interface AgentGraphExample {
	readonly targetId: string;
	readonly steps: readonly AgentGraphExampleStep[];
	readonly rule: "agent" | "role" | "default";
}

export const MAX_AGENT_GRAPH_NODES = 240;
export const MAX_AGENT_GRAPH_EDGES = 360;

const NODE_WIDTH = 216;
const NODE_HEIGHT = 54;
const COLUMN_GAP = 56;
const ROW_GAP = 12;
const PADDING = 24;

const COLUMN_GROUPS: ReadonlyArray<{
	readonly key: string;
	readonly kinds: readonly AgentGraphNodeKind[];
}> = [
	{ key: "scenario", kinds: ["scenario"] },
	{ key: "target", kinds: ["agent", "team", "vibe"] },
	{ key: "role", kinds: ["role"] },
	{ key: "model", kinds: ["model"] },
	{ key: "fallback", kinds: ["fallback"] },
];

function targetNodeId(prefix: "agent" | "team" | "vibe", target: string): string {
	return `${prefix}:${target}`;
}

function modelNodeId(provider: string, id: string): string {
	return `model:${provider}/${id}`;
}

function selectorNodeId(selector: string, scope: string): string {
	const identity = selectorIdentity(selector);
	return identity === undefined
		? `fallback:${scope}:${selector}`
		: modelNodeId(identity.provider, identity.id);
}

function roleNodeId(role: string): string {
	return `role:${role}`;
}

function selectorDetail(selector: string, thinkingLevel?: string): string {
	return thinkingLevel === undefined || thinkingLevel === "" ? selector : `${selector}:${thinkingLevel}`;
}

function roleLabel(role: string): string {
	return role.startsWith("@") ? role : `@${role}`;
}

function scenarioLabel(scenario: ModelControlScenario): string {
	return `${scenario.boundary} · ${scenario.failClosed ? "fail-closed" : "advisory"}`;
}

function scenarioInfo(scenario: ModelControlScenario): AgentGraphScenarioInfo {
	return {
		name: scenario.name,
		boundary: scenario.boundary,
		failClosed: scenario.failClosed,
		allowedAgents: scenario.allowedAgents,
		appliesToAll: scenario.appliesToAll,
	};
}

/**
 * Project the snapshot onto a bounded control graph. Nodes are keyed by their
 * control layer; edges describe actual resolution (override, role, fallback,
 * or scenario constraint). No catalog-wide model list is expanded.
 */
export function buildAgentControlGraph(snapshot: ModelsControlSnapshot): AgentControlGraph {
	const nodes = new Map<string, AgentGraphNode>();
	const edges = new Map<string, AgentGraphEdge>();
	let truncated = false;

	const addNode = (node: AgentGraphNode): void => {
		if (nodes.has(node.id)) return;
		if (nodes.size >= MAX_AGENT_GRAPH_NODES) {
			truncated = true;
			return;
		}
		nodes.set(node.id, node);
	};
	const addEdge = (from: string, to: string, label: string, tone: AgentGraphEdgeTone): void => {
		if (from === to || !nodes.has(from) || !nodes.has(to)) return;
		const id = `${from}->${to}:${label}`;
		if (edges.has(id)) return;
		if (edges.size >= MAX_AGENT_GRAPH_EDGES) {
			truncated = true;
			return;
		}
		edges.set(id, { id, from, to, label, tone });
	};

	const ensureModel = (provider: string, id: string, name?: string): string | undefined => {
		const nodeId = modelNodeId(provider, id);
		addNode({
			id: nodeId,
			kind: "model",
			label: name ?? `${provider}/${id}`,
			detail: `${provider}/${id}`,
		});
		return nodes.has(nodeId) ? nodeId : undefined;
	};
	const ensureSelector = (selector: string, scope: string): string | undefined => {
		const identity = selectorIdentity(selector);
		if (identity !== undefined) return ensureModel(identity.provider, identity.id);
		const nodeId = selectorNodeId(selector, scope);
		addNode({
			id: nodeId,
			kind: "fallback",
			label: selector,
			detail: "selector",
		});
		return nodes.has(nodeId) ? nodeId : undefined;
	};
	const roleRecords = new Map(snapshot.roles.map(role => [role.role, role]));
	const ensureRole = (
		roleId: string,
		inferred?: { readonly provider: string; readonly id: string; readonly source: ModelControlTarget["source"] },
	): string | undefined => {
		const id = roleNodeId(roleId);
		const existing = nodes.get(id);
		if (existing !== undefined) return id;
		const record: ModelControlRole | undefined = roleRecords.get(roleId);
		addNode({
			id,
			kind: "role",
			label: roleLabel(roleId),
			detail: record?.resolved
				? `${record.resolved.provider}/${record.resolved.id}`
				: (record?.selector ?? (inferred === undefined ? "default" : `${inferred.provider}/${inferred.id}`)),
			...(record?.source === undefined && inferred === undefined ? {} : { source: record?.source ?? inferred?.source }),
			...(record?.selector === null || record?.selector === undefined ? {} : { selector: record.selector }),
			role: roleId,
			...(record?.thinkingLevel === undefined ? {} : { thinkingLevel: record.thinkingLevel }),
			...(record?.fallback === undefined ? {} : { fallback: record.fallback }),
		});
		const node = nodes.get(id);
		if (node === undefined) return undefined;
		if (record?.resolved !== undefined) {
			const modelId = ensureModel(record.resolved.provider, record.resolved.id, record.resolved.name);
			if (modelId !== undefined) addEdge(id, modelId, "resolves", "selects");
		}
		if (record !== undefined) {
			for (const entry of record.fallback) {
				const target = ensureSelector(entry, `role:${roleId}`);
				if (target !== undefined) addEdge(id, target, "fallback", "fallback");
			}
		}
		return id;
	};

	for (const role of snapshot.roles) ensureRole(role.role);

	const addTarget = (target: ModelControlTarget, kind: "agent" | "team" | "vibe"): void => {
		const id = targetNodeId(kind, target.target);
		addNode({
			id,
			kind,
			label: target.target,
			detail: selectorDetail(target.selector, target.thinkingLevel),
			source: target.source,
			selector: target.selector,
			role: target.role,
			...(target.thinkingLevel === undefined ? {} : { thinkingLevel: target.thinkingLevel }),
			...(target.fallback.length === 0 ? {} : { fallback: target.fallback }),
		});
		const roleId = ensureRole(
			target.role,
			target.source !== "agent" && target.resolved !== undefined
				? {
						provider: target.resolved.provider,
						id: target.resolved.id,
						source: target.source,
					}
				: undefined,
		);
		if (roleId !== undefined) addEdge(id, roleId, "uses", "uses");

		if (target.resolved !== undefined) {
			const modelId = ensureModel(target.resolved.provider, target.resolved.id, target.resolved.name);
			if (modelId !== undefined) {
				if (target.source === "agent") addEdge(id, modelId, "override", "selects");
				else if (roleId !== undefined) addEdge(roleId, modelId, "resolves", "selects");
				else addEdge(id, modelId, "selects", "selects");
			}
		}
		for (const entry of target.fallback) {
			const fallbackId = ensureSelector(entry, kind);
			if (fallbackId !== undefined) addEdge(id, fallbackId, "fallback", "fallback");
		}
	};

	for (const target of snapshot.agents) addTarget(target, "agent");
	for (const target of snapshot.teamTargets) addTarget(target, "team");
	for (const target of snapshot.vibeTargets) addTarget(target, "vibe");

	const targetNodes = [...nodes.values()].filter(
		node => node.kind === "agent" || node.kind === "team" || node.kind === "vibe",
	);
	for (const scenario of snapshot.scenarios) {
		const id = `scenario:${scenario.name}`;
		addNode({
			id,
			kind: "scenario",
			label: scenario.name,
			detail: `${scenarioLabel(scenario)} · ${scenario.targets.length} targets`,
			scenario: scenarioInfo(scenario),
		});
		if (!nodes.has(id)) continue;
		const allowed = new Set(scenario.allowedAgents.map(agent => agent.toLowerCase()));
		for (const target of targetNodes) {
			if (scenario.appliesToAll || allowed.has(target.label.toLowerCase())) {
				addEdge(id, target.id, "constrains", "constraint");
			}
		}
	}

	const resultNodes = [...nodes.values()];
	const nodeIds = new Set(resultNodes.map(node => node.id));
	const resultEdges = [...edges.values()].filter(edge => nodeIds.has(edge.from) && nodeIds.has(edge.to));
	return { nodes: resultNodes, edges: resultEdges, truncated };
}

interface ExampleBestPath {
	readonly nodes: readonly AgentGraphNode[];
	readonly endsInModel: boolean;
	readonly endsInFallback: boolean;
}

function findExamplePath(graph: AgentControlGraph, startId: string): readonly AgentGraphNode[] | undefined {
	const byId = new Map(graph.nodes.map(node => [node.id, node]));
	const outgoing = new Map<string, AgentGraphEdge[]>();
	for (const edge of graph.edges) {
		const list = outgoing.get(edge.from) ?? [];
		list.push(edge);
		outgoing.set(edge.from, list);
	}
	const tonePriority: Record<AgentGraphEdgeTone, number> = {
		uses: 0,
		selects: 1,
		constraint: 2,
		fallback: 3,
	};
	let best: ExampleBestPath | undefined;
	const visit = (path: readonly AgentGraphNode[], seen: ReadonlySet<string>): void => {
		const current = path[path.length - 1];
		if (current === undefined) return;
		if (path.length > 1) {
			const endsInModel = current.kind === "model";
			const endsInFallback = current.kind === "fallback";
			const better =
				best === undefined ||
				(endsInModel && !best.endsInModel) ||
				(endsInModel === best.endsInModel && endsInFallback && !best.endsInFallback) ||
				(endsInModel === best.endsInModel &&
					endsInFallback === best.endsInFallback &&
					path.length > best.nodes.length);
			if (better) best = { nodes: [...path], endsInModel, endsInFallback };
		}
		if (path.length >= 5) return;
		const nextEdges = [...(outgoing.get(current.id) ?? [])].sort(
			(left, right) => tonePriority[left.tone] - tonePriority[right.tone] || left.label.localeCompare(right.label),
		);
		for (const edge of nextEdges) {
			if (seen.has(edge.to)) continue;
			const next = byId.get(edge.to);
			if (next === undefined) continue;
			const nextSeen = new Set(seen);
			nextSeen.add(edge.to);
			visit([...path, next], nextSeen);
		}
	};
	const start = byId.get(startId);
	if (start !== undefined) visit([start], new Set([start.id]));
	return best?.nodes;
}

/**
 * Pick one actual target chain as the inspector's example. Prefer a path that
 * reaches a resolved model, then a fallback, then a role-only chain.
 */
export function buildAgentGraphExample(graph: AgentControlGraph): AgentGraphExample | undefined {
	const targets = graph.nodes.filter(
		node => node.kind === "agent" || node.kind === "team" || node.kind === "vibe",
	);
	const ordered = [...targets].sort((left, right) => {
		const kindRank = (kind: AgentGraphNodeKind): number => (kind === "agent" ? 0 : kind === "team" ? 1 : 2);
		return kindRank(left.kind) - kindRank(right.kind) || left.label.localeCompare(right.label);
	});
	let best: { target: AgentGraphNode; path: readonly AgentGraphNode[] } | undefined;
	let bestScore = -1;
	for (const target of ordered) {
		const path = findExamplePath(graph, target.id);
		if (path === undefined || path.length < 2) continue;
		const last = path[path.length - 1]!;
		const score = (last.kind === "model" ? 3 : last.kind === "fallback" ? 2 : 1) * 10 + path.length;
		if (score > bestScore) {
			bestScore = score;
			best = { target, path };
		}
	}
	if (best === undefined) return undefined;
	return {
		targetId: best.target.id,
		steps: best.path.map(node => ({
			nodeId: node.id,
			kind: node.kind,
			label: node.label,
			...(node.detail === undefined ? {} : { detail: node.detail }),
		})),
		rule: best.target.source ?? "default",
	};
}

/** Deterministic layered layout; the renderer draws exactly these nodes/edges. */
export function layoutAgentControlGraph(graph: AgentControlGraph): AgentControlGraphLayout {
	const activeColumns = COLUMN_GROUPS.filter(group =>
		graph.nodes.some(node => group.kinds.includes(node.kind)),
	);
	const kindToColumn = new Map<AgentGraphNodeKind, number>();
	for (const [column, group] of activeColumns.entries()) {
		for (const kind of group.kinds) kindToColumn.set(kind, column);
	}
	const positioned: AgentGraphLayoutNode[] = [];
	const byId = new Map<string, AgentGraphLayoutNode>();
	let maxRows = 0;
	for (const [column, group] of activeColumns.entries()) {
		const entries = graph.nodes
			.filter(node => group.kinds.includes(node.kind))
			.sort((left, right) => group.kinds.indexOf(left.kind) - group.kinds.indexOf(right.kind) || left.label.localeCompare(right.label));
		maxRows = Math.max(maxRows, entries.length);
		for (const [row, node] of entries.entries()) {
			const positionedNode: AgentGraphLayoutNode = {
				...node,
				x: PADDING + column * (NODE_WIDTH + COLUMN_GAP),
				y: PADDING + row * (NODE_HEIGHT + ROW_GAP),
				width: NODE_WIDTH,
				height: NODE_HEIGHT,
				column,
			};
			positioned.push(positionedNode);
			byId.set(node.id, positionedNode);
		}
	}
	const positionedEdges: AgentGraphLayoutEdge[] = [];
	for (const edge of graph.edges) {
		const from = byId.get(edge.from);
		const to = byId.get(edge.to);
		if (from === undefined || to === undefined) continue;
		const forward = to.column >= from.column;
		const x1 = forward ? from.x + from.width : from.x;
		const x2 = forward ? to.x : to.x + to.width;
		const y1 = from.y + from.height / 2;
		const y2 = to.y + to.height / 2;
		const bend = Math.max(28, Math.abs(x2 - x1) / 2);
		const fromCenter = from.column === to.column;
		const path = fromCenter
			? `M ${from.x + from.width} ${y1} C ${from.x + from.width + 36} ${y1}, ${to.x - 36} ${y2}, ${to.x} ${y2}`
			: `M ${x1} ${y1} C ${x1 + (forward ? bend : -bend)} ${y1}, ${x2 - (forward ? bend : -bend)} ${y2}, ${x2} ${y2}`;
		positionedEdges.push({ ...edge, path });
	}
	const columns = Math.max(1, activeColumns.length);
	const rows = Math.max(1, maxRows);
	return {
		width: PADDING * 2 + columns * NODE_WIDTH + (columns - 1) * COLUMN_GAP,
		height: PADDING * 2 + rows * NODE_HEIGHT + (rows - 1) * ROW_GAP,
		nodes: positioned,
		edges: positionedEdges,
	};
}
