import { afterEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { Model } from "@linxiraos/pi-catalog/types";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { findRpcModel } from "@linxiraos/zeta/modes/rpc/rpc-mode";
import { AuthStorage } from "@linxiraos/zeta/session/auth-storage";

const dirs: string[] = [];
const auths: AuthStorage[] = [];

afterEach(() => {
	for (const auth of auths.splice(0)) auth.close();
	for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function providerYaml(provider: string, modelId: string): string {
	return [
		`  ${provider}:`,
		"    baseUrl: https://example.invalid/v1",
		"    apiKey: TEST_KEY",
		"    api: openai-completions",
		"    models:",
		`      - id: ${modelId}`,
		`        name: ${modelId}`,
		"        reasoning: false",
		"        input: [text]",
		"        cost:",
		"          input: 0",
		"          output: 0",
		"          cacheRead: 0",
		"          cacheWrite: 0",
		"        contextWindow: 100000",
		"        maxTokens: 8000",
		"",
	].join("\n");
}

function fakeSession(
	models: Model[],
	registry: { awaitBackgroundRefresh: () => Promise<void>; reloadModelsConfigIfChanged: () => Promise<boolean> },
) {
	return {
		getAvailableModels: () => models,
		modelRegistry: registry,
	};
}

describe("findRpcModel catalog reload", () => {
	test("a catalog hit neither waits for discovery nor reloads models.yml", async () => {
		const model = getBundledModel("anthropic", "claude-sonnet-4-5");
		if (!model) throw new Error("bundled test model missing");
		const awaitBackgroundRefresh = spyOn({ fn: async () => {} }, "fn");
		const reloadModelsConfigIfChanged = spyOn({ fn: async () => false }, "fn");

		const found = await findRpcModel(
			fakeSession([model], { awaitBackgroundRefresh, reloadModelsConfigIfChanged }) as never,
			model.provider,
			model.id,
		);

		expect(found).toBe(model);
		expect(awaitBackgroundRefresh).not.toHaveBeenCalled();
		expect(reloadModelsConfigIfChanged).not.toHaveBeenCalled();
	});

	test("a miss after background discovery reloads a newly written models.yml entry", async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-rpc-model-reload-"));
		dirs.push(dir);
		const modelsPath = path.join(dir, "models.yml");
		fs.writeFileSync(modelsPath, `providers:\n${providerYaml("provider-a", "model-a")}`);

		const auth = await AuthStorage.create(":memory:");
		auths.push(auth);
		const registry = new ModelRegistry(auth, modelsPath, {
			fetch: async () => {
				throw new Error("network disabled in this test");
			},
		});
		expect(
			await findRpcModel(
				{ getAvailableModels: () => registry.getAll("all"), modelRegistry: registry },
				"provider-a",
				"model-a",
			),
		).toBeDefined();

		// Simulate a user adding provider/model B while this backend keeps running.
		fs.appendFileSync(modelsPath, providerYaml("provider-b", "model-b"));
		const future = new Date(Date.now() + 5_000);
		fs.utimesSync(modelsPath, future, future);

		const found = await findRpcModel(
			{ getAvailableModels: () => registry.getAll("all"), modelRegistry: registry },
			"provider-b",
			"model-b",
		);

		expect(found?.provider).toBe("provider-b");
		expect(found?.id).toBe("model-b");
	});
});
