/**
 * Contract: a direct first-level Vibe worker can carry a persistent GOAL.
 *
 * The main sets/inspects/clears the goal by stable worker id; the goal lives in
 * the worker's own session journal and is restored on park/revive. The same
 * worker id is reused throughout — no goal operation spawns an agent or mints
 * a new id. Foreign and nested workers reject.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as path from "node:path";
import { Agent, type AgentTool } from "@linxiraos/pi-agent-core";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import { TempDir } from "@linxiraos/pi-utils";
import { type } from "@linxiraos/zeta-schema";
import { AsyncJobManager } from "../../src/async/job-manager";
import { Settings } from "../../src/config/settings";
import { ModelRegistry } from "../../src/config/model-registry";
import { assignWorkerGoal, clearWorkerGoal } from "../../src/goals/worker-goal";
import { AgentLifecycleManager } from "../../src/registry/agent-lifecycle";
import { AgentRegistry } from "../../src/registry/agent-registry";
import { AgentSession } from "../../src/session/agent-session";
import { isLocalAgentSession } from "../../src/session/agent-session-handle";
import { AuthStorage } from "../../src/session/auth-storage";
import { SessionManager } from "../../src/session/session-manager";
import { createTools, type ToolSession } from "../../src/tools";
import { BUILTIN_TOOL_NAMES } from "../../src/tools/builtin-names";
import { createVibeTools, VIBE_TOOL_NAMES, VibeGoalTool } from "../../src/tools/vibe";
import { VibeSessionRegistry } from "../../src/vibe/runtime";

const OWNER_ID = "goal-main";
const PARENT_SESSION = "goal-parent";

function stubTool(name: string): AgentTool {
	return {
		name,
		label: name,
		description: `${name} tool`,
		parameters: type({}),
		strict: true,
		async execute() {
			return { content: [{ type: "text" as const, text: `${name} executed` }] };
		},
	};
}

describe("vibe worker goal", () => {
	let directory: TempDir;
	let authStorage: AuthStorage;
	let modelRegistry: ModelRegistry;
	let settings: Settings;
	let jobManager: AsyncJobManager;
	let parent: ToolSession;
	const sessions: AgentSession[] = [];

	beforeEach(async () => {
		directory = TempDir.createSync("@vibe-worker-goal-");
		settings = Settings.isolated({ "spelling.autocomplete": "off" });
		authStorage = await AuthStorage.create(path.join(directory.path(), "auth.db"));
		modelRegistry = new ModelRegistry(authStorage, path.join(directory.path(), "models.yml"));
		jobManager = new AsyncJobManager({ onJobComplete: () => {} });
		parent = {
			cwd: directory.path(),
			settings,
			asyncJobManager: jobManager,
			hasUI: false,
			getAgentId: () => OWNER_ID,
			getSessionId: () => PARENT_SESSION,
			getSessionFile: () => null,
		} as unknown as ToolSession;
	});

	afterEach(async () => {
		for (const session of sessions) {
			try {
				await session.dispose();
			} catch {
				// Already disposed by a park.
			}
		}
		sessions.length = 0;
		await jobManager.dispose({ timeoutMs: 100 });
		VibeSessionRegistry.resetGlobalForTests();
		AgentLifecycleManager.resetGlobalForTests();
		AgentRegistry.resetGlobalForTests();
		authStorage.close();
		directory.removeSync();
	});

	function newSession(sessionManager: SessionManager): AgentSession {
		const model = getBundledModel("anthropic", "claude-sonnet-4-5");
		if (!model) throw new Error("Expected claude-sonnet-4-5 in the bundled catalog");
		const agent = new Agent({ initialState: { model, systemPrompt: ["worker"], tools: [] } });
		const session = new AgentSession({ agent, sessionManager, settings, modelRegistry });
		session.subscribe(() => {});
		sessions.push(session);
		return session;
	}

	/** A direct first-level worker with its own transcript, lifecycle adoption, and revive path. */
	function makeWorker(options?: { id?: string; ownerId?: string; parentSessionId?: string; parentId?: string }): {
		id: string;
		live: AgentSession;
		file: string;
		revives: () => number;
	} {
		const id = options?.id ?? "WorkerA";
		const sessionManager = SessionManager.create(directory.path(), path.join(directory.path(), `agent-${id}`));
		const live = newSession(sessionManager);
		const file = sessionManager.getSessionFile();
		if (!file) throw new Error("Expected a persisted worker transcript");
		let revives = 0;
		const ref = AgentRegistry.global().register({
			id,
			displayName: id,
			kind: "sub",
			parentId: options?.parentId ?? options?.ownerId ?? OWNER_ID,
			session: live,
			sessionFile: file,
			status: "idle",
		});
		AgentLifecycleManager.global().adopt(
			id,
			{
				idleTtlMs: 60_000,
				revive: async () => {
					revives += 1;
					return newSession(
						await SessionManager.open(file, undefined, undefined, {
							suppressBreadcrumb: true,
							throwIfMissing: true,
						}),
					);
				},
			},
			ref,
		);
		VibeSessionRegistry.global().registerRecordForTests({
			id,
			ownerId: options?.ownerId ?? OWNER_ID,
			parentSessionId: options?.parentSessionId ?? PARENT_SESSION,
			state: "idle",
			childSessionFile: file,
		});
		return { id, live, file, revives: () => revives };
	}

	it("sets, reports, and clears a goal without changing the worker id", async () => {
		const registry = VibeSessionRegistry.global();
		const worker = makeWorker();

		const set = await registry.goal(parent, {
			session: worker.id,
			op: "set",
			objective: "ship the migration",
			tokenBudget: 10_000,
		});
		expect(set.id).toBe(worker.id);
		expect(set.active).toBe(true);
		expect(set.complete).toBe(false);
		expect(set.goal?.objective).toBe("ship the migration");
		expect(set.goal?.tokenBudget).toBe(10_000);
		expect(set.remainingTokens).toBe(10_000);
		expect(worker.live.getGoalModeState()?.enabled).toBe(true);
		expect(worker.live.getGoalModeState()?.goal.objective).toBe("ship the migration");

		const got = await registry.goal(parent, { session: worker.id, op: "get" });
		expect(got.id).toBe(worker.id);
		expect(got.goal?.id).toBe(set.goal?.id);
		expect(got.active).toBe(true);
		expect(got.remainingTokens).toBe(10_000);
		expect(AgentRegistry.global().get(worker.id)?.id).toBe(worker.id);
		expect(registry.listIds(parent)).toEqual([worker.id]);

		// Re-setting the same objective and budget is a no-op: accumulated usage
		// and the goal identity stay put.
		const repeated = await registry.goal(parent, {
			session: worker.id,
			op: "set",
			objective: "ship the migration",
			tokenBudget: 10_000,
		});
		expect(repeated.goal?.id).toBe(set.goal?.id);

		const cleared = await registry.goal(parent, { session: worker.id, op: "clear" });
		expect(cleared.id).toBe(worker.id);
		expect(cleared.goal?.status).toBe("dropped");
		expect(cleared.active).toBe(false);
		expect(worker.live.getGoalModeState()).toBeUndefined();
		expect(AgentRegistry.global().get(worker.id)?.id).toBe(worker.id);
		expect(registry.listIds(parent)).toEqual([worker.id]);
	});

	it("keeps the assigned goal and worker id across a settled turn and park/revive", async () => {
		const registry = VibeSessionRegistry.global();
		const worker = makeWorker();
		const set = await registry.goal(parent, {
			session: worker.id,
			op: "set",
			objective: "finish the migration",
		});
		if (!set.goal) throw new Error("Expected a goal");

		// A goal turn settles without dropping the goal.
		worker.live.goalRuntime.onTurnStart("turn-1", { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
		await worker.live.goalRuntime.onAgentEnd({
			turnCompleted: true,
			currentUsage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		});
		expect(worker.live.getGoalModeState()?.goal.id).toBe(set.goal.id);

		await AgentLifecycleManager.global().park(worker.id);
		expect(AgentRegistry.global().get(worker.id)?.status).toBe("parked");
		expect(worker.revives()).toBe(0);

		const got = await registry.goal(parent, { session: worker.id, op: "get" });
		expect(got.id).toBe(worker.id);
		expect(got.active).toBe(true);
		expect(got.goal?.id).toBe(set.goal.id);
		expect(got.goal?.objective).toBe("finish the migration");
		expect(worker.revives()).toBe(1);

		const revived = AgentRegistry.global().get(worker.id)?.session;
		if (!revived || !isLocalAgentSession(revived)) throw new Error("Expected a revived local worker session");
		expect(revived.getGoalModeState()?.enabled).toBe(true);
		expect(revived.getGoalModeState()?.goal.id).toBe(set.goal.id);
		expect(revived.goalRuntime.buildActivePrompt()).toContain("finish the migration");
		expect(registry.listIds(parent)).toEqual([worker.id]);
	});

	it("rejects foreign and nested workers", async () => {
		const registry = VibeSessionRegistry.global();
		makeWorker({ id: "Mine" });
		makeWorker({ id: "Nested", parentId: "Mine" });
		makeWorker({ id: "Foreign", ownerId: "other-main", parentSessionId: "other-session" });

		await expect(registry.goal(parent, { session: "Foreign", op: "get" })).rejects.toThrow(/Unknown vibe session/);
		await expect(registry.goal(parent, { session: "Nested", op: "set", objective: "take over" })).rejects.toThrow(
			/direct first-level worker/,
		);

		const otherParent = {
			...(parent as object),
			getAgentId: () => "other-main",
			getSessionId: () => "other-session",
		} as unknown as ToolSession;
		await expect(registry.goal(otherParent, { session: "Mine", op: "get" })).rejects.toThrow(/Unknown vibe session/);
	});

	it("adds only the goal tool when assigning a goal", async () => {
		const model = getBundledModel("anthropic", "claude-sonnet-4-5");
		if (!model) throw new Error("Expected claude-sonnet-4-5 in the bundled catalog");
		const session = new AgentSession({
			agent: new Agent({ initialState: { model, systemPrompt: ["worker"], tools: [] } }),
			sessionManager: SessionManager.inMemory(),
			settings,
			modelRegistry,
			toolRegistry: new Map([
				["read", stubTool("read")],
				["time", stubTool("time")],
				["goal", stubTool("goal")],
			]),
			builtInToolNames: ["read", "time", "goal"],
		});
		session.subscribe(() => {});
		sessions.push(session);
		await session.setActiveToolsByName(["read", "time"]);

		const set = await assignWorkerGoal(session, { objective: "audit the surface" });
		expect(set.enabled).toBe(true);
		expect(session.getEnabledToolNames().toSorted()).toEqual(["goal", "read", "time"]);
		expect(session.getEnabledToolNames()).not.toContain("task");
		expect(session.getEnabledToolNames().some(name => name.startsWith("vibe_"))).toBe(false);

		await clearWorkerGoal(session);
		expect(session.getEnabledToolNames().toSorted()).toEqual(["read", "time"]);
	});

	it("exposes goal control through the vibe_goal tool", async () => {
		const worker = makeWorker();
		const tool = new VibeGoalTool(parent);
		expect(tool.name).toBe("vibe_goal");

		const set = await tool.execute("call-set", {
			session: worker.id,
			op: "set",
			objective: "drive through the tool",
		});
		expect(set.details?.goal?.id).toBe(worker.id);
		expect(set.details?.goal?.goal?.objective).toBe("drive through the tool");
		expect(set.content[0]?.type === "text" ? set.content[0].text : "").toContain("drive through the tool");

		const got = await tool.execute("call-get", { session: worker.id, op: "get" });
		expect(got.details?.goal?.active).toBe(true);

		const cleared = await tool.execute("call-clear", { session: worker.id, op: "clear" });
		expect(cleared.details?.goal?.goal?.status).toBe("dropped");
	});

	it("injects the registered worker tools, including time", async () => {
		const toolSession = {
			cwd: directory.path(),
			settings,
			hasUI: false,
			getSessionFile: () => null,
			getSessionSpawns: () => "*",
			taskDepth: 1,
		} as unknown as ToolSession;
		const tools = await createTools(toolSession);
		const active = tools.map(tool => tool.name);
		expect(BUILTIN_TOOL_NAMES).toEqual(expect.arrayContaining(["time", "calendar", "board"]));
		expect(active).toContain("time");
		// Calendar is a registered discoverable tool; board stays off outside
		// Team mode, so a vibe worker must not inherit it.
		const registered = new Set([
			...active,
			...(toolSession.toolRegistry?.keys() ?? []),
			...(toolSession.toolCommands?.mountedNames ?? []),
		]);
		expect([...registered]).toEqual(expect.arrayContaining(["calendar", "time"]));
		expect([...registered]).not.toContain("board");
		// Worker sessions must not inherit main-only control tools.
		expect(active).not.toContain("goal");
		expect(active.some(name => name.startsWith("vibe_"))).toBe(false);

		const controlTools = createVibeTools(parent).map(tool => tool.name);
		expect(controlTools.toSorted()).toEqual([...VIBE_TOOL_NAMES].toSorted());
		expect(VIBE_TOOL_NAMES).toContain("vibe_goal");
	});
});
