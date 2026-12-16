import { describe, expect, it } from "bun:test";
import { getBundledModel } from "../src/models";

describe("GPT-6.3 Astra catalog row", () => {
	it("ships the official API card, limits, and benchmark metrics", () => {
		const model = getBundledModel("openai", "gpt-6.3-astra");

		expect(model).toBeDefined();
		expect(model.name).toBe("GPT-6.3 Astra");
		expect(model.contextWindow).toBe(1_050_000);
		expect(model.maxTokens).toBe(128_000);
		expect(model.cost).toMatchObject({
			input: 8,
			output: 40,
			cacheRead: 0.4,
			cacheWrite: 10,
			longContext: {
				inputThreshold: 272_000,
				input: 16,
				output: 60,
				cacheRead: 0.8,
				cacheWrite: 20,
			},
		});
		expect(model.int).toBe(64);
		expect(model.tps).toBe(63.7);
		expect(model.input).toEqual(["text", "image", "audio", "video"]);
		expect(model.reasoning).toBe(true);
	});
});
