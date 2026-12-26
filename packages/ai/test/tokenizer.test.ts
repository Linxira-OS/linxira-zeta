import { afterEach, describe, expect, test, vi } from "bun:test";
import * as natives from "@linxiraos/pi-natives";
import { countTokens, resolveTokenizerEncoding, tokenizerEncodingForModel } from "../src/tokenizer";

afterEach(() => {
	vi.restoreAllMocks();
});

// Contract: the SDK answers "how many tokens does this model bill?" with the
// same embedded offline vocabulary the session tokenizer uses. DeepSeek V3
// through V4 share one 128,000-piece base BPE, so `deepseek-v4` must resolve
// to the DeepSeek table and count exactly — never to an o200k guess.
describe("countTokens", () => {
	test("resolves the DeepSeek V4 alias to the shared V3..V4 base BPE", () => {
		expect(tokenizerEncodingForModel({ tokenizer: "deepseek-v3" })).toBe(natives.Encoding.DeepSeekV3);
		expect(resolveTokenizerEncoding("deepseek-v3")).toBe(natives.Encoding.DeepSeekV3);
		expect(resolveTokenizerEncoding("deepseek-v4")).toBe(natives.Encoding.DeepSeekV3);
	});

	test("counts DeepSeek exactly", () => {
		// ids 33310 ("hello"), 2058 ("Ġworld"): two pieces, not a byte guess.
		expect(countTokens("hello world", "deepseek-v4")).toBe(2);
		expect(countTokens("hello world", { tokenizer: "deepseek-v3" })).toBe(2);
		expect(countTokens("hello world", "deepseek-v4")).toBe(
			natives.countTokens("hello world", natives.Encoding.DeepSeekV3),
		);
	});

	test("counts a mixed CJK/digit/latin sample with the embedded table", () => {
		const sample = "DeepSeek V4.1-Flash 671B 参数, 序列长度 128k。";
		const exact = natives.countTokens(sample, natives.Encoding.DeepSeekV3);
		expect(countTokens(sample, "deepseek-v4")).toBe(exact);
		// The o200k default would disagree; the alias must not silently fall back.
		expect(exact).not.toBe(natives.countTokens(sample, natives.Encoding.O200kBase));
	});

	test("counts fragments independently, like a request's separate text blocks", () => {
		const fragments = ["hello", " world"];
		expect(countTokens(fragments, "deepseek-v4")).toBe(natives.countTokens(fragments, natives.Encoding.DeepSeekV3));
		expect(countTokens(fragments, "deepseek-v4")).toBe(
			countTokens("hello", "deepseek-v4") + countTokens(" world", "deepseek-v4"),
		);
	});

	test("defaults to o200k for a model without a tokenizer", () => {
		const expected = natives.countTokens("hello world", natives.Encoding.O200kBase);
		expect(countTokens("hello world")).toBe(expected);
		expect(countTokens("hello world", {})).toBe(expected);
		expect(countTokens("hello world", null)).toBe(expected);
	});

	test("falls back to a byte upper bound when the addon lacks the encoding", () => {
		vi.spyOn(natives, "countTokens").mockImplementation(() => {
			throw new Error("value 'DeepSeekV3' does not match any variant of enum Encoding");
		});
		expect(countTokens("hello world", "deepseek-v4")).toBe(11);
		expect(countTokens("hello world", "deepseek-v4", "upperbound")).toBe(11);
		expect(countTokens("hello world", "deepseek-v4", "approximate")).toBe(3);
		expect(countTokens(["héllo", "world"], "deepseek-v4")).toBe(
			Buffer.byteLength("héllo", "utf-8") + Buffer.byteLength("world", "utf-8"),
		);
	});

	test("does not swallow an unrelated addon failure", () => {
		vi.spyOn(natives, "countTokens").mockImplementation(() => {
			throw new Error("addon missing");
		});
		expect(() => countTokens("hello world", "deepseek-v4")).toThrow("addon missing");
	});

	test("rejects an unknown tokenizer name instead of guessing", () => {
		expect(() => countTokens("hello world", "deepseek-v5")).toThrow(/Unknown tokenizer "deepseek-v5"/);
	});
});
