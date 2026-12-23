import { afterEach, describe, expect, it, vi } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { Settings } from "../../src/config/settings";
import { AgentLifecycleManager } from "../../src/registry/agent-lifecycle";
import { AgentRegistry } from "../../src/registry/agent-registry";
import { TaskTool } from "../../src/task";
import * as discoveryModule from "../../src/task/discovery";
import * as executorModule from "../../src/task/executor";
import type { AgentDefinition } from "../../src/task/types";
import type { SingleResult, TaskParams } from "../../src/task/task-details";
import type { ToolSession } from "../../src/tools";

const writerAgent: AgentDefinition = {
	name: "task",
	description: "Write-capable worker.",
	systemPrompt: "",
	source: "bundled",
};

const tempDirs: string[] = [];

function session(cwd: string, settings: Record<string, unknown> = {}): ToolSession {
	return {
		cwd,
		hasUI: false,
		settings: Settings.isolated({ "async.enabled": false, "task.batch": true, ...settings }),
		getSessionFile: () => null,
		getSessionSpawns: () => "*",
		getArtifactsDir: () => null,
	} as unknown as ToolSession;
}

function mockDiscovery(): void {
	vi.spyOn(discoveryModule, "discoverAgents").mockResolvedValue({
		agents: [writerAgent],
		projectAgentsDir: null,
	});
}

function textOf(result: { content: Array<{ type: string; text?: string }> }): string {
	return result.content.find(part => part.type === "text")?.text ?? "";
}

function resultFor(options: executorModule.ExecutorOptions): SingleResult {
	return {
		index: options.index,
		id: options.id,
		agent: options.agent.name,
		agentSource: options.agent.source,
		task: options.task ?? "",
		assignment: options.assignment,
		exitCode: 0,
		output: "done",
		stderr: "",
		truncated: false,
		durationMs: 1,
		tokens: 0,
		requests: 0,
	};
}

async function makeRepo(): Promise<string> {
	const repo = await fs.mkdtemp(path.join(os.tmpdir(), "omp-parallel-writers-"));
	tempDirs.push(repo);
	await Bun.write(path.join(repo, "shared.txt"), "base\n");
	const init = Bun.spawn(["git", "init", "-q", "-b", "main"], { cwd: repo, stdout: "ignore", stderr: "ignore" });
	await init.exited;
	return repo;
}

afterEach(async () => {
	vi.restoreAllMocks();
	AgentRegistry.resetGlobalForTests();
	AgentLifecycleManager.resetGlobalForTests();
	await Promise.all(tempDirs.splice(0).map(dir => fs.rm(dir, { recursive: true, force: true })));
});

describe("parallel non-isolated writers", () => {
	it("runs two write subagents in the same git checkout concurrently without a writer lease", async () => {
		const repo = await makeRepo();
		mockDiscovery();
		const started: string[] = [];
		const bothStarted = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			started.push(options.id);
			if (started.length === 2) bothStarted.resolve();
			await release.promise;
			return resultFor(options);
		});

		const tool = await TaskTool.create(session(repo, { "task.maxConcurrency": 4 }));
		const pending = tool.execute("tc-writers", {
			context: "shared tree",
			tasks: [
				{ agent: "task", task: "edit one file", solutionSpace: "one fix", name: "WriterOne" },
				{ agent: "task", task: "edit another file", solutionSpace: "one fix", name: "WriterTwo" },
			],
		} as TaskParams);
		const outcome = await Promise.race([
			bothStarted.promise.then(() => "both"),
			pending.then(() => "settled"),
			Bun.sleep(1500).then(() => "timeout"),
		]);
		expect(outcome).toBe("both");
		expect(started).toHaveLength(2);
		release.resolve();
		const result = await pending;
		expect(result.isError).toBeFalsy();
		expect(result.details?.results).toHaveLength(2);
	});

	it("still refuses a non-isolated writer whose cwd is a Team base repository", async () => {
		const root = await fs.mkdtemp(path.join(os.tmpdir(), "omp-team-base-guard-"));
		tempDirs.push(root);
		const teamRoot = path.join(root, "team");
		const baseRepo = path.join(teamRoot, "repos", "r");
		await fs.mkdir(path.join(teamRoot, ".zeta"), { recursive: true });
		await fs.mkdir(baseRepo, { recursive: true });
		await Bun.write(
			path.join(teamRoot, ".zeta", "team.json"),
			JSON.stringify({ schemaVersion: 1, kind: "team", teamId: "team-1", name: "Team" }),
		);
		mockDiscovery();
		const run = vi.spyOn(executorModule, "runSubprocess");
		const tool = await TaskTool.create(session(baseRepo));
		const result = await tool.execute("tc-team-base", { task: "edit", solutionSpace: "one fix" } as TaskParams);
		expect(result.isError).toBeTrue();
		expect(textOf(result)).toMatch(/not an agent workspace/i);
		expect(run).not.toHaveBeenCalled();
	});
});
