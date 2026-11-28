import { describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { BtwHistoryRecord } from "@linxiraos/zeta/session/btw-history";
import {
	BTW_QUEUE_ANSWER_BYTES,
	BTW_QUEUE_LIMIT,
	BtwQuestionQueue,
	buildBtwQueueContext,
	parseBtwQueueCommand,
	truncateUtf8,
} from "@linxiraos/zeta/session/btw-queue";

const NOW = 1_700_000_000_000;

function record(id: string, extra: Partial<BtwHistoryRecord> = {}): BtwHistoryRecord {
	return {
		id,
		leafId: null,
		question: `Question ${id}`,
		answer: `Answer ${id}`,
		status: "complete",
		createdAt: NOW,
		updatedAt: NOW,
		...extra,
	};
}

async function withQueue(run: (directory: string) => Promise<void>): Promise<void> {
	const directory = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-btw-queue-"));
	try {
		await run(directory);
	} finally {
		await fs.rm(directory, { recursive: true, force: true });
	}
}

describe("BtwQuestionQueue", () => {
	it("adds a question running, flags its completed answer unread, and persists read state", async () => {
		await withQueue(async directory => {
			const queue = await BtwQuestionQueue.open(directory);
			await queue.track(record("alpha", { status: "running", answer: "" }), "session-1");
			expect(queue.getItems()).toMatchObject([
				{
					id: "alpha",
					recordId: "alpha",
					question: "Question alpha",
					status: "running",
					unread: false,
					dismissed: false,
					sessionId: "session-1",
				},
			]);
			expect(queue.unreadCount()).toBe(0);

			await queue.track(record("alpha", { answer: "Answer alpha" }), "session-1", { completed: true });
			expect(queue.getItems()[0]).toMatchObject({ status: "complete", answer: "Answer alpha", unread: true });
			expect(queue.unreadCount()).toBe(1);

			await queue.markRead("alpha");
			expect(queue.unreadCount()).toBe(0);

			const reloaded = await BtwQuestionQueue.open(directory);
			expect(reloaded.getItems()[0]).toMatchObject({
				id: "alpha",
				answer: "Answer alpha",
				status: "complete",
				unread: false,
				sessionId: "session-1",
			});
		});
	});

	it("dismisses without dropping the record, survives reload, and stops counting unread", async () => {
		await withQueue(async directory => {
			const queue = await BtwQuestionQueue.open(directory);
			await queue.track(record("dismissed"), "session-1", { completed: true });
			expect(queue.unreadCount()).toBe(1);
			await queue.dismiss("dismissed");
			expect(queue.getVisibleItems()).toHaveLength(0);
			expect(queue.unreadCount()).toBe(0);
			expect(queue.getItems()[0]).toMatchObject({ id: "dismissed", dismissed: true, unread: true });

			const reloaded = await BtwQuestionQueue.open(directory);
			expect(reloaded.getVisibleItems()).toHaveLength(0);
			expect(reloaded.getItems()[0]).toMatchObject({ id: "dismissed", dismissed: true });
			expect(reloaded.resolve("dismissed")?.dismissed).toBe(true);
		});
	});

	it("backfills history as read but surfaces a turn that was running when the process stopped", async () => {
		await withQueue(async directory => {
			const queue = await BtwQuestionQueue.open(directory);
			await queue.syncRecords([record("old", { answer: "Old answer" })], "session-1");
			expect(queue.getItems()).toMatchObject([{ id: "old", unread: false, answer: "Old answer" }]);
			expect(queue.unreadCount()).toBe(0);

			await queue.syncRecords([record("live", { status: "running", answer: "" })], "session-1");
			await queue.syncRecords([record("live", { status: "complete", answer: "Late" })], "session-1");
			expect(queue.unreadCount()).toBe(1);
			expect(queue.resolve("live")?.answer).toBe("Late");

			await queue.dismiss("old");
			await queue.syncRecords([record("old", { answer: "Old answer again" })], "session-1");
			expect(queue.resolve("old")?.dismissed).toBe(true);
		});
	});

	it("bounds the persisted answer and the injected context pack", async () => {
		await withQueue(async directory => {
			const queue = await BtwQuestionQueue.open(directory);
			const big = record("big", {
				question: "Q".repeat(20_000),
				status: "running",
				answer: "",
			});
			await queue.track(big, "session-1");
			await queue.track(
				{ ...big, status: "complete", answer: "A".repeat(80_000), updatedAt: NOW + 1 },
				"session-1",
				{ completed: true },
			);
			const item = queue.getItems()[0]!;
			expect(Buffer.byteLength(item.question, "utf8")).toBeLessThanOrEqual(4 * 1024);
			expect(Buffer.byteLength(item.answer, "utf8")).toBeLessThanOrEqual(BTW_QUEUE_ANSWER_BYTES);
			expect(item.answer.endsWith("…")).toBe(true);

			const pack = buildBtwQueueContext(item, 512);
			expect(Buffer.byteLength(pack, "utf8")).toBeLessThanOrEqual(512);
			expect(pack.startsWith(`<side-question id="big"`)).toBe(true);
			expect(pack).toContain("Question:");
			expect(pack).toContain("Answer:");
			expect(pack).toContain("[truncated]");
		});
	});

	it("caps stored records at the newest entries", async () => {
		await withQueue(async directory => {
			const queue = await BtwQuestionQueue.open(directory);
			const records = Array.from({ length: BTW_QUEUE_LIMIT + 5 }, (_, index) =>
				record(`q${index + 1}`, { createdAt: NOW + index }),
			);
			await queue.syncRecords(records, "session-1");
			expect(queue.getItems()).toHaveLength(BTW_QUEUE_LIMIT);
			expect(queue.getItems()[0]?.id).toBe(`q${BTW_QUEUE_LIMIT + 5}`);
			expect(queue.getItems().at(-1)?.id).toBe("q6");

			const reloaded = await BtwQuestionQueue.open(directory);
			expect(reloaded.getItems()).toHaveLength(BTW_QUEUE_LIMIT);
			expect(reloaded.getItems()[0]?.id).toBe(`q${BTW_QUEUE_LIMIT + 5}`);
		});
	});

	it("truncates UTF-8 without splitting a surrogate pair", () => {
		const text = "a😀".repeat(100);
		const cut = truncateUtf8(text, 11, "");
		expect(Buffer.byteLength(cut, "utf8")).toBeLessThanOrEqual(11);
		expect(cut).not.toContain("\uFFFD");
		const last = cut.charCodeAt(cut.length - 1);
		expect(last >= 0xd800 && last <= 0xdbff).toBe(false);
	});
});

describe("parseBtwQueueCommand", () => {
	it("reserves the exact queue command shapes", () => {
		expect(parseBtwQueueCommand("queue")).toEqual({ kind: "queue" });
		expect(parseBtwQueueCommand("  LIST  ")).toEqual({ kind: "queue" });
		expect(parseBtwQueueCommand("open")).toEqual({ kind: "open" });
		expect(parseBtwQueueCommand("open alpha-1")).toEqual({ kind: "open", id: "alpha-1" });
		expect(parseBtwQueueCommand("dismiss alpha-1")).toEqual({ kind: "dismiss", id: "alpha-1" });
	});

	it("leaves ordinary questions alone", () => {
		expect(parseBtwQueueCommand("queue this thought")).toBeUndefined();
		expect(parseBtwQueueCommand("open source licenses")).toBeUndefined();
		expect(parseBtwQueueCommand("dismiss")).toBeUndefined();
		expect(parseBtwQueueCommand("queueing")).toBeUndefined();
		expect(parseBtwQueueCommand("what did we change?")).toBeUndefined();
	});
});
