import { describe, expect, it } from "bun:test";
import {
	isPausedCapability,
	isProductCapability,
	summarizeProviderCapabilities,
} from "@linxiraos/zeta/config/provider-capabilities";

describe("provider capability policy", () => {
	it("exposes every catalog modality, including image, speech, transcription and video", () => {
		expect(isProductCapability(undefined)).toBe(true);
		expect(isProductCapability("image")).toBe(true);
		expect(isProductCapability("judge")).toBe(true);
		expect(isProductCapability("rerank")).toBe(true);
		expect(isProductCapability("stt")).toBe(true);
		expect(isProductCapability("tts")).toBe(true);
		expect(isProductCapability("video")).toBe(true);
	});

	it("does not pause speech or video capabilities product-wide", () => {
		for (const kind of ["tts", "stt", "video"] as const) {
			expect(isPausedCapability(kind)).toBe(false);
		}
	});

	it("summarizes each provider's own catalog capabilities", () => {
		const summary = summarizeProviderCapabilities([
			{ provider: "openai", kind: "chat" },
			{ provider: "openai", kind: "image" },
			{ provider: "openai", kind: "image" },
			{ provider: "openai", kind: "stt" },
			{ provider: "openai", kind: "tts" },
			{ provider: "minimax", kind: "tts" },
			{ provider: "minimax", kind: "video" },
			{ provider: "google", kind: "video" },
			{ provider: "local", kind: "embedding" },
		]);
		expect(summary).toEqual([
			{
				provider: "openai",
				capabilities: ["chat", "image", "stt", "tts"],
				modelCount: 5,
				paused: [],
			},
			{
				provider: "minimax",
				capabilities: ["tts", "video"],
				modelCount: 2,
				paused: [],
			},
			{
				provider: "google",
				capabilities: ["video"],
				modelCount: 1,
				paused: [],
			},
			{
				provider: "local",
				capabilities: ["embedding"],
				modelCount: 1,
				paused: [],
			},
		]);
	});
});
