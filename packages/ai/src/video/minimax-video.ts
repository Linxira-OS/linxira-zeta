import { calculateCost } from "@linxiraos/pi-catalog/models";
import type { Api, FetchImpl, Model, Usage } from "@linxiraos/pi-catalog/types";
import { type } from "@linxiraos/zeta-schema";
import { withAuth } from "../auth-retry";
import * as AIError from "../error";
import { readOpenAIErrorEnvelope } from "../utils/openai-http";
import { type VideoOptions, VideoApiError } from "./openrouter-video";
import type { VideoContent, VideoGenerationRequest, VideoJob, VideoJobStatus, VideoResolution } from "./types";

const MINIMAX_ALLOWED_RATIOS = ["adaptive", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"] as const;
const MINIMAX_RESOLUTIONS: Readonly<Record<string, string>> = {
	"480p": "480P",
	"768p": "768P",
	"2k": "2K",
};
const MINIMAX_DEFAULT_RESOLUTION = "768P";
const MINIMAX_DEFAULT_DURATION = 6;
const MINIMAX_DEFAULT_RATIO = "16:9";

const submitResponseSchema = type({
	task_id: "string > 0",
});

const taskSchema = type({
	id: "string > 0",
	status: "'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'",
	"content?": type({
		"url?": "string",
		"prompt?": "string",
	}),
	"error?": type({
		"code?": "string",
		"message?": "string",
	}),
	"usage?": type({
		"prompt_tokens?": "number",
		"completion_tokens?": "number",
		"total_tokens?": "number",
		"total_seconds?": "number",
	}),
});
const taskWrapperSchema = type({ task: taskSchema });
type MinimaxTask = {
	id: string;
	status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
	content?: { url?: string; prompt?: string };
	error?: { code?: string; message?: string };
	usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number; total_seconds?: number };
};

function minimaxBaseUrl(model: Model<Api>): string {
	return model.baseUrl.replace(/\/+$/, "");
}

function resolutionFor(resolution: VideoResolution | undefined): string {
	if (resolution === undefined) return MINIMAX_DEFAULT_RESOLUTION;
	const mapped = MINIMAX_RESOLUTIONS[resolution.toLowerCase()];
	if (!mapped) {
		throw new AIError.ValidationError(
			`minimax-video does not support resolution ${resolution}; use 480p, 768p or 2K`,
		);
	}
	return mapped;
}

function ratioFor(request: VideoGenerationRequest, hasFrames: boolean, hasReferences: boolean): string {
	const ratio = hasFrames ? "adaptive" : (request.aspectRatio ?? (hasReferences ? "adaptive" : MINIMAX_DEFAULT_RATIO));
	if (!MINIMAX_ALLOWED_RATIOS.includes(ratio as (typeof MINIMAX_ALLOWED_RATIOS)[number])) {
		throw new AIError.ValidationError(`minimax-video does not support aspect ratio ${ratio}`);
	}
	if (ratio === "adaptive" && !hasFrames && !hasReferences) {
		throw new AIError.ValidationError("minimax-video text-to-video requires a concrete aspect ratio");
	}
	return ratio;
}

function encodeSubmitRequest(model: Model<Api>, request: VideoGenerationRequest): Record<string, unknown> {
	const prompt = request.prompt?.trim();
	if (!prompt) throw new AIError.ValidationError("minimax-video requires a prompt");
	const frames = request.frameImages ?? [];
	const references = request.inputReferences ?? [];
	if (frames.length > 0 && references.length > 0) {
		throw new AIError.ValidationError("minimax-video cannot mix first/last-frame images with reference inputs");
	}
	const duration = request.duration ?? MINIMAX_DEFAULT_DURATION;
	if (!Number.isInteger(duration) || duration < 4 || duration > 15) {
		throw new AIError.ValidationError("minimax-video duration must be an integer between 4 and 15 seconds");
	}
	const content: Array<Record<string, unknown>> = [{ type: "text", text: prompt }];
	for (const frame of frames) {
		content.push({
			type: "image_url",
			image_url: { url: frame.imageUrl.url },
			role: frame.frameType,
		});
	}
	for (const reference of references) {
		switch (reference.type) {
			case "image_url":
				content.push({
					type: "image_url",
					image_url: { url: reference.imageUrl.url },
					role: "reference_image",
				});
				break;
			case "video_url":
				content.push({
					type: "video_url",
					video_url: { url: reference.videoUrl.url },
					role: "reference_video",
				});
				break;
			case "audio_url":
				content.push({
					type: "audio_url",
					audio_url: { url: reference.audioUrl.url },
					role: "reference_audio",
				});
				break;
		}
	}
	return {
		model: model.requestModelId ?? model.id,
		content,
		resolution: resolutionFor(request.resolution),
		duration,
		ratio: ratioFor(request, frames.length > 0, references.length > 0),
		...(request.generateAudio !== undefined ? { generate_audio: request.generateAudio } : {}),
	};
}

async function minimaxError(response: Response, model: Model<Api>): Promise<VideoApiError> {
	const { detail, code } = await readOpenAIErrorEnvelope(response);
	return new VideoApiError(
		`${model.provider}/${model.id} video API error (${response.status}): ${detail || response.statusText}`,
		response.status,
		{ headers: response.headers, code },
	);
}

async function authenticatedFetch(
	model: Model<Api>,
	path: string,
	options: VideoOptions,
	init?: Omit<RequestInit, "signal">,
): Promise<Response> {
	const fetchImpl = options.fetch ?? fetch;
	return withAuth(
		options.apiKey,
		async key => {
			const response = await fetchImpl(`${minimaxBaseUrl(model)}${path}`, {
				...init,
				headers: { Authorization: `Bearer ${key}`, Accept: "application/json", ...init?.headers },
				signal: options.signal,
			});
			if (!response.ok) throw await minimaxError(response, model);
			return response;
		},
		{ signal: options.signal },
	);
}

async function parseJson(response: Response, label: string, provider: string): Promise<unknown> {
	try {
		return await response.json();
	} catch (cause) {
		throw new AIError.ProviderResponseError(`${label} returned malformed JSON`, {
			provider,
			kind: "envelope",
			cause,
		});
	}
}

/** Submit a MiniMax H3 video generation task (V2 multimodal endpoint). */
export async function submitMinimaxVideo(
	model: Model<Api>,
	request: VideoGenerationRequest,
	options: VideoOptions,
): Promise<VideoJob> {
	const response = await authenticatedFetch(model, "/v2/video_generation", options, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(encodeSubmitRequest(model, request)),
	});
	const body = await parseJson(response, `${model.provider}/${model.id} video API`, model.provider);
	const parsed = submitResponseSchema(body);
	if (parsed instanceof type.errors) {
		throw new AIError.ProviderResponseError(
			`${model.provider}/${model.id} video response is malformed: ${parsed.summary}`,
			{ provider: model.provider, kind: "envelope" },
		);
	}
	return { id: parsed.task_id, status: "queued" };
}

function mapStatus(status: "queued" | "running" | "succeeded" | "failed" | "cancelled"): VideoJobStatus {
	switch (status) {
		case "queued":
			return "queued";
		case "running":
			return "processing";
		case "succeeded":
			return "completed";
		case "failed":
			return "failed";
		case "cancelled":
			return "cancelled";
	}
}

function decodeUsage(model: Model<Api>, raw: unknown): Usage | undefined {
	if (!raw || typeof raw !== "object") return undefined;
	const taskUsage = raw as { prompt_tokens?: unknown; completion_tokens?: unknown; total_tokens?: unknown };
	const input = typeof taskUsage.prompt_tokens === "number" ? taskUsage.prompt_tokens : 0;
	const output = typeof taskUsage.completion_tokens === "number" ? taskUsage.completion_tokens : 0;
	const total = typeof taskUsage.total_tokens === "number" ? taskUsage.total_tokens : input + output;
	if (input === 0 && output === 0 && total === 0) return undefined;
	const usage: Usage = {
		input,
		output,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: total,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
	calculateCost(model, usage);
	return usage;
}

function decodeTask(task: MinimaxTask, model: Model<Api>): VideoJob {
	const url = task.content?.url;
	const error = task.error?.message ?? task.error?.code;
	const usage = decodeUsage(model, task.usage);
	return {
		id: task.id,
		status: mapStatus(task.status),
		...(url ? { contentUrls: [url] } : {}),
		...(error ? { error } : {}),
		...(usage ? { usage } : {}),
	};
}

/** Poll a MiniMax video task. */
export async function pollMinimaxVideo(model: Model<Api>, jobId: string, options: VideoOptions): Promise<VideoJob> {
	const response = await authenticatedFetch(model, `/v2/query/video_generation/${encodeURIComponent(jobId)}`, options);
	const body = await parseJson(response, `${model.provider}/${model.id} video query`, model.provider);
	const wrapped = taskWrapperSchema(body);
	if (!(wrapped instanceof type.errors)) return decodeTask(wrapped.task, model);
	const flat = taskSchema(body);
	if (flat instanceof type.errors) {
		throw new AIError.ProviderResponseError(
			`${model.provider}/${model.id} video query response is malformed: ${flat.summary}`,
			{ provider: model.provider, kind: "envelope" },
		);
	}
	return decodeTask(flat, model);
}

/** Download a completed MiniMax video from the CDN URL in its task result. */
export async function downloadMinimaxVideo(
	model: Model<Api>,
	jobId: string,
	options: VideoOptions,
): Promise<VideoContent> {
	const job = await pollMinimaxVideo(model, jobId, options);
	const url = job.contentUrls?.[0];
	if (!url) {
		throw new AIError.ProviderResponseError(`${model.provider}/${model.id} video task has no output URL yet`, {
			provider: model.provider,
			kind: "envelope",
		});
	}
	const fetchImpl: FetchImpl = options.fetch ?? fetch;
	const response = await fetchImpl(url, { signal: options.signal });
	if (!response.ok) {
		throw new VideoApiError(
			`${model.provider}/${model.id} video download failed (${response.status})`,
			response.status,
			{ headers: response.headers },
		);
	}
	if (!response.body) {
		throw new AIError.ProviderResponseError(`${model.provider}/${model.id} video content response has no body`, {
			provider: model.provider,
			kind: "envelope",
		});
	}
	const contentLengthHeader = response.headers.get("content-length");
	const contentLength = contentLengthHeader === null ? undefined : Number(contentLengthHeader);
	return {
		body: response.body,
		contentType: response.headers.get("content-type") ?? "video/mp4",
		...(contentLength !== undefined && Number.isSafeInteger(contentLength) && contentLength >= 0
			? { contentLength }
			: {}),
	};
}
