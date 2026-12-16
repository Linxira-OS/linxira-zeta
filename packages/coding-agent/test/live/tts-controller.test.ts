import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import type { AgentMessage } from "@linxiraos/pi-agent-core";
import type { AssistantMessage } from "@linxiraos/pi-ai";
import { Settings, settings } from "@linxiraos/zeta/config/settings";
import type { LiveSessionCallbacks, LiveTranscript } from "@linxiraos/zeta/live/controller";
import {
	LiveTtsSessionController,
	type LiveSpeechOutput,
	type LiveTtsSessionControllerOptions,
} from "@linxiraos/zeta/live/tts-controller";
import { LIVE_DELEGATION_MESSAGE_TYPE } from "@linxiraos/zeta/session/transcript/messages";
import type { AgentSessionEvent } from "@linxiraos/zeta/session/agent-session-events";
import { LiveVoiceInput, type LiveVoiceInputOptions } from "@linxiraos/zeta/live/voice-input";
import * as asrClient from "@linxiraos/zeta/stt/asr-client";
import * as downloader from "@linxiraos/zeta/stt/downloader";
import { beginSettingsTest, restoreSettingsTestState, type SettingsTestState } from "../helpers/settings-test-state";

function setupAgentSession() {
	let listener: ((event: AgentSessionEvent) => void) | undefined;
	const sent: Array<{ message: Record<string, unknown>; options: Record<string, unknown> | undefined }> = [];
	const session = {
		settings,
		sessionId: "live-session-1",
		model: undefined,
		activeVoiceCall: undefined as symbol | undefined,
		modelRegistry: {
			resolver: vi.fn(() => vi.fn().mockResolvedValue("key")),
		},
		subscribe: (callback: (event: AgentSessionEvent) => void) => {
			listener = callback;
			return () => {
				listener = undefined;
			};
		},
		sendCustomMessage: vi.fn(async (message: Record<string, unknown>, options?: Record<string, unknown>) => {
			sent.push({ message, options });
		}),
	};
	return {
		session: session as unknown as LiveTtsSessionControllerOptions["session"],
		sent,
		emit: (event: AgentSessionEvent) => listener?.(event),
	};
}

function createFakeVoiceInput() {
	let callbacks: LiveVoiceInputOptions["callbacks"] | undefined;
	const input = {
		startCalls: 0,
		stopCalls: 0,
		async startListening() {
			input.startCalls += 1;
		},
		async stopListening() {
			input.stopCalls += 1;
		},
		callbacks: () => callbacks,
	};
	return {
		input,
		create: (options: LiveVoiceInputOptions) => {
			callbacks = options.callbacks;
			return input;
		},
	};
}

function createFakeVocalizer() {
	const pushes: Array<{ text: string; force?: boolean }> = [];
	let idleResolvers: Array<() => void> = [];
	let speaking = false;
	const vocalizer: LiveSpeechOutput = {
		setModelSource: vi.fn(),
		pushDelta(text, options) {
			pushes.push({ text, ...(options?.force !== undefined ? { force: options.force } : {}) });
			speaking = true;
		},
		flush: vi.fn(),
		clear: vi.fn(() => {
			speaking = false;
		}),
		idle: () => {
			if (!speaking) return Promise.resolve();
			const pending = Promise.withResolvers<void>();
			idleResolvers.push(pending.resolve);
			return pending.promise;
		},
		isSpeaking: () => speaking,
	};
	return {
		vocalizer,
		pushes,
		finishPlayback: () => {
			speaking = false;
			const pending = idleResolvers;
			idleResolvers = [];
			for (const resolve of pending) resolve();
		},
	};
}

function assistantMessage(text: string): AssistantMessage {
	return {
		role: "assistant",
		content: [{ type: "text", text }],
		api: "anthropic-messages",
		provider: "anthropic",
		model: "test-model",
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop",
		timestamp: Date.now(),
	};
}

describe("LiveTtsSessionController", () => {
	let state: SettingsTestState | undefined;

	beforeEach(async () => {
		state = beginSettingsTest();
		await Settings.init({ inMemory: true });
	});

	afterEach(() => {
		vi.restoreAllMocks();
		restoreSettingsTestState(state);
		state = undefined;
	});

	it("runs dictation -> agent -> forced vocalizer -> listening with transcript updates", async () => {
		const { session, sent, emit } = setupAgentSession();
		const voice = createFakeVoiceInput();
		const speech = createFakeVocalizer();
		const phases: string[] = [];
		const transcripts: LiveTranscript[] = [];
		const terminals: Array<Error | undefined> = [];
		const callbacks: LiveSessionCallbacks = {
			onPhase: phase => phases.push(phase),
			onLevels: () => {},
			onTranscript: transcript => {
				if (transcript) transcripts.push(transcript);
			},
			onTerminal: error => terminals.push(error),
		};
		const controller = new LiveTtsSessionController({
			session,
			callbacks,
			extractAssistantText: message =>
				message.content
					.filter(part => part.type === "text")
					.map(part => (part as { text: string }).text)
					.join(""),
			createVoiceInput: voice.create,
			createVocalizer: () => speech.vocalizer,
		});

		await controller.start();
		expect(phases.at(-1)).toBe("listening");
		expect(voice.input.startCalls).toBe(1);
		expect(speech.vocalizer.setModelSource).toHaveBeenCalledTimes(1);

		voice.input.callbacks()?.onPartial("hello");
		expect(transcripts.at(-1)).toEqual({ role: "user", turn: 1, text: "hello", final: false });
		voice.input.callbacks()?.onUtterance("hello world");
		expect(transcripts.at(-1)).toEqual({ role: "user", turn: 1, text: "hello world", final: true });
		expect(sent).toHaveLength(1);
		expect(sent[0]?.message).toMatchObject({
			customType: LIVE_DELEGATION_MESSAGE_TYPE,
			content: "hello world",
			display: true,
			attribution: "agent",
		});
		expect(sent[0]?.options).toEqual({ triggerTurn: true });
		expect(typeof (session as unknown as { activeVoiceCall?: unknown }).activeVoiceCall).toBe("symbol");
		expect(phases.at(-1)).toBe("working");

		emit({
			type: "message_update",
			message: assistantMessage("Hi "),
			assistantMessageEvent: { type: "text_delta", delta: "Hi " },
		} as unknown as AgentSessionEvent);
		expect(speech.pushes).toEqual([{ text: "Hi ", force: true }]);
		expect(transcripts.at(-1)).toEqual({ role: "assistant", turn: 1, text: "Hi", final: false });
		expect(phases.at(-1)).toBe("speaking");

		const final = assistantMessage("Hi there");
		emit({ type: "message_end", message: final } as unknown as AgentSessionEvent);
		expect(speech.vocalizer.flush).toHaveBeenCalled();
		expect(transcripts.at(-1)).toEqual({ role: "assistant", turn: 1, text: "Hi there", final: true });
		emit({
			type: "agent_end",
			messages: [final] as unknown as AgentMessage[],
		} as unknown as AgentSessionEvent);
		await Promise.resolve();
		expect(voice.input.startCalls).toBe(1); // still waiting for playback idle
		speech.finishPlayback();
		await new Promise(resolve => queueMicrotask(resolve));
		await new Promise(resolve => queueMicrotask(resolve));
		expect(voice.input.startCalls).toBe(2);
		expect(phases.at(-1)).toBe("listening");

		await controller.stop();
		expect(terminals).toEqual([undefined]);
		expect((session as unknown as { activeVoiceCall?: symbol }).activeVoiceCall).toBeUndefined();
		expect(speech.vocalizer.clear).toHaveBeenCalled();
		expect(speech.vocalizer.setModelSource).toHaveBeenLastCalledWith(null);
	});

	it("mutes by closing input and resumes listening after unmute", async () => {
		const { session } = setupAgentSession();
		const voice = createFakeVoiceInput();
		const speech = createFakeVocalizer();
		const phases: string[] = [];
		const controller = new LiveTtsSessionController({
			session,
			callbacks: {
				onPhase: phase => phases.push(phase),
				onLevels: () => {},
				onTranscript: () => {},
				onTerminal: () => {},
			},
			extractAssistantText: () => "",
			createVoiceInput: voice.create,
			createVocalizer: () => speech.vocalizer,
		});
		await controller.start();
		controller.toggleMute();
		expect(controller.muted).toBe(true);
		expect(phases.at(-1)).toBe("muted");
		expect(voice.input.stopCalls).toBeGreaterThanOrEqual(1);
		controller.toggleMute();
		await Promise.resolve();
		expect(controller.muted).toBe(false);
		expect(voice.input.startCalls).toBeGreaterThanOrEqual(2);
		expect(phases.at(-1)).toBe("listening");
		await controller.stop();
	});

	it("reports an input error once and emits a terminal callback", async () => {
		const { session } = setupAgentSession();
		const voice = createFakeVoiceInput();
		const speech = createFakeVocalizer();
		const terminals: Array<Error | undefined> = [];
		const controller = new LiveTtsSessionController({
			session,
			callbacks: {
				onPhase: () => {},
				onLevels: () => {},
				onTranscript: () => {},
				onTerminal: error => terminals.push(error),
			},
			extractAssistantText: () => "",
			createVoiceInput: voice.create,
			createVocalizer: () => speech.vocalizer,
		});
		await controller.start();
		voice.input.callbacks()?.onError(new Error("microphone lost"));
		await Promise.resolve();
		expect(terminals).toHaveLength(1);
		expect(terminals[0]?.message).toBe("microphone lost");
		await controller.stop();
		expect(terminals).toHaveLength(1);
	});
});

describe("LiveVoiceInput", () => {
	let state: SettingsTestState | undefined;

	beforeEach(async () => {
		state = beginSettingsTest();
		await Settings.init({ inMemory: true });
	});

	afterEach(() => {
		vi.restoreAllMocks();
		restoreSettingsTestState(state);
		state = undefined;
	});

	it("uses the dictation role and local streaming segments", async () => {
		settings.setModelRole("dictation", "local/whisper-base");
		vi.spyOn(downloader, "isSttModelCached").mockResolvedValue(true);
		const cancel = vi.fn();
		let options: Parameters<typeof asrClient.sttClient.startStream>[1];
		vi.spyOn(asrClient.sttClient, "startStream").mockImplementation((_key, opts) => {
			options = opts;
			return { pushAudio: vi.fn(), stop: vi.fn().mockResolvedValue(""), cancel };
		});
		const stopCapture = vi.fn();
		let onAudio: ((error: Error | null, samples: Float32Array) => void) | undefined;
		const partials: string[] = [];
		const utterances: string[] = [];
		const levels: number[] = [];
		const input = new LiveVoiceInput({
			settings,
			registry: {
				getError: () => undefined,
				getAvailable: () => [],
				getAll: () => [],
				resolver: vi.fn(),
			},
			callbacks: {
				onPartial: text => partials.push(text),
				onUtterance: text => utterances.push(text),
				onLevel: level => levels.push(level),
				onError: error => {
					throw error;
				},
			},
			createCapture: callback => {
				onAudio = callback;
				return { stop: stopCapture };
			},
		});
		await input.startListening();
		onAudio?.(null, new Float32Array([0.5, -0.5, 0.5, -0.5]));
		expect(levels.at(-1)).toBeGreaterThan(0);
		options?.onPartial?.("hello");
		options?.onSegment?.("hello world", 0);
		await Promise.resolve();
		expect(partials).toEqual(["hello"]);
		expect(utterances).toEqual(["hello world"]);
		expect(stopCapture).toHaveBeenCalled();
		expect(cancel).toHaveBeenCalled();
		await input.stopListening();
	});

	it("uses the dictation role and cloud transcription for cloud models", async () => {
		const model = getBundledModel("openai", "whisper-1");
		settings.setModelRole("dictation", "openai/whisper-1");
		let onAudio: ((error: Error | null, samples: Float32Array) => void) | undefined;
		const stopCapture = vi.fn();
		const utterances: string[] = [];
		const done = Promise.withResolvers<void>();
		const transcribe = vi.fn(async () => ({
			text: "cloud live transcript",
			usage: {
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 0,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
		}));
		const input = new LiveVoiceInput({
			settings,
			registry: {
				getError: () => undefined,
				getAvailable: () => [model],
				getAll: () => [model],
				resolver: vi.fn(() => vi.fn().mockResolvedValue("cloud-key")),
			},
			callbacks: {
				onPartial: () => {},
				onUtterance: text => {
					utterances.push(text);
					done.resolve();
				},
				onLevel: () => {},
				onError: error => {
					throw error;
				},
			},
			createCapture: callback => {
				onAudio = callback;
				return { stop: stopCapture };
			},
			transcribe: transcribe as never,
		});
		await input.startListening();
		for (let index = 0; index < 2; index += 1) {
			onAudio?.(null, new Float32Array(1600).fill(0.5));
		}
		for (let index = 0; index < 8; index += 1) {
			onAudio?.(null, new Float32Array(1600));
		}
		await done.promise;
		expect(utterances).toEqual(["cloud live transcript"]);
		expect(stopCapture).toHaveBeenCalled();
		expect(transcribe).toHaveBeenCalledTimes(1);
		const [calledModel, request, options] = transcribe.mock.calls[0] as unknown as [
			typeof model,
			{ audio: Uint8Array; mimeType: string; responseFormat: string },
			{ signal: AbortSignal },
		];
		expect(calledModel).toBe(model);
		expect(request).toMatchObject({ mimeType: "audio/wav", responseFormat: "json" });
		expect(request.audio).toBeInstanceOf(Uint8Array);
		expect(options.signal).toBeInstanceOf(AbortSignal);
	});
});
