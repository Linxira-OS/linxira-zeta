import { describe, expect, test } from "vitest";
import type { TeamAgentNode, TeamGraphReadModel } from "@linxiraos/pages-contract";
import { TEAM_AGENT_PALETTE, teamAgentColorToken } from "../teamColors";
import {
	buildTeamHomeRoster,
	teamHomeOwnerId,
	teamHomeParentSessionId,
	teamHomeRoomMembers,
	teamHomeRunningAgents,
	teamHomeTeamContext,
	teamHomeTeamRoom,
	teamHomeWorkerContext,
	teamHomeWorkerFacts,
} from "../teamHome";
import { teamWorkerIsTeacher } from "../teamGraph";

const t0 = "2026-12-18T00:00:00.000Z";

function graph(): TeamGraphReadModel {
	return {
		generatedAt: t0,
		clusters: [{ clusterId: "team:a", kind: "team", label: "Owner", teamId: "a", memberCount: 6 }],
		gaps: [],
		nodes: [
			{
				nodeId: "main",
				clusterId: "team:a",
				kind: "agent",
				agentId: "Main" as never,
				sessionId: "root-session" as never,
				displayName: "Owner",
				role: "owner",
				status: "running",
				executionMode: "team",
				lifetime: "persistent",
				workspaceId: "ws-a" as never,
				workspaceName: "zeta",
				activity: "coordinating",
				createdAt: t0,
				lastActivityAt: "2026-12-18T00:01:00.000Z",
			},
			{
				nodeId: "worker",
				clusterId: "team:a",
				kind: "subagent",
				parentNodeId: "main",
				agentId: "mygo" as never,
				displayName: "mygo",
				role: "worker",
				status: "running",
				executionMode: "vibe",
				lifetime: "persistent",
				worker: { role: "ui", generation: 2, lifecycle: "resident", cli: "fast", model: "model-a" },
				createdAt: t0,
				lastActivityAt: "2026-12-18T00:02:00.000Z",
			},
			{
				nodeId: "nested",
				clusterId: "team:a",
				kind: "subagent",
				parentNodeId: "worker",
				agentId: "nested-1" as never,
				displayName: "Nested",
				role: "worker",
				status: "idle",
				executionMode: "vibe",
				lifetime: "ephemeral",
				createdAt: t0,
				lastActivityAt: t0,
			},
			{
				nodeId: "leader-room",
				clusterId: "team:a",
				kind: "db-room",
				objectId: "leader_x",
				displayName: "#leader",
				roomKind: "leader",
				memberCount: 3,
				lastSeq: 1,
				createdAt: t0,
				lastActivityAt: t0,
			},
			{
				nodeId: "team-room",
				clusterId: "team:a",
				kind: "db-room",
				objectId: "team_x",
				displayName: "#team",
				roomKind: "team",
				memberCount: 3,
				lastSeq: 2,
				createdAt: t0,
				lastActivityAt: t0,
			},
			{
				nodeId: "mains-room",
				clusterId: "team:a",
				kind: "db-room",
				objectId: "mains_x",
				displayName: "#mains",
				roomKind: "mains",
				memberCount: 1,
				lastSeq: 0,
				createdAt: t0,
				lastActivityAt: t0,
			},
		],
		edges: [
			{ edgeId: "s1", kind: "spawn", from: "main", to: "worker" },
			{ edgeId: "s2", kind: "spawn", from: "worker", to: "nested" },
			{ edgeId: "r1", kind: "room", from: "main", to: "team-room" },
			{ edgeId: "r2", kind: "room", from: "worker", to: "team-room" },
		],
	};
}

describe("Team Home roster", () => {
	test("splits rooms, mains and direct first-level workers without promoting nested agents", () => {
		const roster = buildTeamHomeRoster(graph());
		expect(roster.rooms.map(room => room.roomKind)).toEqual(["team", "mains", "leader"]);
		expect(roster.mains.map(node => node.nodeId)).toEqual(["main"]);
		expect(roster.directWorkers.map(node => node.nodeId)).toEqual(["worker"]);
		expect(roster.nestedAgents.map(node => node.nodeId)).toEqual(["nested"]);
	});

	test("resolves the root session for mains, direct workers and nested descendants", () => {
		const read = graph();
		const byId = new Map(read.nodes.map(node => [node.nodeId, node]));
		expect(teamHomeParentSessionId(read, byId.get("main")! as never)).toBe("root-session");
		expect(teamHomeParentSessionId(read, byId.get("worker")! as never)).toBe("root-session");
		expect(teamHomeParentSessionId(read, byId.get("nested")! as never)).toBe("root-session");
	});

	test("projects room members, running agents, owner identity and the team room", () => {
		const read = graph();
		const teamRoom = teamHomeTeamRoom(read);
		expect(teamRoom?.nodeId).toBe("team-room");
		expect(teamHomeRoomMembers(read, teamRoom!).map(node => node.nodeId)).toEqual(["main", "worker"]);
		expect(teamHomeOwnerId(read, "team:a")).toBe("Main");
		expect(teamHomeRunningAgents(read).map(node => node.nodeId)).toEqual(["worker", "main"]);
	});

	test("surfaces resident, model, thinking, persona and teacher facts without inventing them", () => {
		const read = graph();
		const worker = read.nodes.find(node => node.nodeId === "worker") as TeamAgentNode;
		expect(teamHomeWorkerFacts(worker)).toEqual({
			role: "ui",
			model: "model-a",
			lifecycle: "resident",
			isTeacher: false,
			isResident: true,
			isPersistent: true,
		});
		const teacher: TeamAgentNode = {
			...worker,
			nodeId: "teacher",
			agentId: "teacher-1" as never,
			displayName: "Teacher",
			worker: {
				role: "teacher",
				personaId: "teacher",
				generation: 1,
				lifecycle: "resident",
				cli: "good",
				model: "strong-model",
				thinking: "high",
			},
		};
		expect(teamWorkerIsTeacher(teacher)).toBe(true);
		expect(teamHomeWorkerFacts(teacher)).toEqual({
			role: "teacher",
			personaId: "teacher",
			model: "strong-model",
			thinking: "high",
			lifecycle: "resident",
			isTeacher: true,
			isResident: true,
			isPersistent: true,
		});
		const personaTeacher: TeamAgentNode = {
			...teacher,
			worker: { ...teacher.worker, role: "tutor", personaId: "teacher" },
		};
		expect(teamWorkerIsTeacher(personaTeacher)).toBe(true);
		const ephemeral: TeamAgentNode = {
			...worker,
			lifetime: "ephemeral",
			worker: { role: "ui", lifecycle: "ephemeral" },
		};
		expect(teamHomeWorkerFacts(ephemeral)).toMatchObject({
			lifecycle: "ephemeral",
			isResident: false,
			isPersistent: false,
		});
	});

	test("derives owner workspace/session context for spawn and configure", () => {
		const read = graph();
		expect(teamHomeTeamContext(read)).toEqual({
			workspaceId: "ws-a",
			sessionId: "root-session",
		});
		const worker = read.nodes.find(node => node.nodeId === "worker") as TeamAgentNode;
		expect(teamHomeWorkerContext(read, worker)).toEqual({
			workspaceId: "ws-a",
			sessionId: "root-session",
		});
	});

	test("includes a newly spawned teacher in direct workers and Team room members", () => {
		const read = graph();
		const worker = read.nodes.find(node => node.nodeId === "worker") as TeamAgentNode;
		const teacher: TeamAgentNode = {
			...worker,
			nodeId: "teacher",
			agentId: "teacher-1" as never,
			displayName: "A-Teacher",
			worker: {
				role: "teacher",
				personaId: "teacher",
				lifecycle: "resident",
				model: "strong-model",
				thinking: "high",
			},
		};
		const updated: TeamGraphReadModel = {
			...read,
			nodes: [...read.nodes, teacher],
			edges: [
				...read.edges,
				{ edgeId: "s3", kind: "spawn", from: "main", to: "teacher" },
				{ edgeId: "r3", kind: "room", from: "teacher", to: "team-room" },
			],
		};
		expect(buildTeamHomeRoster(updated).directWorkers.map(node => node.nodeId)).toEqual([
			"teacher",
			"worker",
		]);
		const teamRoom = teamHomeTeamRoom(updated)!;
		expect(teamHomeRoomMembers(updated, teamRoom).map(node => node.nodeId)).toEqual([
			"main",
			"teacher",
			"worker",
		]);
	});

	test("keeps Team Home colour tokens aligned with the shared palette", () => {
		expect(teamAgentColorToken("user")).toBe("user");
		expect(teamAgentColorToken("Main", "Main")).toBe("main");
		const workerToken = teamAgentColorToken("mygo", "Main");
		expect(workerToken).not.toBe("main");
		expect(workerToken).not.toBe("user");
		expect(TEAM_AGENT_PALETTE[workerToken].light).toBeTruthy();
		expect(TEAM_AGENT_PALETTE[workerToken].dark).toBeTruthy();
	});
});
