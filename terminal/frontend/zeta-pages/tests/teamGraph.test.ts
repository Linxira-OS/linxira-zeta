import { describe, expect, test } from "vitest";
import type { TeamGraphReadModel } from "@linxiraos/studio-contract";
import {
	buildTeamLanes,
	filterTeamGraph,
	nodeLifecycle,
	nodeRole,
	teamEdgeCounts,
	teamFilterOptions,
	teamKindCounts,
	teamLifetimeCounts,
	teamProjectOptions,
} from "../teamGraph";

const base = { clusterId: "team:a", createdAt: "2026-11-14T12:00:00Z", lastActivityAt: "2026-11-14T12:00:00Z" };

const graph: TeamGraphReadModel = {
	generatedAt: base.createdAt,
	clusters: [
		{ clusterId: "team:a", kind: "team", label: "Owner", teamId: "a", memberCount: 3 },
		{ clusterId: "unassigned", kind: "unassigned", memberCount: 1 },
	],
	gaps: [],
	nodes: [
		{
			...base,
			nodeId: "owner",
			kind: "agent",
			agentId: "Main" as never,
			displayName: "Owner",
			role: "owner",
			status: "idle",
			executionMode: "team",
			lifetime: "persistent",
			workspaceId: "ws-a" as never,
			workspaceName: "zeta",
		},
		{
			...base,
			nodeId: "worker",
			parentNodeId: "owner",
			kind: "subagent",
			agentId: "ui-1" as never,
			displayName: "UI",
			role: "worker",
			worker: { role: "ui", generation: 1, lifecycle: "resident" },
			status: "parked",
			executionMode: "vibe",
			lifetime: "persistent",
			workspaceId: "ws-a" as never,
		},
		{
			...base,
			nodeId: "room",
			kind: "db-room",
			displayName: "#Team",
			objectId: "team_a",
			roomKind: "team",
			memberCount: 2,
			lastSeq: 1,
			events: [{ seq: 1, sentAt: base.createdAt, senderId: "Main", senderName: "Owner", body: "durable message" }],
		},
		{
			nodeId: "unassigned-main",
			clusterId: "unassigned",
			kind: "agent",
			agentId: "Other" as never,
			displayName: "Other",
			role: "unknown",
			status: "idle",
			executionMode: "normal",
			lifetime: "persistent",
			createdAt: base.createdAt,
			lastActivityAt: base.lastActivityAt,
		},
	],
	edges: [
		{ edgeId: "s", kind: "spawn", from: "owner", to: "worker" },
		{ edgeId: "r1", kind: "room", from: "owner", to: "room" },
		{ edgeId: "r2", kind: "room", from: "worker", to: "room" },
	],
};

describe("Team graph containers and facts", () => {
	test("builds the live source and unassigned lanes without inventing ownership", () => {
		const lanes = buildTeamLanes(graph);
		expect(lanes.map(lane => lane.clusterId)).toEqual(["team:a", "unassigned"]);
		expect(lanes[0]?.label).toBe("Owner");
		expect(lanes[0]?.nodes.map(node => node.nodeId)).toEqual(["owner", "worker", "room"]);
		expect(lanes[0]?.executionMode).toBe("team");
		expect(nodeRole(lanes[0]!.nodes[1]!)).toBe("worker");
		expect(nodeLifecycle(lanes[0]!.nodes[1]!)).toEqual({
			status: "parked",
			executionMode: "vibe",
			lifetime: "persistent",
		});
	});

	test("room focus follows real membership edges", () => {
		const focused = filterTeamGraph(graph, { roomId: "room" });
		expect(focused.nodes.map(node => node.nodeId)).toEqual(["owner", "worker", "room"]);
		expect(focused.edges.map(edge => edge.edgeId)).toEqual(["s", "r1", "r2"]);
		expect(focused.clusters.map(cluster => cluster.clusterId)).toEqual(["team:a"]);
		expect(focused.nodes[2]).toMatchObject({ events: [{ body: "durable message" }] });
	});

	test("counts only the active relation and object kinds", () => {
		expect(teamEdgeCounts(graph.edges)).toEqual({ spawn: 1, room: 2 });
		expect(teamKindCounts(graph.nodes)).toEqual({ agent: 2, subagent: 1, "db-room": 1 });
		expect(teamLifetimeCounts(graph.nodes)).toEqual({ persistent: 3, ephemeral: 0 });
		expect(teamFilterOptions(graph).rooms).toEqual([{ id: "room", label: "#Team", relations: 2 }]);
	});

	test("projects only nodes that name a workspace", () => {
		expect(teamProjectOptions(graph)).toEqual([{ workspaceId: "ws-a", name: "zeta", nodes: 2 }]);
	});
});
