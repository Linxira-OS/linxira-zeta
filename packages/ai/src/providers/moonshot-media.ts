import * as AIError from "../error";
import type { Context, FetchImpl, Message, Model, VideoInputContent } from "../types";

/** Moonshot Files API per-file cap. */
export const MOONSHOT_MAX_VIDEO_FILE_BYTES = 100 * 1024 * 1024;
/**
 * Inline base64 videos above this raw size are uploaded to Moonshot's Files
 * API first; smaller clips stay inline so one-turn sessions avoid an extra
 * upload round trip.
 */
export const MOONSHOT_VIDEO_INLINE_UPLOAD_THRESHOLD_BYTES = 8 * 1024 * 1024;
/** Conservative inline cap under Moonshot's 100 MB request body limit (base64 expands by 4/3). */
export const MOONSHOT_MAX_INLINE_VIDEO_BYTES = 60 * 1024 * 1024;
/** Combined video duration Moonshot accepts in one request, including replayed history. */
export const MOONSHOT_MAX_TOTAL_VIDEO_SECONDS = 500;

const KIMI_VIDEO_MIME_TYPES: Readonly<Record<string, true>> = {
	"video/mp4": true,
	"video/mpeg": true,
	"video/mpg": true,
	"video/mov": true,
	"video/quicktime": true,
	"video/avi": true,
	"video/x-msvideo": true,
	"video/x-flv": true,
	"video/webm": true,
	"video/x-ms-wmv": true,
	"video/3gpp": true,
};

export function normalizeVideoMimeType(mimeType: string): string {
	return mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
}

export function isMoonshotVideoMimeType(mimeType: string): boolean {
	return KIMI_VIDEO_MIME_TYPES[normalizeVideoMimeType(mimeType)] === true;
}

export function moonshotVideoSupportedMimeList(): string {
	return Object.keys(KIMI_VIDEO_MIME_TYPES).join(", ");
}

function decodedBase64Bytes(data: string): number {
	return Math.floor((data.length * 3) / 4);
}

interface UploadOptions {
	baseUrl: string;
	headers: Record<string, string>;
	fetchImpl: FetchImpl;
	signal?: AbortSignal;
}

interface CachedUpload {
	readonly data: string;
	readonly mimeType: string;
	readonly baseUrl: string;
	readonly url: string;
}

const uploadCache = new WeakMap<VideoInputContent, CachedUpload>();

function uploadHeaders(headers: Record<string, string>): Headers {
	const result = new Headers();
	for (const [key, value] of Object.entries(headers)) {
		// FormData must own the multipart boundary/content-type.
		if (key.toLowerCase() === "content-type" || key.toLowerCase() === "content-length") continue;
		result.set(key, value);
	}
	return result;
}

async function uploadKimiVideo(block: VideoInputContent, options: UploadOptions): Promise<string> {
	const baseUrl = options.baseUrl.replace(/\/+$/, "");
	const endpoint = `${baseUrl}/files`;
	const bytes = Buffer.from(block.data, "base64");
	if (bytes.byteLength > MOONSHOT_MAX_VIDEO_FILE_BYTES) {
		throw new AIError.ValidationError(
			`Video ${block.filename ?? block.mimeType} is ${bytes.byteLength} bytes; Moonshot Files API accepts at most ${MOONSHOT_MAX_VIDEO_FILE_BYTES} bytes`,
		);
	}
	const form = new FormData();
	form.append("purpose", "video");
	form.append(
		"file",
		new Blob([bytes], { type: normalizeVideoMimeType(block.mimeType) }),
		block.filename ?? "video.mp4",
	);
	let response: Response;
	try {
		response = await options.fetchImpl(endpoint, {
			method: "POST",
			headers: uploadHeaders(options.headers),
			body: form,
			signal: options.signal,
		});
	} catch (error) {
		throw new AIError.ProviderResponseError(
			`Moonshot video upload failed: ${error instanceof Error ? error.message : String(error)}`,
			{ provider: "moonshot", kind: "runtime", cause: error },
		);
	}
	if (!response.ok) {
		throw new AIError.ProviderResponseError(`Moonshot video upload failed with HTTP ${response.status}`, {
			provider: "moonshot",
			kind: "runtime",
		});
	}
	let payload: unknown;
	try {
		payload = await response.json();
	} catch {
		throw new AIError.ProviderResponseError("Moonshot video upload returned invalid JSON", {
			provider: "moonshot",
			kind: "runtime",
		});
	}
	const id = payload && typeof payload === "object" ? (payload as { id?: unknown }).id : undefined;
	if (typeof id !== "string" || id.trim().length === 0) {
		throw new AIError.ProviderResponseError("Moonshot video upload response is missing a file id", {
			provider: "moonshot",
			kind: "runtime",
		});
	}
	return `ms://${id}`;
}

/**
 * Provider-specific request decoration for Moonshot video input. Large inline
 * videos are uploaded once per session block and replaced in an ephemeral
 * context copy with `ms://<file-id>`; session messages stay untouched. Small
 * clips remain base64 data URLs. Upload failures fall back to inline data when
 * the clip fits Moonshot's body budget.
 */
export async function prepareMoonshotVideoContext(
	model: Model,
	context: Context,
	options: UploadOptions,
): Promise<Context> {
	if (model.provider !== "moonshot" || model.api !== "openai-completions" || !model.input.includes("video")) {
		return context;
	}
	if (!context.messages.some(message => messageContainsVideo(message))) return context;
	const totalSeconds = totalVideoDurationSeconds(context);
	if (totalSeconds > MOONSHOT_MAX_TOTAL_VIDEO_SECONDS) {
		throw new AIError.ValidationError(
			`Moonshot accepts at most ${MOONSHOT_MAX_TOTAL_VIDEO_SECONDS} seconds of video in one request; remove or trim older video blocks (current total: ${totalSeconds}s)`,
		);
	}

	let changed = false;
	const messages = await Promise.all(
		context.messages.map(async message => {
			if (
				(message.role !== "user" && message.role !== "developer" && message.role !== "toolResult") ||
				!Array.isArray(message.content)
			) {
				return message;
			}
			let contentChanged = false;
			const content = await Promise.all(
				message.content.map(async block => {
					if (block.type !== "video") return block;
					if (block.url?.startsWith("ms://")) return block;
					if (block.data.length === 0) return block;
					if (!isMoonshotVideoMimeType(block.mimeType)) return block;
					const rawBytes = decodedBase64Bytes(block.data);
					if (rawBytes <= MOONSHOT_VIDEO_INLINE_UPLOAD_THRESHOLD_BYTES) return block;
					const cached = uploadCache.get(block);
					if (
						cached &&
						cached.data === block.data &&
						cached.mimeType === block.mimeType &&
						cached.baseUrl === options.baseUrl
					) {
						contentChanged = true;
						return { ...block, url: cached.url };
					}
					try {
						const url = await uploadKimiVideo(block, options);
						uploadCache.set(block, {
							data: block.data,
							mimeType: block.mimeType,
							baseUrl: options.baseUrl,
							url,
						});
						contentChanged = true;
						return { ...block, url };
					} catch (error) {
						if (rawBytes <= MOONSHOT_MAX_INLINE_VIDEO_BYTES) return block;
						throw error;
					}
				}),
			);
			if (!contentChanged) return message;
			changed = true;
			return { ...message, content } as Message;
		}),
	);
	return changed ? { ...context, messages } : context;
}

function messageContainsVideo(message: Message): boolean {
	return (
		(message.role === "user" || message.role === "developer" || message.role === "toolResult") &&
		Array.isArray(message.content) &&
		message.content.some(block => block.type === "video")
	);
}

/** Total known video duration across all media blocks, used for Kimi's request cap. */
export function totalVideoDurationSeconds(context: Context): number {
	let seconds = 0;
	for (const message of context.messages) {
		if (
			(message.role !== "user" && message.role !== "developer" && message.role !== "toolResult") ||
			!Array.isArray(message.content)
		) {
			continue;
		}
		for (const block of message.content) {
			if (block.type === "video" && typeof block.durationSec === "number" && Number.isFinite(block.durationSec)) {
				seconds += Math.max(0, block.durationSec);
			}
		}
	}
	return seconds;
}
