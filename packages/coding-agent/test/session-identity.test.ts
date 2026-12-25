import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import {
	collapseSessionContinuations,
	listSessions,
	resolveResumeTarget,
	resolveResumableSession,
} from "@linxiraos/zeta/session/session-listing";
import { FileSessionStorage } from "@linxiraos/zeta/session/session-storage";
import { assertSessionIdentity, sessionIdentityHash } from "@linxiraos/zeta/session/session-identity";
import type { SessionHeader } from "@linxiraos/zeta/session/session-entries";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readJsonl(file: string): Array<Record<string, unknown>> {
	return fs
		.readFileSync(file, "utf8")
		.split(/\r?\n/)
		.filter(line => line.trim())
		.map(line => JSON.parse(line) as Record<string, unknown>);
}

function writeJsonl(file: string, entries: Array<Record<string, unknown>>): void {
	fs.writeFileSync(file, `${entries.map(entry => JSON.stringify(entry)).join("\n")}\n`);
}

/** A persisted session with one turn, compacted twice so the first segment id differs from the canonical id. */
async function compactedTwice(tempDir: TempDir): Promise<{
	manager: SessionManager;
	canonicalId: string;
	segmentIds: string[];
	files: string[];
}> {
	const storage = new FileSessionStorage();
	const manager = SessionManager.create(tempDir.path(), tempDir.path(), storage);
	manager.appendMessage({ role: "user", content: "hello", timestamp: 1 });
	await manager.ensureOnDisk();
	await manager.flush();
	const canonicalId = manager.getSessionId();
	const segmentIds = [manager.getSegmentId()];
	const files = [manager.getSessionFile()!];

	for (let i = 0; i < 2; i++) {
		const next = manager.segmentAfterCompaction();
		if (!next) throw new Error("expected a new segment");
		manager.appendMessage({ role: "user", content: `reply ${i}`, timestamp: 2 + i });
		await manager.ensureOnDisk();
		await manager.flush();
		segmentIds.push(manager.getSegmentId());
		files.push(manager.getSessionFile()!);
	}
	// Canonical listing order is mtime-derived. Keep the three rapid writes
	// deterministic when the filesystem's timestamp resolution is coarse.
	files.forEach((file, index) => {
		const when = new Date(1_700_000_000_000 + index * 1_000);
		fs.utimesSync(file, when, when);
	});
	return { manager, canonicalId, segmentIds, files };
}

describe("canonical session identity", () => {
	it("keeps the conversation id across compaction while the segment id changes", async () => {
		using tempDir = TempDir.createSync("@zeta-identity-compaction-");
		const { manager, canonicalId, segmentIds, files } = await compactedTwice(tempDir);

		expect(canonicalId).toMatch(UUID_RE);
		expect(new Set(segmentIds).size).toBe(3);
		expect(new Set(files).size).toBe(3);
		expect(manager.getSessionId()).toBe(canonicalId);
		expect(manager.getSegmentId()).toBe(segmentIds[2]!);
		expect(manager.getHeader()?.id).toBe(segmentIds[2]!);
		expect(manager.getHeader()?.conversationId).toBe(canonicalId);
		expect(manager.getHeader()?.segmentId).toBe(segmentIds[2]!);
		// The conversation creation time is immutable across segments.
		const createdAt = manager.getHeader()?.createdAt;
		expect(createdAt).toBeString();

		const reopened = await SessionManager.open(files[0]!);
		expect(reopened.getHeader()?.createdAt).toBe(createdAt);
	});

	it("resumes by canonical id and by either historical segment id, opening the current segment", async () => {
		using tempDir = TempDir.createSync("@zeta-identity-resume-");
		const { canonicalId, segmentIds, files } = await compactedTwice(tempDir);
		const current = path.resolve(files[2]!);

		for (const key of [canonicalId, segmentIds[1]!, segmentIds[0]!]) {
			const target = await resolveResumeTarget(key, tempDir.path(), tempDir.path());
			expect(target?.session.path).toBe(current);
			expect(target?.session.id).toBe(canonicalId);
		}

		const reopened = await SessionManager.open(current);
		expect(reopened.getSessionId()).toBe(canonicalId);
	});

	it("rejects a tampered v4 identity hash on open", async () => {
		using tempDir = TempDir.createSync("@zeta-identity-tamper-");
		const { manager, files } = await compactedTwice(tempDir);
		const file = files[2]!;
		const entries = readJsonl(file);
		const headerIndex = entries.findIndex(entry => entry.type === "session");
		// Test fixture: the header line written by this session's own manager.
		const header = entries[headerIndex] as unknown as SessionHeader;
		const identityHash = header.identityHash!;
		expect(identityHash.startsWith("sha256:")).toBe(true);

		// A changed origin/creation time no longer verifies. The hash is a
		// header-integrity check, not a transcript content hash.
		entries[headerIndex] = { ...entries[headerIndex], createdAt: "2020-01-01T00:00:00.000Z" };
		writeJsonl(file, entries);
		await expect(SessionManager.open(file)).rejects.toThrow(/identity hash does not match/);

		// Restore the correct hash preimage but corrupt the hash itself.
		entries[headerIndex] = { ...header, identityHash: `sha256:${"0".repeat(64)}` };
		writeJsonl(file, entries);
		await expect(SessionManager.open(file)).rejects.toThrow(/identity hash does not match/);

		// The untampered header still verifies.
		assertSessionIdentity(header, file);
		expect(manager.getSessionId()).toBe(header.conversationId!);
	});

	it("collapses segments of one conversation into one row with totals and aliases", async () => {
		using tempDir = TempDir.createSync("@zeta-identity-listing-");
		const { canonicalId, segmentIds, files } = await compactedTwice(tempDir);
		const raw = await listSessions(tempDir.path(), new FileSessionStorage());
		expect(raw.length).toBe(3);

		const rows = collapseSessionContinuations(raw);
		expect(rows.length).toBe(1);
		const row = rows[0]!;
		expect(row.id).toBe(canonicalId);
		expect(row.path).toBe(path.resolve(files[2]!));
		expect(row.segmentId).toBe(segmentIds[2]!);
		expect(row.continuationCount).toBe(2);
		expect(row.size).toBe(raw.reduce((sum, session) => sum + session.size, 0));
		expect(row.messageCount).toBe(raw.reduce((sum, session) => sum + session.messageCount, 0));
		expect(row.assistantTurns).toBe(raw.reduce((sum, session) => sum + (session.assistantTurns ?? 0), 0));
		expect(row.aliases).toEqual(expect.arrayContaining([segmentIds[1]!]));
		// The read-only history surface addresses an earlier segment by id.
		expect(row.segments?.map(segment => segment.id)).toEqual(segmentIds);
		expect(row.segments?.map(segment => segment.path)).toEqual(files.map(file => path.resolve(file)));
	});

	it("gives a fork a new canonical id while keeping parent ancestry", async () => {
		using tempDir = TempDir.createSync("@zeta-identity-fork-");
		const { manager, canonicalId } = await compactedTwice(tempDir);
		const previousSegment = manager.getSegmentId();
		const fork = await manager.fork();

		expect(fork).toBeDefined();
		expect(manager.getSessionId()).not.toBe(canonicalId);
		expect(manager.getHeader()?.conversationId).toBe(manager.getSessionId());
		expect(manager.getHeader()?.parentSession).toBe(previousSegment);
		const reopened = await SessionManager.open(fork!.newSessionFile);
		expect(reopened.getSessionId()).toBe(manager.getSessionId());
	});

	it("derives the canonical id of a legacy v3 continuation without rewriting it", async () => {
		using tempDir = TempDir.createSync("@zeta-identity-legacy-");
		const firstTimestamp = "2026-01-01T00:00:00.000Z";
		const secondTimestamp = "2026-01-02T00:00:00.000Z";
		const first = path.join(tempDir.path(), `${firstTimestamp.replace(/[:.]/g, "-")}_legacy-parent.jsonl`);
		const second = path.join(tempDir.path(), `${secondTimestamp.replace(/[:.]/g, "-")}_legacy-child.jsonl`);
		writeJsonl(first, [
			{ type: "session", version: 3, id: "legacy-parent", timestamp: firstTimestamp, cwd: tempDir.path() },
			{
				type: "message",
				id: "a",
				parentId: null,
				timestamp: firstTimestamp,
				message: { role: "user", content: "one" },
			},
		]);
		writeJsonl(second, [
			{
				type: "session",
				version: 3,
				id: "legacy-child",
				timestamp: secondTimestamp,
				cwd: tempDir.path(),
				continuationOf: "legacy-parent",
			},
			{
				type: "message",
				id: "b",
				parentId: null,
				timestamp: secondTimestamp,
				message: { role: "assistant", content: "two" },
			},
		]);

		const opened = await SessionManager.open(second);
		expect(opened.getSessionId()).toBe("legacy-parent");
		expect(opened.getSegmentId()).toBe("legacy-child");
		// Old files are not rewritten for identity.
		const firstHeader = readJsonl(first)[0]!;
		const secondHeader = readJsonl(second)[0]!;
		expect(firstHeader["version"]).toBe(3);
		expect("conversationId" in secondHeader ? secondHeader.conversationId : undefined).toBeUndefined();

		const sessions = await listSessions(tempDir.path(), new FileSessionStorage());
		expect(sessions.find(session => session.path === second)?.id).toBe("legacy-parent");
		const target = await resolveResumeTarget("legacy-parent", tempDir.path(), tempDir.path());
		expect(target?.session.path).toBe(path.resolve(second));
	});

	it("does not resolve an attach replica id as a resumable session", async () => {
		using tempDir = TempDir.createSync("@zeta-identity-replica-");
		const backendId = crypto.randomUUID();
		const replicaId = crypto.randomUUID();
		const replica = path.join(tempDir.path(), `${backendId}-${replicaId}.jsonl`);
		const createdAt = new Date().toISOString();
		writeJsonl(replica, [
			{
				type: "session",
				version: 4,
				id: replicaId,
				segmentId: replicaId,
				conversationId: replicaId,
				createdAt,
				identityHash: sessionIdentityHash({ conversationId: replicaId, createdAt }),
				timestamp: createdAt,
				cwd: tempDir.path(),
				client: "cli",
			},
		]);

		expect(await resolveResumableSession(replicaId, tempDir.path(), tempDir.path())).toBeUndefined();
		expect(await resolveResumableSession(backendId, tempDir.path(), tempDir.path())).toBeUndefined();
	});
});
