import type { Context, Message, Model, TextContent } from "@linxiraos/pi-ai";
import { decodeDataUri } from "@linxiraos/pi-ai/providers/openai-data-uri";
import { getOpenAIResponsesHistoryItems } from "@linxiraos/pi-ai/utils";
import { resolveDecodedAudioBudget } from "@linxiraos/pi-catalog/compat/request-size";
import { isRecord } from "@linxiraos/pi-utils";
import { isBlobRef } from "./blob-store";

/** Sample rate the Responses wire assumes for headerless `audio/pcm` without one. */
const DEFAULT_PCM_SAMPLE_RATE = 16_000;
/** 3 KiB of decoded header bytes — past leading `LIST`/`bext` chunks in WAV or `ftyp`+`moov/mvhd` in faststart M4A. */
const HEADER_BASE64_CHARS = 4096;
/** Maximum single-recording duration accepted by the OpenAI Responses API (20 minutes). */
const MAX_AUDIO_DURATION_SEC = 20 * 60;
/** Default {@link steppedExcess} step: a quarter of the budget. */
export const DEFAULT_EVICTION_STEP_PERCENT = 25;

type AudioOmissionReason = "limit" | "oversize";

type RecordingSite = { kind: "block"; blockIndex: number } | { kind: "replay"; itemIndex: number; partIndex: number };

interface Recording {
	messageIndex: number;
	site: RecordingSite;
	bytes: number;
	/** Charged from an upper-bound estimate, not a probed/header length: never judged `oversize`. */
	estimated: boolean;
	durationSec?: number;
	sourcePath?: string;
}

function formatAudioOmission(
	reason: AudioOmissionReason,
	durationSec: number | undefined,
	sourcePath: string | undefined,
): string {
	const why = reason === "oversize" ? "recording exceeds the provider audio limit" : "provider audio limit";
	let text = `[audio omitted: ${why}`;
	if (durationSec !== undefined && Number.isFinite(durationSec) && durationSec > 0) {
		text += `; ${durationSec >= 1 ? `${Math.round(durationSec)}s` : "<1s"}`;
	}
	if (sourcePath) text += `; source: ${sourcePath}`;
	return `${text}]`;
}

/** A RIFF/WAVE layout: where the `data` chunk starts and how many bytes of audio it declares. */
interface WavLayout {
	byteRate: number;
	dataOffset: number;
	dataSize: number;
}

/**
 * Walk a WAV file's RIFF chunks, `JUNK`/`LIST`/`bext` before `fmt ` included, up to the `data` chunk. `bytes` may be a
 * prefix of the file. `undefined` when it is not RIFF/WAVE or holds no `fmt ` chunk.
 */
function readWavLayout(bytes: Uint8Array): WavLayout | undefined {
	if (bytes.byteLength < 12) return undefined;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (
		view.getUint32(0, false) !== 0x52494646 || // "RIFF"
		view.getUint32(8, false) !== 0x57415645 // "WAVE"
	) {
		return undefined;
	}
	let layout: WavLayout | undefined;
	let offset = 12;
	while (offset + 8 <= bytes.byteLength) {
		const chunkId = view.getUint32(offset, false);
		const chunkSize = view.getUint32(offset + 4, true);
		const payloadStart = offset + 8;
		if (chunkId === 0x666d7420 && chunkSize >= 16 && payloadStart + 16 <= bytes.byteLength) {
			layout = {
				byteRate: view.getUint32(payloadStart + 8, true),
				dataOffset: -1,
				dataSize: 0,
			};
		} else if (chunkId === 0x64617461) {
			if (layout) {
				layout.dataOffset = payloadStart;
				layout.dataSize = chunkSize;
			}
			break;
		}
		offset = payloadStart + chunkSize + (chunkSize & 1);
	}
	return layout;
}

/**
 * Length of an MP4/M4A from the movie header (`mvhd`) in its leading `bytes`, or undefined when they are not MP4, hold
 * no movie header (it can trail the media) or leave the length open, as fragmented files do.
 */
function readMp4DurationSeconds(bytes: Uint8Array): number | undefined {
	const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (buffer.toString("latin1", 4, 8) !== "ftyp") return undefined;
	const box = buffer.indexOf("mvhd", 8, "latin1");
	if (box < 0 || box + 5 > buffer.byteLength) return undefined;
	const version = buffer[box + 4];
	if (version !== 0 && version !== 1) return undefined;
	// Version 1 widens the two timestamps before the timescale, and the duration after it, to 64 bits.
	const wide = version === 1;
	if (box + (wide ? 36 : 24) > buffer.byteLength) return undefined;
	const timescale = buffer.readUInt32BE(box + (wide ? 24 : 16));
	if (timescale <= 0) return undefined;
	if (wide) {
		const raw = buffer.readBigUInt64BE(box + 28);
		return raw > 0n && raw !== 0xffffffffffffffffn ? Number(raw) / timescale : undefined;
	}
	const duration = buffer.readUInt32BE(box + 20);
	return duration > 0 && duration !== 0xffffffff ? duration / timescale : undefined;
}

function payloadSeconds(
	base64: string,
	mimeType: string,
	pcmSampleRate: number | undefined,
): { seconds: number; estimated: boolean } {
	const bytes = Math.floor((base64.length * 3) / 4);
	if (mimeType.split(";")[0]!.trim().toLowerCase() === "audio/pcm") {
		return { seconds: bytes / (2 * (pcmSampleRate ?? DEFAULT_PCM_SAMPLE_RATE)), estimated: false };
	}
	const header = Buffer.from(base64.slice(0, HEADER_BASE64_CHARS), "base64");
	const wav = readWavLayout(header);
	if (wav && wav.byteRate > 0) {
		const available = wav.dataOffset < 0 ? bytes : bytes - wav.dataOffset;
		const dataBytes = wav.dataSize > 0 ? Math.min(wav.dataSize, available) : available;
		return { seconds: Math.max(0, dataBytes) / wav.byteRate, estimated: false };
	}
	const mp4Seconds = readMp4DurationSeconds(header);
	if (mp4Seconds !== undefined) return { seconds: mp4Seconds, estimated: false };
	return { seconds: MAX_AUDIO_DURATION_SEC, estimated: true };
}

/** Inline audio carried by a replayed native Responses `input_audio` part, in either wire shape. */
function replayAudioPayload(part: Record<string, unknown>):
	| {
			data: string;
			mimeType: string;
			sampleRate?: number;
	  }
	| undefined {
	if (part.type !== "input_audio") return undefined;
	const audioUrl = part.audio_url;
	if (typeof audioUrl === "string") {
		const decoded = decodeDataUri(audioUrl);
		if (decoded) {
			const format = isRecord(part.format) ? part.format : undefined;
			const sampleRate = typeof format?.sample_rate === "number" ? format.sample_rate : undefined;
			return { data: decoded.data, mimeType: decoded.mimeType, sampleRate };
		}
	}
	const input = isRecord(part.input_audio) ? part.input_audio : undefined;
	if (!input || typeof input.data !== "string") return undefined;
	const format = typeof input.format === "string" ? input.format.trim().toLowerCase() : "";
	const mimeType = format === "wav" ? "audio/wav" : format === "pcm" ? "audio/pcm" : "audio/mpeg";
	if (input.data.startsWith("data:")) {
		const decoded = decodeDataUri(input.data);
		if (!decoded) return undefined;
		const sampleRate = typeof input.sample_rate === "number" ? input.sample_rate : undefined;
		return { data: decoded.data, mimeType: decoded.mimeType, sampleRate };
	}
	const sampleRate = typeof input.sample_rate === "number" ? input.sample_rate : undefined;
	return { data: input.data, mimeType, sampleRate };
}

function collectRecordings(
	context: Context,
	model: Model,
	bytesPerSecond: number,
): { recordings: Recording[]; total: number } {
	const recordings: Recording[] = [];
	let total = 0;
	const add = (
		messageIndex: number,
		site: RecordingSite,
		length: { seconds: number; estimated: boolean },
		durationSec: number | undefined,
		sourcePath?: string,
	) => {
		const bytes = Math.ceil(length.seconds * bytesPerSecond);
		total += bytes;
		recordings.push({ messageIndex, site, bytes, estimated: length.estimated, durationSec, sourcePath });
	};

	for (let messageIndex = 0; messageIndex < context.messages.length; messageIndex++) {
		const message = context.messages[messageIndex]!;
		if (message.role === "assistant") continue;
		const replayItems =
			message.role === "user" || message.role === "developer"
				? getOpenAIResponsesHistoryItems(message.providerPayload, model.provider)
				: undefined;
		if (replayItems) {
			for (let itemIndex = 0; itemIndex < replayItems.length; itemIndex++) {
				const item = replayItems[itemIndex]!;
				if (!Array.isArray(item.content)) continue;
				for (let partIndex = 0; partIndex < item.content.length; partIndex++) {
					const part: unknown = item.content[partIndex];
					if (!isRecord(part)) continue;
					const audio = replayAudioPayload(part);
					if (!audio) continue;
					const length = payloadSeconds(audio.data, audio.mimeType, audio.sampleRate);
					add(
						messageIndex,
						{ kind: "replay", itemIndex, partIndex },
						length,
						length.estimated ? undefined : length.seconds,
					);
				}
			}
			continue;
		}
		if (!Array.isArray(message.content)) continue;
		for (let blockIndex = 0; blockIndex < message.content.length; blockIndex++) {
			const block = message.content[blockIndex]!;
			if (block.type !== "audio" || block.data.length === 0 || isBlobRef(block.data)) continue;
			const probed = block.durationSec;
			const length =
				probed !== undefined && Number.isFinite(probed) && probed > 0
					? { seconds: probed, estimated: false }
					: payloadSeconds(block.data, block.mimeType, block.format?.sampleRate);
			add(
				messageIndex,
				{ kind: "block", blockIndex },
				length,
				length.estimated ? undefined : length.seconds,
				block.sourcePath,
			);
		}
	}
	return { recordings, total };
}

/**
 * How much to evict for an `excess` over `budget`: rounded up to steps of `stepPercent` of the budget. The clamp drops
 * the oldest recordings, so while new audio adds less than a step the same prefix stays dropped and every request
 * extends the previous one; the sent prefix moves once per step instead of once per recording. `0` evicts exactly the
 * excess.
 */
export function steppedExcess(excess: number, budget: number, stepPercent = DEFAULT_EVICTION_STEP_PERCENT): number {
	const step = Math.max(1, Math.floor((budget * Math.max(0, stepPercent)) / 100));
	return Math.ceil(excess / step) * step;
}

function chooseEvictions(
	recordings: readonly Recording[],
	budget: number,
	evictionStepPercent: number,
): Array<AudioOmissionReason | undefined> {
	const reasons: Array<AudioOmissionReason | undefined> = [];
	let kept = 0;
	let newestIndex = -1;
	for (let i = 0; i < recordings.length; i++) {
		const recording = recordings[i]!;
		if (!recording.estimated && recording.bytes > budget) {
			reasons[i] = "oversize";
		} else {
			kept += recording.bytes;
			newestIndex = i;
		}
	}
	if (kept <= budget) return reasons;
	const target = Math.max(0, kept - steppedExcess(kept - budget, budget, evictionStepPercent));
	// One eviction step in bytes (smallest non-zero excess rounds up to one step).
	const step = steppedExcess(1, budget, evictionStepPercent);
	for (let i = 0; i < recordings.length; i++) {
		if (i === newestIndex || reasons[i] !== undefined) continue;
		const recording = recordings[i]!;
		if (kept <= budget && (kept <= target || recording.bytes > step)) break;
		reasons[i] = "limit";
		kept -= recording.bytes;
	}
	return reasons;
}

function rewriteMessage(message: Message, notes: ReadonlyArray<[RecordingSite, string]>): Message {
	if (message.role === "assistant") return message;
	const replayNotes = new Map<number, Array<[RecordingSite, string]>>();
	for (const entry of notes) {
		const site = entry[0];
		if (site.kind !== "replay") continue;
		const list = replayNotes.get(site.itemIndex);
		if (list) list.push(entry);
		else replayNotes.set(site.itemIndex, [entry]);
	}
	if (
		replayNotes.size > 0 &&
		(message.role === "user" || message.role === "developer") &&
		message.providerPayload?.type === "openaiResponsesHistory"
	) {
		const payload = message.providerPayload;
		const items = payload.items.map((item, itemIndex) => {
			const itemNotes = replayNotes.get(itemIndex);
			if (!itemNotes || !Array.isArray(item.content)) return item;
			const content = [...item.content];
			for (const [site, text] of itemNotes) {
				if (site.kind !== "replay") continue;
				content[site.partIndex] = { type: "input_text", text };
			}
			return { ...item, content };
		});
		return { ...message, providerPayload: { ...payload, items } };
	}

	const blockNotes = new Map<number, string>();
	for (const [site, text] of notes) {
		if (site.kind === "block") blockNotes.set(site.blockIndex, text);
	}
	if (blockNotes.size === 0) return message;
	const noted = (index: number): TextContent | undefined => {
		const text = blockNotes.get(index);
		return text === undefined ? undefined : { type: "text", text };
	};
	if (message.role === "toolResult") {
		return { ...message, content: message.content.map((block, index) => noted(index) ?? block) };
	}
	if (typeof message.content === "string") return message;
	return { ...message, content: message.content.map((block, index) => noted(index) ?? block) };
}

/**
 * Drops the oldest recordings so the request's decoded audio fits the model's `decoded-audio-byte-budget`, replacing
 * each with a note naming its source. Request-time only: session history stays intact.
 */
export function clampProviderContextAudio(
	context: Context,
	model: Model,
	evictionStepPercent = DEFAULT_EVICTION_STEP_PERCENT,
): Context {
	if (!model.input.includes("audio")) return context;
	const budget = resolveDecodedAudioBudget(model);
	if (!budget) return context;
	const { recordings, total } = collectRecordings(context, model, budget.bytesPerSecond);
	if (total <= budget.byteBudget) return context;

	const reasons = chooseEvictions(recordings, budget.byteBudget, evictionStepPercent);
	const notesByMessage = new Map<number, Array<[RecordingSite, string]>>();
	for (let i = 0; i < recordings.length; i++) {
		const reason = reasons[i];
		if (!reason) continue;
		const recording = recordings[i]!;
		const note = formatAudioOmission(reason, recording.durationSec, recording.sourcePath);
		const list = notesByMessage.get(recording.messageIndex);
		if (list) list.push([recording.site, note]);
		else notesByMessage.set(recording.messageIndex, [[recording.site, note]]);
	}
	if (notesByMessage.size === 0) return context;

	const messages = context.messages.map((message, index) => {
		const notes = notesByMessage.get(index);
		return notes ? rewriteMessage(message, notes) : message;
	});
	return { ...context, messages };
}
