/**
 * The explicit full erase is the only Pages command that needs a fresh
 * ten-minute step-up from a remote caller; every other write stays on the
 * twelve-hour window. These assertions pin the policy boundary itself.
 */
import { describe, expect, test } from "bun:test";
import { requiresFreshStepUp } from "../../src/server/pages-host/server";

describe("fresh step-up policy", () => {
	test("requires step-up only for the explicit purge delete", () => {
		expect(requiresFreshStepUp("session.delete", { threadId: "s-1", purgeUsage: true })).toBe(true);
		expect(requiresFreshStepUp("session.delete", { threadId: "s-1" })).toBe(false);
		expect(requiresFreshStepUp("session.delete", { threadId: "s-1", purgeUsage: false })).toBe(false);
	});

	test("never widens another command or a malformed flag", () => {
		expect(requiresFreshStepUp("session.archive", { purgeUsage: true })).toBe(false);
		expect(requiresFreshStepUp("session.delete", undefined)).toBe(false);
		expect(requiresFreshStepUp("session.delete", null)).toBe(false);
		expect(requiresFreshStepUp("session.delete", { purgeUsage: "true" })).toBe(false);
	});
});
