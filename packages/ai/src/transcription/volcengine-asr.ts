import type { Api, Model } from "@linxiraos/pi-catalog/types";
import { isRecord } from "@linxiraos/pi-utils";
import { withAuth } from "../auth-retry";
import * as AIError from "../error";
import {
	decodeTranscriptionUsage,
	type TranscriptionOptions,
	transcriptionResponseError,
} from "./openai-transcriptions";
import type { TranscriptionRequest, TranscriptionResult } from "./types";

const DEFAULT_ENDPOINT = "https://openspeech.bytedance.com/api/v3/auc/bigmodel/recognize/flash";
const DEFAULT_RESOURCE = "volc.bigasr.auc_turbo";
const SILENCE_CODE = 20000003;

function languageCode(language: string | undefined): string | undefined {
	const base = (language ?? "").trim().toLowerCase().replaceAll("_", "-").split("-")[0] ?? "";
	if (!base || base === "zh") return undefined;
	const codes: Record<string, string> = {
		en: "en-US",
		ja: "ja-JP",
		id: "id-ID",
		es: "es-MX",
		pt: "pt-BR",
		de: "de-DE",
		fr: "fr-FR",
		ko: "ko-KR",
		fil: "fil-PH",
		tl: "fil-PH",
		ms: "ms-MY",
		th: "th-TH",
		ar: "ar-SA",
		it: "it-IT",
		bn: "bn-BD",
		el: "el-GR",
		nl: "nl-NL",
		ru: "ru-RU",
		tr: "tr-TR",
		vi: "vi-VN",
		pl: "pl-PL",
		ro: "ro-RO",
		ne: "ne-NP",
		uk: "uk-UA",
		yue: "yue-CN",
	};
	return codes[base];
}

function authHeaders(apiKey: string): Record<string, string> {
	const raw = apiKey.trim();
	const separator = raw.indexOf(":");
	if (separator > 0 && separator < raw.length - 1) {
		return {
			"X-Api-App-Key": raw.slice(0, separator).trim(),
			"X-Api-Access-Key": raw.slice(separator + 1).trim(),
		};
	}
	if (raw.startsWith("{")) {
		let parsed: unknown;
		try {
			parsed = JSON.parse(raw);
		} catch {
			throw new AIError.ConfigurationError("volcengine-asr credentials JSON is malformed");
		}
		if (isRecord(parsed)) {
			const appKey = typeof parsed.appId === "string" ? parsed.appId.trim() : "";
			const accessKey =
				typeof parsed.accessToken === "string"
					? parsed.accessToken.trim()
					: typeof parsed.accessKey === "string"
						? parsed.accessKey.trim()
						: "";
			if (appKey && accessKey) return { "X-Api-App-Key": appKey, "X-Api-Access-Key": accessKey };
		}
		throw new AIError.ConfigurationError("volcengine-asr credentials JSON needs appId and accessToken");
	}
	if (!raw) throw new AIError.ConfigurationError("volcengine-asr needs an API key or appId:accessToken");
	return { "X-Api-Key": raw };
}

function audioFormat(mimeType: string): { format: string; codec: string } {
	const type = mimeType.toLowerCase();
	if (type.includes("mpeg") || type.includes("mp3")) return { format: "mp3", codec: "mp3" };
	if (type.includes("ogg")) return { format: "ogg", codec: "opus" };
	return { format: "wav", codec: "raw" };
}

async function audioBytes(audio: Uint8Array | Blob): Promise<Uint8Array> {
	if (audio instanceof Uint8Array) return audio;
	return new Uint8Array(await audio.arrayBuffer());
}

function parseText(value: unknown): string {
	if (!isRecord(value)) return "";
	if (typeof value.text === "string") return value.text;
	if (Array.isArray(value)) {
		return value.map(item => (isRecord(item) && typeof item.text === "string" ? item.text : "")).join("");
	}
	return "";
}

function responseDurationMs(body: unknown): number {
	if (!isRecord(body)) return 0;
	const audioInfo = body.audio_info;
	if (isRecord(audioInfo) && typeof audioInfo.duration === "number") return audioInfo.duration;
	return 0;
}

/**
 * Volcengine Doubao flash file recognition (`recognize/flash`): the whole
 * recording in one JSON POST. Supports the new single `X-Api-Key` or the old
 * `appId:accessToken` credential pair; `model.id` names the resource id
 * (default `volc.bigasr.auc_turbo`).
 */
export async function transcribeVolcengine(
	model: Model<Api>,
	request: TranscriptionRequest,
	options: TranscriptionOptions,
): Promise<TranscriptionResult> {
	if (request.temperature !== undefined) {
		throw new AIError.ValidationError("volcengine-asr does not support temperature");
	}
	if (request.timestampGranularities?.length) {
		throw new AIError.ValidationError("volcengine-asr does not support timestamp granularities");
	}
	const bytes = await audioBytes(request.audio);
	const format = audioFormat(request.mimeType);
	const audio: Record<string, unknown> = {
		format: format.format,
		codec: format.codec,
		rate: 16000,
		bits: 16,
		channel: 1,
		data: Buffer.from(bytes).toString("base64"),
	};
	const language = languageCode(request.language);
	if (language) audio.language = language;
	const payload: Record<string, unknown> = {
		user: { uid: "zeta" },
		audio,
		request: {
			model_name: "bigmodel",
			enable_itn: true,
			enable_punc: true,
			enable_ddc: true,
			show_utterances: false,
		},
	};
	if (request.prompt?.trim()) {
		(payload.request as Record<string, unknown>).corpus = {
			context: JSON.stringify({ context_type: "dialog_ctx", context_data: [{ text: request.prompt.trim() }] }),
		};
	}
	const resource = model.id.startsWith("volc.") ? model.id : DEFAULT_RESOURCE;
	const endpoint = model.baseUrl?.trim() || DEFAULT_ENDPOINT;
	const fetchImpl = options.fetch ?? fetch;
	const response = await withAuth(
		options.apiKey,
		async key => {
			const attempt = await fetchImpl(endpoint, {
				method: "POST",
				headers: {
					...authHeaders(key),
					"X-Api-Resource-Id": resource,
					"X-Api-Request-Id": crypto.randomUUID(),
					"X-Api-Sequence": "-1",
					"Content-Type": "application/json",
					Accept: "application/json",
				},
				body: JSON.stringify(payload),
				signal: options.signal,
			});
			if (!attempt.ok) throw await transcriptionResponseError(attempt, model);
			return attempt;
		},
		{ signal: options.signal },
	);
	const statusCode = response.headers.get("X-Api-Status-Code");
	if (statusCode !== null && statusCode !== "20000000" && statusCode !== String(SILENCE_CODE)) {
		const message = response.headers.get("X-Api-Message") ?? "request failed";
		throw new AIError.ProviderResponseError(`${model.provider}/${model.id} ${statusCode}: ${message}`, {
			provider: model.provider,
			kind: "envelope",
		});
	}
	if (statusCode === String(SILENCE_CODE)) {
		const empty = decodeTranscriptionUsage(model, {});
		return { text: "", usage: empty.usage };
	}
	let body: unknown;
	try {
		body = await response.json();
	} catch {
		throw new AIError.ProviderResponseError(`${model.provider}/${model.id} transcription response is not JSON`, {
			provider: model.provider,
			kind: "envelope",
		});
	}
	const text = parseText(isRecord(body) ? body.result : undefined);
	const durationMs = responseDurationMs(body);
	const seconds = durationMs > 0 ? durationMs / 1000 : undefined;
	const decoded = decodeTranscriptionUsage(model, { seconds });
	return {
		text,
		...(seconds !== undefined ? { duration: seconds, seconds } : {}),
		usage: decoded.usage,
	};
}
