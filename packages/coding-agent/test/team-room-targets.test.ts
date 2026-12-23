/**
 * Internal Team-room post targets:
 *
 * - a post without explicit targets keeps the room default (the main);
 * - an explicit first-level target list is the exact delivery set;
 * - unknown or nested ids are rejected, never silently dropped;
 * - a mains post without targets still follows the peers-room policy.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils";
import { AgentRegistry } from "../src/registry/agent-registry";
import { RoomService } from "../src/rooms/service";
import { resetRoomRuntimeForTests } from "../src/rooms/transport";
import {
	ensureTeam,
	history,
	listTeamSnapshots,
	post,
	syncMains,
	syncMembers,
	type TeamRoomOwner,
} from "../src/vibe/team-rooms";
import { teamOps } from "../src/server/pages-host/ops/team";

let tempDir: TempDir;
let previousRoomsDb: string | undefined;
let sequence = 0;
let owner: TeamRoomOwner;
let mainId = "";
let workerA = "";
let workerB = "";
let nested = "";
let peerMain = "";
const registered: string[] = [];

function register(id: string, kind: "main" | "sub", parentId?: string): void {
	AgentRegistry.global().register({
		id,
		displayName: id,
		kind,
		...(parentId ? { parentId } : {}),
		status: "idle",
		session: null,
	});
	registered.push(id);
}

beforeEach(() => {
	sequence += 1;
	tempDir = TempDir.createSync("@pi-team-room-targets-");
	previousRoomsDb = process.env.ZETA_ROOMS_DB;
	process.env.ZETA_ROOMS_DB = path.join(tempDir.path(), "rooms.db");
	RoomService.resetGlobalForTests();
	resetRoomRuntimeForTests();
	mainId = `Main-${sequence}`;
	workerA = `WorkerA-${sequence}`;
	workerB = `WorkerB-${sequence}`;
	nested = `Nested-${sequence}`;
	peerMain = `Peer-${sequence}`;
	register(mainId, "main");
	register(workerA, "sub", mainId);
	register(workerB, "sub", mainId);
	register(nested, "sub", workerA);
	register(peerMain, "main");
	owner = {
		ownerId: mainId,
		parentSessionId: `parent-${sequence}`,
		parentSessionFile: path.join(tempDir.path(), `parent-${sequence}.jsonl`),
	};
	ensureTeam(owner);
	syncMembers(owner, [
		{ id: workerA, parentId: mainId },
		{ id: workerB, parentId: mainId },
	]);
});

afterEach(() => {
	for (const id of registered.splice(0)) AgentRegistry.global().unregister(id);
	RoomService.resetGlobalForTests();
	resetRoomRuntimeForTests();
	if (previousRoomsDb === undefined) delete process.env.ZETA_ROOMS_DB;
	else process.env.ZETA_ROOMS_DB = previousRoomsDb;
	tempDir.removeSync();
});

describe("internal Team room targets", () => {
	test("a default post still reaches the main", async () => {
		const result = await post(owner, workerA, "worker update");
		expect(result.deliveries.map(item => item.agentId)).toEqual([mainId]);
		expect(result.event.metadata).toBeUndefined();
		expect(history(owner).events.at(-1)?.body).toBe("worker update");
	});

	test("explicit targets are the exact delivery set", async () => {
		const result = await post(owner, mainId, "worker only", "team", [workerA]);
		expect(result.deliveries.map(item => item.agentId)).toEqual([workerA]);
		expect(result.deliveries.map(item => item.agentId)).not.toContain(workerB);
		expect(result.event.metadata).toEqual({ targets: [workerA] });
	});

	test("multiple explicit targets deliver to each selected member only", async () => {
		const result = await post(owner, mainId, "both", "team", [workerA, workerB]);
		expect(result.deliveries.map(item => item.agentId).sort()).toEqual([workerA, workerB].sort());
		expect(result.deliveries.map(item => item.agentId)).not.toContain(mainId);
	});

	test("rejects a non-member or nested target instead of guessing", async () => {
		await expect(post(owner, mainId, "nested", "team", [nested])).rejects.toThrow(/not a member/);
		await expect(post(owner, mainId, "ghost", "team", ["ghost"])).rejects.toThrow(/not a member/);
		expect(history(owner).lastSeq).toBe(0);
	});

	test("routes a worker @mention directly to the mentioned worker", async () => {
		const result = await post(owner, workerA, `@${workerB} please review the patch`);
		expect(result.deliveries.map(item => item.agentId)).toEqual([workerB]);
		expect(result.deliveries.map(item => item.agentId)).not.toContain(mainId);
		expect(result.event.metadata).toEqual({ targets: [workerB] });
	});

	test("routes a main mention to the main only", async () => {
		const mainMention = await post(owner, workerA, `@${mainId} decision needed`);
		expect(mainMention.deliveries.map(item => item.agentId)).toEqual([mainId]);
	});

	test("routes multiple mentioned workers to each in one post", async () => {
		const both = await post(owner, mainId, `@${workerA} @${workerB} sync`);
		expect(both.deliveries.map(item => item.agentId).sort()).toEqual([workerA, workerB].sort());
	});

	test("an unmentioned worker post still defaults to the main", async () => {
		const result = await post(owner, workerA, "status update without mentions");
		expect(result.deliveries.map(item => item.agentId)).toEqual([mainId]);
	});

	test("mains keeps peer policy by default", async () => {
		syncMains(owner, [peerMain]);
		const result = await post(owner, mainId, "peers", "mains");
		expect(result.deliveries.map(item => item.agentId)).toEqual([peerMain]);
	});

	test("mains honours an explicit main target", async () => {
		syncMains(owner, [peerMain]);
		const result = await post(owner, mainId, "peer only", "mains", [peerMain]);
		expect(result.deliveries.map(item => item.agentId)).toEqual([peerMain]);
	});

	test("syncMembers preserves a worker's homeSessionId when a later sync omits sessionId", () => {
		const first = syncMembers(owner, [{ id: workerA, parentId: mainId, sessionId: "worker-session-1" }]);
		expect(first.team.members.find(member => member.agentId === workerA)?.homeSessionId).toBe("worker-session-1");

		const second = syncMembers(owner, [{ id: workerA, parentId: mainId }]);
		expect(second.team.members.find(member => member.agentId === workerA)?.homeSessionId).toBe("worker-session-1");

		const updated = syncMembers(owner, [{ id: workerA, parentId: mainId, sessionId: "worker-session-2" }]);
		expect(updated.team.members.find(member => member.agentId === workerA)?.homeSessionId).toBe("worker-session-2");
	});

	test("the pages host route resolves the active room and forwards targets", async () => {
		const active = listTeamSnapshots().find(team => team.ownerScope.ownerId === mainId);
		if (!active) throw new Error("expected an active Team");
		const handler = teamOps.commands?.["team.room.post"];
		if (!handler) throw new Error("team.room.post is not registered");
		const result = await handler(
			{ roomId: active.team.roomId, body: "through the page route", targets: [workerA] },
			{} as never,
		);
		expect(result).toMatchObject({ seq: expect.any(Number) });
		expect(history(owner).events.at(-1)?.metadata).toEqual({ targets: [workerA] });
	});
});
