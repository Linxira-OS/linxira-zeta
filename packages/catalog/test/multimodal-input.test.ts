import { describe, expect, it } from "bun:test";
import { getBundledModel } from "../src/models";

describe("provider-scoped multimodal input catalog rows", () => {
	it("advertises GPT-6.3 native audio and video without widening GPT-6.2", () => {
		const gpt63 = getBundledModel("openai", "gpt-6.3-astra");
		const gpt62 = getBundledModel("openai", "gpt-6.2-astra");

		expect(gpt63?.input).toEqual(["text", "image", "audio", "video"]);
		expect(gpt62?.input).toEqual(["text", "image"]);
	});

	it("advertises StepFun video on video-capable models only", () => {
		expect(getBundledModel("stepfun", "step-5")?.input).toEqual(["text", "image", "video"]);
		expect(getBundledModel("stepfun", "step-5-preview")?.input).toEqual(["text", "image", "video"]);
		expect(getBundledModel("stepfun", "step-3.7-flash")?.input).toEqual(["text", "image", "video"]);
		expect(getBundledModel("stepfun", "step-3.5-flash")?.input).toEqual(["text"]);
	});

	it("keeps video-generation models separate from video-input chat LLMs", () => {
		const chat = getBundledModel("stepfun", "step-5");
		expect(chat?.kind ?? "chat").toBe("chat");
		expect(chat?.input).toContain("video");

		for (const [provider, id, api] of [
			["minimax", "MiniMax-H3", "minimax-video"],
			["openrouter", "google/veo-3.1", "openrouter-video"],
		] as const) {
			const generator = getBundledModel(provider, id);
			expect(generator?.kind).toBe("video");
			expect(generator?.api).toBe(api);
			expect(generator?.input).toEqual(["text", "image"]);
		}
	});

	it("advertises Gemini video on multimodal chat rows only", () => {
		expect(getBundledModel("google", "gemini-3-pro-preview")?.input).toEqual(["text", "image", "video"]);
		expect(getBundledModel("google", "gemini-2.5-pro")?.input).toEqual(["text", "image", "video"]);
		expect(getBundledModel("google", "gemini-3-pro-image")?.input).toEqual(["text", "image"]);
		expect(getBundledModel("google", "gemma-4-31b-it")?.input).toEqual(["text", "image"]);
		expect(getBundledModel("google-vertex", "gemini-3.1-pro-preview")?.input).toEqual(["text", "image", "video"]);
	});

	it("advertises Moonshot K3 native video without widening other Kimi rows", () => {
		const k3 = getBundledModel("moonshot", "kimi-k3");
		const k31 = getBundledModel("moonshot", "kimi-k3.1-pro");
		const highspeed = getBundledModel("moonshot", "kimi-k3.1-pro-highspeed");
		const k25 = getBundledModel("moonshot", "kimi-k2.5");

		expect(k3?.input).toEqual(["text", "image", "video"]);
		expect(k31?.input).toEqual(["text", "image", "video"]);
		expect(highspeed?.input).toEqual(["text", "image", "video"]);
		expect(k25?.input).toEqual(["text", "image"]);
	});
});
