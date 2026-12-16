/**
 * Video reads through system ffmpeg: a bare read returns a contact-sheet
 * preview grid plus a metadata text block, while `:frame` / `:timestamp`
 * selectors extract a single frame. Requires ffmpeg + ffprobe on PATH.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { createMockModel } from "@linxiraos/pi-ai/providers/mock";
import { Settings } from "@linxiraos/zeta/config/settings";
import type { ToolSession } from "@linxiraos/zeta/tools";
import { ReadTool } from "@linxiraos/zeta/tools/read";
import { $which, removeWithRetries } from "@linxiraos/pi-utils";

const hasFfmpeg = Boolean($which("ffmpeg") && $which("ffprobe"));

function makeSession(testDir: string, textOnlyModel = false, extraInputs: Array<"audio" | "video"> = []): ToolSession {
	const sessionFile = path.join(testDir, "session.jsonl");
	const model = createMockModel({ id: textOnlyModel ? "text-only" : "vision" });
	if (!textOnlyModel) model.input.push("image");
	model.input.push(...extraInputs);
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

function textOf(result: { content: Array<{ type: string; text?: string }> }): string {
	return result.content
		.filter(c => c.type === "text")
		.map(c => c.text ?? "")
		.join("\n");
}

describe.skipIf(!hasFfmpeg)("read video", () => {
	let testDir: string;
	let clipPath: string;

	beforeEach(async () => {
		testDir = await fs.mkdtemp(path.join(os.tmpdir(), "read-video-"));
		clipPath = path.join(testDir, "clip.mp4");
		const proc = Bun.spawn([
			"ffmpeg",
			"-hide_banner",
			"-loglevel",
			"error",
			"-y",
			"-f",
			"lavfi",
			"-i",
			"testsrc=duration=12:size=320x240:rate=30",
			"-pix_fmt",
			"yuv420p",
			"-c:v",
			"libx264",
			clipPath,
		]);
		const exit = await proc.exited;
		expect(exit).toBe(0);
	});

	afterEach(async () => {
		await removeWithRetries(testDir);
	});

	it("returns a preview grid plus metadata for a bare read", async () => {
		const tool = new ReadTool(makeSession(testDir));

		const result = await tool.execute("call", { path: clipPath });

		const text = textOf(result);
		expect(text).toContain("Video preview grid");
		expect(text).toContain("320x240");
		expect(text).toContain("h264");
		expect(text).toContain("FPS");
		const image = result.content.find(c => c.type === "image");
		expect(image).toBeDefined();
		expect(image && "mimeType" in image ? image.mimeType : undefined).toBe("image/png");
		const png = image?.type === "image" ? Buffer.from(image.data, "base64") : Buffer.alloc(0);
		expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
	});

	it("returns native video content for video-capable models", async () => {
		const tool = new ReadTool(makeSession(testDir, false, ["video"]));

		const result = await tool.execute("call", { path: clipPath });

		const video = result.content.find(block => block.type === "video");
		expect(video?.type).toBe("video");
		if (video?.type === "video") {
			expect(video.mimeType).toBe("video/mp4");
			expect(video.filename).toBe("clip.mp4");
			expect(video.data.length).toBeGreaterThan(0);
			expect(video.durationSec).toBeGreaterThan(0);
		}
		expect(textOf(result)).toContain("Native video input attached");
		expect(result.content.find(block => block.type === "image")).toBeUndefined();
	});

	it("finishes a preview read with an active, non-aborted tool signal", async () => {
		const tool = new ReadTool(makeSession(testDir));
		const controller = new AbortController();

		const result = await tool.execute("call", { path: clipPath }, controller.signal);

		expect(result.content.find(c => c.type === "image")).toBeDefined();
	}, 5000);

	it("tiles every extracted frame into the preview grid", async () => {
		const tool = new ReadTool(makeSession(testDir));

		const result = await tool.execute("call", { path: clipPath });
		const image = result.content.find(c => c.type === "image");
		expect(image?.type).toBe("image");
		if (image?.type !== "image") return;
		const sheetPath = path.join(testDir, "sheet.png");
		await Bun.write(sheetPath, Buffer.from(image.data, "base64"));
		// The second cell of the top row must hold a real frame, not tile
		// padding: feeding still inputs straight to `tile` fills only the
		// first cell and leaves the rest black.
		const child = Bun.spawn(
			[
				"ffmpeg",
				"-hide_banner",
				"-loglevel",
				"error",
				"-i",
				sheetPath,
				"-vf",
				"crop=320:240:320:0",
				"-frames:v",
				"1",
				"-f",
				"rawvideo",
				"-pix_fmt",
				"gray",
				"pipe:1",
			],
			{ stdout: "pipe", stderr: "pipe" },
		);
		const reader = (child.stdout as ReadableStream<Uint8Array>).getReader();
		const chunks: Uint8Array[] = [];
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			if (value) chunks.push(value);
		}
		const exit = await child.exited;
		expect(exit).toBe(0);
		const pixels = Buffer.concat(chunks);
		expect(pixels.length).toBe(320 * 240);
		const mean = pixels.reduce((sum, pixel) => sum + pixel, 0) / pixels.length;
		expect(mean).toBeGreaterThan(5);
	});

	it("attaches an audio spectrogram for a silent-video model with audio", async () => {
		const audioClip = path.join(testDir, "clip-audio.mp4");
		const proc = Bun.spawn([
			"ffmpeg",
			"-hide_banner",
			"-loglevel",
			"error",
			"-y",
			"-f",
			"lavfi",
			"-i",
			"testsrc=duration=2:size=160x120:rate=10",
			"-f",
			"lavfi",
			"-i",
			"sine=frequency=440:duration=2",
			"-c:v",
			"libx264",
			"-pix_fmt",
			"yuv420p",
			"-c:a",
			"aac",
			"-shortest",
			audioClip,
		]);
		expect(await proc.exited).toBe(0);
		const result = await new ReadTool(makeSession(testDir)).execute("call", { path: audioClip });
		const images = result.content.filter(block => block.type === "image");
		expect(images.length).toBe(2);
		expect(textOf(result)).toContain("Audio track: attached an audio spectrogram image");
	});

	it("extracts a single frame for a timestamp selector", async () => {
		const tool = new ReadTool(makeSession(testDir));

		const result = await tool.execute("call", { path: `${clipPath}:0:05` });

		expect(textOf(result)).toContain("Video frame");
		expect(textOf(result)).toContain("320x240");
		const image = result.content.find(c => c.type === "image");
		expect(image?.type).toBe("image");
	});

	it("extracts a single frame for a bare frame index", async () => {
		const tool = new ReadTool(makeSession(testDir));

		const result = await tool.execute("call", { path: `${clipPath}:100` });

		expect(textOf(result)).toContain("frame 100");
		expect(result.content.find(c => c.type === "image")).toBeDefined();
	});

	it("rejects line-range selectors with a video-specific hint", async () => {
		const tool = new ReadTool(makeSession(testDir));

		const error = await tool.execute("call", { path: `${clipPath}:50-200` }).catch(e => e);
		expect(String(error?.message ?? error)).toContain(":<frame>");
	});

	it("resolves timestamp selectors through unique workspace suffixes", async () => {
		const nestedDir = path.join(testDir, "assets");
		await fs.mkdir(nestedDir, { recursive: true });
		await fs.copyFile(clipPath, path.join(nestedDir, "nested-clip.mp4"));
		const tool = new ReadTool(makeSession(testDir));

		const result = await tool.execute("call", { path: "nested-clip.mp4:2s" });

		const text = textOf(result);
		expect(text).toContain("Video frame");
		expect(text).toContain("via suffix match");
		expect(result.content.find(c => c.type === "image")).toBeDefined();
	});

	it("returns metadata without pixels for text-only models", async () => {
		const tool = new ReadTool(makeSession(testDir, true));

		const result = await tool.execute("call", { path: clipPath });

		expect(textOf(result)).toContain("320x240");
		expect(result.content.find(c => c.type === "image")).toBeUndefined();
	});

	it("rejects image questions for videos", async () => {
		const tool = new ReadTool(makeSession(testDir));

		await expect(tool.execute("call", { path: `${clipPath}?q=Describe this video` })).rejects.toThrow(
			"The ?q= selector only supports images",
		);
	});
});

// Routing errors surface before any ffmpeg/ffprobe call, so these run everywhere.
describe("read video target routing", () => {
	let testDir: string;

	beforeEach(async () => {
		testDir = await fs.mkdtemp(path.join(os.tmpdir(), "read-video-routing-"));
	});

	afterEach(async () => {
		await removeWithRetries(testDir);
	});

	it("names the video path, not a colon-mangled one, when a timestamp target is missing", async () => {
		const tool = new ReadTool(makeSession(testDir));

		const error = await tool.execute("call", { path: "missing.mp4:01:23" }).catch(e => e);
		const message = String(error?.message ?? error);
		expect(message).toContain("missing.mp4");
		expect(message).not.toContain("missing.mp4:01");
	});

	it("names the video path, not a colon-mangled one, when a timestamp target is not a video", async () => {
		const nestedDir = path.join(testDir, "assets");
		await fs.mkdir(nestedDir, { recursive: true });
		await fs.writeFile(path.join(nestedDir, "nested-clip.mp4"), "not a video");
		const tool = new ReadTool(makeSession(testDir));

		const error = await tool.execute("call", { path: "nested-clip.mp4:2s" }).catch(e => e);
		const message = String(error?.message ?? error);
		expect(message).not.toContain(":2s");
		expect(message).toMatch(/ffprobe|nested-clip\.mp4/);
	});
});
