/**
 * Contract: a Vibe worker turn can hand its compact result/artifact handles
 * directly to an explicitly named verifier worker without the director
 * relaying it. Targets are explicit and one-shot; validation and delivery
 * failures are surfaced cleanly.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import * as path from "node:path";
import { AsyncJobManager } from "@linxiraos/zeta/async/job-manager";
import { Settings } from "@linxiraos/zeta/config/settings";
import { AgentRegistry } from "@linxiraos/zeta/registry/agent-registry";
import * as executorModule from "@linxiraos/zeta/task/executor";
import type { ExecutorOptions, FollowUpTurnOptions } from "@linxiraos/zeta/task/executor";
import type { SingleResult, StructuredSubagentOutput } from "@linxiraos/zeta/task/task-details";
import type { ToolSession } from "@linxiraos/zeta/tools";
import { VibeSessionRegistry } from "@linxiraos/zeta/vibe/runtime";

const SCHEMA = {
	type: "object",
	properties: { verdict: { type: "string" } },
	required: ["verdict"],
};

function resultFor(id: string, agent: string, task: string, patch: Partial<SingleResult> = {}): SingleResult {
	return {
		index: 0,
		id,
		agent,
		agentSource: "bundled",
		task,
		exitCode: 0,
		output: "done",
		stderr: "",
		truncated: false,
		durationMs: 1,
		tokens: 0,
		requests: 0,
		...patch,
	};
}

function registerIdleWorker(id: string, ownerId: string): void {
	const steer = vi.fn(async () => {});
	AgentRegistry.global().register({
		id,
		displayName: id,
		kind: "sub",
		parentId: ownerId,
		status: "idle",
		session: { isStreaming: false, steer } as never,
	});
}

function structuredVerdict(): StructuredSubagentOutput {
	return { source: "caller", mode: "strict", status: "valid", data: { verdict: "ok" } };
}

describe("vibe worker-to-verifier handoff", () => {
	let manager: AsyncJobManager;
	let parent: ToolSession;
	const ownerId = "vibe-handoff-owner";
	const parentSessionId = "vibe-handoff-parent";

	beforeEach(() => {
		AgentRegistry.resetGlobalForTests();
		VibeSessionRegistry.resetGlobalForTests();
		manager = new AsyncJobManager({ onJobComplete: () => {} });
		parent = {
			cwd: "/tmp",
			settings: Settings.isolated({ "task.enableLsp": false }),
			asyncJobManager: manager,
			getAgentId: () => ownerId,
			getSessionId: () => parentSessionId,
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

	it("hands a first-turn structured result directly to the named verifier", async () => {
		const verifierPrompt = "prepare verification";
		const sourcePrompt = "implement the feature";
		const verifierGate = Promise.withResolvers<void>();
		const sourceOutput: StructuredSubagentOutput = structuredVerdict();
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async (options: ExecutorOptions) => {
			if (options.task === verifierPrompt) {
				await verifierGate.promise;
				return resultFor(options.id, options.agent.name, options.task ?? "", { output: "verifier ready" });
			}
			return resultFor(options.id, options.agent.name, options.task ?? "", {
				output: "implemented with evidence",
				outputPath: path.join("/tmp", `${options.id}.md`),
				structuredOutput: sourceOutput,
			});
		});
		const handoffTurn = Promise.withResolvers<FollowUpTurnOptions>();
		vi.spyOn(executorModule, "runSubagentFollowUpTurn").mockImplementation(async options => {
			handoffTurn.resolve(options);
			return resultFor(options.id, options.agent.name, options.message, { output: "verified" });
		});

		const registry = VibeSessionRegistry.global();
		const verifier = await registry.spawn(parent, {
			cli: "fast",
			role: "verifier",
			name: "Verifier",
			prompt: verifierPrompt,
		});
		registerIdleWorker(verifier.id, ownerId);
		verifierGate.resolve();
		await manager.getJob(verifier.jobId)?.promise;

		const source = await registry.spawn(parent, {
			cli: "fast",
			role: "implementer",
			name: "Implementer",
			prompt: sourcePrompt,
			outputSchema: SCHEMA,
			schemaMode: "strict",
			handoffTo: verifier.id,
		});
		const sourceJob = manager.getJob(source.jobId);
		if (!sourceJob) throw new Error("missing source turn job");
		await sourceJob.promise;

		// No director send/relay occurs: the verifier's next turn starts directly
		// from the source turn settlement and receives the compact envelope.
		const delivered = await handoffTurn.promise;
		expect(delivered.id).toBe(verifier.id);
		expect(delivered.message).toContain(`<vibe-turn session="Implementer"`);
		expect(delivered.message).toContain("implemented with evidence");
		expect(delivered.message).toContain(
			'<structured status="valid" source="caller" mode="strict" payload="agent://Implementer" fields="agent://Implementer/<field>" />',
		);
		expect(delivered.message).toContain('<artifact kind="output" ref="agent://Implementer" />');
		expect(delivered.message).toContain('<artifact kind="transcript" ref="history://Implementer" />');
		expect(delivered.message).not.toContain("<handoff");

		expect(sourceJob.status, sourceJob.errorText ?? sourceJob.resultText).toBe("completed");
		expect(sourceJob.resultText ?? "").toContain(
			`<handoff to="${verifier.id}" mode="turn" job="${verifier.id}-t2" />`,
		);
		expect(sourceJob.structured).toEqual(sourceOutput);

		const verifierJob = manager.getJob(`${verifier.id}-t2`);
		if (!verifierJob) throw new Error("missing verifier follow-up job");
		await verifierJob.promise;
		expect(verifierJob.status, verifierJob.errorText ?? verifierJob.resultText).toBe("completed");
	});

	it("hands a follow-up vibe_send turn directly to the named verifier", async () => {
		const sourceFirstGate = Promise.withResolvers<void>();
		const sourceStructured = structuredVerdict();
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			if (options.id === "Verifier") {
				return resultFor(options.id, options.agent.name, options.task ?? "", { output: "verifier ready" });
			}
			await sourceFirstGate.promise;
			return resultFor(options.id, options.agent.name, options.task ?? "", { output: "first turn done" });
		});
		const handoffTurn = Promise.withResolvers<FollowUpTurnOptions>();
		vi.spyOn(executorModule, "runSubagentFollowUpTurn").mockImplementation(async options => {
			if (options.id === "Implementer") {
				return resultFor(options.id, options.agent.name, options.message, {
					output: "revised with evidence",
					outputPath: path.join("/tmp", `${options.id}.md`),
					structuredOutput: sourceStructured,
				});
			}
			handoffTurn.resolve(options);
			return resultFor(options.id, options.agent.name, options.message, { output: "verified" });
		});

		const registry = VibeSessionRegistry.global();
		const verifier = await registry.spawn(parent, {
			cli: "fast",
			role: "verifier",
			name: "Verifier",
			prompt: "prepare verification",
		});
		registerIdleWorker(verifier.id, ownerId);
		await manager.getJob(verifier.jobId)?.promise;

		const source = await registry.spawn(parent, {
			cli: "fast",
			role: "implementer",
			name: "Implementer",
			prompt: "initial work",
		});
		registerIdleWorker(source.id, ownerId);
		sourceFirstGate.resolve();
		await manager.getJob(source.jobId)?.promise;

		const sent = await registry.send(parent, {
			session: source.id,
			message: "revise the patch",
			outputSchema: SCHEMA,
			schemaMode: "strict",
			handoffTo: verifier.id,
		});
		expect(sent.mode).toBe("turn");
		const sourceJob = manager.getJob(sent.jobId!);
		if (!sourceJob) throw new Error("missing source follow-up job");
		await sourceJob.promise;
		expect(sourceJob.status, sourceJob.errorText ?? sourceJob.resultText).toBe("completed");

		const delivered = await handoffTurn.promise;
		expect(delivered.id).toBe(verifier.id);
		expect(delivered.message).toContain(`<vibe-turn session="Implementer"`);
		expect(delivered.message).toContain("revised with evidence");
		expect(delivered.message).toContain('payload="agent://Implementer"');
		expect(sourceJob.resultText ?? "").toContain(`<handoff to="${verifier.id}" mode="turn"`);

		const verifierJob = manager.getJob(`${verifier.id}-t2`);
		if (!verifierJob) throw new Error("missing verifier follow-up job");
		await verifierJob.promise;
	});

	it("rejects unknown, dead, self, and mid-turn handoff targets before dispatch", async () => {
		const dispatch = vi.spyOn(executorModule, "runSubprocess");
		const registry = VibeSessionRegistry.global();

		await expect(
			registry.spawn(parent, { cli: "fast", prompt: "bad handoff", handoffTo: "Missing" }),
		).rejects.toThrow(/Unknown vibe session "Missing"/);
		expect(dispatch).not.toHaveBeenCalled();

		registry.registerRecordForTests({
			id: "DeadTarget",
			ownerId,
			state: "dead",
			parentSessionId,
		});
		await expect(
			registry.spawn(parent, { cli: "fast", prompt: "dead handoff", handoffTo: "DeadTarget" }),
		).rejects.toThrow(/Handoff target vibe session "DeadTarget" is not available/);
		expect(dispatch).not.toHaveBeenCalled();

		registry.registerRecordForTests({
			id: "LiveTarget",
			ownerId,
			state: "idle",
			parentSessionId,
		});
		const release = Promise.withResolvers<void>();
		dispatch.mockImplementation(async options => {
			await release.promise;
			return resultFor(options.id, options.agent.name, options.task ?? "", { output: "done" });
		});
		const source = await registry.spawn(parent, { cli: "fast", name: "Source", prompt: "work" });
		await expect(
			registry.send(parent, { session: source.id, message: "next", handoffTo: source.id }),
		).rejects.toThrow(/cannot hand off a turn to itself/);
		await expect(
			registry.send(parent, { session: source.id, message: "next", handoffTo: "LiveTarget" }),
		).rejects.toThrow(/already has a turn in flight/);
		release.resolve();
		await manager.getJob(source.jobId)?.promise;
	});

	it("fails the source turn cleanly when the verifier becomes unavailable before delivery", async () => {
		const verifierGate = Promise.withResolvers<void>();
		const verifierPrompt = "prepare verification";
		const sourceStructured = structuredVerdict();
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			if (options.task === verifierPrompt) {
				await verifierGate.promise;
				return resultFor(options.id, options.agent.name, options.task ?? "", { output: "verifier ready" });
			}
			return resultFor(options.id, options.agent.name, options.task ?? "", {
				output: "source work done",
				outputPath: path.join("/tmp", `${options.id}.md`),
				structuredOutput: sourceStructured,
			});
		});
		const registry = VibeSessionRegistry.global();
		const verifier = await registry.spawn(parent, {
			cli: "fast",
			role: "verifier",
			name: "Verifier",
			prompt: verifierPrompt,
		});
		registerIdleWorker(verifier.id, ownerId);
		verifierGate.resolve();
		await manager.getJob(verifier.jobId)?.promise;

		AgentRegistry.global().setStatus(verifier.id, "aborted");
		const source = await registry.spawn(parent, {
			cli: "fast",
			name: "Implementer",
			role: "implementer",
			prompt: "work",
			outputSchema: SCHEMA,
			handoffTo: verifier.id,
		});
		const sourceJob = manager.getJob(source.jobId);
		if (!sourceJob) throw new Error("missing source job");
		await sourceJob.promise;

		expect(sourceJob.status).toBe("failed");
		expect(sourceJob.errorText ?? "").toContain("source work done");
		expect(sourceJob.errorText ?? "").toContain(`<handoff to="${verifier.id}" mode="failed" error="`);
		expect(sourceJob.structured).toEqual(sourceStructured);
	});
});
