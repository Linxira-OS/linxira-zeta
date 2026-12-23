import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { createMockModel } from "@linxiraos/pi-ai/providers/mock";
import { Settings } from "@linxiraos/zeta/config/settings";
import type { ToolSession } from "@linxiraos/zeta/tools";
import { ReadTool } from "@linxiraos/zeta/tools/read";
import { $which, removeWithRetries } from "@linxiraos/pi-utils";

const hasFfmpeg = Boolean($which("ffmpeg"));

function makeSession(testDir: string, audioModel: boolean, imageModel = false): ToolSession {
	const sessionFile = path.join(testDir, "session.jsonl");
	const model = createMockModel({ id: audioModel ? "audio-model" : imageModel ? "vision-only" : "text-only" });
	if (audioModel) model.input.push("audio");
	if (imageModel) model.input.push("image");
	return {
		cwd: testDir,
		hasUI: false,
		getSessionFile: () => sessionFile,
		getArtifactsDir: () => sessionFile.slice(0, -6),
		getSessionSpawns: () => null,
		getActiveModel: () => model,
		settings: Settings.isolated({ "images.autoResize": false }),
	} as unknown as ToolSession;
}

describe("read audio", () => {
	let testDir: string;
	let audioPath: string;
	const bytes = Buffer.from([0x49, 0x44, 0x33, 0x04, 0x00, 0x01, 0x02, 0x03]);

	beforeEach(async () => {
		testDir = await fs.mkdtemp(path.join(os.tmpdir(), "read-audio-"));
		audioPath = path.join(testDir, "clip.mp3");
		await Bun.write(audioPath, bytes);
	});

	afterEach(async () => {
		await removeWithRetries(testDir);
	});

	it("attaches native audio bytes for audio-capable models", async () => {
		const result = await new ReadTool(makeSession(testDir, true)).execute("call", { path: audioPath });

		const audio = result.content.find(block => block.type === "audio");
		expect(audio).toEqual({
			type: "audio",
			data: bytes.toString("base64"),
			mimeType: "audio/mpeg",
			filename: "clip.mp3",
			sourcePath: "clip.mp3",
		});
		const text = result.content
			.filter(block => block.type === "text")
			.map(block => (block.type === "text" ? block.text : ""))
			.join("\n");
		expect(text).toContain("Native audio input attached");
		expect(result.details?.contentType).toBe("audio/mpeg");
	});

	it("returns metadata and a hint for models without native audio", async () => {
		const result = await new ReadTool(makeSession(testDir, false)).execute("call", { path: audioPath });

		expect(result.content.some(block => block.type === "audio")).toBe(false);
		const text = result.content
			.filter(block => block.type === "text")
			.map(block => (block.type === "text" ? block.text : ""))
			.join("\n");
		expect(text).toContain("does not support native audio input");
		expect(text).toContain("audio/mpeg");
	});

	it.skipIf(!hasFfmpeg)("attaches a spectrogram image for vision-only models", async () => {
		const wavPath = path.join(testDir, "tone.wav");
		const proc = Bun.spawn([
			"ffmpeg",
			"-hide_banner",
			"-loglevel",
			"error",
			"-y",
			"-f",
			"lavfi",
			"-i",
			"sine=frequency=440:duration=1",
			wavPath,
		]);
		expect(await proc.exited).toBe(0);
		const result = await new ReadTool(makeSession(testDir, false, true)).execute("call", { path: wavPath });
		const image = result.content.find(block => block.type === "image");
		expect(image?.type).toBe("image");
		if (image?.type === "image") {
			expect(image.mimeType).toBe("image/png");
			expect(Buffer.from(image.data, "base64").subarray(0, 8)).toEqual(
				Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
			);
		}
		const text = result.content
			.filter(block => block.type === "text")
			.map(block => (block.type === "text" ? block.text : ""))
			.join("\n");
		expect(text).toContain("audio spectrogram");
		expect(text).toContain("cannot reliably transcribe speech");
	});

	it("rejects selectors on audio files", async () => {
		const error = await new ReadTool(makeSession(testDir, true))
			.execute("call", { path: `${audioPath}:10` })
			.catch(err => err);
		expect(String(error?.message ?? error)).toContain("Audio files are read whole");
	});
});
