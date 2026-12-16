/**
 * Local ffmpeg/ffprobe media extraction shared by provider-side video tools
 * (OpenAI client `video_read`) and the coding-agent media fallbacks.
 *
 * Every operation spawns ffmpeg/ffprobe with an argument vector (never a
 * shell), writes only inside a per-call TempDir, and cleans it up on every
 * exit path including abort.
 */
import { readdir } from "node:fs/promises";
import { untilAborted } from "@linxiraos/pi-utils/abortable";
import { TempDir } from "@linxiraos/pi-utils/temp";
import { $which } from "@linxiraos/pi-utils/which";

/** OpenAI client video read limits. */
export const OPENAI_VIDEO_MAX_FRAMES = 16_384;
export const OPENAI_VIDEO_MAX_INLINE_BYTES = 512 * 1024 * 1024 - 1;
export const OPENAI_VIDEO_MAX_JPEG_BYTES = 50 * 1024 * 1024;
export const OPENAI_VIDEO_MAX_AUDIO_URL_BYTES = 50 * 1024 * 1024;
export const OPENAI_VIDEO_AUDIO_RATE = 24_000;
export const OPENAI_VIDEO_MIN_AUDIO_SECONDS = 300 / OPENAI_VIDEO_AUDIO_RATE;

/** Raised for user-facing media errors; message is safe to send back to the model. */
export class LocalMediaError extends Error {}

export interface LocalVideoMetadata {
	readonly durationSec: number | undefined;
	readonly width: number | undefined;
	readonly height: number | undefined;
	readonly sourceFps: number | undefined;
	readonly hasAudio: boolean;
	readonly videoCodec?: string;
	readonly audioCodec?: string;
}

export interface LocalVideoFrameRequest {
	readonly startSeconds: number;
	readonly endSeconds: number;
	readonly fps: number;
	readonly crop?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
	readonly size?: { readonly width: number; readonly height: number };
}

export interface LocalVideoFrame {
	readonly timestampSeconds: number;
	readonly imageUrl: string;
}

export interface LocalVideoAudio {
	readonly startSeconds: number;
	readonly audioUrl: string;
}

interface FfprobeStream {
	codec_type?: string;
	codec_name?: string;
	width?: number;
	height?: number;
	avg_frame_rate?: string;
	r_frame_rate?: string;
	tags?: { rotate?: string };
	side_data_list?: Array<{ rotation?: number }>;
}

interface FfprobeFormat {
	duration?: string;
	format_name?: string;
}

function mediaBinary(name: "ffmpeg" | "ffprobe"): string {
	const found = $which(name);
	if (!found) {
		throw new LocalMediaError(`Local media processing requires ${name}. Install ffmpeg (with ffprobe) and retry.`);
	}
	return found;
}

async function readStream(stream: ReadableStream<Uint8Array> | null): Promise<string> {
	if (!stream) return "";
	const reader = stream.getReader();
	const chunks: Uint8Array[] = [];
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		if (value) chunks.push(value);
	}
	return Buffer.concat(chunks).toString("utf-8");
}

async function runMediaCommand(
	binary: "ffmpeg" | "ffprobe",
	args: string[],
	signal?: AbortSignal,
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
	if (signal?.aborted) throw new LocalMediaError("Media operation aborted.");
	const executable = mediaBinary(binary);
	const commandArgs =
		binary === "ffmpeg" ? [executable, "-hide_banner", "-loglevel", "error", "-y", ...args] : [executable, ...args];
	const child = Bun.spawn(commandArgs, {
		windowsHide: true,
		stdout: "pipe",
		stderr: "pipe",
	});
	const killOnAbort = () => {
		child.kill();
	};
	signal?.addEventListener("abort", killOnAbort, { once: true });
	try {
		const [stdout, stderr, exitCode] = await untilAborted(
			signal,
			Promise.all([readStream(child.stdout), readStream(child.stderr), child.exited]),
		);
		return { stdout, stderr, exitCode };
	} catch (error) {
		if (signal?.aborted) throw new LocalMediaError("Media operation aborted.");
		throw error;
	} finally {
		signal?.removeEventListener("abort", killOnAbort);
	}
}

function parseFrameRate(value: string | undefined): number | undefined {
	if (!value || value === "0/0") return undefined;
	const slash = value.indexOf("/");
	if (slash === -1) {
		const parsed = Number.parseFloat(value);
		return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
	}
	const numerator = Number.parseFloat(value.slice(0, slash));
	const denominator = Number.parseFloat(value.slice(slash + 1));
	if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0 || numerator <= 0) {
		return undefined;
	}
	return numerator / denominator;
}

function streamRotation(stream: FfprobeStream): number {
	const sideRotation = stream.side_data_list?.find(entry => typeof entry.rotation === "number")?.rotation;
	const tagRotation = stream.tags?.rotate === undefined ? undefined : Number.parseFloat(stream.tags.rotate);
	const rotation = sideRotation ?? tagRotation ?? 0;
	return Number.isFinite(rotation) ? ((Math.round(rotation) % 360) + 360) % 360 : 0;
}

/** Probe the first video stream and whether any audio stream exists. */
export async function probeLocalVideo(filePath: string, signal?: AbortSignal): Promise<LocalVideoMetadata> {
	const { stdout, exitCode } = await runMediaCommand(
		"ffprobe",
		["-v", "error", "-show_streams", "-show_format", "-of", "json", filePath],
		signal,
	);
	if (exitCode !== 0) throw new LocalMediaError("The decoder could not open this video file.");
	let parsed: { streams?: FfprobeStream[]; format?: FfprobeFormat };
	try {
		parsed = JSON.parse(stdout) as { streams?: FfprobeStream[]; format?: FfprobeFormat };
	} catch {
		throw new LocalMediaError("The decoder returned unreadable video metadata.");
	}
	const video = parsed.streams?.find(stream => stream.codec_type === "video");
	if (!video) throw new LocalMediaError("The file has no video stream.");
	const audio = parsed.streams?.find(stream => stream.codec_type === "audio");
	const rawDuration = parsed.format?.duration === undefined ? undefined : Number.parseFloat(parsed.format.duration);
	const duration =
		rawDuration !== undefined && Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : undefined;
	let width = video.width;
	let height = video.height;
	const rotation = streamRotation(video);
	if (width !== undefined && height !== undefined && rotation % 180 === 90) {
		[width, height] = [height, width];
	}
	return {
		durationSec: duration,
		width,
		height,
		sourceFps: parseFrameRate(video.avg_frame_rate) ?? parseFrameRate(video.r_frame_rate),
		hasAudio: Boolean(audio),
		videoCodec: video.codec_name,
		audioCodec: audio?.codec_name,
	};
}

function finiteNumber(value: unknown, name: string): number {
	if (typeof value !== "number" || !Number.isFinite(value)) {
		throw new LocalMediaError(`Choose a finite ${name}.`);
	}
	return value;
}

function integerAtLeast(value: unknown, minimum: number, name: string, maximum = 65_536): number {
	if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum || value > maximum) {
		throw new LocalMediaError(`Choose a valid ${name}.`);
	}
	return value;
}

function validateInterval(
	metadata: LocalVideoMetadata,
	startSeconds: unknown,
	endSeconds: unknown,
): { start: number; end: number; duration: number } {
	const start = finiteNumber(startSeconds, "start_seconds");
	const requestedEnd = finiteNumber(endSeconds, "end_seconds");
	if (metadata.durationSec === undefined) {
		throw new LocalMediaError("The decoder could not determine the video duration.");
	}
	const end = Math.min(requestedEnd, metadata.durationSec);
	if (start < 0 || !(start < end)) {
		throw new LocalMediaError("Choose a nonempty interval inside the video.");
	}
	return { start, end, duration: end - start };
}

/**
 * Extract sampled JPEG frames for `[startSeconds, endSeconds)` into data URLs.
 * `remainingChars` is the remaining inline data-URL character budget for the
 * request; throws a safe diagnostic before exceeding it.
 */
export async function readLocalVideoFrames(
	filePath: string,
	metadata: LocalVideoMetadata,
	request: LocalVideoFrameRequest,
	remainingChars: number,
	signal?: AbortSignal,
): Promise<LocalVideoFrame[]> {
	const { start, duration } = validateInterval(metadata, request.startSeconds, request.endSeconds);
	const fps = finiteNumber(request.fps, "frame rate");
	if (fps <= 0) throw new LocalMediaError("Choose a positive frame rate.");
	const estimatedFrames = Math.ceil(duration * fps);
	if (estimatedFrames <= 0) throw new LocalMediaError("No frame falls inside this interval. Try a wider interval.");
	if (estimatedFrames > OPENAI_VIDEO_MAX_FRAMES) {
		throw new LocalMediaError(
			`The read exceeds ${OPENAI_VIDEO_MAX_FRAMES} frames. Try a shorter interval or lower frame rate.`,
		);
	}
	const fullWidth = metadata.width;
	const fullHeight = metadata.height;
	let cropFilter = "";
	if (request.crop) {
		if (fullWidth === undefined || fullHeight === undefined) {
			throw new LocalMediaError("The decoder could not determine the display dimensions.");
		}
		const x = integerAtLeast(request.crop.x, 0, "crop x");
		const y = integerAtLeast(request.crop.y, 0, "crop y");
		const width = integerAtLeast(request.crop.width, 1, "crop width");
		const height = integerAtLeast(request.crop.height, 1, "crop height");
		if (x + width > fullWidth || y + height > fullHeight) {
			throw new LocalMediaError("Choose a crop inside the display dimensions.");
		}
		cropFilter = `crop=${width}:${height}:${x}:${y}`;
	}
	let scaleFilter = "";
	if (request.size) {
		const width = integerAtLeast(request.size.width, 1, "frame width", 8192);
		const height = integerAtLeast(request.size.height, 1, "frame height", 8192);
		if (width * height > 32_000_000) {
			throw new LocalMediaError("The requested frame dimensions are too large.");
		}
		scaleFilter = `scale=${width}:${height}`;
	}
	const filters = [`fps=${fps}`, cropFilter, scaleFilter].filter(Boolean).join(",");
	const tmp = await TempDir.create("@omp-local-video-frames-");
	try {
		const outputPattern = tmp.join("frame-%06d.jpg");
		const { exitCode } = await runMediaCommand(
			"ffmpeg",
			[
				"-ss",
				String(start),
				"-t",
				String(duration),
				"-i",
				filePath,
				"-vf",
				filters,
				"-q:v",
				"3",
				"-frames:v",
				String(OPENAI_VIDEO_MAX_FRAMES),
				outputPattern,
			],
			signal,
		);
		if (exitCode !== 0) throw new LocalMediaError("The decoder could not read this interval.");
		let names: string[];
		try {
			names = (await readdir(tmp.absolute())).filter(name => name.endsWith(".jpg")).sort();
		} catch {
			names = [];
		}
		if (names.length === 0) throw new LocalMediaError("No frame falls inside this interval. Try a wider interval.");
		const frames: LocalVideoFrame[] = [];
		let budget = remainingChars;
		for (let index = 0; index < names.length; index++) {
			const file = Bun.file(tmp.join(names[index]!));
			const bytes = new Uint8Array(await file.arrayBuffer());
			if (bytes.length === 0) continue;
			if (bytes.length > OPENAI_VIDEO_MAX_JPEG_BYTES) {
				throw new LocalMediaError("An image exceeds 50 MiB. Try smaller frames.");
			}
			const imageUrl = `data:image/jpeg;base64,${Buffer.from(bytes).toString("base64")}`;
			if (imageUrl.length > budget) {
				throw new LocalMediaError(
					"This read would exceed the inline media limit. Try a shorter interval or smaller frames.",
				);
			}
			budget -= imageUrl.length;
			frames.push({ timestampSeconds: start + index / fps, imageUrl });
		}
		if (frames.length === 0) throw new LocalMediaError("The decoder could not read any frame in this interval.");
		return frames;
	} finally {
		await tmp.remove().catch(() => {});
	}
}

/** Extract a mono 24 kHz PCM16 WAV for `[startSeconds, endSeconds)` as a data URL. */
export async function readLocalVideoAudio(
	filePath: string,
	metadata: LocalVideoMetadata,
	startSeconds: unknown,
	endSeconds: unknown,
	remainingChars: number,
	signal?: AbortSignal,
): Promise<LocalVideoAudio> {
	if (!metadata.hasAudio) throw new LocalMediaError("This video has no audio track.");
	const { start, duration } = validateInterval(metadata, startSeconds, endSeconds);
	const samples = Math.round(duration * OPENAI_VIDEO_AUDIO_RATE);
	if (samples < 300) throw new LocalMediaError("Request at least 12.5 milliseconds of audio.");
	const maxUrlChars = Math.min(remainingChars, OPENAI_VIDEO_MAX_AUDIO_URL_BYTES);
	if (maxUrlChars <= "data:audio/wav;base64,".length) {
		throw new LocalMediaError("This read would exceed the inline media limit. Try a shorter interval.");
	}
	const tmp = await TempDir.create("@omp-local-video-audio-");
	try {
		const output = tmp.join("audio.wav");
		const { exitCode } = await runMediaCommand(
			"ffmpeg",
			[
				"-ss",
				String(start),
				"-t",
				String(duration),
				"-i",
				filePath,
				"-vn",
				"-ac",
				"1",
				"-ar",
				String(OPENAI_VIDEO_AUDIO_RATE),
				"-c:a",
				"pcm_s16le",
				output,
			],
			signal,
		);
		if (exitCode !== 0) throw new LocalMediaError("The decoder could not read audio from this interval.");
		const bytes = await Bun.file(output)
			.arrayBuffer()
			.catch(() => null);
		if (!bytes || bytes.byteLength === 0)
			throw new LocalMediaError("The decoder could not read audio from this interval.");
		const audioUrl = `data:audio/wav;base64,${Buffer.from(bytes).toString("base64")}`;
		if (audioUrl.length > maxUrlChars) {
			throw new LocalMediaError("Audio exceeds the inline audio limit. Try a shorter interval.");
		}
		return { startSeconds: start, audioUrl };
	} finally {
		await tmp.remove().catch(() => {});
	}
}

export interface SpectrogramOptions {
	readonly startSeconds?: number;
	readonly durationSeconds?: number;
	readonly width?: number;
	readonly height?: number;
	readonly legend?: boolean;
}

/**
 * Render an audio spectrogram (and optionally waveform strip) as a PNG data
 * URL. Used as a visual approximation for vision-only models; it is not a
 * substitute for speech recognition.
 */
export async function renderAudioSpectrogramDataUrl(
	sourcePath: string,
	options: SpectrogramOptions = {},
	signal?: AbortSignal,
): Promise<string> {
	const width = Math.max(320, Math.min(2048, Math.round(options.width ?? 1024)));
	const height = Math.max(160, Math.min(1024, Math.round(options.height ?? 512)));
	const args: string[] = [];
	if (options.startSeconds !== undefined && options.startSeconds > 0) args.push("-ss", String(options.startSeconds));
	if (options.durationSeconds !== undefined && options.durationSeconds > 0)
		args.push("-t", String(options.durationSeconds));
	args.push(
		"-i",
		sourcePath,
		"-vn",
		"-lavfi",
		`showspectrumpic=s=${width}x${height}:legend=${options.legend === false ? 0 : 1}:scale=log`,
		"-frames:v",
		"1",
	);
	const tmp = await TempDir.create("@omp-audio-spectrogram-");
	try {
		const output = tmp.join("spectrum.png");
		args.push(output);
		const { exitCode } = await runMediaCommand("ffmpeg", args, signal);
		if (exitCode !== 0) throw new LocalMediaError("ffmpeg could not render the audio spectrogram.");
		const bytes = await Bun.file(output)
			.arrayBuffer()
			.catch(() => null);
		if (!bytes || bytes.byteLength === 0) throw new LocalMediaError("ffmpeg rendered an empty audio spectrogram.");
		return `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`;
	} finally {
		await tmp.remove().catch(() => {});
	}
}
