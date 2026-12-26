import { describe, expect, test } from "bun:test";
import type { AgentMessage } from "@linxiraos/pi-agent-core";
import type { AssistantMessage } from "@linxiraos/pi-ai";
import { extractLastTurnStats } from "@linxiraos/zeta/modes/view-model/status-line/turn-stats";

function assistant(extra: Partial<AssistantMessage>): AgentMessage {
	return {
		role: "assistant",
		content: [],
		api: "anthropic-messages",
		provider: "anthropic",
		model: "claude-sonnet-4-5",
		stopReason: "stop",
		usage: {
			input: 1_000,
			output: 100,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 1_100,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.02 },
		},
		timestamp: 1,
		...extra,
	} as AssistantMessage;
}

describe("extractLastTurnStats", () => {
	test("reports the trailing response's request-scoped numbers", () => {
		const stats = extractLastTurnStats([assistant({ duration: 2_000, ttft: 250 })]);
		expect(stats).toMatchObject({
			ttftMs: 250,
			durationMs: 2_000,
			inputTokens: 1_000,
			outputTokens: 100,
			costTotal: 0.02,
			// Same final-request rate the footer's ⚡ shows.
			tokensPerSecond: 50,
		});
	});

	test("returns null once a newer prompt has no billed answer", () => {
		const user = { role: "user", content: "next", timestamp: 2 } as unknown as AgentMessage;
		expect(extractLastTurnStats([assistant({ duration: 2_000 }), user])).toBeNull();
	});

	test("returns null without a measurable output or duration", () => {
		expect(extractLastTurnStats([assistant({ duration: 0 })])).toBeNull();
		expect(
			extractLastTurnStats([
				assistant({
					duration: 2_000,
					usage: {
						input: 10,
						output: 0,
						cacheRead: 0,
						cacheWrite: 0,
						totalTokens: 10,
						cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
					},
				}),
			]),
		).toBeNull();
	});
});
