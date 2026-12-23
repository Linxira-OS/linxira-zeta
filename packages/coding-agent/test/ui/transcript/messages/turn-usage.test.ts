import { describe, expect, it } from "bun:test";
import type { AssistantMessage, Usage } from "@linxiraos/pi-ai";
import { formatTurnUsage } from "../../../../src/ui/transcript/messages/assistant-message";
import { TurnUsageTally } from "../../../../src/modes/view-model/overlays/usage-row";
import { formatUsdCost } from "../../../../src/utils/cost-format";

function usage(cost: number, overrides: Partial<Usage> = {}): Usage {
	return {
		input: 100,
		output: 20,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 120,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: cost },
		...overrides,
	};
}

function assistant(cost: number, stopReason: AssistantMessage["stopReason"] = "stop"): AssistantMessage {
	return {
		role: "assistant",
		content: [],
		usage: usage(cost),
		stopReason,
		provider: "p",
		model: "m",
		api: "x",
		timestamp: 1,
	} as AssistantMessage;
}

describe("precise turn cost display", () => {
	it("keeps sub-cent turn costs instead of collapsing them to <$0.01", () => {
		expect(formatUsdCost(0.0034)).toBe("$0.0034");
		expect(formatUsdCost(0.0002)).toBe("$0.0002");
		expect(formatUsdCost(0.0123)).toBe("$0.0123");
		expect(formatUsdCost(0.5)).toBe("$0.50");
		expect(formatUsdCost(1.234)).toBe("$1.23");
		expect(formatUsdCost(0.00001)).toBe("<$0.0001");
		expect(formatUsdCost(0)).toBeUndefined();
	});

	it("shows the same sub-cent value in the turn footer text and title", () => {
		const formatted = formatTurnUsage({ elapsedMs: 1200, input: 100, output: 20, cost: 0.0034, requests: 1 });
		expect(formatted.text).toContain("$0.0034 this turn");
		expect(formatted.title).toContain("$0.0034");
		expect(formatted.text).not.toContain("<$0.01");
	});
});

describe("TurnUsageTally task attribution", () => {
	it("adds task subagent usage to the turn total before the final assistant ends it", () => {
		const tally = new TurnUsageTally();
		expect(tally.add(assistant(0.002, "toolUse"), 1_000)).toBeUndefined();
		tally.addToolResult({
			toolName: "task",
			details: {
				usage: usage(0.004, { input: 50, output: 10, totalTokens: 60 }),
			},
		});
		const summary = tally.add(assistant(0.001, "stop"), 1_000);
		expect(summary?.cost).toBeCloseTo(0.007);
		expect(summary?.requests).toBe(2);
		expect(summary?.input).toBe(100 + 100 + 50);
		expect(summary?.output).toBe(20 + 20 + 10);
	});

	it("ignores non-task results and malformed task usage", () => {
		const tally = new TurnUsageTally();
		tally.addToolResult({ toolName: "bash", details: { usage: usage(1) } });
		tally.addToolResult({ toolName: "task", details: { usage: { input: 1 } } });
		expect(tally.add(assistant(0.003), 1_000)?.cost).toBeCloseTo(0.003);
	});
});
