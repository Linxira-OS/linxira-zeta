/**
 * Team page scope (PAGE-1):
 *
 * A Pages conversation context fixes one workspace/owner. `team.graph.get` may
 * only project Teams in that workspace, and `team.room.post` may only target a
 * room whose real workspace/owner matches the context (or the declared target),
 * never an arbitrary roomId under another Team.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { AgentRegistry } from "../src/registry/agent-registry";
import { RoomService } from "../src/rooms/service";
import { resetRoomRuntimeForTests } from "../src/rooms/transport";
import { ensureTeam, history, listTeamSnapshots, type TeamRoomOwner } from "../src/vibe/team-rooms";
import { VibeSessionRegistry } from "../src/vibe/runtime";
import { teamOps } from "../src/server/pages-host/ops/team";
import { workspaceIdFor } from "../src/server/pages-host/ops/workspace-id";

let tempRoot = "";
let previousRoomsDb: string | undefined;
let sequence = 0;
const registered: string[] = [];

function writeSessionFile(file: string, id: string, cwd: string): void {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, `${JSON.stringify({ type: "session", version: 3, id, cwd })}\n`, "utf8");
}

function registerMain(id: string): void {
	AgentRegistry.global().register({ id, displayName: id, kind: "main", status: "idle", session: null });
	registered.push(id);
}

function createTeam(cwd: string, ownerId: string, sessionId: string): TeamRoomOwner {
	const sessionFile = path.join(tempRoot, "sessions", `${sessionId}.jsonl`);
	writeSessionFile(sessionFile, sessionId, cwd);
	registerMain(ownerId);
	const owner: TeamRoomOwner = { ownerId, parentSessionId: sessionId, parentSessionFile: sessionFile };
	ensureTeam(owner);
	return owner;
}

function roomIdFor(owner: TeamRoomOwner, room: "team" | "mains"): string {
	const snapshot = listTeamSnapshots().find(team => team.ownerScope.ownerId === owner.ownerId);
	if (!snapshot) throw new Error(`missing team snapshot for ${owner.ownerId}`);
	return room === "team" ? snapshot.team.roomId : snapshot.mains.roomId;
}

beforeEach(() => {
	sequence += 1;
	tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-team-page-scope-"));
	previousRoomsDb = process.env.ZETA_ROOMS_DB;
	process.env.ZETA_ROOMS_DB = path.join(tempRoot, "rooms.db");
	RoomService.resetGlobalForTests();
	resetRoomRuntimeForTests();
	VibeSessionRegistry.resetGlobalForTests();
});

afterEach(() => {
	for (const id of registered.splice(0)) AgentRegistry.global().unregister(id);
	RoomService.resetGlobalForTests();
	resetRoomRuntimeForTests();
	VibeSessionRegistry.resetGlobalForTests();
	if (previousRoomsDb === undefined) delete process.env.ZETA_ROOMS_DB;
	else process.env.ZETA_ROOMS_DB = previousRoomsDb;
	try {
		fs.rmSync(tempRoot, { recursive: true, force: true });
	} catch {
		// Temp cleanup on Windows is best-effort while SQLite closes.
	}
});

describe("team page workspace/owner scope", () => {
	test("team.graph.get stays inside the context workspace and rejects another workspace filter", async () => {
		const workspaceA = path.join(tempRoot, "ws-a");
		const workspaceB = path.join(tempRoot, "ws-b");
		fs.mkdirSync(workspaceA, { recursive: true });
		fs.mkdirSync(workspaceB, { recursive: true });
		const ownerA = createTeam(workspaceA, `MainA-${sequence}`, `session-a-${sequence}`);
		createTeam(workspaceB, `MainB-${sequence}`, `session-b-${sequence}`);
		const workspaceIdA = workspaceIdFor(workspaceA);
		const workspaceIdB = workspaceIdFor(workspaceB);
		const query = teamOps.queries?.["team.graph.get"];
		if (!query) throw new Error("team.graph.get is not registered");

		const graph = await query({}, { selection: { workspaceId: workspaceIdA, closed: false } } as never);
		const agentIds = graph.nodes.flatMap(node =>
			node.kind === "agent" || node.kind === "subagent" ? [String(node.agentId)] : [],
		);
		expect(agentIds).toContain(ownerA.ownerId);
		expect(agentIds).not.toContain(`MainB-${sequence}`);
		expect(graph.nodes.every(node => node.workspaceId === workspaceIdA)).toBe(true);

		await expect(
			query({ workspaceId: workspaceIdB }, { selection: { workspaceId: workspaceIdA, closed: false } } as never),
		).rejects.toThrow(/does not belong to this conversation context/);
	});

	test("team.room.post validates room workspace and owner against the context target", async () => {
		const workspaceA = path.join(tempRoot, "ws-a");
		const workspaceB = path.join(tempRoot, "ws-b");
		fs.mkdirSync(workspaceA, { recursive: true });
		fs.mkdirSync(workspaceB, { recursive: true });
		const ownerA = createTeam(workspaceA, `MainA-${sequence}`, `session-a-${sequence}`);
		const ownerB = createTeam(workspaceB, `MainB-${sequence}`, `session-b-${sequence}`);
		const workspaceIdA = workspaceIdFor(workspaceA);
		const workspaceIdB = workspaceIdFor(workspaceB);
		const roomA = roomIdFor(ownerA, "team");
		const roomB = roomIdFor(ownerB, "team");
		const command = teamOps.commands?.["team.room.post"];
		if (!command) throw new Error("team.room.post is not registered");

		// A room from workspace B is refused under workspace A's context.
		await expect(
			command({ roomId: roomB, body: "cross workspace" }, {
				selection: { workspaceId: workspaceIdA, closed: false },
			} as never),
		).rejects.toThrow(/selected workspace/);

		// A declared workspace target that does not match the room is refused too.
		await expect(
			command({ roomId: roomB, body: "wrong declared workspace", workspaceId: workspaceIdA }, {} as never),
		).rejects.toThrow(/selected workspace/);

		// A selected session that is not the room's owner is refused.
		await expect(
			command({ roomId: roomA, body: "wrong owner" }, {
				selection: { workspaceId: workspaceIdA, sessionId: `someone-else-${sequence}`, closed: false },
			} as never),
		).rejects.toThrow(/selected owner/);

		// The matching workspace + owner context posts to the real room.
		const result = await command(
			{ roomId: roomA, body: "inside scope", workspaceId: workspaceIdA, sessionId: ownerA.parentSessionId as never },
			{ selection: { workspaceId: workspaceIdA, sessionId: ownerA.parentSessionId, closed: false } } as never,
		);
		expect(result).toMatchObject({ seq: expect.any(Number) });
		expect(history(ownerA).events.at(-1)?.body).toBe("inside scope");
		expect(listTeamSnapshots().find(team => team.ownerScope.ownerId === ownerB.ownerId)).toBeDefined();
		expect(workspaceIdB).not.toBe(workspaceIdA);
	});
});
