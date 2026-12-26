import { describe, expect, test } from "bun:test";
import type { AssistantMessage, Usage } from "@linxiraos/pi-ai";
import { TurnUsageTally } from "@linxiraos/zeta/modes/view-model/overlays/usage-row";

const AT = new Date(2026, 0, 2, 3, 4, 5).getTime();

function usage(input: number, output: number, cost = 0): Usage {
	return {
		input,
		output,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: input + output,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: cost },
	};
}

function assistant(
	stopReason: AssistantMessage["stopReason"],
	io: { input: number; output: number },
	extra: Partial<AssistantMessage> = {},
): AssistantMessage {
	return {
		role: "assistant",
		content: [],
		api: "anthropic-messages",
		provider: "anthropic",
		model: "claude-sonnet-4-5",
		stopReason,
		usage: usage(io.input, io.output),
		timestamp: AT,
		...extra,
	} as AssistantMessage;
}

describe("TurnUsageTally", () => {
	test("sums a tool loop and rates the final request separately from the turn", () => {
		const tally = new TurnUsageTally();
		expect(tally.add(assistant("toolUse", { input: 1_000, output: 10 }, { duration: 200 }), AT)).toBeUndefined();
		expect(tally.add(assistant("toolUse", { input: 2_000, output: 20 }, { duration: 400 }), AT)).toBeUndefined();
		const summary = tally.add(
			assistant(
				"stop",
				{ input: 3_000, output: 60 },
				{ duration: 600, completedAt: AT + 4_000, usage: usage(3_000, 60, 0.08) },
			),
			AT,
		);
		expect(summary).toBeDefined();
		expect(summary).toMatchObject({
			elapsedMs: 4_000,
			input: 6_000,
			output: 90,
			cost: 0.08,
			requests: 3,
			contextTokens: 3_000,
			requestMs: 600,
			requestOutput: 60,
			completedAt: AT + 4_000,
			// Final request: 60 tokens over 0.6s.
			tokensPerSecond: 100,
			// Whole turn: 90 tokens over 4s.
			turnTokensPerSecond: 22.5,
		});
	});

	test("starts over after a finished turn and drops a reset partial turn", () => {
		const tally = new TurnUsageTally();
		tally.add(assistant("toolUse", { input: 1_000, output: 10 }), AT);
		tally.reset();
		const summary = tally.add(assistant("stop", { input: 5, output: 2 }, { completedAt: AT + 10 }), AT);
		expect(summary).toMatchObject({ input: 5, output: 2, requests: 1 });
		expect(tally.add(assistant("stop", { input: 7, output: 3 }), AT)).toMatchObject({ input: 7, requests: 1 });
	});

	test("routes task subagent usage into the spawning turn", () => {
		const tally = new TurnUsageTally();
		tally.addToolResult({
			toolName: "task",
			details: {
				usage: {
					input: 100,
					output: 20,
					cacheRead: 0,
					cacheWrite: 30,
					totalTokens: 150,
					cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.02 },
				} satisfies Usage,
			},
		});
		expect(tally.add(assistant("stop", { input: 10, output: 5 }), AT)).toMatchObject({
			input: 140,
			output: 25,
			cost: 0.02,
		});
	});
});
