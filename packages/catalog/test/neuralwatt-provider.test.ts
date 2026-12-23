import { afterEach, describe, expect, test } from "bun:test";
import { getEnvApiKey } from "@linxiraos/pi-ai/env-api-key";
import { getProviderDefinition } from "@linxiraos/pi-ai/registry";
import { getOAuthProviders } from "@linxiraos/pi-ai/registry/oauth";
import { buildModel } from "@linxiraos/pi-catalog/build";
import { Effort } from "@linxiraos/pi-catalog/effort";
import { getBundledModels } from "@linxiraos/pi-catalog/models";
import {
	isCatalogDescriptor,
	isCredentialScopedModelCacheProvider,
	resolveModelCacheProviderId,
} from "@linxiraos/pi-catalog/provider-models";
import { DEFAULT_MODEL_PER_PROVIDER, PROVIDER_DESCRIPTORS } from "@linxiraos/pi-catalog/provider-models/descriptors";
import { neuralwattModelManagerOptions } from "@linxiraos/pi-catalog/provider-models/openai-compat";
import type { FetchImpl, Model } from "@linxiraos/pi-catalog/types";
import { mergePreviousSnapshotModels } from "../scripts/generate-models";

const pricing = { input_per_million: 0.45, output_per_million: 3.2, cached_input_per_million: 0.25 };
const originalPrimaryKey = Bun.env.NEURALWATT_API_KEY;
const originalLegacyKey = Bun.env.NW_API_KEY;

afterEach(() => {
	if (originalPrimaryKey === undefined) delete Bun.env.NEURALWATT_API_KEY;
	else Bun.env.NEURALWATT_API_KEY = originalPrimaryKey;
	if (originalLegacyKey === undefined) delete Bun.env.NW_API_KEY;
	else Bun.env.NW_API_KEY = originalLegacyKey;
});

function row(id: string, metadata: object, outputs = ["text"]) {
	return {
		id,
		max_model_len: 1000,
		architecture: { input_modalities: ["text", "image"], output_modalities: outputs },
		metadata: {
			display_name: id.toUpperCase(),
			pricing,
			limits: { max_context_length: 1000, max_output_tokens: 200 },
			capabilities: { tools: true, reasoning: true },
			...metadata,
		},
	};
}

async function discover(data: object[]) {
	const calls: [string, string | null][] = [];
	const fetch: FetchImpl = async (input, init) => {
		calls.push([String(input), new Headers(init?.headers).get("authorization")]);
		return Response.json({ data });
	};
	const specs = await neuralwattModelManagerOptions({ apiKey: "nw-key", fetch }).fetchDynamicModels?.();
	return { calls, models: new Map((specs ?? []).map(spec => [spec.id, buildModel(spec)])) };
}

describe("Neuralwatt provider registration", () => {
	test("registers the descriptor, default model, env keys, and no bundled rows", () => {
		expect(DEFAULT_MODEL_PER_PROVIDER.neuralwatt).toBe("nw-flash");
		const descriptor = PROVIDER_DESCRIPTORS.find(item => item.providerId === "neuralwatt");
		expect(descriptor).toMatchObject({
			defaultModel: "nw-flash",
			dynamicModelsAuthoritative: true,
			skipCrossProviderReferenceFills: true,
			catalogDiscovery: { label: "Neuralwatt", envVars: ["NEURALWATT_API_KEY", "NW_API_KEY"] },
		});
		expect(isCatalogDescriptor(descriptor!)).toBe(true);
		expect(isCredentialScopedModelCacheProvider("neuralwatt")).toBe(true);
		expect(getBundledModels("neuralwatt")).toEqual([]);

		delete Bun.env.NEURALWATT_API_KEY;
		Bun.env.NW_API_KEY = "legacy-key";
		expect(getEnvApiKey("neuralwatt")).toBe("legacy-key");
		Bun.env.NEURALWATT_API_KEY = "primary-key";
		expect(getEnvApiKey("neuralwatt")).toBe("primary-key");
	});

	test("requires an API key before fetching the per-key roster", () => {
		expect(neuralwattModelManagerOptions().fetchDynamicModels).toBeUndefined();
		expect(
			neuralwattModelManagerOptions({ apiKey: "nw-key", fetch: async () => Response.json({ data: [] }) })
				.fetchDynamicModels,
		).toBeDefined();
	});

	test("drops previous-snapshot rows because the per-key roster is never bundled", () => {
		const previous: Model<"openai-completions"> = buildModel({
			id: "nw-flash",
			name: "NW Flash",
			api: "openai-completions",
			provider: "neuralwatt",
			baseUrl: "https://api.neuralwatt.com/v1",
			reasoning: false,
			input: ["text"],
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			contextWindow: null,
			maxTokens: null,
		});
		expect(mergePreviousSnapshotModels([], { neuralwatt: { "nw-flash": previous } }, new Set())).toEqual([]);
	});
});

describe("Neuralwatt discovery", () => {
	test("discovers chat models with the key and drops decision models", async () => {
		const { calls, models } = await discover([
			row("chat", { reasoning: { supported_efforts: ["max", "low", "none"], default_effort: "max" } }),
			row("decision", {}, ["decisions"]),
		]);
		expect(calls).toEqual([["https://api.neuralwatt.com/v1/models", "Bearer nw-key"]]);
		expect([...models.keys()]).toEqual(["chat"]);
		expect(models.get("chat")).toMatchObject({
			name: "CHAT",
			input: ["text", "image"],
			contextWindow: 1000,
			maxTokens: 200,
			cost: { input: 0.45, output: 3.2, cacheRead: 0.25, cacheWrite: 0 },
			thinking: { efforts: [Effort.Low, Effort.Max], defaultLevel: Effort.Max, requiresEffort: false },
			compat: {
				reasoningDisableMode: "none-effort",
				maxTokensField: "max_tokens",
				supportsStore: false,
				supportsDeveloperRole: false,
			},
		});
	});

	test("keeps thinking on for models that do not accept effort none", async () => {
		const { models } = await discover([
			row("glm-5.3", { reasoning: { supported_efforts: ["max", "high", "low"], default_effort: "max" } }),
		]);
		expect(models.get("glm-5.3")).toMatchObject({
			thinking: { efforts: [Effort.Low, Effort.High, Effort.Max], requiresEffort: true },
			compat: { reasoningDisableMode: "lowest-effort" },
		});
	});

	test("sends no effort to a reasoning model that advertises no ladder", async () => {
		const { models } = await discover([row("switchless", { reasoning: null })]);
		expect(models.get("switchless")?.thinking).toBeUndefined();
		expect(models.get("switchless")?.compat).toMatchObject({
			supportsReasoningEffort: false,
			reasoningDisableMode: "omit",
		});
	});

	test("keeps a model without a cache price or output cap", async () => {
		const { models } = await discover([
			row("partial", {
				pricing: { input_per_million: 1, output_per_million: 2 },
				limits: { max_context_length: 1000, max_output_tokens: null },
			}),
			row("free-cache", { pricing: { ...pricing, cached_input_per_million: 0 } }),
		]);
		expect(models.get("partial")).toMatchObject({ maxTokens: 1000, cost: { cacheRead: 1 } });
		expect(models.get("free-cache")?.cost.cacheRead).toBe(0);
	});

	test("marks tools unsupported only when the row says so", async () => {
		const { models } = await discover([
			row("no-tools", { capabilities: { tools: false, reasoning: false } }),
			row("tools-default", { capabilities: { tools: true, reasoning: false } }),
		]);
		expect(models.get("no-tools")?.supportsTools).toBe(false);
		expect(models.get("no-tools")?.reasoning).toBe(false);
		expect(models.get("tools-default")?.supportsTools).toBeUndefined();
	});

	test("scopes the model cache to both the credential and endpoint", () => {
		const accountA = resolveModelCacheProviderId("neuralwatt", {
			apiKey: "nw-account-a",
			baseUrl: "https://api.neuralwatt.com/v1",
		});
		expect(accountA).toBe(
			resolveModelCacheProviderId("neuralwatt", {
				apiKey: "nw-account-a",
				baseUrl: "https://api.neuralwatt.com/v1/",
			}),
		);
		expect(accountA).not.toBe(
			resolveModelCacheProviderId("neuralwatt", {
				apiKey: "nw-account-b",
				baseUrl: "https://api.neuralwatt.com/v1",
			}),
		);
		expect(accountA).not.toBe(
			resolveModelCacheProviderId("neuralwatt", {
				apiKey: "nw-account-a",
				baseUrl: "https://proxy.example/v1",
			}),
		);
		expect(accountA).not.toContain("nw-account-a");
		expect(neuralwattModelManagerOptions({ apiKey: "nw-account-a" }).cacheProviderId).toBe(
			resolveModelCacheProviderId("neuralwatt", { apiKey: "nw-account-a" }),
		);
	});
});

describe("Neuralwatt login", () => {
	test("validates a pasted key against the quota endpoint", async () => {
		expect(getOAuthProviders().find(item => item.id === "neuralwatt")?.name).toBe("Neuralwatt");
		const login = getProviderDefinition("neuralwatt")?.login;
		if (!login) throw new Error("neuralwatt login missing");

		const probed: string[] = [];
		const probeFetch: FetchImpl = async (input: string | URL | Request, init?: RequestInit) => {
			probed.push(`${new Headers(init?.headers).get("authorization")} ${String(input)}`);
			return Response.json({ daily_free_energy: { kwh_included: 1 } });
		};
		await expect(login({ onPrompt: async () => "nw-key", fetch: probeFetch })).resolves.toBe("nw-key");
		expect(probed).toEqual(["Bearer nw-key https://api.neuralwatt.com/v1/quota"]);

		const reject: FetchImpl = async () => Response.json({ error: "unauthorized" }, { status: 401 });
		await expect(login({ onPrompt: async () => "nw-bogus", fetch: reject })).rejects.toThrow();
	});
});
