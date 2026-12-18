import { describe, expect, test } from "bun:test";
import { AgentRegistry } from "../../src/registry/agent-registry";
import { projectActiveTeamHub } from "../../src/vibe/team-hub-data";
import type { VibeOwnerScope, VibeWorkerView } from "../../src/vibe/runtime";
import type { TeamRoomSnapshot } from "../../src/vibe/team-rooms";

const scope: VibeOwnerScope = {
	ownerId: "Main",
	parentSessionId: "parent-session",
	parentSessionFile: "/tmp/parent.jsonl",
};

function worker(id: string, state: VibeWorkerView["state"]): VibeWorkerView {
	return {
		id,
		sessionFile: `/tmp/${id}.jsonl`,
		identity: { role: id.toLowerCase(), generation: 1, lifecycle: "resident" },
		cli: "fast",
		state,
		createdAt: 1,
		lastActivityAt: 2,
		turns: 1,
		queued: 0,
	};
}

function rooms(memberIds: readonly string[]): TeamRoomSnapshot {
	const at = new Date(0).toISOString();
	const base = {
		roomId: "team_room",
		name: "Team",
		createdAt: at,
		updatedAt: at,
		events: [],
		lastSeq: 0,
		unreadBy: {},
	};
	return {
		teamKey: "team-key",
		ownerScope: scope,
		owner: { agentId: "Main", role: "owner", label: "Main" },
		team: {
			...base,
			room: "team",
			members: [
				{ agentId: "Main", role: "owner", label: "Main" },
				...memberIds.map(id => ({ agentId: id, role: "worker" as const, label: id })),
			],
		},
		mains: { ...base, room: "mains", roomId: "mains_room", name: "Mains", members: [] },
	};
}

describe("Team Hub worker status projection", () => {
	test("shows every active Vibe worker as running even when registry refs lag", () => {
		const registry = new AgentRegistry();
		registry.register({ id: "Main", displayName: "Main", kind: "main", status: "idle", session: null });
		registry.register({
			id: "W2",
			displayName: "W2",
			kind: "sub",
			parentId: "Main",
			status: "idle",
			session: null,
			sessionFile: "/tmp/W2.jsonl",
		});
		const snapshot = projectActiveTeamHub(
			rooms(["W1", "W2", "W3"]),
			[
				worker("W1", "running"),
				worker("W2", "running"),
				worker("W3", "starting"),
				worker("W4", "running"),
			],
			registry,
		);
		const workers = snapshot.agents.filter(agent => agent.kind === "worker");
		expect(workers.map(agent => [agent.id, agent.status])).toEqual([
			["W1", "running"],
			["W2", "running"],
			["W3", "running"],
			["W4", "running"],
		]);
	});

	test("keeps idle, parked, aborted, and offline distinctions", () => {
		const registry = new AgentRegistry();
		registry.register({ id: "Main", displayName: "Main", kind: "main", status: "idle", session: null });
		registry.register({
			id: "Idle",
			displayName: "Idle",
			kind: "sub",
			parentId: "Main",
			status: "parked",
			session: null,
			sessionFile: "/tmp/Idle.jsonl",
		});
		const snapshot = projectActiveTeamHub(
			rooms(["Idle", "IdleNoRef", "Dead", "Offline"]),
			[worker("Idle", "idle"), worker("IdleNoRef", "idle"), worker("Dead", "dead")],
			registry,
		);
		const status = new Map(
			snapshot.agents.filter(agent => agent.kind === "worker").map(agent => [agent.id, agent.status]),
		);
		expect(status.get("Idle")).toBe("parked");
		expect(status.get("IdleNoRef")).toBe("idle");
		expect(status.get("Dead")).toBe("aborted");
		expect(status.get("Offline")).toBe("offline");
	});
});
