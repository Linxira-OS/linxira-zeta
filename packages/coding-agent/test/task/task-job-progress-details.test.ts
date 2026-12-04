/**
 * A batch `task` call used to hand every job the batch-wide
 * `buildAsyncDetails()` snapshot, so N jobs retained N progress arrays of N
 * entries (quadratic) and every spawn report rebuilt all of them. A job row
 * only needs its own spawn: `snapshotJobs` reads the record whose id matches
 * the row, so one entry keeps model/stage visible with linear retention.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { AsyncJobManager } from "@linxiraos/zeta/async/job-manager";
import { snapshotJobs } from "@linxiraos/zeta/async/job-control";
import { Settings } from "@linxiraos/zeta/config/settings";
import { AgentRegistry } from "@linxiraos/zeta/registry/agent-registry";
import { TaskTool } from "@linxiraos/zeta/task";
import * as discoveryModule from "@linxiraos/zeta/task/discovery";
import * as executorModule from "@linxiraos/zeta/task/executor";
import type { TaskParams } from "@linxiraos/zeta/task/task-details";
import type { AgentDefinition } from "@linxiraos/zeta/task/types";
import type { ToolSession } from "@linxiraos/zeta/tools";

const taskAgent: AgentDefinition = {
	name: "task",
	description: "General-purpose task agent",
	systemPrompt: "You are a task agent.",
	source: "bundled",
};

function createSession(manager: AsyncJobManager): ToolSession {
	return {
		cwd: "/tmp",
		hasUI: false,
		settings: Settings.isolated({ "async.enabled": true, "task.batch": true, "task.maxConcurrency": 2 }),
		getSessionFile: () => null,
		getSessionSpawns: () => "*",
		asyncJobManager: manager,
	} as unknown as ToolSession;
}

function makeResult(id: string) {
	return {
		index: 0,
		id,
		agent: "task",
		agentSource: "bundled" as const,
		task: "task prompt",
		assignment: "Do the thing.",
		exitCode: 0,
		output: "All done.",
		stderr: "",
		truncated: false,
		durationMs: 5,
		tokens: 0,
		requests: 1,
	};
}

describe("task job progress details", () => {
	const managers: AsyncJobManager[] = [];

	beforeEach(() => {
		AgentRegistry.resetGlobalForTests();
		vi.spyOn(discoveryModule, "discoverAgents").mockResolvedValue({
			agents: [taskAgent],
			projectAgentsDir: null,
		});
	});

	afterEach(async () => {
		vi.restoreAllMocks();
		for (const manager of managers.splice(0)) await manager.dispose({ timeoutMs: 1_000 });
	});

	it("stores one spawn's progress per job and snapshotJobs still reads model and stage", async () => {
		const gate = Promise.withResolvers<void>();
		const seen = new Set<string>();
		const ready = Promise.withResolvers<void>();
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			const id = options.id ?? "?";
			options.onProgress?.({
				index: 0,
				id,
				agent: "task",
				agentSource: "bundled",
				status: "running",
				task: "Do the thing.",
				stage: `stage-${id}`,
				resolvedModel: "custom/coding-router:max",
				recentTools: [],
				recentOutput: [],
				toolCount: 0,
				requests: 1,
				tokens: 1,
				cost: 0,
				durationMs: 1,
			});
			seen.add(id);
			if (seen.size === 2) ready.resolve();
			await gate.promise;
			return makeResult(id);
		});

		const manager = new AsyncJobManager({ onJobComplete: () => {} });
		managers.push(manager);
		const session = createSession(manager);
		const tool = await TaskTool.create(session);
		const result = await tool.execute(
			"tc-progress-details",
			{
				context: "ctx",
				tasks: [
					{ name: "One", task: "Do A." },
					{ name: "Two", task: "Do B." },
				],
			} as TaskParams,
			undefined,
			update => {
				// The tool card still receives batch-wide details; it is just not
				// retained on N job rows anymore.
				expect(update.details?.progress?.length).toBe(2);
			},
		);
		expect(result.details?.async?.state).toBe("running");

		await ready.promise;

		const jobs = ["One", "Two"].map(id => manager.getJob(id)!);
		for (const job of jobs) {
			expect(job.latestDetails?.progress).toHaveLength(1);
			const snapshot = snapshotJobs(session, [job])[0];
			expect(snapshot?.resolvedModel).toBe("custom/coding-router:max");
			expect(snapshot?.stage).toBe(`stage-${job.id}`);
		}

		gate.resolve();
		await Promise.all(jobs.map(job => job.promise));
	});
});
