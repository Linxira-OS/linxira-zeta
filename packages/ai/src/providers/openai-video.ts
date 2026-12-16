import { createHash } from "node:crypto";
import { TempDir } from "@linxiraos/pi-utils/temp";
import type { Context, Message, Model, VideoInputContent } from "../types";
import {
	LocalMediaError,
	type LocalVideoAudio,
	type LocalVideoFrame,
	type LocalVideoFrameRequest,
	type LocalVideoMetadata,
	OPENAI_VIDEO_MAX_INLINE_BYTES,
	probeLocalVideo,
	readLocalVideoAudio,
	readLocalVideoFrames,
} from "../utils/local-media";

export const OPENAI_VIDEO_UNAVAILABLE_PLACEHOLDER = "[video omitted: no readable video data is available]";
export const OPENAI_VIDEO_MISSING_DATA_PLACEHOLDER = "[video omitted: missing video data]";

export type OpenAIResponsesVideoExecution = "client" | "server";

const kVideoExecution = Symbol("zeta.openaiVideoExecution");
const kExtraResponsesInput = Symbol("zeta.openaiResponsesExtraInputItems");
const kClientVideoId = Symbol("zeta.openaiClientVideoId");
export const OPENAI_RESPONSES_SKIP_EMPTY_RETRY = Symbol("zeta.openaiResponsesSkipEmptyRetry");
const clientVideoIds = new WeakMap<object, string>();
const clientVideoIdCache = new WeakMap<VideoInputContent, string>();

/** OpenAI Responses video tools require the first-party OpenAI endpoint. */
export function supportsOpenAINativeVideo(model: Model): boolean {
	return (
		model.api === "openai-responses" &&
		model.provider === "openai" &&
		model.input.includes("video") &&
		(model.compat as { officialEndpoint?: boolean } | undefined)?.officialEndpoint === true
	);
}

function messageHasVideo(message: Message): boolean {
	return (
		(message.role === "user" || message.role === "developer" || message.role === "toolResult") &&
		Array.isArray(message.content) &&
		message.content.some(block => block.type === "video")
	);
}

function hashClientVideo(block: VideoInputContent): string {
	const digest = createHash("sha256")
		.update(block.mimeType)
		.update("\0")
		.update(block.data)
		.digest("hex")
		.slice(0, 24);
	return `vid_${digest}`;
}

function assignClientVideoId(block: VideoInputContent, id: string): void {
	clientVideoIds.set(block, id);
	try {
		Reflect.set(block, kClientVideoId, id);
	} catch {
		// Frozen input blocks still resolve through the WeakMap.
	}
}

/** Deterministic, process-stable video id for a client-executed video block. */
export function getOpenAIClientVideoId(block: VideoInputContent): string {
	const direct = Reflect.get(block, kClientVideoId);
	if (typeof direct === "string" && direct.length > 0) return direct;
	const assigned = clientVideoIds.get(block);
	if (assigned) return assigned;
	let cached = clientVideoIdCache.get(block);
	if (!cached) {
		cached = hashClientVideo(block);
		clientVideoIdCache.set(block, cached);
	}
	return cached;
}

/** The execution mode prepared on an ephemeral context copy. */
export function getOpenAIResponsesVideoExecution(context: Context): OpenAIResponsesVideoExecution | undefined {
	const value = Reflect.get(context, kVideoExecution);
	return value === "client" || value === "server" ? value : undefined;
}

function withVideoExecution(context: Context, execution: OpenAIResponsesVideoExecution): Context {
	return { ...context, [kVideoExecution]: execution } as Context;
}

/** Append provider-native input items (response outputs + client call outputs) to a context copy. */
export function withOpenAIResponsesExtraInputItems(
	context: Context,
	items: ReadonlyArray<Record<string, unknown>> | undefined,
): Context {
	return { ...context, [kExtraResponsesInput]: items } as Context;
}

/** Provider-native input items appended after converted messages for client video loops. */
export function getOpenAIResponsesExtraInputItems(
	context: Context,
): ReadonlyArray<Record<string, unknown>> | undefined {
	const value = (context as unknown as Record<symbol, unknown>)[kExtraResponsesInput];
	return Array.isArray(value) ? (value as ReadonlyArray<Record<string, unknown>>) : undefined;
}

export interface PreparedOpenAIResponsesVideoContext {
	readonly execution: OpenAIResponsesVideoExecution;
	readonly context: Context;
	/** Client-readable videos by the video_id sent on the wire. */
	readonly videos: ReadonlyMap<string, VideoInputContent>;
}

/**
 * Decide how a Responses request should deliver video. Client execution is
 * preferred whenever local bytes exist because hosted reads cannot be combined
 * with ordinary function tools. Server references are honored only for
 * pre-uploaded `providerFile` blocks on tool-free requests.
 */
export function prepareOpenAIVideoContext(
	model: Model,
	context: Context,
): PreparedOpenAIResponsesVideoContext | undefined {
	if (!supportsOpenAINativeVideo(model)) return undefined;
	if (!context.messages.some(messageHasVideo)) return undefined;

	const videos = new Map<string, VideoInputContent>();
	let hasClientVideo = false;
	let hasServerVideo = false;
	const messages = context.messages.map(message => {
		if (!messageHasVideo(message) || !Array.isArray(message.content)) return message;
		let changed = false;
		const content = message.content.map(block => {
			if (block.type !== "video") return block;
			if (block.data.length > 0) {
				const id = getOpenAIClientVideoId(block);
				assignClientVideoId(block, id);
				videos.set(id, block);
				hasClientVideo = true;
				changed = true;
				return block;
			}
			const file = block.providerFile;
			if (file?.provider === "openai" && typeof file.id === "string" && file.id.trim().length > 0) {
				hasServerVideo = true;
			}
			return block;
		});
		if (!changed) return message;
		return { ...message, content } as Message;
	});

	if (hasClientVideo) {
		return {
			execution: "client",
			context: withVideoExecution({ ...context, messages }, "client"),
			videos,
		};
	}
	if (hasServerVideo && !(context.tools?.length ?? 0)) {
		return {
			execution: "server",
			context: withVideoExecution(context, "server"),
			videos: new Map(),
		};
	}
	return undefined;
}

export interface OpenAIVideoMediaReader {
	probe(block: VideoInputContent, filePath: string, signal?: AbortSignal): Promise<LocalVideoMetadata>;
	readFrames(
		block: VideoInputContent,
		filePath: string,
		metadata: LocalVideoMetadata,
		request: LocalVideoFrameRequest,
		remainingChars: number,
		signal?: AbortSignal,
	): Promise<LocalVideoFrame[]>;
	readAudio(
		block: VideoInputContent,
		filePath: string,
		metadata: LocalVideoMetadata,
		startSeconds: number,
		endSeconds: number,
		remainingChars: number,
		signal?: AbortSignal,
	): Promise<LocalVideoAudio>;
}

export const defaultOpenAIVideoMediaReader: OpenAIVideoMediaReader = {
	probe: (_block, filePath, signal) => probeLocalVideo(filePath, signal),
	readFrames: (_block, filePath, metadata, request, remainingChars, signal) =>
		readLocalVideoFrames(filePath, metadata, request, remainingChars, signal),
	readAudio: (_block, filePath, metadata, startSeconds, endSeconds, remainingChars, signal) =>
		readLocalVideoAudio(filePath, metadata, startSeconds, endSeconds, remainingChars, signal),
};

function recordValue(value: unknown): Record<string, unknown> | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;
}

export interface OpenAIVideoCallItem {
	readonly kind: "metadata" | "read";
	readonly item: Record<string, unknown>;
}

/** Extract client-executed video call items from a response output list. */
export function extractOpenAIVideoCalls(items: ReadonlyArray<Record<string, unknown>>): OpenAIVideoCallItem[] {
	const calls: OpenAIVideoCallItem[] = [];
	for (const item of items) {
		if (item.type === "video_metadata_call") calls.push({ kind: "metadata", item });
		else if (item.type === "video_read_call") calls.push({ kind: "read", item });
	}
	return calls;
}

export function responseHasNonVideoToolCalls(items: ReadonlyArray<Record<string, unknown>>): boolean {
	return items.some(
		item =>
			item.type === "function_call" ||
			item.type === "custom_tool_call" ||
			item.type === "computer_call" ||
			item.type === "local_shell_call" ||
			item.type === "apply_patch_call",
	);
}

export const OPENAI_VIDEO_MAX_CALL_ROUNDS = 16;

function collectMediaChars(value: unknown): number {
	if (typeof value === "string") return value.startsWith("data:") ? value.length : 0;
	if (Array.isArray(value)) return value.reduce((sum, entry) => sum + collectMediaChars(entry), 0);
	const record = recordValue(value);
	if (!record) return 0;
	let total = 0;
	for (const entry of Object.values(record)) total += collectMediaChars(entry);
	return total;
}

/**
 * Estimate inline media already present in the context's replayed native
 * Responses payloads so the 512 MiB request budget carries across turns.
 */
export function estimateOpenAIResponsesInlineMediaChars(context: Context): number {
	let total = 0;
	for (const message of context.messages) {
		if ("content" in message && Array.isArray(message.content)) {
			for (const block of message.content) {
				if (block.type === "image" && block.data.length > 0) {
					total += `data:${block.mimeType};base64,`.length + Math.ceil((block.data.length * 3) / 4);
				} else if (block.type === "audio" && block.data.length > 0) {
					total += `data:${block.mimeType};base64,`.length + Math.ceil((block.data.length * 3) / 4);
				}
			}
		}
		if (message.role === "assistant" && message.providerPayload?.type === "openaiResponsesHistory") {
			total += collectMediaChars(message.providerPayload.items);
		}
	}
	return total;
}

function isFiniteNumber(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value);
}

export class OpenAIVideoSession {
	readonly #videos: ReadonlyMap<string, VideoInputContent>;
	readonly #reader: OpenAIVideoMediaReader;
	readonly #signal?: AbortSignal;
	readonly #tempDirs: TempDir[] = [];
	readonly #files = new Map<string, Promise<{ filePath: string; metadata: LocalVideoMetadata }>>();
	#remainingInlineChars: number;

	constructor(
		videos: ReadonlyMap<string, VideoInputContent>,
		options: { reader?: OpenAIVideoMediaReader; signal?: AbortSignal; remainingInlineChars?: number } = {},
	) {
		this.#videos = videos;
		this.#reader = options.reader ?? defaultOpenAIVideoMediaReader;
		this.#signal = options.signal;
		this.#remainingInlineChars = Math.max(
			0,
			Math.min(OPENAI_VIDEO_MAX_INLINE_BYTES, options.remainingInlineChars ?? OPENAI_VIDEO_MAX_INLINE_BYTES),
		);
	}

	get remainingInlineChars(): number {
		return this.#remainingInlineChars;
	}

	async #materialize(videoId: string): Promise<{ filePath: string; metadata: LocalVideoMetadata }> {
		const existing = this.#files.get(videoId);
		if (existing) return existing;
		const pending = (async () => {
			const block = this.#videos.get(videoId);
			if (!block) throw new Error(`Unknown video reference '${videoId}'.`);
			if (block.data.length === 0) throw new LocalMediaError("The video has no local bytes to decode.");
			const dir = await TempDir.create("@omp-openai-video-");
			this.#tempDirs.push(dir);
			const extension = block.mimeType.toLowerCase().includes("quicktime")
				? ".mov"
				: block.mimeType.toLowerCase().includes("webm")
					? ".webm"
					: block.mimeType.toLowerCase().includes("matroska")
						? ".mkv"
						: ".mp4";
			const filePath = dir.join(`video-${videoId}${extension}`);
			await Bun.write(filePath, Buffer.from(block.data, "base64"));
			const metadata = await this.#reader.probe(block, filePath, this.#signal);
			if (metadata.durationSec === undefined) {
				throw new LocalMediaError("The decoder could not determine the video duration.");
			}
			return { filePath, metadata };
		})();
		this.#files.set(videoId, pending);
		return pending;
	}

	#validateCommon(call: Record<string, unknown>, requireExplicitExecution: boolean): string {
		const execution = call.execution;
		if (execution !== "client" && !(execution === undefined && !requireExplicitExecution)) {
			throw new Error("Unexpected video call execution; expected client execution.");
		}
		if (call.file_id !== undefined && call.file_id !== null) {
			throw new Error("Unexpected server video file reference in client video call.");
		}
		if (typeof call.call_id !== "string" || call.call_id.length === 0) {
			throw new Error("Video call is missing call_id.");
		}
		if (typeof call.video_id !== "string" || !this.#videos.has(call.video_id)) {
			throw new Error("Video call references an unknown local video.");
		}
		return call.video_id;
	}

	async fulfillMetadata(call: Record<string, unknown>): Promise<Record<string, unknown> | string> {
		const videoId = this.#validateCommon(call, true);
		try {
			const { metadata } = await this.#materialize(videoId);
			if (
				metadata.durationSec === undefined ||
				metadata.width === undefined ||
				metadata.height === undefined ||
				metadata.sourceFps === undefined
			) {
				return "The decoder could not determine the required video metadata.";
			}
			return {
				duration_seconds: metadata.durationSec,
				width: metadata.width,
				height: metadata.height,
				source_fps: metadata.sourceFps,
				has_audio: metadata.hasAudio,
			};
		} catch (error) {
			if (error instanceof LocalMediaError) return error.message;
			throw error;
		}
	}

	async fulfillRead(call: Record<string, unknown>): Promise<Record<string, unknown> | string> {
		const videoId = this.#validateCommon(call, false);
		if (call.status !== "completed") throw new Error("The video read call is incomplete.");
		const modalities = call.modalities;
		const framesOption = call.frames === null ? undefined : recordValue(call.frames);
		if (
			!Array.isArray(modalities) ||
			modalities.length === 0 ||
			modalities.some(mode => mode !== "frames" && mode !== "audio") ||
			modalities.includes("frames") !== (framesOption !== undefined)
		) {
			return "Invalid modalities or frame options.";
		}
		if (!isFiniteNumber(call.start_seconds) || !isFiniteNumber(call.end_seconds)) {
			return "Specify a finite start and end time.";
		}
		const startSeconds = call.start_seconds;
		const endSeconds = call.end_seconds;
		const result: Record<string, unknown> = {};
		try {
			const { filePath, metadata } = await this.#materialize(videoId);
			if (modalities.includes("frames")) {
				if (!framesOption) return "Invalid modalities or frame options.";
				const fps = framesOption.fps;
				if (!isFiniteNumber(fps) || fps <= 0) return "Choose a positive frame rate.";
				const cropRecord = framesOption.crop === null ? undefined : recordValue(framesOption.crop);
				const sizeRecord = framesOption.size === null ? undefined : recordValue(framesOption.size);
				const request: LocalVideoFrameRequest = {
					startSeconds,
					endSeconds,
					fps,
					crop: cropRecord
						? {
								x: cropRecord.x as number,
								y: cropRecord.y as number,
								width: cropRecord.width as number,
								height: cropRecord.height as number,
							}
						: undefined,
					size: sizeRecord
						? { width: sizeRecord.width as number, height: sizeRecord.height as number }
						: undefined,
				};
				const frames = await this.#reader.readFrames(
					this.#videos.get(videoId)!,
					filePath,
					metadata,
					request,
					this.#remainingInlineChars,
					this.#signal,
				);
				if (frames.length === 0) return "No frame falls inside this interval. Try a wider interval.";
				let used = 0;
				for (const frame of frames) used += frame.imageUrl.length;
				this.#remainingInlineChars = Math.max(0, this.#remainingInlineChars - used);
				result.frames = frames.map(frame => ({
					timestamp_seconds: frame.timestampSeconds,
					image_url: frame.imageUrl,
				}));
			}
			if (modalities.includes("audio")) {
				if (!metadata.hasAudio) {
					if (modalities.length === 1) return "This video has no audio track.";
				} else {
					const audio = await this.#reader.readAudio(
						this.#videos.get(videoId)!,
						filePath,
						metadata,
						startSeconds,
						endSeconds,
						this.#remainingInlineChars,
						this.#signal,
					);
					this.#remainingInlineChars = Math.max(0, this.#remainingInlineChars - audio.audioUrl.length);
					result.audio = {
						start_seconds: audio.startSeconds,
						audio_url: audio.audioUrl,
					};
				}
			}
			return Object.keys(result).length > 0 ? result : "This video has no audio track.";
		} catch (error) {
			if (error instanceof LocalMediaError) return error.message;
			throw error;
		}
	}

	async fulfillCall(call: OpenAIVideoCallItem): Promise<Record<string, unknown>> {
		const callId = call.item.call_id;
		if (call.kind === "metadata") {
			const output = await this.fulfillMetadata(call.item);
			return {
				type: "video_metadata_call_output",
				execution: "client",
				call_id: callId,
				output,
			};
		}
		const output = await this.fulfillRead(call.item);
		return {
			type: "video_read_call_output",
			execution: "client",
			call_id: callId,
			status: "completed",
			output,
		};
	}

	async dispose(): Promise<void> {
		await Promise.all(this.#tempDirs.map(dir => dir.remove().catch(() => {})));
		this.#tempDirs.length = 0;
		this.#files.clear();
	}
}
