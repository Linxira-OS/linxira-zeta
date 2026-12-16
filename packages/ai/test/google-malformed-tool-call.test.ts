import { describe, expect, it } from "bun:test";
import * as AIError from "@linxiraos/pi-ai/error";
import { convertInteractionSteps, streamGoogleInteractions } from "@linxiraos/pi-ai/providers/google-interactions";
import { streamGoogle } from "@linxiraos/pi-ai/providers/google";
import { convertMessages } from "@linxiraos/pi-ai/providers/google-shared";
import type { AssistantMessage, Context, FetchImpl, Message, Model, Usage } from "@linxiraos/pi-ai/types";
import { buildModel } from "@linxiraos/pi-catalog/build";

const USAGE: Usage = {
	input: 0,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 0,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function genaiModel(id = "gemini-2.5-flash"): Model<"google-generative-ai"> {
	return buildModel({
		id,
		name: id,
		api: "google-generative-ai",
		provider: "google",
		baseUrl: "https://generativelanguage.googleapis.com/v1beta",
		reasoning: false,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 200_000,
		maxTokens: 32_000,
	});
}

function interactionsModel(id = "gemini-4-hydrogen"): Model<"google-interactions"> {
	return buildModel({
		id,
		name: id,
		api: "google-interactions",
		provider: "gemini-host",
		baseUrl: "https://generativelanguage.googleapis.com/v1beta",
		reasoning: true,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 1_048_576,
		maxTokens: 65_536,
	});
}

const userTurn: Context = { messages: [{ role: "user", content: "hi", timestamp: 1 }] };

function sse(...chunks: unknown[]): Response {
	const body = chunks.map(chunk => `data: ${JSON.stringify(chunk)}\n\n`).join("");
	return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

function frame(type: string, data: Record<string, unknown>): string {
	return `event: ${type}\ndata: ${JSON.stringify({ ...data, event_type: type })}\n\n`;
}

function interactionsSse(body: string): Response {
	return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

const malformedArgs = '{"path": "src/auth.py" "extra"}';

describe("Gemini malformed tool calls", () => {
	it("marks unparseable GenerateContent function-call arguments as a malformed function call", async () => {
		const fetch: FetchImpl = async () =>
			sse({
				candidates: [
					{
						content: { role: "model", parts: [{ functionCall: { name: "read", args: malformedArgs } }] },
						finishReason: "STOP",
					},
				],
			});
		const result = await streamGoogle(genaiModel(), userTurn, { apiKey: "k", fetch }).result();

		expect(result.stopReason).toBe("error");
		expect(AIError.is(result.errorId, AIError.Flag.MalformedFunctionCall)).toBe(true);
		expect(result.errorMessage).toContain("Malformed function call");
		expect(result.errorMessage).toContain('"read"');
		expect(result.errorMessage).toContain("Expected");
		const toolCall = result.content.find(block => block.type === "toolCall");
		expect(toolCall).toMatchObject({
			name: "read",
			arguments: { __parseError: expect.any(String), __rawJson: malformedArgs },
		});
	});

	it("surfaces the provider finishMessage when a MALFORMED_FUNCTION_CALL turn still fails", async () => {
		const reason = "The model emitted a function call outside the declared tools.";
		const fetch: FetchImpl = async () =>
			sse({
				candidates: [
					{
						content: { role: "model", parts: [] },
						finishReason: "MALFORMED_FUNCTION_CALL",
						finishMessage: reason,
					},
				],
			});
		const result = await streamGoogle(genaiModel(), userTurn, { apiKey: "k", fetch }).result();

		expect(result.stopReason).toBe("error");
		expect(AIError.is(result.errorId, AIError.Flag.MalformedFunctionCall)).toBe(true);
		expect(result.errorMessage).toContain("MALFORMED_FUNCTION_CALL");
		expect(result.errorMessage).toContain(reason);
	});

	it("marks unparseable Interactions function-call arguments as a malformed function call", async () => {
		const body = [
			frame("interaction.created", { interaction: { id: "", status: "in_progress" } }),
			frame("step.start", {
				index: 0,
				step: { id: "call_bad", type: "function_call", name: "read", arguments: {} },
			}),
			frame("step.delta", { index: 0, delta: { arguments: malformedArgs, type: "arguments_delta" } }),
			frame("step.stop", { index: 0 }),
			frame("interaction.completed", { interaction: { id: "", status: "requires_action" } }),
			"event: done\ndata: [DONE]\n\n",
		].join("");
		const result = await streamGoogleInteractions(interactionsModel(), userTurn, {
			apiKey: "k",
			fetch: async () => interactionsSse(body),
		}).result();

		expect(result.stopReason).toBe("error");
		expect(AIError.is(result.errorId, AIError.Flag.MalformedFunctionCall)).toBe(true);
		expect(result.errorMessage).toContain("Malformed function call");
		expect(result.errorMessage).toContain('"read"');
		const toolCall = result.content.find(block => block.type === "toolCall");
		expect(toolCall).toMatchObject({
			name: "read",
			arguments: { __parseError: expect.any(String), __rawJson: malformedArgs },
		});
	});

	it("enables drop-unparsed-tool-calls for Gemini", () => {
		const model = genaiModel();
		expect((model.compat as unknown as { dropUnparsedToolCalls?: boolean }).dropUnparsedToolCalls).toBe(true);
	});

	it("omits unparseable calls and their synthetic results from GenerateContent replay", () => {
		const assistant: AssistantMessage = {
			role: "assistant",
			api: "google-generative-ai",
			provider: "google",
			model: "gemini-2.5-flash",
			content: [
				{ type: "toolCall", id: "call_ok", name: "read", arguments: { path: "ok.ts" } },
				{
					type: "toolCall",
					id: "call_bad",
					name: "read",
					arguments: { __parseError: "Expected ',' or '}' in object", __rawJson: malformedArgs },
				},
			],
			usage: USAGE,
			stopReason: "error",
			timestamp: 2,
		};
		const messages: Message[] = [
			{ role: "user", content: "read files", timestamp: 1 },
			assistant,
			{
				role: "toolResult",
				toolCallId: "call_ok",
				toolName: "read",
				content: [{ type: "text", text: "ok contents" }],
				isError: false,
				timestamp: 3,
			},
			{
				role: "toolResult",
				toolCallId: "call_bad",
				toolName: "read",
				content: [{ type: "text", text: "Tool call was not executed." }],
				details: { __synthetic: true, source: "assistant_stop_error", executed: false },
				isError: true,
				timestamp: 4,
			},
			{ role: "developer", content: [{ type: "text", text: "Re-issue the call as valid JSON." }], timestamp: 5 },
		];

		const contents = convertMessages(genaiModel(), { messages });
		const serialized = JSON.stringify(contents);
		expect(serialized).toContain("ok.ts");
		expect(serialized).toContain("ok contents");
		expect(serialized).not.toContain("call_bad");
		expect(serialized).not.toContain("__parseError");
		expect(serialized).not.toContain("Tool call was not executed.");
		expect(serialized).toContain("Re-issue the call as valid JSON.");
	});

	it("omits unparseable calls and their results from Interactions replay", () => {
		const model = interactionsModel();
		const messages: Message[] = [
			{ role: "user", content: "read files", timestamp: 1 },
			{
				role: "assistant",
				api: "google-interactions",
				provider: "gemini-host",
				model: model.id,
				content: [
					{
						type: "toolCall",
						id: "call_bad",
						name: "read",
						arguments: { __parseError: "bad json", __rawJson: malformedArgs },
					},
				],
				usage: USAGE,
				stopReason: "error",
				timestamp: 2,
			},
			{
				role: "toolResult",
				toolCallId: "call_bad",
				toolName: "read",
				content: [{ type: "text", text: "Tool call was not executed." }],
				isError: true,
				timestamp: 3,
			},
		];

		const steps = convertInteractionSteps(model, { messages });
		expect(steps.some(step => step.type === "function_call")).toBe(false);
		expect(steps.some(step => step.type === "function_result")).toBe(false);
	});
});
