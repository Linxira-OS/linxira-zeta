import { describe, expect, test } from "vitest";
import type { TeamGraphNode, TeamGraphReadModel } from "@linxiraos/pages-contract";
import {
	TEAM_HEX_MAX_ARCS,
	TEAM_HEX_MAX_NODES,
	TEAM_HEX_MAX_ROOM_EVENTS,
	buildTeamHexLayout,
	deriveTeamMessageArcs,
	teamHexIdentity,
} from "../teamHex";

const base = {
	clusterId: "team:a",
	createdAt: "2026-12-20T10:00:00Z",
	lastActivityAt: "2026-12-20T10:00:00Z",
};

function agent(nodeId: string, extra: Record<string, unknown> = {}): TeamGraphNode {
	return {
		...base,
		nodeId,
		kind: "subagent",
		agentId: nodeId,
		displayName: nodeId,
		role: "worker",
		status: "idle",
		executionMode: "vibe",
		lifetime: "persistent",
		...extra,
	} as TeamGraphNode;
}

function room(nodeId: string, events: readonly unknown[] = []): TeamGraphNode {
	return {
		...base,
		nodeId,
		kind: "db-room",
		displayName: `#${nodeId}`,
		roomKind: "team",
		memberCount: 2,
		lastSeq: events.length,
		events,
	} as TeamGraphNode;
}

function graphFixture(events: readonly unknown[] = []): TeamGraphReadModel {
	return {
		generatedAt: base.createdAt,
		gaps: [],
		clusters: [
			{ clusterId: "team:a", kind: "team", teamId: "a", label: "Owner", memberCount: 5 },
			{ clusterId: "unassigned", kind: "unassigned", memberCount: 1 },
		],
		nodes: [
			agent("owner", { kind: "agent", role: "owner", displayName: "Owner" }),
			agent("worker", { parentNodeId: "owner", displayName: "Worker", worker: { generation: 1 } }),
			agent("nested", { parentNodeId: "worker", displayName: "Nested" }),
			room("room", events),
			agent("solo", { clusterId: "unassigned", kind: "agent", role: "unknown", displayName: "Solo" }),
		],
		edges: [
			{ edgeId: "spawn:w", kind: "spawn", from: "owner", to: "worker" },
			{ edgeId: "spawn:n", kind: "spawn", from: "worker", to: "nested" },
			{ edgeId: "room:o", kind: "room", from: "owner", to: "room" },
		],
	};
}

const explicitGraph: TeamGraphReadModel = {
	generatedAt: base.createdAt,
	gaps: [],
	clusters: [{ clusterId: "team:a", kind: "team", teamId: "a", label: "Owner", memberCount: 4 }],
	nodes: [
		agent("owner", { kind: "agent", role: "owner", displayName: "Owner" }),
		agent("worker-a", { parentNodeId: "owner", displayName: "Worker A", worker: { generation: 1 } }),
		agent("worker-b", { parentNodeId: "owner", displayName: "Worker B", worker: { generation: 1 } }),
		room("room", [
			{ seq: 1, sentAt: base.createdAt, senderId: "owner", senderName: "Owner", body: "TOP SECRET BODY", targets: ["worker-a", "worker-b"] },
			{ seq: 2, sentAt: base.createdAt, senderId: "worker-a", senderName: "Worker A", body: "ANOTHER SECRET" },
			{ seq: 3, sentAt: base.createdAt, senderId: "worker-a", senderName: "Worker A", body: "GHOST SECRET", targets: ["ghost"] },
		]),
	],
	edges: [],
};

describe("Team hex layout", () => {
	test("places the owner at center, direct workers inside, nested and rooms outside", () => {
		const layout = buildTeamHexLayout(graphFixture());
		const byId = layout.nodeById;
		const owner = byId.get("owner");
		const worker = byId.get("worker");
		const nested = byId.get("nested");
		const teamRoom = byId.get("room");
		expect(owner).toMatchObject({ q: 0, r: 0, ring: 0 });
		expect(worker?.ring).toBe(1);
		expect(nested?.ring).toBeGreaterThanOrEqual(2);
		expect(teamRoom?.ring).toBeGreaterThan(nested?.ring ?? 0);
		expect(layout.truncated).toBe(false);
		expect(layout.clusters.map(cluster => cluster.clusterId)).toEqual(["team:a", "unassigned"]);
		const coordinates = layout.nodes.map(node => `${node.q}:${node.r}`);
		expect(new Set(coordinates).size).toBe(layout.nodes.length);
		for (const node of layout.nodes) {
			expect(Number.isFinite(node.q)).toBe(true);
			expect(Number.isFinite(node.r)).toBe(true);
			expect(Number.isFinite(node.x)).toBe(true);
			expect(Number.isFinite(node.y)).toBe(true);
		}
		expect(byId.get("solo")?.clusterIndex).toBe(1);
	});

	test("is deterministic across shuffled input and repeated polling", () => {
		const first = graphFixture();
		const shuffled: TeamGraphReadModel = {
			...first,
			clusters: [...first.clusters].reverse(),
			nodes: [...first.nodes].reverse(),
			edges: [...first.edges].reverse(),
		};
		const expected = buildTeamHexLayout(first);
		const actual = buildTeamHexLayout(shuffled);
		expect(actual.nodes.map(node => [node.nodeId, node.q, node.r, node.ring, node.identity])).toEqual(
			expected.nodes.map(node => [node.nodeId, node.q, node.r, node.ring, node.identity]),
		);
		expect(actual.clusters.map(cluster => [cluster.clusterId, cluster.q, cluster.r])).toEqual(
			expected.clusters.map(cluster => [cluster.clusterId, cluster.q, cluster.r]),
		);
		expect(buildTeamHexLayout(first)).toEqual(expected);
	});

	test("bounds oversized graphs and supports a smaller node cap", () => {
		const fanout = Array.from({ length: TEAM_HEX_MAX_NODES * 3 }, (_, index) =>
			agent(`worker-${String(index).padStart(4, "0")}`, { parentNodeId: "owner" }),
		);
		const huge: TeamGraphReadModel = {
			generatedAt: base.createdAt,
			gaps: [],
			clusters: [{ clusterId: "team:a", kind: "team", label: "Owner", memberCount: fanout.length + 1 }],
			nodes: [agent("owner", { kind: "agent", role: "owner" }), ...fanout],
			edges: [],
		};
		const layout = buildTeamHexLayout(huge);
		expect(layout.nodes.length).toBeLessThanOrEqual(TEAM_HEX_MAX_NODES);
		expect(layout.truncated).toBe(true);
		expect(layout.nodes.every(node => Number.isFinite(node.x) && Number.isFinite(node.y))).toBe(true);

		const small = buildTeamHexLayout(graphFixture(), { maxNodes: 2 });
		expect(small.nodes).toHaveLength(2);
		expect(small.truncated).toBe(true);
	});

	test("handles malformed, cyclic and room-event-free inputs without throwing", () => {
		const cyclic: TeamGraphReadModel = {
			generatedAt: base.createdAt,
			gaps: [],
			clusters: [{ clusterId: "team:cycle", kind: "team", label: "Cycle", memberCount: 4 }],
			nodes: [
				agent("a", { clusterId: "team:cycle", parentNodeId: "b" }),
				agent("b", { clusterId: "team:cycle", parentNodeId: "a" }),
				agent("self", { clusterId: "team:cycle", parentNodeId: "self" }),
				room("bad-room", "not-an-array" as never),
				{ nodeId: 42 } as never,
				null as never,
			],
			edges: [
				{ edgeId: "loop", kind: "spawn", from: "a", to: "a" },
				{ edgeId: "cycle", kind: "spawn", from: "a", to: "b" },
				null as never,
			],
		};
		const layout = buildTeamHexLayout(cyclic);
		expect(layout.nodes.map(node => node.nodeId).sort()).toEqual(["a", "b", "bad-room", "self"]);
		expect(layout.nodes.every(node => Number.isFinite(node.x) && Number.isFinite(node.y))).toBe(true);
		expect(layout.truncated).toBe(true);

		const empty = buildTeamHexLayout({ nodes: "nope", edges: {}, clusters: null, gaps: [] } as never);
		expect(empty.nodes).toEqual([]);
		expect(empty.bounds).toEqual({ minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 });
		expect(() => deriveTeamMessageArcs({ nodes: "nope" } as never)).not.toThrow();
	});

	test("normalizes unknown or missing liveness facts to offline", () => {
		const weird = { ...agent("weird"), status: "mystery" } as unknown as TeamGraphNode;
		const missing = { ...agent("missing") } as Record<string, unknown>;
		delete missing.status;
		const graph = {
			...graphFixture(),
			nodes: [weird, missing as unknown as TeamGraphNode],
		} as TeamGraphReadModel;
		const layout = buildTeamHexLayout(graph);
		expect(layout.nodeById.get("weird")?.node).toMatchObject({ status: "offline" });
		expect(layout.nodeById.get("missing")?.node).toMatchObject({ status: "offline" });
	});

	test("never copies room event bodies into layout nodes", () => {
		const layout = buildTeamHexLayout(explicitGraph);
		expect(JSON.stringify(layout.nodes)).not.toContain("TOP SECRET BODY");
	});
});

describe("Team hex message arcs", () => {
	test("explicit targets become direct sender→target arcs without bodies", () => {
		const arcs = deriveTeamMessageArcs(explicitGraph);
		const direct = arcs.filter(arc => arc.kind === "direct");
		expect(direct.map(arc => [arc.sourceNodeId, arc.targetNodeId, arc.targetAgentId])).toEqual([
			["owner", "worker-a", "worker-a"],
			["owner", "worker-b", "worker-b"],
		]);
		expect(direct.every(arc => arc.roomNodeId === "room")).toBe(true);
		expect(JSON.stringify(arcs)).not.toContain("SECRET");
		expect(arcs.some(arc => arc.targetNodeId === "ghost")).toBe(false);
	});

	test("posts without targets produce a room-default arc, never a fabricated recipient", () => {
		const graph: TeamGraphReadModel = {
			...explicitGraph,
			nodes: explicitGraph.nodes.map(node =>
				node.kind === "db-room"
					? {
							...node,
							events: [
								{ seq: 9, sentAt: base.createdAt, senderId: "worker-a", senderName: "Worker A", body: "hello" },
							],
						}
					: node,
			),
		};
		const arcs = deriveTeamMessageArcs(graph);
		expect(arcs).toHaveLength(1);
		expect(arcs[0]).toMatchObject({
			kind: "room-default",
			sourceNodeId: "worker-a",
			targetNodeId: "room",
			roomNodeId: "room",
			latestSeq: 9,
			count: 1,
		});
		expect(arcs[0]).not.toHaveProperty("targetAgentId");
		expect(arcs[0]?.targetNodeId).not.toBe("owner");
	});

	test("unknown explicit targets do not fall back to the room default", () => {
		const graph: TeamGraphReadModel = {
			...explicitGraph,
			nodes: explicitGraph.nodes.map(node =>
				node.kind === "db-room"
					? {
							...node,
							events: [
								{
									seq: 4,
									sentAt: base.createdAt,
									senderId: "worker-a",
									senderName: "Worker A",
									body: "ghost",
									targets: ["missing"],
								},
							],
						}
					: node,
			),
		};
		expect(deriveTeamMessageArcs(graph)).toEqual([]);
	});

	test("mentions act as explicit targets when targets are absent, and targets win", () => {
		const graph = {
			generatedAt: base.createdAt,
			gaps: [],
			clusters: [{ clusterId: "team:a", kind: "team", label: "Owner", memberCount: 4 }],
			nodes: [
				agent("owner", { kind: "agent", role: "owner", displayName: "Owner" }),
				agent("worker-a", { parentNodeId: "owner", displayName: "Worker A", worker: { generation: 1 } }),
				agent("worker-b", { parentNodeId: "owner", displayName: "Worker B", worker: { generation: 1 } }),
				room("room", [
					{ seq: 1, sentAt: base.createdAt, senderId: "owner", senderName: "Owner", body: "a", mentions: ["worker-a"] },
					{
						seq: 2,
						sentAt: base.createdAt,
						senderId: "owner",
						senderName: "Owner",
						body: "b",
						targets: ["worker-b"],
						mentions: ["worker-a"],
					},
				]),
			],
			edges: [],
		} as unknown as TeamGraphReadModel;
		const arcs = deriveTeamMessageArcs(graph);
		const pairs = arcs.map(arc => [arc.latestSeq, arc.targetNodeId]);
		expect(pairs).toContainEqual([1, "worker-a"]);
		expect(pairs).toContainEqual([2, "worker-b"]);
		expect(pairs).not.toContainEqual([2, "worker-a"]);
	});

	test("bounds the recent-event window and arc count", () => {
		const events = Array.from({ length: 40 }, (_, index) => ({
			seq: index + 1,
			sentAt: base.createdAt,
			senderId: "owner",
			senderName: "Owner",
			body: "body",
			targets: ["worker-a"],
		}));
		const graph: TeamGraphReadModel = {
			...explicitGraph,
			nodes: explicitGraph.nodes.map(node => (node.kind === "db-room" ? { ...node, events } : node)),
		};
		const all = deriveTeamMessageArcs(graph);
		expect(all).toHaveLength(1);
		expect(all[0]?.count).toBe(TEAM_HEX_MAX_ROOM_EVENTS);
		expect(all[0]?.latestSeq).toBe(40);
		const windowed = deriveTeamMessageArcs(graph, { maxEventsPerRoom: 3 });
		expect(windowed[0]?.count).toBe(3);
		const manyTargets: TeamGraphReadModel = {
			...graph,
			nodes: graph.nodes.map(node =>
				node.kind === "db-room"
					? {
							...node,
							events: [
								{
									seq: 1,
									sentAt: base.createdAt,
									senderId: "owner",
									senderName: "Owner",
									body: "body",
									targets: ["worker-a", "worker-b"],
								},
							],
						}
					: node,
			),
		};
		expect(deriveTeamMessageArcs(manyTargets, { maxArcs: 1 })).toHaveLength(1);
		expect(TEAM_HEX_MAX_ARCS).toBeGreaterThan(1);
	});

	test("keys identities and arcs by node generation so recycled ids do not merge", () => {
		const graphForGeneration = (generation: number): TeamGraphReadModel => ({
			generatedAt: base.createdAt,
			gaps: [],
			clusters: [{ clusterId: "team:a", kind: "team", teamId: "a", label: "Owner", memberCount: 3 }],
			nodes: [
				agent("owner", { kind: "agent", role: "owner", displayName: "Owner" }),
				agent("worker-a", { parentNodeId: "owner", displayName: "Worker A", worker: { generation } }),
				room("room", [
					{
						seq: 1,
						sentAt: base.createdAt,
						senderId: "owner",
						senderName: "Owner",
						body: "hi",
						targets: ["worker-a"],
					},
				]),
			],
			edges: [],
		});
		const first = graphForGeneration(1);
		const second = graphForGeneration(2);
		const firstWorker = first.nodes.find(node => node.nodeId === "worker-a");
		const secondWorker = second.nodes.find(node => node.nodeId === "worker-a");
		expect(firstWorker && teamHexIdentity(firstWorker)).toContain("#g1");
		expect(secondWorker && teamHexIdentity(secondWorker)).toContain("#g2");
		const firstArc = deriveTeamMessageArcs(first)[0];
		const secondArc = deriveTeamMessageArcs(second)[0];
		expect(firstArc?.arcId).not.toBe(secondArc?.arcId);
		expect(firstArc?.targetIdentity).toContain("#g1");
		expect(secondArc?.targetIdentity).toContain("#g2");
	});

	test("bounds the global event window across rooms", () => {
		const events = Array.from({ length: 5 }, (_, index) => ({
			seq: index + 1,
			sentAt: base.createdAt,
			senderId: "owner",
			senderName: "Owner",
			body: "body",
			targets: ["worker-a"],
		}));
		const graph: TeamGraphReadModel = {
			...graphFixture(),
			nodes: [
				agent("owner", { kind: "agent", role: "owner", displayName: "Owner" }),
				agent("worker-a", { parentNodeId: "owner", displayName: "Worker A" }),
				room("room-a", events),
				room("room-b", events),
			],
		};
		const arcs = deriveTeamMessageArcs(graph, { maxEvents: 2, maxEventsPerRoom: 5 });
		expect(arcs).toHaveLength(1);
		expect(arcs[0]?.roomNodeId).toBe("room-a");
		expect(arcs[0]?.count).toBe(2);
	});
});
