/**
 * Per-response telemetry (TTFT / duration / tokens / cost / throughput)
 * extracted from the trailing assistant message. The turn footer reads its
 * turn-scoped totals from `TurnUsageSummary` instead; this extractor stays the
 * one place that derives single-request numbers from a message tail (its
 * throughput matches the footer's final-request `⚡`).
 */
import type { AgentMessage } from "@linxiraos/pi-agent-core";
import type { AssistantMessage } from "@linxiraos/pi-ai";

export interface TurnStats {
	/** Time to first token in milliseconds. */
	ttftMs: number;
	/** Total request duration in milliseconds. */
	durationMs: number;
	inputTokens: number;
	outputTokens: number;
	costTotal: number;
	/** Output tokens per second over the full request duration (bench-cli semantics). */
	tokensPerSecond: number;
}

/**
 * Telemetry for the most recent completed assistant turn, or `null` when the
 * message tail does not end in a billed assistant run (fresh session, new turn
 * still open, or a provider that stamped no measurable output).
 */
export function extractLastTurnStats(messages: readonly AgentMessage[]): TurnStats | null {
	for (let index = messages.length - 1; index >= 0; index--) {
		const message = messages[index]!;
		if (message.role === "user") return null;
		if (message.role !== "assistant") continue;
		const assistant = message as AssistantMessage;
		const outputTokens = Number.isFinite(assistant.usage?.output) ? Math.max(0, assistant.usage!.output) : 0;
		const durationMs = Number.isFinite(assistant.duration) && assistant.duration! > 0 ? assistant.duration! : 0;
		if (outputTokens <= 0 || durationMs <= 0) return null;
		return {
			ttftMs: Number.isFinite(assistant.ttft) && assistant.ttft! > 0 ? assistant.ttft! : 0,
			durationMs,
			inputTokens: Number.isFinite(assistant.usage?.input) ? Math.max(0, assistant.usage!.input) : 0,
			outputTokens,
			costTotal: assistant.usage?.cost?.total ?? 0,
			tokensPerSecond: (outputTokens * 1000) / durationMs,
		};
	}
	return null;
}
