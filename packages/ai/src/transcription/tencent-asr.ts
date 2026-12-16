import { createHash, createHmac } from "node:crypto";
import type { Api, Model } from "@linxiraos/pi-catalog/types";
import { type } from "@linxiraos/zeta-schema";
import { withAuth } from "../auth-retry";
import * as AIError from "../error";
import {
	decodeTranscriptionUsage,
	type TranscriptionOptions,
	transcriptionResponseError,
} from "./openai-transcriptions";
import type { TranscriptionRequest, TranscriptionResult } from "./types";

const TENCENT_ACTION = "SentenceRecognition";
const TENCENT_VERSION = "2019-06-14";
const TENCENT_HOST = "asr.tencentcloudapi.com";
const TENCENT_DEFAULT_BASE_URL = `https://${TENCENT_HOST}`;

const responseSchema = type({
	Response: type({
		"Result?": "string",
		"AudioDuration?": "number",
		"Error?": type({ "Code?": "string", "Message?": "string" }),
		"RequestId?": "string",
	}),
});

function credentials(apiKey: string): { secretId: string; secretKey: string } {
	const raw = apiKey.trim();
	if (raw.startsWith("{")) {
		let parsed: unknown;
		try {
			parsed = JSON.parse(raw);
		} catch {
			throw new AIError.ConfigurationError("tencent-asr credentials JSON is malformed");
		}
		if (
			typeof parsed === "object" &&
			parsed !== null &&
			"secretId" in parsed &&
			"secretKey" in parsed &&
			typeof parsed.secretId === "string" &&
			typeof parsed.secretKey === "string" &&
			parsed.secretId.trim() &&
			parsed.secretKey.trim()
		) {
			return { secretId: parsed.secretId.trim(), secretKey: parsed.secretKey.trim() };
		}
		throw new AIError.ConfigurationError("tencent-asr credentials JSON needs secretId and secretKey");
	}
	const separator = raw.indexOf(":");
	if (separator <= 0 || separator === raw.length - 1) {
		throw new AIError.ConfigurationError(
			"tencent-asr apiKey must be `secretId:secretKey` (or JSON {secretId, secretKey})",
		);
	}
	const secretId = raw.slice(0, separator).trim();
	const secretKey = raw.slice(separator + 1).trim();
	if (!secretId || !secretKey) {
		throw new AIError.ConfigurationError(
			"tencent-asr apiKey must be `secretId:secretKey` (or JSON {secretId, secretKey})",
		);
	}
	return { secretId, secretKey };
}

function engineFor(model: Model<Api>, language: string | undefined): string {
	if (/^(?:8k|16k)_/i.test(model.id)) return model.id;
	switch ((language ?? "").toLowerCase()) {
		case "en":
			return "16k_en";
		case "yue":
			return "16k_yue";
		case "ja":
			return "16k_ja";
		case "ko":
			return "16k_ko";
		case "zh":
		case "":
			return "16k_zh";
		default:
			return "16k_zh-PY";
	}
}

function audioFormat(mimeType: string): string {
	const type = mimeType.toLowerCase();
	if (type.includes("mpeg") || type.includes("mp3")) return "mp3";
	if (type.includes("ogg")) return "ogg-opus";
	if (type.includes("wav")) return "wav";
	return "wav";
}

async function audioBytes(audio: Uint8Array | Blob): Promise<Uint8Array> {
	if (audio instanceof Uint8Array) return audio;
	return new Uint8Array(await audio.arrayBuffer());
}

function sha256Hex(text: string): string {
	return createHash("sha256").update(text, "utf8").digest("hex");
}

function hmac(key: string | Buffer, text: string): Buffer {
	return createHmac("sha256", key).update(text, "utf8").digest();
}

function tc3Authorization(
	secretId: string,
	secretKey: string,
	host: string,
	contentType: string,
	body: string,
	timestamp: number,
): string {
	const date = new Date(timestamp * 1000).toISOString().slice(0, 10);
	const payloadHash = sha256Hex(body);
	const canonicalHeaders = `content-type:${contentType}\nhost:${host}\n`;
	const signedHeaders = "content-type;host";
	const canonicalRequest = `POST\n/\n\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`;
	const credentialScope = `${date}/asr/tc3_request`;
	const stringToSign = `TC3-HMAC-SHA256\n${timestamp}\n${credentialScope}\n${sha256Hex(canonicalRequest)}`;
	const secretDate = hmac(`TC3${secretKey}`, date);
	const secretService = hmac(secretDate, "asr");
	const secretSigning = hmac(secretService, "tc3_request");
	const signature = hmac(secretSigning, stringToSign).toString("hex");
	return `TC3-HMAC-SHA256 Credential=${secretId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
}

/**
 * Tencent Cloud ASR `SentenceRecognition` (API 2019-06-14): one POST with the
 * whole recording, signed by TC3-HMAC-SHA256. `apiKey` carries
 * `secretId:secretKey`; the model id may be a Tencent engine name (e.g.
 * `16k_zh`) or any label with the language mapped to an engine.
 */
export async function transcribeTencent(
	model: Model<Api>,
	request: TranscriptionRequest,
	options: TranscriptionOptions,
): Promise<TranscriptionResult> {
	if (request.prompt !== undefined) throw new AIError.ValidationError("tencent-asr does not support prompt");
	if (request.temperature !== undefined) throw new AIError.ValidationError("tencent-asr does not support temperature");
	if (request.timestampGranularities?.length) {
		throw new AIError.ValidationError("tencent-asr does not support timestamp granularities");
	}
	const bytes = await audioBytes(request.audio);
	const format = audioFormat(request.mimeType);
	const body = JSON.stringify({
		Action: TENCENT_ACTION,
		Version: TENCENT_VERSION,
		EngSerViceType: engineFor(model, request.language),
		SourceType: 1,
		VoiceFormat: format,
		Data: Buffer.from(bytes).toString("base64"),
		DataLen: bytes.byteLength,
		SubServiceType: 2,
		ProjectId: 0,
		WordInfo: 0,
	});
	const baseUrl = model.baseUrl?.trim() || TENCENT_DEFAULT_BASE_URL;
	const url = new URL(baseUrl);
	const host = url.host;
	const requestUrl = `${url.origin}${url.pathname === "/" ? "" : url.pathname}`;
	const contentType = "application/json; charset=utf-8";
	const fetchImpl = options.fetch ?? fetch;
	const response = await withAuth(
		options.apiKey,
		async key => {
			const { secretId, secretKey } = credentials(key);
			const timestamp = Math.floor(Date.now() / 1000);
			const authorization = tc3Authorization(secretId, secretKey, host, contentType, body, timestamp);
			const attempt = await fetchImpl(requestUrl, {
				method: "POST",
				headers: {
					Host: host,
					"Content-Type": contentType,
					"X-TC-Action": TENCENT_ACTION,
					"X-TC-Version": TENCENT_VERSION,
					"X-TC-Timestamp": String(timestamp),
					Authorization: authorization,
				},
				body,
				signal: options.signal,
			});
			if (!attempt.ok) throw await transcriptionResponseError(attempt, model);
			return attempt;
		},
		{ signal: options.signal },
	);
	const bodyValue: unknown = await response.json();
	const parsed = responseSchema(bodyValue);
	if (parsed instanceof type.errors) {
		throw new AIError.ProviderResponseError(
			`${model.provider}/${model.id} transcription response is malformed: ${parsed.summary}`,
			{ provider: model.provider, kind: "envelope" },
		);
	}
	if (parsed.Response.Error) {
		const code = parsed.Response.Error.Code ?? "tencent-asr";
		const message = parsed.Response.Error.Message ?? "request failed";
		throw new AIError.ProviderResponseError(`${model.provider}/${model.id} ${code}: ${message}`, {
			provider: model.provider,
			kind: "envelope",
		});
	}
	const text = parsed.Response.Result ?? "";
	const durationMs = parsed.Response.AudioDuration ?? 0;
	const seconds = durationMs > 0 ? durationMs / 1000 : undefined;
	const decoded = decodeTranscriptionUsage(model, { seconds });
	return {
		text,
		...(seconds !== undefined ? { duration: seconds, seconds } : {}),
		usage: decoded.usage,
	};
}
