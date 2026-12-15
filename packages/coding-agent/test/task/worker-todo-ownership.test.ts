/**
 * End-to-end worker-owned TODO behavior on a real session: an `ownsTodo`
 * first-level worker gets `todo` even with structured yield output, persists
 * its plan in its own session JSONL, survives warm revive, keeps the plan on a
 * new assignment while receiving a hidden replan signal, and cannot be mutated
 * by the parent session. Non-owning workers stay stripped across revive.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { Agent } from "@linxiraos/pi-agent-core";
import { unregisterCustomApis } from "@linxiraos/pi-ai/api-registry";
import { createMockModel, type MockModel, type MockResponse, registerMockApi } from "@linxiraos/pi-ai/providers/mock";
import { closeModelCache } from "@linxiraos/pi-catalog/model-cache";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { Settings } from "@linxiraos/zeta/config/settings";
import { AgentLifecycleManager } from "@linxiraos/zeta/registry/agent-lifecycle";
import { AgentRegistry, MAIN_AGENT_ID } from "@linxiraos/zeta/registry/agent-registry";
import { AgentSession } from "@linxiraos/zeta/session/agent-session";
import { AgentStorage } from "@linxiraos/zeta/session/agent-storage";
import type { AuthStorage } from "@linxiraos/zeta/session/auth-storage";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { WORKER_TODO_REPLAN_MESSAGE_TYPE, WORKER_TODO_STALE_STATE } from "@linxiraos/zeta/session/todo-tracker";
import { runSubagentFollowUpTurn, runSubprocess } from "@linxiraos/zeta/task/executor";
import { createPersistedSubagentReviverFactory } from "@linxiraos/zeta/task/persisted-revive";
import type { AgentDefinition } from "@linxiraos/zeta/task/types";
import { getLatestTodoPhasesFromEntries } from "@linxiraos/zeta/tools/todo";
import { __resetDirsFromEnvForTests, removeWithRetries, setAgentDir } from "@linxiraos/pi-utils";
import { createInMemoryAuthStorage } from "../helpers/agent-session-setup";
import { localSession } from "../helpers/local-session";

const MOCK_API_SOURCE = "test/worker-todo-ownership";
const ENV_KEYS = ["HOME", "ZETA_CODING_AGENT_DIR", "ZETA_PROFILE", "PI_PROFILE"] as const;
let savedEnv: Record<string, string | undefined> = {};
let root: string;

function restoreEnvValue(key: string, value: string | undefined): void {
	if (value === undefined) {
		delete process.env[key];
		delete Bun.env[key];
		return;
	}
	process.env[key] = value;
	Bun.env[key] = value;
}

function workerAgent(ownsTodo: boolean): AgentDefinition {
	return {
		name: "task",
		description: "test",
		systemPrompt: "test",
		tools: ["read", "todo", "write"],
		source: "bundled",
		ownsTodo,
	};
}

const call = (name: string, args: Record<string, unknown>): MockResponse => ({
	content: [{ type: "toolCall", name, arguments: args }],
});

beforeEach(async () => {
	savedEnv = Object.fromEntries(ENV_KEYS.map(key => [key, process.env[key]]));
	root = await fs.mkdtemp(path.join(os.tmpdir(), "omp-worker-todo-"));
	const home = path.join(root, "home");
	await fs.mkdir(home, { recursive: true });
	restoreEnvValue("HOME", home);
	vi.spyOn(os, "homedir").mockReturnValue(home);
	setAgentDir(path.join(home, ".zeta", "agent"));
	AgentRegistry.resetGlobalForTests();
	AgentLifecycleManager.resetGlobalForTests();
	registerMockApi(MOCK_API_SOURCE);
});

afterEach(async () => {
	await AgentLifecycleManager.global().dispose();
	AgentLifecycleManager.resetGlobalForTests();
	AgentRegistry.resetGlobalForTests();
	unregisterCustomApis(MOCK_API_SOURCE);
	vi.restoreAllMocks();
	for (const key of ENV_KEYS) restoreEnvValue(key, savedEnv[key]);
	__resetDirsFromEnvForTests();
	AgentStorage.close();
	closeModelCache();
	await removeWithRetries(root);
});

interface WorkerRun {
	id: string;
	cwd: string;
	artifactsDir: string;
	authStorage: AuthStorage;
	modelRegistry: ModelRegistry;
	settings: Settings;
	model: MockModel;
	requests: Array<{ tools: string[]; sawReplan: boolean }>;
}

async function spawnWorker(id: string, ownsTodo: boolean): Promise<WorkerRun> {
	const cwd = path.join(root, "home", "work");
	const artifactsDir = path.join(root, "artifacts");
	await fs.mkdir(cwd, { recursive: true });
	await fs.mkdir(artifactsDir, { recursive: true });

	const authStorage = createInMemoryAuthStorage();
	authStorage.keys.setRuntime("mock", "test-key");
	const modelRegistry = new ModelRegistry(authStorage);
	const requests: Array<{ tools: string[]; sawReplan: boolean }> = [];
	const model = createMockModel({
		handler: context => {
			const tools = (context.tools ?? []).map(tool => tool.name);
			const hasYield = tools.includes("yield");
			if (!hasYield) return { content: ["label"] };
			requests.push({
				tools,
				sawReplan: context.messages.some(message => {
					const content = "content" in message ? message.content : undefined;
					const text =
						typeof content === "string"
							? content
							: Array.isArray(content)
								? content
										.map(part => (typeof part === "object" && "text" in part ? String(part.text) : ""))
										.join("\n")
								: "";
					return text.includes("The current todo list is stale after a new assignment.");
				}),
			});
			const hasTodo = tools.includes("todo");
			const usedTodo = context.messages.some(
				message => message.role === "toolResult" && message.toolName === "todo",
			);
			if (hasTodo && !usedTodo) {
				return call("todo", { op: "init", list: [{ phase: "Work", items: ["Write the file"] }] });
			}
			return call("yield", { type: "result", data: "done" });
		},
	});
	const catalogAvailable = modelRegistry.getAvailable.bind(modelRegistry);
	vi.spyOn(modelRegistry, "getAvailable").mockImplementation(kind => [model, ...catalogAvailable(kind)]);

	const settings = Settings.isolated({
		"task.agentIdleTtlMs": 0,
		"async.enabled": false,
		"compaction.enabled": false,
		"retry.enabled": false,
		"todo.enabled": true,
		"todo.reminders": false,
		"advisor.enabled": false,
		modelRoles: { default: "mock/mock-model" },
	});
	const result = await runSubprocess({
		cwd,
		artifactsDir,
		agent: workerAgent(ownsTodo),
		task: "write the file",
		index: 0,
		id,
		modelOverride: "mock/mock-model",
		outputSchema: {},
		authStorage,
		modelRegistry,
		settings,
		enableLsp: false,
		enableMCP: false,
		enableIrc: false,
	});
	expect(result.exitCode, JSON.stringify(result)).toBe(0);
	return { id, cwd, artifactsDir, authStorage, modelRegistry, settings, model, requests };
}

describe("worker-owned TODO on a real subagent session", () => {
	it("persists the worker plan, keeps it across warm revive, replans on a new assignment, and isolates it from the parent", async () => {
		const run = await spawnWorker("WorkerTodo", true);
		try {
			const live = localSession(AgentRegistry.global().get(run.id)?.session);
			expect(live.getActiveToolNames()).toContain("todo");
			const initialPhases = live.getTodoPhases();
			expect(initialPhases.map(phase => phase.name)).toEqual(["Work"]);
			expect(getLatestTodoPhasesFromEntries(live.sessionManager.getBranch())).toEqual(initialPhases);
			expect(live.sessionManager.getSessionFile()).toBe(path.join(run.artifactsDir, `${run.id}.jsonl`));

			// The parent/main session cannot write through to the worker's plan.
			const parent = new AgentSession({
				agent: new Agent({
					initialState: {
						model: run.model,
						systemPrompt: ["Test"],
						tools: [],
						messages: [],
					},
				}),
				sessionManager: SessionManager.inMemory(run.cwd),
				settings: Settings.isolated({ "todo.reminders": false }),
				modelRegistry: run.modelRegistry,
			});
			try {
				parent.commitTodoPhases([{ name: "Parent", tasks: [{ content: "Parent task", status: "in_progress" }] }]);
				parent.setTodoPhases([{ name: "Parent", tasks: [{ content: "Replaced parent task", status: "pending" }] }]);
				expect(parent.getTodoPhases()[0]?.name).toBe("Parent");
				expect(live.getTodoPhases()).toEqual(initialPhases);
				expect(getLatestTodoPhasesFromEntries(live.sessionManager.getBranch())).toEqual(initialPhases);
			} finally {
				await parent.dispose();
			}

			await AgentLifecycleManager.global().park(run.id);
			const revived = localSession(await AgentLifecycleManager.global().ensureLive(run.id));
			expect(revived.getActiveToolNames()).toContain("todo");
			expect(revived.getTodoPhases()).toEqual(initialPhases);

			const followUp = await runSubagentFollowUpTurn({
				id: run.id,
				agent: workerAgent(true),
				message: "new assignment",
				outputSchema: {},
				artifactsDir: run.artifactsDir,
			});
			expect(followUp.exitCode, JSON.stringify(followUp)).toBe(0);

			const after = localSession(AgentRegistry.global().get(run.id)?.session);
			expect(after.getTodoPhases()).toEqual(initialPhases);
			const replan = after.sessionManager
				.getBranch()
				.find(entry => entry.type === "custom_message" && entry.customType === WORKER_TODO_REPLAN_MESSAGE_TYPE);
			if (replan?.type !== "custom_message") throw new Error("Expected a persisted worker replan notice");
			expect(replan.display).toBe(false);
			expect(replan.details).toMatchObject({ state: WORKER_TODO_STALE_STATE, phases: initialPhases });
			expect(typeof replan.content === "string" ? replan.content : "").toContain("Replan");
			expect(run.requests.some(request => request.sawReplan)).toBe(true);
		} finally {
			run.authStorage.close();
		}
	}, 30_000);

	it("cold-revives an ownsTodo worker from disk with its todo tool and persisted plan", async () => {
		const run = await spawnWorker("WorkerColdTodo", true);
		try {
			const live = localSession(AgentRegistry.global().get(run.id)?.session);
			const initialPhases = live.getTodoPhases();
			expect(initialPhases.length).toBeGreaterThan(0);

			await AgentLifecycleManager.global().park(run.id);
			const ref = AgentRegistry.global().get(run.id);
			if (!ref?.sessionFile) throw new Error("Expected a parked worker session file");
			const owner = {
				sessionManager: {
					getCwd: () => run.cwd,
					getArtifactManager: () => undefined,
				},
				getAgentId: () => MAIN_AGENT_ID,
				costGate: undefined,
				asyncJobManager: undefined,
				preparedExtensions: undefined,
				effectiveExtensionRoots: {
					explicit: [],
					mode: "merge",
					configured: [],
					configuredLevel: "user",
				},
			} as unknown as AgentSession;
			const reviver = await createPersistedSubagentReviverFactory({
				session: owner,
				authStorage: run.authStorage,
				modelRegistry: run.modelRegistry,
				settings: run.settings,
				enableLsp: false,
			})(ref);
			if (typeof reviver !== "function") throw new Error("Expected a cold reviver");
			const revived = localSession(await reviver(ref));
			expect(revived.getActiveToolNames()).toContain("todo");
			expect(revived.getTodoPhases()).toEqual(initialPhases);
			await revived.dispose();
		} finally {
			run.authStorage.close();
		}
	}, 30_000);

	it("keeps a non-owning worker stripped of todo across warm revive", async () => {
		const run = await spawnWorker("WorkerNoTodo", false);
		try {
			const live = localSession(AgentRegistry.global().get(run.id)?.session);
			expect(live.getActiveToolNames()).not.toContain("todo");
			expect(live.getTodoPhases()).toEqual([]);

			await AgentLifecycleManager.global().park(run.id);
			const revived = localSession(await AgentLifecycleManager.global().ensureLive(run.id));
			expect(revived.getActiveToolNames()).not.toContain("todo");
			expect(revived.getActiveToolNames()).toContain("read");
		} finally {
			run.authStorage.close();
		}
	}, 30_000);
});
