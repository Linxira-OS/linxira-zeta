import { describe, expect, it } from "bun:test";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import { DEFAULT_MODEL_PER_PROVIDER } from "@linxiraos/pi-catalog/provider-models/descriptors";
import { anthropicModelManagerOptions } from "@linxiraos/pi-catalog/provider-models/openai-compat";

const PROVIDER_BASE_URL = "https://api.anthropic.com";

function modelsDevResponse(): Response {
	const body = {
		anthropic: {
			models: {
				// Not in the bundled catalog: capability must come from stencil.so
				// through the discovery path.
				"claude-test-vision-1": {
					name: "Claude Test Vision",
					tool_call: true,
					reasoning: true,
					modalities: { input: ["text", "image"] },
					limit: { context: 1_000_000, output: 128_000 },
					cost: { input: 5, output: 25 },
				},
			},
		},
	};
	return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
}

function anthropicModelsResponse(): Response {
	const body = {
		data: [
			{ type: "model", id: "claude-opus-5", display_name: "Claude Opus 5" },
			{ type: "model", id: "claude-test-vision-1", display_name: "Claude Test Vision" },
		],
	};
	return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
}

describe("anthropic discovery base URL", () => {
	it("fetches /v1/models even when the registry passes a bare host base URL", async () => {
		const requestedUrls: string[] = [];
		const fetchMock = (async (input: string | URL | Request): Promise<Response> => {
			const url = String(input instanceof Request ? input.url : input);
			requestedUrls.push(url);
			if (url === "https://catalog.stencil.so/models.json.zstd") return modelsDevResponse();
			if (url === `${PROVIDER_BASE_URL}/v1/models`) return anthropicModelsResponse();
			return new Response("not found", { status: 404 });
		}) as typeof fetch;

		const models = await anthropicModelManagerOptions({
			apiKey: "sk-ant-test",
			baseUrl: PROVIDER_BASE_URL,
			fetch: fetchMock,
		}).fetchDynamicModels?.();

		// Bundled Anthropic rows carry the bare host; a `/models` 404 would return
		// null and let a stale text-only cache row survive.
		expect(requestedUrls).toContain(`${PROVIDER_BASE_URL}/v1/models`);
		expect(requestedUrls).not.toContain(`${PROVIDER_BASE_URL}/models`);
		expect(models).not.toBeNull();

		const opus5 = models?.find(m => m.id === "claude-opus-5");
		expect(opus5?.input).toContain("image");
		// Rows keep the provider base, not the /v1 discovery URL, so refreshed
		// rows merge against bundled models instead of registering an endpoint
		// change that would make stale capabilities authoritative.
		expect(opus5?.baseUrl).toBe(PROVIDER_BASE_URL);

		// A model absent from the bundled catalog picks up vision from stencil.so.
		const unbundled = models?.find(m => m.id === "claude-test-vision-1");
		expect(unbundled?.input).toContain("image");
		expect(unbundled?.baseUrl).toBe(PROVIDER_BASE_URL);
	});
});

describe("anthropic Claude 5.6 seed", () => {
	it("bundles Opus 5.6 as the default with its pinned catalog metadata", () => {
		expect(DEFAULT_MODEL_PER_PROVIDER.anthropic).toBe("claude-opus-5-6");

		const opus = getBundledModel<"anthropic-messages">("anthropic", "claude-opus-5-6");
		expect(opus).toBeDefined();
		expect(opus).toMatchObject({
			name: "Claude Opus 5.6",
			api: "anthropic-messages",
			baseUrl: PROVIDER_BASE_URL,
			input: ["text", "image"],
			cost: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
			contextWindow: 1_000_000,
			maxTokens: 128_000,
			thinking: {
				mode: "anthropic-adaptive",
				efforts: ["low", "medium", "high", "xhigh", "max"],
				defaultLevel: "medium",
				requiresEffort: true,
			},
		});
		// Thinking cannot be turned off, but signed blocks stay prefix-bound
		// and forced tool choice still degrades to `auto`.
		expect(opus.compat?.supportsForcedToolChoice).toBe(false);
		expect(opus.compat?.supportsBetweenToolsThinking).toBe(false);

		const sonnet = getBundledModel<"anthropic-messages">("anthropic", "claude-sonnet-5-6");
		expect(sonnet).toMatchObject({
			name: "Claude Sonnet 5.6",
			input: ["text", "image"],
			cost: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
			contextWindow: 1_000_000,
			maxTokens: 128_000,
			thinking: { mode: "anthropic-adaptive", defaultLevel: "medium", requiresEffort: true },
		});
		// Sonnet 5.5 keeps the between-tools setting that 5.6 rejects.
		expect(
			getBundledModel<"anthropic-messages">("anthropic", "claude-sonnet-5-5").compat?.supportsBetweenToolsThinking,
		).toBe(true);
	});
});
