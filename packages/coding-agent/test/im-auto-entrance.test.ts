/**
 * First-contact group entrances:
 *
 * - an unbound chat materializes a binding from the instance's one
 *   `agentProfile`, never a second agent target;
 * - a repeat message on the same entrance reuses that conversation;
 * - another group entrance of the same bot inherits the same profile but gets
 *   its own entrance-scoped conversation.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils";
import type { ImBinding } from "../src/channels/im-config";
import { targetScopedBindingId } from "../src/channels/im-config";
import { SessionRouter } from "../src/channels/session-router";
import type { BotSessionEntry, WebConfig } from "../src/config/web-config";
import type { AgentSession } from "../src/session/agent-session";

const INSTANCE_ID = "fs-entrances";
const PROFILE_ID = "default";

let tempDir: TempDir;

interface Store {
	bindings: ImBinding[];
	entries: BotSessionEntry[];
	upserts: number;
}

function createRouter(cwd: string): { router: SessionRouter; store: Store } {
	const store: Store = { bindings: [], entries: [], upserts: 0 };
	const instance = {
		id: INSTANCE_ID,
		platform: "feishu" as const,
		label: "Feishu",
		enabled: true,
		agentProfile: PROFILE_ID,
		allow: { peers: [] },
		credentials: {},
	};
	const profile = {
		id: PROFILE_ID,
		label: "Default",
		location: { kind: "workspace" as const, workspace: "main" },
	};
	const bindingKey = (instanceId: string, chatId: string): string => `${instanceId}\u0000${chatId}`;
	const upsert = (binding: ImBinding): void => {
		const index = store.bindings.findIndex(
			entry =>
				entry.id === binding.id ||
				bindingKey(entry.instanceId, entry.chatId) === bindingKey(binding.instanceId, binding.chatId),
		);
		if (index >= 0) store.bindings[index] = binding;
		else store.bindings.push(binding);
	};
	const config = {
		getWorkspaces: () => [{ alias: "main", path: cwd }],
		getImBindings: () => store.bindings,
		findImBinding: (instanceId: string, chatId: string, opts: { threadId?: string; userId?: string } = {}) =>
			store.bindings.find(
				binding =>
					binding.instanceId === instanceId &&
					binding.chatId === chatId &&
					binding.threadId === opts.threadId &&
					binding.userId === opts.userId,
			),
		countImBindingsForSession: (sessionId: string) =>
			store.bindings.filter(binding => binding.sessionId === sessionId).length,
		getBotSession: (id: string) => store.entries.find(entry => entry.id === id),
		getBotSessions: () => store.entries,
		getChannelInstance: (id: string) => (id === INSTANCE_ID ? instance : undefined),
		getImAgent: (id: string) => (id === PROFILE_ID ? profile : undefined),
		upsertBotSession: async (entry: BotSessionEntry) => {
			store.upserts += 1;
			const index = store.entries.findIndex(existing => existing.id === entry.id);
			if (index >= 0) store.entries[index] = entry;
			else store.entries.push(entry);
		},
		patchImBinding: async (
			instanceId: string,
			chatId: string,
			patch: Partial<ImBinding>,
			opts: { threadId?: string; userId?: string } = {},
		) => {
			const existing = store.bindings.find(
				binding =>
					binding.instanceId === instanceId &&
					binding.chatId === chatId &&
					binding.threadId === opts.threadId &&
					binding.userId === opts.userId,
			);
			const next: ImBinding = existing
				? { ...existing, ...patch }
				: {
						id: `b_${String(store.bindings.length + 1).padStart(16, "a")}`,
						instanceId,
						platform: "feishu",
						chatId,
						agentProfileId: PROFILE_ID,
						sessionId: `draft-${store.bindings.length + 1}`,
						target: profile.location,
						role: "answer",
						createdAt: "2026-12-05T00:00:00.000Z",
						...patch,
					};
			upsert(next);
			return next;
		},
	} as unknown as WebConfig;
	const coordinator = {
		getAgentId: () => "Main-entrance",
		sessionManager: { getSessionId: () => "coordinator-session", getSessionFile: () => null },
	} as unknown as AgentSession;
	const router = new SessionRouter({
		coordinator,
		webConfig: config,
		getLastInbound: () => null,
		sendText: async () => {},
		defaultCwd: cwd,
		listAgentTargets: () => [],
	});
	return { router, store };
}

beforeEach(() => {
	tempDir = TempDir.createSync("@pi-im-entrance-");
});

afterEach(() => {
	tempDir.removeSync();
});

describe("auto-entrance first contact", () => {
	test("a group entrance inherits the instance profile and reuses its conversation", async () => {
		const cwd = tempDir.path();
		const { router, store } = createRouter(cwd);
		try {
			const first = await router.resolveChatTarget(INSTANCE_ID as never, "oc-group-a");
			expect(first.kind).toBe("bot");
			if (first.kind !== "bot") throw new Error(`expected a bot target, got ${first.kind}`);
			expect(store.bindings).toHaveLength(1);
			expect(store.bindings[0]).toMatchObject({
				instanceId: INSTANCE_ID,
				chatId: "oc-group-a",
				agentProfileId: PROFILE_ID,
				role: "answer",
			});
			expect(store.entries).toHaveLength(1);
			expect(store.entries[0]).toMatchObject({
				id: first.id,
				instanceId: INSTANCE_ID,
				agentProfileId: PROFILE_ID,
				bindingId: targetScopedBindingId(store.bindings[0]!),
			});

			const repeat = await router.resolveChatTarget(INSTANCE_ID as never, "oc-group-a");
			expect(repeat).toEqual(first);
			expect(store.bindings).toHaveLength(1);
			expect(store.entries).toHaveLength(1);
			expect(store.upserts).toBe(1);
		} finally {
			await router.stopAll();
		}
	});

	test("a second group entrance never becomes a second agent target", async () => {
		const cwd = tempDir.path();
		const { router, store } = createRouter(cwd);
		try {
			const first = await router.resolveChatTarget(INSTANCE_ID as never, "oc-group-a");
			const second = await router.resolveChatTarget(INSTANCE_ID as never, "oc-group-b");
			expect(first.kind).toBe("bot");
			expect(second.kind).toBe("bot");
			if (first.kind !== "bot" || second.kind !== "bot") throw new Error("expected two bot targets");
			expect(second.id).not.toBe(first.id);
			expect(router.agentTargetFor(INSTANCE_ID as never, "oc-group-b")).toBeUndefined();
			expect(store.bindings.map(binding => binding.agentProfileId)).toEqual([PROFILE_ID, PROFILE_ID]);
			expect(store.entries.map(entry => entry.agentProfileId)).toEqual([PROFILE_ID, PROFILE_ID]);
			expect(store.entries.map(entry => entry.id).sort()).toEqual([first.id, second.id].sort());
		} finally {
			await router.stopAll();
		}
	});
});
