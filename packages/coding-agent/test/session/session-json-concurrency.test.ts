/**
 * Session JSON/JSONL concurrency and lifecycle guarantees:
 * - distinct sessions in one directory stay independent (no global lock);
 * - one session's writers are serialized atomically and recover cleanly;
 * - segment rotation fences in-flight atomic rewrites and preserves expectedSize;
 * - title-slot updates survive parked atomic rewrites;
 * - close keeps its ownership lease through drain and draft GC;
 * - lease probe errors fail closed where requested.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as fsp from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { FileLock as NativeFileLock } from "@linxiraos/pi-natives";
import { getConfigRootDir, setAgentDir } from "@linxiraos/pi-utils";
import { closeSessionIndex } from "@linxiraos/zeta/session/session-index";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { FileSessionStorage, SessionLockError, isSessionLeaseHeld } from "@linxiraos/zeta/session/session-storage";
import { type SessionTitleUpdate, serializeTitleSlot } from "@linxiraos/zeta/session/session-title-slot";
import type { WriteTextAtomicOptions } from "@linxiraos/zeta/session/session-storage";

const SESSION_MANAGER_MODULE = path.join(import.meta.dir, "../../src/session/session-manager.ts");
const SESSION_STORAGE_MODULE = path.join(import.meta.dir, "../../src/session/session-storage.ts");

function user(content: string, timestamp = Date.now()) {
	return { role: "user" as const, content, timestamp };
}

function assistant(content: string, timestamp = Date.now()) {
	return {
		role: "assistant" as const,
		content: [{ type: "text" as const, text: content }],
		api: "anthropic-messages" as const,
		provider: "anthropic" as const,
		model: "test",
		usage: {
			input: 1,
			output: 1,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 2,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop" as const,
		timestamp,
	};
}

class ParkingRewriteStorage extends FileSessionStorage {
	readonly rewriteStarted = Promise.withResolvers<void>();
	readonly allowRewrite = Promise.withResolvers<void>();
	#parkNext = false;
	readonly atomicExpectedSizes: Array<number | null | undefined> = [];

	parkNextAtomicRewrite(): void {
		this.#parkNext = true;
	}

	override async writeTextAtomic(fpath: string, content: string, options?: WriteTextAtomicOptions): Promise<void> {
		if (this.#parkNext) {
			this.#parkNext = false;
			this.rewriteStarted.resolve();
			await this.allowRewrite.promise;
		}
		this.atomicExpectedSizes.push(options?.expectedSize);
		return super.writeTextAtomic(fpath, content, options);
	}
}

class GatedDeleteStorage extends FileSessionStorage {
	readonly deleteStarted = Promise.withResolvers<void>();
	readonly allowDelete = Promise.withResolvers<void>();

	override async deleteSessionWithArtifactsIf(
		sessionPath: string,
		shouldDelete: (content: string) => boolean,
	): Promise<boolean> {
		this.deleteStarted.resolve();
		await this.allowDelete.promise;
		return super.deleteSessionWithArtifactsIf(sessionPath, shouldDelete);
	}
}

const originalAgentDir = process.env.ZETA_CODING_AGENT_DIR;
const fallbackAgentDir = path.join(getConfigRootDir(), "agent");
let testAgentDir: string;
let root: string;

beforeEach(async () => {
	testAgentDir = await fsp.mkdtemp(path.join(os.tmpdir(), "zeta-session-concurrency-agent-"));
	root = await fsp.mkdtemp(path.join(os.tmpdir(), "zeta-session-concurrency-"));
	setAgentDir(testAgentDir);
});

afterEach(async () => {
	closeSessionIndex();
	if (originalAgentDir) setAgentDir(originalAgentDir);
	else {
		setAgentDir(fallbackAgentDir);
		delete process.env.ZETA_CODING_AGENT_DIR;
	}
	await fsp.rm(root, { recursive: true, force: true });
	await fsp.rm(testAgentDir, { recursive: true, force: true });
});

describe("session JSON concurrency", () => {
	it("interleaves 8 distinct managers in one directory through 50 appends, rewrites and atomic batches", async () => {
		const dir = path.join(root, "eight");
		fs.mkdirSync(dir, { recursive: true });
		const managers = Array.from({ length: 8 }, () => SessionManager.create(dir, dir, new FileSessionStorage()));
		const files = managers.map(manager => {
			const file = manager.getSessionFile();
			if (!file) throw new Error("Expected allocated session file");
			return file;
		});
		for (const manager of managers) await manager.ensureOnDisk();

		for (let step = 0; step < 50; step++) {
			await Promise.all(
				managers.map(async (manager, index) => {
					if (step % 10 === 0) {
						await manager.appendEntriesAtomically(() => {
							manager.appendCustomEntry("atomic_batch", { index, step });
							manager.appendMessage(user(`m${index}-s${step}`, step));
						});
					} else {
						if (step % 7 === 0) await manager.rewriteEntries();
						manager.appendMessage(user(`m${index}-s${step}`, step));
					}
				}),
			);
		}
		for (const manager of managers) {
			await manager.flush();
			await manager.close();
		}

		const jsonl = fs
			.readdirSync(dir)
			.filter(name => name.endsWith(".jsonl"))
			.sort();
		expect(jsonl).toEqual(files.map(file => path.basename(file)).sort());

		for (let index = 0; index < managers.length; index++) {
			const file = files[index]!;
			const reopened = await SessionManager.open(file, dir, new FileSessionStorage(), {
				suppressBreadcrumb: true,
			});
			try {
				const entries = reopened.getEntries();
				const users = entries.flatMap(entry =>
					entry.type === "message" && entry.message.role === "user" && typeof entry.message.content === "string"
						? [entry.message.content]
						: [],
				);
				const expected = Array.from({ length: 50 }, (_, step) => `m${index}-s${step}`);
				expect(users).toEqual(expected);
				const batches = entries.filter(entry => entry.type === "custom" && entry.customType === "atomic_batch");
				expect(batches).toHaveLength(5);
				const raw = fs.readFileSync(file, "utf8");
				const lines = raw.split("\n").filter(Boolean);
				expect(() => lines.map(line => JSON.parse(line))).not.toThrow();
			} finally {
				await reopened.close();
			}
		}
	}, 60_000);

	it("isolates publish gates per session: B completes while A fails closed", async () => {
		const dir = path.join(root, "gate");
		fs.mkdirSync(dir, { recursive: true });
		const managerA = SessionManager.create(dir, dir, new FileSessionStorage());
		const managerB = SessionManager.create(dir, dir, new FileSessionStorage());
		await managerA.ensureOnDisk();
		await managerB.ensureOnDisk();
		managerA.appendMessage(user("a-initial", 1));
		managerB.appendMessage(user("b-initial", 1));
		await managerA.flush();
		await managerB.flush();
		const fileA = managerA.getSessionFile()!;
		const fileB = managerB.getSessionFile()!;

		const gate = NativeFileLock.tryAcquire(path.join(dir, `.${path.basename(fileA)}.lock.os`));
		expect(gate.acquired).toBe(true);
		try {
			const aRewrite = managerA.rewriteEntries();
			const bWork = managerB.appendEntriesAtomically(() => {
				managerB.appendCustomEntry("gate_batch", { ok: true });
				managerB.appendMessage(user("b-during-a-gate", 2));
			});
			const [aResult, bResult] = await Promise.allSettled([aRewrite, bWork]);
			expect(aResult.status).toBe("rejected");
			if (aResult.status === "rejected") expect(aResult.reason).toBeInstanceOf(SessionLockError);
			expect(bResult.status).toBe("fulfilled");
			await managerB.rewriteEntries();
			managerB.appendMessage(user("b-after-rewrite", 3));
			await managerB.flush();
		} finally {
			gate.release();
		}
		const bText = fs.readFileSync(fileB, "utf8");
		expect(bText).toContain("b-during-a-gate");
		expect(bText).toContain("b-after-rewrite");
		expect(bText).toContain("gate_batch");
		await managerA.close().catch(() => undefined);
		await managerB.close();
	}, 30_000);

	it("runs 3 child processes on 3 files in one directory through a shared barrier", async () => {
		const dir = path.join(root, "multiprocess");
		const readyDir = path.join(root, "multiprocess-ready");
		fs.mkdirSync(dir, { recursive: true });
		fs.mkdirSync(readyDir, { recursive: true });
		const names = ["child-a", "child-b", "child-c"];
		const files: string[] = [];
		for (let index = 0; index < names.length; index++) {
			const manager = SessionManager.create(dir, dir, new FileSessionStorage());
			await manager.ensureOnDisk();
			files.push(manager.getSessionFile()!);
			await manager.close();
		}

		const script = path.join(root, "child.ts");
		await Bun.write(
			script,
			[
				`import * as fs from "node:fs";`,
				`import * as path from "node:path";`,
				`import { SessionManager } from ${JSON.stringify(SESSION_MANAGER_MODULE)};`,
				`import { FileSessionStorage } from ${JSON.stringify(SESSION_STORAGE_MODULE)};`,
				"const [file, readyDir, name] = process.argv.slice(2);",
				"const manager = await SessionManager.open(file, path.dirname(file), new FileSessionStorage(), { suppressBreadcrumb: true });",
				'manager.appendMessage({ role: "user", content: name + "-init", timestamp: 1 });',
				"await manager.flush();",
				'await Bun.write(path.join(readyDir, name), "ready");',
				"const deadline = Date.now() + 20000;",
				"while (fs.readdirSync(readyDir).length < 3) {",
				'	if (Date.now() >= deadline) throw new Error(name + " barrier timed out");',
				"	// Cross-process marker poll: no event loop in the sibling processes reports readiness.",
				"	Bun.sleepSync(5);",
				"}",
				"for (let i = 0; i < 13; i++) {",
				"	if (i % 4 === 0) {",
				"		await manager.appendEntriesAtomically(() => {",
				'			manager.appendCustomEntry("mp_batch", { name, i });',
				'			manager.appendMessage({ role: "user", content: name + "-" + i, timestamp: i + 2 });',
				"		});",
				"	} else {",
				"		if (i % 5 === 0) await manager.rewriteEntries();",
				'		manager.appendMessage({ role: "user", content: name + "-" + i, timestamp: i + 2 });',
				"	}",
				"	await manager.flush();",
				"}",
				"await manager.close();",
				'process.stdout.write("done\\n");',
			].join("\n"),
		);

		const children = names.map((name, index) =>
			Bun.spawn([process.execPath, script, files[index]!, readyDir, name], {
				stdin: "ignore",
				stdout: "pipe",
				stderr: "pipe",
				env: process.env,
			}),
		);
		const outputs = await Promise.all(
			children.map(async child => ({
				exitCode: await child.exited,
				stdout: await new Response(child.stdout).text(),
				stderr: await new Response(child.stderr).text(),
			})),
		);
		for (let index = 0; index < outputs.length; index++) {
			expect(outputs[index]!.exitCode, outputs[index]!.stderr).toBe(0);
			expect(outputs[index]!.stdout).toContain("done");
		}
		expect(fs.readdirSync(dir).filter(name => name.endsWith(".jsonl"))).toHaveLength(3);
		for (let index = 0; index < names.length; index++) {
			const name = names[index]!;
			const reopened = await SessionManager.open(files[index]!, dir, new FileSessionStorage(), {
				suppressBreadcrumb: true,
			});
			try {
				const entries = reopened.getEntries();
				const users = entries.flatMap(entry =>
					entry.type === "message" && entry.message.role === "user" && typeof entry.message.content === "string"
						? [entry.message.content]
						: [],
				);
				expect(users[0]).toBe(`${name}-init`);
				for (let i = 0; i < 13; i++) expect(users).toContain(`${name}-${i}`);
				expect(users.some(content => !content.startsWith(name))).toBe(false);
			} finally {
				await reopened.close();
			}
		}
	}, 60_000);

	it("rotates under a parked atomic rewrite without letting the stale rewrite clobber the new segment or expectedSize", async () => {
		const dir = path.join(root, "rotation");
		fs.mkdirSync(dir, { recursive: true });
		const storage = new ParkingRewriteStorage();
		const manager = SessionManager.create(dir, dir, storage);
		await manager.ensureOnDisk();
		const oldFile = manager.getSessionFile()!;
		const oldSegmentId = manager.getSegmentId();
		const firstUser = manager.appendMessage(user("retained before compaction", 1));
		await manager.setSessionName("Rotation Title", "user");
		manager.appendCompaction("rotation summary", undefined, firstUser, 1000);
		manager.appendMessage(user("latest before rotation", 2));
		await manager.flush();
		const oldBytes = fs.readFileSync(oldFile, "utf8");

		storage.parkNextAtomicRewrite();
		const parkedRewrite = manager.rewriteEntries();
		await storage.rewriteStarted.promise;

		const newFile = manager.segmentAfterCompaction();
		if (!newFile) throw new Error("Expected a rotated segment");
		expect(newFile).not.toBe(oldFile);
		expect(manager.getSessionFile()).toBe(newFile);
		expect(fs.existsSync(newFile)).toBe(false);

		manager.appendMessage(user("after rotation", 3));
		expect(fs.existsSync(newFile)).toBe(true);

		storage.allowRewrite.resolve();
		await parkedRewrite;
		expect(fs.readFileSync(oldFile, "utf8")).toBe(oldBytes);

		manager.appendMessage(user("after stale rewrite release", 4));
		const sizeBeforeRewrite = fs.statSync(newFile).size;
		storage.atomicExpectedSizes.length = 0;
		await manager.rewriteEntries();
		expect(storage.atomicExpectedSizes.at(-1)).toBe(sizeBeforeRewrite);

		const newSegmentId = manager.getSegmentId();
		await manager.close();
		const lines = fs
			.readFileSync(newFile, "utf8")
			.split("\n")
			.filter(Boolean)
			.map(line => JSON.parse(line) as Record<string, unknown>);
		expect(lines[0]).toMatchObject({ type: "title", title: "Rotation Title", source: "user" });
		const header = lines.find(line => line.type === "session");
		expect(header?.id).toBe(newSegmentId);
		expect(header?.id).not.toBe(oldSegmentId);
		expect(header?.continuationOf).toBe(oldSegmentId);
		const serialized = JSON.stringify(lines);
		expect(serialized).toContain("retained before compaction");
		expect(serialized).toContain("rotation summary");
		expect(serialized).toContain("after rotation");
		expect(serialized).toContain("after stale rewrite release");
	}, 30_000);

	it("keeps both the title entry and title slot when a rewrite parks while another manager renames", async () => {
		const dir = path.join(root, "title-race");
		fs.mkdirSync(dir, { recursive: true });
		const storage = new ParkingRewriteStorage();
		const segmentId = `seg-title-${process.pid}-${Bun.nanoseconds()}`;
		const conversationId = `conv-title-${process.pid}-${Bun.nanoseconds()}`;
		const file = path.join(dir, `2020-01-01T00-00-00-000Z_${segmentId}.jsonl`);
		const oldTime = "2020-01-01T00:00:00.000Z";
		const header = {
			type: "session",
			version: 4,
			id: segmentId,
			segmentId,
			conversationId,
			createdAt: oldTime,
			timestamp: oldTime,
			cwd: dir,
			title: "Old Title",
			titleSource: "user",
		};
		const fixtureLines = [
			JSON.stringify(header),
			JSON.stringify({
				type: "message",
				id: "u1",
				parentId: null,
				timestamp: oldTime,
				message: user("before title race", 1),
			}),
			JSON.stringify({
				type: "message",
				id: "a1",
				parentId: "u1",
				timestamp: oldTime,
				message: assistant("answer", 2),
			}),
		];
		fs.writeFileSync(
			file,
			`${serializeTitleSlot({ title: "Old Title", source: "user", updatedAt: oldTime })}${fixtureLines.join("\n")}\n`,
		);

		const managerA = await SessionManager.open(file, dir, storage, { suppressBreadcrumb: true });
		const managerB = await SessionManager.open(file, dir, new FileSessionStorage(), {
			suppressBreadcrumb: true,
		});
		storage.parkNextAtomicRewrite();
		const parkedRewrite = managerA.rewriteEntries();
		await storage.rewriteStarted.promise;

		await managerB.setSessionName("New Title", "user");
		await managerB.close();
		storage.allowRewrite.resolve();
		await parkedRewrite;
		await managerA.close();

		const lines = fs
			.readFileSync(file, "utf8")
			.split("\n")
			.filter(Boolean)
			.map(line => JSON.parse(line) as Record<string, unknown>);
		expect(lines[0]).toMatchObject({ type: "title", title: "New Title", source: "user" });
		const titleChanges = lines.filter(line => line.type === "title_change");
		expect(titleChanges.map(entry => entry.title)).toContain("New Title");
		const raw = JSON.stringify(lines);
		expect(raw).toContain("before title race");
		expect(raw).toContain("answer");

		const reopened = await SessionManager.open(file, dir, new FileSessionStorage(), {
			suppressBreadcrumb: true,
		});
		try {
			expect(reopened.getSessionName()).toBe("New Title");
		} finally {
			await reopened.close();
		}
	}, 30_000);

	it("carries a newer title slot written while an atomic rewrite is parked into the staged publish", async () => {
		const dir = path.join(root, "title-storage-race");
		fs.mkdirSync(dir, { recursive: true });
		const storage = new ParkingRewriteStorage();
		const file = path.join(dir, "storage-title.jsonl");
		const segmentId = `seg-storage-title-${process.pid}-${Bun.nanoseconds()}`;
		const oldTime = "2020-01-01T00:00:00.000Z";
		const header = {
			type: "session",
			version: 4,
			id: segmentId,
			segmentId,
			conversationId: segmentId,
			createdAt: oldTime,
			timestamp: oldTime,
			cwd: dir,
		};
		const oldSlot = serializeTitleSlot({ title: "Old Stored", source: "user", updatedAt: oldTime });
		const fullBody = `${JSON.stringify(header)}\n`;
		fs.writeFileSync(file, `${oldSlot}${fullBody}`);

		storage.parkNextAtomicRewrite();
		const rewrite = storage.writeTextAtomic(file, `${oldSlot}${fullBody}`);
		await storage.rewriteStarted.promise;
		await storage.updateSessionTitle(file, {
			title: "New Stored",
			source: "user",
			updatedAt: "2026-01-01T00:00:00.000Z",
		});
		storage.allowRewrite.resolve();
		await rewrite;
		const lines = fs.readFileSync(file, "utf8").split("\n");
		expect(JSON.parse(lines[0]!)).toMatchObject({ type: "title", title: "New Stored", source: "user" });
		expect(JSON.parse(lines[1]!)).toMatchObject({ type: "session", id: segmentId });
	}, 30_000);

	it("serializes updateSessionTitle under the publish gate instead of writing a replaced inode", async () => {
		const dir = path.join(root, "title-gate");
		fs.mkdirSync(dir, { recursive: true });
		const storage = new FileSessionStorage();
		const manager = SessionManager.create(dir, dir, storage);
		await manager.ensureOnDisk();
		const sessionFile = manager.getSessionFile()!;
		manager.appendMessage(user("gate title", 1));
		await manager.setSessionName("Before Gate", "user");
		await manager.flush();
		await manager.close();
		const before = fs.readFileSync(sessionFile, "utf8");
		const gate = NativeFileLock.tryAcquire(path.join(dir, `.${path.basename(sessionFile)}.lock.os`));
		expect(gate.acquired).toBe(true);
		try {
			const update: SessionTitleUpdate = {
				title: "Blocked Title",
				source: "user",
				updatedAt: new Date().toISOString(),
			};
			await expect(storage.updateSessionTitle(sessionFile, update)).rejects.toBeInstanceOf(SessionLockError);
			expect(fs.readFileSync(sessionFile, "utf8")).toBe(before);
		} finally {
			gate.release();
		}
		await storage.updateSessionTitle(sessionFile, {
			title: "After Gate",
			source: "user",
			updatedAt: new Date().toISOString(),
		});
		expect(fs.readFileSync(sessionFile, "utf8")).toContain("After Gate");
	}, 30_000);

	it("holds the ownership lease through drain and draft GC, releasing only after close finishes", async () => {
		const dir = path.join(root, "close-race");
		fs.mkdirSync(dir, { recursive: true });
		const storage = new GatedDeleteStorage();
		const manager = SessionManager.create(dir, dir, storage);
		manager.appendModelChange("test/model");
		await manager.saveDraft("draft in terminal A");
		await manager.saveDraft("");
		const sessionFile = manager.getSessionFile()!;
		const segmentId = manager.getSegmentId();
		expect(isSessionLeaseHeld(segmentId)).toBe(true);

		const closing = manager.close();
		await storage.deleteStarted.promise;
		expect(isSessionLeaseHeld(segmentId)).toBe(true);
		storage.allowDelete.resolve();
		await closing;
		expect(fs.existsSync(sessionFile)).toBe(false);
		expect(isSessionLeaseHeld(segmentId)).toBe(false);
	}, 30_000);

	it("fails closed on lease probe errors when requested while keeping the legacy default", () => {
		const blocker = path.join(root, "owners-is-a-file");
		fs.writeFileSync(blocker, "not a directory");
		const previous = process.env.PI_TEST_SESSION_OWNERS_DIR;
		process.env.PI_TEST_SESSION_OWNERS_DIR = blocker;
		try {
			const storage = new FileSessionStorage();
			const id = `lease-probe-error-${process.pid}-${Bun.nanoseconds()}`;
			const file = path.join(root, "lease-probe-error.jsonl");
			const legacy = storage.claimSession(id, file);
			expect(legacy).not.toBeNull();
			legacy?.();
			expect(storage.claimSession(id, file, { failClosed: true })).toBeNull();
		} finally {
			if (previous === undefined) delete process.env.PI_TEST_SESSION_OWNERS_DIR;
			else process.env.PI_TEST_SESSION_OWNERS_DIR = previous;
		}
	});
});
