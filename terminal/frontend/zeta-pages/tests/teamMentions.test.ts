/**
 * Browser member completion mirrors the TSP first-level rule: the owner main
 * and direct Vibe workers only. Nested workers and external IM chats never
 * enter the list, and the post command keeps targets optional.
 */
import { describe, expect, test } from "vitest";
import type { TeamGraphReadModel, TeamRoomNode } from "@linxiraos/pages-contract";
import {
	applyTeamMention,
	filterTeamMentionMembers,
	teamMentionTrigger,
	teamRoomMentionMembers,
	teamRoomPostInput,
} from "../teamMentions";

const base = {
	clusterId: "team:a",
	createdAt: "2026-12-04T09:30:00Z",
	lastActivityAt: "2026-12-04T09:30:00Z",
};

const graph: TeamGraphReadModel = {
	generatedAt: base.createdAt,
	clusters: [{ clusterId: "team:a", kind: "team", label: "Owner", teamId: "a", memberCount: 3 }],
	gaps: [],
	nodes: [
		{
			...base,
			nodeId: "owner",
			kind: "agent",
			agentId: "Main" as never,
			displayName: "Main",
			role: "owner",
			status: "idle",
			executionMode: "team",
			lifetime: "persistent",
		},
		{
			...base,
			nodeId: "worker-a",
			kind: "subagent",
			agentId: "WorkerA" as never,
			displayName: "Worker A",
			parentNodeId: "owner",
			role: "worker",
			status: "idle",
			executionMode: "vibe",
			lifetime: "persistent",
		},
		{
			...base,
			nodeId: "worker-b",
			kind: "subagent",
			agentId: "WorkerB" as never,
			displayName: "Worker B",
			parentNodeId: "owner",
			role: "worker",
			status: "idle",
			executionMode: "vibe",
			lifetime: "persistent",
		},
		{
			...base,
			nodeId: "nested",
			kind: "subagent",
			agentId: "Nested" as never,
			displayName: "Nested",
			parentNodeId: "worker-a",
			role: "worker",
			status: "idle",
			executionMode: "vibe",
			lifetime: "ephemeral",
		},
		{
			...base,
			nodeId: "worker-c",
			kind: "subagent",
			agentId: "WorkerC" as never,
			displayName: "Worker C",
			parentNodeId: "owner",
			role: "worker",
			status: "idle",
			executionMode: "vibe",
			lifetime: "persistent",
		},
		{
			...base,
			nodeId: "peer",
			kind: "agent",
			agentId: "Peer" as never,
			displayName: "Peer",
			role: "unknown",
			status: "idle",
			executionMode: "unknown",
			lifetime: "persistent",
		},
	],
	edges: [
		{ edgeId: "s-a", kind: "spawn", from: "owner", to: "worker-a" },
		{ edgeId: "s-b", kind: "spawn", from: "owner", to: "worker-b" },
		{ edgeId: "s-c", kind: "spawn", from: "owner", to: "worker-c" },
		{ edgeId: "s-nested", kind: "spawn", from: "worker-a", to: "nested" },
		{ edgeId: "r-owner", kind: "room", from: "owner", to: "room-team" },
		{ edgeId: "r-a", kind: "room", from: "worker-a", to: "room-team" },
		{ edgeId: "r-b", kind: "room", from: "worker-b", to: "room-team" },
		{ edgeId: "r-nested", kind: "room", from: "nested", to: "room-team" },
		{ edgeId: "m-owner", kind: "room", from: "owner", to: "room-mains" },
		{ edgeId: "m-peer", kind: "room", from: "peer", to: "room-mains" },
		{ edgeId: "l-owner", kind: "room", from: "owner", to: "room-leader" },
		{ edgeId: "l-peer", kind: "room", from: "peer", to: "room-leader" },
	],
};

const teamRoom: TeamRoomNode = {
	...base,
	nodeId: "room-team",
	kind: "db-room",
	displayName: "#team",
	objectId: "team_a",
	roomKind: "team",
	memberCount: 3,
};

const mainsRoom: TeamRoomNode = {
	...base,
	nodeId: "room-mains",
	kind: "db-room",
	displayName: "#mains",
	objectId: "mains_a",
	roomKind: "mains",
	memberCount: 2,
};

const leaderRoom: TeamRoomNode = {
	...base,
	nodeId: "room-leader",
	kind: "db-room",
	displayName: "#Leader",
	objectId: "leader_a",
	roomKind: "leader",
	memberCount: 2,
};

describe("browser Team room member completion", () => {
	test("lists the main and direct workers only", () => {
		const members = teamRoomMentionMembers(graph, teamRoom);
		expect(members.map(member => [member.agentId, member.role])).toEqual([
			["Main", "main"],
			["WorkerA", "worker"],
			["WorkerB", "worker"],
		]);
		expect(members.map(member => member.agentId)).not.toContain("Nested");
		expect(teamRoomMentionMembers(graph, mainsRoom).map(member => member.agentId)).toEqual(["Main", "Peer"]);
		expect(teamRoomMentionMembers(graph, leaderRoom).map(member => member.agentId)).toEqual(["Main", "Peer"]);
	});

	test("filters by label and durable id", () => {
		const members = teamRoomMentionMembers(graph, teamRoom);
		expect(filterTeamMentionMembers(members, "worker").map(member => member.agentId)).toEqual([
			"WorkerA",
			"WorkerB",
		]);
		expect(filterTeamMentionMembers(members, "MAIN").map(member => member.agentId)).toEqual(["Main"]);
		expect(filterTeamMentionMembers(members, "missing")).toEqual([]);
	});

	test("opens, replaces and closes the @ token", () => {
		expect(teamMentionTrigger("hello @Wor", 10)).toEqual({ start: 6, query: "Wor" });
		expect(teamMentionTrigger("hello @", 7)).toEqual({ start: 6, query: "" });
		expect(teamMentionTrigger("mail me@host", 12)).toBeUndefined();
		const members = teamRoomMentionMembers(graph, teamRoom);
		expect(applyTeamMention("hello @Wor", 10, members[1]!).value).toBe("hello @Worker A ");
	});

	test("builds the team.room.post input with optional explicit targets and scope ids", () => {
		expect(teamRoomPostInput(teamRoom, "  hello  ", [])).toEqual({ roomId: "team_a", body: "hello" });
		expect(teamRoomPostInput(teamRoom, "hello", ["Main", "WorkerA"])).toEqual({
			roomId: "team_a",
			body: "hello",
			targets: ["Main", "WorkerA"],
		});
		expect(teamRoomPostInput(leaderRoom, "hello", ["Main", "Peer"])).toEqual({
			roomId: "leader_a",
			body: "hello",
			targets: ["Main", "Peer"],
		});
		const scopedRoom: TeamRoomNode = { ...teamRoom, workspaceId: "ws-a" as never };
		expect(teamRoomPostInput(scopedRoom, "hello", ["WorkerA"], { sessionId: "session-a" as never })).toEqual({
			roomId: "team_a",
			body: "hello",
			targets: ["WorkerA"],
			workspaceId: "ws-a",
			sessionId: "session-a",
		});
	});
});
