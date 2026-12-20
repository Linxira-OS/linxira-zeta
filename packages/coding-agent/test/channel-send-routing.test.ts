/**
 * Turn-scoped `channel_send` resolution:
 *
 * - a turn with one active origin always answers that instance/chat, even when
 *   the session answered another chat before or another inbound arrived later;
 * - an explicit `instance` (or a platform unique to one origin) picks a target;
 * - a turn with several origins refuses to guess.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { TempDir } from "@linxiraos/pi-utils";
import type { ChannelInstanceConfig } from "../src/channels/im-config";
import { type ChannelToolContext, SessionRouter } from "../src/channels/session-router";
import type { BotSessionEntry, WebConfig } from "../src/config/web-config";
import type { AgentSession } from "../src/session/agent-session";
import { buildImUserMessageMetadata } from "../src/session/session-im";

interface Sent {
	instanceId: string;
	to: string;
	text: string;
}

function instance(
	id: string,
	platform: ChannelInstanceConfig["platform"],
	peers: string[],
	mode?: ChannelInstanceConfig["allow"]["mode"],
): ChannelInstanceConfig {
	return {
		id,
		platform,
		label: id,
		enabled: true,
		agentProfile: "default",
		allow: { peers, ...(mode ? { mode } : {}) },
		credentials: {},
	};
}

function fakeBotSession(): {
	session: AgentSession;
	observe(records: readonly unknown[]): void;
} {
	let observer: ((records: readonly unknown[]) => ((error?: unknown) => void | Promise<void>) | undefined) | undefined;
	const session = {
		getAgentId: () => "bot-agent",
		subscribe: () => () => {},
		deliverIrcMessage: async () => {},
		dispose: async () => {},
		setIrcWakeTurnObserver: (next: typeof observer) => {
			observer = next;
		},
	} as unknown as AgentSession;
	return {
		session,
		observe: records => {
			observer?.(records);
		},
	};
}

function imRecord(instanceId: string, platform: string, chatId: string, messageId: string): unknown {
	return {
		role: "custom",
		details: {
			metadata: buildImUserMessageMetadata({
				platform,
				instance: instanceId,
				chatId,
				messageId,
				route: {},
			}),
		},
	};
}

interface Harness {
	router: SessionRouter;
	caller: ChannelToolContext;
	entry: BotSessionEntry;
	sent: Sent[];
	observe(records: readonly unknown[]): void;
}

function createHarness(options: {
	instances: ChannelInstanceConfig[];
	lastInbound?: { channelId: string; peer: string } | null;
	activeInbound?: readonly { instanceId: string; peer: string }[];
	bindings?: readonly { instanceId: string; chatId: string }[];
	dir: string;
}): Harness {
	const bot = fakeBotSession();
	const entry: BotSessionEntry = {
		id: "conversation-1",
		name: "Conversation",
		tag: "bot",
		sessionFile: `${options.dir}/conversation-1.jsonl`,
		cwd: options.dir,
		workspaceAlias: "main",
		instanceId: "feishu-main",
		agentProfileId: "default",
		target: { kind: "workspace", workspace: "main" },
		createdAt: "2026-12-05T00:00:00.000Z",
	};
	const sent: Sent[] = [];
	const webConfig = {
		getWorkspaces: () => [],
		getImBindings: () => options.bindings ?? [],
		findImBinding: () => undefined,
		countImBindingsForSession: () => 0,
		getBotSession: (id: string) => (id === entry.id ? entry : undefined),
		getChannelInstance: (id: string) => options.instances.find(candidate => candidate.id === id),
		getChannelInstances: () => options.instances,
		upsertBotSession: async () => {},
	} as unknown as WebConfig;
	const coordinator = {
		getAgentId: () => "main",
		sessionManager: { getSessionId: () => "coordinator-session", getSessionFile: () => null },
	} as unknown as AgentSession;
	const router = new SessionRouter({
		coordinator,
		webConfig,
		getLastInbound: () => options.lastInbound ?? null,
		getActiveInbound: () => options.activeInbound ?? [],
		sendText: async (instanceId, to, text) => {
			sent.push({ instanceId, to, text });
		},
		defaultCwd: options.dir,
		createBotSessionRuntime: async () => bot.session,
	});
	return {
		router,
		entry,
		sent,
		observe: bot.observe,
		caller: { sessionKey: entry.id, projectDir: options.dir },
	};
}

let tempDir: TempDir | undefined;

async function start(options: Parameters<typeof createHarness>[0]): Promise<Harness> {
	const harness = createHarness(options);
	await harness.router.ensureBotSession(harness.entry);
	return harness;
}

afterEach(() => {
	tempDir?.removeSync();
	tempDir = undefined;
});

function dir(): string {
	tempDir ??= TempDir.createSync("@pi-channel-send-");
	return tempDir.path();
}

const feishu = instance("feishu-main", "feishu", ["chat-active", "chat-other"]);
const telegram = instance("telegram", "telegram", ["chat-stale", "chat-other"]);

describe("turn-scoped channel_send", () => {
	test("a single active origin wins over the last answered chat and the global inbound", async () => {
		const harness = await start({
			instances: [feishu, telegram],
			lastInbound: { channelId: "telegram", peer: "chat-stale" },
			dir: dir(),
		});
		try {
			// Seed the "last chat this bot answered" fallback with a different chat.
			await harness.router.deliverToBotSession(harness.entry.id, "telegram", "chat-stale", "previous");
			harness.observe([imRecord("feishu-main", "feishu", "chat-active", "om_1")]);

			await harness.router.push({ text: "hello" }, harness.caller);
			expect(harness.sent).toEqual([{ instanceId: "feishu-main", to: "chat-active", text: "hello" }]);

			await harness.router.push({ text: "again", channel: "feishu" }, harness.caller);
			expect(harness.sent.at(-1)).toEqual({
				instanceId: "feishu-main",
				to: "chat-active",
				text: "again",
			});
		} finally {
			await harness.router.stopAll();
		}
	});

	test("an explicit instance targets another bot of the same platform", async () => {
		const feishuSecondary = instance("feishu-secondary", "feishu", ["chat-secondary"]);
		const harness = await start({
			instances: [feishu, feishuSecondary, telegram],
			dir: dir(),
		});
		try {
			harness.observe([imRecord("feishu-main", "feishu", "chat-active", "om_1")]);
			await harness.router.push(
				{ text: "hello", instance: "feishu-secondary", to: "chat-secondary" },
				harness.caller,
			);
			expect(harness.sent).toEqual([{ instanceId: "feishu-secondary", to: "chat-secondary", text: "hello" }]);
		} finally {
			await harness.router.stopAll();
		}
	});

	test("a multi-origin turn requires an explicit target", async () => {
		const harness = await start({ instances: [feishu, telegram], dir: dir() });
		try {
			harness.observe([
				imRecord("feishu-main", "feishu", "chat-active", "om_1"),
				imRecord("telegram", "telegram", "chat-stale", "om_2"),
			]);

			await expect(harness.router.push({ text: "hello" }, harness.caller)).rejects.toThrow(
				/this turn has 2 IM origins.*pass instance=<id>/,
			);
			expect(harness.sent).toEqual([]);

			// A platform unique to one origin is an explicit enough selector.
			await harness.router.push({ text: "hello", channel: "feishu" }, harness.caller);
			expect(harness.sent).toEqual([{ instanceId: "feishu-main", to: "chat-active", text: "hello" }]);
		} finally {
			await harness.router.stopAll();
		}
	});

	test("the relay coordinator uses the host's active turn origin", async () => {
		const harness = createHarness({
			instances: [feishu, telegram],
			lastInbound: { channelId: "telegram", peer: "chat-stale" },
			activeInbound: [{ instanceId: "feishu-main", peer: "chat-active" }],
			dir: dir(),
		});
		try {
			await harness.router.push({ text: "hello" }, { sessionKey: "coordinator" });
			expect(harness.sent).toEqual([{ instanceId: "feishu-main", to: "chat-active", text: "hello" }]);
		} finally {
			await harness.router.stopAll();
		}
	});

	test("one instance with two active chats requires to as well", async () => {
		const harness = await start({ instances: [feishu], dir: dir() });
		try {
			harness.observe([
				imRecord("feishu-main", "feishu", "chat-active", "om_1"),
				imRecord("feishu-main", "feishu", "chat-other", "om_2"),
			]);

			await expect(harness.router.push({ text: "hello", instance: "feishu-main" }, harness.caller)).rejects.toThrow(
				/2 chats on instance feishu-main/,
			);

			await harness.router.push({ text: "hello", instance: "feishu-main", to: "chat-other" }, harness.caller);
			expect(harness.sent).toEqual([{ instanceId: "feishu-main", to: "chat-other", text: "hello" }]);
		} finally {
			await harness.router.stopAll();
		}
	});

	test("an arbitrary peer is refused even when named explicitly", async () => {
		const harness = await start({ instances: [feishu], dir: dir() });
		try {
			harness.observe([imRecord("feishu-main", "feishu", "chat-active", "om_1")]);
			await expect(
				harness.router.push({ text: "hello", instance: "feishu-main", to: "stranger" }, harness.caller),
			).rejects.toThrow(/peer "stranger" is not bound or allowed for instance "feishu-main"/);
			expect(harness.sent).toEqual([]);
		} finally {
			await harness.router.stopAll();
		}
	});

	test("a bound peer or explicitly allowed peer is accepted; allow.mode=all permits any peer", async () => {
		const harness = await start({
			instances: [feishu],
			bindings: [{ instanceId: "feishu-main", chatId: "bound-chat" }],
			dir: dir(),
		});
		const open = await start({ instances: [instance("tg-open", "telegram", [], "all")], dir: dir() });
		try {
			harness.observe([imRecord("feishu-main", "feishu", "chat-active", "om_1")]);
			await harness.router.push({ text: "bound", instance: "feishu-main", to: "bound-chat" }, harness.caller);
			await harness.router.push({ text: "allowed", instance: "feishu-main", to: "chat-active" }, harness.caller);
			expect(harness.sent.map(item => item.to)).toEqual(["bound-chat", "chat-active"]);

			await open.router.push(
				{ text: "open", instance: "tg-open", to: "anyone" },
				{
					sessionKey: "coordinator",
				},
			);
			expect(open.sent).toEqual([{ instanceId: "tg-open", to: "anyone", text: "open" }]);
		} finally {
			await harness.router.stopAll();
			await open.router.stopAll();
		}
	});
});
