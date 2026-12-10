import { describe, expect, test } from "bun:test";
import { localResumeLeaseRefusal, tryAcquireSessionLease } from "../src/session/session-storage";

describe("local resume lease guard", () => {
	test("refuses a session held by a live process", () => {
		const id = `lease-${crypto.randomUUID()}`;
		const lease = tryAcquireSessionLease(id);
		expect(lease).not.toBeNull();
		try {
			expect(localResumeLeaseRefusal(id, "/sessions/held.jsonl", null)).toContain("running in another");
		} finally {
			lease?.release();
		}
	});

	test("allows the current file and free sessions", () => {
		const id = `lease-${crypto.randomUUID()}`;
		expect(localResumeLeaseRefusal(id, "/sessions/free.jsonl", null)).toBeUndefined();
		expect(localResumeLeaseRefusal(id, "/sessions/free.jsonl", "/sessions/free.jsonl")).toBeUndefined();
	});
});
