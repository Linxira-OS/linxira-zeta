import { afterEach, describe, expect, test, vi } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { Effort } from "@linxiraos/pi-catalog/effort";
import { resolveProviderModels } from "@linxiraos/pi-catalog/model-manager";
import { providerEntry } from "@linxiraos/pi-catalog/compat/providers";
import type { FetchImpl, ResolvedOpenAICompat } from "@linxiraos/pi-catalog/types";
import { isStepfunChatModelId, stepfunModelManagerOptions } from "@linxiraos/pi-catalog/provider-models/openai-compat";
import { getBundledModels } from "@linxiraos/pi-catalog/models";

/** StepFun's fallback ladder for rows without a wider advertised ladder. */
const STEPFUN_LADDER = [Effort.Low, Effort.Medium, Effort.High];
/** Step 5's model card adds xhigh and max on top of the three-tier base. */
const STEPFUN_STEP5_LADDER = [...STEPFUN_LADDER, Effort.XHigh, Effort.Max];

afterEach(() => {
	vi.restoreAllMocks();
});

function bundledStepfunModels() {
	return getBundledModels("stepfun");
}

describe("StepFun provider support", () => {
	test("keeps StepFun's own effort ladders instead of the relay-host minimal…xhigh default", () => {
		// The stepfun taxonomy extracts no revision, so a revision-scoped rule
		// silently falls through to the neutral ladder — which sends effort
		// values StepFun rejects with a 400.
		for (const model of bundledStepfunModels()) {
			expect(model.thinking?.mode).toBe("effort");
			expect(model.thinking?.efforts).toEqual(model.id === "step-5" ? STEPFUN_STEP5_LADDER : STEPFUN_LADDER);
			expect(model.reasoning).toBe(true);
		}
	});

	test("pins StepFun's published limits and pricing rather than relay-host rows", () => {
		const byId = new Map(bundledStepfunModels().map(model => [model.id, model]));

		// Published model cards: Step 5/preview have 1M context and 64K max
		// output; step-3.x rows have a 256K window. The API accepts larger
		// `max_tokens` values, but that does not raise the documented ceiling.
		expect(byId.get("step-5")?.contextWindow).toBe(1_000_000);
		expect(byId.get("step-5")?.maxTokens).toBe(64_000);
		expect(byId.get("step-5-preview")?.contextWindow).toBe(1_000_000);
		expect(byId.get("step-5-preview")?.maxTokens).toBe(64_000);
		for (const id of ["step-3.7-flash", "step-3.5-flash", "step-3.5-flash-2603"]) {
			expect(byId.get(id)?.contextWindow).toBe(256_000);
			expect(byId.get(id)?.maxTokens).toBe(256_000);
		}

		// List prices from https://platform.stepfun.ai/docs/en/guides/pricing/details
		for (const id of ["step-5", "step-5-preview"]) {
			expect(byId.get(id)?.cost).toEqual({ input: 1, output: 2.7, cacheRead: 0.1, cacheWrite: 0 });
		}
		expect(byId.get("step-3.7-flash")?.cost).toEqual({ input: 0.2, output: 1.15, cacheRead: 0.04, cacheWrite: 0 });
		expect(byId.get("step-3.5-flash")?.cost).toEqual({ input: 0.1, output: 0.3, cacheRead: 0.02, cacheWrite: 0 });

		// Video is an input modality on these chat LLMs, never kind "video".
		for (const id of ["step-5", "step-5-preview", "step-3.7-flash"]) {
			expect(byId.get(id)?.input).toEqual(["text", "image", "video"]);
			expect(byId.get(id)?.kind ?? "chat").toBe("chat");
		}
		expect(byId.get("step-3.5-flash")?.input).toEqual(["text"]);

		// The authored rows above must win over same-id rows on relay hosts,
		// which report different ceilings and ladders for these ids.
		expect(providerEntry("stepfun")?.skipCrossProviderReferenceFills).toBe(true);

		// StepFun's Chat Completions API documents max_tokens only; the
		// OpenAI baseline's max_completion_tokens spelling is silently ignored.
		for (const model of bundledStepfunModels()) {
			const compat = model.compat as ResolvedOpenAICompat;
			expect(compat.maxTokensField).toBe("max_tokens");
			expect(compat.supportsReasoningEffort).toBe(true);
		}
	});

	test("discovery keeps chat models and drops the audio/image SKUs StepFun interleaves in /v1/models", async () => {
		const fetchMock: FetchImpl = vi.fn(
			async () =>
				new Response(
					JSON.stringify({
						data: [
							{ id: "step-5", owned_by: "stepai", max_input_tokens: 1024000 },
							{ id: "stepaudio-3-tts", owned_by: "stepai" },
							{ id: "stepaudio-2.5-asr", owned_by: "stepai" },
							{ id: "step-image-edit-2", owned_by: "stepai" },
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				),
		) as unknown as FetchImpl;

		const models = await stepfunModelManagerOptions({
			apiKey: "stepfun-key",
			fetch: fetchMock,
		}).fetchDynamicModels?.();

		expect(models?.map(model => model.id)).toEqual(["step-5"]);
		expect(fetchMock).toHaveBeenCalledWith(
			"https://api.stepfun.ai/v1/models",
			expect.objectContaining({
				method: "GET",
				headers: expect.objectContaining({ Authorization: "Bearer stepfun-key" }),
			}),
		);

		const discovered = models?.[0];
		expect(discovered?.reasoning).toBe(true);
		expect(discovered?.thinking?.efforts).toEqual(STEPFUN_STEP5_LADDER);
		expect(discovered?.cost).toEqual({ input: 1, output: 2.7, cacheRead: 0.1, cacheWrite: 0 });
		expect(discovered?.contextWindow).toBe(1_000_000);
		expect(discovered?.maxTokens).toBe(64_000);
	});

	test("a discovered model with no bundled reference still gets StepFun's advertised reasoning dial", async () => {
		// `mapWithBundledReference` starts an unbundled row from the generic
		// defaults (no reasoning evidence, no thinking), and `mergeDynamicModels`
		// adds it verbatim — so only the advertised tiers can give a model StepFun
		// ships after this snapshot its real vocabulary.
		const fetchMock: FetchImpl = vi.fn(
			async () =>
				new Response(
					JSON.stringify({
						data: [
							{ id: "step-6-preview", reasoning_effort_support_list: ["low", "medium", "high"] },
							{ id: "step-7-preview", reasoning_effort_support_list: ["low", "medium", "high", "xhigh", "max"] },
							// Advertises no tiers: stays neutral rather than inherit a
							// fabricated ladder.
							{ id: "step-8-chat" },
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				),
		) as unknown as FetchImpl;

		const models = await stepfunModelManagerOptions({
			apiKey: "stepfun-key",
			fetch: fetchMock,
		}).fetchDynamicModels?.();

		const future = models?.find(model => model.id === "step-6-preview");
		expect(future?.reasoning).toBe(true);
		expect(future?.thinking).toEqual({ mode: "effort", efforts: STEPFUN_LADDER });

		const wide = models?.find(model => model.id === "step-7-preview");
		expect(wide?.reasoning).toBe(true);
		expect(wide?.thinking).toEqual({ mode: "effort", efforts: STEPFUN_STEP5_LADDER });

		const unreasoned = models?.find(model => model.id === "step-8-chat");
		expect(unreasoned?.reasoning).toBeUndefined();
		expect(unreasoned?.thinking).toBeUndefined();
	});

	test("a retired model is pruned through the manager options, not just the descriptor", async () => {
		const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "pi-catalog-stepfun-prune-"));
		const dbPath = path.join(tempDir, "models.db");
		// The live roster no longer lists step-3.5-flash; the bundled seed still does.
		const liveRoster = getBundledModels("stepfun").filter(model => model.id !== "step-3.5-flash");
		const options = {
			...stepfunModelManagerOptions({
				apiKey: "stepfun-key",
				fetch: (async () =>
					new Response(JSON.stringify({ data: liveRoster.map(model => ({ id: model.id, owned_by: "stepai" })) }), {
						status: 200,
						headers: { "Content-Type": "application/json" },
					})) as unknown as FetchImpl,
			}),
			staticModels: getBundledModels("stepfun"),
			cacheDbPath: dbPath,
		};

		try {
			// The flag must be on the options `createModelManager()` consumes; the
			// KDL descriptor alone leaves the additive branch active.
			expect(options.dynamicModelsAuthoritative).toBe(true);

			const result = await resolveProviderModels(options, "online");

			expect(result.models.map(model => model.id)).not.toContain("step-3.5-flash");
			expect(result.models.map(model => model.id)).toContain("step-5");
			expect(result.stale).toBe(false);
		} finally {
			await fs.rm(tempDir, { recursive: true, force: true });
		}
	});

	test("roster exclusion classifies StepFun's non-chat SKUs without touching chat ids", () => {
		expect(isStepfunChatModelId("step-5")).toBe(true);
		expect(isStepfunChatModelId("STEP-5")).toBe(true);
		expect(isStepfunChatModelId("step-5-preview")).toBe(true);
		expect(isStepfunChatModelId("stepaudio-3-tts")).toBe(false);
		expect(isStepfunChatModelId("stepaudio-2.5-chat")).toBe(false);
		expect(isStepfunChatModelId("step-image-edit-2")).toBe(false);
		expect(isStepfunChatModelId("step-tts-2")).toBe(false);
		expect(isStepfunChatModelId("   ")).toBe(false);
	});
});
