import { calculateCost } from "@linxiraos/pi-catalog/models";
import type { Api, Model, Usage } from "@linxiraos/pi-catalog/types";
import { isRecord, USER_AGENT } from "@linxiraos/pi-utils";
import { type } from "@linxiraos/zeta-schema";
import { withAuth } from "../auth-retry";
import * as AIError from "../error";
import { SpeechApiError } from "./transport";
import {
	SPEECH_FORMAT_MIME_TYPES,
	type SpeechFormat,
	type SpeechOptions,
	type SpeechRequest,
	type SpeechResult,
} from "./types";

const MINIMAX_SPEECH_TIMEOUT_MS = 120_000;
const MINIMAX_MAX_TEXT_LENGTH = 10_000;
export const DEFAULT_MINIMAX_VOICE = "English_expressive_narrator";
export const MINIMAX_SPEECH_FORMATS: readonly SpeechFormat[] = ["mp3", "wav", "pcm", "flac", "opus"];

const LANGUAGE_BOOST: Readonly<Record<string, string>> = {
	en: "English",
	"en-us": "English",
	"en-gb": "English",
	zh: "Chinese",
	"zh-cn": "Chinese",
	"zh-hans": "Chinese",
	"zh-tw": "Chinese,Yue",
	"zh-hk": "Chinese,Yue",
	yue: "Chinese,Yue",
	ja: "Japanese",
	"ja-jp": "Japanese",
	ko: "Korean",
	"ko-kr": "Korean",
	es: "Spanish",
	fr: "French",
	de: "German",
	it: "Italian",
	pt: "Portuguese",
	ru: "Russian",
	ar: "Arabic",
	hi: "Hindi",
	th: "Thai",
	vi: "Vietnamese",
	id: "Indonesian",
};

const minimaxSpeechResponseSchema = type({
	"data?": type({
		"audio?": "string",
		"status?": "number",
	}),
	"base_resp?": type({
		"status_code?": "number",
		"status_msg?": "string",
	}),
	"extra_info?": type({
		"audio_size?": "number",
	}),
});

function minimaxStatus(statusCode: number): number {
	switch (statusCode) {
		case 1002:
			return 429;
		case 1004:
		case 2049:
			return 401;
		case 1008:
			return 402;
		case 2013:
			return 400;
		default:
			return 502;
	}
}

function languageBoost(language: string | undefined): string | undefined {
	if (!language) return undefined;
	const key = language.trim().toLowerCase();
	if (LANGUAGE_BOOST[key]) return LANGUAGE_BOOST[key];
	return key === "auto" ? "auto" : undefined;
}

async function minimaxErrorDetail(response: Response): Promise<string> {
	const text = await response.text();
	try {
		const parsed: unknown = JSON.parse(text);
		if (isRecord(parsed)) {
			const base = parsed.base_resp;
			if (isRecord(base) && typeof base.status_msg === "string" && base.status_msg) return base.status_msg;
			if (typeof parsed.message === "string" && parsed.message) return parsed.message;
			if (isRecord(parsed.error) && typeof parsed.error.message === "string") return parsed.error.message;
		}
	} catch {}
	return text.slice(0, 300);
}

export async function synthesizeMinimaxSpeech(
	model: Model<Api>,
	request: SpeechRequest,
	options: SpeechOptions,
): Promise<SpeechResult> {
	if (request.text.length > MINIMAX_MAX_TEXT_LENGTH) {
		throw new AIError.ValidationError(`minimax-speech input exceeds the ${MINIMAX_MAX_TEXT_LENGTH}-character limit`);
	}
	if (!MINIMAX_SPEECH_FORMATS.includes(request.format)) {
		throw new AIError.ValidationError(
			`minimax-speech does not support ${request.format} output; use ${MINIMAX_SPEECH_FORMATS.join(", ")}`,
		);
	}
	if (request.instructions !== undefined)
		throw new AIError.ValidationError("minimax-speech does not support instructions");
	const speed = request.speed ?? 1;
	if (speed < 0.5 || speed > 2) {
		throw new AIError.ValidationError("minimax-speech speed must be between 0.5 and 2");
	}
	const sampleRate = request.sampleRate ?? 32_000;
	const bitrate = request.bitRate ?? 128_000;
	const language = languageBoost(request.language);
	const payload: Record<string, unknown> = {
		model: model.requestModelId ?? model.id,
		text: request.text,
		stream: false,
		output_format: "hex",
		voice_setting: {
			voice_id: request.voice ?? model.voice ?? DEFAULT_MINIMAX_VOICE,
			...(request.speed !== undefined ? { speed } : {}),
		},
		audio_setting: {
			sample_rate: sampleRate,
			bitrate,
			format: request.format,
			channel: 1,
		},
		...(language !== undefined ? { language_boost: language } : {}),
	};
	const timeoutSignal = AbortSignal.timeout(MINIMAX_SPEECH_TIMEOUT_MS);
	const signal = options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal;
	const fetchImpl = options.fetch ?? fetch;
	const label = `${model.provider}/${model.id}`;
	const { audio, reportedBytes } = await withAuth(
		options.apiKey,
		async key => {
			const configuredHeaders = model.resolveHeaders ? await model.resolveHeaders(signal) : model.headers;
			const response = await fetchImpl(`${model.baseUrl.replace(/\/+$/, "")}/v1/t2a_v2`, {
				method: "POST",
				headers: {
					...configuredHeaders,
					Authorization: `Bearer ${key}`,
					"Content-Type": "application/json",
					"User-Agent": USER_AGENT,
				},
				body: JSON.stringify(payload),
				signal,
			});
			if (!response.ok) {
				throw new SpeechApiError(
					`${label} speech API failed (${response.status}): ${await minimaxErrorDetail(response)}`,
					response.status,
					{
						headers: response.headers,
					},
				);
			}
			let body: unknown;
			try {
				body = await response.json();
			} catch (cause) {
				throw new AIError.ProviderResponseError("MiniMax speech API returned malformed JSON", {
					provider: model.provider,
					kind: "envelope",
					cause,
				});
			}
			const parsed = minimaxSpeechResponseSchema(body);
			if (parsed instanceof type.errors) {
				throw new AIError.ProviderResponseError(`MiniMax speech response is malformed: ${parsed.summary}`, {
					provider: model.provider,
					kind: "envelope",
				});
			}
			const statusCode = parsed.base_resp?.status_code ?? 0;
			if (statusCode !== 0) {
				throw new SpeechApiError(
					`${label} speech API failed (${statusCode}): ${parsed.base_resp?.status_msg ?? "unknown error"}`,
					minimaxStatus(statusCode),
					{ headers: response.headers },
				);
			}
			const hex = parsed.data?.audio;
			if (typeof hex !== "string" || hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
				throw new AIError.ProviderResponseError("MiniMax speech response contained no audio", {
					provider: model.provider,
					kind: "envelope",
				});
			}
			const extra = parsed.extra_info;
			const reportedBytes =
				extra !== undefined && typeof extra.audio_size === "number" ? extra.audio_size : undefined;
			return { audio: new Uint8Array(Buffer.from(hex, "hex")), reportedBytes };
		},
		{ signal },
	);
	if (reportedBytes !== undefined && reportedBytes !== audio.length) {
		throw new AIError.ProviderResponseError(
			`MiniMax speech audio size mismatch: reported ${reportedBytes}, decoded ${audio.length}`,
			{ provider: model.provider, kind: "envelope" },
		);
	}
	const usage: Usage = {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 0,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
	calculateCost(model, usage);
	return { audio, mimeType: SPEECH_FORMAT_MIME_TYPES[request.format], usage };
}
