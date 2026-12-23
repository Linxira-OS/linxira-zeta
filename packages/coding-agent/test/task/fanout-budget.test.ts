import { describe, expect, it } from "bun:test";
import { effectiveFanOutCap, resolveFanOutCap, type MemorySample } from "../../src/task/fanout-pressure";
import { resolveBatchWriteBarrier } from "../../src/task/spawn-policy";
import type { AgentDefinition } from "../../src/task/types";

const GIB = 1024 ** 3;

function sample(overrides: Partial<MemorySample> = {}): MemorySample {
	return {
		rssBytes: 512 * 1024 ** 2,
		systemTotalBytes: 16 * GIB,
		systemFreeBytes: 12 * GIB,
		...overrides,
	};
}

const writer: AgentDefinition = {
	name: "task",
	description: "writes",
	systemPrompt: "",
	source: "bundled",
};

const reader: AgentDefinition = {
	name: "scout",
	description: "reads",
	systemPrompt: "",
	tools: ["read", "grep", "glob"],
	source: "bundled",
};

describe("memory-pressure fan-out wiring", () => {
	it("lowers a sampled ceiling to the conservative tight/critical bounds", () => {
		expect(resolveFanOutCap(32, sample({ systemFreeBytes: 2 * GIB }))).toBe(8);
		expect(resolveFanOutCap(32, sample({ rssBytes: 11 * GIB }))).toBe(2);
	});

	it("never raises a configured cap and bounds unlimited under pressure", () => {
		expect(resolveFanOutCap(4, sample({ systemFreeBytes: 2 * GIB }))).toBe(4);
		expect(resolveFanOutCap(0, sample())).toBe(0);
		expect(resolveFanOutCap(0, sample({ systemFreeBytes: 2 * GIB }))).toBe(8);
		expect(resolveFanOutCap(0, sample({ rssBytes: 11 * GIB }))).toBe(2);
		expect(effectiveFanOutCap(32, "ok")).toBe(32);
	});
});

describe("batch integration barrier", () => {
	it("defers isolated apply only for multi-writer batches", () => {
		expect(resolveBatchWriteBarrier([reader, reader], [false, false]).deferIsolatedApply).toBe(false);
		expect(resolveBatchWriteBarrier([writer], [true]).deferIsolatedApply).toBe(false);
		const mixed = resolveBatchWriteBarrier([writer, writer, reader], [true, false, false]);
		expect(mixed.writerCount).toBe(2);
		expect(mixed.isolatedWriterCount).toBe(1);
		expect(mixed.sharedWriterCount).toBe(1);
		expect(mixed.deferIsolatedApply).toBe(true);
		expect(resolveBatchWriteBarrier([writer, writer], [true, true]).deferIsolatedApply).toBe(true);
	});
});
