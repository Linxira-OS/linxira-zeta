/**
 * Contract: a Vibe worker turn result is compact (activity counts, response,
 * artifact handles) and does not replay the per-tool trace into the director's
 * context.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import * as path from "node:path";
import { AsyncJobManager } from "@linxiraos/zeta/async/job-manager";
import { Settings } from "@linxiraos/zeta/config/settings";
import { AgentRegistry } from "@linxiraos/zeta/registry/agent-registry";
import * as executorModule from "@linxiraos/zeta/task/executor";
import type { SingleResult } from "@linxiraos/zeta/task/task-details";
import type { ToolSession } from "@linxiraos/zeta/tools";
import { VibeSessionRegistry } from "@linxiraos/zeta/vibe/runtime";

describe("vibe turn result", () => {
	let manager: AsyncJobManager;
	let parent: ToolSession;
	const ownerId = "turn-result-owner";

	beforeEach(() => {
		AgentRegistry.resetGlobalForTests();
		VibeSessionRegistry.resetGlobalForTests();
		manager = new AsyncJobManager({ onJobComplete: () => {} });
		parent = {
			cwd: "/tmp",
			settings: Settings.isolated({ "task.enableLsp": false }),
			asyncJobManager: manager,
			getAgentId: () => ownerId,
			getSessionId: () => "turn-result-parent",
			getSessionFile: () => null,
			getArtifactsDir: () => null,
			taskDepth: 0,
			enableLsp: false,
		} as unknown as ToolSession;
	});

	afterEach(async () => {
		vi.restoreAllMocks();
		await manager.dispose({ timeoutMs: 100 });
		VibeSessionRegistry.resetGlobalForTests();
		AgentRegistry.resetGlobalForTests();
	});

	it("delivers counts, response, and artifact refs without the tool trace", async () => {
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			options.onProgress?.({
				index: 0,
				id: options.id,
				agent: options.agent.name,
				agentSource: options.agent.source,
				status: "running",
				task: options.task ?? "",
				recentTools: [{ tool: "bash", args: "echo SECRET_TRACE_MARKER", endMs: 10 }],
				recentOutput: ["stream tail"],
				toolCount: 1,
				requests: 1,
				tokens: 0,
				cost: 0,
				durationMs: 10,
			});
			return {
				index: 0,
				id: options.id,
				agent: options.agent.name,
				agentSource: options.agent.source,
				task: options.task ?? "",
				exitCode: 0,
				output: "Final conclusion: all clear.",
				stderr: "",
				truncated: false,
				durationMs: 12,
				tokens: 20,
				requests: 2,
				outputPath: path.join("/tmp", `${options.id}.md`),
				outputMeta: { lineCount: 1, charCount: 29 },
			} satisfies SingleResult;
		});

		const spawned = await VibeSessionRegistry.global().spawn(parent, {
			cli: "fast",
			name: "Worker",
			prompt: "inspect the change",
		});
		const job = manager.getJob(spawned.jobId);
		if (!job) throw new Error("missing Vibe turn job");
		await job.promise;

		expect(job.status, job.errorText ?? job.resultText).toBe("completed");
		const text = job.resultText ?? "";
		expect(text).toContain('<activity tool-calls="1" requests="2" />');
		expect(text).toContain("Final conclusion: all clear.");
		expect(text).toContain('<artifact kind="output" ref="agent://Worker" />');
		expect(text).toContain('<artifact kind="transcript" ref="history://Worker" />');
		expect(text).not.toContain("SECRET_TRACE_MARKER");
		expect(text).not.toContain("bash(");
		expect(job.agentOutputPublished).toBe(true);
	});

	it("omits the output artifact when the turn did not publish one", async () => {
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => ({
			index: 0,
			id: options.id,
			agent: options.agent.name,
			agentSource: options.agent.source,
			task: options.task ?? "",
			exitCode: 0,
			output: "Short reply.",
			stderr: "",
			truncated: false,
			durationMs: 12,
			tokens: 20,
			requests: 2,
		}));

		const spawned = await VibeSessionRegistry.global().spawn(parent, {
			cli: "fast",
			name: "NoArtifact",
			prompt: "reply briefly",
		});
		const job = manager.getJob(spawned.jobId);
		if (!job) throw new Error("missing Vibe turn job");
		await job.promise;

		expect(job.status, job.errorText ?? job.resultText).toBe("completed");
		const text = job.resultText ?? "";
		expect(text).toContain("Short reply.");
		expect(text).toContain('<artifact kind="transcript" ref="history://NoArtifact" />');
		expect(text).not.toContain('kind="output"');
		expect(job.agentOutputPublished).toBe(false);
	});
});
