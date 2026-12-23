import { afterEach, describe, expect, it, vi } from "bun:test";
import type { Model } from "@linxiraos/pi-ai";
import { cfgModelAgents } from "@linxiraos/zeta/config/model-settings";
import { Settings } from "@linxiraos/zeta/config/settings";
import { createAgentsHubDeps } from "@linxiraos/zeta/modes/agents-hub-deps";
import {
	buildModelsControlSnapshot,
	type ModelsControlRegistry,
} from "@linxiraos/zeta/server/web-gateway/models-control";
import {
	applyAgentModelOverrideWrite,
	effectiveAgentModelOverride,
	resolveEffectiveAgentModelTarget,
} from "@linxiraos/zeta/task/agent-identity";
import * as discoveryModule from "@linxiraos/zeta/task/discovery";
import { cfgTaskAgentModelOverrides } from "@linxiraos/zeta/task/settings";
import type { ConfiguredThinkingLevel } from "@linxiraos/zeta/utils/render-utils";

function makeModel(provider: string, id: string): Model {
	return { provider, id, kind: "chat", name: id } as unknown as Model;
}

const MODELS = [
	makeModel("openai", "canonical"),
	makeModel("openai", "legacy"),
	makeModel("openai", "fallback"),
	makeModel("openai", "new"),
];

const registry: ModelsControlRegistry = {
	getAll: () => MODELS,
	find: (provider, id) => MODELS.find(model => model.provider === provider && model.id === id),
	hasConcreteAuth: () => true,
	getError: () => undefined,
};

const credentials = { has: () => false };

afterEach(() => {
	vi.restoreAllMocks();
});

describe("modelAgents unification surfaces", () => {
	it("reports modelAgents precedence consistently across resolver, models-control and Agents Hub", async () => {
		const settings = Settings.isolated({
			modelRoles: { default: "openai/canonical", task: "openai/canonical", slow: "openai/canonical" },
			modelAgents: {
				worker: {
					model: "openai/canonical",
					thinkingLevel: "high" as ConfiguredThinkingLevel,
					fallback: ["openai/fallback"],
				},
			},
			"task.agentModelOverrides": { worker: "openai/legacy", scout: "openai/legacy" },
		});

		expect(resolveEffectiveAgentModelTarget(settings, "worker")).toMatchObject({
			selector: "openai/canonical",
			source: "agent",
			overrideSource: "modelAgents",
			thinkingLevel: "high",
			fallback: ["openai/fallback"],
			fallbackSource: "agent",
		});

		const snapshot = buildModelsControlSnapshot({ settings, registry, credentials });
		expect(snapshot.agents.find(target => target.target === "worker")).toMatchObject({
			selector: "openai/canonical",
			source: "agent",
			thinkingLevel: "high",
			fallback: ["openai/fallback"],
			fallbackSource: "agent",
		});
		expect(snapshot.agents.find(target => target.target === "scout")).toMatchObject({
			selector: "openai/legacy",
			source: "agent",
		});
		expect(snapshot.teamTargets.find(target => target.target === "worker")).toMatchObject({
			selector: "openai/canonical",
			source: "agent",
		});
		expect(snapshot.vibeTargets.find(target => target.target === "worker")).toMatchObject({
			selector: "openai/canonical",
			source: "agent",
		});

		vi.spyOn(discoveryModule, "discoverAgents").mockResolvedValue({
			agents: [
				{
					name: "worker",
					description: "worker",
					systemPrompt: "work",
					source: "bundled",
					model: ["openai/canonical"],
				},
				{
					name: "scout",
					description: "scout",
					systemPrompt: "scout",
					source: "bundled",
					model: ["openai/legacy"],
				},
			],
			projectAgentsDir: null,
		});
		const deps = createAgentsHubDeps("/tmp", settings, {} as never, () => ({}) as never);
		const loaded = await deps.loadAgents();
		expect(loaded.find(agent => agent.name === "worker")?.overrideModel).toBe("openai/canonical");
		expect(loaded.find(agent => agent.name === "scout")?.overrideModel).toBe("openai/legacy");
	});

	it("writes canonical modelAgents entries and migrates legacy entries", () => {
		const settings = Settings.isolated({
			modelAgents: {
				worker: {
					model: "openai/canonical",
					thinkingLevel: "high" as ConfiguredThinkingLevel,
					fallback: ["openai/fallback"],
				},
			},
			"task.agentModelOverrides": { worker: "openai/legacy", scout: "openai/legacy" },
		});
		const deps = createAgentsHubDeps("/tmp", settings, {} as never, () => ({}) as never);

		deps.setAgentOverride("model", "worker", "openai/new");

		expect(cfgModelAgents.get(settings).worker).toEqual({
			model: "openai/new",
			thinkingLevel: "high" as ConfiguredThinkingLevel,
			fallback: ["openai/fallback"],
		});
		expect(cfgTaskAgentModelOverrides.get(settings)).toEqual({ scout: "openai/legacy" });

		deps.setAgentOverride("model", "worker", undefined);
		expect(cfgModelAgents.get(settings).worker).toEqual({
			thinkingLevel: "high" as ConfiguredThinkingLevel,
			fallback: ["openai/fallback"],
		});
	});

	it("migrates pages map edits and reads the same effective override", () => {
		const result = applyAgentModelOverrideWrite(
			{ scout: { model: "openai/canonical", thinkingLevel: "low" } },
			{ scout: "openai/legacy", other: "openai/other" },
			"scout",
			"openai/new",
		);
		expect(result.changed).toBe(true);
		expect(result.modelAgents.scout).toEqual({ model: "openai/new", thinkingLevel: "low" });
		expect(result.legacyOverrides).toEqual({ other: "openai/other" });
		expect(effectiveAgentModelOverride(result.modelAgents, result.legacyOverrides, "scout")).toBe("openai/new");
		expect(effectiveAgentModelOverride({}, { worker: ["openai/a", "openai/b"] }, "worker")).toBe("openai/a,openai/b");
	});
});
