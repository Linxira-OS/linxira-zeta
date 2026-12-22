import { describe, expect, it } from "bun:test";
import type { AudioInputContent, Context, Message, ToolResultMessage, UserMessage } from "@linxiraos/pi-ai";
import { buildResponsesInput } from "@linxiraos/pi-ai/providers/openai-shared";
import { buildModel } from "@linxiraos/pi-catalog/build";
import { resolveDecodedAudioBudget } from "@linxiraos/pi-catalog/compat/request-size";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import { clampProviderContextAudio } from "../../src/session/provider-audio-budget";

const ASTRA = getBundledModel("openai", "gpt-6.3-astra");
const budget = resolveDecodedAudioBudget(ASTRA)!;
const BUDGET_SECONDS = budget.byteBudget / budget.bytesPerSecond;

function readResult(
	name: string,
	durationSec: number | undefined,
	extra?: Partial<AudioInputContent>,
): ToolResultMessage {
	return {
		role: "toolResult",
		toolCallId: `call_${name}`,
		toolName: "read",
		content: [
			{ type: "text", text: `runtime/${name}.wav` },
			{
				type: "audio",
				data: Buffer.from(`audio:${name}`).toString("base64"),
				mimeType: "audio/wav",
				...(durationSec !== undefined ? { durationSec } : {}),
				sourcePath: `runtime/${name}.wav`,
				...extra,
			},
		],
		isError: false,
		timestamp: 0,
	};
}

function reads(...seconds: number[]): Message[] {
	return seconds.map((length, i) => readResult(`c${i}`, length));
}

function keptSeconds(context: Context): number {
	let seconds = 0;
	for (const message of context.messages) {
		if (message.role === "assistant" || !Array.isArray(message.content)) continue;
		for (const block of message.content) if (block.type === "audio") seconds += block.durationSec ?? 0;
	}
	return seconds;
}

function texts(context: Context): string[] {
	return context.messages.map(message =>
		Array.isArray(message.content)
			? message.content.map(block => (block.type === "text" ? block.text : `<${block.type}>`)).join("|")
			: message.content,
	);
}

/** PCM16 mono WAV with a leading `LIST` chunk; `streamed` writes dataSize = 0. */
function wavBase64(seconds: number, sampleRate = 100, streamed = false): string {
	const list = Buffer.alloc(8 + 26);
	list.write("LIST", 0, "latin1");
	list.writeUInt32LE(26, 4);
	const fmt = Buffer.alloc(8 + 16);
	fmt.write("fmt ", 0, "latin1");
	fmt.writeUInt32LE(16, 4);
	fmt.writeUInt16LE(1, 8);
	fmt.writeUInt16LE(1, 10);
	fmt.writeUInt32LE(sampleRate, 12);
	fmt.writeUInt32LE(sampleRate * 2, 16);
	fmt.writeUInt16LE(2, 20);
	fmt.writeUInt16LE(16, 22);
	const dataSize = seconds * sampleRate * 2;
	const data = Buffer.alloc(8);
	data.write("data", 0, "latin1");
	data.writeUInt32LE(streamed ? 0 : dataSize, 4);
	const riff = Buffer.alloc(12);
	riff.write("RIFF", 0, "latin1");
	riff.writeUInt32LE(4 + list.length + fmt.length + data.length + dataSize, 4);
	riff.write("WAVE", 8, "latin1");
	return Buffer.concat([riff, list, fmt, data, Buffer.alloc(dataSize)]).toString("base64");
}

describe("clampProviderContextAudio", () => {
	it("drops the oldest recordings over the decoded-audio budget and names their sources", () => {
		// 2 × 800 s at 48,000 decoded bytes/s ≈ 73 MiB: over the 60 MiB budget.
		const messages = reads(800, 800);
		const clamped = clampProviderContextAudio({ messages }, ASTRA);

		expect(keptSeconds(clamped)).toBeLessThanOrEqual(BUDGET_SECONDS);
		expect(texts(clamped)).toEqual([
			"runtime/c0.wav|[audio omitted: provider audio limit; 800s; source: runtime/c0.wav]",
			"runtime/c1.wav|<audio>",
		]);
		// Request-time only: the session's own transcript is untouched.
		expect((messages[0] as ToolResultMessage).content[1]?.type).toBe("audio");
	});

	it("leaves a context within budget untouched, by identity", () => {
		const context: Context = { messages: reads(600) };
		expect(clampProviderContextAudio(context, ASTRA)).toBe(context);
	});

	it("keeps a long recording that fits rather than dropping it to round out a step", () => {
		expect(texts(clampProviderContextAudio({ messages: reads(600, 600, 600) }, ASTRA))).toEqual([
			"runtime/c0.wav|[audio omitted: provider audio limit; 600s; source: runtime/c0.wav]",
			"runtime/c1.wav|<audio>",
			"runtime/c2.wav|<audio>",
		]);
	});

	it("drops an oversize recording wherever it sits while keeping the rest", () => {
		const context: Context = {
			messages: [readResult("short", 30), readResult("huge", BUDGET_SECONDS + 60), readResult("newest", 30)],
		};

		expect(texts(clampProviderContextAudio(context, ASTRA))).toEqual([
			"runtime/short.wav|<audio>",
			"runtime/huge.wav|[audio omitted: recording exceeds the provider audio limit; 1371s; source: runtime/huge.wav]",
			"runtime/newest.wav|<audio>",
		]);
	});

	it("charges unprobed compressed audio the max duration without marking it oversize", () => {
		const unprobed = (name: string) =>
			readResult(name, undefined, { mimeType: "audio/mpeg", data: Buffer.alloc(64).toString("base64") });

		expect(texts(clampProviderContextAudio({ messages: [unprobed("take")] }, ASTRA))).toEqual([
			"runtime/take.wav|<audio>",
		]);
		expect(texts(clampProviderContextAudio({ messages: [unprobed("a"), unprobed("b")] }, ASTRA))).toEqual([
			"runtime/a.wav|[audio omitted: provider audio limit; source: runtime/a.wav]",
			"runtime/b.wav|<audio>",
		]);
	});

	it("reads unprobed WAV duration from fmt past leading chunks and missing data size", () => {
		const wav = (name: string, streamed: boolean) =>
			readResult(name, undefined, { data: wavBase64(700, 100, streamed) });

		expect(texts(clampProviderContextAudio({ messages: [wav("a", true), wav("b", false)] }, ASTRA))).toEqual([
			"runtime/a.wav|[audio omitted: provider audio limit; 700s; source: runtime/a.wav]",
			"runtime/b.wav|<audio>",
		]);
	});

	it("evicts audio from replayed native Responses history", () => {
		const summary: UserMessage = {
			role: "user",
			content: "summary",
			providerPayload: {
				type: "openaiResponsesHistory",
				provider: ASTRA.provider,
				items: [
					{
						role: "user",
						content: [
							{ type: "input_text", text: "old take" },
							{ type: "input_audio", input_audio: { data: wavBase64(1000), format: "wav" } },
						],
					},
					{ type: "compaction", encrypted_content: "enc" },
				],
			},
			timestamp: 0,
		};

		const context = clampProviderContextAudio({ messages: [summary, readResult("newest", 400)] }, ASTRA);
		const input = buildResponsesInput({
			model: ASTRA,
			context,
			strictResponsesPairing: true,
			supportsImageDetailOriginal: false,
			nativeHistory: { replay: true, filterReasoning: false },
		});

		expect(input[0]).toMatchObject({
			role: "user",
			content: [
				{ type: "input_text", text: "old take" },
				{ type: "input_text", text: "[audio omitted: provider audio limit; 1000s]" },
			],
		});
	});

	it("keeps audio when the model has no decoded-audio budget", () => {
		const noBudget = buildModel({
			id: "custom-audio",
			name: "Custom Audio",
			api: "openai-responses",
			provider: "custom",
			baseUrl: "https://example.invalid",
			reasoning: false,
			input: ["text", "audio"],
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			contextWindow: 8_192,
			maxTokens: 2_048,
		});
		const context: Context = { messages: reads(800, 800) };
		expect(resolveDecodedAudioBudget(noBudget)).toBeUndefined();
		expect(clampProviderContextAudio(context, noBudget)).toBe(context);
	});
});
