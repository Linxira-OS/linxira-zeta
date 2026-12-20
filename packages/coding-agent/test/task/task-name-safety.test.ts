import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils";
import { Settings } from "@linxiraos/zeta/config/settings";
import { AgentLifecycleManager } from "@linxiraos/zeta/registry/agent-lifecycle";
import { AgentRegistry } from "@linxiraos/zeta/registry/agent-registry";
import { TaskTool } from "@linxiraos/zeta/task";
import * as discoveryModule from "@linxiraos/zeta/task/discovery";
import * as executorModule from "@linxiraos/zeta/task/executor";
import type { SingleResult, TaskParams } from "@linxiraos/zeta/task/task-details";
import type { AgentDefinition } from "@linxiraos/zeta/task/types";
import type { ToolSession } from "@linxiraos/zeta/tools";

const taskAgent: AgentDefinition = {
	name: "task",
	description: "General-purpose task agent",
	systemPrompt: "Task contract.",
	source: "bundled",
};

function makeResult(id: string): SingleResult {
	return {
		index: 0,
		id,
		agent: "task",
		agentSource: "bundled",
		task: "task prompt",
		assignment: "Do the work.",
		exitCode: 0,
		output: "Done.",
		stderr: "",
		truncated: false,
		durationMs: 1,
		tokens: 0,
		requests: 1,
	};
}

function createSession(dir: string, batchEnabled = false): ToolSession {
	return {
		cwd: dir,
		hasUI: false,
		settings: Settings.isolated({ "task.batch": batchEnabled, "task.isolation.enabled": false }),
		getSessionFile: () => path.join(dir, "main.jsonl"),
		getSessionSpawns: () => "*",
	} as unknown as ToolSession;
}

function textOf(result: { content: Array<{ type: string; text?: string }> }): string {
	const part = result.content.find(item => item.type === "text");
	return part?.type === "text" ? (part.text ?? "") : "";
}

describe("task requested name safety", () => {
	beforeEach(() => {
		vi.spyOn(discoveryModule, "discoverAgents").mockResolvedValue({
			agents: [taskAgent],
			projectAgentsDir: null,
		});
		AgentRegistry.resetGlobalForTests();
		AgentLifecycleManager.resetGlobalForTests();
	});

	afterEach(() => {
		vi.restoreAllMocks();
		AgentRegistry.resetGlobalForTests();
		AgentLifecycleManager.resetGlobalForTests();
	});

	it.each(["..\\..\\escape", "x/y", "evil.name", "a..b", "CON.txt"])(
		"rejects invalid requested name %j with a visible error before spawning",
		async badName => {
			using tmp = TempDir.createSync("@omp-task-name-");
			const runSpy = vi.spyOn(executorModule, "runSubprocess");
			const tool = await TaskTool.create(createSession(tmp.path()));

			const result = await tool.execute("tc-invalid", {
				agent: "task",
				name: badName,
				task: "Do the work.",
				solutionSpace: "focused inspection",
			} as TaskParams);

			const text = textOf(result);
			expect(text).toContain("invalid `name`");
			expect(runSpy).not.toHaveBeenCalled();
		},
	);

	it("rejects an invalid batch item name before spawning any item", async () => {
		using tmp = TempDir.createSync("@omp-task-batch-name-");
		const runSpy = vi.spyOn(executorModule, "runSubprocess");
		const tool = await TaskTool.create(createSession(tmp.path(), true));

		const result = await tool.execute("tc-batch-invalid", {
			context: "Shared context.",
			tasks: [
				{ name: "Good", agent: "task", task: "First.", solutionSpace: "focused inspection" },
				{ name: "x/y", agent: "task", task: "Second.", solutionSpace: "focused inspection" },
			],
		} as unknown as TaskParams);

		expect(textOf(result)).toContain("invalid `name`");
		expect(runSpy).not.toHaveBeenCalled();
	});

	it("generates a safe id for a blank name", async () => {
		using tmp = TempDir.createSync("@omp-task-name-empty-");
		let capturedId: string | undefined;
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			capturedId = options.id;
			return makeResult(options.id ?? "?");
		});
		const tool = await TaskTool.create(createSession(tmp.path()));

		const result = await tool.execute("tc-empty", {
			agent: "task",
			name: "   ",
			task: "Do the work.",
			solutionSpace: "focused inspection",
		} as TaskParams);

		expect(textOf(result)).toContain("Done.");
		expect(capturedId).toMatch(/^[A-Za-z0-9_-]+$/);
	});

	it("suffixes Windows device names and keeps artifact paths under the artifacts dir", async () => {
		using tmp = TempDir.createSync("@omp-task-name-device-");
		let capturedId: string | undefined;
		let artifactsDir: string | undefined;
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			capturedId = options.id;
			artifactsDir = options.artifactsDir;
			return makeResult(options.id ?? "?");
		});
		const tool = await TaskTool.create(createSession(tmp.path()));

		const result = await tool.execute("tc-device", {
			agent: "task",
			name: "CON",
			task: "Do the work.",
			solutionSpace: "focused inspection",
		} as TaskParams);

		expect(textOf(result)).toContain("Done.");
		expect(capturedId).toBe("CON-2");
		expect(artifactsDir).toBeTruthy();
		const artifact = path.resolve(artifactsDir!, `${capturedId}.md`);
		expect(path.dirname(artifact)).toBe(path.resolve(artifactsDir!));
	});
});
