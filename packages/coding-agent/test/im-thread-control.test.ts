/**
 * Thread/sender context must survive `/model`, `!status` and `im_control`
 * `use_session`: sibling threads of one chat each resolve their own binding
 * and bot session instead of leaking into the last-arrived thread.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { __resetDirsFromEnvForTests, TempDir } from "@linxiraos/pi-utils";
import type { ImBinding, ImAgentProfile } from "../src/channels/im-config";
import { runImControl } from "../src/channels/im-control";
import { SessionRouter } from "../src/channels/session-router";
import { routeWorkspaceCommand } from "../src/channels/workspace-router";
import type { BotSessionEntry, WebConfig } from "../src/config/web-config";
import type { AgentSession } from "../src/session/agent-session";

const INSTANCE_ID = "tg-threads";
const PROFILE_ID = "default";
const CHAT_ID = "chat-1";
const USER_ID = "user-1";

let tempDir: TempDir;
let previousAgentDir: string | undefined;

const profile: ImAgentProfile = {
	id: PROFILE_ID,
	label: "Default",
	persona: { mode: "inline", text: "test" },
	location: { kind: "workspace", workspace: "main" },
	tools: { builtin: [], extensions: [], customTools: [], mcpServers: [], skills: [], commands: [] },
	memory: {},
};

interface FakeSession {
	session: AgentSession;
	model: { provider: string; id: string };
}

function fakeSession(sessionId: string, initialModel: { provider: string; id: string }): FakeSession {
	const handle = { model: structuredClone(initialModel) } as FakeSession;
	const session = {
		get model() {
			return handle.model;
		},
		getAgentId: () => `agent-${sessionId}`,
		setModel: async (next: { provider: string; id: string }) => {
			handle.model = next;
		},
		subscribe: () => () => {},
		dispose: async () => {},
		deliverIrcMessage: async () => {},
		sessionManager: {
			getSessionId: () => sessionId,
			getSessionFile: () => null,
			getOrigin: () => ({ kind: "im" as const, botSessionId: sessionId }),
			setOrigin: async () => {},
			getSessionName: () => sessionId,
			setSessionName: async () => {},
		},
	};
	handle.session = session as unknown as AgentSession;
	return handle;
}

function makeHarness() {
	const bindingA: ImBinding = {
		id: `b_${"a".repeat(16)}`,
		instanceId: INSTANCE_ID,
		platform: "telegram",
		chatId: CHAT_ID,
		threadId: "thread-a",
		userId: USER_ID,
		agentProfileId: PROFILE_ID,
		sessionId: "bot-a",
		target: { kind: "workspace", workspace: "main" },
		role: "answer",
		createdAt: "2026-12-19T00:00:00.000Z",
	};
	const bindingB: ImBinding = {
		id: `b_${"b".repeat(16)}`,
		instanceId: INSTANCE_ID,
		platform: "telegram",
		chatId: CHAT_ID,
		threadId: "thread-b",
		userId: USER_ID,
		agentProfileId: PROFILE_ID,
		sessionId: "bot-b",
		target: { kind: "workspace", workspace: "main" },
		role: "answer",
		createdAt: "2026-12-19T00:00:00.000Z",
	};
	const bindings = [bindingA, bindingB];
	const entries: BotSessionEntry[] = ["bot-a", "bot-b", "bot-c"].map(id => ({
		id,
		name: id,
		tag: "bot" as const,
		sessionFile: `${tempDir.path()}/${id}.jsonl`,
		cwd: tempDir.path(),
		workspaceAlias: "main",
		instanceId: INSTANCE_ID,
		bindingId: id === "bot-a" ? `${bindingA.id}:x` : id === "bot-b" ? `${bindingB.id}:x` : undefined,
		agentProfileId: PROFILE_ID,
		platform: "telegram",
		chatId: CHAT_ID,
		target: { kind: "workspace", workspace: "main" },
		createdAt: "2026-12-19T00:00:00.000Z",
	}));
	const sessions = new Map<string, FakeSession>([
		["bot-a", fakeSession("bot-a", { provider: "old", id: "a" })],
		["bot-b", fakeSession("bot-b", { provider: "old", id: "b" })],
		["bot-c", fakeSession("bot-c", { provider: "old", id: "c" })],
	]);
	const key = (instanceId: string, chatId: string, opts: { threadId?: string; userId?: string } = {}) =>
		[instanceId, chatId, opts.threadId ?? "", opts.userId ?? ""].join("\u0000");
	const config = {
		getWorkspaces: () => [{ alias: "main", path: tempDir.path() }],
		getImBindings: () => bindings,
		findImBinding: (instanceId: string, chatId: string, opts: { threadId?: string; userId?: string } = {}) =>
			bindings.find(
				binding =>
					binding.id !== undefined &&
					key(binding.instanceId, binding.chatId, binding) === key(instanceId, chatId, opts),
			),
		countImBindingsForSession: (sessionId: string) =>
			bindings.filter(binding => binding.sessionId === sessionId).length,
		getBotSession: (id: string) => entries.find(entry => entry.id === id),
		getBotSessions: () => entries,
		getImAgent: (id: string) => (id === PROFILE_ID ? profile : undefined),
		getChannelInstance: () => undefined,
		upsertBotSession: async (next: BotSessionEntry) => {
			const index = entries.findIndex(entry => entry.id === next.id);
			if (index >= 0) entries[index] = next;
			else entries.push(next);
		},
		patchImBinding: async (
			instanceId: string,
			chatId: string,
			patch: Partial<ImBinding>,
			opts: { threadId?: string; userId?: string } = {},
		) => {
			const existing = bindings.find(
				binding => key(binding.instanceId, binding.chatId, binding) === key(instanceId, chatId, opts),
			);
			if (!existing) throw new Error(`No binding for ${instanceId}/${chatId}`);
			Object.assign(existing, patch);
			return existing;
		},
		setImConversationModel: async (
			instanceId: string,
			chatId: string,
			model: { provider: string; model: string },
			opts: { threadId?: string; userId?: string } = {},
		) => {
			const binding = bindings.find(
				candidate => key(candidate.instanceId, candidate.chatId, candidate) === key(instanceId, chatId, opts),
			);
			if (!binding) throw new Error(`No binding for ${instanceId}/${chatId}`);
			binding.model = model;
			for (const entry of entries) if (entry.id === binding.sessionId) entry.model = model;
			return binding;
		},
	} as unknown as WebConfig;
	const coordinator = {
		getAgentId: () => "coordinator",
		sessionManager: { getSessionId: () => "coordinator-session", getSessionFile: () => null },
	} as unknown as AgentSession;
	const router = new SessionRouter({
		coordinator,
		webConfig: config,
		getLastInbound: () => null,
		sendText: async () => {},
		defaultCwd: tempDir.path(),
		createBotSessionRuntime: async entry => sessions.get(entry.id)!.session,
	});
	return { router, bindings, bindingA, bindingB, sessions };
}

function scopeFor(threadId: string) {
	return { threadId, userId: USER_ID };
}

beforeEach(() => {
	tempDir = TempDir.createSync("@pi-im-thread-control-");
	previousAgentDir = process.env.ZETA_CODING_AGENT_DIR;
	process.env.ZETA_CODING_AGENT_DIR = `${tempDir.path()}-agent`;
	__resetDirsFromEnvForTests();
});

afterEach(() => {
	if (previousAgentDir === undefined) delete process.env.ZETA_CODING_AGENT_DIR;
	else process.env.ZETA_CODING_AGENT_DIR = previousAgentDir;
	__resetDirsFromEnvForTests();
	tempDir.removeSync();
});

describe("thread-scoped IM controls", () => {
	test("!model and !status resolve the thread's own session and binding", async () => {
		const { router, bindings, sessions } = makeHarness();
		const sent: string[] = [];
		const deps = (scope: { threadId?: string; userId?: string }) => ({
			router,
			channelId: INSTANCE_ID,
			peer: CHAT_ID,
			...scope,
			sendText: async (text: string) => {
				sent.push(text);
			},
			fallback: async () => {},
			planRequest: async () => {},
			listModels: async () => [{ provider: "p", models: ["m1"] }],
			setChatModel: async (provider: string, modelId: string, callScope: { threadId?: string; userId?: string }) => {
				const target = await router.resolveChatTargetSession(INSTANCE_ID as never, CHAT_ID, callScope);
				if (!target.ok) return { ok: false as const, error: target.error };
				await target.session.setModel({ provider, id: modelId } as never);
				await router.setChatModel(INSTANCE_ID as never, CHAT_ID, { provider, model: modelId }, callScope);
				return { ok: true as const, provider, modelId };
			},
			getChatModel: async (callScope: { threadId?: string; userId?: string }) => {
				const target = await router.resolveChatTargetSession(INSTANCE_ID as never, CHAT_ID, callScope);
				if (!target.ok) return null;
				const model = target.session.model;
				return model ? { provider: model.provider, modelId: model.id } : null;
			},
		});
		try {
			await routeWorkspaceCommand("!model {1-1}", CHAT_ID, deps(scopeFor("thread-a")) as never);
			expect(sessions.get("bot-a")!.model).toEqual({ provider: "p", id: "m1" });
			expect(sessions.get("bot-b")!.model).toEqual({ provider: "old", id: "b" });
			expect(bindings[0]!.model).toEqual({ provider: "p", model: "m1" });
			expect(bindings[1]!.model).toBeUndefined();

			sent.length = 0;
			await routeWorkspaceCommand("!status", CHAT_ID, deps(scopeFor("thread-a")) as never);
			expect(sent.join("\n")).toContain("模型: [p] [m1]");
			sent.length = 0;
			await routeWorkspaceCommand("!status", CHAT_ID, deps(scopeFor("thread-b")) as never);
			expect(sent.join("\n")).toContain("模型: [old] [b]");
			expect(sent.join("\n")).not.toContain("[p] [m1]");
		} finally {
			await router.stopAll();
		}
	});

	test("im_control use_session switches only the originating thread", async () => {
		const { router, bindings } = makeHarness();
		const deps = {
			listModels: async () => [],
			setChatModel: async () => ({ ok: true as const, provider: "p", modelId: "m" }),
			getChatModel: async () => null,
			getChannelStatus: () => [],
		};
		try {
			await router.deliverToBotSession("bot-a", INSTANCE_ID as never, CHAT_ID, "hello from A", {
				chatType: "group",
				threadId: "thread-a",
				userId: USER_ID,
				messageId: "m-a",
			});
			const resolved = router.resolveImControlChat("bot-a");
			expect(resolved).toMatchObject({
				channelId: INSTANCE_ID,
				peer: CHAT_ID,
				threadId: "thread-a",
				userId: USER_ID,
			});

			const result = await runImControl(router, "bot-a", { operation: "use_session", session: "bot-c" }, deps);
			expect(result.isError).toBeUndefined();
			expect(bindings[0]!.sessionId).toBe("bot-c");
			expect(bindings[0]!.threadId).toBe("thread-a");
			// The sibling thread keeps its own session.
			expect(bindings[1]!.sessionId).toBe("bot-b");
			expect(bindings[1]!.threadId).toBe("thread-b");
		} finally {
			await router.stopAll();
		}
	});
});
