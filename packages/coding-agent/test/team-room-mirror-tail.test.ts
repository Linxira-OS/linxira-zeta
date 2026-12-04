/**
 * Cross-process Team room mirroring contracts:
 *
 * - a bounded durable tail reads visible main/worker/peer events without
 *   creating a room or changing membership;
 * - host ingress, system events, nested agents, and non-direct senders never
 *   become notices;
 * - an event appended through a separate connection is mirrored once;
 * - the local immediate path and the tail dedupe by room+seq;
 * - first discovery starts at the current tail and never replays history;
 * - the unrefed timer picks up cross-process appends and stops with stopAll.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "bun:test";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils";
import type { ImBinding } from "../src/channels/im-config";
import { SessionRouter, TEAM_ROOM_MIRROR_POLL_MS } from "../src/channels/session-router";
import type { WebConfig } from "../src/config/web-config";
import { AgentRegistry } from "../src/registry/agent-registry";
import { RoomService } from "../src/rooms/service";
import { resetRoomRuntimeForTests } from "../src/rooms/transport";
import type { RoomActor, RoomEventKind } from "../src/rooms/types";
import type { AgentSession } from "../src/session/agent-session";
import {
	ensureTeam,
	history,
	post,
	syncMains,
	syncMembers,
	tailTeamRoomEvents,
	type TeamRoomName,
	type TeamRoomOwner,
} from "../src/vibe/team-rooms";

interface SentMessage {
	channelId: string;
	to: string;
	text: string;
	threadId?: string;
}

let tempDir: TempDir;
let previousRoomsDb: string | undefined;
let sequence = 0;
let owner: TeamRoomOwner;
let mainId: string;
let workerA: string;
let nested: string;
let peerMain: string;
let otherMain: string;
let parentFile: string;
const registered: string[] = [];
const routers: SessionRouter[] = [];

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

function agentActor(id: string): RoomActor {
	return { kind: "agent", id, name: id };
}

function binding(patch: Partial<ImBinding> = {}): ImBinding {
	return {
		id: `b_${"c".repeat(16)}`,
		instanceId: "tg",
		platform: "telegram",
		chatId: "chat1",
		agentProfileId: "default",
		sessionId: "relay",
		target: { kind: "workspace", workspace: "main" },
		role: "answer",
		createdAt: "2026-12-04T00:00:00.000Z",
		room: "team",
		...patch,
	};
}

/** Append exactly like another process would: no local listener, no rounds. */
function appendSeparately(room: TeamRoomName, kind: RoomEventKind, actor: RoomActor, body: string): void {
	const rooms = new RoomService(process.env.ZETA_ROOMS_DB!);
	try {
		rooms.log.appendEvent({ roomId: history(owner, room).roomId, kind, actor, body, mentions: [] });
	} finally {
		rooms.close();
	}
}

function createRouter(bindings: ImBinding[], sent: SentMessage[]): SessionRouter {
	const coordinator = {
		getAgentId: () => mainId,
		getTeamModeState: () => ({ enabled: true }),
		sessionManager: {
			getSessionId: () => owner.parentSessionId,
			getSessionFile: () => parentFile,
		},
	} as unknown as AgentSession;
	const webConfig = {
		getImBindings: () => bindings,
		getWorkspaces: () => [],
	} as unknown as WebConfig;
	const router = new SessionRouter({
		coordinator,
		webConfig,
		getLastInbound: () => null,
		sendText: async (channelId, to, text, options) => {
			sent.push({
				channelId: String(channelId),
				to,
				text,
				...(options?.threadId ? { threadId: options.threadId } : {}),
			});
		},
	});
	routers.push(router);
	return router;
}

beforeEach(() => {
	sequence += 1;
	tempDir = TempDir.createSync("@pi-team-room-tail-");
	previousRoomsDb = process.env.ZETA_ROOMS_DB;
	process.env.ZETA_ROOMS_DB = path.join(tempDir.path(), "rooms.db");
	RoomService.resetGlobalForTests();
	resetRoomRuntimeForTests();
	mainId = `Main-${sequence}`;
	workerA = `WorkerA-${sequence}`;
	nested = `Nested-${sequence}`;
	peerMain = `Peer-${sequence}`;
	otherMain = `Other-${sequence}`;
	parentFile = path.join(tempDir.path(), `parent-${sequence}.jsonl`);
	register(mainId, "main");
	register(workerA, "sub", mainId);
	register(nested, "sub", workerA);
	register(peerMain, "main");
	register(otherMain, "main");
	owner = { ownerId: mainId, parentSessionId: `parent-session-${sequence}`, parentSessionFile: parentFile };
	ensureTeam(owner);
	syncMembers(owner, [{ id: workerA, parentId: mainId }]);
});

afterEach(async () => {
	for (const router of routers.splice(0)) await router.stopAll();
	for (const id of registered.splice(0)) AgentRegistry.global().unregister(id);
	RoomService.resetGlobalForTests();
	resetRoomRuntimeForTests();
	if (previousRoomsDb === undefined) delete process.env.ZETA_ROOMS_DB;
	else process.env.ZETA_ROOMS_DB = previousRoomsDb;
	tempDir.removeSync();
});

describe("durable Team room tail", () => {
	test("reads the oldest bounded page and advances past invisible events", () => {
		appendSeparately("team", "agent", agentActor(workerA), "worker one");
		appendSeparately("team", "system", { kind: "system", id: "system", name: "System" }, "system notice");
		appendSeparately("team", "agent", agentActor(mainId), "main one");
		appendSeparately("team", "user", { kind: "user", id: "user", name: "Alice" }, "host ingress");

		const first = tailTeamRoomEvents(owner, "team", { afterSeq: 0, limit: 2 });
		expect(first.notices.map(notice => notice.event.body)).toEqual(["worker one"]);
		expect(first.notices[0]).toMatchObject({ room: "team", senderRole: "worker" });
		expect(first.scannedThroughSeq).toBe(2);
		expect(first.lastSeq).toBe(4);

		const second = tailTeamRoomEvents(owner, "team", { afterSeq: first.scannedThroughSeq, limit: 10 });
		expect(second.notices.map(notice => notice.event.body)).toEqual(["main one"]);
		expect(second.notices[0]).toMatchObject({ room: "team", senderRole: "main" });
		expect(second.scannedThroughSeq).toBe(4);
		expect(second.lastSeq).toBe(4);
	});

	test("labels peer mains and ignores host ingress and nested agents", () => {
		syncMains(owner, [peerMain]);
		appendSeparately("mains", "agent", agentActor(peerMain), "peer here");
		const tail = tailTeamRoomEvents(owner, "mains", { afterSeq: 0, limit: 10 });
		expect(tail.notices.map(notice => [notice.room, notice.senderRole, notice.event.body])).toEqual([
			["mains", "peer", "peer here"],
		]);

		appendSeparately("team", "agent", agentActor(nested), "nested reply");
		appendSeparately("team", "user", { kind: "user", id: "user", name: "Alice" }, "host ingress");
		appendSeparately("team", "agent", agentActor(otherMain), "other main");
		const filtered = tailTeamRoomEvents(owner, "team", { afterSeq: 0, limit: 10 });
		expect(filtered.notices).toHaveLength(0);
		expect(filtered.scannedThroughSeq).toBe(3);
	});

	test("does not create a room for an unknown scope", () => {
		const unknown: TeamRoomOwner = {
			ownerId: mainId,
			parentSessionId: `unknown-${sequence}`,
			parentSessionFile: path.join(tempDir.path(), "unknown.jsonl"),
		};
		const rooms = new RoomService(process.env.ZETA_ROOMS_DB!);
		try {
			expect(tailTeamRoomEvents(unknown, "team", { afterSeq: 0, limit: 10 })).toEqual({
				notices: [],
				scannedThroughSeq: 0,
				lastSeq: 0,
			});
			expect(rooms.listRooms().some(room => room.id === history(owner).roomId)).toBe(true);
			expect(rooms.listRooms()).toHaveLength(2);
		} finally {
			rooms.close();
		}
	});
});

describe("SessionRouter room tail", () => {
	test("starts at the current tail, so existing history is not replayed", async () => {
		appendSeparately("team", "agent", agentActor(workerA), "history one");
		appendSeparately("team", "agent", agentActor(mainId), "history two");
		const sent: SentMessage[] = [];
		const router = createRouter([binding()], sent);

		await router.pollTeamRoomMirrors();
		await router.pollTeamRoomMirrors();
		expect(sent).toHaveLength(0);
	});

	test("tails an event appended through a separate connection exactly once", async () => {
		const sent: SentMessage[] = [];
		const router = createRouter([binding()], sent);
		await router.pollTeamRoomMirrors();

		appendSeparately("team", "agent", agentActor(workerA), "from another process");
		const sentAt = history(owner).events.at(-1)!.sentAt;
		await router.pollTeamRoomMirrors();
		expect(sent).toEqual([
			{ channelId: "tg", to: "chat1", text: `[Team · ${sentAt} · ${workerA} (worker)] from another process` },
		]);

		await router.pollTeamRoomMirrors();
		expect(sent).toHaveLength(1);
	});

	test("a local event plus the tail mirror once, not twice", async () => {
		const sent: SentMessage[] = [];
		const router = createRouter([binding()], sent);
		await router.pollTeamRoomMirrors();

		await post(owner, workerA, "local reply");
		const sentAt = history(owner).events.at(-1)!.sentAt;
		expect(sent.map(item => item.text)).toEqual([`[Team · ${sentAt} · ${workerA} (worker)] local reply`]);

		await router.pollTeamRoomMirrors();
		expect(sent).toHaveLength(1);
		expect(sent[0]?.text).toBe(`[Team · ${sentAt} · ${workerA} (worker)] local reply`);
	});

	test("filters host ingress, system events, nested agents, and observe-only chats", async () => {
		const sent: SentMessage[] = [];
		const router = createRouter(
			[binding(), binding({ id: `b_${"d".repeat(16)}`, chatId: "chat2", role: "observe" })],
			sent,
		);
		await router.pollTeamRoomMirrors();

		appendSeparately("team", "agent", agentActor(workerA), "worker event");
		appendSeparately("team", "agent", agentActor(nested), "nested event");
		appendSeparately("team", "system", { kind: "system", id: "system", name: "System" }, "system event");
		appendSeparately("team", "user", { kind: "user", id: "user", name: "Alice" }, "host ingress");
		appendSeparately("team", "agent", agentActor(otherMain), "other main");
		appendSeparately("team", "agent", agentActor(mainId), "main event");
		const events = history(owner).events;
		const workerEvent = events.find(event => event.body === "worker event")!;
		const mainEvent = events.find(event => event.body === "main event")!;
		await router.pollTeamRoomMirrors();

		expect(sent.map(item => [item.to, item.text])).toEqual([
			["chat1", `[Team · ${workerEvent.sentAt} · ${workerA} (worker)] worker event`],
			["chat1", `[Team · ${mainEvent.sentAt} · ${mainId} (main)] main event`],
		]);
	});

	test("timer picks up cross-process appends and stops with stopAll", async () => {
		vi.useFakeTimers();
		try {
			const sent: SentMessage[] = [];
			const router = createRouter([binding()], sent);

			appendSeparately("team", "agent", agentActor(workerA), "timer picked this up");
			const sentAt = history(owner).events.at(-1)!.sentAt;
			vi.advanceTimersByTime(TEAM_ROOM_MIRROR_POLL_MS);
			expect(sent.map(item => item.text)).toEqual([`[Team · ${sentAt} · ${workerA} (worker)] timer picked this up`]);

			await router.stopAll();
			appendSeparately("team", "agent", agentActor(workerA), "after stop");
			vi.advanceTimersByTime(TEAM_ROOM_MIRROR_POLL_MS);
			expect(sent).toHaveLength(1);

			await router.pollTeamRoomMirrors();
			expect(sent).toHaveLength(1);
		} finally {
			vi.useRealTimers();
		}
	});
});
