import { randomUUID } from "node:crypto";
import { Effort } from "@linxiraos/pi-catalog/effort";
import { asRecord, isRecord } from "@linxiraos/pi-utils/type-guards";
import * as AIError from "../error";
import type {
	AssistantMessage,
	AssistantMessageEventStream,
	AudioInputContent,
	Context,
	ImageContent,
	InputContent,
	Message,
	StopReason,
	TextContent,
	ThinkingContent,
	Tool,
	ToolCall,
	ToolResultMessage,
	UserMessage,
	VideoInputContent,
} from "../types";
import { isOpenAIServiceTier, resolvePromptCacheKey } from "../auth-gateway/http";
import type {
	AuthGatewayParseContext,
	AuthGatewayParsedRequest as ParsedRequest,
	AuthGatewayStreamControl,
} from "../auth-gateway/types";

export type { ParsedRequest };

/**
 * Gemini `generateContent` / `streamGenerateContent` ↔ pi-ai gateway
 * translation. The foreign wire is Google's REST shape; the canonical side is
 * the same `Context` every other gateway format produces.
 *
 * Inbound `contents` are walked as turns. Function calls in a `model` turn
 * become pi-ai `toolCall` blocks; function responses in a following `user`
 * turn become `toolResult` messages. Text, inline media, and file references
 * survive; controls with no pi-ai slot are accepted and ignored.
 */

const GEMINI_API = "google-generative-ai" as const;

function asString(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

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

function makeUserMessage(parts: InputContent[], timestamp: number): UserMessage {
	return {
		role: "user",
		content: parts.length === 1 && parts[0]?.type === "text" ? parts[0].text : parts,
		timestamp,
	};
}

function makeAssistantMessage(
	content: AssistantMessage["content"],
	modelId: string,
	timestamp: number,
): AssistantMessage {
	return {
		role: "assistant",
		content,
		api: GEMINI_API,
		provider: "google",
		model: modelId,
		usage: zeroUsage(),
		stopReason: content.some(part => part.type === "toolCall") ? "toolUse" : "stop",
		timestamp,
	};
}

function mediaPart(
	mimeType: string,
	data: string,
	providerFile?: { provider: "google"; uri?: string },
): ImageContent | AudioInputContent | VideoInputContent | TextContent {
	if (mimeType.startsWith("image/")) {
		return { type: "image", data, mimeType, ...(providerFile ? { providerFile } : {}) };
	}
	if (mimeType.startsWith("audio/")) {
		return { type: "audio", data, mimeType, ...(providerFile ? { providerFile } : {}) };
	}
	if (mimeType.startsWith("video/")) {
		return { type: "video", data, mimeType, ...(providerFile ? { providerFile } : {}) };
	}
	return { type: "text", text: `[Gemini ${mimeType || "binary"} content omitted]` };
}

function parseInlineData(part: Record<string, unknown>): InputContent | undefined {
	const inline = asRecord(part.inlineData);
	if (!inline) return undefined;
	const mimeType = asString(inline.mimeType) ?? "application/octet-stream";
	const data = asString(inline.data);
	if (data === undefined) return undefined;
	return mediaPart(mimeType, data);
}

function parseFileData(part: Record<string, unknown>): InputContent | undefined {
	const file = asRecord(part.fileData);
	if (!file) return undefined;
	const uri = asString(file.fileUri);
	if (uri === undefined || uri.length === 0) return undefined;
	const mimeType = asString(file.mimeType) ?? "application/octet-stream";
	return mediaPart(mimeType, "", { provider: "google", uri });
}

function parseInputPart(part: Record<string, unknown>): InputContent | undefined {
	const text = asString(part.text);
	if (text !== undefined) return { type: "text", text };
	return parseInlineData(part) ?? parseFileData(part);
}

function jsonText(value: unknown): string {
	if (typeof value === "string") return value;
	try {
		const encoded = JSON.stringify(value ?? {});
		return encoded ?? "{}";
	} catch {
		return "{}";
	}
}

function functionResponseIsError(response: unknown): boolean {
	const record = asRecord(response);
	if (!record) return false;
	return record.isError === true || record.is_error === true || record.error !== undefined;
}

function functionResponseParts(responsePart: Record<string, unknown>, fallbackResponse: unknown): InputContent[] {
	const parts: InputContent[] = [];
	if (Array.isArray(responsePart.parts)) {
		for (const raw of responsePart.parts) {
			const part = asRecord(raw);
			if (!part) continue;
			const parsed = parseInputPart(part);
			if (parsed) parts.push(parsed);
		}
	}
	if (parts.length > 0) return parts;
	return [{ type: "text", text: jsonText(fallbackResponse) }];
}

function buildSystemPrompt(raw: unknown): string[] | undefined {
	if (typeof raw === "string") {
		return raw.length > 0 ? [raw] : undefined;
	}
	const instruction = asRecord(raw);
	if (!instruction || !Array.isArray(instruction.parts)) return undefined;
	const texts: string[] = [];
	for (const rawPart of instruction.parts) {
		const part = asRecord(rawPart);
		const text = part ? asString(part.text) : undefined;
		if (text !== undefined && text.length > 0) texts.push(text);
	}
	return texts.length > 0 ? [texts.join("\n\n")] : undefined;
}

function buildTools(raw: unknown): Tool[] | undefined {
	if (!Array.isArray(raw)) return undefined;
	const tools: Tool[] = [];
	for (const rawGroup of raw) {
		const group = asRecord(rawGroup);
		if (!group || !Array.isArray(group.functionDeclarations)) continue;
		for (const rawDeclaration of group.functionDeclarations) {
			const declaration = asRecord(rawDeclaration);
			const name = declaration ? asString(declaration.name) : undefined;
			if (!declaration || name === undefined || name.length === 0) continue;
			const parameters =
				asRecord(declaration.parametersJsonSchema) ??
				asRecord(declaration.parameters) ??
				({ type: "object", properties: {} } as Record<string, unknown>);
			tools.push({
				name,
				description: asString(declaration.description) ?? "",
				parameters: parameters as Tool["parameters"],
			});
		}
	}
	return tools.length > 0 ? tools : undefined;
}

function buildToolChoice(raw: unknown): ParsedRequest["options"]["toolChoice"] {
	const toolConfig = asRecord(raw);
	const functionCalling = toolConfig ? asRecord(toolConfig.functionCallingConfig) : undefined;
	const mode = functionCalling ? asString(functionCalling.mode) : undefined;
	if (mode === "NONE") return "none";
	if (mode === "ANY") {
		const names = Array.isArray(functionCalling?.allowedFunctionNames)
			? functionCalling.allowedFunctionNames.filter(
					(name): name is string => typeof name === "string" && name.length > 0,
				)
			: [];
		if (names.length === 1) return { name: names[0]! };
		return "required";
	}
	if (mode === "AUTO") return "auto";
	return undefined;
}

function mapThinkingLevel(value: unknown): Effort | undefined {
	switch (value) {
		case "MINIMAL":
			return Effort.Minimal;
		case "LOW":
			return Effort.Low;
		case "MEDIUM":
			return Effort.Medium;
		case "HIGH":
			return Effort.High;
		case "xhigh":
			return Effort.XHigh;
		default:
			return undefined;
	}
}

function parseGenerationConfig(raw: unknown, options: ParsedRequest["options"]): void {
	const config = asRecord(raw);
	if (!config) return;
	options.maxOutputTokens = asNumber(config.maxOutputTokens) ?? options.maxOutputTokens;
	options.temperature = asNumber(config.temperature) ?? options.temperature;
	options.topP = asNumber(config.topP) ?? options.topP;
	options.topK = asNumber(config.topK) ?? options.topK;
	options.presencePenalty = asNumber(config.presencePenalty) ?? options.presencePenalty;
	options.frequencyPenalty = asNumber(config.frequencyPenalty) ?? options.frequencyPenalty;
	options.seed = asNumber(config.seed) ?? options.seed;

	if (Array.isArray(config.stopSequences)) {
		const stops = config.stopSequences.filter(value => typeof value === "string");
		if (stops.length > 0) options.stopSequences = stops;
	}

	const thinking = asRecord(config.thinkingConfig);
	if (thinking) {
		const level = mapThinkingLevel(thinking.thinkingLevel);
		if (level !== undefined) options.reasoning = level;
		const budget = asNumber(thinking.thinkingBudget);
		if (budget !== undefined && budget > 0) options.explicitThinkingBudgetTokens = budget;
		if (thinking.includeThoughts === false) options.hideThinkingSummary = true;
	}

	const serviceTier = asString(config.serviceTier);
	if (serviceTier !== undefined && isOpenAIServiceTier(serviceTier)) {
		options.serviceTier = serviceTier;
	}
}

type PendingCalls = Map<string, string[]>;

function parseContents(rawContents: unknown[], modelId: string, pending: PendingCalls): Message[] {
	const messages: Message[] = [];
	const now = Date.now();
	let userParts: InputContent[] = [];
	let callSequence = 0;

	const flushUser = (): void => {
		if (userParts.length === 0) return;
		messages.push(makeUserMessage(userParts, now));
		userParts = [];
	};

	for (const rawContent of rawContents) {
		const content = asRecord(rawContent);
		if (!content) continue;
		const role = asString(content.role) ?? "user";
		const parts = Array.isArray(content.parts) ? content.parts : [];

		if (role === "model" || role === "assistant") {
			flushUser();
			const assistantContent: AssistantMessage["content"] = [];
			for (const rawPart of parts) {
				const part = asRecord(rawPart);
				if (!part) continue;
				const signature = asString(part.thoughtSignature);
				const text = asString(part.text);
				if (text !== undefined) {
					if (part.thought === true) {
						const thinking: ThinkingContent = {
							type: "thinking",
							thinking: text,
							summary: true,
							...(signature ? { thinkingSignature: signature } : {}),
						};
						assistantContent.push(thinking);
					} else {
						const textContent: TextContent = {
							type: "text",
							text,
							...(signature ? { textSignature: signature } : {}),
						};
						assistantContent.push(textContent);
					}
				}

				const functionCall = asRecord(part.functionCall);
				const callName = functionCall ? asString(functionCall.name) : undefined;
				if (functionCall && callName !== undefined && callName.length > 0) {
					const explicitId = asString(functionCall.id);
					const id =
						explicitId !== undefined && explicitId.length > 0 ? explicitId : `call_${callName}_${callSequence++}`;
					const call: ToolCall = {
						type: "toolCall",
						id,
						name: callName,
						arguments: asRecord(functionCall.args) ?? {},
						...(signature ? { thoughtSignature: signature } : {}),
					};
					assistantContent.push(call);
					const queue = pending.get(callName) ?? [];
					queue.push(id);
					pending.set(callName, queue);
				}

				const inline = parseInlineData(part);
				if (inline) {
					if (inline.type === "image") assistantContent.push(inline);
					else assistantContent.push({ type: "text", text: `[Gemini model ${inline.type} output omitted]` });
				}
				const file = parseFileData(part);
				if (file) {
					if (file.type === "image") assistantContent.push(file);
					else assistantContent.push({ type: "text", text: `[Gemini model ${file.type} output omitted]` });
				}
			}
			if (assistantContent.length > 0) {
				messages.push(makeAssistantMessage(assistantContent, modelId, now));
			}
			continue;
		}

		for (const rawPart of parts) {
			const part = asRecord(rawPart);
			if (!part) continue;
			const functionResponse = asRecord(part.functionResponse);
			if (functionResponse) {
				flushUser();
				const name = asString(functionResponse.name) ?? "unknown";
				const explicitId = asString(functionResponse.id);
				let toolCallId = explicitId !== undefined && explicitId.length > 0 ? explicitId : undefined;
				if (toolCallId === undefined) {
					const queue = pending.get(name);
					toolCallId = queue?.shift();
				}
				toolCallId ??= `call_${name}`;
				const result: ToolResultMessage = {
					role: "toolResult",
					toolCallId,
					toolName: name,
					content: functionResponseParts(functionResponse, functionResponse.response),
					isError: functionResponseIsError(functionResponse.response),
					timestamp: now,
				};
				messages.push(result);
				continue;
			}
			const input = parseInputPart(part);
			if (input) userParts.push(input);
		}
		flushUser();
	}

	flushUser();
	return messages;
}

// ---------------------------------------------------------------------------
// Inbound parsing
// ---------------------------------------------------------------------------

export function parseRequest(body: unknown, headers?: Headers, context?: AuthGatewayParseContext): ParsedRequest {
	const request = asRecord(body);
	if (!request) {
		throw new AIError.ValidationError("google-generative-ai: request body must be a JSON object");
	}
	const modelId = context?.modelId ?? asString(request.model) ?? asString(request.modelId);
	if (modelId === undefined || modelId.length === 0) {
		throw new AIError.ValidationError("google-generative-ai: missing `model` path or body field");
	}
	if (!Array.isArray(request.contents)) {
		throw new AIError.ValidationError("google-generative-ai: `contents` must be an array");
	}
	const stream = context?.stream ?? request.stream === true;
	if (stream && context?.alt !== "sse") {
		throw new AIError.ValidationError("google-generative-ai: streaming requires `alt=sse`");
	}

	const pending: PendingCalls = new Map();
	const messages = parseContents(request.contents, modelId, pending);
	const systemPrompt = buildSystemPrompt(request.systemInstruction);
	const tools = buildTools(request.tools);

	const options: ParsedRequest["options"] = {};
	parseGenerationConfig(request.generationConfig, options);
	const rootServiceTier = asString(request.serviceTier);
	if (rootServiceTier !== undefined && isOpenAIServiceTier(rootServiceTier)) {
		options.serviceTier = rootServiceTier;
	}
	const cachedContent = asString(request.cachedContent);
	if (cachedContent !== undefined) options.cachedContent = cachedContent;
	const promptCacheKey = resolvePromptCacheKey(request, headers);
	if (promptCacheKey !== undefined) options.promptCacheKey = promptCacheKey;
	const toolChoice = buildToolChoice(request.toolConfig);
	if (toolChoice !== undefined) options.toolChoice = toolChoice;

	const contextValue: Context = {
		messages,
		...(systemPrompt ? { systemPrompt } : {}),
		...(tools ? { tools } : {}),
	};

	return {
		modelId,
		context: contextValue,
		stream,
		options,
	};
}

// ---------------------------------------------------------------------------
// Outbound encoding
// ---------------------------------------------------------------------------

type GeminiPart = Record<string, unknown>;

function toolArguments(argumentsValue: Record<string, unknown>): Record<string, unknown> {
	if (typeof argumentsValue.__raw === "string" && Object.keys(argumentsValue).length === 1) {
		try {
			const parsed: unknown = JSON.parse(argumentsValue.__raw);
			if (isRecord(parsed)) return parsed;
		} catch {
			// Keep the original fail-open object.
		}
	}
	return argumentsValue;
}

function encodeParts(message: AssistantMessage): GeminiPart[] {
	const parts: GeminiPart[] = [];
	for (const part of message.content) {
		switch (part.type) {
			case "text":
				parts.push({
					text: part.text,
					...(part.textSignature ? { thoughtSignature: part.textSignature } : {}),
				});
				break;
			case "thinking":
				parts.push({
					text: part.thinking,
					thought: true,
					...(part.thinkingSignature ? { thoughtSignature: part.thinkingSignature } : {}),
				});
				break;
			case "toolCall":
				parts.push({
					functionCall: {
						name: part.name,
						args: toolArguments(part.arguments),
						...(part.id ? { id: part.id } : {}),
					},
					...(part.thoughtSignature ? { thoughtSignature: part.thoughtSignature } : {}),
				});
				break;
			case "image":
				if (part.providerFile?.provider === "google" && part.providerFile.uri) {
					parts.push({ fileData: { mimeType: part.mimeType, fileUri: part.providerFile.uri } });
				} else {
					parts.push({ inlineData: { mimeType: part.mimeType, data: part.data } });
				}
				break;
			default:
				break;
		}
	}
	return parts;
}

function mapFinishReason(reason: StopReason, hasToolCalls: boolean): string {
	if (reason === "length") return "MAX_TOKENS";
	if (reason === "toolUse" || hasToolCalls) return "STOP";
	if (reason === "error" || reason === "aborted") return "OTHER";
	return "STOP";
}

function buildUsageMetadata(message: AssistantMessage): Record<string, unknown> {
	const promptTokens = message.usage.input + message.usage.cacheRead + message.usage.cacheWrite;
	const usage: Record<string, unknown> = {
		promptTokenCount: promptTokens,
		candidatesTokenCount: message.usage.output,
		totalTokenCount: message.usage.totalTokens || promptTokens + message.usage.output,
	};
	if (message.usage.cacheRead > 0) usage.cachedContentTokenCount = message.usage.cacheRead;
	if (message.usage.reasoningTokens !== undefined) {
		usage.thoughtsTokenCount = message.usage.reasoningTokens;
	}
	return usage;
}

export function encodeResponse(message: AssistantMessage, requestedModelId: string): Record<string, unknown> {
	const parts = encodeParts(message);
	const hasToolCalls = message.content.some(part => part.type === "toolCall");
	return {
		candidates: [
			{
				content: { role: "model", parts },
				finishReason: mapFinishReason(message.stopReason, hasToolCalls),
				index: 0,
			},
		],
		usageMetadata: buildUsageMetadata(message),
		modelVersion: requestedModelId,
		responseId: message.responseId ?? `resp_${randomUUID()}`,
	};
}

const STREAM_KEEPALIVE_INTERVAL_MS = 15_000;
const SSE_KEEPALIVE = ": keepalive\n\n";

export function encodeStream(
	events: AssistantMessageEventStream,
	requestedModelId: string,
	_options?: ParsedRequest["options"],
	control?: AuthGatewayStreamControl,
): ReadableStream<Uint8Array> {
	const encoder = new TextEncoder();
	let cancelled = control?.signal?.aborted === true;
	const markCancelled = (): void => {
		cancelled = true;
	};
	control?.signal?.addEventListener("abort", markCancelled, { once: true });
	let keepaliveTimer: NodeJS.Timeout | undefined;
	const stopKeepalive = (): void => {
		if (keepaliveTimer === undefined) return;
		clearInterval(keepaliveTimer);
		keepaliveTimer = undefined;
	};

	const chunk = (
		parts: GeminiPart[],
		extra?: {
			finishReason?: string;
			usageMetadata?: Record<string, unknown>;
			responseId?: string;
			modelVersion?: string;
		},
	): Record<string, unknown> => ({
		candidates: [
			{
				content: { role: "model", parts },
				...(extra?.finishReason ? { finishReason: extra.finishReason } : {}),
				index: 0,
			},
		],
		...(extra?.usageMetadata ? { usageMetadata: extra.usageMetadata } : {}),
		...(extra?.responseId ? { responseId: extra.responseId } : {}),
		...(extra?.modelVersion ? { modelVersion: extra.modelVersion } : {}),
	});

	return new ReadableStream<Uint8Array>({
		async start(controller) {
			const writeSse = (payload: unknown): void => {
				if (!cancelled) controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
			};

			keepaliveTimer = setInterval(() => {
				try {
					if (cancelled) {
						stopKeepalive();
						return;
					}
					controller.enqueue(encoder.encode(SSE_KEEPALIVE));
				} catch {
					stopKeepalive();
				}
			}, STREAM_KEEPALIVE_INTERVAL_MS);

			try {
				if (cancelled) {
					controller.close();
					return;
				}

				for await (const event of events) {
					if (cancelled) return;
					switch (event.type) {
						case "text_delta":
							if (event.delta.length > 0) writeSse(chunk([{ text: event.delta }]));
							break;
						case "thinking_delta":
							if (event.delta.length > 0) {
								writeSse(chunk([{ text: event.delta, thought: true }]));
							}
							break;
						case "thinking_end": {
							const thinking = event.partial.content[event.contentIndex];
							if (thinking?.type === "thinking" && thinking.thinkingSignature) {
								writeSse(
									chunk([
										{
											text: "",
											thought: true,
											thoughtSignature: thinking.thinkingSignature,
										},
									]),
								);
							}
							break;
						}
						case "toolcall_end":
							writeSse(
								chunk([
									{
										functionCall: {
											name: event.toolCall.name,
											args: toolArguments(event.toolCall.arguments),
											...(event.toolCall.id ? { id: event.toolCall.id } : {}),
										},
										...(event.toolCall.thoughtSignature
											? { thoughtSignature: event.toolCall.thoughtSignature }
											: {}),
									},
								]),
							);
							break;
						case "done": {
							const hasToolCalls = event.message.content.some(part => part.type === "toolCall");
							writeSse(
								chunk([], {
									finishReason: mapFinishReason(event.reason, hasToolCalls),
									usageMetadata: buildUsageMetadata(event.message),
									responseId: event.message.responseId ?? `resp_${randomUUID()}`,
									modelVersion: requestedModelId,
								}),
							);
							stopKeepalive();
							controller.close();
							return;
						}
						case "error": {
							const status = event.error.errorStatus ?? 500;
							writeSse({
								error: {
									code: status,
									message: event.error.errorMessage ?? "stream error",
									status: geminiStatus(status, "upstream_error"),
								},
							});
							stopKeepalive();
							controller.close();
							return;
						}
						default:
							break;
					}
				}
				stopKeepalive();
				controller.close();
			} catch (error) {
				stopKeepalive();
				writeSse({
					error: {
						code: 500,
						message: error instanceof Error ? error.message : String(error),
						status: "INTERNAL",
					},
				});
				controller.close();
			}
		},
		cancel() {
			cancelled = true;
			stopKeepalive();
		},
	});
}

function geminiStatus(status: number, type: string): string {
	if (type === "request_aborted") return "CANCELLED";
	switch (status) {
		case 400:
			return "INVALID_ARGUMENT";
		case 401:
			return "UNAUTHENTICATED";
		case 403:
			return "PERMISSION_DENIED";
		case 404:
			return "NOT_FOUND";
		case 429:
			return "RESOURCE_EXHAUSTED";
		case 499:
			return "CANCELLED";
		case 500:
			return "INTERNAL";
		case 503:
			return "UNAVAILABLE";
		default:
			return type.toUpperCase();
	}
}

export function formatError(status: number, type: string, message: string): Response {
	return new Response(
		JSON.stringify({
			error: {
				code: status,
				message,
				status: geminiStatus(status, type),
			},
		}),
		{
			status,
			headers: {
				"Content-Type": "application/json; charset=utf-8",
				"Cache-Control": "no-store",
			},
		},
	);
}
