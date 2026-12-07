import { describe, expect, test } from "bun:test";
import { returnDigest, returnDigestLine } from "../src/session/attention";
import type { SessionEntry } from "../src/session/session-entries";

const entry = (id: string, role: "user" | "assistant", text: string): SessionEntry =>
	({
		type: "message",
		id,
		parentId: null,
		timestamp: "2026-12-07T00:00:00.000Z",
		message: { role, content: text },
	}) as SessionEntry;

describe("return digest", () => {
	test("counts only what arrived after the cursor and keeps the last answer", () => {
		const entries = [entry("1", "user", "old"), entry("2", "user", "new request"), entry("3", "assistant", "answer")];
		expect(returnDigest(entries, 1)).toEqual({
			requests: 1,
			answers: 1,
			finalAnswer: "answer",
		});
	});

	test("does not count queue-only activity", () => {
		const entries = [
			{ type: "custom", id: "c", parentId: null, timestamp: "2026-12-07T00:00:00.000Z" } as SessionEntry,
		];
		expect(returnDigest(entries, 0)).toEqual({ requests: 0, answers: 0 });
	});

	test("a quiet session has no line", () => {
		expect(returnDigestLine({ requests: 0, answers: 0 })).toBeUndefined();
	});

	test("summarizes requests, answers and the final answer", () => {
		expect(returnDigestLine({ requests: 2, answers: 1, finalAnswer: "done" })).toBe(
			"While away: 2 new requests, 1 answer — done",
		);
	});
});
