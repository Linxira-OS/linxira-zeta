import { describe, expect, it } from "bun:test";
import { buildParams, streamOpenAIResponses } from "@linxiraos/pi-ai/providers/openai-responses";
import {
	getOpenAIClientVideoId,
	getOpenAIResponsesVideoExecution,
	OPENAI_VIDEO_MISSING_DATA_PLACEHOLDER,
	OPENAI_VIDEO_UNAVAILABLE_PLACEHOLDER,
	prepareOpenAIVideoContext,
	type OpenAIVideoMediaReader,
} from "@linxiraos/pi-ai/providers/openai-video";
import { LocalMediaError } from "@linxiraos/pi-ai/utils/local-media";
import {
	appendResponsesToolResultMessages,
	convertResponsesInputContent,
	encodeResponsesToolResultOutput,
} from "@linxiraos/pi-ai/providers/openai-shared";
import { convertAnthropicMessages } from "@linxiraos/pi-ai/providers/anthropic";
import { convertMessages as convertGoogleMessages } from "@linxiraos/pi-ai/providers/google-shared";
import { convertMessages as convertChatMessages } from "@linxiraos/pi-ai/providers/openai-completions";
import {
	MOONSHOT_VIDEO_INLINE_UPLOAD_THRESHOLD_BYTES,
	prepareMoonshotVideoContext,
} from "@linxiraos/pi-ai/providers/moonshot-media";
import {
	prepareStepFunVideoContext,
	STEPFUN_VIDEO_INLINE_UPLOAD_THRESHOLD_BYTES,
} from "@linxiraos/pi-ai/providers/stepfun-media";
import { convertInteractionSteps } from "@linxiraos/pi-ai/providers/google-interactions";
import type {
	AssistantMessage,
	Context,
	FetchImpl,
	Model,
	ToolResultMessage,
	UserMessage,
} from "@linxiraos/pi-ai/types";
import type { ResponseInput } from "@linxiraos/pi-ai/providers/openai-responses-wire";
import { getBundledModel } from "@linxiraos/pi-catalog/models";

const AUDIO_B64 = Buffer.from("audio bytes").toString("base64");
const VIDEO_B64 = Buffer.from("video bytes").toString("base64");

function responsesModel(): Model<"openai-responses"> {
	return getBundledModel("openai", "gpt-6.3-astra") as Model<"openai-responses">;
}

function moonshotKimiK3(): Model<"openai-completions"> {
	return getBundledModel("moonshot", "kimi-k3") as Model<"openai-completions">;
}

describe("OpenAI Responses native audio input", () => {
	it("sends GPT-6.3 audio as input_audio in the request input", () => {
		const model = responsesModel();
		const context: Context = {
			messages: [
				{
					role: "user",
					content: [
						{ type: "text", text: "listen to this" },
						{ type: "audio", data: AUDIO_B64, mimeType: "audio/mpeg" },
					],
					timestamp: 0,
				},
			],
		};

		const { params } = buildParams(model, context, { apiKey: "sk-test" }, undefined);
		const userItem = (params.input as Array<{ role?: string; content?: unknown }>).find(item => item.role === "user");
		expect(Array.isArray(userItem?.content)).toBe(true);
		expect(userItem?.content).toContainEqual({
			type: "input_audio",
			input_audio: { data: AUDIO_B64, format: "mp3" },
		});
	});

	it("maps wav audio and degrades unsupported formats or models to text", () => {
		expect(
			convertResponsesInputContent(
				[{ type: "audio", data: AUDIO_B64, mimeType: "audio/wav" }],
				true,
				true,
				false,
				true,
			),
		).toEqual([{ type: "input_audio", input_audio: { data: AUDIO_B64, format: "wav" } }]);

		expect(
			convertResponsesInputContent(
				[{ type: "audio", data: AUDIO_B64, mimeType: "audio/mp4" }],
				true,
				true,
				false,
				true,
			),
		).toEqual([
			{
				type: "input_text",
				text: "[audio omitted: unsupported audio format audio/mp4; convert to mp3 or wav]",
			},
		]);

		expect(
			convertResponsesInputContent(
				[{ type: "audio", data: AUDIO_B64, mimeType: "audio/mpeg" }],
				true,
				true,
				false,
				false,
			),
		).toEqual([{ type: "input_text", text: "[audio omitted: model does not support audio input]" }]);
	});

	it("hoists supported tool-result audio into a following user message", () => {
		const model = responsesModel();
		const toolResult: ToolResultMessage = {
			role: "toolResult",
			toolCallId: "call_audio_1",
			toolName: "read",
			content: [
				{ type: "text", text: "Audio: clip.mp3" },
				{ type: "audio", data: AUDIO_B64, mimeType: "audio/mpeg" },
			],
			isError: false,
			timestamp: 0,
		};
		const encoded = encodeResponsesToolResultOutput(toolResult, model, true);
		expect(encoded.output).toBe("Audio: clip.mp3");
		expect(JSON.stringify(encoded.output)).not.toContain("input_audio");

		const messages: ResponseInput = [];
		appendResponsesToolResultMessages(messages, toolResult, model, false, true, new Set(["call_audio_1"]));
		expect(messages[0]?.type).toBe("function_call_output");
		const hoisted = messages.find(item => "role" in item && item.role === "user");
		expect(hoisted).toBeDefined();
		const content = (hoisted as { content?: unknown[] }).content ?? [];
		expect(content).toContainEqual({
			type: "input_audio",
			input_audio: { data: AUDIO_B64, format: "mp3" },
		});
	});
});

function responsesSse(
	items: Array<Record<string, unknown>>,
	usage = { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
): Response {
	const events: Array<Record<string, unknown>> = [
		{ type: "response.created", response: { id: "resp_test", status: "in_progress" } },
	];
	for (const [index, item] of items.entries()) {
		events.push({ type: "response.output_item.added", output_index: index, item });
		events.push({ type: "response.output_item.done", output_index: index, item });
	}
	events.push({
		type: "response.completed",
		response: {
			id: "resp_test",
			status: "completed",
			output: items,
			usage: { ...usage, input_tokens_details: { cached_tokens: 0 } },
		},
	});
	return new Response(`${events.map(event => `data: ${JSON.stringify(event)}`).join("\n\n")}\n\n`, {
		status: 200,
		headers: { "content-type": "text/event-stream" },
	});
}

function finalMessageItem(text: string): Record<string, unknown> {
	return {
		type: "message",
		id: "msg_final",
		role: "assistant",
		status: "completed",
		content: [{ type: "output_text", text }],
	};
}

function testVideoReader(
	frameUrl = "data:image/jpeg;base64,AAAA",
	audioUrl = "data:audio/wav;base64,AAAA",
): OpenAIVideoMediaReader {
	return {
		probe: async () => ({ durationSec: 2, width: 320, height: 240, sourceFps: 10, hasAudio: true }),
		readFrames: async () => [{ timestampSeconds: 0.5, imageUrl: frameUrl }],
		readAudio: async () => ({ startSeconds: 0, audioUrl }),
	};
}

describe("OpenAI Responses client video input (GPT-6.3)", () => {
	it("converts video references only for the matching execution mode", () => {
		const client = convertResponsesInputContent(
			[{ type: "video", data: VIDEO_B64, mimeType: "video/mp4" }],
			true,
			true,
			false,
			true,
			true,
			"client",
		);
		expect(client).toEqual([
			{ type: "input_video_reference", execution: "client", video_id: expect.stringMatching(/^vid_/) },
		]);

		const server = convertResponsesInputContent(
			[
				{
					type: "video",
					data: VIDEO_B64,
					mimeType: "video/mp4",
					providerFile: { provider: "openai", id: "file-video-1" },
				},
			],
			true,
			true,
			false,
			true,
			true,
			"server",
		);
		expect(server).toEqual([{ type: "input_video_reference", execution: "server", file_id: "file-video-1" }]);

		const unavailable = convertResponsesInputContent(
			[{ type: "video", data: "", mimeType: "video/mp4" }],
			true,
			true,
			false,
			true,
			true,
			"client",
		);
		expect(unavailable).toEqual([{ type: "input_text", text: OPENAI_VIDEO_UNAVAILABLE_PLACEHOLDER }]);

		const missingData = convertResponsesInputContent(
			[{ type: "video", data: "", mimeType: "video/mp4" }],
			true,
			true,
			false,
			true,
			true,
			"server",
		);
		expect(missingData).toEqual([{ type: "input_text", text: OPENAI_VIDEO_MISSING_DATA_PLACEHOLDER }]);
	});

	it("prefers client execution with ordinary tools and gates server mode to tool-free official requests", () => {
		const model = responsesModel();
		const videoBlock = { type: "video" as const, data: VIDEO_B64, mimeType: "video/mp4" };
		const clientContext: Context = {
			messages: [{ role: "user", content: [videoBlock], timestamp: 0 }],
			tools: [
				{
					name: "read",
					description: "Read a file",
					parameters: { type: "object", properties: {} } as never,
				},
			],
		};
		const prepared = prepareOpenAIVideoContext(model, clientContext);
		expect(prepared?.execution).toBe("client");
		expect(prepared?.videos.size).toBe(1);
		expect(getOpenAIResponsesVideoExecution(prepared!.context)).toBe("client");
		const clientParams = buildParams(model, prepared!.context, { apiKey: "sk-test" }, undefined).params;
		const clientUser = (clientParams.input as Array<{ role?: string; content?: unknown }>).find(
			item => item.role === "user",
		);
		expect(clientUser?.content).toContainEqual({
			type: "input_video_reference",
			execution: "client",
			video_id: getOpenAIClientVideoId(videoBlock),
		});
		expect(clientParams.tools).toContainEqual({ type: "video_read", execution: "client" });
		expect(clientParams.parallel_tool_calls).toBe(false);

		const serverOnlyBlock = {
			type: "video" as const,
			data: "",
			mimeType: "video/mp4",
			providerFile: { provider: "openai" as const, id: "file-server-1" },
		};
		const toolFree = prepareOpenAIVideoContext(model, {
			messages: [{ role: "user", content: [serverOnlyBlock], timestamp: 0 }],
		});
		expect(toolFree?.execution).toBe("server");
		const serverParams = buildParams(model, toolFree!.context, { apiKey: "sk-test" }, undefined).params;
		expect(serverParams.tools).toContainEqual({ type: "video_read", execution: "server" });

		const withTools = prepareOpenAIVideoContext(model, {
			messages: [{ role: "user", content: [serverOnlyBlock], timestamp: 0 }],
			tools: [{ name: "read", description: "Read a file", parameters: { type: "object", properties: {} } as never }],
		});
		expect(withTools).toBeUndefined();

		const customEndpointModel = {
			...model,
			compat: { ...model.compat, officialEndpoint: false },
		} as Model<"openai-responses">;
		expect(prepareOpenAIVideoContext(customEndpointModel, clientContext)).toBeUndefined();
	});

	it("runs metadata and read calls locally and replays combined history on the next turn", async () => {
		const model = responsesModel();
		const videoBlock = { type: "video" as const, data: VIDEO_B64, mimeType: "video/mp4", filename: "clip.mp4" };
		const videoId = getOpenAIClientVideoId(videoBlock);
		const context: Context = {
			messages: [{ role: "user", content: [{ type: "text", text: "what happens?" }, videoBlock], timestamp: 0 }],
			tools: [{ name: "read", description: "Read a file", parameters: { type: "object", properties: {} } as never }],
		};
		const metadataCall = {
			id: "vmc_1",
			type: "video_metadata_call",
			call_id: "call_meta",
			execution: "client",
			video_id: videoId,
		};
		const readCall = {
			id: "vrc_1",
			type: "video_read_call",
			call_id: "call_read",
			execution: "client",
			video_id: videoId,
			status: "completed",
			start_seconds: 0,
			end_seconds: 1,
			modalities: ["frames", "audio"],
			frames: { fps: 2, size: { width: 8, height: 8 } },
		};
		const requestBodies: Array<Record<string, unknown>> = [];
		let responseIndex = 0;
		const fetchMock = (async (_input: string | URL | Request, init?: RequestInit): Promise<Response> => {
			requestBodies.push(typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {});
			responseIndex++;
			if (responseIndex === 1)
				return responsesSse([metadataCall], { input_tokens: 10, output_tokens: 1, total_tokens: 11 });
			if (responseIndex === 2)
				return responsesSse([readCall], { input_tokens: 20, output_tokens: 1, total_tokens: 21 });
			return responsesSse([finalMessageItem("Red to blue at 2s.")], {
				input_tokens: 30,
				output_tokens: 4,
				total_tokens: 34,
			});
		}) as unknown as FetchImpl;

		let finalMessage: AssistantMessage | undefined;
		for await (const event of streamOpenAIResponses(model, context, {
			apiKey: "sk-test",
			fetch: fetchMock,
			preferWebsockets: false,
			videoMediaReader: testVideoReader(),
		})) {
			if (event.type === "done") finalMessage = event.message;
			else if (event.type === "error") throw new Error(event.error.errorMessage);
		}
		expect(requestBodies).toHaveLength(3);
		expect(finalMessage?.content).toContainEqual(
			expect.objectContaining({ type: "text", text: "Red to blue at 2s." }),
		);
		expect(finalMessage?.usage.input).toBe(60);
		expect(finalMessage?.usage.output).toBe(6);

		const firstBody = requestBodies[0]!;
		expect(firstBody.store).toBe(false);
		expect(firstBody.parallel_tool_calls).toBe(false);
		expect(firstBody.tools).toContainEqual({ type: "video_read", execution: "client" });
		const firstInput = firstBody.input as Array<Record<string, unknown>>;
		const firstUser = firstInput.find(item => item.role === "user");
		expect(firstUser?.content).toContainEqual({
			type: "input_video_reference",
			execution: "client",
			video_id: videoId,
		});

		const secondInput = requestBodies[1]!.input as Array<Record<string, unknown>>;
		expect(secondInput).toContainEqual(metadataCall);
		const metadataOutput = secondInput.find(item => item.type === "video_metadata_call_output");
		expect(metadataOutput?.output).toEqual({
			duration_seconds: 2,
			width: 320,
			height: 240,
			source_fps: 10,
			has_audio: true,
		});

		const thirdInput = requestBodies[2]!.input as Array<Record<string, unknown>>;
		expect(thirdInput).toContainEqual(readCall);
		const readOutput = thirdInput.find(item => item.type === "video_read_call_output");
		expect(readOutput?.status).toBe("completed");
		expect(readOutput?.output).toEqual({
			frames: [{ timestamp_seconds: 0.5, image_url: "data:image/jpeg;base64,AAAA" }],
			audio: { start_seconds: 0, audio_url: "data:audio/wav;base64,AAAA" },
		});

		const payload = finalMessage?.providerPayload;
		expect(payload?.type).toBe("openaiResponsesHistory");
		const items = (payload as { items: Array<Record<string, unknown>> }).items;
		expect(items.map(item => item.type)).toEqual([
			"video_metadata_call",
			"video_metadata_call_output",
			"video_read_call",
			"video_read_call_output",
			"message",
		]);

		const nextContext: Context = {
			messages: [
				{ role: "user", content: [{ type: "text", text: "what happens?" }, videoBlock], timestamp: 0 },
				finalMessage!,
				{ role: "user", content: "And after that?", timestamp: 1 },
			],
			tools: context.tools,
		};
		const preparedNext = prepareOpenAIVideoContext(model, nextContext);
		expect(preparedNext?.execution).toBe("client");
		const nextParams = buildParams(model, preparedNext!.context, { apiKey: "sk-test" }, undefined).params;
		const replayed = nextParams.input as unknown as Array<Record<string, unknown>>;
		expect(replayed).toContainEqual(metadataCall);
		expect(replayed).toContainEqual(readCall);
		expect(replayed.some(item => item.type === "video_read_call_output" && item.call_id === "call_read")).toBe(true);
		expect(nextParams.tools).toContainEqual({ type: "video_read", execution: "client" });
	});

	it("returns media diagnostics as completed call outputs and rejects mixed tool calls", async () => {
		const model = responsesModel();
		const videoBlock = { type: "video" as const, data: VIDEO_B64, mimeType: "video/mp4" };
		const videoId = getOpenAIClientVideoId(videoBlock);
		let round = 0;
		const fetchMock = (async (): Promise<Response> => {
			round++;
			if (round === 1) {
				return responsesSse([
					{
						id: "vrc_err",
						type: "video_read_call",
						call_id: "call_err",
						execution: "client",
						video_id: videoId,
						status: "completed",
						start_seconds: 0,
						end_seconds: 1,
						modalities: ["frames"],
						frames: { fps: 1 },
					},
				]);
			}
			return responsesSse([finalMessageItem("Could not decode the requested frames.")]);
		}) as unknown as FetchImpl;
		const failingReader: OpenAIVideoMediaReader = {
			probe: async () => ({ durationSec: 2, width: 320, height: 240, sourceFps: 10, hasAudio: false }),
			readFrames: async () => {
				throw new LocalMediaError("The decoder could not read this interval.");
			},
			readAudio: async () => {
				throw new LocalMediaError("This video has no audio track.");
			},
		};
		const requestBodies: Array<Record<string, unknown>> = [];
		const streamBodyMock = (async (_input: string | URL | Request, init?: RequestInit): Promise<Response> => {
			requestBodies.push(typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {});
			return fetchMock(_input, init);
		}) as unknown as FetchImpl;
		for await (const event of streamOpenAIResponses(
			model,
			{ messages: [{ role: "user", content: [videoBlock], timestamp: 0 }] },
			{ apiKey: "sk-test", fetch: streamBodyMock, preferWebsockets: false, videoMediaReader: failingReader },
		)) {
			if (event.type === "error") throw new Error(event.error.errorMessage);
		}
		const secondInput = requestBodies[1]?.input as Array<Record<string, unknown>>;
		const output = secondInput?.find(item => item.type === "video_read_call_output");
		expect(output?.status).toBe("completed");
		expect(output?.output).toBe("The decoder could not read this interval.");

		const mixedFetch = (async (): Promise<Response> =>
			responsesSse([
				{
					id: "vrc_mix",
					type: "video_read_call",
					call_id: "call_mix",
					execution: "client",
					video_id: videoId,
					status: "completed",
					start_seconds: 0,
					end_seconds: 1,
					modalities: ["frames"],
					frames: { fps: 1 },
				},
				{
					type: "function_call",
					id: "fc_1",
					call_id: "call_fn",
					name: "read",
					arguments: "{}",
				},
			])) as unknown as FetchImpl;
		let mixedError: string | undefined;
		for await (const event of streamOpenAIResponses(
			model,
			{ messages: [{ role: "user", content: [videoBlock], timestamp: 0 }] },
			{ apiKey: "sk-test", fetch: mixedFetch, preferWebsockets: false, videoMediaReader: testVideoReader() },
		)) {
			if (event.type === "error") mixedError = event.error.errorMessage;
		}
		expect(mixedError).toContain("video_read together with another client tool call");
	});

	it("hoists hosted tool-result video into a following user message", () => {
		const model = responsesModel();
		const videoBlock = {
			type: "video" as const,
			data: VIDEO_B64,
			mimeType: "video/mp4",
		};
		const context: Context = {
			messages: [
				{ role: "user", content: [videoBlock], timestamp: 0 },
				{
					role: "toolResult",
					toolCallId: "call_video_1",
					toolName: "read",
					content: [{ type: "text", text: "Video: clip.mp4" }, videoBlock],
					isError: false,
					timestamp: 0,
				},
			],
		};
		const prepared = prepareOpenAIVideoContext(model, context);
		expect(prepared?.execution).toBe("client");
		const toolResult = prepared!.context.messages[1] as ToolResultMessage;
		const encoded = encodeResponsesToolResultOutput(toolResult, model, true, "client");
		expect(encoded.output).toBe("Video: clip.mp4");
		const messages: ResponseInput = [];
		appendResponsesToolResultMessages(
			messages,
			toolResult,
			model,
			false,
			true,
			new Set(["call_video_1"]),
			undefined,
			true,
			undefined,
			"client",
		);
		expect(messages[0]?.type).toBe("function_call_output");
		const hoisted = messages.find(item => "role" in item && item.role === "user");
		const content = (hoisted as { content?: unknown[] }).content ?? [];
		expect(content).toContainEqual({
			type: "input_video_reference",
			execution: "client",
			video_id: getOpenAIClientVideoId(videoBlock),
		});
	});
});

describe("Chat Completions native video input (Moonshot/Kimi)", () => {
	it("emits video_url data URLs for small inline videos", () => {
		const model = moonshotKimiK3();
		const context: Context = {
			messages: [
				{
					role: "user",
					content: [
						{ type: "text", text: "watch this" },
						{ type: "video", data: VIDEO_B64, mimeType: "video/mp4" },
					],
					timestamp: 0,
				},
			],
		};
		const converted = convertChatMessages(model, context, model.compat);
		const content = converted[0]?.content as unknown as Array<Record<string, unknown>>;
		expect(content).toContainEqual({
			type: "video_url",
			video_url: { url: `data:video/mp4;base64,${VIDEO_B64}` },
		});
	});

	it("passes an uploaded ms:// file reference through", () => {
		const model = moonshotKimiK3();
		const context: Context = {
			messages: [
				{
					role: "user",
					content: [{ type: "video", data: "", mimeType: "video/mp4", url: "ms://file-123" }],
					timestamp: 0,
				},
			],
		};
		const converted = convertChatMessages(model, context, model.compat);
		const content = converted[0]?.content as unknown as Array<Record<string, unknown>>;
		expect(content).toEqual([{ type: "video_url", video_url: { url: "ms://file-123" } }]);
	});

	it("degrades video for models and formats without native support", () => {
		const k25 = getBundledModel("moonshot", "kimi-k2.5") as Model<"openai-completions">;
		const k25Messages = convertChatMessages(
			k25,
			{
				messages: [
					{
						role: "user",
						content: [{ type: "video", data: VIDEO_B64, mimeType: "video/mp4" }],
						timestamp: 0,
					},
				],
			},
			k25.compat,
		);
		expect(JSON.stringify(k25Messages)).toContain("[video omitted: model does not support native video input]");

		const k3 = moonshotKimiK3();
		const unsupported = convertChatMessages(
			k3,
			{
				messages: [
					{
						role: "user",
						content: [{ type: "video", data: VIDEO_B64, mimeType: "video/x-matroska" }],
						timestamp: 0,
					},
				],
			},
			k3.compat,
		);
		const text = JSON.stringify(unsupported);
		expect(text).toContain("unsupported video format video/x-matroska");
		expect(text).not.toContain("video_url");
	});

	it("enforces Kimi's 500-second combined video budget", () => {
		const model = moonshotKimiK3();
		const context: Context = {
			messages: [
				{
					role: "user",
					content: [
						{ type: "video", data: VIDEO_B64, mimeType: "video/mp4", durationSec: 300 },
						{ type: "video", data: VIDEO_B64, mimeType: "video/mp4", durationSec: 300 },
					],
					timestamp: 0,
				},
			],
		};
		expect(() => convertChatMessages(model, context, model.compat)).toThrow(/500 seconds of video/);
	});

	it("hoists tool-result video into a sibling user message", () => {
		const model = moonshotKimiK3();
		const toolResult: ToolResultMessage = {
			role: "toolResult",
			toolCallId: "call_video_1",
			toolName: "read",
			content: [
				{ type: "text", text: "Video: clip.mp4" },
				{ type: "video", data: VIDEO_B64, mimeType: "video/mp4" },
			],
			isError: false,
			timestamp: 0,
		};
		const converted = convertChatMessages(
			model,
			{
				messages: [
					{ role: "user", content: "read clip.mp4", timestamp: 0 },
					{
						role: "assistant",
						content: [{ type: "toolCall", id: "call_video_1", name: "read", arguments: { path: "clip.mp4" } }],
						api: "openai-completions",
						provider: "moonshot",
						model: "kimi-k3",
						usage: {
							input: 0,
							output: 0,
							cacheRead: 0,
							cacheWrite: 0,
							totalTokens: 0,
							cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
						},
						stopReason: "toolUse",
						timestamp: 0,
					},
					toolResult,
				],
			},
			model.compat,
		);
		const toolMessage = converted.find(message => message.role === "tool");
		expect(toolMessage && typeof toolMessage.content === "string" ? toolMessage.content : "").toContain(
			"Video: clip.mp4",
		);
		const userMessage = converted.find(
			(message, index) =>
				index > converted.indexOf(toolMessage!) && message.role === "user" && Array.isArray(message.content),
		);
		expect(JSON.stringify(userMessage?.content)).toContain("video_url");
		expect(JSON.stringify(userMessage?.content)).toContain(`data:video/mp4;base64,${VIDEO_B64}`);
	});

	it("uploads large Moonshot videos once and replaces them with ms:// on a context copy", async () => {
		const model = moonshotKimiK3();
		const largeBytes = Buffer.alloc(MOONSHOT_VIDEO_INLINE_UPLOAD_THRESHOLD_BYTES + 1);
		const largeB64 = largeBytes.toString("base64");
		const videoBlock = { type: "video" as const, data: largeB64, mimeType: "video/mp4", filename: "clip.mp4" };
		const context: Context = {
			messages: [{ role: "user", content: [videoBlock], timestamp: 0 }],
		};
		let calls = 0;
		const fetchMock = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
			calls++;
			const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
			expect(url).toBe("https://api.moonshot.ai/v1/files");
			expect(String(init?.method)).toBe("POST");
			return Response.json({ id: `file-${calls}` });
		}) as unknown as FetchImpl;
		const prepared = await prepareMoonshotVideoContext(model, context, {
			baseUrl: "https://api.moonshot.ai/v1",
			headers: { Authorization: "Bearer test-key" },
			fetchImpl: fetchMock,
		});
		const preparedBlock = prepared.messages[0]?.content as Array<{ type: string; url?: string }>;
		expect(preparedBlock[0]?.url).toBe("ms://file-1");
		// Session input is never mutated.
		expect(videoBlock).not.toHaveProperty("url");

		const again = await prepareMoonshotVideoContext(model, context, {
			baseUrl: "https://api.moonshot.ai/v1",
			headers: { Authorization: "Bearer test-key" },
			fetchImpl: fetchMock,
		});
		expect((again.messages[0]?.content as Array<{ url?: string }>)[0]?.url).toBe("ms://file-1");
		expect(calls).toBe(1);
	});
});

describe("Chat Completions native video input (StepFun)", () => {
	function stepfunModel(): Model<"openai-completions"> {
		return getBundledModel("stepfun", "step-5") as Model<"openai-completions">;
	}

	it("emits video_url for inline clips, stepfile references, and degrades unsupported formats", () => {
		const model = stepfunModel();
		const inline = convertChatMessages(
			model,
			{
				messages: [
					{
						role: "user",
						content: [{ type: "video", data: VIDEO_B64, mimeType: "video/mp4" }],
						timestamp: 0,
					},
				],
			},
			model.compat,
		);
		expect(inline[0]?.content).toContainEqual({
			type: "video_url",
			video_url: { url: `data:video/mp4;base64,${VIDEO_B64}` },
		});

		const uploaded = convertChatMessages(
			model,
			{
				messages: [
					{
						role: "user",
						content: [{ type: "video", data: "", mimeType: "video/mp4", url: "stepfile://file-step-1" }],
						timestamp: 0,
					},
				],
			},
			model.compat,
		);
		expect(uploaded[0]?.content).toContainEqual({
			type: "video_url",
			video_url: { url: "stepfile://file-step-1" },
		});

		const unsupported = convertChatMessages(
			model,
			{
				messages: [
					{
						role: "user",
						content: [{ type: "video", data: VIDEO_B64, mimeType: "video/webm" }],
						timestamp: 0,
					},
				],
			},
			model.compat,
		);
		const convertedText = JSON.stringify(unsupported);
		expect(convertedText).toContain("unsupported video format video/webm");
		expect(convertedText).toContain("video/mp4, video/quicktime, video/x-matroska");
	});

	it("uploads larger clips through the Files API with purpose storage once", async () => {
		const model = stepfunModel();
		const largeBytes = Buffer.alloc(STEPFUN_VIDEO_INLINE_UPLOAD_THRESHOLD_BYTES + 1);
		const largeB64 = largeBytes.toString("base64");
		const videoBlock = { type: "video" as const, data: largeB64, mimeType: "video/mp4", filename: "clip.mp4" };
		const context: Context = {
			messages: [{ role: "user", content: [videoBlock], timestamp: 0 }],
		};
		let calls = 0;
		const fetchMock = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
			calls++;
			const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
			expect(url).toBe("https://api.stepfun.ai/v1/files");
			expect(String(init?.method)).toBe("POST");
			const form = init?.body as FormData;
			expect(form.get("purpose")).toBe("storage");
			const file = form.get("file");
			expect(file && typeof file === "object").toBe(true);
			expect((file as File).name).toBe("clip.mp4");
			return Response.json({ id: "step-file-1" });
		}) as unknown as FetchImpl;
		const prepared = await prepareStepFunVideoContext(model, context, {
			baseUrl: "https://api.stepfun.ai/v1",
			headers: { Authorization: "Bearer test-key" },
			fetchImpl: fetchMock,
		});
		const preparedBlock = ((prepared.messages[0]?.content ?? []) as Array<{ url?: string }>)[0];
		expect(preparedBlock?.url).toBe("stepfile://step-file-1");
		expect(videoBlock).not.toHaveProperty("url");
		const converted = convertChatMessages(model, prepared, model.compat);
		expect(converted[0]?.content).toContainEqual({
			type: "video_url",
			video_url: { url: "stepfile://step-file-1" },
		});
		const again = await prepareStepFunVideoContext(model, context, {
			baseUrl: "https://api.stepfun.ai/v1",
			headers: { Authorization: "Bearer test-key" },
			fetchImpl: fetchMock,
		});
		expect(((again.messages[0]?.content ?? []) as Array<{ url?: string }>)[0]?.url).toBe("stepfile://step-file-1");
		expect(calls).toBe(1);
	});

	it("hoists tool-result video into a sibling user message", () => {
		const model = stepfunModel();
		const toolResult: ToolResultMessage = {
			role: "toolResult",
			toolCallId: "call_step_video",
			toolName: "read",
			content: [
				{ type: "text", text: "Video: clip.mp4" },
				{ type: "video", data: VIDEO_B64, mimeType: "video/mp4" },
			],
			isError: false,
			timestamp: 0,
		};
		const converted = convertChatMessages(
			model,
			{
				messages: [
					{ role: "user", content: "read clip.mp4", timestamp: 0 },
					{
						role: "assistant",
						content: [{ type: "toolCall", id: "call_step_video", name: "read", arguments: { path: "clip.mp4" } }],
						api: "openai-completions",
						provider: "stepfun",
						model: "step-5",
						usage: {
							input: 0,
							output: 0,
							cacheRead: 0,
							cacheWrite: 0,
							totalTokens: 0,
							cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
						},
						stopReason: "toolUse",
						timestamp: 0,
					},
					toolResult,
				],
			},
			model.compat,
		);
		const userMessage = converted.find(
			(message, index) => index > 1 && message.role === "user" && Array.isArray(message.content),
		);
		expect(JSON.stringify(userMessage?.content)).toContain("video_url");
		expect(JSON.stringify(userMessage?.content)).toContain(`data:video/mp4;base64,${VIDEO_B64}`);
	});
});

describe("Gemini native video input", () => {
	function geminiModel(): Model<"google-generative-ai"> {
		return getBundledModel("google", "gemini-3-pro-preview") as Model<"google-generative-ai">;
	}

	it("sends inlineData and fileData video parts for Google Generative AI", () => {
		const model = geminiModel();
		const inline = convertGoogleMessages(model, {
			messages: [
				{
					role: "user",
					content: [{ type: "video", data: VIDEO_B64, mimeType: "video/mp4" }],
					timestamp: 0,
				},
			],
		});
		expect(inline[0]?.parts).toContainEqual({
			inlineData: { mimeType: "video/mp4", data: VIDEO_B64 },
		});

		const fileRef = convertGoogleMessages(model, {
			messages: [
				{
					role: "user",
					content: [
						{
							type: "video",
							data: "",
							mimeType: "video/mp4",
							providerFile: {
								provider: "google",
								uri: "https://generativelanguage.googleapis.com/v1beta/files/abc",
							},
						},
					],
					timestamp: 0,
				},
			],
		});
		expect(fileRef[0]?.parts).toContainEqual({
			fileData: {
				fileUri: "https://generativelanguage.googleapis.com/v1beta/files/abc",
				mimeType: "video/mp4",
			},
		});
	});

	it("hoists tool-result video into a sibling user turn", () => {
		const model = geminiModel();
		const converted = convertGoogleMessages(model, {
			messages: [
				{ role: "user", content: "read clip.mp4", timestamp: 0 },
				{
					role: "assistant",
					content: [{ type: "toolCall", id: "call_gemini_video", name: "read", arguments: { path: "clip.mp4" } }],
					api: "google-generative-ai",
					provider: "google",
					model: "gemini-3-pro-preview",
					usage: {
						input: 0,
						output: 0,
						cacheRead: 0,
						cacheWrite: 0,
						totalTokens: 0,
						cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
					},
					stopReason: "toolUse",
					timestamp: 0,
				},
				{
					role: "toolResult",
					toolCallId: "call_gemini_video",
					toolName: "read",
					content: [
						{ type: "text", text: "Video: clip.mp4" },
						{ type: "video", data: VIDEO_B64, mimeType: "video/mp4" },
					],
					isError: false,
					timestamp: 0,
				},
			],
		});
		const userWithVideo = converted.find(
			step => step.role === "user" && step.parts?.some(part => part.inlineData?.mimeType === "video/mp4"),
		);
		expect(userWithVideo).toBeDefined();
		expect(userWithVideo?.parts).toContainEqual({ text: "Tool result video:" });
		expect(userWithVideo?.parts).toContainEqual({
			inlineData: { mimeType: "video/mp4", data: VIDEO_B64 },
		});
	});

	it("maps video content blocks for the Gemini Interactions API", () => {
		const base = geminiModel();
		const interactionModel = { ...base, api: "google-interactions" } as unknown as Model<"google-interactions">;
		const steps = convertInteractionSteps(interactionModel, {
			messages: [
				{
					role: "user",
					content: [{ type: "video", data: VIDEO_B64, mimeType: "video/mp4" }],
					timestamp: 0,
				},
			],
		});
		const userStep = steps.find(step => step.type === "user_input");
		expect(userStep && "content" in userStep ? userStep.content : []).toContainEqual({
			type: "video",
			mime_type: "video/mp4",
			data: VIDEO_B64,
		});
	});
});

describe("unsupported provider media degradation", () => {
	it("maps audio/video to explicit text placeholders for Anthropic and Google", () => {
		const anthropicModel = getBundledModel("anthropic", "claude-sonnet-4-5") as Model<"anthropic-messages">;
		const anthropic = convertAnthropicMessages(
			[
				{
					role: "user",
					content: [
						{ type: "audio", data: AUDIO_B64, mimeType: "audio/mpeg" },
						{ type: "video", data: VIDEO_B64, mimeType: "video/mp4" },
					],
					timestamp: 0,
				} as UserMessage,
			],
			anthropicModel,
			false,
		);
		const anthropicText = JSON.stringify(anthropic);
		expect(anthropicText).toContain("[audio omitted: model does not support audio input]");
		expect(anthropicText).toContain("[video omitted: model does not support native video input]");

		const googleModel = getBundledModel("google", "gemini-3-pro-image") as Model<"google-generative-ai">;
		const google = convertGoogleMessages(googleModel, {
			messages: [
				{
					role: "user",
					content: [
						{ type: "audio", data: AUDIO_B64, mimeType: "audio/mpeg" },
						{ type: "video", data: VIDEO_B64, mimeType: "video/mp4" },
					],
					timestamp: 0,
				} as UserMessage,
			],
		});
		const googleText = JSON.stringify(google);
		expect(googleText).toContain("[audio omitted: model does not support audio input]");
		expect(googleText).toContain("[video omitted: model does not support native video input]");
	});
});
