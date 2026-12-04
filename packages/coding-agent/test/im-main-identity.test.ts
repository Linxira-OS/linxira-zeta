/**
 * External IM identity boundaries:
 *
 * - `@agent use`/`resolveChatTarget` never bind a worker/subagent id;
 * - a room binding always resolves to its main conversation even when a
 *   runtime agent override exists;
 * - a binding whose conversation id is a registered worker is refused.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils";
import type { ImBinding } from "../src/channels/im-config";
import { targetScopedBindingId } from "../src/channels/im-config";
import { SessionRouter } from "../src/channels/session-router";
import type { BotSessionEntry, WebConfig } from "../src/config/web-config";
import { AgentRegistry } from "../src/registry/agent-registry";
import type { AgentSession } from "../src/session/agent-session";

let tempDir: TempDir;
let registered: string[];
let mainId: string;
let workerId: string;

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

function binding(patch: Partial<ImBinding> = {}): ImBinding {
	return {
		id: `b_${"a".repeat(16)}`,
		instanceId: "tg",
		platform: "telegram",
		chatId: "chat1",
		agentProfileId: "default",
		sessionId: "conversation-1",
		target: { kind: "workspace", workspace: "main" },
		role: "answer",
		createdAt: "2026-12-04T00:00:00.000Z",
		...patch,
	};
}

function entryFor(row: ImBinding, cwd: string): BotSessionEntry {
	return {
		id: row.sessionId,
		name: "Conversation",
		tag: "bot",
		sessionFile: path.join(cwd, `${row.sessionId}.jsonl`),
		cwd,
		workspaceAlias: "main",
		instanceId: row.instanceId,
		bindingId: targetScopedBindingId(row),
		agentProfileId: row.agentProfileId,
		target: row.target,
		createdAt: row.createdAt,
	};
}

function createRouter(row: ImBinding, cwd: string): SessionRouter {
	const entry = entryFor(row, cwd);
	const config = {
		getWorkspaces: () => [],
		getImBindings: () => [row],
		findImBinding: () => row,
		countImBindingsForSession: () => 1,
		getBotSession: (id: string) => (id === entry.id ? entry : undefined),
		getChannelInstance: () => ({ id: "tg", platform: "telegram", label: "Telegram", enabled: true }),
		getImAgent: () => ({ id: "default", label: "Default" }),
		upsertBotSession: async () => {},
		patchImBinding: async () => row,
	} as unknown as WebConfig;
	const coordinator = {
		getAgentId: () => mainId,
		sessionManager: { getSessionId: () => "coordinator-session", getSessionFile: () => null },
	} as unknown as AgentSession;
	return new SessionRouter({
		coordinator,
		webConfig: config,
		getLastInbound: () => null,
		sendText: async () => {},
		defaultCwd: cwd,
		listAgentTargets: () => [
			{ address: workerId, id: workerId, role: "sub", status: "idle", local: true },
			{ address: mainId, id: mainId, role: "main", status: "idle", local: true },
		],
	});
}

beforeEach(() => {
	tempDir = TempDir.createSync("@pi-im-identity-");
	mainId = `Main-${Math.random().toString(36).slice(2, 8)}`;
	workerId = `Worker-${Math.random().toString(36).slice(2, 8)}`;
	registered = [];
	register(mainId, "main");
	register(workerId, "sub", mainId);
});

afterEach(() => {
	for (const id of registered.splice(0)) AgentRegistry.global().unregister(id);
	tempDir.removeSync();
});

describe("external IM main identity", () => {
	test("refuses a worker id as an @agent target", async () => {
		const router = createRouter(binding({ room: undefined }), tempDir.path());
		try {
			const rejected = await router.setAgentTarget("tg" as never, "chat1", workerId);
			expect(rejected.ok).toBe(false);
			if (rejected.ok) throw new Error("expected a worker target to be refused");
			expect(rejected.error).toMatch(/main agent/);
			expect(router.agentTargetFor("tg" as never, "chat1")).toBeUndefined();

			const accepted = await router.setAgentTarget("tg" as never, "chat1", mainId);
			expect(accepted).toEqual({ ok: true, target: mainId });
		} finally {
			await router.stopAll();
		}
	});

	test("a room binding always resolves its main conversation, ignoring @agent", async () => {
		const router = createRouter(binding({ room: "team" }), tempDir.path());
		try {
			expect(await router.setAgentTarget("tg" as never, "chat1", mainId)).toEqual({ ok: true, target: mainId });
			expect(router.agentTargetFor("tg" as never, "chat1")).toBe(mainId);
			expect(await router.resolveChatTarget("tg" as never, "chat1")).toEqual({ kind: "bot", id: "conversation-1" });
		} finally {
			await router.stopAll();
		}
	});

	test("a main-only chat still honors an explicit main @agent target", async () => {
		const router = createRouter(binding({ room: undefined }), tempDir.path());
		try {
			await router.setAgentTarget("tg" as never, "chat1", mainId);
			expect(await router.resolveChatTarget("tg" as never, "chat1")).toEqual({
				kind: "agent",
				target: mainId,
				local: true,
			});
		} finally {
			await router.stopAll();
		}
	});

	test("a binding whose conversation id is a registered worker is refused", async () => {
		const router = createRouter(binding({ sessionId: workerId, room: "team" }), tempDir.path());
		try {
			const ensured = await router.ensureImBindingSession(binding({ sessionId: workerId, room: "team" }));
			expect(ensured.ok).toBe(false);
			if (ensured.ok) throw new Error("expected a worker conversation to be refused");
			expect(ensured.error).toMatch(/main conversation/);
			const target = await router.resolveChatTarget("tg" as never, "chat1");
			expect(target.kind).toBe("unavailable");
		} finally {
			await router.stopAll();
		}
	});
});
