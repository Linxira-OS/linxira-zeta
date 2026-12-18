/**
 * Contract: a Vibe worker turn can request structured output with the task
 * contract's schema mode/sidecar semantics, while schema-less turns keep the
 * existing prose result unchanged.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import * as path from "node:path";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import { TempDir } from "@linxiraos/pi-utils";
import { AsyncJobManager } from "@linxiraos/zeta/async/job-manager";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { Settings } from "@linxiraos/zeta/config/settings";
import { AgentRegistry } from "@linxiraos/zeta/registry/agent-registry";
import { createAgentSession } from "@linxiraos/zeta/sdk";
import type { SubagentStructuredPromptUpdate } from "@linxiraos/zeta/session/agent-session-types";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import * as executorModule from "@linxiraos/zeta/task/executor";
import type { ExecutorOptions, FollowUpTurnOptions } from "@linxiraos/zeta/task/executor";
import type { SingleResult, StructuredSubagentOutput } from "@linxiraos/zeta/task/task-details";
import type { ToolSession } from "@linxiraos/zeta/tools";
import { VibeSessionRegistry } from "@linxiraos/zeta/vibe/runtime";
import { createInMemoryAuthStorage } from "../helpers/agent-session-setup";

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

describe("vibe structured worker output", () => {
	let manager: AsyncJobManager;
	let parent: ToolSession;
	const ownerId = "vibe-structured-owner";

	beforeEach(() => {
		AgentRegistry.resetGlobalForTests();
		VibeSessionRegistry.resetGlobalForTests();
		manager = new AsyncJobManager({ onJobComplete: () => {} });
		parent = {
			cwd: "/tmp",
			settings: Settings.isolated({ "task.enableLsp": false }),
			asyncJobManager: manager,
			getAgentId: () => ownerId,
			getSessionId: () => "vibe-structured-parent",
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

	it("forwards outputSchema/schemaMode to the first turn and renders the structured verdict", async () => {
		const captured = Promise.withResolvers<ExecutorOptions>();
		const structured: StructuredSubagentOutput = {
			source: "caller",
			mode: "strict",
			status: "valid",
			data: { verdict: "ok" },
		};
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			captured.resolve(options);
			return resultFor(options.id, options.agent.name, options.task ?? "", {
				output: JSON.stringify({ verdict: "ok" }),
				outputPath: path.join("/tmp", `${options.id}.md`),
				structuredOutput: structured,
			});
		});

		const spawned = await VibeSessionRegistry.global().spawn(parent, {
			cli: "fast",
			name: "Structured",
			prompt: "judge it",
			outputSchema: SCHEMA,
			schemaMode: "strict",
		});
		const options = await captured.promise;
		expect(options.outputSchema).toEqual(SCHEMA);
		expect(options.outputSchemaMode).toBe("strict");
		expect(options.outputSchemaSource).toBe("caller");

		const job = manager.getJob(spawned.jobId);
		if (!job) throw new Error("missing Vibe turn job");
		await job.promise;
		expect(job.status, job.errorText ?? job.resultText).toBe("completed");
		expect(job.resultText ?? "").toContain(
			'<structured status="valid" source="caller" mode="strict" payload="agent://Structured" fields="agent://Structured/<field>" />',
		);
		expect(job.structured).toEqual(structured);
	});

	it("leaves schema-less turns unchanged", async () => {
		const captured = Promise.withResolvers<ExecutorOptions>();
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			captured.resolve(options);
			return resultFor(options.id, options.agent.name, options.task ?? "", { output: "plain answer" });
		});

		const spawned = await VibeSessionRegistry.global().spawn(parent, {
			cli: "fast",
			name: "Plain",
			prompt: "answer",
		});
		const options = await captured.promise;
		expect(options.outputSchema).toBeUndefined();
		expect(options.outputSchemaMode).toBeUndefined();
		expect(options.outputSchemaSource).toBeUndefined();

		const job = manager.getJob(spawned.jobId);
		if (!job) throw new Error("missing Vibe turn job");
		await job.promise;
		expect(job.status, job.errorText ?? job.resultText).toBe("completed");
		expect(job.resultText ?? "").toContain("plain answer");
		expect(job.resultText ?? "").not.toContain("<structured");
	});

	it("forwards per-turn outputSchema/schemaMode on vibe_send", async () => {
		const firstGate = Promise.withResolvers<void>();
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			await firstGate.promise;
			return resultFor(options.id, options.agent.name, options.task ?? "", { output: "first done" });
		});
		const spawned = await VibeSessionRegistry.global().spawn(parent, {
			cli: "fast",
			name: "Followup",
			prompt: "first",
		});
		AgentRegistry.global().register({
			id: spawned.id,
			displayName: spawned.id,
			kind: "sub",
			parentId: ownerId,
			status: "idle",
			session: { isStreaming: false, steer: vi.fn() } as never,
		});
		firstGate.resolve();
		await manager.getJob(spawned.jobId)?.promise;

		const captured = Promise.withResolvers<FollowUpTurnOptions>();
		const structured: StructuredSubagentOutput = {
			source: "caller",
			mode: "permissive",
			status: "valid",
			data: { verdict: "followup-ok" },
		};
		vi.spyOn(executorModule, "runSubagentFollowUpTurn").mockImplementation(async options => {
			captured.resolve(options);
			return resultFor(options.id, options.agent.name, options.message, {
				output: JSON.stringify({ verdict: "followup-ok" }),
				outputPath: path.join("/tmp", `${options.id}.md`),
				structuredOutput: structured,
			});
		});

		const sent = await VibeSessionRegistry.global().send(parent, {
			session: spawned.id,
			message: "judge next turn",
			outputSchema: SCHEMA,
			schemaMode: "permissive",
		});
		expect(sent.mode).toBe("turn");
		const options = await captured.promise;
		expect(options.outputSchema).toEqual(SCHEMA);
		expect(options.outputSchemaMode).toBe("permissive");
		expect(options.outputSchemaSource).toBe("caller");

		const job = manager.getJob(sent.jobId!);
		if (!job) throw new Error("missing follow-up job");
		await job.promise;
		expect(job.status, job.errorText ?? job.resultText).toBe("completed");
		expect(job.resultText ?? "").toContain(
			'<structured status="valid" source="caller" mode="permissive" payload="agent://Followup" fields="agent://Followup/<field>" />',
		);
	});

	it("rejects invalid schemas before dispatch and schemas on an in-flight turn", async () => {
		const dispatch = vi.spyOn(executorModule, "runSubprocess");
		await expect(
			VibeSessionRegistry.global().spawn(parent, {
				cli: "fast",
				prompt: "bad schema",
				outputSchema: false,
				schemaMode: "strict",
			}),
		).rejects.toThrow(/Invalid strict caller output schema/);
		expect(dispatch).not.toHaveBeenCalled();

		const release = Promise.withResolvers<void>();
		dispatch.mockImplementation(async options => {
			await release.promise;
			return resultFor(options.id, options.agent.name, options.task ?? "");
		});
		const spawned = await VibeSessionRegistry.global().spawn(parent, {
			cli: "fast",
			name: "Busy",
			prompt: "work",
		});
		await expect(
			VibeSessionRegistry.global().send(parent, {
				session: spawned.id,
				message: "next",
				outputSchema: SCHEMA,
			}),
		).rejects.toThrow(/already has a turn in flight/);
		release.resolve();
		await manager.getJob(spawned.jobId)?.promise;
	});

	it("installs and removes the hidden yield contract on a real session", async () => {
		using tempDir = TempDir.createSync("@vibe-yield-contract-");
		const authStorage = createInMemoryAuthStorage();
		authStorage.keys.setRuntime("anthropic", "test-key");
		const settings = Settings.isolated({ "compaction.enabled": false });
		const modelRegistry = new ModelRegistry(authStorage, path.join(tempDir.path(), "models.yml"), {
			settings,
		});
		const model = getBundledModel("anthropic", "claude-sonnet-4-5");
		if (!model) throw new Error("Expected bundled anthropic/claude-sonnet-4-5 model");
		const updates: SubagentStructuredPromptUpdate[] = [];
		const { session } = await createAgentSession({
			cwd: tempDir.path(),
			agentDir: tempDir.path(),
			sessionManager: SessionManager.inMemory(tempDir.path()),
			settings,
			modelRegistry,
			authStorage,
			model,
			disableExtensionDiscovery: true,
			skills: [],
			contextFiles: [],
			promptTemplates: [],
			slashCommands: [],
			enableMCP: false,
			enableLsp: false,
			skipPythonPreflight: true,
			cacheWarming: "off",
			updateSubagentPromptInputs: update => updates.push(update),
		});
		try {
			expect(session.getToolByName("yield")).toBeUndefined();
			await session.configureTurnStructuredOutput(SCHEMA, { outputSchemaSource: "caller" });
			expect(session.getToolByName("yield")).toBeDefined();
			expect(session.getActiveToolNames()).toContain("yield");
			expect(updates.at(-1)).toEqual({
				structured: true,
				outputSchema: SCHEMA,
				outputSchemaOverridesAgent: true,
			});
			expect(JSON.stringify(session.getToolByName("yield")?.parameters)).toContain("verdict");

			await session.configureTurnStructuredOutput(undefined);
			expect(session.getToolByName("yield")).toBeUndefined();
			expect(session.getActiveToolNames()).not.toContain("yield");
			expect(updates.at(-1)).toEqual({
				structured: false,
				outputSchema: undefined,
				outputSchemaOverridesAgent: false,
			});
		} finally {
			await session.dispose();
			authStorage.close();
		}
	});

	it("fails strict structured turns cleanly while permissive invalid turns stay delivered", async () => {
		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			const structured: StructuredSubagentOutput = {
				source: "caller",
				mode: "strict",
				status: "invalid",
				data: { wrong: true },
				error: "schema_violation: missing required fields: verdict",
			};
			return resultFor(options.id, options.agent.name, options.task ?? "", {
				exitCode: 1,
				output: JSON.stringify({ error: "schema_violation", data: { wrong: true } }),
				stderr: "schema_violation: missing required fields: verdict",
				error: "schema_violation: missing required fields: verdict",
				structuredOutput: structured,
			});
		});
		const strict = await VibeSessionRegistry.global().spawn(parent, {
			cli: "fast",
			name: "StrictInvalid",
			prompt: "bad",
			outputSchema: SCHEMA,
			schemaMode: "strict",
		});
		const strictJob = manager.getJob(strict.jobId);
		if (!strictJob) throw new Error("missing strict job");
		await strictJob.promise;
		expect(strictJob.status).toBe("failed");
		expect(strictJob.errorText ?? "").toContain('<structured status="invalid" source="caller" mode="strict" />');
		expect(strictJob.errorText ?? "").toContain("schema_violation");
		expect(strictJob.structured).toMatchObject({ status: "invalid", mode: "strict" });

		vi.spyOn(executorModule, "runSubprocess").mockImplementation(async options => {
			const structured: StructuredSubagentOutput = {
				source: "caller",
				mode: "permissive",
				status: "invalid",
				data: { wrong: true },
				error: "schema validation overridden",
			};
			return resultFor(options.id, options.agent.name, options.task ?? "", {
				output: JSON.stringify({ wrong: true }),
				stderr: "schema validation overridden",
				structuredOutput: structured,
			});
		});
		const permissive = await VibeSessionRegistry.global().spawn(parent, {
			cli: "fast",
			name: "PermissiveInvalid",
			prompt: "bad",
			outputSchema: SCHEMA,
			schemaMode: "permissive",
		});
		const permissiveJob = manager.getJob(permissive.jobId);
		if (!permissiveJob) throw new Error("missing permissive job");
		await permissiveJob.promise;
		expect(permissiveJob.status, permissiveJob.errorText ?? permissiveJob.resultText).toBe("completed");
		expect(permissiveJob.resultText ?? "").toContain(
			'<structured status="invalid" source="caller" mode="permissive" />',
		);
	});
});
