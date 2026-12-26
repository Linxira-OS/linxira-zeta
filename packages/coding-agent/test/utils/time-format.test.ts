import { describe, expect, test } from "bun:test";
import type { AssistantMessage, Usage } from "@linxiraos/pi-ai";
import { formatTurnTimestamp } from "@linxiraos/zeta/utils/time-format";

describe("formatTurnTimestamp", () => {
	test("pads a local end time to the second, 24-hour", () => {
		const at = new Date(2026, 0, 2, 3, 4, 5).getTime();
		expect(formatTurnTimestamp(at)).toBe("2026-01-02 03:04:05");
	});

	test("keeps evening hours in 24-hour form", () => {
		const at = new Date(2026, 11, 26, 23, 59, 7).getTime();
		expect(formatTurnTimestamp(at)).toBe("2026-12-26 23:59:07");
	});

	test("never depends on the provider timestamp's ISO form", () => {
		const at = new Date(2026, 5, 9, 14, 3, 21).getTime();
		expect(formatTurnTimestamp(at)).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
	});
});
