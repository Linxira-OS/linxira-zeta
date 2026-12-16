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

const responseSchema = type({
	choices: "object[]",
	"usage?": "object",
});

interface AudioAnnotation {
	readonly type?: unknown;
	readonly language?: unknown;
}

function firstChoiceMessage(body: unknown): Record<string, unknown> | undefined {
	if (typeof body !== "object" || body === null || !Array.isArray((body as { choices?: unknown }).choices)) {
		return undefined;
	}
	const choices = (body as { choices: unknown[] }).choices;
	const first = choices[0];
	if (typeof first !== "object" || first === null) return undefined;
	const message = (first as { message?: unknown }).message;
	return typeof message === "object" && message !== null ? (message as Record<string, unknown>) : undefined;
}

function messageText(message: Record<string, unknown>): string | undefined {
	const content = message.content;
	if (typeof content === "string") return content;
	return undefined;
}

function detectedLanguage(message: Record<string, unknown>): string | undefined {
	const annotations = message.annotations;
	if (!Array.isArray(annotations)) return undefined;
	for (const raw of annotations) {
		if (typeof raw !== "object" || raw === null) continue;
		const annotation = raw as AudioAnnotation;
		if (annotation.type === "audio_info" && typeof annotation.language === "string" && annotation.language.trim()) {
			return annotation.language;
		}
	}
	return undefined;
}

async function audioBytes(audio: Uint8Array | Blob): Promise<Uint8Array> {
	if (audio instanceof Uint8Array) return audio;
	return new Uint8Array(await audio.arrayBuffer());
}

/**
 * Transcribe through an OpenAI-compatible chat-completions endpoint that
 * accepts an `input_audio` content part (Qwen3-ASR-Flash, Xiaomi MiMo ASR).
 * The transcript is the first choice's message content; `asr_options.language`
 * carries the caller's hint when one is configured.
 */
export async function transcribeOpenAIChatAudio(
	model: Model<Api>,
	request: TranscriptionRequest,
	options: TranscriptionOptions,
): Promise<TranscriptionResult> {
	const bytes = await audioBytes(request.audio);
	const encoded = Buffer.from(bytes).toString("base64");
	const data = `data:${request.mimeType || "audio/wav"};base64,${encoded}`;
	const messages: Array<Record<string, unknown>> = [];
	if (request.prompt?.trim()) messages.push({ role: "system", content: request.prompt });
	messages.push({
		role: "user",
		content: [{ type: "input_audio", input_audio: { data } }],
	});
	const payload: Record<string, unknown> = { model: model.id, messages };
	if (request.language?.trim()) payload.asr_options = { language: request.language.trim() };

	const fetchImpl = options.fetch ?? fetch;
	const response = await withAuth(
		options.apiKey,
		async key => {
			const headers: Record<string, string> = {
				"Content-Type": "application/json",
				Accept: "application/json",
			};
			// Xiaomi's OpenAI-compatible examples authenticate with `api-key`;
			// Qwen/DashScope and other compatible chat-audio hosts use Bearer.
			if (model.provider === "xiaomi" || model.provider.startsWith("xiaomi-")) headers["api-key"] = key;
			else headers.Authorization = `Bearer ${key}`;
			const attempt = await fetchImpl(`${model.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
				method: "POST",
				headers,
				body: JSON.stringify(payload),
				signal: options.signal,
			});
			if (!attempt.ok) throw await transcriptionResponseError(attempt, model);
			return attempt;
		},
		{ signal: options.signal },
	);

	const body: unknown = await response.json();
	const parsed = responseSchema(body);
	if (parsed instanceof type.errors) {
		throw new AIError.ProviderResponseError(
			`${model.provider}/${model.id} transcription response is malformed: ${parsed.summary}`,
			{ provider: model.provider, kind: "envelope" },
		);
	}
	const message = firstChoiceMessage(body);
	const text = message ? messageText(message) : undefined;
	if (!message || text === undefined) {
		throw new AIError.ProviderResponseError(
			`${model.provider}/${model.id} transcription response has no choices[0].message.content`,
			{ provider: model.provider, kind: "envelope" },
		);
	}
	const usage = (body as { usage?: unknown }).usage;
	const decoded = decodeTranscriptionUsage(model, usage);
	const language = detectedLanguage(message);
	return {
		text,
		...(language !== undefined ? { language } : {}),
		...(decoded.seconds !== undefined ? { duration: decoded.seconds, seconds: decoded.seconds } : {}),
		usage: decoded.usage,
	};
}
