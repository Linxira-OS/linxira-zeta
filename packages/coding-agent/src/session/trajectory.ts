import type { AssistantMessage, ToolResultMessage } from "@linxiraos/pi-ai";
import { isRecord, sanitizeText, truncate } from "@linxiraos/pi-utils";
import type { SessionEntry, SessionMessageEntry } from "./session-entries";
import { isUserRequestEntry, textContent, userTurnDraft } from "./transcript/transcript-entry";

export type TrajectoryTurnStatus = "complete" | "failed" | "aborted" | "open";
export type TrajectoryStepKind = "assistant" | "tool" | "compaction";
export type TrajectoryStepStatus = "ok" | "error" | "aborted" | "open";

export interface TrajectoryStep {
	readonly id: string;
	readonly kind: TrajectoryStepKind;
	readonly label: string;
	readonly timestamp?: number;
	readonly durationMs?: number;
	readonly ttftMs?: number;
	readonly status: TrajectoryStepStatus;
	readonly preview?: string;
	readonly detail?: string;
	readonly model?: string;
	readonly stopReason?: string;
	readonly inputTokens?: number;
	readonly outputTokens?: number;
	readonly cacheReadTokens?: number;
	readonly cacheWriteTokens?: number;
	readonly totalTokens?: number;
	readonly toolCallId?: string;
	readonly toolName?: string;
	readonly toolError?: boolean;
	readonly toolArguments?: string;
}

export interface TrajectoryUsage {
	readonly input: number;
	readonly output: number;
	readonly cacheRead: number;
	readonly cacheWrite: number;
	readonly total: number;
}

export interface TrajectoryTurn {
	readonly id: string;
	readonly promptId?: string;
	readonly promptPreview: string;
	readonly promptMessage?: { readonly role: "user"; readonly at: number };
	readonly attachmentCount: number;
	readonly startedAt?: number;
	readonly endedAt?: number;
	readonly durationMs?: number;
	readonly status: TrajectoryTurnStatus;
	readonly steps: readonly TrajectoryStep[];
	readonly usage: TrajectoryUsage;
	readonly toolCalls: number;
	readonly toolErrors: number;
	readonly compactions: number;
}

export interface TrajectoryData {
	readonly turns: readonly TrajectoryTurn[];
	readonly usage: TrajectoryUsage;
	readonly startedAt?: number;
	readonly endedAt?: number;
	readonly durationMs?: number;
	readonly entryCount: number;
}

type MutableStep = { -readonly [K in keyof TrajectoryStep]: TrajectoryStep[K] };

interface WorkingUsage {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	total: number;
}

interface WorkingTurn {
	id: string;
	promptId?: string;
	promptPreview: string;
	promptMessage?: { role: "user"; at: number };
	attachmentCount: number;
	hasPrompt: boolean;
	startedAt?: number;
	endedAt?: number;
	steps: MutableStep[];
	usage: WorkingUsage;
}

const PREVIEW_MAX = 160;
const DETAIL_MAX = 400;
const TOOL_ARGUMENTS_MAX = 140;

function finiteNumber(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function previewText(text: string | undefined, max = PREVIEW_MAX): string | undefined {
	if (text === undefined) return undefined;
	const cleaned = sanitizeText(text).replace(/\s+/g, " ").trim();
	return cleaned ? truncate(cleaned, max) : undefined;
}

function detailText(text: string | undefined, max = DETAIL_MAX): string | undefined {
	if (text === undefined) return undefined;
	const cleaned = sanitizeText(text).trim();
	return cleaned ? truncate(cleaned, max) : undefined;
}

function entryTimestamp(entry: SessionEntry): number | undefined {
	if (entry.type === "message") {
		return "timestamp" in entry.message ? finiteNumber(entry.message.timestamp) : undefined;
	}
	if (typeof entry.timestamp !== "string") return undefined;
	const parsed = Date.parse(entry.timestamp);
	return Number.isFinite(parsed) ? parsed : undefined;
}

function countAttachments(content: unknown): number {
	if (!Array.isArray(content)) return 0;
	let count = 0;
	for (const block of content) {
		if (typeof block !== "object" || block === null) continue;
		const type = "type" in block ? block.type : undefined;
		if (type !== "text") count++;
	}
	return count;
}

function customTypeOf(entry: SessionEntry): string | undefined {
	if (entry.type === "custom_message") return entry.customType;
	if (entry.type === "message" && entry.message.role === "custom") {
		const message = entry.message;
		return "customType" in message && typeof message.customType === "string" ? message.customType : undefined;
	}
	return undefined;
}

function customContentOf(entry: SessionEntry): unknown {
	if (entry.type === "custom_message") return entry.content;
	if (entry.type === "message" && entry.message.role === "custom") {
		const message = entry.message;
		return "content" in message ? message.content : undefined;
	}
	return undefined;
}

function noteStart(turn: WorkingTurn, timestamp: number | undefined): void {
	if (turn.startedAt === undefined && timestamp !== undefined) turn.startedAt = timestamp;
}

function noteEnd(turn: WorkingTurn, timestamp: number | undefined): void {
	if (timestamp === undefined) return;
	if (turn.endedAt === undefined || timestamp > turn.endedAt) turn.endedAt = timestamp;
}

function usageRecordOf(value: unknown): WorkingUsage | undefined {
	if (!isRecord(value)) return undefined;
	const input = finiteNumber(value.input) ?? 0;
	const output = finiteNumber(value.output) ?? 0;
	const cacheRead = finiteNumber(value.cacheRead) ?? 0;
	const cacheWrite = finiteNumber(value.cacheWrite) ?? 0;
	const total = finiteNumber(value.totalTokens) ?? input + output + cacheRead + cacheWrite;
	return { input, output, cacheRead, cacheWrite, total };
}

function stringifyToolArguments(value: unknown): string | undefined {
	let serialized: string;
	try {
		const json = JSON.stringify(value);
		serialized = typeof json === "string" ? json : String(value ?? "");
	} catch {
		serialized = String(value ?? "");
	}
	const cleaned = sanitizeText(serialized).trim();
	return cleaned ? truncate(cleaned, TOOL_ARGUMENTS_MAX) : undefined;
}

function assistantStatus(message: AssistantMessage): TrajectoryStepStatus {
	if (
		message.stopReason === "error" ||
		(typeof message.errorMessage === "string" && message.errorMessage.length > 0)
	) {
		return "error";
	}
	if (message.stopReason === "aborted") return "aborted";
	return "ok";
}

function appendAssistant(entry: SessionMessageEntry, message: AssistantMessage, turn: WorkingTurn): void {
	const timestamp = finiteNumber(message.timestamp);
	const durationMs = finiteNumber(message.duration);
	const ttftMs = finiteNumber(message.ttft);
	const completedAt = finiteNumber(message.completedAt);
	const stopReason = typeof message.stopReason === "string" ? message.stopReason : undefined;
	const errorMessage =
		typeof message.errorMessage === "string" && message.errorMessage.length > 0 ? message.errorMessage : undefined;
	const status = assistantStatus(message);
	const provider = typeof message.provider === "string" ? message.provider : "";
	const model = typeof message.model === "string" ? message.model : "";
	const modelLabel = provider && model ? `${provider}/${model}` : model || provider || undefined;

	const step: MutableStep = {
		id: entry.id,
		kind: "assistant",
		label: "Assistant",
		status,
	};
	if (timestamp !== undefined) step.timestamp = timestamp;
	if (durationMs !== undefined) step.durationMs = durationMs;
	if (ttftMs !== undefined) step.ttftMs = ttftMs;
	const preview = previewText(textContent(message.content, " "));
	if (preview !== undefined) step.preview = preview;
	const detail = detailText([stopReason, errorMessage].filter((part): part is string => Boolean(part)).join(" · "));
	if (detail !== undefined) step.detail = detail;
	if (modelLabel !== undefined) step.model = modelLabel;
	if (stopReason !== undefined) step.stopReason = stopReason;

	const usage = usageRecordOf(message.usage);
	if (usage !== undefined) {
		step.inputTokens = usage.input;
		step.outputTokens = usage.output;
		step.cacheReadTokens = usage.cacheRead;
		step.cacheWriteTokens = usage.cacheWrite;
		step.totalTokens = usage.total;
		turn.usage.input += usage.input;
		turn.usage.output += usage.output;
		turn.usage.cacheRead += usage.cacheRead;
		turn.usage.cacheWrite += usage.cacheWrite;
		turn.usage.total += usage.total;
	}
	turn.steps.push(step);

	for (let index = 0; index < message.content.length; index++) {
		const block = message.content[index];
		if (block.type !== "toolCall") continue;
		const name = typeof block.name === "string" ? sanitizeText(block.name) : "";
		const toolStep: MutableStep = {
			id: `${entry.id}:tool:${index}`,
			kind: "tool",
			label: name || "tool",
			status: "open",
		};
		if (timestamp !== undefined) toolStep.timestamp = timestamp;
		if (name) toolStep.toolName = name;
		if (typeof block.id === "string") toolStep.toolCallId = block.id;
		const toolArguments = stringifyToolArguments(block.arguments);
		if (toolArguments !== undefined) toolStep.toolArguments = toolArguments;
		turn.steps.push(toolStep);
	}

	let assistantEnd: number | undefined;
	if (completedAt !== undefined) assistantEnd = completedAt;
	else if (durationMs !== undefined && timestamp !== undefined) assistantEnd = timestamp + durationMs;
	else assistantEnd = timestamp;
	noteEnd(turn, assistantEnd);
}

function findOpenToolStep(
	turns: WorkingTurn[],
	toolCallId: string,
): { step: MutableStep; turn: WorkingTurn } | undefined {
	for (let turnIndex = turns.length - 1; turnIndex >= 0; turnIndex--) {
		const turn = turns[turnIndex]!;
		for (let stepIndex = turn.steps.length - 1; stepIndex >= 0; stepIndex--) {
			const step = turn.steps[stepIndex]!;
			if (step.kind === "tool" && step.status === "open" && step.toolCallId === toolCallId) {
				return { step, turn };
			}
		}
	}
	return undefined;
}

function resultDetail(isError: boolean, text: string, nonTextTypes: readonly string[]): string | undefined {
	const parts: string[] = [];
	if (isError) {
		const errorText = sanitizeText(text).trim();
		parts.push(truncate(errorText || "Tool error", DETAIL_MAX - 60));
	}
	if (nonTextTypes.length > 0) parts.push(`Non-text content: ${nonTextTypes.join(", ")}`);
	return detailText(parts.join(" · "));
}

function handleToolResult(message: ToolResultMessage, turns: WorkingTurn[], currentTurn: WorkingTurn): void {
	const resultTimestamp = finiteNumber(message.timestamp);
	noteEnd(currentTurn, resultTimestamp);
	if (typeof message.toolCallId !== "string") return;
	const matched = findOpenToolStep(turns, message.toolCallId);
	if (matched === undefined) return;

	const isError = message.isError === true;
	const nonTextTypes: string[] = [];
	for (const block of message.content) {
		if (block.type !== "text") nonTextTypes.push(block.type);
	}
	const rawText = textContent(message.content, " ");

	const step = matched.step;
	step.status = isError ? "error" : "ok";
	step.toolError = isError;
	const preview = previewText(rawText);
	if (preview !== undefined) step.preview = preview;
	const detail = resultDetail(isError, rawText, nonTextTypes);
	if (detail !== undefined) step.detail = detail;
	const callTimestamp = finiteNumber(step.timestamp);
	if (callTimestamp !== undefined && resultTimestamp !== undefined && resultTimestamp >= callTimestamp) {
		step.durationMs = resultTimestamp - callTimestamp;
	}
	if (matched.turn !== currentTurn) noteEnd(matched.turn, resultTimestamp);
}

function appendCompaction(
	entry: Extract<SessionEntry, { type: "compaction" }>,
	timestamp: number | undefined,
	turn: WorkingTurn,
): void {
	const step: MutableStep = {
		id: entry.id,
		kind: "compaction",
		label: "Compaction",
		status: "ok",
	};
	if (timestamp !== undefined) step.timestamp = timestamp;
	const summary = entry.summary || entry.shortSummary;
	const preview = previewText(typeof summary === "string" ? summary : undefined);
	if (preview !== undefined) step.preview = preview;
	const detailParts: string[] = [];
	if (typeof entry.method === "string" && entry.method.length > 0) detailParts.push(`method: ${entry.method}`);
	const tokensBefore = finiteNumber(entry.tokensBefore);
	if (tokensBefore !== undefined) detailParts.push(`tokensBefore: ${tokensBefore}`);
	const tokensAfter = finiteNumber(entry.tokensAfter);
	if (tokensAfter !== undefined) detailParts.push(`tokensAfter: ${tokensAfter}`);
	const detail = detailText(detailParts.join(" · "), 240);
	if (detail !== undefined) step.detail = detail;
	turn.steps.push(step);
	noteEnd(turn, timestamp);
}

function startUserTurn(entry: SessionEntry, timestamp: number | undefined): WorkingTurn {
	let promptPreview: string | undefined;
	let promptMessage: { role: "user"; at: number } | undefined;
	let attachmentCount = 0;

	if (entry.type === "message" && entry.message.role === "user") {
		const message = entry.message;
		const messageTimestamp = finiteNumber(message.timestamp);
		promptPreview = previewText(textContent(message.content, " "));
		if (messageTimestamp !== undefined) promptMessage = { role: "user", at: messageTimestamp };
		attachmentCount = countAttachments(message.content);
	} else if (entry.type === "message" || entry.type === "custom_message") {
		promptPreview = previewText(userTurnDraft(entry));
		if (promptPreview === undefined) promptPreview = previewText(customTypeOf(entry));
		attachmentCount = countAttachments(customContentOf(entry));
	}

	const turn: WorkingTurn = {
		id: entry.id,
		promptId: entry.id,
		promptPreview: promptPreview ?? "",
		attachmentCount,
		hasPrompt: true,
		steps: [],
		usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
	if (promptMessage !== undefined) turn.promptMessage = promptMessage;
	noteStart(turn, timestamp);
	return turn;
}

function createPreambleTurn(entries: readonly SessionEntry[]): WorkingTurn {
	return {
		id: entries[0]?.id ?? "",
		promptPreview: "Session start",
		attachmentCount: 0,
		hasPrompt: false,
		steps: [],
		usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
}

function finalizeTurn(turn: WorkingTurn, isLastTurn: boolean, live: boolean): TrajectoryTurn {
	const assistantSteps = turn.steps.filter(step => step.kind === "assistant");
	const anyAssistantFailed = assistantSteps.some(step => step.status === "error");
	const anyAssistantAborted = assistantSteps.some(step => step.status === "aborted");
	const anyToolOpen = turn.steps.some(step => step.kind === "tool" && step.status === "open");
	const hasTerminalAssistant = assistantSteps.some(step => step.status === "ok" && step.stopReason !== "toolUse");
	const expectsAssistant = turn.hasPrompt || assistantSteps.length > 0;

	let status: TrajectoryTurnStatus;
	if (anyAssistantFailed) status = "failed";
	else if (anyAssistantAborted) status = "aborted";
	else if (anyToolOpen) status = "open";
	else if (expectsAssistant && !hasTerminalAssistant) status = "open";
	else if (live && isLastTurn && !hasTerminalAssistant) status = "open";
	else status = "complete";

	const durationMs =
		turn.startedAt !== undefined && turn.endedAt !== undefined && turn.endedAt >= turn.startedAt
			? turn.endedAt - turn.startedAt
			: undefined;

	let toolCalls = 0;
	let toolErrors = 0;
	let compactions = 0;
	for (const step of turn.steps) {
		if (step.kind === "tool") {
			toolCalls++;
			if (step.status === "error" || step.toolError === true) toolErrors++;
		} else if (step.kind === "compaction") {
			compactions++;
		}
	}

	return {
		id: turn.id,
		...(turn.promptId !== undefined ? { promptId: turn.promptId } : {}),
		promptPreview: turn.promptPreview,
		...(turn.promptMessage !== undefined ? { promptMessage: turn.promptMessage } : {}),
		attachmentCount: turn.attachmentCount,
		...(turn.startedAt !== undefined ? { startedAt: turn.startedAt } : {}),
		...(turn.endedAt !== undefined ? { endedAt: turn.endedAt } : {}),
		...(durationMs !== undefined ? { durationMs } : {}),
		status,
		steps: turn.steps,
		usage: {
			input: turn.usage.input,
			output: turn.usage.output,
			cacheRead: turn.usage.cacheRead,
			cacheWrite: turn.usage.cacheWrite,
			total: turn.usage.total,
		},
		toolCalls,
		toolErrors,
		compactions,
	};
}

export function buildSessionTrajectory(
	entries: readonly SessionEntry[],
	options?: { readonly live?: boolean },
): TrajectoryData {
	const turns: WorkingTurn[] = [];
	let currentTurn: WorkingTurn | undefined;
	const live = options?.live === true;

	for (const entry of entries) {
		const timestamp = entryTimestamp(entry);
		if (isUserRequestEntry(entry)) {
			currentTurn = startUserTurn(entry, timestamp);
			turns.push(currentTurn);
			continue;
		}

		if (currentTurn === undefined) {
			currentTurn = createPreambleTurn(entries);
			turns.push(currentTurn);
		}
		noteStart(currentTurn, timestamp);

		if (entry.type === "message") {
			const message = entry.message;
			if (message.role === "assistant") {
				appendAssistant(entry, message, currentTurn);
			} else if (message.role === "toolResult") {
				handleToolResult(message, turns, currentTurn);
			}
		} else if (entry.type === "compaction") {
			appendCompaction(entry, timestamp, currentTurn);
		}
	}

	const finalizedTurns = turns.map((turn, index) => finalizeTurn(turn, index === turns.length - 1, live));

	const usage: WorkingUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
	let startedAt: number | undefined;
	let endedAt: number | undefined;
	for (const turn of finalizedTurns) {
		usage.input += turn.usage.input;
		usage.output += turn.usage.output;
		usage.cacheRead += turn.usage.cacheRead;
		usage.cacheWrite += turn.usage.cacheWrite;
		usage.total += turn.usage.total;
		if (turn.startedAt !== undefined) {
			startedAt = startedAt === undefined ? turn.startedAt : Math.min(startedAt, turn.startedAt);
		}
		if (turn.endedAt !== undefined) {
			endedAt = endedAt === undefined ? turn.endedAt : Math.max(endedAt, turn.endedAt);
		}
	}
	const durationMs =
		startedAt !== undefined && endedAt !== undefined && endedAt >= startedAt ? endedAt - startedAt : undefined;

	return {
		turns: finalizedTurns,
		usage: {
			input: usage.input,
			output: usage.output,
			cacheRead: usage.cacheRead,
			cacheWrite: usage.cacheWrite,
			total: usage.total,
		},
		...(startedAt !== undefined ? { startedAt } : {}),
		...(endedAt !== undefined ? { endedAt } : {}),
		...(durationMs !== undefined ? { durationMs } : {}),
		entryCount: entries.length,
	};
}
