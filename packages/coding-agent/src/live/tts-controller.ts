/**
 * `/live` TTS conversation controller.
 *
 * The loop is half-duplex and uses our own speech stack instead of the
 * Codex realtime transport:
 *   dictation role (local or cloud STT, `stt.*`) -> AgentSession turn
 *   -> speech role / `speech.*` vocalizer (local Phonon or cloud TTS) -> playback
 *   -> listen again.
 *
 * The microphone closes while the model works and while TTS plays, avoiding
 * echo and keeping one clear turn boundary per spoken request.
 */
import type { AgentMessage } from "@linxiraos/pi-agent-core";
import type { AssistantMessage } from "@linxiraos/pi-ai";
import { toError } from "@linxiraos/pi-utils";
import type { AgentSession } from "../session/agent-session";
import type { AgentSessionEvent } from "../session/agent-session-events";
import { LIVE_DELEGATION_MESSAGE_TYPE } from "../session/messages";
import { Vocalizer, type VocalizerModelSource } from "../tts/vocalizer";
import type { LivePhase } from "../modes/view-model/apps/live-visualizer";
import { type LiveSessionCallbacks, type LiveTranscript } from "./controller";
import { LiveVoiceInput, type LiveVoiceInputOptions } from "./voice-input";

/** Minimal playback/synthesis surface used by the live controller; structural so tests can substitute playback. */
export interface LiveSpeechOutput {
	setModelSource(source: VocalizerModelSource | null): void;
	pushDelta(text: string, options?: { force?: boolean }): void;
	flush(): void;
	clear(): void;
	idle(): Promise<void>;
	isSpeaking(): boolean;
}

export interface LiveVoiceInputLike {
	startListening(): Promise<void>;
	stopListening(): Promise<void>;
	dispose?(): void;
}

export interface LiveTtsSessionControllerOptions {
	session: AgentSession;
	callbacks: LiveSessionCallbacks;
	/** Visible assistant text extractor (same rules as the normal transcript). */
	extractAssistantText(message: AssistantMessage): string;
	/** Legacy fields accepted for the shared `/live` startup shape; ignored by the TTS loop. */
	voice?: string;
	instructions?: string;
	/** Test seams. */
	createVoiceInput?: (options: LiveVoiceInputOptions) => LiveVoiceInputLike;
	createVocalizer?: () => LiveSpeechOutput;
}

function clampLevel(level: number): number {
	if (!Number.isFinite(level) || level <= 0) return 0;
	return Math.min(1, level);
}

export class LiveTtsSessionController {
	readonly #session: AgentSession;
	readonly #callbacks: LiveSessionCallbacks;
	readonly #extractAssistantText: (message: AssistantMessage) => string;
	readonly #createVoiceInput: ((options: LiveVoiceInputOptions) => LiveVoiceInputLike) | undefined;
	readonly #vocalizer: LiveSpeechOutput;

	readonly #callId = Symbol("live tts voice call");
	#voiceInput: LiveVoiceInputLike | undefined;
	#unsubscribeSession: (() => void) | undefined;
	#stopPromise: Promise<void> | undefined;
	#started = false;
	#stopped = false;
	#terminalEmitted = false;
	#failure: Error | undefined;
	#muted = false;
	#processing = false;
	#phase: LivePhase = "connecting";
	#inputLevel = 0;
	#emittedInputLevel = -1;
	#emittedOutputLevel = -1;
	#listenToken = 0;
	#userTurn = 0;
	#userFinal = true;
	#assistantTurn = 0;
	#assistantStarted = false;
	#assistantText = "";

	constructor(options: LiveTtsSessionControllerOptions) {
		this.#session = options.session;
		this.#callbacks = options.callbacks;
		this.#extractAssistantText = options.extractAssistantText;
		this.#createVoiceInput = options.createVoiceInput;
		this.#vocalizer = options.createVocalizer?.() ?? new Vocalizer();
	}

	get phase(): LivePhase {
		return this.#phase;
	}

	get muted(): boolean {
		return this.#muted;
	}

	/** The TTS loop has no WebRTC peer answer. */
	readonly sdpAnswer: string | undefined = undefined;

	async start(): Promise<void> {
		if (this.#stopped) {
			throw (
				this.#failure ?? new Error("This live session has already stopped; create a new controller to reconnect.")
			);
		}
		if (this.#started) return;
		this.#started = true;
		this.#emitPhase("connecting", true);
		this.#emitTranscript(undefined);
		this.#vocalizer.setModelSource({
			settings: this.#session.settings,
			registry: this.#session.modelRegistry,
			getSessionProvider: () => this.#session.model?.provider,
			getSessionId: () => this.#session.sessionId,
		});
		this.#unsubscribeSession = this.#session.subscribe(event =>
			this.#guardEvent(() => this.#handleSessionEvent(event)),
		);
		const createInput = this.#createVoiceInput ?? (options => new LiveVoiceInput(options));
		this.#voiceInput = createInput({
			settings: this.#session.settings,
			registry: this.#session.modelRegistry,
			getSessionId: () => this.#session.sessionId,
			getSessionProvider: () => this.#session.model?.provider,
			callbacks: {
				onPartial: text => {
					if (this.#stopped || this.#muted || this.#processing) return;
					this.#emitUserPartial(text);
				},
				onUtterance: text => this.#handleUtterance(text),
				onEmpty: () => {
					if (this.#stopped || this.#muted || this.#processing) return;
					void this.#beginListening().catch(cause => this.#reportFailure(toError(cause)));
				},
				onLevel: level => {
					if (this.#stopped || this.#muted) return;
					this.#inputLevel = clampLevel(level);
					this.#emitLevels();
				},
				onError: error => {
					if (!this.#stopped) this.#reportFailure(error);
				},
			},
		});
		if (this.#muted) {
			this.#emitPhase("muted");
			return;
		}
		try {
			await this.#beginListening();
		} catch (cause) {
			const error = toError(cause);
			this.#reportFailure(error);
			await this.stop();
			throw error;
		}
	}

	/** Mute/unmute microphone input; microphone is closed while muted. */
	toggleMute(): void {
		if (this.#stopped) return;
		this.#muted = !this.#muted;
		if (this.#muted) {
			this.#listenToken += 1;
			void this.#voiceInput?.stopListening();
			this.#inputLevel = 0;
			this.#emitLevels();
			this.#emitPhase("muted");
			return;
		}
		this.#inputLevel = 0;
		this.#emitLevels();
		if (this.#processing) {
			this.#emitPhase(this.#vocalizer.isSpeaking() ? "speaking" : "working");
			return;
		}
		void this.#beginListening().catch(cause => this.#reportFailure(toError(cause)));
	}

	stop(): Promise<void> {
		if (!this.#stopPromise) this.#stopPromise = this.#stop();
		return this.#stopPromise;
	}

	async #stop(): Promise<void> {
		this.#stopped = true;
		this.#listenToken += 1;
		if (this.#session.activeVoiceCall === this.#callId) this.#session.activeVoiceCall = undefined;
		this.#unsubscribeSession?.();
		this.#unsubscribeSession = undefined;
		const input = this.#voiceInput;
		this.#voiceInput = undefined;
		try {
			await input?.stopListening();
		} catch {
			// Cleanup is best-effort; the terminal callback still runs.
		}
		input?.dispose?.();
		this.#vocalizer.clear();
		this.#vocalizer.setModelSource(null);
		this.#emitTerminal();
	}

	async #beginListening(): Promise<void> {
		if (this.#stopped || this.#muted || this.#processing) return;
		const input = this.#voiceInput;
		if (!input) return;
		await input.startListening();
		if (this.#stopped || this.#muted || this.#processing) {
			await input.stopListening();
			return;
		}
		this.#emitPhase("listening");
	}

	#handleUtterance(text: string): void {
		const request = text.trim();
		if (!request || this.#stopped || this.#processing || this.#muted) return;
		this.#processing = true;
		this.#inputLevel = 0;
		this.#emitLevels();
		this.#emitUserFinal(request);
		this.#emitPhase("working");
		this.#session.activeVoiceCall = this.#callId;
		void this.#voiceInput?.stopListening();
		void this.#session
			.sendCustomMessage(
				{
					customType: LIVE_DELEGATION_MESSAGE_TYPE,
					content: request,
					display: true,
					attribution: "agent",
				},
				{ triggerTurn: true },
			)
			.catch(cause => this.#reportFailure(toError(cause)));
	}

	#handleSessionEvent(event: AgentSessionEvent): void {
		if (this.#stopped) return;
		if (event.type === "message_update") {
			const delta = event.assistantMessageEvent;
			if (delta?.type === "text_delta" && delta.delta) this.#pushAssistantDelta(delta.delta);
			return;
		}
		if (event.type === "message_end" && event.message.role === "assistant") {
			if (event.message.stopReason === "aborted") {
				this.#vocalizer.clear();
				this.#assistantStarted = false;
				this.#assistantText = "";
			} else {
				this.#vocalizer.flush();
				this.#finalizeAssistantMessage(event.message);
				if (event.message.stopReason === "toolUse") this.#emitPhase("working");
			}
			return;
		}
		if (event.type === "agent_end" || (event.type === "agent_pause" && event.yielded)) {
			this.#completeTurn(event.messages);
		}
	}

	#pushAssistantDelta(delta: string): void {
		if (!this.#processing) return;
		if (!this.#assistantStarted) {
			this.#assistantStarted = true;
			this.#assistantText = "";
			this.#assistantTurn += 1;
		}
		this.#assistantText += delta;
		this.#vocalizer.pushDelta(delta, { force: true });
		const text = this.#assistantText.trim();
		if (text) {
			this.#emitTranscript({
				role: "assistant",
				turn: this.#assistantTurn,
				text,
				final: false,
			});
		}
		this.#emitPhase("speaking");
	}

	#finalizeAssistantMessage(message: AssistantMessage): void {
		if (!this.#assistantStarted) return;
		const visible = this.#extractAssistantText(message).trim();
		const text = visible || this.#assistantText.trim();
		if (text) {
			this.#emitTranscript({
				role: "assistant",
				turn: this.#assistantTurn,
				text,
				final: true,
			});
		}
		this.#assistantStarted = false;
		this.#assistantText = "";
	}

	#completeTurn(messages: readonly AgentMessage[]): void {
		if (!this.#processing) return;
		this.#vocalizer.flush();
		if (this.#assistantStarted) {
			let finalText = "";
			for (let index = messages.length - 1; index >= 0; index -= 1) {
				const message = messages[index];
				if (message?.role !== "assistant") continue;
				finalText = this.#extractAssistantText(message).trim();
				if (finalText) break;
			}
			const text = finalText || this.#assistantText.trim();
			if (text) {
				this.#emitTranscript({ role: "assistant", turn: this.#assistantTurn, text, final: true });
			}
			this.#assistantStarted = false;
			this.#assistantText = "";
		}
		this.#processing = false;
		const token = ++this.#listenToken;
		void this.#resumeAfterSpeech(token);
	}

	async #resumeAfterSpeech(token: number): Promise<void> {
		try {
			await this.#vocalizer.idle();
		} catch {
			// Playback failures are logged by the vocalizer; the conversation still resumes.
		}
		if (this.#stopped || token !== this.#listenToken) return;
		if (this.#muted) {
			this.#emitPhase("muted");
			return;
		}
		void this.#beginListening().catch(cause => this.#reportFailure(toError(cause)));
	}

	#emitUserPartial(text: string): void {
		if (this.#userFinal) {
			this.#userTurn += 1;
			this.#userFinal = false;
		}
		this.#emitTranscript({ role: "user", turn: this.#userTurn, text, final: false });
	}

	#emitUserFinal(text: string): void {
		if (this.#userFinal) {
			this.#userTurn += 1;
		}
		this.#userFinal = true;
		this.#emitTranscript({ role: "user", turn: this.#userTurn, text, final: true });
	}

	#guardEvent(handler: () => void): void {
		if (this.#stopped) return;
		try {
			handler();
		} catch (cause) {
			this.#reportFailure(toError(cause));
		}
	}

	#emitPhase(phase: LivePhase, force = false): void {
		if (!force && this.#phase === phase) return;
		this.#phase = phase;
		try {
			this.#callbacks.onPhase(phase);
		} catch (cause) {
			this.#reportFailure(toError(cause));
		}
	}

	#emitPhaseSafely(phase: LivePhase): void {
		this.#phase = phase;
		try {
			this.#callbacks.onPhase(phase);
		} catch {
			// Terminal callback is the last error boundary.
		}
	}

	#emitLevels(): void {
		if (this.#inputLevel === this.#emittedInputLevel && this.#emittedOutputLevel === 0) return;
		const input = this.#inputLevel;
		try {
			this.#callbacks.onLevels(input, 0);
			this.#emittedInputLevel = input;
			this.#emittedOutputLevel = 0;
		} catch (cause) {
			this.#reportFailure(toError(cause));
		}
	}

	#emitTranscript(transcript: LiveTranscript | undefined): void {
		try {
			this.#callbacks.onTranscript(transcript);
		} catch (cause) {
			this.#reportFailure(toError(cause));
		}
	}

	#reportFailure(error: Error): void {
		if (this.#terminalEmitted) return;
		this.#failure = error;
		this.#emitPhaseSafely("error");
		this.#emitTerminal(error);
		void this.stop();
	}

	#emitTerminal(error?: Error): void {
		if (this.#terminalEmitted) return;
		this.#terminalEmitted = true;
		try {
			this.#callbacks.onTerminal(error);
		} catch {
			// Nothing remains above the terminal callback.
		}
	}
}
