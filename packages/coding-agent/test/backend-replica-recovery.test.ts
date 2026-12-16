import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { recoverBackendReplicas } from "@linxiraos/zeta/session/backend-replica-recovery";
import { CURRENT_SESSION_VERSION, type SessionHeader } from "@linxiraos/zeta/session/session-entries";
import { sessionIdentityHash } from "@linxiraos/zeta/session/session-identity";

const BACKEND_ID = "019b0000-0000-7000-8000-000000000001";
const REPLICA_ID = "019b0000-0000-7000-8000-000000000002";

describe("backend replica recovery", () => {
	it("imports a stopped backend's replica once and keeps the backend session id", async () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-replica-recovery-"));
		try {
			const replicaDir = path.join(root, "backend");
			const sessionsRoot = path.join(root, "sessions");
			fs.mkdirSync(replicaDir);
			fs.mkdirSync(sessionsRoot);
			const cwd = path.join(root, "repo");
			fs.mkdirSync(cwd);
			fs.writeFileSync(
				path.join(replicaDir, `${BACKEND_ID}-${REPLICA_ID}.jsonl`),
				[
					JSON.stringify({ type: "session", id: REPLICA_ID, cwd, timestamp: "2026-12-13T00:00:00.000Z" }),
					JSON.stringify({
						type: "message",
						id: "message-1",
						timestamp: "2026-12-13T00:00:01.000Z",
						message: { role: "user", content: "hello" },
					}),
					"",
				].join("\n"),
			);

			const first = await recoverBackendReplicas({ replicaDir, sessionsRoot });
			expect(first).toMatchObject({ imported: 1, failed: 0 });
			const files: string[] = [];
			const walk = (dir: string) => {
				for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
					const target = path.join(dir, entry.name);
					if (entry.isDirectory()) walk(target);
					else files.push(target);
				}
			};
			walk(sessionsRoot);
			expect(files).toHaveLength(1);
			expect(path.basename(files[0]!)).toContain(BACKEND_ID);
			const header = JSON.parse(fs.readFileSync(files[0]!, "utf8").split("\n")[0]!);
			expect(header.id).toBe(BACKEND_ID);

			const second = await recoverBackendReplicas({ replicaDir, sessionsRoot });
			expect(second.imported + second.updated).toBe(0);
			expect(second.skipped).toBe(1);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});
});

function messageLine(id: string, text: string): string {
	return JSON.stringify({
		type: "message",
		id,
		parentId: null,
		timestamp: "2026-12-13T00:00:01.000Z",
		message: { role: "user", content: text },
	});
}

function walkFiles(dir: string): string[] {
	const files: string[] = [];
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const target = path.join(dir, entry.name);
		if (entry.isDirectory()) files.push(...walkFiles(target));
		else files.push(target);
	}
	return files;
}

function replicaV4Header(cwd: string, createdAt: string): SessionHeader {
	return {
		type: "session",
		version: CURRENT_SESSION_VERSION,
		id: REPLICA_ID,
		segmentId: REPLICA_ID,
		conversationId: REPLICA_ID,
		createdAt,
		identityHash: sessionIdentityHash({ conversationId: REPLICA_ID, createdAt }),
		timestamp: createdAt,
		cwd,
	} as SessionHeader;
}

describe("backend replica recovery identity", () => {
	it("mints a canonical v4 header from the backend conversation id, not the replica id", async () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-replica-canonical-"));
		try {
			const replicaDir = path.join(root, "backend");
			const sessionsRoot = path.join(root, "sessions");
			const cwd = path.join(root, "repo");
			fs.mkdirSync(replicaDir);
			fs.mkdirSync(sessionsRoot);
			fs.mkdirSync(cwd);
			const createdAt = "2026-12-12T12:20:04.675Z";
			fs.writeFileSync(
				path.join(replicaDir, `${BACKEND_ID}-${REPLICA_ID}.jsonl`),
				`${[JSON.stringify(replicaV4Header(cwd, createdAt)), messageLine("m1", "hello"), ""].join("\n")}`,
			);

			expect(await recoverBackendReplicas({ replicaDir, sessionsRoot })).toMatchObject({ imported: 1 });
			const files = walkFiles(sessionsRoot);
			expect(files).toHaveLength(1);
			const header = JSON.parse(fs.readFileSync(files[0]!, "utf8").split("\n")[0]!);
			expect(header.id).toBe(BACKEND_ID);
			expect(header.segmentId).toBe(BACKEND_ID);
			expect(header.conversationId).toBe(BACKEND_ID);
			expect(header.cwd).toBe(cwd);
			expect(header.identityHash).toBe(sessionIdentityHash({ conversationId: BACKEND_ID, createdAt }));
			expect(header.identityHash).not.toBe(sessionIdentityHash({ conversationId: REPLICA_ID, createdAt }));
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	it("finds a rotated local segment and preserves its canonical identity/cwd while merging newer entries", async () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-replica-rotated-"));
		try {
			const replicaDir = path.join(root, "backend");
			const sessionsRoot = path.join(root, "sessions");
			const repo = path.join(root, "FOS");
			const scratch = path.join(root, "Temp");
			for (const dir of [replicaDir, sessionsRoot, repo, scratch]) fs.mkdirSync(dir);
			const bucket = path.join(sessionsRoot, "--FOS--");
			fs.mkdirSync(bucket);
			const segmentId = "019b0000-0000-7000-8000-000000000009";
			const oldCreatedAt = "2026-11-30T07:52:17.647Z";
			const localHeader: SessionHeader = {
				type: "session",
				version: CURRENT_SESSION_VERSION,
				id: segmentId,
				segmentId,
				conversationId: BACKEND_ID,
				createdAt: oldCreatedAt,
				identityHash: sessionIdentityHash({ conversationId: BACKEND_ID, createdAt: oldCreatedAt }),
				timestamp: "2026-12-10T00:00:00.000Z",
				cwd: repo,
			} as SessionHeader;
			const localFile = path.join(bucket, `2026-12-10T00-00-00-000Z_${segmentId}.jsonl`);
			const originalLocal = `${[JSON.stringify(localHeader), messageLine("m1", "hello"), ""].join("\n")}`;
			fs.writeFileSync(localFile, originalLocal);

			const replicaCreatedAt = "2026-12-12T12:20:04.675Z";
			fs.writeFileSync(
				path.join(replicaDir, `${BACKEND_ID}-${REPLICA_ID}.jsonl`),
				`${[
					JSON.stringify(replicaV4Header(scratch, replicaCreatedAt)),
					messageLine("m1", "hello"),
					messageLine("m2", "newer turn"),
					"",
				].join("\n")}`,
			);

			expect(await recoverBackendReplicas({ replicaDir, sessionsRoot })).toMatchObject({ updated: 1 });
			const files = walkFiles(sessionsRoot);
			expect(files).toEqual([localFile]);
			const lines = fs.readFileSync(localFile, "utf8").split("\n").filter(Boolean);
			const header = JSON.parse(lines[0]!);
			expect(header).toMatchObject({
				id: segmentId,
				segmentId,
				conversationId: BACKEND_ID,
				cwd: repo,
				identityHash: localHeader.identityHash,
				createdAt: oldCreatedAt,
			});
			expect(lines).toHaveLength(3);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	it("does not overwrite a local transcript with the same message count but different content", async () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-replica-equal-"));
		try {
			const replicaDir = path.join(root, "backend");
			const sessionsRoot = path.join(root, "sessions");
			const repo = path.join(root, "FOS");
			for (const dir of [replicaDir, sessionsRoot, repo]) fs.mkdirSync(dir);
			const bucket = path.join(sessionsRoot, "--FOS--");
			fs.mkdirSync(bucket);
			const createdAt = "2026-11-30T07:52:17.647Z";
			const localHeader: SessionHeader = {
				type: "session",
				version: CURRENT_SESSION_VERSION,
				id: BACKEND_ID,
				segmentId: BACKEND_ID,
				conversationId: BACKEND_ID,
				createdAt,
				identityHash: sessionIdentityHash({ conversationId: BACKEND_ID, createdAt }),
				timestamp: createdAt,
				cwd: repo,
			} as SessionHeader;
			const localFile = path.join(bucket, `2026-11-30T07-52-17-647Z_${BACKEND_ID}.jsonl`);
			const originalLocal = `${[
				JSON.stringify(localHeader),
				messageLine("m1", "local question"),
				messageLine("m2", "local answer"),
				"",
			].join("\n")}`;
			fs.writeFileSync(localFile, originalLocal);
			fs.writeFileSync(
				path.join(replicaDir, `${BACKEND_ID}-${REPLICA_ID}.jsonl`),
				`${[
					JSON.stringify(replicaV4Header(repo, "2026-12-12T12:20:04.675Z")),
					messageLine("m1", "local question"),
					messageLine("m3", "different answer"),
					"",
				].join("\n")}`,
			);

			const result = await recoverBackendReplicas({ replicaDir, sessionsRoot });
			expect(result.updated + result.imported).toBe(0);
			expect(fs.readFileSync(localFile, "utf8")).toBe(originalLocal);
			expect(walkFiles(sessionsRoot)).toEqual([localFile]);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});
});

describe("backend replica recovery repair of pre-fix corrupted sessions", () => {
	it("repairs a corrupted header in place, preserving later local messages and enterable cwd", async () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-replica-repair-"));
		try {
			const replicaDir = path.join(root, "backend");
			const sessionsRoot = path.join(root, "sessions");
			const repo = path.join(root, "FOS");
			for (const dir of [replicaDir, sessionsRoot, repo]) fs.mkdirSync(dir);
			const bucket = path.join(sessionsRoot, "--FOS--");
			fs.mkdirSync(bucket);
			const replicaCreatedAt = "2026-12-12T12:20:04.675Z";
			const corruptHeader = {
				...replicaV4Header(repo, replicaCreatedAt),
				// Old recovery left header.id as the backend id while segmentId,
				// conversationId and identityHash still named the replica.
				id: BACKEND_ID,
			};
			const corruptFile = path.join(bucket, `2026-12-12T12-20-04-675Z_${BACKEND_ID}.jsonl`);
			const corruptContent = [
				JSON.stringify(corruptHeader),
				messageLine("m1", "hello"),
				messageLine("m2", "later local message"),
				"",
			].join("\n");
			fs.writeFileSync(corruptFile, corruptContent);

			await recoverBackendReplicas({ replicaDir, sessionsRoot });

			expect(walkFiles(sessionsRoot)).toEqual([corruptFile]);
			const lines = fs.readFileSync(corruptFile, "utf8").split("\n").filter(Boolean);
			const header = JSON.parse(lines[0]!);
			expect(header).toMatchObject({
				id: BACKEND_ID,
				segmentId: BACKEND_ID,
				conversationId: BACKEND_ID,
				cwd: repo,
			});
			expect(header.identityHash).toBe(
				sessionIdentityHash({ conversationId: BACKEND_ID, createdAt: replicaCreatedAt }),
			);
			expect(lines).toHaveLength(3);
			expect(lines[1]).toContain("hello");
			expect(lines[2]).toContain("later local message");
			expect(fs.existsSync(path.join(root, "recovered-duplicates"))).toBe(false);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	it("merges unique messages into the canonical file and quarantines the corrupted duplicate", async () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-replica-quarantine-"));
		try {
			const replicaDir = path.join(root, "backend");
			const sessionsRoot = path.join(root, "sessions");
			const repo = path.join(root, "FOS");
			const scratch = path.join(root, "Temp");
			for (const dir of [replicaDir, sessionsRoot, repo, scratch]) fs.mkdirSync(dir);
			const canonicalBucket = path.join(sessionsRoot, "--FOS--");
			const corruptBucket = path.join(sessionsRoot, "-tmp-Temp");
			fs.mkdirSync(canonicalBucket);
			fs.mkdirSync(corruptBucket);
			const createdAt = "2026-11-30T07:52:17.647Z";
			const canonicalHeader: SessionHeader = {
				type: "session",
				version: CURRENT_SESSION_VERSION,
				id: BACKEND_ID,
				segmentId: BACKEND_ID,
				conversationId: BACKEND_ID,
				createdAt,
				identityHash: sessionIdentityHash({ conversationId: BACKEND_ID, createdAt }),
				timestamp: createdAt,
				cwd: repo,
			} as SessionHeader;
			const canonicalFile = path.join(canonicalBucket, `2026-11-30T07-52-17-647Z_${BACKEND_ID}.jsonl`);
			const canonicalBefore = [JSON.stringify(canonicalHeader), messageLine("m1", "hello"), ""].join("\n");
			fs.writeFileSync(canonicalFile, canonicalBefore);

			const replicaCreatedAt = "2026-12-12T12:20:04.675Z";
			const corruptHeader = {
				...replicaV4Header(scratch, replicaCreatedAt),
				id: BACKEND_ID,
			};
			const corruptFile = path.join(corruptBucket, `2026-12-12T12-20-04-675Z_${BACKEND_ID}.jsonl`);
			const corruptContent = [
				JSON.stringify(corruptHeader),
				messageLine("m1", "hello"),
				messageLine("m2", "only on the corrupt copy"),
				"",
			].join("\n");
			fs.writeFileSync(corruptFile, corruptContent);

			await recoverBackendReplicas({ replicaDir, sessionsRoot });

			// Exactly one row remains inside the scan tree, with canonical identity/cwd.
			expect(walkFiles(sessionsRoot)).toEqual([canonicalFile]);
			const lines = fs.readFileSync(canonicalFile, "utf8").split("\n").filter(Boolean);
			expect(JSON.parse(lines[0]!)).toMatchObject({
				id: BACKEND_ID,
				segmentId: BACKEND_ID,
				conversationId: BACKEND_ID,
				cwd: repo,
				identityHash: canonicalHeader.identityHash,
			});
			expect(lines).toHaveLength(3);
			expect(lines.some(line => line.includes("only on the corrupt copy"))).toBe(true);

			// The duplicate's original bytes are preserved outside the scan tree.
			const quarantined = walkFiles(path.join(root, "recovered-duplicates"));
			expect(quarantined).toHaveLength(1);
			expect(fs.readFileSync(quarantined[0]!, "utf8")).toBe(corruptContent);

			// Idempotent: a second recovery changes nothing and creates no copy.
			await recoverBackendReplicas({ replicaDir, sessionsRoot });
			expect(walkFiles(sessionsRoot)).toEqual([canonicalFile]);
			expect(walkFiles(path.join(root, "recovered-duplicates"))).toHaveLength(1);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});
});
