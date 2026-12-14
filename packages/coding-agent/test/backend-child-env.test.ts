import { describe, expect, it } from "bun:test";
import { withoutUpstreamPreloads } from "../src/backend/child-env";

describe("backend child environment", () => {
	it("drops an OMP preload without discarding other Bun options", () => {
		const clean = withoutUpstreamPreloads({
			BUN_OPTIONS: String.raw`--smol --preload=C:\Users\me\.omp\agent\hook.cjs --no-install`,
			NODE_OPTIONS: String.raw`--require "C:\Users\me\.omp\agent\hook.cjs"`,
			KEEP: "1",
		});
		expect(clean.BUN_OPTIONS).toBe("--smol --no-install");
		expect(clean.NODE_OPTIONS).toBeUndefined();
		expect(clean.KEEP).toBe("1");
	});

	it("preserves unrelated options and options without a preload", () => {
		const env = { BUN_OPTIONS: "--smol", NODE_OPTIONS: "--max-old-space-size=4096" };
		expect(withoutUpstreamPreloads(env)).toEqual(env);
	});

	it("removes the variable when the OMP preload was its only value", () => {
		const clean = withoutUpstreamPreloads({
			BUN_OPTIONS: String.raw`--preload="C:\Users\me\.omp\hook.cjs"`,
			NODE_OPTIONS: String.raw`--require C:\Users\me\.omp\hook.cjs`,
		});
		expect(clean).toEqual({});
	});
});
