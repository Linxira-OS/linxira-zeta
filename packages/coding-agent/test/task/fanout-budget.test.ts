import { describe, expect, it } from "bun:test";
import { effectiveFanOutCap, resolveFanOutCap, type MemorySample } from "../../src/task/fanout-pressure";
import {
	DEFAULT_TASK_BATCH_ITEM_CAP,
	RootSpawnBudget,
	resolveBatchWriteBarrier,
	taskBatchLimitError,
} from "../../src/task/spawn-policy";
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

describe("root-wide spawn budget", () => {
	it("caps total descendants and admits the next waiter on release", async () => {
		const budget = new RootSpawnBudget(2, 4);
		const first = await budget.acquire({ agentId: "a" });
		const second = await budget.acquire({ agentId: "b" });
		expect(budget.active).toBe(2);
		let thirdGranted = false;
		const third = budget.acquire({ agentId: "c" }).then(lease => {
			thirdGranted = true;
			return lease;
		});
		// `acquire` queues synchronously before its first suspension.
		expect(thirdGranted).toBeFalse();
		expect(budget.pending).toBe(1);
		first.release();
		const thirdLease = await third;
		expect(thirdGranted).toBeTrue();
		expect(budget.active).toBe(2);
		second.release();
		thirdLease.release();
		expect(budget.active).toBe(0);
	});

	it("rejects beyond the pending cap instead of queueing without bound", async () => {
		const budget = new RootSpawnBudget(1, 1);
		const held = await budget.acquire({ agentId: "a" });
		const waiting = budget.acquire({ agentId: "b" });
		expect(budget.pending).toBe(1);
		await expect(budget.acquire({ agentId: "c" })).rejects.toThrow(/spawn budget exhausted/i);
		held.release();
		(await waiting).release();
	});

	it("transfers a blocked parent's slot to its child and restores it after", async () => {
		const budget = new RootSpawnBudget(1, 4);
		const parent = await budget.acquire({ agentId: "parent" });
		const child = await budget.acquire({ agentId: "child", parentAgentId: "parent" });
		// The parent is parked while it waits for the child; the tree never
		// exceeds one live admission.
		expect(budget.suspended).toBe(1);
		expect(budget.active).toBe(1);
		child.release();
		expect(budget.suspended).toBe(0);
		expect(budget.active).toBe(1);
		parent.release();
		expect(budget.active).toBe(0);
	});
});

describe("batch cap and integration barrier", () => {
	it("caps one tasks[] batch conservatively", () => {
		expect(DEFAULT_TASK_BATCH_ITEM_CAP).toBe(32);
		expect(taskBatchLimitError(32)).toBeUndefined();
		expect(taskBatchLimitError(33)).toContain("at most 32");
	});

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
