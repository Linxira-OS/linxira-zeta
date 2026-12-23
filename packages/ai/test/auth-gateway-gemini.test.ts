import { describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { clearCustomApis } from "@linxiraos/pi-ai/api-registry";
import { startAuthGateway } from "@linxiraos/pi-ai/auth-gateway";
import { AuthStorage } from "@linxiraos/pi-ai/auth-storage";
import { createMockModel, registerMockApi } from "@linxiraos/pi-ai/providers/mock";
import { encodeResponse, encodeStream, parseRequest } from "@linxiraos/pi-ai/providers/google-generative-ai-server";
import type {
	AssistantMessage,
	AssistantMessageEvent,
	AssistantMessageEventStream,
	ToolCall,
} from "@linxiraos/pi-ai/types";
import { AssistantMessageEventStream as EventStream } from "@linxiraos/pi-ai/utils/event-stream";
import { Effort } from "@linxiraos/pi-catalog/effort";

function zeroUsage(): AssistantMessage["usage"] {
	return {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 0,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
}

function assistantMessage(content: AssistantMessage["content"]): AssistantMessage {
	return {
		role: "assistant",
		content,
		api: "google-generative-ai",
		provider: "google",
		model: "gemini-test",
		usage: zeroUsage(),
		stopReason: content.some(part => part.type === "toolCall") ? "toolUse" : "stop",
		timestamp: 0,
	};
}

async function collectStream(stream: ReadableStream<Uint8Array>): Promise<string> {
	const reader = stream.getReader();
	const decoder = new TextDecoder();
	let out = "";
	for (;;) {
		const { value, done } = await reader.read();
		if (done) break;
		out += decoder.decode(value, { stream: true });
	}
	return out + decoder.decode();
}

function ssePayloads(raw: string): Array<Record<string, unknown>> {
	const out: Array<Record<string, unknown>> = [];
	for (const frame of raw.split("\n\n")) {
		const data = frame
			.split("\n")
			.filter(line => line.startsWith("data: "))
			.map(line => line.slice("data: ".length))
			.join("\n");
		if (!data) continue;
		const parsed: unknown = JSON.parse(data);
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
			out.push(parsed as Record<string, unknown>);
		}
	}
	return out;
}

function eventStream(events: AssistantMessageEvent[], final: AssistantMessage): AssistantMessageEventStream {
	const stream = new EventStream();
	for (const event of events) stream.push(event);
	stream.end(final);
	return stream;
}

describe("google-generative-ai parseRequest", () => {
	it("translates contents, tools, function replay, and generation controls", () => {
		const parsed = parseRequest(
			{
				systemInstruction: { parts: [{ text: "system A" }, { text: "system B" }] },
				contents: [
					{ role: "user", parts: [{ text: "hi" }] },
					{
						role: "model",
						parts: [
							{ text: "calling" },
							{ functionCall: { name: "lookup", args: { q: "a" } }, thoughtSignature: "sig-call" },
						],
					},
					{
						role: "user",
						parts: [{ functionResponse: { name: "lookup", response: { result: "ok" } } }, { text: "continue" }],
					},
				],
				tools: [
					{
						functionDeclarations: [
							{
								name: "lookup",
								description: "look something up",
								parametersJsonSchema: { type: "object", properties: { q: { type: "string" } } },
							},
						],
					},
				],
				toolConfig: { functionCallingConfig: { mode: "ANY", allowedFunctionNames: ["lookup"] } },
				generationConfig: {
					temperature: 0.2,
					maxOutputTokens: 128,
					topK: 3,
					stopSequences: ["STOP"],
					thinkingConfig: { thinkingLevel: "HIGH", includeThoughts: true },
					serviceTier: "priority",
				},
				cachedContent: "cachedContents/123",
			},
			undefined,
			{ modelId: "gemini-test", stream: true, alt: "sse" },
		);

		expect(parsed.modelId).toBe("gemini-test");
		expect(parsed.stream).toBe(true);
		expect(parsed.context.systemPrompt).toEqual(["system A\n\nsystem B"]);
		expect(parsed.context.messages).toHaveLength(4);

		const [user, assistant, tool, continuation] = parsed.context.messages;
		expect(user?.role).toBe("user");
		if (assistant?.role !== "assistant") throw new Error("expected assistant");
		expect(assistant.content[0]).toEqual({ type: "text", text: "calling" });
		const call = assistant.content[1];
		if (call?.type !== "toolCall") throw new Error("expected toolCall");
		expect(call.id).toBe("call_lookup_0");
		expect(call.name).toBe("lookup");
		expect(call.arguments).toEqual({ q: "a" });
		expect(call.thoughtSignature).toBe("sig-call");

		if (tool?.role !== "toolResult") throw new Error("expected toolResult");
		expect(tool.toolCallId).toBe("call_lookup_0");
		expect(tool.toolName).toBe("lookup");
		expect(tool.content).toEqual([{ type: "text", text: '{"result":"ok"}' }]);
		expect(continuation?.role).toBe("user");

		expect(parsed.context.tools).toHaveLength(1);
		expect(parsed.context.tools?.[0]?.name).toBe("lookup");
		expect(parsed.options).toMatchObject({
			temperature: 0.2,
			maxOutputTokens: 128,
			topK: 3,
			stopSequences: ["STOP"],
			reasoning: Effort.High,
			serviceTier: "priority",
			cachedContent: "cachedContents/123",
			toolChoice: { name: "lookup" },
		});
	});

	it("keeps explicit function call ids and functionResponse ids paired", () => {
		const parsed = parseRequest(
			{
				contents: [
					{ role: "user", parts: [{ text: "go" }] },
					{ role: "model", parts: [{ functionCall: { id: "call_explicit", name: "do", args: {} } }] },
					{
						role: "user",
						parts: [{ functionResponse: { id: "call_explicit", name: "do", response: { ok: true } } }],
					},
				],
			},
			undefined,
			{ modelId: "gemini-test" },
		);
		const tool = parsed.context.messages.find(message => message.role === "toolResult");
		if (tool?.role !== "toolResult") throw new Error("expected toolResult");
		expect(tool.toolCallId).toBe("call_explicit");
		expect(tool.content).toEqual([{ type: "text", text: '{"ok":true}' }]);
	});

	it("preserves inline media and file references", () => {
		const parsed = parseRequest(
			{
				contents: [
					{
						role: "user",
						parts: [
							{ text: "see" },
							{ inlineData: { mimeType: "image/png", data: "aaaa" } },
							{ fileData: { mimeType: "video/mp4", fileUri: "https://example.test/v.mp4" } },
						],
					},
				],
			},
			undefined,
			{ modelId: "gemini-test" },
		);
		const user = parsed.context.messages[0];
		if (user?.role !== "user" || typeof user.content === "string") throw new Error("expected parts");
		expect(user.content[0]).toEqual({ type: "text", text: "see" });
		expect(user.content[1]).toEqual({ type: "image", data: "aaaa", mimeType: "image/png" });
		expect(user.content[2]).toMatchObject({
			type: "video",
			data: "",
			mimeType: "video/mp4",
			providerFile: { provider: "google", uri: "https://example.test/v.mp4" },
		});
	});

	it("requires contents and alt=sse for streaming", () => {
		expect(() => parseRequest({}, undefined, { modelId: "gemini-test" })).toThrow(/contents/);
		expect(() =>
			parseRequest({ contents: [] }, undefined, { modelId: "gemini-test", stream: true, alt: "json" }),
		).toThrow(/alt=sse/);
	});
});

describe("google-generative-ai encodeResponse", () => {
	it("serializes text, thought summary, tool calls, and usage", () => {
		const call: ToolCall = {
			type: "toolCall",
			id: "call_1",
			name: "lookup",
			arguments: { q: "a" },
			thoughtSignature: "sig-call",
		};
		const message = assistantMessage([
			{ type: "text", text: "hello" },
			{ type: "thinking", thinking: "reasoning", summary: true },
			call,
		]);
		message.usage = {
			input: 10,
			output: 5,
			cacheRead: 4,
			cacheWrite: 1,
			totalTokens: 20,
			reasoningTokens: 3,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		};
		message.responseId = "resp_1";

		const encoded = encodeResponse(message, "gemini-requested");
		expect(encoded.modelVersion).toBe("gemini-requested");
		expect(encoded.responseId).toBe("resp_1");
		expect(encoded.candidates).toEqual([
			{
				content: {
					role: "model",
					parts: [
						{ text: "hello" },
						{ text: "reasoning", thought: true },
						{
							functionCall: { name: "lookup", args: { q: "a" }, id: "call_1" },
							thoughtSignature: "sig-call",
						},
					],
				},
				finishReason: "STOP",
				index: 0,
			},
		]);
		expect(encoded.usageMetadata).toEqual({
			promptTokenCount: 15,
			candidatesTokenCount: 5,
			totalTokenCount: 20,
			cachedContentTokenCount: 4,
			thoughtsTokenCount: 3,
		});
	});
});

describe("google-generative-ai encodeStream", () => {
	it("emits Gemini SSE chunks and a terminal finish/usage chunk", async () => {
		const call: ToolCall = {
			type: "toolCall",
			id: "call_stream",
			name: "lookup",
			arguments: { q: "a" },
			thoughtSignature: "sig-stream",
		};
		const partial = assistantMessage([{ type: "text", text: "Hel" }]);
		const final = assistantMessage([{ type: "text", text: "Hello" }, call]);
		final.usage = { ...zeroUsage(), input: 2, output: 1, totalTokens: 3 };
		final.responseId = "resp_stream";
		const stream = encodeStream(
			eventStream(
				[
					{ type: "start", partial },
					{ type: "text_start", contentIndex: 0, partial },
					{ type: "text_delta", contentIndex: 0, delta: "Hel", partial },
					{ type: "text_delta", contentIndex: 0, delta: "lo", partial },
					{ type: "toolcall_end", contentIndex: 1, toolCall: call, partial: final },
					{
						type: "done",
						reason: "toolUse",
						message: final,
					},
				],
				final,
			),
			"gemini-requested",
		);

		const frames = ssePayloads(await collectStream(stream));
		expect(frames).toHaveLength(4);
		expect(frames[0]?.candidates).toMatchObject([{ content: { parts: [{ text: "Hel" }] } }]);
		expect(frames[1]?.candidates).toMatchObject([{ content: { parts: [{ text: "lo" }] } }]);
		expect(frames[2]?.candidates).toMatchObject([
			{
				content: {
					parts: [
						{
							functionCall: { name: "lookup", args: { q: "a" }, id: "call_stream" },
							thoughtSignature: "sig-stream",
						},
					],
				},
			},
		]);
		expect(frames[3]).toMatchObject({
			candidates: [{ finishReason: "STOP", content: { parts: [] } }],
			modelVersion: "gemini-requested",
			responseId: "resp_stream",
			usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 1, totalTokenCount: 3 },
		});
	});
});

describe("auth-gateway Gemini route", () => {
	it("accepts x-goog-api-key and the path model, returning a Gemini response", async () => {
		registerMockApi();
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), "gw-gemini-"));
		const storage = await AuthStorage.create(path.join(dir, "auth.db"));
		storage.keys.setRuntime("openai", "test-key");
		const mock = createMockModel({ provider: "openai", id: "mock/gemini" });
		mock.push({ content: ["hello from mock"] });
		const gateway = startAuthGateway({
			bind: "127.0.0.1:0",
			bearerTokens: ["test-token"],
			storage,
			resolveModel: () => mock.model,
			version: "test",
		});

		try {
			const response = await fetch(`${gateway.url}/v1beta/models/mock/gemini:generateContent`, {
				method: "POST",
				headers: { "Content-Type": "application/json", "x-goog-api-key": "test-token" },
				body: JSON.stringify({
					contents: [{ role: "user", parts: [{ text: "hi" }] }],
					generationConfig: { temperature: 0.1 },
				}),
			});
			expect(response.status).toBe(200);
			const body = (await response.json()) as {
				candidates: Array<{ content: { parts: Array<{ text?: string }> } }>;
			};
			expect(body.candidates[0]?.content.parts[0]?.text).toBe("hello from mock");
			expect(mock.calls).toHaveLength(1);
			expect(mock.calls[0]?.context.messages[0]?.role).toBe("user");
		} finally {
			await gateway.close();
			storage.close();
			await fs.rm(dir, { recursive: true, force: true });
			clearCustomApis();
		}
	});

	it("streams via streamGenerateContent?alt=sse", async () => {
		registerMockApi();
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), "gw-gemini-stream-"));
		const storage = await AuthStorage.create(path.join(dir, "auth.db"));
		storage.keys.setRuntime("openai", "test-key");
		const mock = createMockModel({ provider: "openai", id: "mock/gemini-stream" });
		mock.push({ content: ["streamed"] });
		const gateway = startAuthGateway({
			bind: "127.0.0.1:0",
			bearerTokens: ["test-token"],
			storage,
			resolveModel: () => mock.model,
			version: "test",
		});

		try {
			const response = await fetch(`${gateway.url}/v1beta/models/mock/gemini-stream:streamGenerateContent?alt=sse`, {
				method: "POST",
				headers: { "Content-Type": "application/json", "x-goog-api-key": "test-token" },
				body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "hi" }] }] }),
			});
			expect(response.status).toBe(200);
			expect(response.headers.get("content-type")).toContain("text/event-stream");
			const raw = await response.text();
			const frames = ssePayloads(raw);
			expect(frames.some(frame => JSON.stringify(frame).includes("streamed"))).toBe(true);
			expect(frames.at(-1)?.candidates).toMatchObject([{ finishReason: "STOP" }]);
		} finally {
			await gateway.close();
			storage.close();
			await fs.rm(dir, { recursive: true, force: true });
			clearCustomApis();
		}
	});

	it("rejects streaming without alt=sse and unauthorized callers with Gemini errors", async () => {
		const mock = createMockModel({ provider: "openai", id: "mock/gemini" });
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), "gw-gemini-errors-"));
		const storage = await AuthStorage.create(path.join(dir, "auth.db"));
		storage.keys.setRuntime("openai", "test-key");
		const gateway = startAuthGateway({
			bind: "127.0.0.1:0",
			bearerTokens: ["test-token"],
			storage,
			resolveModel: () => mock.model,
			version: "test",
		});

		try {
			const missingAlt = await fetch(`${gateway.url}/v1beta/models/mock/gemini:streamGenerateContent`, {
				method: "POST",
				headers: { "Content-Type": "application/json", "x-goog-api-key": "test-token" },
				body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "hi" }] }] }),
			});
			expect(missingAlt.status).toBe(400);
			expect(await missingAlt.json()).toMatchObject({
				error: { code: 400, status: "INVALID_ARGUMENT" },
			});

			const unauthorized = await fetch(`${gateway.url}/v1beta/models/mock/gemini:generateContent`, {
				method: "POST",
				headers: { "Content-Type": "application/json", "x-goog-api-key": "wrong" },
				body: JSON.stringify({ contents: [] }),
			});
			expect(unauthorized.status).toBe(401);
		} finally {
			await gateway.close();
			storage.close();
			await fs.rm(dir, { recursive: true, force: true });
			clearCustomApis();
		}
	});
});
