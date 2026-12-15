/**
 * Worker TODO ownership policy in `runSubprocess`: a first-level subagent keeps
 * `todo` only when its agent definition opts in via `ownsTodo`; ordinary and
 * nested children strip it, while a prewalk hand-off still keeps it.
 */
import { afterEach, describe, expect, it, vi } from "bun:test";
import type { Model } from "@linxiraos/pi-ai";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { Settings } from "@linxiraos/zeta/config/settings";
import type { LoadExtensionsResult } from "@linxiraos/zeta/extensibility/extensions/types";
import type { CreateAgentSessionResult } from "@linxiraos/zeta/sdk";
import * as sdkModule from "@linxiraos/zeta/sdk";
import type { AgentSession, AgentSessionEvent, PromptOptions } from "@linxiraos/zeta/session/agent-session";
import { runSubprocess } from "@linxiraos/zeta/task/executor";
import type { AgentDefinition } from "@linxiraos/zeta/task/types";
import { EventBus } from "@linxiraos/zeta/utils/event-bus";
import { createSessionDefaults } from "../helpers/session-defaults";

function yieldEmittingSession(initialTools: string[] = ["read", "todo", "yield"]): AgentSession {
	const listeners: Array<(event: AgentSessionEvent) => void> = [];
	let activeTools = initialTools;
	const session = {
		...createSessionDefaults(),
		state: { messages: [] },
		agent: { state: { systemPrompt: ["test"] } },
		model: undefined,
		extensionRunner: undefined,
		sessionManager: { appendSessionInit: () => {} },
		getActiveToolNames: () => activeTools,
		getEnabledToolNames: () => activeTools,
		getAllToolNames: () => activeTools,
		setActiveToolsByName: async (toolNames: string[]) => {
			activeTools = toolNames;
		},
		subscribe: (listener: (event: AgentSessionEvent) => void) => {
			listeners.push(listener);
			return () => {
				const index = listeners.indexOf(listener);
				if (index >= 0) listeners.splice(index, 1);
			};
		},
		prompt: async (_text: string, _options?: PromptOptions) => {
			for (const listener of listeners) {
				listener({
					type: "tool_execution_end",
					toolCallId: "tool-yield",
					toolName: "yield",
					result: {
						content: [{ type: "text", text: "Result submitted." }],
						details: { status: "success", data: { ok: true } },
					},
					isError: false,
				});
			}
			return true;
		},
	};
	return session as unknown as AgentSession;
}

function createSessionResult(session: AgentSession): CreateAgentSessionResult {
	return {
		session,
		extensionsResult: { extensions: [], errors: [], runtime: {} as unknown } as unknown as LoadExtensionsResult,
		setToolUIContext: () => {},
		eventBus: new EventBus(),
	};
}

function modelOrThrow(id: string): Model {
	const model = getBundledModel("anthropic", id);
	if (!model) throw new Error(`Expected bundled model ${id}`);
	return model;
}

function createModelRegistry(models: Model[]): ModelRegistry {
	return {
		authStorage: {},
		refresh: async () => {},
		awaitBackgroundRefresh: async () => {},
		getAvailable: () => models,
		getApiKey: async () => "test-key",
		hasConfiguredAuth: () => true,
	} as unknown as ModelRegistry;
}

const baseAgent: AgentDefinition = {
	name: "task",
	description: "test",
	systemPrompt: "test",
	source: "bundled",
};

describe("runSubprocess worker todo ownership", () => {
	const primary = modelOrThrow("claude-sonnet-4-5");
	const target = modelOrThrow("claude-sonnet-4-6");

	function baseOptions(id: string, settings: Settings) {
		return {
			cwd: "/tmp",
			task: "do work",
			index: 0,
			id,
			settings,
			modelRegistry: createModelRegistry([primary, target]),
			enableLsp: false,
		};
	}

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("strips todo from a non-owning first-level subagent and does not pass ownsTodo", async () => {
		const session = yieldEmittingSession();
		const spy = vi.spyOn(sdkModule, "createAgentSession").mockResolvedValue(createSessionResult(session));

		const result = await runSubprocess({
			...baseOptions("subagent-todo-stripped", Settings.isolated()),
			agent: { ...baseAgent, model: [`${primary.provider}/${primary.id}`] },
		});

		expect(result.exitCode).toBe(0);
		expect(spy.mock.calls[0]?.[0]?.ownsTodo).toBeUndefined();
		expect(spy.mock.calls[0]?.[0]?.taskDepth).toBe(1);
		expect(session.getActiveToolNames()).not.toContain("todo");
	});

	it("keeps todo for an ownsTodo first-level worker and forwards ownsTodo", async () => {
		const session = yieldEmittingSession();
		const spy = vi.spyOn(sdkModule, "createAgentSession").mockResolvedValue(createSessionResult(session));

		const result = await runSubprocess({
			...baseOptions("subagent-owns-todo", Settings.isolated()),
			agent: {
				...baseAgent,
				model: [`${primary.provider}/${primary.id}`],
				ownsTodo: true,
			},
		});

		expect(result.exitCode).toBe(0);
		expect(spy.mock.calls[0]?.[0]?.ownsTodo).toBe(true);
		expect(spy.mock.calls[0]?.[0]?.taskDepth).toBe(1);
		expect(session.getActiveToolNames()).toContain("todo");
	});

	it("strips todo from a nested child even when its agent definition opts in", async () => {
		const session = yieldEmittingSession();
		const spy = vi.spyOn(sdkModule, "createAgentSession").mockResolvedValue(createSessionResult(session));

		const result = await runSubprocess({
			...baseOptions("subagent-nested-owns-todo", Settings.isolated()),
			taskDepth: 1,
			agent: {
				...baseAgent,
				model: [`${primary.provider}/${primary.id}`],
				ownsTodo: true,
			},
		});

		expect(result.exitCode).toBe(0);
		expect(spy.mock.calls[0]?.[0]?.ownsTodo).toBeUndefined();
		expect(spy.mock.calls[0]?.[0]?.taskDepth).toBe(2);
		expect(session.getActiveToolNames()).not.toContain("todo");
	});

	it("keeps todo under prewalk without setting ownsTodo", async () => {
		const session = yieldEmittingSession();
		const spy = vi.spyOn(sdkModule, "createAgentSession").mockResolvedValue(createSessionResult(session));

		const result = await runSubprocess({
			...baseOptions("subagent-prewalk-todo", Settings.isolated()),
			agent: {
				...baseAgent,
				model: [`${primary.provider}/${primary.id}`],
				prewalk: `${target.provider}/${target.id}`,
			},
		});

		expect(result.exitCode).toBe(0);
		expect(spy.mock.calls[0]?.[0]?.ownsTodo).toBeUndefined();
		expect(session.getActiveToolNames()).toContain("todo");
	});
});
