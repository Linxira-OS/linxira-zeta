import { describe, expect, it } from "bun:test";
import { createMockModel } from "@linxiraos/pi-ai/providers/mock";
import { Agent } from "@linxiraos/pi-agent-core";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import { cancelAgentRegistration } from "@linxiraos/zeta/async/job-control";
import { AsyncJobManager } from "@linxiraos/zeta/async/job-manager";
import { AgentLifecycleManager } from "@linxiraos/zeta/registry/agent-lifecycle";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { Settings } from "@linxiraos/zeta/config/settings";
import { parseInternalUrl } from "@linxiraos/zeta/internal-urls/parse";
import { ProcProtocolHandler } from "@linxiraos/zeta/internal-urls/proc-protocol";
import { AgentRegistry } from "@linxiraos/zeta/registry/agent-registry";
import { AgentSession } from "@linxiraos/zeta/session/agent-session";
import { AuthStorage } from "@linxiraos/zeta/session/auth-storage";
import { isUserInterruptAbort } from "@linxiraos/zeta/session/messages";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import type { ToolSession } from "@linxiraos/zeta/tools";
import type { AssistantMessage } from "@linxiraos/pi-ai";
import { TempDir } from "@linxiraos/pi-utils";

describe("proc://<id>/kill of a running subagent", () => {
	it("records the parent agent's kill on the child's transcript instead of a user interrupt", async () => {
		const tempDir = TempDir.createSync("@pi-agent-kill-label-");
		const authStorage = await AuthStorage.create(":memory:");
		authStorage.keys.setRuntime("anthropic", "test-key");
		const model = getBundledModel("anthropic", "claude-sonnet-4-5");
		if (!model) throw new Error("Expected bundled Anthropic test model");
		const streaming = Promise.withResolvers<void>();
		const endedAssistants: AssistantMessage[] = [];
		const mock = createMockModel({
			responses: [
				() => {
					streaming.resolve();
					return { content: ["working"], delayMs: 60_000 };
				},
			],
		});
		const sessionManager = SessionManager.inMemory();
		const child = new AgentSession({
			agent: new Agent({
				getApiKey: () => "test-key",
				initialState: { model, systemPrompt: ["Test"], tools: [] },
				streamFn: mock.stream,
			}),
			sessionManager,
			settings: Settings.isolated({ "compaction.enabled": false }),
			modelRegistry: new ModelRegistry(authStorage, tempDir.join("models.yml")),
		});
		child.agent.subscribe(event => {
			if (event.type === "message_end" && event.message.role === "assistant") endedAssistants.push(event.message);
		});
		const registry = new AgentRegistry();
		registry.register({ id: "Worker", displayName: "Worker", kind: "sub", parentId: "Main", session: child });
		const manager = new AsyncJobManager({});
		const parent = {
			cwd: process.cwd(),
			hasUI: false,
			getAgentId: () => "Main",
			asyncJobManager: manager,
			agentRegistry: registry,
			settings: Settings.isolated({ "launch.enabled": false }),
		} as unknown as ToolSession;
		try {
			void child.prompt("work until stopped");
			await streaming.promise;

			const killed = await new ProcProtocolHandler().write(parseInternalUrl("proc://Worker/kill"), "", {
				session: parent,
			});
			expect(killed.details?.proc).toMatchObject({ cancelled: [{ id: "Worker", status: "cancelled" }] });

			const aborted = endedAssistants.findLast(message => message.stopReason === "aborted");
			if (!aborted) throw new Error("Expected aborted assistant turn");
			expect(aborted.errorMessage).toBe("Stopped by parent agent");
			// The kill still counts as a deliberate interrupt, so runtime handling is unchanged.
			expect(isUserInterruptAbort(aborted)).toBe(true);
		} finally {
			await child.dispose();
			await manager.dispose();
			authStorage.close();
			await tempDir.remove();
		}
	});
});

describe("cancelAgentRegistration descendants", () => {
	it("terminalizes a cancelled agent's running and parked descendants", async () => {
		const tempDir = TempDir.createSync("@pi-agent-cancel-tree-");
		const registry = new AgentRegistry();
		const lifecycle = new AgentLifecycleManager(registry);
		const files = {
			worker: tempDir.join("Worker.jsonl"),
			child: tempDir.join("Child.jsonl"),
			grand: tempDir.join("Grand.jsonl"),
		};
		for (const file of Object.values(files)) await Bun.write(file, "");
		const aborts: string[] = [];
		const disposed: string[] = [];
		const live = (id: string) => ({
			abort: async () => {
				aborts.push(id);
			},
			dispose: async () => {
				disposed.push(id);
			},
		});
		registry.register({
			id: "Worker",
			displayName: "Worker",
			kind: "sub",
			parentId: "Main",
			session: live("Worker") as never,
			sessionFile: files.worker,
			status: "running",
		});
		registry.register({
			id: "Child",
			displayName: "Child",
			kind: "sub",
			parentId: "Worker",
			session: live("Child") as never,
			sessionFile: files.child,
			status: "running",
		});
		registry.register({
			id: "Grand",
			displayName: "Grand",
			kind: "sub",
			parentId: "Child",
			session: null,
			sessionFile: files.grand,
			status: "parked",
		});
		try {
			const outcome = await cancelAgentRegistration(
				{ agentRegistry: registry, agentLifecycle: () => lifecycle },
				"Main",
				"Worker",
				"Stopped by parent agent",
			);
			expect(outcome).toMatchObject({ id: "Worker", status: "cancelled" });
			expect(aborts).toEqual(["Worker"]);
			expect(disposed).toEqual(["Child", "Worker"]);
			for (const id of ["Worker", "Child", "Grand"]) {
				expect(registry.get(id)).toMatchObject({ status: "aborted", session: null });
			}
			for (const file of Object.values(files)) {
				expect(await Bun.file(`${file}.tombstone`).exists()).toBe(true);
			}
		} finally {
			lifecycle.dispose(Date.now());
			tempDir.removeSync();
		}
	});
});
