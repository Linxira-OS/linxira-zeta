import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { $which, removeWithRetries } from "@linxiraos/pi-utils";
import {
	LocalMediaError,
	OPENAI_VIDEO_MAX_AUDIO_URL_BYTES,
	OPENAI_VIDEO_MAX_INLINE_BYTES,
	probeLocalVideo,
	readLocalVideoAudio,
	readLocalVideoFrames,
	renderAudioSpectrogramDataUrl,
} from "@linxiraos/pi-ai/utils/local-media";

const hasFfmpeg = Boolean($which("ffmpeg") && $which("ffprobe"));

describe.skipIf(!hasFfmpeg)("local media reader", () => {
	let dir: string;
	let videoPath: string;

	beforeEach(async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), "local-media-test-"));
		videoPath = path.join(dir, "clip.mp4");
		const proc = Bun.spawn([
			"ffmpeg",
			"-hide_banner",
			"-loglevel",
			"error",
			"-y",
			"-f",
			"lavfi",
			"-i",
			"testsrc=duration=1:size=160x120:rate=10",
			"-f",
			"lavfi",
			"-i",
			"sine=frequency=440:duration=1",
			"-c:v",
			"libx264",
			"-pix_fmt",
			"yuv420p",
			"-c:a",
			"aac",
			"-shortest",
			videoPath,
		]);
		expect(await proc.exited).toBe(0);
	});

	afterEach(async () => {
		await removeWithRetries(dir);
	});

	it("probes metadata and extracts bounded frames and audio", async () => {
		const metadata = await probeLocalVideo(videoPath);
		expect(metadata.width).toBe(160);
		expect(metadata.height).toBe(120);
		expect(metadata.durationSec).toBeGreaterThan(0.5);
		expect(metadata.hasAudio).toBe(true);

		const frames = await readLocalVideoFrames(
			videoPath,
			metadata,
			{ startSeconds: 0, endSeconds: 0.5, fps: 2, size: { width: 32, height: 24 } },
			OPENAI_VIDEO_MAX_INLINE_BYTES,
		);
		expect(frames.length).toBeGreaterThan(0);
		expect(frames[0]?.imageUrl.startsWith("data:image/jpeg;base64,")).toBe(true);
		await expect(
			readLocalVideoFrames(
				videoPath,
				metadata,
				{ startSeconds: 0, endSeconds: 1, fps: 100_000 },
				OPENAI_VIDEO_MAX_INLINE_BYTES,
			),
		).rejects.toBeInstanceOf(LocalMediaError);

		const audio = await readLocalVideoAudio(videoPath, metadata, 0, 0.5, OPENAI_VIDEO_MAX_AUDIO_URL_BYTES);
		expect(audio.audioUrl.startsWith("data:audio/wav;base64,")).toBe(true);

		const spectrogram = await renderAudioSpectrogramDataUrl(videoPath, { width: 320, height: 160 });
		expect(spectrogram.startsWith("data:image/png;base64,")).toBe(true);
		const png = Buffer.from(spectrogram.slice("data:image/png;base64,".length), "base64");
		expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
	});

	it("rejects intervals outside the video and tiny audio ranges", async () => {
		const metadata = await probeLocalVideo(videoPath);
		await expect(
			readLocalVideoFrames(videoPath, metadata, { startSeconds: 2, endSeconds: 3, fps: 1 }, 1024),
		).rejects.toBeInstanceOf(LocalMediaError);
		await expect(
			readLocalVideoAudio(videoPath, metadata, 0, 0.005, OPENAI_VIDEO_MAX_AUDIO_URL_BYTES),
		).rejects.toBeInstanceOf(LocalMediaError);
	});
});
