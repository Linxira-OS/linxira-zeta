import { describe, expect, test } from "bun:test";
import { buildWebSessionContext } from "../src/server/web-gateway/sessions";
import type { SessionEntry, SessionMessageEntry } from "../src/session/session-entries";

function user(id: string, parentId: string | null): SessionMessageEntry {
	return {
		type: "message",
		id,
		parentId,
		timestamp: "2026-12-12T00:00:00.000Z",
		message: { role: "user", content: id, timestamp: 1 },
	};
}

describe("web session context compaction count", () => {
	test("keeps the active branch's compaction count when the context retains only the latest compaction", () => {
		const entries = [
			user("u1", null),
			{
				type: "compaction",
				id: "c1",
				parentId: "u1",
				timestamp: "2026-12-12T00:00:00.000Z",
				summary: "first",
				firstKeptEntryId: "u1",
				tokensBefore: 10,
			},
			user("a1", "c1"),
			{
				type: "compaction",
				id: "c2",
				parentId: "a1",
				timestamp: "2026-12-12T00:00:00.000Z",
				summary: "second",
				firstKeptEntryId: "a1",
				tokensBefore: 20,
			},
			user("a2", "c2"),
		] as SessionEntry[];

		const context = buildWebSessionContext(entries, "a2");

		expect(context.compactionCount).toBe(2);
		expect(context.entryIds).toEqual(["c2", "a1", "a2"]);
	});
});
