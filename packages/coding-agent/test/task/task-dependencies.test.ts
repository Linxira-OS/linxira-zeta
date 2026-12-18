import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { type } from "@linxiraos/zeta-schema";
import { AsyncJobManager } from "@linxiraos/zeta/async/job-manager";
import { Settings } from "@linxiraos/zeta/config/settings";
import { AgentLifecycleManager } from "@linxiraos/zeta/registry/agent-lifecycle";
import { AgentRegistry } from "@linxiraos/zeta/registry/agent-registry";
import { TaskTool } from "@linxiraos/zeta/task";
import { planTaskDependencies, TaskDependencyTracker } from "@linxiraos/zeta/task/dependencies";
import * as discoveryModule from "@linxiraos/zeta/task/discovery";
import * as executorModule from "@linxiraos/zeta/task/executor";
import type { SingleResult, TaskParams } from "@linxiraos/zeta/task/task-details";
import type { AgentDefinition } from "@linxiraos/zeta/task/types";
import { getTaskSchema } from "@linxiraos/zeta/task/types";
import type { ToolSession } from "@linxiraos/zeta/tools";

const taskAgent: AgentDefinition = {
	name: "task",
	description: "General-purpose task agent",
	systemPrompt: "You are a task agent.",
	source: "bundled",
};

const blockingAgent: AgentDefinition = {
	...taskAgent,
	name: "blocker",
	blocking: true,
};

function createSession(
	options: {
		manager?: AsyncJobManager;
		settings?: Record<string, unknown>;
	} = {},
): ToolSession {
	return {
		cwd: "/tmp",
		hasUI: false,
		settings: Settings.isolated(options.settings ?? {}),
		getSessionFile: () => null,
		getSessionSpawns: () => "*",
		getAgentId: () => "Parent",
		asyncJobManager: options.manager,
	} as unknown as ToolSession;
}

function makeResult(id: string, overrides: Partial<SingleResult> = {}): SingleResult {
	return {
		index: 0,
		id,
		agent: "task",
		agentSource: "bundled",
		task: "task prompt",
		assignment: "Do the thing.",
		exitCode: 0,
		output: `${id} answer`,
		stderr: "",
		truncated: false,
		durationMs: 5,
		tokens: 0,
		requests: 1,
		...overrides,
	};
}

function mockDiscovery(agent: AgentDefinition | AgentDefinition[] = taskAgent): void {
	vi.spyOn(discoveryModule, "discoverAgents").mockResolvedValue({
		agents: Array.isArray(agent) ? agent : [agent],
		projectAgentsDir: null,
	});
}

function getFirstText(result: { content: Array<{ type: string; text?: string }> }): string {
	const content = result.content.find(part => part.type === "text");
	return content?.type === "text" ? (content.text ?? "") : "";
}

function parsedItems(parsed: unknown): Array<Record<string, unknown>> {
	if (parsed instanceof type.errors) throw new Error(parsed.summary);
	if (parsed && typeof parsed === "object" && "tasks" in parsed && Array.isArray(parsed.tasks)) {
		return parsed.tasks as Array<Record<string, unknown>>;
	}
	throw new Error("expected batch parse");
}

describe("task dependency schema and planning", () => {
	it("advertises dependsOn only on batch items", () => {
		const batch = getTaskSchema({ isolationEnabled: false, batchEnabled: true });
		const wire = JSON.stringify(batch.toJsonSchema());
		expect(wire).toContain('"dependsOn":{"type":"array","items":{"type":"string"}}');
		const items = parsedItems(
			batch({
				context: "ctx",
				tasks: [
					{ name: "Alpha", task: "A", solutionSpace: "c" },
					{ name: "Beta", task: "B", solutionSpace: "c", dependsOn: ["Alpha"] },
				],
			}),
		);
		expect(items[1]?.dependsOn).toEqual(["Alpha"]);

		const flat = getTaskSchema({ isolationEnabled: false, batchEnabled: false });
		expect(JSON.stringify(flat.toJsonSchema())).not.toContain("dependsOn");

		const stepped = getTaskSchema({ isolationEnabled: false, batchEnabled: true, steps: true });
		const steppedItems = parsedItems(
			stepped({
				context: "ctx",
				tasks: [
					{ name: "Alpha", steps: ["A"], solutionSpace: "c" },
					{ name: "Beta", steps: ["B"], solutionSpace: "c", dependsOn: ["Alpha"] },
				],
			}),
		);
		expect(steppedItems[1]?.dependsOn).toEqual(["Alpha"]);
	});

	it("plans deterministic topological order and rejects invalid edges", () => {
		const plan = planTaskDependencies([
			{ name: "Review", task: "r", dependsOn: ["Build"] },
			{ name: "Build", task: "b", dependsOn: ["Scout"] },
			{ name: "Scout", task: "s" },
		]);
		expect(typeof plan).not.toBe("string");
		if (typeof plan === "string") return;
		expect(plan.order).toEqual([2, 1, 0]);
		expect(plan.prerequisites.get(0)).toEqual([1]);
		expect(plan.dependents.get(2)).toEqual([1]);

		expect(planTaskDependencies([{ name: "A", task: "a", dependsOn: ["Missing"] }])).toContain("unknown task");
		expect(planTaskDependencies([{ name: "A", task: "a", dependsOn: ["a"] }])).toContain("cannot depend on itself");
		expect(
			planTaskDependencies([
				{ name: "A", task: "a", dependsOn: ["B"] },
				{ name: "B", task: "b", dependsOn: ["A"] },
			]),
		).toContain("cycle");
		expect(
			planTaskDependencies([
				{ name: "A", task: "a" },
				{ name: "B", task: "b", dependsOn: ["A", "a"] },
			]),
		).toContain("more than once");
	});

	it("rejects invalid dependency graphs before spawning anything", async () => {
		mockDiscovery();
		const run = vi.spyOn(executorModule, "runSubprocess");
		const tool = await TaskTool.create(createSession({ settings: { "task.batch": true, "async.enabled": false } }));
		for (const tasks of [
			[{ name: "Alpha", task: "A", solutionSpace: "c", dependsOn: ["Missing"] }],
			[{ name: "Alpha", task: "A", solutionSpace: "c", dependsOn: ["Alpha"] }],
			[
				{ name: "Alpha", task: "A", solutionSpace: "c", dependsOn: ["Beta"] },
				{ name: "Beta", task: "B", solutionSpace: "c", dependsOn: ["Alpha"] },
			],
		]) {
			const result = await tool.execute("bad-deps", { context: "ctx", tasks } as TaskParams);
			expect(result.isError).toBe(true);
		}
		expect(run).not.toHaveBeenCalled();
	});

	it("routes compact prerequisite results and fails dependents on prerequisite failure", async () => {
		const plan = planTaskDependencies([
			{ name: "Alpha", task: "a" },
			{ name: "Beta", task: "b", dependsOn: ["Alpha"] },
		]);
		if (typeof plan === "string") throw new Error(plan);
		const tracker = new TaskDependencyTracker(plan);
		tracker.settle(0, { ok: true, text: "x".repeat(9_000) });
		const gate = await tracker.resolveContext(1, "shared context");
		expect(gate.ok).toBe(true);
		if (!gate.ok) return;
		expect(gate.context).toContain("# Prerequisite results");
		expect(gate.context).toContain("## Alpha (completed)");
		expect(gate.context).toContain("[truncated 1000 characters]");

		const failedTracker = new TaskDependencyTracker(plan);
		failedTracker.settle(0, { ok: false, text: "boom" });
		const failed = await failedTracker.resolveContext(1, "shared context");
		expect(failed.ok).toBe(false);
		if (!failed.ok) expect(failed.message).toContain('Prerequisite task "Alpha" failed');
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});
});

describe("task dependency execution", () => {
	const managers: AsyncJobManager[] = [];

	function createManager(): AsyncJobManager {
		const manager = new AsyncJobManager({ onJobComplete: () => {} });
		managers.push(manager);
		return manager;
	}

	beforeEach(() => {
		AgentRegistry.resetGlobalForTests();
		AgentLifecycleManager.resetGlobalForTests();
	});

	afterEach(async () => {
		vi.restoreAllMocks();
		for (const manager of managers.splice(0)) {
			await manager.dispose({ timeoutMs: 1000 });
		}
		AgentLifecycleManager.resetGlobalForTests();
		AgentRegistry.resetGlobalForTests();
	});

	it("runs a sync batch in DAG order and forwards each prerequisite result", async () => {
		mockDiscovery();
		const startedSignals = new Map<string, PromiseWithResolvers<void>>();
		const gates = new Map<string, PromiseWithResolvers<void>>();
		for (const id of ["Alpha", "Beta"]) {
			startedSignals.set(id, Promise.withResolvers());
			gates.set(id, Promise.withResolvers());
		}
		const started: string[] = [];
		const contexts = new Map<string, string | undefined>();
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			const id = options.id ?? "?";
			started.push(id);
			contexts.set(id, options.context);
			startedSignals.get(id)?.resolve();
			await gates.get(id)?.promise;
			return makeResult(id);
		});

		const tool = await TaskTool.create(createSession({ settings: { "task.batch": true, "async.enabled": false } }));
		const pending = tool.execute("sync-deps", {
			context: "shared context",
			tasks: [
				{ name: "Alpha", task: "Do A.", solutionSpace: "c" },
				{ name: "Beta", task: "Do B.", solutionSpace: "c", dependsOn: ["Alpha"] },
			],
		} as TaskParams);

		await startedSignals.get("Alpha")!.promise;
		expect(started).toEqual(["Alpha"]);
		gates.get("Alpha")!.resolve();
		await startedSignals.get("Beta")!.promise;
		expect(contexts.get("Beta")).toContain("shared context");
		expect(contexts.get("Beta")).toContain("# Prerequisite results");
		expect(contexts.get("Beta")).toContain("Alpha answer");
		gates.get("Beta")!.resolve();

		const result = await pending;
		expect(result.isError).not.toBe(true);
		expect(result.details?.results.map(item => item.id).sort()).toEqual(["Alpha", "Beta"]);
	});

	it("hands a verifier dependent the structured payload and artifact references", async () => {
		mockDiscovery();
		const contexts = new Map<string, string | undefined>();
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			const id = options.id ?? "?";
			contexts.set(id, options.context);
			return makeResult(id, {
				output: '{\n  "verdict": "correct"\n}',
				outputPath: `/tmp/${id}.md`,
				structuredOutput: {
					source: "caller",
					mode: "strict",
					status: "valid",
					data: { verdict: "correct" },
				},
			});
		});

		const tool = await TaskTool.create(
			createSession({ settings: { "task.batch": true, "async.enabled": false, "task.structured": true } }),
		);
		await tool.execute("sync-verifier", {
			context: "shared context",
			tasks: [
				{
					name: "Implementer",
					task: "Do A.",
					solutionSpace: "c",
					outputSchema: { type: "object", properties: { verdict: { type: "string" } } },
				},
				{ name: "Verifier", task: "Verify A.", solutionSpace: "c", dependsOn: ["Implementer"] },
			],
		} as TaskParams);

		const verifierContext = contexts.get("Verifier") ?? "";
		expect(verifierContext).toContain("# Prerequisite results");
		expect(verifierContext).toContain('payload="agent://Implementer"');
		expect(verifierContext).toContain('fields="agent://Implementer/<field>"');
		expect(verifierContext).toContain('"verdict": "correct"');
	});

	it("fails a sync dependent without starting it when a prerequisite fails", async () => {
		mockDiscovery();
		const started: string[] = [];
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			const id = options.id ?? "?";
			started.push(id);
			return makeResult(id, { exitCode: 1, error: "boom", output: "partial" });
		});

		const tool = await TaskTool.create(createSession({ settings: { "task.batch": true, "async.enabled": false } }));
		const result = await tool.execute("sync-fail", {
			context: "shared context",
			tasks: [
				{ name: "Alpha", task: "Do A.", solutionSpace: "c" },
				{ name: "Beta", task: "Do B.", solutionSpace: "c", dependsOn: ["Alpha"] },
			],
		} as TaskParams);

		expect(started).toEqual(["Alpha"]);
		expect(result.isError).toBe(true);
		expect(getFirstText(result)).toContain('Prerequisite task "Alpha" failed');
		expect(result.details?.results.map(item => item.id)).toEqual(["Alpha"]);
	});

	it("routes an async prerequisite result into a dependent background job", async () => {
		mockDiscovery();
		const alphaStarted = Promise.withResolvers<void>();
		const betaStarted = Promise.withResolvers<void>();
		const alphaGate = Promise.withResolvers<void>();
		const betaGate = Promise.withResolvers<void>();
		const started: string[] = [];
		const contexts = new Map<string, string | undefined>();
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			const id = options.id ?? "?";
			started.push(id);
			contexts.set(id, options.context);
			if (id === "Alpha") {
				alphaStarted.resolve();
				await alphaGate.promise;
			}
			if (id === "Beta") {
				betaStarted.resolve();
				await betaGate.promise;
			}
			return makeResult(id);
		});

		const manager = createManager();
		const tool = await TaskTool.create(
			createSession({ manager, settings: { "task.batch": true, "async.enabled": true } }),
		);
		await tool.execute("async-deps", {
			context: "shared context",
			tasks: [
				{ name: "Alpha", task: "Do A.", solutionSpace: "c" },
				{ name: "Beta", task: "Do B.", solutionSpace: "c", dependsOn: ["Alpha"] },
			],
		} as TaskParams);

		const alphaJob = manager.getJob("Alpha")!;
		const betaJob = manager.getJob("Beta")!;
		await alphaStarted.promise;
		expect(started).toEqual(["Alpha"]);
		expect(betaJob.queued).toBe(true);

		alphaGate.resolve();
		await betaStarted.promise;
		expect(contexts.get("Beta")).toContain("# Prerequisite results");
		expect(contexts.get("Beta")).toContain("Alpha answer");
		betaGate.resolve();
		await Promise.all([alphaJob.promise, betaJob.promise]);
		expect(alphaJob.status).toBe("completed");
		expect(betaJob.status).toBe("completed");
	});

	it("fails an async dependent without starting it when its prerequisite fails", async () => {
		mockDiscovery();
		const started: string[] = [];
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			const id = options.id ?? "?";
			started.push(id);
			return makeResult(id, { exitCode: 1, error: "boom", output: "partial" });
		});

		const manager = createManager();
		const tool = await TaskTool.create(
			createSession({ manager, settings: { "task.batch": true, "async.enabled": true } }),
		);
		await tool.execute("async-fail", {
			context: "shared context",
			tasks: [
				{ name: "Alpha", task: "Do A.", solutionSpace: "c" },
				{ name: "Beta", task: "Do B.", solutionSpace: "c", dependsOn: ["Alpha"] },
			],
		} as TaskParams);

		const alphaJob = manager.getJob("Alpha")!;
		const betaJob = manager.getJob("Beta")!;
		await Promise.all([alphaJob.promise, betaJob.promise]);
		expect(started).toEqual(["Alpha"]);
		expect(alphaJob.status).toBe("failed");
		expect(betaJob.status).toBe("failed");
		expect(betaJob.errorText).toContain('Prerequisite task "Alpha" failed');
	});

	it("cancels an async dependent while it waits for its prerequisite", async () => {
		mockDiscovery();
		const alphaStarted = Promise.withResolvers<void>();
		const alphaGate = Promise.withResolvers<void>();
		const started: string[] = [];
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			const id = options.id ?? "?";
			started.push(id);
			if (id === "Alpha") {
				alphaStarted.resolve();
				await alphaGate.promise;
			}
			return makeResult(id);
		});

		const manager = createManager();
		const tool = await TaskTool.create(
			createSession({ manager, settings: { "task.batch": true, "async.enabled": true } }),
		);
		await tool.execute("async-cancel", {
			context: "shared context",
			tasks: [
				{ name: "Alpha", task: "Do A.", solutionSpace: "c" },
				{ name: "Beta", task: "Do B.", solutionSpace: "c", dependsOn: ["Alpha"] },
			],
		} as TaskParams);

		const alphaJob = manager.getJob("Alpha")!;
		const betaJob = manager.getJob("Beta")!;
		await alphaStarted.promise;
		expect(manager.cancel(betaJob.id)).toBe(true);
		await betaJob.promise;
		expect(betaJob.status).toBe("cancelled");
		expect(started).toEqual(["Alpha"]);
		alphaGate.resolve();
		await alphaJob.promise;
		expect(alphaJob.status).toBe("completed");
	});

	it("lets an async dependent wait for a blocking prerequisite in a mixed batch", async () => {
		mockDiscovery([taskAgent, blockingAgent]);
		const started: string[] = [];
		const contexts = new Map<string, string | undefined>();
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			const id = options.id ?? "?";
			started.push(id);
			contexts.set(id, options.context);
			return makeResult(id);
		});

		const manager = createManager();
		const tool = await TaskTool.create(
			createSession({ manager, settings: { "task.batch": true, "async.enabled": true } }),
		);
		await tool.execute("mixed-deps", {
			context: "shared context",
			tasks: [
				{ name: "Alpha", agent: "blocker", task: "Do A.", solutionSpace: "c" },
				{ name: "Beta", task: "Do B.", solutionSpace: "c", dependsOn: ["Alpha"] },
			],
		} as TaskParams);

		const betaJob = manager.getJob("Beta")!;
		await betaJob.promise;
		expect(started).toEqual(["Alpha", "Beta"]);
		expect(contexts.get("Beta")).toContain("Alpha answer");
		expect(betaJob.status).toBe("completed");
	});
});
