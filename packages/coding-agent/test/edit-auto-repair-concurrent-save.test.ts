import { afterEach, describe, expect, it, vi } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import type { Api, Model } from "@linxiraos/pi-ai";
import * as ai from "@linxiraos/pi-ai";
import type { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { Settings } from "@linxiraos/zeta/config/settings";
import { attemptEditAutoRepair, computeRepairRegion } from "@linxiraos/zeta/edit/auto-repair";
import type { ToolSession } from "@linxiraos/zeta/tools";
import { TempDir } from "@linxiraos/pi-utils";
import { createAssistantMessage } from "./helpers/agent-session-setup";

const PREV = ["export function beta(b: number): number {", "\tconst doubled = b * 2;", "\treturn doubled;", "}"].join(
	"\n",
);

const BROKEN = PREV.replace("const doubled = b * 2;", "const doubled = (b * 2;");

const REPAIR_MODEL = {
	id: "repair-model",
	name: "Repair Model",
	api: "openai-responses",
	provider: "llama.cpp",
	baseUrl: "http://127.0.0.1:8080/v1",
	reasoning: false,
	input: ["text"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 4096,
	maxTokens: 1024,
} as Model<Api>;

/** A session whose `smol` role resolves to {@link REPAIR_MODEL}, with auto-repair on. */
function repairSession(settings: Settings): ToolSession {
	settings.setModelRole("smol", "llama.cpp/repair-model");
	return {
		settings,
		modelRegistry: {
			getAvailable: () => [REPAIR_MODEL],
			getApiKey: async () => "test-key",
			resolver: () => async () => "test-key",
		} as unknown as ModelRegistry,
		getSessionId: () => "sess",
	} as unknown as ToolSession;
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe("edit auto-repair concurrent save", () => {
	it("leaves the concurrent content in place and does not write the repair", async () => {
		using tempDir = TempDir.createSync("@omp-edit-repair-race-");
		const filePath = path.join(tempDir.path(), "sample.ts");
		await Bun.write(filePath, BROKEN);

		const region = computeRepairRegion({ path: filePath, prev: PREV, next: BROKEN });
		if (!region) throw new Error("Expected a repairable region");
		const candidate = region.brokenText.replace("(b * 2;", "(b * 2);");
		const concurrent = BROKEN.replace("const doubled = (b * 2;", "const doubled = b * 3; // concurrent save");

		// The repair model answers while a concurrent save replaces the file.
		let providerCalls = 0;
		vi.spyOn(ai, "completeSimple").mockImplementation(() => {
			providerCalls += 1;
			fs.writeFileSync(filePath, concurrent);
			return Promise.resolve(createAssistantMessage(candidate));
		});

		const writethrough = vi.fn(async () => {
			throw new Error("repair wrote over a save made while the model was answering");
		});
		const repaired = await attemptEditAutoRepair({
			session: repairSession(Settings.isolated({ "edit.autoRepair.enabled": true })),
			snapshot: { path: filePath, prev: PREV, next: BROKEN },
			writethrough,
		});

		expect(providerCalls).toBe(1);
		expect(repaired).toBeUndefined();
		expect(writethrough).not.toHaveBeenCalled();
		expect(await Bun.file(filePath).text()).toBe(concurrent);
	}, 20_000);
});
