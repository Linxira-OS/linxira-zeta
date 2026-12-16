/**
 * Microphone capture for the TTS live conversation loop.
 *
 * The input channel is the session's `dictation` model role (the same role
 * used by `/stt` and composer dictation): local streaming models use the
 * worker's VAD/streaming endpointer and cloud transcription models use a
 * lightweight RMS utterance gate before calling `transcribeAudio`. Each
 * `startListening()` call owns one half-duplex capture and resolves through
 * `onUtterance` once, then closes the microphone while the assistant answers.
 */
import { isTranscriptionApi, transcribeAudio } from "@linxiraos/pi-ai/transcription";
import type { Api, Model } from "@linxiraos/pi-catalog/types";
import { AudioCapture } from "@linxiraos/pi-natives";
import { logger, toError } from "@linxiraos/pi-utils";
import { cfgOffline } from "../config/auxiliary-model-policy";
import type { Settings } from "../config/settings";
import { sttClient } from "../stt/asr-client";
import { downloadSttModel, isSttModelCached } from "../stt/downloader";
import { resolveSttModelSpec } from "../stt/models";
import { cfgSttLanguage } from "../stt/settings";
import { resolveDictationCandidate, type SttRegistry } from "../stt/stt-controller";
import { encodePcm16Wav, rmsLevel } from "../stt/wav";

const SAMPLE_RATE = 16_000;
/** RMS gate for buffered cloud models (about −40 dBFS). */
const CLOUD_SPEECH_RMS = 0.01;
/** Silence after speech that commits a cloud utterance. */
const CLOUD_SILENCE_MS = 700;
/** Minimum voiced audio before a silence boundary may commit. */
const CLOUD_MIN_SPEECH_MS = 150;
/** Drop stale background noise if no speech has begun. */
const CLOUD_IDLE_DROP_MS = 5_000;

export type LiveVoiceCapture = (onAudio: (error: Error | null, samples: Float32Array) => void) => {
	stop(): void;
};

export interface LiveVoiceInputCallbacks {
	onPartial(text: string): void;
	onUtterance(text: string): void;
	/** A cloud capture ended without speech; the caller may listen again. */
	onEmpty?(): void;
	onLevel(level: number): void;
	onError(error: Error): void;
}

export interface LiveVoiceInputOptions {
	settings: Settings;
	registry: SttRegistry;
	getSessionId?: () => string | undefined;
	getSessionProvider?: () => string | undefined;
	callbacks: LiveVoiceInputCallbacks;
	/** Test seam replacing the native microphone capture. */
	createCapture?: LiveVoiceCapture;
	/** Test seam replacing cloud transcription. */
	transcribe?: typeof transcribeAudio;
}

interface ActiveCapture {
	abort: AbortController;
	capture: { stop(): void } | undefined;
	stream: { cancel(): void } | undefined;
}

/** One-shot microphone listener selected by the dictation role chain. */
export class LiveVoiceInput {
	readonly #options: LiveVoiceInputOptions;
	#active = false;
	#finishing = false;
	#current: ActiveCapture | undefined;
	#cloudChunks: Float32Array[] = [];
	#cloudSamples = 0;
	#cloudVoicedSamples = 0;
	#cloudSilenceSamples = 0;

	constructor(options: LiveVoiceInputOptions) {
		this.#options = options;
	}

	get active(): boolean {
		return this.#active;
	}

	/** Start capturing until one utterance is delivered or an error occurs. */
	async startListening(): Promise<void> {
		if (this.#active || this.#finishing) return;
		const { settings, registry, getSessionProvider, callbacks } = this.#options;
		const model = resolveDictationCandidate(settings, registry, getSessionProvider)?.model;
		if (cfgOffline.get(settings) && !model) {
			throw new Error("No dictation model matches the active session provider in offline mode.");
		}
		if (model && model.api !== "local-inference" && !isTranscriptionApi(model.api)) {
			throw new Error(`Unsupported speech-to-text API: ${model.api}`);
		}
		const abort = new AbortController();
		const active: ActiveCapture = { abort, capture: undefined, stream: undefined };
		this.#current = active;
		this.#active = true;
		try {
			if (model && isTranscriptionApi(model.api)) {
				this.#startCloud(active, model);
			} else {
				await this.#startLocal(active, model);
			}
		} catch (cause) {
			if (this.#current === active) {
				await this.stopListening();
			}
			throw toError(cause);
		}
		if (!this.#active || this.#current !== active) {
			active.capture?.stop();
			active.stream?.cancel();
			abort.abort();
			return;
		}
		callbacks.onLevel(0);
	}

	/** Stop the current capture and discard any in-flight transcription. */
	async stopListening(): Promise<void> {
		const current = this.#current;
		this.#current = undefined;
		this.#active = false;
		this.#finishing = false;
		this.#cloudChunks = [];
		this.#cloudSamples = 0;
		this.#cloudVoicedSamples = 0;
		this.#cloudSilenceSamples = 0;
		current?.capture?.stop();
		current?.stream?.cancel();
		current?.abort.abort();
	}

	dispose(): void {
		void this.stopListening();
	}

	#createCapture(active: ActiveCapture, onAudio: (error: Error | null, samples: Float32Array) => void): void {
		const factory = this.#options.createCapture ?? (callback => new AudioCapture(SAMPLE_RATE, callback));
		active.capture = factory((error, samples) => {
			if (this.#current !== active || !this.#active) return;
			if (error) {
				this.#fail(active, error);
				return;
			}
			onAudio(null, samples);
		});
	}

	async #startLocal(active: ActiveCapture, model: Model<Api> | undefined): Promise<void> {
		const modelKey = resolveSttModelSpec(model?.id).key;
		const signal = active.abort.signal;
		if (!(await isSttModelCached(modelKey))) {
			await downloadSttModel(modelKey, undefined, { signal });
		}
		if (signal.aborted || this.#current !== active || !this.#active) return;
		const language = cfgSttLanguage.get(this.#options.settings);
		const stream = sttClient.startStream(modelKey, {
			...(language ? { language } : {}),
			signal,
			onPartial: text => {
				if (this.#current !== active || !this.#active || signal.aborted) return;
				const normalized = text.replace(/\s+/g, " ").trim();
				if (normalized) this.#options.callbacks.onPartial(normalized);
			},
			onSegment: text => {
				if (this.#current !== active || !this.#active || signal.aborted) return;
				const normalized = text.replace(/\s+/g, " ").trim();
				if (!normalized) return;
				void this.#commitUtterance(active, normalized);
			},
			onDeviceFallback: ({ device, fallbackDevice, error }) => {
				logger.warn("Live dictation model fallback", { device, fallbackDevice, error });
			},
			onError: error => {
				if (signal.aborted) return;
				this.#fail(active, error);
			},
		});
		active.stream = stream;
		try {
			this.#createCapture(active, (_error, samples) => {
				const level = rmsLevel(samples);
				this.#options.callbacks.onLevel(level);
				stream.pushAudio(samples);
			});
		} catch (cause) {
			stream.cancel();
			throw cause;
		}
	}

	#startCloud(active: ActiveCapture, model: Model<Api>): void {
		this.#cloudChunks = [];
		this.#cloudSamples = 0;
		this.#cloudVoicedSamples = 0;
		this.#cloudSilenceSamples = 0;
		this.#createCapture(active, (_error, samples) => {
			const level = rmsLevel(samples);
			this.#options.callbacks.onLevel(level);
			if (samples.length === 0) return;
			const actuallyVoiced = level >= CLOUD_SPEECH_RMS;
			if (actuallyVoiced || this.#cloudVoicedSamples > 0) {
				this.#cloudChunks.push(samples.slice());
				this.#cloudSamples += samples.length;
				if (actuallyVoiced) {
					this.#cloudVoicedSamples += samples.length;
					this.#cloudSilenceSamples = 0;
				} else {
					this.#cloudSilenceSamples += samples.length;
				}
			} else {
				this.#cloudSamples += samples.length;
				if (this.#cloudSamples >= (SAMPLE_RATE * CLOUD_IDLE_DROP_MS) / 1000) {
					this.#cloudChunks = [];
					this.#cloudSamples = 0;
				}
				return;
			}
			const silenceTarget = (SAMPLE_RATE * CLOUD_SILENCE_MS) / 1000;
			const minSpeech = (SAMPLE_RATE * CLOUD_MIN_SPEECH_MS) / 1000;
			if (this.#cloudVoicedSamples >= minSpeech && this.#cloudSilenceSamples >= silenceTarget && !this.#finishing) {
				void this.#finishCloud(active, model);
			}
		});
	}

	async #finishCloud(active: ActiveCapture, model: Model<Api>): Promise<void> {
		if (this.#current !== active || !this.#active || this.#finishing) return;
		this.#finishing = true;
		const chunks = this.#cloudChunks;
		this.#cloudChunks = [];
		active.capture?.stop();
		const signal = active.abort.signal;
		try {
			const language = cfgSttLanguage.get(this.#options.settings);
			const transcribe = this.#options.transcribe ?? transcribeAudio;
			const result = await transcribe(
				model,
				{
					audio: encodePcm16Wav(chunks, SAMPLE_RATE),
					mimeType: "audio/wav",
					fileName: "live.wav",
					responseFormat: "json",
					...(language ? { language } : {}),
				},
				{
					apiKey: this.#options.registry.resolver(model, this.#options.getSessionId?.()),
					signal,
				},
			);
			if (signal.aborted || this.#current !== active || !this.#active) return;
			const text = result.text.replace(/\s+/g, " ").trim();
			if (!text) {
				this.#resetActive(active);
				this.#options.callbacks.onEmpty?.();
				return;
			}
			this.#resetActive(active);
			this.#options.callbacks.onUtterance(text);
		} catch (cause) {
			if (signal.aborted) return;
			this.#fail(active, toError(cause));
		} finally {
			this.#finishing = false;
		}
	}

	async #commitUtterance(active: ActiveCapture, text: string): Promise<void> {
		if (this.#current !== active || !this.#active) return;
		this.#resetActive(active);
		this.#options.callbacks.onUtterance(text);
	}

	#resetActive(active: ActiveCapture): void {
		if (this.#current === active) this.#current = undefined;
		this.#active = false;
		active.capture?.stop();
		active.stream?.cancel();
		active.abort.abort();
	}

	#fail(active: ActiveCapture, error: Error): void {
		if (this.#current !== active || !this.#active) return;
		this.#resetActive(active);
		this.#finishing = false;
		this.#options.callbacks.onError(error);
	}
}
