import { describe, expect, it } from "bun:test";
import { computeAssistantMessageMetrics } from "@linxiraos/pi-stats/model-metrics";

describe("computeAssistantMessageMetrics — Chinese", () => {
	it("counts Chinese self-blame, restatement, and hedged fallbacks", () => {
		const metrics = computeAssistantMessageMetrics("抱歉，是我搞错了。如前所述，你可以试试这个方案，仅供参考。");
		expect(metrics.selfBlame).toBe(2);
		expect(metrics.restatement).toBe(1);
		expect(metrics.hedge).toBe(2);
		expect(metrics.collapse).toBe(5);
		expect(metrics.unsupportedScript).toBe(0);
	});

	it("treats long Chinese prose as verbose despite its single whitespace token", () => {
		const metrics = computeAssistantMessageMetrics("这是一段很长的回复。".repeat(300));
		expect(metrics.verbose).toBe(1);
		expect(metrics.unsupportedScript).toBe(0);
	});
});
