import { describe, expect, test } from "bun:test";
import { resolveSnapcompactTextArchive } from "../src/compat/image-tokenization";
import { getBundledModel } from "../src/models";

describe("snapcompact text archive rule", () => {
	test("DeepSeek V4.1 Flash reads the archive as text on every host", () => {
		for (const [provider, id] of [
			["fireworks", "deepseek-v4.1-flash"],
			["opencode-go", "deepseek-v4.1-flash"],
			["openrouter", "deepseek/deepseek-v4.1-flash"],
		] as const) {
			const model = getBundledModel(provider, id);
			if (!model) throw new Error(`expected bundled ${provider}/${id}`);
			expect(resolveSnapcompactTextArchive(model)).toBe(true);
		}
	});

	test("other DeepSeek lines keep their frames", () => {
		for (const [provider, id] of [
			["fireworks", "deepseek-v4-flash"],
			["openai", "gpt-5.4"],
		] as const) {
			const model = getBundledModel(provider, id);
			if (!model) throw new Error(`expected bundled ${provider}/${id}`);
			expect(resolveSnapcompactTextArchive(model)).toBe(false);
		}
	});
});
