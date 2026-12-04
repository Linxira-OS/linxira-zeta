/**
 * Room-bound command guards:
 *
 * - workspace/session/agent-switch/work bypass commands are refused with a
 *   clear Main-only escape hatch;
 * - the room is read from the chat binding when the caller does not pass it;
 * - safe commands (!model, !status, !lang, !help) still work;
 * - !model is main-scoped and tells the user workers keep their own models.
 */
import { describe, expect, test } from "bun:test";
import type { SessionRouter } from "../src/channels/session-router";
import { routeWorkspaceCommand, type WorkspaceRouterDeps } from "../src/channels/workspace-router";

interface Harness {
	deps: WorkspaceRouterDeps;
	sent: string[];
	calls: string[];
}

function harness(
	options: { room?: WorkspaceRouterDeps["room"]; router?: Partial<SessionRouter> | null } = {},
): Harness {
	const sent: string[] = [];
	const calls: string[] = [];
	const router =
		options.router === undefined || options.router === null
			? (options.router ?? null)
			: (options.router as SessionRouter);
	const deps: WorkspaceRouterDeps = {
		router,
		...(options.room ? { room: options.room } : {}),
		channelId: "tg",
		instanceId: "tg",
		peer: "chat1",
		threadId: "th1",
		userId: "u1",
		sendText: async text => {
			sent.push(text);
		},
		fallback: async () => {},
		planRequest: async () => {},
		channelStatus: () => [{ id: "tg", running: true }],
		listModels: async () => [{ provider: "provider", models: ["model-a"] }],
		setChatModel: async (provider, modelId) => {
			calls.push(`model:${provider}/${modelId}`);
			return { ok: true, provider, modelId };
		},
		getChatModel: async () => ({ provider: "provider", modelId: "model-a" }),
	};
	return { deps, sent, calls };
}

function mutatingRouter(calls: string[]): Partial<SessionRouter> {
	return {
		imRoomModeFor: () => "team",
		requestWorkspaceSwitch: async () => {
			calls.push("requestWorkspaceSwitch");
			throw new Error("must not switch a room-bound chat");
		},
		requestWorkspaceUnbind: async () => {
			calls.push("requestWorkspaceUnbind");
			throw new Error("must not unbind a room-bound chat");
		},
		setActiveBotSession: async () => {
			calls.push("setActiveBotSession");
			throw new Error("must not switch a room-bound chat");
		},
		setAgentTarget: async () => {
			calls.push("setAgentTarget");
			throw new Error("must not redirect a room-bound chat");
		},
		deliverDirect: async () => {
			calls.push("deliverDirect");
			throw new Error("must not deliver around a room-bound chat");
		},
	};
}

describe("room-bound skip commands", () => {
	for (const [label, command] of [
		["workspace switch", "!workspace use other"],
		["workspace bind", "!workspace bind other"],
		["session switch", "!session use 1-1"],
		["agent override", "!agent use Worker-1"],
		["workspace task", "!work workspace:other do it"],
		["shortcut", "*other"],
	] as const) {
		test(`refuses ${label} before touching the router`, async () => {
			const calls: string[] = [];
			const h = harness({ room: "team", router: mutatingRouter(calls) });
			expect(await routeWorkspaceCommand(command, "chat1", h.deps)).toBe(true);
			expect(calls).toEqual([]);
			expect(h.sent.at(-1)).toMatch(/would bypass the room and is disabled/);
			expect(h.sent.at(-1)).toContain("Main only");
		});
	}

	test("resolves the room from the binding when the caller omits it", async () => {
		const h = harness({ router: mutatingRouter([]) });
		expect(await routeWorkspaceCommand("!workspace use other", "chat1", h.deps)).toBe(true);
		expect(h.sent.at(-1)).toContain("Team group");
		expect(h.sent.at(-1)).toMatch(/bypass the room/);
	});

	test("!agent list stays readable while !agent use is refused", async () => {
		const h = harness({
			room: "team",
			router: {
				listAgentTargets: async () => [],
				agentTargetFor: () => undefined,
				bindingFor: async () => "main",
			} as Partial<SessionRouter>,
		});
		expect(await routeWorkspaceCommand("!agent list", "chat1", h.deps)).toBe(true);
		expect(h.sent.at(-1)).toContain("Agents: none visible.");
		expect(await routeWorkspaceCommand("!agent use Worker-1", "chat1", h.deps)).toBe(true);
		expect(h.sent.at(-1)).toMatch(/bypass the room/);
	});

	test("plain !work is refused too, so no task dispatch bypasses the room", async () => {
		const h = harness({ room: "team" });
		expect(await routeWorkspaceCommand("!work summarize", "chat1", h.deps)).toBe(true);
		expect(h.sent.at(-1)).toMatch(/!work would bypass the room/);
	});
});

describe("room-bound safe commands", () => {
	test("!help remains available", async () => {
		const h = harness({ room: "team" });
		expect(await routeWorkspaceCommand("!help", "chat1", h.deps)).toBe(true);
		expect(h.sent.at(-1)).toContain("Zeta bot commands");
	});

	test("!status shows the room and remains available", async () => {
		const h = harness({ room: "mains" });
		expect(await routeWorkspaceCommand("!status", "chat1", h.deps)).toBe(true);
		expect(h.sent.at(-1)).toContain("主会话 · Main peers");
	});

	test("!lang remains available", async () => {
		const h = harness({
			room: "team",
			router: {
				setLanguage: async () => {},
			} as Partial<SessionRouter>,
		});
		expect(await routeWorkspaceCommand("!lang en", "chat1", h.deps)).toBe(true);
		expect(h.sent.at(-1)).toBe("Reply language set to English for this chat.");
	});

	test("!model switches only the main session and names worker scope", async () => {
		const h = harness({ room: "team" });
		expect(await routeWorkspaceCommand("!model {1-1}", "chat1", h.deps)).toBe(true);
		expect(h.calls).toEqual(["model:provider/model-a"]);
		expect(h.sent.at(-1)).toContain("workers keep their own models");
		expect(h.sent.at(-1)).toContain("provider");
	});

	test("!model listing names the main-only scope", async () => {
		const h = harness({ room: "team" });
		expect(await routeWorkspaceCommand("!model", "chat1", h.deps)).toBe(true);
		expect(h.sent.at(-1)).toContain("worker 保留各自模型");
	});
});
