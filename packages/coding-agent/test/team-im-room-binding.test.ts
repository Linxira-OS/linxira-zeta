/**
 * Team room IM binding contracts:
 *
 * - only the main and its direct workers join the top-level team room;
 * - a nested child cannot join, and a second Team source cannot claim a worker;
 * - an inbound room binding appends one IM-user event and delivers it to the
 *   bound main only, without sending a normal user turn to the main;
 * - Team mode off / an inactive room is an explicit error, never a fallback;
 * - visible main/worker/peer events are published for outbound mirroring while
 *   host IM ingress is not echoed back.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils";
import type { ImBinding } from "../src/channels/im-config";
import { formatTeamRoomMirror, postImMessageToTeamRoom, teamRoomMirrorTargets } from "../src/channels/session-router";
import { AgentRegistry } from "../src/registry/agent-registry";
import { RoomService } from "../src/rooms/service";
import { resetRoomRuntimeForTests } from "../src/rooms/transport";
import {
	ensureLeader,
	ensureTeam,
	history,
	post,
	syncLeader,
	subscribeTeamRoomEvents,
	syncMains,
	syncMembers,
	type TeamRoomEventNotice,
	type TeamRoomOwner,
} from "../src/vibe/team-rooms";

let tempDir: TempDir;
let previousRoomsDb: string | undefined;
let sequence = 0;
let owner: TeamRoomOwner;
let mainId: string;
let workerA: string;
let workerB: string;
let nested: string;
let peerMain: string;
let otherMain: string;
let parentFile: string;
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

function ownerScope(ownerId: string, sessionId: string, sessionFile: string | null): TeamRoomOwner {
	return { ownerId, parentSessionId: sessionId, parentSessionFile: sessionFile };
}

function binding(patch: Partial<ImBinding> = {}): ImBinding {
	return {
		id: `b_${"c".repeat(16)}`,
		instanceId: "tg",
		platform: "telegram",
		chatId: "chat1",
		agentProfileId: "default",
		sessionId: "conversation-1",
		target: { kind: "workspace", workspace: "main" },
		role: "answer",
		createdAt: "2026-12-04T00:00:00.000Z",
		room: "team",
		...patch,
	};
}

function mainSession(
	options: {
		agentId?: string;
		sessionId?: string;
		sessionFile?: string | null;
		teamOn?: boolean;
	} = {},
) {
	let normalTurns = 0;
	const session = {
		getAgentId: () => options.agentId ?? mainId,
		getTeamModeState: () => (options.teamOn === false ? undefined : { enabled: true }),
		sessionManager: {
			getSessionId: () => options.sessionId ?? owner.parentSessionId,
			getSessionFile: () => options.sessionFile ?? parentFile,
		},
		deliverIrcMessage: () => {
			normalTurns += 1;
			throw new Error("a room binding must not deliver a normal user turn");
		},
	};
	return { session, normalTurns: () => normalTurns };
}

beforeEach(() => {
	sequence += 1;
	tempDir = TempDir.createSync("@pi-team-im-room-");
	previousRoomsDb = process.env.ZETA_ROOMS_DB;
	process.env.ZETA_ROOMS_DB = path.join(tempDir.path(), "rooms.db");
	RoomService.resetGlobalForTests();
	resetRoomRuntimeForTests();
	mainId = `Main-${sequence}`;
	workerA = `WorkerA-${sequence}`;
	workerB = `WorkerB-${sequence}`;
	nested = `Nested-${sequence}`;
	peerMain = `Peer-${sequence}`;
	otherMain = `Other-${sequence}`;
	parentFile = path.join(tempDir.path(), `parent-${sequence}.jsonl`);
	register(mainId, "main");
	register(workerA, "sub", mainId);
	register(workerB, "sub", mainId);
	register(nested, "sub", workerA);
	register(peerMain, "main");
	register(otherMain, "main");
	owner = ownerScope(mainId, `parent-session-${sequence}`, parentFile);
	ensureTeam(owner);
});

afterEach(() => {
	for (const id of registered.splice(0)) AgentRegistry.global().unregister(id);
	RoomService.resetGlobalForTests();
	resetRoomRuntimeForTests();
	if (previousRoomsDb === undefined) delete process.env.ZETA_ROOMS_DB;
	else process.env.ZETA_ROOMS_DB = previousRoomsDb;
	tempDir.removeSync();
});

function attachTeamModeSession(id: string): void {
	const ref = AgentRegistry.global().get(id);
	if (!ref) throw new Error(`missing test agent ${id}`);
	(ref as unknown as { session: unknown }).session = {
		getTeamModeState: () => ({ enabled: true }),
		sessionManager: {
			getSessionId: () => `team-session-${id}`,
			getSessionFile: () => null,
		},
	};
}

describe("Leader room boundaries", () => {
	test("requires 3–5 live Team-mode roots and excludes workers", () => {
		const peerA = `LeaderA-${sequence}`;
		const peerB = `LeaderB-${sequence}`;
		const peerC = `LeaderC-${sequence}`;
		const peerD = `LeaderD-${sequence}`;
		const peerE = `LeaderE-${sequence}`;
		for (const id of [peerA, peerB, peerC, peerD, peerE]) {
			register(id, "main");
			attachTeamModeSession(id);
		}
		attachTeamModeSession(mainId);
		expect(() => syncLeader(owner, [peerA, peerB, peerC, peerD, peerE])).toThrow(/at most five/);
		// Three including the owner is valid.
		const snapshot = syncLeader(owner, [peerA, peerB]);
		expect(snapshot.leader?.members.map(member => member.agentId).sort()).toEqual([mainId, peerA, peerB].sort());
		expect(() => syncLeader(owner, [workerA, peerA, peerB])).toThrow(/registered main/);
	});

	test("routes a resolved mention only to that member", async () => {
		const peerA = `LeaderMentionA-${sequence}`;
		const peerB = `LeaderMentionB-${sequence}`;
		for (const id of [peerA, peerB]) {
			register(id, "main");
			attachTeamModeSession(id);
		}
		attachTeamModeSession(mainId);
		syncLeader(owner, [peerA, peerB]);
		const result = await post(owner, mainId, `@${peerA} take this`, "leader");
		expect(result.room).toBe("leader");
		const event = history(owner, "leader").events.at(-1)!;
		expect(event.metadata?.targets).toEqual([peerA]);
	});

	test("fans an unmentioned post out to every other main", async () => {
		const peerA = `LeaderBroadcastA-${sequence}`;
		const peerB = `LeaderBroadcastB-${sequence}`;
		for (const id of [peerA, peerB]) {
			register(id, "main");
			attachTeamModeSession(id);
		}
		attachTeamModeSession(mainId);
		syncLeader(owner, [peerA, peerB]);
		const result = await post(owner, mainId, "standup at noon", "leader");
		expect(result.room).toBe("leader");
		expect(history(owner, "leader").events.at(-1)?.metadata?.targets).toBeUndefined();
		expect(result.deliveries.map(delivery => delivery.agentId).sort()).toEqual([peerA, peerB].sort());
	});

	test("auto-creates a Leader room only when three eligible mains exist", () => {
		const peerA = `LeaderAutoA-${sequence}`;
		const peerB = `LeaderAutoB-${sequence}`;
		for (const id of [peerA, peerB]) {
			register(id, "main");
			attachTeamModeSession(id);
		}
		attachTeamModeSession(mainId);
		expect(ensureLeader(owner).leader?.members).toHaveLength(3);
	});
});

describe("Team room membership boundaries", () => {
	test("admits the main and direct workers, never a worker's nested child", () => {
		const snapshot = syncMembers(owner, [
			{ id: workerA, parentId: mainId },
			{ id: workerB, parentId: mainId },
		]);
		expect(snapshot.team.members.map(member => member.agentId)).toEqual([mainId, workerA, workerB]);

		expect(() => syncMembers(owner, [{ id: nested, parentId: workerA }])).toThrow(/not a direct worker/);
		expect(history(owner).events).toHaveLength(0);
		expect(syncMembers(owner, [{ id: workerA, parentId: mainId }]).team.members.map(m => m.agentId)).not.toContain(
			nested,
		);
		expect(() => post(owner, nested, "nested should not post")).toThrow(/not a member/);
	});

	test("a second Team source cannot claim another main's worker", () => {
		syncMembers(owner, [{ id: workerA, parentId: mainId }]);
		const other = ownerScope(otherMain, `other-parent-${sequence}`, path.join(tempDir.path(), "other.jsonl"));
		ensureTeam(other);
		expect(() => syncMembers(other, [{ id: workerA, parentId: otherMain }])).toThrow(
			/already belongs to another Team source scope/,
		);
	});

	test("mains admits main peers only", () => {
		const snapshot = syncMains(owner, [peerMain]);
		expect(snapshot.mains.members.map(member => member.agentId)).toEqual([mainId, peerMain]);
		expect(() => syncMains(owner, [workerA])).toThrow(/not a registered main agent/);
	});
});

describe("inbound IM room binding", () => {
	test("appends one IM-user event and delivers it to the main only by default", async () => {
		syncMembers(owner, [
			{ id: workerA, parentId: mainId },
			{ id: workerB, parentId: mainId },
		]);
		const { session, normalTurns } = mainSession();
		const result = await postImMessageToTeamRoom({
			binding: binding(),
			session,
			platform: "telegram",
			channelId: "tg",
			peer: "chat1",
			body: "hello team",
			context: { messageId: "m1", userId: "u1", senderName: "Alice", threadId: "th1", sentAt: 1_800_000_000_000 },
		});
		expect(result.ok).toBe(true);
		if (!result.ok) throw new Error(result.error);
		expect(result.room).toBe("team");
		expect(result.deliveries.map(item => item.agentId)).toEqual([mainId]);
		expect(result.deliveries.map(item => item.agentId)).not.toContain(nested);
		expect(normalTurns()).toBe(0);

		const event = history(owner).events.at(-1)!;
		expect(event.kind).toBe("user");
		expect(event.senderId).toBe("user");
		expect(event.senderName).toBe("Alice");
		expect(event.body).toBe("hello team");
		expect(event.metadata).toMatchObject({
			source: "im",
			platform: "telegram",
			instance: "tg",
			chatId: "chat1",
			threadId: "th1",
			senderId: "u1",
			senderName: "Alice",
			messageId: "m1",
			route: { sessionId: "conversation-1", bindingId: `b_${"c".repeat(16)}` },
		});
	});

	test("an @AI mention still targets the main, never a worker", async () => {
		syncMembers(owner, [
			{ id: workerA, parentId: mainId },
			{ id: workerB, parentId: mainId },
		]);
		const result = await postImMessageToTeamRoom({
			binding: binding(),
			session: mainSession().session,
			platform: "telegram",
			channelId: "tg",
			peer: "chat1",
			body: "@AI summarize the room",
			context: { messageId: "m-ai" },
		});
		if (!result.ok) throw new Error(result.error);
		expect(result.deliveries.map(item => item.agentId)).toEqual([mainId]);
		expect(history(owner).events.at(-1)?.mentions).toEqual(["AI"]);
	});

	test("an external @worker stays body text and only the main receives it", async () => {
		syncMembers(owner, [
			{ id: workerA, parentId: mainId },
			{ id: workerB, parentId: mainId },
		]);
		const result = await postImMessageToTeamRoom({
			binding: binding(),
			session: mainSession().session,
			platform: "telegram",
			channelId: "tg",
			peer: "chat1",
			body: `@${workerA} take this`,
			context: { messageId: "m-worker" },
		});
		if (!result.ok) throw new Error(result.error);
		expect(result.deliveries.map(item => item.agentId)).toEqual([mainId]);
		expect(result.deliveries.map(item => item.agentId)).not.toContain(workerA);
		expect(result.deliveries.map(item => item.agentId)).not.toContain(workerB);
	});

	test("an external @all never fans out to workers or nested agents", async () => {
		syncMembers(owner, [
			{ id: workerA, parentId: mainId },
			{ id: workerB, parentId: mainId },
		]);
		const result = await postImMessageToTeamRoom({
			binding: binding(),
			session: mainSession().session,
			platform: "telegram",
			channelId: "tg",
			peer: "chat1",
			body: `@all ${nested} is not a member`,
			context: { messageId: "m-all" },
		});
		if (!result.ok) throw new Error(result.error);
		expect(result.deliveries.map(item => item.agentId)).toEqual([mainId]);
		expect(result.deliveries.map(item => item.agentId)).not.toContain(nested);
	});

	test("a nested mention stays on the main and never reaches the nested agent", async () => {
		syncMembers(owner, [{ id: workerA, parentId: mainId }]);
		const result = await postImMessageToTeamRoom({
			binding: binding(),
			session: mainSession().session,
			platform: "telegram",
			channelId: "tg",
			peer: "chat1",
			body: `@${nested} answer`,
			context: { messageId: "m-nested" },
		});
		if (!result.ok) throw new Error(result.error);
		expect(result.deliveries.map(item => item.agentId)).toEqual([mainId]);
	});

	test("Team mode off is an explicit error and writes nothing", async () => {
		const before = history(owner).lastSeq;
		const result = await postImMessageToTeamRoom({
			binding: binding(),
			session: mainSession({ teamOn: false }).session,
			platform: "telegram",
			channelId: "tg",
			peer: "chat1",
			body: "hello",
			context: { messageId: "m2" },
		});
		expect(result.ok).toBe(false);
		if (result.ok) throw new Error("expected Team mode to fail");
		expect(result.error).toMatch(/Team mode is off/);
		expect(history(owner).lastSeq).toBe(before);
	});

	test("Team mode on with no active room scope is an explicit error", async () => {
		const result = await postImMessageToTeamRoom({
			binding: binding(),
			session: mainSession({ sessionId: `unused-${sequence}` }).session,
			platform: "telegram",
			channelId: "tg",
			peer: "chat1",
			body: "hello",
			context: { messageId: "m3" },
		});
		expect(result.ok).toBe(false);
		if (result.ok) throw new Error("expected an inactive scope to fail");
		expect(result.error).toMatch(/no active Team room/);
	});

	test("a main-only binding never posts to a room", async () => {
		const result = await postImMessageToTeamRoom({
			binding: binding({ room: undefined }),
			session: mainSession().session,
			platform: "telegram",
			channelId: "tg",
			peer: "chat1",
			body: "hello",
		});
		expect(result.ok).toBe(false);
		if (result.ok) throw new Error("expected a non-room binding to fail");
		expect(result.error).toMatch(/not bound to a Team room/);
		expect(history(owner).events).toHaveLength(0);
	});

	test("mains binding delivers to main peers, never workers", async () => {
		syncMembers(owner, [{ id: workerA, parentId: mainId }]);
		syncMains(owner, [peerMain]);
		const result = await postImMessageToTeamRoom({
			binding: binding({ room: "mains" }),
			session: mainSession().session,
			platform: "telegram",
			channelId: "tg",
			peer: "chat1",
			body: "peers only",
			context: { messageId: "m4" },
		});
		expect(result.ok).toBe(true);
		if (!result.ok) throw new Error(result.error);
		expect(result.deliveries.map(item => item.agentId)).toEqual([mainId]);
		expect(result.deliveries.map(item => item.agentId)).not.toContain(workerA);
		expect(result.deliveries.map(item => item.agentId)).not.toContain(peerMain);
	});

	test("an explicit main target gives the main one coordination turn and no worker turn", async () => {
		syncMembers(owner, [
			{ id: workerA, parentId: mainId },
			{ id: workerB, parentId: mainId },
		]);
		const { session, normalTurns } = mainSession();
		const result = await postImMessageToTeamRoom({
			binding: binding({ delivery: { kind: "main" } }),
			session,
			platform: "telegram",
			channelId: "tg",
			peer: "chat1",
			body: "@all coordinate this",
			context: {
				messageId: "m-main",
				userId: "u-main",
				senderName: "Alice",
				threadId: "th-main",
				sentAt: 1_800_000_001_000,
			},
		});
		expect(result.ok).toBe(true);
		if (!result.ok) throw new Error(result.error);
		expect(result.deliveries.map(item => item.agentId)).toEqual([mainId]);
		expect(result.deliveries.map(item => item.agentId)).not.toContain(workerA);
		expect(result.deliveries.map(item => item.agentId)).not.toContain(workerB);
		expect(normalTurns()).toBe(0);
		const events = history(owner).events;
		expect(events.filter(event => event.kind === "user")).toHaveLength(1);
		expect(events.filter(event => event.kind === "system")).toHaveLength(0);
		expect(events.at(-1)?.metadata).toMatchObject({
			source: "im",
			platform: "telegram",
			instance: "tg",
			chatId: "chat1",
			threadId: "th-main",
			senderId: "u-main",
			senderName: "Alice",
			messageId: "m-main",
			sentAt: "2027-01-15T08:00:01.000Z",
		});
	});

	test("a first-level target gives that direct worker the turn and leaves the main a coordination notice", async () => {
		syncMembers(owner, [
			{ id: workerA, parentId: mainId },
			{ id: workerB, parentId: mainId },
		]);
		const { session, normalTurns } = mainSession();
		const result = await postImMessageToTeamRoom({
			binding: binding({ delivery: { kind: "agent", agentId: workerA } }),
			session,
			platform: "telegram",
			channelId: "tg",
			peer: "chat1",
			body: "@all @WorkerB take this",
			context: {
				messageId: "m-worker-target",
				userId: "u-worker",
				senderName: "Bob",
				sentAt: 1_800_000_002_000,
			},
		});
		expect(result.ok).toBe(true);
		if (!result.ok) throw new Error(result.error);
		expect(result.deliveries.map(item => item.agentId)).toEqual([workerA]);
		expect(result.deliveries.map(item => item.agentId)).not.toContain(mainId);
		expect(result.deliveries.map(item => item.agentId)).not.toContain(workerB);
		expect(normalTurns()).toBe(0);
		expect(result.noticeSeq).toBe(result.seq + 1);

		const events = history(owner).events;
		const userEvents = events.filter(event => event.kind === "user");
		expect(userEvents).toHaveLength(1);
		expect(userEvents[0]?.body).toBe("@all @WorkerB take this");
		expect(userEvents[0]?.metadata).toMatchObject({
			messageId: "m-worker-target",
			sentAt: "2027-01-15T08:00:02.000Z",
		});
		const notice = events.at(-1)!;
		expect(notice.kind).toBe("system");
		expect(notice.body).toContain("Bob");
		expect(notice.body).toContain(workerA);
		expect(notice.metadata).toMatchObject({
			source: "im",
			coordination: {
				platform: "telegram",
				instance: "tg",
				chatId: "chat1",
				messageId: "m-worker-target",
				sentAt: "2027-01-15T08:00:02.000Z",
				triggerSeq: userEvents[0]?.seq,
				agentId: workerA,
			},
		});
	});

	test("a delivery target without a room uses the owner's Team room", async () => {
		syncMembers(owner, [{ id: workerA, parentId: mainId }]);
		const result = await postImMessageToTeamRoom({
			binding: binding({ room: undefined, delivery: { kind: "agent", agentId: workerA } }),
			session: mainSession().session,
			platform: "telegram",
			channelId: "tg",
			peer: "chat1",
			body: "implied team room",
			context: { messageId: "m-implied-room" },
		});
		expect(result.ok).toBe(true);
		if (!result.ok) throw new Error(result.error);
		expect(result.room).toBe("team");
		expect(result.deliveries.map(item => item.agentId)).toEqual([workerA]);
	});

	test("a nested worker target is rejected without appending an event", async () => {
		syncMembers(owner, [{ id: workerA, parentId: mainId }]);
		const before = history(owner).lastSeq;
		const result = await postImMessageToTeamRoom({
			binding: binding({ delivery: { kind: "agent", agentId: nested } }),
			session: mainSession().session,
			platform: "telegram",
			channelId: "tg",
			peer: "chat1",
			body: "nested target",
			context: { messageId: "m-nested-target" },
		});
		expect(result.ok).toBe(false);
		if (result.ok) throw new Error("expected a nested target to fail");
		expect(result.error).toMatch(/not a direct first-level worker/);
		expect(history(owner).lastSeq).toBe(before);
	});

	test("a foreign main's worker is rejected through the owning main", async () => {
		const foreign = `Foreign-${sequence}`;
		register(foreign, "sub", otherMain);
		syncMembers(owner, [{ id: workerA, parentId: mainId }]);
		const result = await postImMessageToTeamRoom({
			binding: binding({ delivery: { kind: "agent", agentId: foreign } }),
			session: mainSession().session,
			platform: "telegram",
			channelId: "tg",
			peer: "chat1",
			body: "foreign target",
			context: { messageId: "m-foreign-target" },
		});
		expect(result.ok).toBe(false);
		if (result.ok) throw new Error("expected a foreign target to fail");
		expect(result.error).toMatch(/not a direct first-level worker/);
		expect(history(owner).events).toHaveLength(0);
	});

	test("a room target leaves coordination to the main and never fans out to workers", async () => {
		syncMembers(owner, [
			{ id: workerA, parentId: mainId },
			{ id: workerB, parentId: mainId },
		]);
		const result = await postImMessageToTeamRoom({
			binding: binding({ delivery: { kind: "room" } }),
			session: mainSession().session,
			platform: "telegram",
			channelId: "tg",
			peer: "chat1",
			body: "@WorkerA @WorkerB do it",
			context: { messageId: "m-room-target" },
		});
		expect(result.ok).toBe(true);
		if (!result.ok) throw new Error(result.error);
		expect(result.deliveries.map(item => item.agentId)).toEqual([mainId]);
		expect(result.deliveries.map(item => item.agentId)).not.toContain(workerA);
		expect(result.deliveries.map(item => item.agentId)).not.toContain(workerB);
		expect(history(owner).events.filter(event => event.kind === "system")).toHaveLength(0);
	});

	test("an unregistered first-level target is rejected", async () => {
		const result = await postImMessageToTeamRoom({
			binding: binding({ delivery: { kind: "agent", agentId: `Missing-${sequence}` } }),
			session: mainSession().session,
			platform: "telegram",
			channelId: "tg",
			peer: "chat1",
			body: "missing target",
			context: { messageId: "m-missing-target" },
		});
		expect(result.ok).toBe(false);
		if (result.ok) throw new Error("expected an unregistered target to fail");
		expect(result.error).toMatch(/not a registered agent/);
		expect(history(owner).events).toHaveLength(0);
	});
});

describe("outbound room event publication", () => {
	test("publishes main and worker events with stable labels and no host echo", async () => {
		syncMembers(owner, [{ id: workerA, parentId: mainId }]);
		const notices: TeamRoomEventNotice[] = [];
		const unsubscribe = subscribeTeamRoomEvents(notice => notices.push(notice));
		try {
			await post(owner, mainId, "main update");
			await post(owner, workerA, "worker update");
			expect(notices.map(notice => [notice.room, notice.senderRole, notice.event.body])).toEqual([
				["team", "main", "main update"],
				["team", "worker", "worker update"],
			]);
			expect(formatTeamRoomMirror(notices[0]!)).toBe(
				`[Team · ${notices[0]!.event.sentAt} · ${mainId} (main)] main update`,
			);
			expect(formatTeamRoomMirror(notices[1]!)).toBe(
				`[Team · ${notices[1]!.event.sentAt} · ${workerA} (worker)] worker update`,
			);

			await postImMessageToTeamRoom({
				binding: binding(),
				session: mainSession().session,
				platform: "telegram",
				channelId: "tg",
				peer: "chat1",
				body: "inbound from IM",
				context: { messageId: "m5" },
			});
			expect(notices).toHaveLength(2);
		} finally {
			unsubscribe();
		}
	});

	test("publishes peer mains events for a mains binding", async () => {
		syncMains(owner, [peerMain]);
		const notices: TeamRoomEventNotice[] = [];
		const unsubscribe = subscribeTeamRoomEvents(notice => notices.push(notice));
		try {
			await post(owner, peerMain, "peer here", "mains");
			expect(notices.at(-1)).toMatchObject({ room: "mains", senderRole: "peer" });
			expect(formatTeamRoomMirror(notices.at(-1)!)).toBe(
				`[Main peers · ${notices.at(-1)!.event.sentAt} · ${peerMain} (peer)] peer here`,
			);
		} finally {
			unsubscribe();
		}
	});

	test("mirrors a worker reply once, only to the live owning main's room binding", async () => {
		syncMembers(owner, [{ id: workerA, parentId: mainId }]);
		const notices: TeamRoomEventNotice[] = [];
		const unsubscribe = subscribeTeamRoomEvents(notice => notices.push(notice));
		try {
			await post(owner, workerA, "worker reply");
		} finally {
			unsubscribe();
		}
		const notice = notices[0]!;
		const roomBinding = binding({ threadId: "th1" });
		const targets = teamRoomMirrorTargets(
			[
				roomBinding,
				binding({ id: `b_${"d".repeat(16)}`, chatId: "chat2", sessionId: "another-conversation" }),
				binding({ id: `b_${"e".repeat(16)}`, chatId: "chat3", role: "observe" }),
				binding({ id: `b_${"f".repeat(16)}`, chatId: "chat4", room: "mains" }),
			],
			notice,
			binding =>
				binding.sessionId === "conversation-1"
					? {
							getAgentId: () => mainId,
							getTeamModeState: () => ({ enabled: true }),
							sessionManager: { getSessionId: () => owner.parentSessionId },
						}
					: undefined,
		);
		expect(targets.map(target => target.binding.chatId)).toEqual(["chat1"]);
		expect(targets[0]?.text).toBe(`[Team · ${notice.event.sentAt} · ${workerA} (worker)] worker reply`);
		expect(targets[0]?.binding.threadId).toBe("th1");
	});
});
