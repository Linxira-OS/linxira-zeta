import { describe, expect, test } from "bun:test";
import { isAttachReplicaPath } from "../src/session/attach-replica-path";
import { mergeAttachSessions, sessionInfoToSelectorEntry } from "../src/modes/controllers/attach-session-merge";
import type { SessionInfo } from "../src/session/session-listing";

function entry(
	id: string,
	path: string,
	modified: string,
): {
	id: string;
	path: string;
	cwd: string;
	created: Date;
	modified: Date;
	size: number;
	firstMessage: string;
	allMessagesText: string;
} {
	return {
		id,
		path,
		cwd: "/repo",
		created: new Date(modified),
		modified: new Date(modified),
		size: 0,
		firstMessage: "",
		allMessagesText: "",
	};
}

const BACKEND_ID = "01a26a32-9737-70fe-9a10-9a2e459bd3b5";
const REPLICA_ID = "01a26a32-9799-7004-bd76-ff43ed4fba92";

describe("attach replica paths", () => {
	test("only a double-uuid basename is a replica", () => {
		expect(isAttachReplicaPath(`/sessions/${BACKEND_ID}-${REPLICA_ID}.jsonl`)).toBe(true);
		expect(isAttachReplicaPath(`C:\\sessions\\${BACKEND_ID}-${REPLICA_ID}.jsonl`)).toBe(true);
		expect(isAttachReplicaPath(`/sessions/2026-12-12T12-20-30-135Z_${BACKEND_ID}.jsonl`)).toBe(false);
		expect(isAttachReplicaPath("/sessions/notes.jsonl")).toBe(false);
	});
});

describe("mergeAttachSessions", () => {
	test("backend wins an id collision and replicas never become rows", () => {
		const merged = mergeAttachSessions(
			[entry(BACKEND_ID, `backend:${BACKEND_ID}`, "2026-12-12T12:30:00Z")],
			[
				entry(BACKEND_ID, `/sessions/2026-12-12T12-20-30-135Z_${BACKEND_ID}.jsonl`, "2026-12-12T12:30:00Z"),
				entry(REPLICA_ID, `/sessions/${BACKEND_ID}-${REPLICA_ID}.jsonl`, "2026-12-12T12:31:00Z"),
			],
		);
		expect(merged.map(row => row.id)).toEqual([BACKEND_ID]);
		expect(merged[0]?.path).toBe(`backend:${BACKEND_ID}`);
	});

	test("local-only conversations stay visible while attached", () => {
		const localId = "01a25622-08bd-7214-bd3e-4cf5abd2d283";
		const merged = mergeAttachSessions(
			[entry(BACKEND_ID, `backend:${BACKEND_ID}`, "2026-12-12T12:30:00Z")],
			[entry(localId, `/sessions/local_${localId}.jsonl`, "2026-12-12T12:20:00Z")],
		);
		expect(merged.map(row => row.id)).toEqual([BACKEND_ID, localId]);
		expect(merged[1]?.path).toBe(`/sessions/local_${localId}.jsonl`);
	});
});

describe("sessionInfoToSelectorEntry", () => {
	test("carries the picker fields", () => {
		const info = {
			path: "/sessions/one.jsonl",
			id: "one",
			cwd: "/repo",
			title: "One",
			created: new Date("2026-12-12T10:00:00Z"),
			modified: new Date("2026-12-12T11:00:00Z"),
			messageCount: 2,
			size: 42,
			firstMessage: "hello",
			allMessagesText: "hello world",
			status: "complete" as const,
			mode: "normal" as const,
			model: "anthropic/claude-opus-4-6",
			parentSessionPath: "/sessions/parent.jsonl",
			branch: "main",
		} satisfies SessionInfo;
		expect(sessionInfoToSelectorEntry(info)).toMatchObject({
			path: "/sessions/one.jsonl",
			id: "one",
			title: "One",
			status: "complete",
			mode: "normal",
			model: "anthropic/claude-opus-4-6",
			parentSessionPath: "/sessions/parent.jsonl",
			branch: "main",
			firstMessage: "hello",
		});
	});
});
