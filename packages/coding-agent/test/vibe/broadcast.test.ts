import { afterEach, beforeEach, describe, expect, test, vi } from "bun:test";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils";
import { AgentRegistry } from "../../src/registry/agent-registry";
import { RoomService } from "../../src/rooms/service";
import { resetRoomRuntimeForTests } from "../../src/rooms/transport";
import type { ToolSession } from "../../src/tools";
import { VibeBroadcastTool } from "../../src/tools/vibe";
import { VibeSessionRegistry } from "../../src/vibe/runtime";
import { ensureTeam, history } from "../../src/vibe/team-rooms";

let tempDir: TempDir;
let previousRoomsDb: string | undefined;
const ownerId = "BroadcastOwner";
const parentSessionId = "broadcast-parent";
const ownerScope = { ownerId, parentSessionId, parentSessionFile: null };
let parent: ToolSession;

beforeEach(() => {
	tempDir = TempDir.createSync("@pi-vibe-broadcast-");
	previousRoomsDb = process.env.ZETA_ROOMS_DB;
	process.env.ZETA_ROOMS_DB = path.join(tempDir.path(), "rooms.db");
	RoomService.resetGlobalForTests();
	resetRoomRuntimeForTests();
	VibeSessionRegistry.resetGlobalForTests();
	AgentRegistry.resetGlobalForTests();
	parent = {
		cwd: tempDir.path(),
		getAgentId: () => ownerId,
		getSessionId: () => parentSessionId,
		getSessionFile: () => null,
		getArtifactsDir: () => null,
	} as unknown as ToolSession;
});

afterEach(() => {
	vi.restoreAllMocks();
	VibeSessionRegistry.resetGlobalForTests();
	AgentRegistry.resetGlobalForTests();
	RoomService.resetGlobalForTests();
	resetRoomRuntimeForTests();
	if (previousRoomsDb === undefined) delete process.env.ZETA_ROOMS_DB;
	else process.env.ZETA_ROOMS_DB = previousRoomsDb;
	tempDir.removeSync();
});

function registerWorker(id: string): void {
	VibeSessionRegistry.global().registerRecordForTests({
		id,
		ownerId,
		parentSessionId,
		state: "idle",
	});
}

describe("vibe_broadcast", () => {
	test("delivers one message directly to every live worker in one call", async () => {
		registerWorker("WorkerA");
		registerWorker("WorkerB");
		const registry = VibeSessionRegistry.global();
		const send = vi.spyOn(registry, "send").mockImplementation(async (_session, args) => ({
			id: args.session,
			mode: "turn",
			jobId: `${args.session}-job`,
		}));

		const result = await new VibeBroadcastTool(parent).execute("call", { message: "shared constraint" });

		expect(send).toHaveBeenCalledTimes(2);
		expect(send.mock.calls.map(call => call[1])).toEqual([
			{ session: "WorkerA", message: "shared constraint" },
			{ session: "WorkerB", message: "shared constraint" },
		]);
		expect(result.details?.broadcast?.delivered.map(item => item.id)).toEqual(["WorkerA", "WorkerB"]);
		expect(result.content[0]?.type === "text" ? result.content[0].text : "").toContain(
			"Broadcast delivered to 2 worker(s)",
		);
	});

	test("uses a room-only fallback when a Team scope has no live worker", async () => {
		AgentRegistry.global().register({
			id: ownerId,
			displayName: ownerId,
			kind: "main",
			status: "idle",
			session: null,
		});
		ensureTeam(ownerScope);
		const registry = VibeSessionRegistry.global();
		registry.activateScope(ownerScope, true);
		const send = vi.spyOn(registry, "send");

		const outcome = await registry.broadcast(parent, "no live workers yet");

		expect(send).not.toHaveBeenCalled();
		expect(outcome.delivered).toEqual([]);
		expect(outcome.roomEventSeq).toBe(1);
		expect(history(ownerScope).events.at(-1)?.body).toBe("no live workers yet");
	});
});
