import type { Api, Model } from "@linxiraos/pi-catalog/types";
import * as AIError from "../error";
import { transcribeOpenAIChatAudio } from "./openai-chat-audio";
import { transcribeOpenAI, type TranscriptionOptions } from "./openai-transcriptions";
import { transcribeTencent } from "./tencent-asr";
import type { TranscriptionRequest, TranscriptionResult } from "./types";
import { transcribeVolcengine } from "./volcengine-asr";
import { transcribeXai } from "./xai-stt";

export * from "./openai-chat-audio";
export * from "./openai-transcriptions";
export * from "./tencent-asr";
export * from "./types";
export * from "./volcengine-asr";
export * from "./xai-stt";

/** Catalog APIs {@link transcribeAudio} serves; dictation and the gateway gate on these. */
export const TRANSCRIPTION_APIS = [
	"openai-transcriptions",
	"openai-chat-audio",
	"tencent-asr",
	"volcengine-asr",
	"xai-stt",
] as const;
export type TranscriptionApi = (typeof TRANSCRIPTION_APIS)[number];

/** Whether a catalog API transcribes audio through a cloud transport (local inference streams on-device). */
export function isTranscriptionApi(api: Api): api is TranscriptionApi {
	return TRANSCRIPTION_APIS.some(id => id === api);
}

/** Dispatch an audio transcription through the transport selected by the catalog model. */
export function transcribeAudio(
	model: Model<Api>,
	request: TranscriptionRequest,
	options: TranscriptionOptions,
): Promise<TranscriptionResult> {
	switch (model.api) {
		case "openai-transcriptions":
			return transcribeOpenAI(model, request, options);
		case "openai-chat-audio":
			return transcribeOpenAIChatAudio(model, request, options);
		case "tencent-asr":
			return transcribeTencent(model, request, options);
		case "volcengine-asr":
			return transcribeVolcengine(model, request, options);
		case "xai-stt":
			return transcribeXai(model, request, options);
		default:
			throw new AIError.ConfigurationError(`Unsupported transcription API: ${model.api}`);
	}
}
