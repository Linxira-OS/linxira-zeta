import { describe, expect, it } from "bun:test";
import { BUILTIN_SLASH_COMMANDS_INTERNAL } from "@linxiraos/zeta/slash-commands/builtin-registry";
import { parseStrategyProfiles, StrategyMode } from "@linxiraos/zeta/session/strategy-mode";

describe("strategy mode", () => {
	it("parses profiles and disables on off", () => {
		expect(parseStrategyProfiles("qa, speed")).toEqual({ profiles: ["qa", "speed"] });
		expect(parseStrategyProfiles("qa qa review")).toEqual({ profiles: ["qa", "review"] });
		expect(parseStrategyProfiles("off")).toEqual({ profiles: [] });
		expect(parseStrategyProfiles("")).toEqual({ profiles: [] });
	});

	it("rejects unknown profiles instead of silently ignoring them", () => {
		expect(parseStrategyProfiles("qa, fast")).toEqual({
			error: "Unknown strategy: fast. Use review, qa, speed, delete-half, gremlin, user, taste, learn or off.",
		});
	});

	it("renders a required directive only for the selected profiles", () => {
		const mode = new StrategyMode();
		mode.set(["qa", "speed"]);
		const text = mode.render(true);
		expect(text).toContain("ACTIVE STRATEGY — REQUIRED");
		expect(text).toContain("every fixed bug needs a property");
		expect(text).toContain("measure a baseline");
		expect(text).not.toContain("Review:");
		expect(text).not.toContain("Delete-half:");
		expect(text).not.toContain("Gremlin:");
	});

	it("renders the user-model, taste and onboarding directives when enabled", () => {
		const mode = new StrategyMode();
		mode.set(["user", "taste", "learn"]);
		const text = mode.render(true);
		expect(text).toContain("User model:");
		expect(text).toContain("Taste:");
		expect(text).toContain("Onboarding:");
		expect(text).not.toContain("Review:");
	});

	it("drops the directive when prompt injection is off", () => {
		const mode = new StrategyMode();
		mode.set(["review"]);
		expect(mode.render(false)).toBeNull();
		mode.clear();
		expect(mode.snapshot).toEqual({ enabled: false, profiles: [] });
	});

	it("registers /strategy as a built-in mode command", () => {
		expect(BUILTIN_SLASH_COMMANDS_INTERNAL.some(command => command.name === "strategy")).toBe(true);
	});
});
