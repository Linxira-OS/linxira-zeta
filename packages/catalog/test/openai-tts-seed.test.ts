import { describe, expect, test } from "bun:test";
import { getBundledModel } from "@linxiraos/pi-catalog/models";

describe("OpenAI TTS catalog seed", () => {
	test("bundles documented speech rows with the default alloy voice and formats", () => {
		for (const id of ["gpt-4o-mini-tts", "tts-1", "tts-1-hd"]) {
			expect(getBundledModel("openai", id)).toMatchObject({
				id,
				kind: "tts",
				api: "openai-speech",
				baseUrl: "https://api.openai.com/v1",
				voice: "alloy",
				speechFormats: ["mp3", "wav", "pcm", "opus", "aac", "flac"],
			});
		}
	});
});
