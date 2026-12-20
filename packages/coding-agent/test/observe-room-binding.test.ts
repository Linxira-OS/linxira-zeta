/**
 * Observe-only room bindings record the inbound observation in the bound main
 * session (run turn, drop the reply) and never post it to the Team room.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils";
import type { ImBinding } from "../src/channels/im-config";
import { SessionRouter } from "../src/channels/session-router";
import type { BotSessionEntry, WebConfig } from "../src/config/web-config";
import { AgentRegistry } from "../src/registry/agent-registry";
import { RoomService } from "../src/rooms/service";
import { resetRoomRuntimeForTests } from "../src/rooms/transport";
import type { AgentSession } from "../src/session/agent-session";
import { ensureTeam, history, type TeamRoomOwner } from "../src/vibe/team-rooms";

const INSTANCE_ID = "tg-observe";
const PROFILE_ID = "observe-profile";

let tempDir: TempDir;
let previousRoomsDb: string | undefined;
let sequence = 0;
let mainId: string;
let parentFile: string;
let parentSessionId: string;
let owner: TeamRoomOwner;
const registered: string[] = [];

function registerMain(id: string): void {
	AgentRegistry.global().register({
		id,
		displayName: id,
		kind: "main",
		status: "idle",
		session: null,
	});
	registered.push(id);
}

function binding(role: ImBinding["role"]): ImBinding {
	return {
		id: `b_${"e".repeat(16)}`,
		instanceId: INSTANCE_ID,
		platform: "telegram",
		chatId: "chat-1",
		threadId: "th-1",
		userId: "u-1",
		agentProfileId: PROFILE_ID,
		sessionId: "bot-observe",
		target: { kind: "workspace", workspace: "main" },
		room: "team",
		role,
		createdAt: "2026-12-19T00:00:00.000Z",
	};
}

function makeHarness(role: ImBinding["role"]) {
	const row = binding(role);
	const delivered: Array<{ body: string }> = [];
	const sent: Array<{ instanceId: string; to: string; text: string }> = [];
	const session = {
		getAgentId: () => mainId,
		getTeamModeState: () => ({ enabled: true }),
		sessionManager: {
			getSessionId: () => parentSessionId,
			getSessionFile: () => parentFile,
			getOrigin: () => ({ kind: "im" as const, botSessionId: "bot-observe" }),
			setOrigin: async () => {},
			getSessionName: () => "Observe",
			setSessionName: async () => {},
		},
		subscribe: () => () => {},
		dispose: async () => {},
		deliverIrcMessage: async (message: { body: string }) => {
			delivered.push({ body: message.body });
		},
		setIrcWakeTurnObserver: () => {},
	} as unknown as AgentSession;

	const entry: BotSessionEntry = {
		id: "bot-observe",
		name: "Observe",
		tag: "bot",
		sessionFile: path.join(tempDir.path(), "bot-observe.jsonl"),
		cwd: tempDir.path(),
		workspaceAlias: "main",
		instanceId: INSTANCE_ID,
		bindingId: `b_${"e".repeat(16)}`,
		agentProfileId: PROFILE_ID,
		target: { kind: "workspace", workspace: "main" },
		createdAt: "2026-12-19T00:00:00.000Z",
	};
	const bindings = [row];
	const entries = [entry];
	const profile = {
		id: PROFILE_ID,
		label: "Observe",
		persona: { mode: "inline" as const, text: "observe" },
		location: { kind: "workspace" as const, workspace: "main" },
		tools: { builtin: [], extensions: [], customTools: [], mcpServers: [], skills: [], commands: [] },
		memory: {},
	};
	const config = {
		getWorkspaces: () => [{ alias: "main", path: tempDir.path() }],
		getImBindings: () => bindings,
		findImBinding: (instanceId: string, chatId: string, opts: { threadId?: string; userId?: string } = {}) =>
			bindings.find(
				candidate =>
					candidate.instanceId === instanceId &&
					candidate.chatId === chatId &&
					candidate.threadId === opts.threadId &&
					candidate.userId === opts.userId,
			),
		countImBindingsForSession: (sessionId: string) =>
			bindings.filter(candidate => candidate.sessionId === sessionId).length,
		getBotSession: (id: string) => entries.find(candidate => candidate.id === id),
		getBotSessions: () => entries,
		getImAgent: (id: string) => (id === PROFILE_ID ? profile : undefined),
		getChannelInstance: () => undefined,
		upsertBotSession: async (next: BotSessionEntry) => {
			const index = entries.findIndex(candidate => candidate.id === next.id);
			if (index >= 0) entries[index] = next;
			else entries.push(next);
		},
		patchImBinding: async (
			_instanceId: string,
			_chatId: string,
			patch: Partial<ImBinding>,
			opts: { threadId?: string; userId?: string } = {},
		) => {
			const existing = bindings.find(
				candidate => candidate.threadId === opts.threadId && candidate.userId === opts.userId,
			);
			if (existing) {
				Object.assign(existing, patch);
				return existing;
			}
			throw new Error("unexpected new binding");
		},
	} as unknown as WebConfig;
	const coordinator = {
		getAgentId: () => mainId,
		sessionManager: { getSessionId: () => "coordinator-session", getSessionFile: () => null },
	} as unknown as AgentSession;
	const router = new SessionRouter({
		coordinator,
		webConfig: config,
		getLastInbound: () => null,
		sendText: async (instanceId, to, text) => {
			sent.push({ instanceId, to, text });
		},
		defaultCwd: tempDir.path(),
		createBotSessionRuntime: async () => session,
	});
	return { router, delivered, sent };
}

beforeEach(() => {
	sequence += 1;
	tempDir = TempDir.createSync("@pi-observe-room-");
	previousRoomsDb = process.env.ZETA_ROOMS_DB;
	process.env.ZETA_ROOMS_DB = path.join(tempDir.path(), "rooms.db");
	RoomService.resetGlobalForTests();
	resetRoomRuntimeForTests();
	mainId = `ObserveMain-${sequence}`;
	parentSessionId = `observe-parent-${sequence}`;
	parentFile = path.join(tempDir.path(), `parent-${sequence}.jsonl`);
	registerMain(mainId);
	owner = { ownerId: mainId, parentSessionId, parentSessionFile: parentFile };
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

describe("room binding observe role", () => {
	test("observe records the turn in the session but never posts or delivers to the room", async () => {
		const { router, delivered, sent } = makeHarness("observe");
		try {
			const result = await router.deliverToBotSession(
				"bot-observe",
				INSTANCE_ID as never,
				"chat-1",
				"observe this",
				{
					messageId: "m-observe",
					chatType: "group",
					threadId: "th-1",
					userId: "u-1",
					senderName: "Alice",
				},
			);
			expect(result.ok).toBe(true);
			expect(delivered).toHaveLength(1);
			expect(delivered[0]!.body).toContain("observe this");
			expect(history(owner).events).toHaveLength(0);
			expect(sent).toHaveLength(0);
		} finally {
			await router.stopAll();
		}
	});

	test("answer room bindings still post to the Team room instead of waking the main directly", async () => {
		const { router, delivered, sent } = makeHarness("answer");
		try {
			const result = await router.deliverToBotSession("bot-observe", INSTANCE_ID as never, "chat-1", "team msg", {
				messageId: "m-answer",
				chatType: "group",
				threadId: "th-1",
				userId: "u-1",
				senderName: "Alice",
			});
			expect(result.ok).toBe(true);
			expect(delivered).toHaveLength(0);
			expect(sent).toHaveLength(0);
			const events = history(owner).events;
			expect(events).toHaveLength(1);
			expect(events[0]!.kind).toBe("user");
			expect(events[0]!.body).toBe("team msg");
		} finally {
			await router.stopAll();
		}
	});
});
