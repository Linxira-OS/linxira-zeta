import { afterEach, describe, expect, it, vi } from "bun:test";
import { Settings } from "../../src/config/settings";
import { TaskTool } from "../../src/task";
import * as discoveryModule from "../../src/task/discovery";
import * as structuredModule from "../../src/task/structured-subagent";
import type { AgentDefinition } from "../../src/task/types";
import type { SingleResult, TaskParams } from "../../src/task/task-details";
import type { ToolSession } from "../../src/tools";

const taskAgent: AgentDefinition = {
	name: "task",
	description: "Write-capable worker.",
	systemPrompt: "",
	source: "bundled",
};

const scoutAgent: AgentDefinition = {
	name: "scout",
	description: "Read-only researcher.",
	systemPrompt: "",
	tools: ["read", "grep", "glob"],
	source: "bundled",
};

function session(settings: Record<string, unknown> = {}): ToolSession {
	return {
		cwd: "/tmp",
		hasUI: false,
		settings: Settings.isolated({ "async.enabled": false, "task.batch": true, ...settings }),
		getSessionFile: () => null,
		getSessionSpawns: () => "*",
	} as unknown as ToolSession;
}

function mockDiscovery(): void {
	vi.spyOn(discoveryModule, "discoverAgents").mockResolvedValue({
		agents: [taskAgent, scoutAgent],
		projectAgentsDir: null,
	});
}

function textOf(result: { content: Array<{ type: string; text?: string }> }): string {
	return result.content.find(part => part.type === "text")?.text ?? "";
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe("unapplied isolated merge status", () => {
	it("reports a finished-but-unmerged isolated task as failed and keeps its patch path", async () => {
		mockDiscovery();
		const settled: SingleResult = {
			index: 0,
			id: "Worker",
			agent: "task",
			agentSource: "bundled",
			task: "edit",
			assignment: "edit",
			exitCode: 0,
			output: "done",
			stderr: "",
			truncated: false,
			durationMs: 1,
			tokens: 1,
			requests: 1,
			patchPath: "/artifacts/Worker.patch",
		};
		vi.spyOn(structuredModule, "runStructuredSubagent").mockResolvedValue({
			result: settled,
			policy: { discovery: { agents: [], projectAgentsDir: null } },
			mergeSummary: "\n\nPatch: /artifacts/Worker.patch",
			changesApplied: false,
			mergeFailed: true,
			artifactsDir: "/artifacts",
			temporaryArtifacts: false,
		} as unknown as structuredModule.StructuredSubagentResult);

		const tool = await TaskTool.create(session());
		const result = await tool.execute("tc", { task: "edit", solutionSpace: "one fix" } as TaskParams);
		expect(result.isError).toBeTrue();
		expect(textOf(result)).toContain("merge failed");
		expect(result.details?.results[0]?.patchPath).toBe("/artifacts/Worker.patch");
	});
});

describe("batch fan-out ceiling", () => {
	it("queues a read-only tasks[] batch larger than 32 on the live semaphore instead of rejecting it", async () => {
		mockDiscovery();
		let active = 0;
		let peak = 0;
		const run = vi.spyOn(structuredModule, "runStructuredSubagent").mockImplementation(async request => {
			active++;
			peak = Math.max(peak, active);
			await Promise.resolve();
			active--;
			const settled: SingleResult = {
				index: request.index ?? 0,
				id: request.identity?.id ?? "Scout",
				agent: "scout",
				agentSource: "bundled",
				task: request.assignment,
				assignment: request.assignment,
				exitCode: 0,
				output: "looked",
				stderr: "",
				truncated: false,
				durationMs: 1,
				tokens: 1,
				requests: 1,
			};
			return {
				result: settled,
				policy: { discovery: { agents: [], projectAgentsDir: null } },
				mergeSummary: "",
				changesApplied: null,
				mergeFailed: false,
				artifactsDir: "/artifacts",
				temporaryArtifacts: false,
			} as unknown as structuredModule.StructuredSubagentResult;
		});
		const count = 40;
		const tool = await TaskTool.create(session({ "task.maxConcurrency": 4 }));
		const result = await tool.execute("tc-large", {
			context: "shared",
			tasks: Array.from({ length: count }, () => ({ agent: "scout", task: "look", solutionSpace: "open" })),
		} as TaskParams);
		expect(result.isError).toBeFalsy();
		expect(run).toHaveBeenCalledTimes(count);
		expect(peak).toBeLessThanOrEqual(4);
		expect(result.details?.results).toHaveLength(count);
	});
});
