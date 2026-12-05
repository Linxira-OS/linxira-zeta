/**
 * Attached Team Hub contracts:
 *
 * - the backend projects its own live Team (rooms + registry facts);
 * - an inactive session returns an explicit reason, not an empty Team;
 * - the attach source reads and posts through the backend and never invents a
 *   local snapshot when the backend says there is no active Team.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils";
import { createAttachedTeamHubSource } from "../src/backend/attach-team-hub";
import { AgentRegistry } from "../src/registry/agent-registry";
import { RoomService } from "../src/rooms/service";
import { resetRoomRuntimeForTests } from "../src/rooms/transport";
import { postBackendTeamRoom, readBackendTeamHub, type TeamHubSession } from "../src/server/web-gateway/team-hub";
import { ensureTeam, post } from "../src/vibe/team-rooms";
import type { ActiveTeamHubSnapshot } from "../src/modes/view-model/overlays/active-team-hub";

const PARENT_SESSION_ID = "attached-parent-session";
let tempDir: TempDir;
let previousRoomsDb: string | undefined;
let ownerId = "";

function sessionOptions(teamOn: boolean, parentSessionFile: string | null): TeamHubSession {
	return {
		getAgentId: () => ownerId,
		getTeamModeState: () => (teamOn ? { enabled: true } : undefined),
		sessionManager: {
			getSessionId: () => PARENT_SESSION_ID,
			getSessionFile: () => parentSessionFile,
		},
	};
}

function ownerScope(parentSessionFile: string | null) {
	return { ownerId, parentSessionId: PARENT_SESSION_ID, parentSessionFile };
}

beforeEach(() => {
	tempDir = TempDir.createSync("@pi-attached-team-hub-");
	previousRoomsDb = process.env.ZETA_ROOMS_DB;
	process.env.ZETA_ROOMS_DB = path.join(tempDir.path(), "rooms.db");
	RoomService.resetGlobalForTests();
	resetRoomRuntimeForTests();
	ownerId = `AttachedOwner-${process.pid}`;
	AgentRegistry.global().register({
		id: ownerId,
		displayName: "Attached Owner",
		kind: "main",
		status: "idle",
		session: null,
	});
});

afterEach(() => {
	AgentRegistry.global().unregister(ownerId);
	RoomService.resetGlobalForTests();
	resetRoomRuntimeForTests();
	if (previousRoomsDb === undefined) delete process.env.ZETA_ROOMS_DB;
	else process.env.ZETA_ROOMS_DB = previousRoomsDb;
	tempDir.removeSync();
});

describe("backend active Team Hub projection", () => {
	test("projects the backend session's live rooms and posts as its owner", async () => {
		const parentSessionFile = path.join(tempDir.path(), "parent.jsonl");
		ensureTeam(ownerScope(parentSessionFile));
		await post(ownerScope(parentSessionFile), ownerId, "first hello", "team");

		const read = readBackendTeamHub(sessionOptions(true, parentSessionFile));
		expect(read.active).toBe(true);
		if (!read.active) throw new Error(`expected active Team, got ${read.reason}`);
		expect(read.snapshot.ownerId).toBe(ownerId);
		expect(read.snapshot.rooms.map(room => room.room)).toEqual(["team", "mains"]);
		expect(read.snapshot.rooms[0]?.members.map(member => member.agentId)).toEqual([ownerId]);
		expect(read.snapshot.rooms[0]?.events.at(-1)?.body).toBe("first hello");

		const posted = await postBackendTeamRoom(sessionOptions(true, parentSessionFile), "second hello", "team");
		expect(posted.seq).toBeGreaterThan(0);
		const after = readBackendTeamHub(sessionOptions(true, parentSessionFile));
		if (!after.active) throw new Error(`expected active Team, got ${after.reason}`);
		expect(after.snapshot.rooms[0]?.events.at(-1)?.body).toBe("second hello");
	});

	test("reports not-in-team-mode without borrowing a local Team", () => {
		expect(readBackendTeamHub(sessionOptions(false, path.join(tempDir.path(), "parent.jsonl")))).toEqual({
			active: false,
			reason: "not-in-team-mode",
		});
	});

	test("reports no-active-team when the mode is on but the scope has no rooms", () => {
		expect(readBackendTeamHub(sessionOptions(true, path.join(tempDir.path(), "missing.jsonl")))).toEqual({
			active: false,
			reason: "no-active-team",
		});
	});
});

describe("attached Team Hub source", () => {
	const snapshot: ActiveTeamHubSnapshot = {
		teamKey: "backend-team",
		label: "Backend Team",
		ownerId: "Main",
		agents: [],
		rooms: [],
	};

	test("reuses the proven snapshot once, then reads and posts through the backend", async () => {
		const calls: string[] = [];
		const source = createAttachedTeamHubSource(
			{
				readTeamHub: async () => {
					calls.push("read");
					return { active: true, snapshot };
				},
				postTeamRoom: async (body, room, targets) => {
					calls.push(`${room}:${body}:${targets?.join(",") ?? ""}`);
					return { seq: 7 };
				},
			},
			snapshot,
		);

		expect(await source.load()).toBe(snapshot);
		expect(calls).toEqual([]);
		expect(await source.load()).toBe(snapshot);
		expect(calls).toEqual(["read"]);
		expect(await source.post("hello", "mains")).toEqual({ seq: 7 });
		expect(await source.post("targeted", "team", ["WorkerA"])).toEqual({ seq: 7 });
		expect(calls).toEqual(["read", "mains:hello:", "team:targeted:WorkerA"]);
	});

	test("throws the explicit backend reason instead of a local fallback", async () => {
		const source = createAttachedTeamHubSource({
			readTeamHub: async () => ({ active: false, reason: "not-in-team-mode" }),
			postTeamRoom: async () => ({ seq: 1 }),
		});
		await expect(source.load()).rejects.toThrow(/attached backend session is not in Team mode/);
	});
});
