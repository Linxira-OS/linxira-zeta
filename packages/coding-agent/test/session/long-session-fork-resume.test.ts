import { afterEach, describe, expect, it, vi } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { CURRENT_SESSION_VERSION, type SessionHeader } from "@linxiraos/zeta/session/session-entries";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import {
	FileSessionStorage,
	SessionLockError,
	SessionWriteConflictError,
} from "@linxiraos/zeta/session/session-storage";
import { TempDir } from "@linxiraos/pi-utils";

afterEach(() => {
	vi.restoreAllMocks();
});

function header(id: string, cwd: string): SessionHeader {
	return {
		type: "session",
		version: CURRENT_SESSION_VERSION,
		id,
		timestamp: "2026-12-15T00:00:00.000Z",
		cwd,
	};
}

function sessionBody(id: string, cwd: string, text: string): string {
	const headerLine = JSON.stringify(header(id, cwd));
	const messageLine = JSON.stringify({
		type: "message",
		id: "m1",
		parentId: null,
		timestamp: "2026-12-15T00:00:01.000Z",
		message: { role: "user", content: text, timestamp: Date.parse("2026-12-15T00:00:01.000Z") },
	});
	return `${headerLine}\n${messageLine}\n`;
}

class CountingFileStorage extends FileSessionStorage {
	readTextCalls = 0;

	override async readText(filePath: string): Promise<string> {
		this.readTextCalls++;
		return super.readText(filePath);
	}
}

class LargeFileStorage extends FileSessionStorage {
	override statSync(filePath: string) {
		return { ...super.statSync(filePath), size: 9 * 1024 * 1024 };
	}

	override async readText(): Promise<string> {
		throw new Error("Large sessions must stream");
	}
}

class MutateAfterFirstReadStorage extends FileSessionStorage {
	#mutated = false;
	readonly #mutate: () => void;

	constructor(mutate: () => void) {
		super();
		this.#mutate = mutate;
	}

	override async readText(filePath: string): Promise<string> {
		const text = await super.readText(filePath);
		if (!this.#mutated) {
			this.#mutated = true;
			this.#mutate();
		}
		return text;
	}
}

describe("long-session rewrite freshness preflight", () => {
	it("rejects a stale oversized line rewrite without staging a temp body", async () => {
		using tempDir = TempDir.createSync("@omp-long-rewrite-freshness-");
		const target = path.join(tempDir.path(), "session.jsonl");
		const storage = new FileSessionStorage();
		storage.writeLinesSync(target, ["seed\n"], { expectedSize: null });
		// Long sessions stream hundreds of lines; the stale rewrite must be
		// rejected before any of them reach a temp file.
		const lines = Array.from({ length: 64 }, (_, index) => `${index}:${"x".repeat(64 * 1024)}\n`);
		const staleSize = 1;

		const realOpen = fs.openSync;
		const stagedOpens: string[] = [];
		vi.spyOn(fs, "openSync").mockImplementation(((file: fs.PathLike, ...args: unknown[]) => {
			if (typeof file === "string" && file.endsWith(".tmp")) stagedOpens.push(file);
			return (realOpen as (...callArgs: unknown[]) => number)(file, ...args);
		}) as typeof fs.openSync);

		const createFile = Bun.file;
		const stagedBunFiles: string[] = [];
		vi.spyOn(Bun, "file").mockImplementation((input, options) => {
			const file =
				typeof input === "number"
					? createFile(input, options)
					: typeof input === "string" || input instanceof URL
						? createFile(input, options)
						: createFile(input, options);
			if (typeof input === "string" && input.endsWith(".tmp")) stagedBunFiles.push(input);
			return file;
		});

		expect(() => storage.writeLinesSync(target, lines, { expectedSize: staleSize })).toThrow(
			SessionWriteConflictError,
		);
		await expect(storage.writeLinesAtomic(target, lines, { expectedSize: staleSize })).rejects.toBeInstanceOf(
			SessionWriteConflictError,
		);
		expect(stagedOpens).toEqual([]);
		expect(stagedBunFiles).toEqual([]);
		expect(fs.readFileSync(target, "utf8")).toBe("seed\n");
	});

	it("keeps the publish lock fail-closed when the freshness precondition matches", async () => {
		using tempDir = TempDir.createSync("@omp-long-rewrite-lock-");
		const target = path.join(tempDir.path(), "session.jsonl");
		const storage = new FileSessionStorage();
		storage.writeLinesSync(target, ["original\n"], { expectedSize: null });
		const lockPath = path.join(tempDir.path(), ".session.jsonl.lock");
		fs.writeFileSync(lockPath, `${process.pid}:${Date.now()}\n`);
		try {
			await expect(
				storage.writeLinesAtomic(target, ["replacement\n"], { expectedSize: Buffer.byteLength("original\n") }),
			).rejects.toBeInstanceOf(SessionLockError);
			expect(fs.readFileSync(target, "utf8")).toBe("original\n");
		} finally {
			fs.unlinkSync(lockPath);
		}
	});
});

describe("SessionManager.open revive probe reuse", () => {
	it("loads a session only once on the revive path", async () => {
		using tempDir = TempDir.createSync("@omp-revive-single-load-");
		const filePath = path.join(tempDir.path(), "session.jsonl");
		await Bun.write(filePath, sessionBody("revive-once", tempDir.path(), "hello"));
		const storage = new CountingFileStorage();

		const manager = await SessionManager.open(filePath, undefined, storage, {
			suppressBreadcrumb: true,
			throwIfMissing: true,
		});
		try {
			expect(manager.getHeader()?.id).toBe("revive-once");
			expect(storage.readTextCalls).toBe(1);
		} finally {
			await manager.close();
		}
	});

	it("streams a long session once on the revive path", async () => {
		using tempDir = TempDir.createSync("@omp-revive-stream-once-");
		const filePath = path.join(tempDir.path(), "long.jsonl");
		await Bun.write(filePath, sessionBody("long-revive", tempDir.path(), "stream me"));
		const storage = new LargeFileStorage();
		const createFile = Bun.file;
		let streamReads = 0;
		vi.spyOn(Bun, "file").mockImplementation((input, options) => {
			const file =
				typeof input === "number"
					? createFile(input, options)
					: typeof input === "string" || input instanceof URL
						? createFile(input, options)
						: createFile(input, options);
			if (typeof input === "string" && path.resolve(input) === path.resolve(filePath)) {
				const originalStream = file.stream.bind(file);
				vi.spyOn(file, "stream").mockImplementation((...args) => {
					streamReads++;
					return originalStream(...args);
				});
			}
			return file;
		});

		const manager = await SessionManager.open(filePath, undefined, storage, {
			suppressBreadcrumb: true,
			throwIfMissing: true,
		});
		try {
			expect(manager.getHeader()?.id).toBe("long-revive");
			expect(streamReads).toBe(1);
		} finally {
			await manager.close();
		}
	});

	it("fails closed when the session file is deleted after the probe read", async () => {
		using tempDir = TempDir.createSync("@omp-revive-deleted-");
		const filePath = path.join(tempDir.path(), "session.jsonl");
		await Bun.write(filePath, sessionBody("deleted-mid-probe", tempDir.path(), "hello"));
		const storage = new MutateAfterFirstReadStorage(() => fs.unlinkSync(filePath));

		await expect(
			SessionManager.open(filePath, undefined, storage, { suppressBreadcrumb: true, throwIfMissing: true }),
		).rejects.toThrow(/ENOENT/);
		expect(fs.existsSync(filePath)).toBe(false);
	});

	it("fails closed when the session file is truncated after the probe read", async () => {
		using tempDir = TempDir.createSync("@omp-revive-truncated-");
		const filePath = path.join(tempDir.path(), "session.jsonl");
		await Bun.write(filePath, sessionBody("truncated-mid-probe", tempDir.path(), "hello"));
		const storage = new MutateAfterFirstReadStorage(() => fs.truncateSync(filePath, 0));

		await expect(
			SessionManager.open(filePath, undefined, storage, { suppressBreadcrumb: true, throwIfMissing: true }),
		).rejects.toThrow(/holds no entries/);
		expect(fs.readFileSync(filePath, "utf8")).toBe("");
	});

	it("reloads an equal-stat replacement because the header id changed", async () => {
		using tempDir = TempDir.createSync("@omp-revive-header-revalidate-");
		const filePath = path.join(tempDir.path(), "session.jsonl");
		const original = sessionBody("old-session", tempDir.path(), "from-old");
		const replacement = sessionBody("new-session", tempDir.path(), "from-new");
		expect(Buffer.byteLength(replacement)).toBe(Buffer.byteLength(original));
		await Bun.write(filePath, original);
		class FrozenStatStorage extends MutateAfterFirstReadStorage {
			override statSync(filePath: string) {
				return { ...super.statSync(filePath), size: 999, mtimeMs: 123, mtime: new Date(123) };
			}
		}
		const storage = new FrozenStatStorage(() => fs.writeFileSync(filePath, replacement));

		const manager = await SessionManager.open(filePath, undefined, storage, {
			suppressBreadcrumb: true,
			throwIfMissing: true,
		});
		try {
			expect(manager.getHeader()?.id).toBe("new-session");
			const entries = manager.getEntries();
			expect(
				entries.some(
					entry =>
						entry.type === "message" &&
						entry.message.role === "user" &&
						typeof entry.message.content === "string" &&
						entry.message.content === "from-new",
				),
			).toBe(true);
		} finally {
			await manager.close();
		}
	});
});
