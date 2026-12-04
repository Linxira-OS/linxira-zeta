import { afterEach, describe, expect, it } from "bun:test";
import { memoryCacheStats, resetMemoryCaches } from "@linxiraos/pi-tui/memory-caches";
import { renderMarkdown } from "@linxiraos/pi-tui/text/markdown";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";
import type { MemorySample } from "../../src/task/fanout-pressure";
import {
	DEFAULT_MEMORY_SHED_EFFECTS,
	type MemoryShedEffects,
	resetMemoryShedState,
	shedUnderMemoryPressure,
} from "../../src/task/memory-shed";

const SAMPLE: MemorySample = {
	rssBytes: 8 * 1024 ** 3,
	systemTotalBytes: 16 * 1024 ** 3,
	systemFreeBytes: 1024 ** 3,
};

afterEach(() => {
	resetMemoryShedState();
	resetMemoryCaches();
});

function counterEffects(calls: string[]): MemoryShedEffects {
	return {
		clearRenderCaches: () => {
			calls.push("caches");
			return [];
		},
		releaseIdleTabs: async () => {
			calls.push("tabs");
			return 0;
		},
		terminateMnemopiWorker: async () => {
			calls.push("mnemopi");
		},
		stopIdleBrokerDaemons: async () => {
			calls.push("brokers");
			return [];
		},
	};
}

describe("memory shed effects", () => {
	it("resets the real bounded render caches through the production effect", async () => {
		const theme = loadThemeSync("dark");
		const source = ["## Head", "", "Body paragraph. ".repeat(20), "", "```ts", "const x = 1;", "```"].join("\n");
		expect(renderMarkdown(source, 80, { theme, stream: true }).length).toBeGreaterThan(0);
		expect(memoryCacheStats().some(cache => cache.entries > 0)).toBe(true);

		const result = await shedUnderMemoryPressure("tight", SAMPLE, { source: "test" });
		expect(result).toBeDefined();
		expect(result!.released.some(entry => entry.includes("render caches"))).toBe(true);
		expect(memoryCacheStats().every(cache => cache.entries === 0 && cache.bytes === 0)).toBe(true);
	});

	it("does not claim a cache it did not clear", async () => {
		const result = await shedUnderMemoryPressure("tight", SAMPLE, { source: "test" }, counterEffects([]));
		expect(result).toEqual({ level: "tight", released: [] });
	});

	it("drops the embedding worker and idle brokers only at critical", async () => {
		const warningCalls: string[] = [];
		await shedUnderMemoryPressure("tight", SAMPLE, { source: "test" }, counterEffects(warningCalls));
		expect(warningCalls).toEqual(["caches"]);

		const criticalCalls: string[] = [];
		await shedUnderMemoryPressure("critical", SAMPLE, { source: "test" }, counterEffects(criticalCalls));
		expect(criticalCalls).toEqual(["caches", "mnemopi", "brokers"]);
	});

	it("resets episode state on an ok sample without shedding", async () => {
		const calls: string[] = [];
		expect(await shedUnderMemoryPressure("ok", SAMPLE, { source: "test" }, counterEffects(calls))).toBeUndefined();
		expect(calls).toEqual([]);
	});

	it("uses the production cache reset exactly once per episode unless forced", async () => {
		const first = await shedUnderMemoryPressure("tight", SAMPLE, { source: "test" });
		expect(first).toBeDefined();
		// Same level, not forced: the caller sees no second shed.
		expect(await shedUnderMemoryPressure("tight", SAMPLE, { source: "test" })).toBeUndefined();
		expect(await shedUnderMemoryPressure("tight", SAMPLE, { source: "test", force: true })).toBeDefined();
		// Keep the production effects list referenced so the test fails if the
		// production wiring disappears.
		expect(typeof DEFAULT_MEMORY_SHED_EFFECTS.clearRenderCaches).toBe("function");
	});
});
