import type { Api, Model } from "@linxiraos/pi-catalog/types";
import * as AIError from "../error";
import { downloadMinimaxVideo, pollMinimaxVideo, submitMinimaxVideo } from "./minimax-video";
import {
	downloadOpenRouterVideo,
	pollOpenRouterVideo,
	submitOpenRouterVideo,
	type VideoOptions,
} from "./openrouter-video";
import type { VideoContent, VideoGenerationRequest, VideoJob } from "./types";

export * from "./minimax-video";
export * from "./openrouter-video";
export * from "./types";

/** Catalog APIs that run asynchronous video generation jobs. */
export const VIDEO_APIS = ["openrouter-video", "minimax-video"] as const;
export type VideoApi = (typeof VIDEO_APIS)[number];

/** Whether a catalog API runs an asynchronous video generation job. */
export function isVideoApi(api: Api): api is VideoApi {
	return (VIDEO_APIS as readonly Api[]).includes(api);
}

/** Submit an asynchronous video generation job through the model's transport. */
export function submitVideo(
	model: Model<Api>,
	request: VideoGenerationRequest,
	options: VideoOptions,
): Promise<VideoJob> {
	switch (model.api) {
		case "openrouter-video":
			return submitOpenRouterVideo(model, request, options);
		case "minimax-video":
			return submitMinimaxVideo(model, request, options);
		default:
			throw new AIError.ConfigurationError(`Unsupported video API: ${model.api}`);
	}
}

/** Poll an asynchronous video generation job through the model's transport. */
export function pollVideo(model: Model<Api>, jobId: string, options: VideoOptions): Promise<VideoJob> {
	switch (model.api) {
		case "openrouter-video":
			return pollOpenRouterVideo(model, jobId, options);
		case "minimax-video":
			return pollMinimaxVideo(model, jobId, options);
		default:
			throw new AIError.ConfigurationError(`Unsupported video API: ${model.api}`);
	}
}

/** Stream generated video content through the model's transport. */
export function downloadVideo(model: Model<Api>, jobId: string, options: VideoOptions): Promise<VideoContent> {
	switch (model.api) {
		case "openrouter-video":
			return downloadOpenRouterVideo(model, jobId, options);
		case "minimax-video":
			return downloadMinimaxVideo(model, jobId, options);
		default:
			throw new AIError.ConfigurationError(`Unsupported video API: ${model.api}`);
	}
}
