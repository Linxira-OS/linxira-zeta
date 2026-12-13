import { describe, expect, it } from "bun:test";
import { waitForBackendIdle, type BackendWorkState } from "../src/server/idle-state";

function state(idle: boolean, reasons: string[] = []): BackendWorkState {
	return { idle, reasons, liveSessions: 1, busySessions: idle ? 0 : 1, clients: 1 };
}

describe("backend handoff drain", () => {
	it("waits for the active turn to finish instead of killing it", async () => {
		const states = [state(false, ["session s1 is running"]), state(false, ["session s1 is running"]), state(true)];
		let clock = 0;
		const result = await waitForBackendIdle({
			timeoutMs: 10_000,
			now: () => clock,
			sleep: async ms => {
				clock += ms;
			},
			state: () => states.shift() ?? state(true),
		});
		expect(result).toEqual({ idle: true });
	});

	it("returns the last blockers when the drain window expires", async () => {
		let clock = 0;
		const result = await waitForBackendIdle({
			timeoutMs: 500,
			now: () => clock,
			sleep: async ms => {
				clock += ms;
			},
			state: () => state(false, ["subagent a1 is running"]),
		});
		expect(result.idle).toBe(false);
		if (!result.idle) {
			expect(result.reasons[0]).toBe("subagent a1 is running");
			expect(result.reasons.at(-1)).toContain("handoff drain timed out");
		}
	});
});
