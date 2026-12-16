import * as AIError from "../error";
import type { Context, FetchImpl, Message, Model, VideoInputContent } from "../types";

/** StepFun's documented single-video file limit. */
export const STEPFUN_VIDEO_MAX_FILE_BYTES = 128 * 1024 * 1024;
/** Local clips above this raw size upload via the Files API instead of inline base64. */
export const STEPFUN_VIDEO_INLINE_UPLOAD_THRESHOLD_BYTES = 4 * 1024 * 1024;
/** Largest clip that may still inline when the Files API upload fails. */
export const STEPFUN_VIDEO_MAX_INLINE_FALLBACK_BYTES = 8 * 1024 * 1024;

const STEPFUN_VIDEO_MIME_TYPES: Readonly<Record<string, true>> = {
	"video/mp4": true,
	"video/quicktime": true,
	"video/mov": true,
	"video/x-matroska": true,
	"video/matroska": true,
};

function normalizeVideoMimeType(mimeType: string): string {
	return mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
}

export function isStepFunVideoMimeType(mimeType: string): boolean {
	return STEPFUN_VIDEO_MIME_TYPES[normalizeVideoMimeType(mimeType)] === true;
}

export function stepfunVideoSupportedMimeList(): string {
	return "video/mp4, video/quicktime, video/x-matroska";
}

function uploadHeaders(headers: Record<string, string>): Headers {
	const result = new Headers();
	for (const [key, value] of Object.entries(headers)) {
		// FormData must own the multipart boundary/content-type.
		if (key.toLowerCase() === "content-type" || key.toLowerCase() === "content-length") continue;
		result.set(key, value);
	}
	return result;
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

async function uploadStepFunVideo(block: VideoInputContent, options: UploadOptions): Promise<string> {
	const baseUrl = options.baseUrl.replace(/\/+$/, "");
	const endpoint = `${baseUrl}/files`;
	const bytes = Buffer.from(block.data, "base64");
	if (bytes.byteLength > STEPFUN_VIDEO_MAX_FILE_BYTES) {
		throw new AIError.ValidationError(
			`Video ${block.filename ?? block.mimeType} is ${bytes.byteLength} bytes; StepFun accepts at most ${STEPFUN_VIDEO_MAX_FILE_BYTES} bytes`,
		);
	}
	const form = new FormData();
	form.append("purpose", "storage");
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
			`StepFun video upload failed: ${error instanceof Error ? error.message : String(error)}`,
			{ provider: "stepfun", kind: "runtime", cause: error },
		);
	}
	if (!response.ok) {
		throw new AIError.ProviderResponseError(`StepFun video upload failed with HTTP ${response.status}`, {
			provider: "stepfun",
			kind: "runtime",
		});
	}
	let payload: unknown;
	try {
		payload = await response.json();
	} catch {
		throw new AIError.ProviderResponseError("StepFun video upload returned invalid JSON", {
			provider: "stepfun",
			kind: "runtime",
		});
	}
	const id = payload && typeof payload === "object" ? (payload as { id?: unknown }).id : undefined;
	if (typeof id !== "string" || id.trim().length === 0) {
		throw new AIError.ProviderResponseError("StepFun video upload response is missing a file id", {
			provider: "stepfun",
			kind: "runtime",
		});
	}
	return `stepfile://${id}`;
}

function messageContainsVideo(message: Message): boolean {
	return (
		(message.role === "user" || message.role === "developer" || message.role === "toolResult") &&
		Array.isArray(message.content) &&
		message.content.some(block => block.type === "video")
	);
}

/**
 * Provider-specific request decoration for StepFun video input. Local clips
 * above the inline upload threshold are stored through the Files API with
 * `purpose="storage"` and replaced by `stepfile://<id>` on an ephemeral
 * context copy. Small clips stay inline; session messages are never mutated.
 */
export async function prepareStepFunVideoContext(
	model: Model,
	context: Context,
	options: UploadOptions,
): Promise<Context> {
	if (model.provider !== "stepfun" || model.api !== "openai-completions" || !model.input.includes("video")) {
		return context;
	}
	if (!context.messages.some(messageContainsVideo)) return context;
	let changed = false;
	const messages = await Promise.all(
		context.messages.map(async message => {
			if (!messageContainsVideo(message) || !Array.isArray(message.content)) return message;
			let contentChanged = false;
			const content = await Promise.all(
				message.content.map(async block => {
					if (block.type !== "video") return block;
					if (
						block.url?.startsWith("stepfile://") ||
						block.url?.startsWith("data:video/") ||
						/^https?:\/\//i.test(block.url ?? "")
					) {
						return block;
					}
					if (block.data.length === 0 || !isStepFunVideoMimeType(block.mimeType)) return block;
					const rawBytes = Math.floor((block.data.length * 3) / 4);
					if (rawBytes > STEPFUN_VIDEO_MAX_FILE_BYTES) {
						throw new AIError.ValidationError(
							`Video ${block.filename ?? block.mimeType} is ${rawBytes} bytes; StepFun accepts at most ${STEPFUN_VIDEO_MAX_FILE_BYTES} bytes`,
						);
					}
					if (rawBytes <= STEPFUN_VIDEO_INLINE_UPLOAD_THRESHOLD_BYTES) return block;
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
						const url = await uploadStepFunVideo(block, options);
						uploadCache.set(block, {
							data: block.data,
							mimeType: block.mimeType,
							baseUrl: options.baseUrl,
							url,
						});
						contentChanged = true;
						return { ...block, url };
					} catch (error) {
						if (rawBytes <= STEPFUN_VIDEO_MAX_INLINE_FALLBACK_BYTES) return block;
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

/** Convert one StepFun video block into `video_url` or an explicit placeholder. */
export function convertStepFunChatVideoPart(
	block: VideoInputContent,
): { type: "video_url"; video_url: { url: string } } | { type: "text"; text: string } {
	if (!isStepFunVideoMimeType(block.mimeType)) {
		return {
			type: "text",
			text: `[video omitted: unsupported video format ${block.mimeType}; supported: ${stepfunVideoSupportedMimeList()}]`,
		};
	}
	let url: string | undefined;
	if (
		block.url?.startsWith("stepfile://") ||
		block.url?.startsWith("data:video/") ||
		/^https?:\/\//i.test(block.url ?? "")
	) {
		url = block.url;
	} else if (block.data.length > 0) {
		const rawBytes = Math.floor((block.data.length * 3) / 4);
		if (rawBytes > STEPFUN_VIDEO_MAX_FILE_BYTES) {
			throw new AIError.ValidationError(
				`Video ${block.filename ?? block.mimeType} is ${rawBytes} bytes; StepFun accepts at most ${STEPFUN_VIDEO_MAX_FILE_BYTES} bytes`,
			);
		}
		url = `data:${normalizeVideoMimeType(block.mimeType)};base64,${block.data}`;
	}
	if (!url) {
		return { type: "text", text: "[video omitted: missing video data]" };
	}
	return { type: "video_url", video_url: { url } };
}
