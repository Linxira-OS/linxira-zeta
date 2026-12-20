import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { TempDir } from "@linxiraos/pi-utils";
import type { BotSessionEntry, WebConfig } from "../src/config/web-config";
import type { AgentSession } from "../src/session/agent-session";
import type { ImBinding } from "../src/channels/im-config";
import { resolveImMemoryScopes } from "../src/agent-profile";
import { SessionRouter } from "../src/channels/session-router";

const INSTANCE_ID = "feishu-scopes";
const PROFILE_ID = "companion";
let tempDir: TempDir;

function makeRouter(cwd: string) {
	const bindings: ImBinding[] = [];
	const entries: BotSessionEntry[] = [];
	const profile = {
		id: PROFILE_ID,
		label: "Companion",
		persona: { mode: "inline" as const, text: "test persona" },
		location: { kind: "workspace" as const, workspace: "main" },
		tools: { builtin: [], extensions: [], customTools: [], mcpServers: [], skills: [], commands: [] },
		memory: {},
	};
	const config = {
		getWorkspaces: () => [{ alias: "main", path: cwd }],
		getImBindings: () => bindings,
		findImBinding: (instanceId: string, chatId: string, opts: { threadId?: string; userId?: string } = {}) =>
			bindings.find(
				binding =>
					binding.instanceId === instanceId &&
					binding.chatId === chatId &&
					binding.threadId === opts.threadId &&
					binding.userId === opts.userId,
			),
		countImBindingsForSession: (sessionId: string) =>
			bindings.filter(binding => binding.sessionId === sessionId).length,
		getBotSession: (id: string) => entries.find(entry => entry.id === id),
		getBotSessions: () => entries,
		getChannelInstance: () => undefined,
		getImAgent: (id: string) => (id === PROFILE_ID ? profile : undefined),
		upsertBotSession: async (entry: BotSessionEntry) => {
			const index = entries.findIndex(existing => existing.id === entry.id);
			if (index >= 0) entries[index] = entry;
			else entries.push(entry);
		},
		patchImBinding: async (
			_instanceId: string,
			_chatId: string,
			patch: Partial<ImBinding>,
			opts: { threadId?: string; userId?: string } = {},
		) => {
			const existing = bindings.find(
				binding => binding.threadId === opts.threadId && binding.userId === opts.userId,
			);
			if (existing) {
				Object.assign(existing, patch);
				return existing;
			}
			const next: ImBinding = {
				id: `b_${String(bindings.length + 1).padStart(16, "a")}`,
				instanceId: INSTANCE_ID,
				platform: "feishu",
				chatId: "chat",
				agentProfileId: PROFILE_ID,
				sessionId: "draft",
				target: { kind: "workspace", workspace: "main" },
				role: "answer",
				createdAt: "2026-12-19T00:00:00.000Z",
				...patch,
			};
			bindings.push(next);
			return next;
		},
	} as unknown as WebConfig;
	const coordinator = {
		getAgentId: () => "Main",
		sessionManager: { getSessionId: () => "coordinator", getSessionFile: () => null },
	} as unknown as AgentSession;
	const router = new SessionRouter({
		coordinator,
		webConfig: config,
		getLastInbound: () => null,
		sendText: async () => {},
		defaultCwd: cwd,
		listAgentTargets: () => [],
	});
	return { router, entries, bindings };
}

function binding(overrides: Partial<ImBinding> = {}): ImBinding {
	return {
		id: `b_${"d".repeat(16)}`,
		instanceId: INSTANCE_ID,
		platform: "feishu",
		chatId: "chat-1",
		agentProfileId: PROFILE_ID,
		sessionId: "conv-1",
		target: { kind: "workspace", workspace: "main" },
		role: "answer",
		createdAt: "2026-12-19T00:00:00.000Z",
		...overrides,
	};
}

beforeEach(() => {
	tempDir = TempDir.createSync("@memory-scope-routing-");
});

afterEach(() => {
	tempDir.removeSync();
});

describe("IM router route context reaches memory scopes", () => {
	test("a DM delivery stores chatType and resolves the private-DM scope", async () => {
		const { router, entries } = makeRouter(tempDir.path());
		try {
			const row = binding();
			const ensured = await router.ensureImBindingSession(row, { chatType: "dm" });
			expect(ensured.ok).toBe(true);
			const entry = entries[0]!;
			expect(entry.chatType).toBe("dm");
			const options = await router.agentProfileForEntry(entry);
			expect(options?.memoryScopes?.conversation.kind).toBe("private-dm");
			const expected = resolveImMemoryScopes({
				instanceId: INSTANCE_ID,
				profileId: PROFILE_ID,
				conversationId: entry.bindingId!,
				kind: "dm",
			});
			expect(options?.memoryScopes?.conversation.key).toBe(expected.conversation.key);
			expect(expected.conversation.key.startsWith("im-dm:")).toBe(true);
		} finally {
			await router.stopAll();
		}
	});

	test("a thread group delivery qualifies the conversation key", async () => {
		const { router, entries } = makeRouter(tempDir.path());
		try {
			const row = binding({ threadId: "thread-2" });
			const ensured = await router.ensureImBindingSession(row, { chatType: "group", threadId: "thread-2" });
			expect(ensured.ok).toBe(true);
			const entry = entries[0]!;
			expect(entry.chatType).toBe("group");
			expect(entry.threadId).toBe("thread-2");
			const options = await router.agentProfileForEntry(entry);
			expect(options?.memoryScopes?.conversation.kind).toBe("conversation");
			const expected = resolveImMemoryScopes({
				instanceId: INSTANCE_ID,
				profileId: PROFILE_ID,
				conversationId: entry.bindingId!,
				kind: "group",
				threadId: "thread-2",
			});
			expect(options?.memoryScopes?.conversation.key).toBe(expected.conversation.key);
			expect(expected.conversation.key).toContain(":thread:thread-2");
		} finally {
			await router.stopAll();
		}
	});

	test("a shared conversation that had a group entrance never becomes a private DM", async () => {
		const { router, entries } = makeRouter(tempDir.path());
		try {
			const row = binding();
			await router.ensureImBindingSession(row, { chatType: "group" });
			await router.ensureImBindingSession(row, { chatType: "dm" });
			const entry = entries[0]!;
			expect(entry.chatType).toBe("group");
			const options = await router.agentProfileForEntry(entry);
			expect(options?.memoryScopes?.conversation.kind).toBe("conversation");
			expect(options?.memoryScopes?.conversation.key.startsWith("im-dm:")).toBe(false);
		} finally {
			await router.stopAll();
		}
	});

	test("an unclassified/unresolved entrance never resolves the private-DM scope", async () => {
		const { router, entries } = makeRouter(tempDir.path());
		try {
			const row = binding();
			await router.ensureImBindingSession(row, {});
			const entry = entries[0]!;
			expect(entry.chatType).toBeUndefined();
			const options = await router.agentProfileForEntry(entry);
			expect(options?.memoryScopes?.conversation.kind).toBe("conversation");
			expect(options?.memoryScopes?.conversation.key.startsWith("im-dm:")).toBe(false);
		} finally {
			await router.stopAll();
		}
	});
});
