import * as fs from "node:fs";
import * as fsPromises from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

/**
 * Owned temporary directory, removed via `remove()` or `using`/`await using`.
 *
 * Prefixes follow `mkdtemp`: `"@name-"` creates under the OS temp dir, any other
 * prefix is a path (a bare `"name-"` lands in the process cwd), and no prefix
 * means `"@pi-temp-"`.
 */
export class TempDir {
	#path: string;
	private constructor(path: string) {
		this.#path = path;
	}

	static createSync(prefix?: string): TempDir {
		return new TempDir(fs.mkdtempSync(normalizePrefix(prefix)));
	}

	static async create(prefix?: string): Promise<TempDir> {
		return new TempDir(await fsPromises.mkdtemp(normalizePrefix(prefix)));
	}

	#removePromise: Promise<void> | null = null;

	path(): string {
		return this.#path;
	}

	absolute(): string {
		return path.resolve(this.#path);
	}

	remove(): Promise<void> {
		if (this.#removePromise) {
			return this.#removePromise;
		}
		const removePromise = removeWithRetries(this.#path);
		this.#removePromise = removePromise;
		return removePromise;
	}

	removeSync(): void {
		removeSyncWithRetries(this.#path);
		this.#removePromise = Promise.resolve();
	}

	toString(): string {
		return this.#path;
	}

	join(...paths: string[]): string {
		return path.join(this.#path, ...paths);
	}

	async [Symbol.asyncDispose](): Promise<void> {
		try {
			await this.remove();
		} catch {
			// Ignore cleanup errors
		}
	}

	[Symbol.dispose](): void {
		try {
			this.removeSync();
		} catch {
			// Ignore cleanup errors
		}
	}
}

let tempDir: string | undefined;

function normalizePrefix(prefix?: string): string {
	if (prefix && !prefix.startsWith("@")) return prefix;
	return path.join((tempDir ??= os.tmpdir()), prefix ? prefix.slice(1) : "pi-temp-");
}

const kRemoveOptions = { recursive: true, force: true } as const;
const kRemoveRetries = 150;
// 50ms × 150 retries = 7.5s total retry window. Windows releases file locks on
// SQLite DBs (and spawned-process CWDs) asynchronously after close(); the
// measured release latency reaches ~730ms–5s when a child process just died
// holding the directory, and the previous 2s window flaked suites that clean
// up temp trees containing agent.db.
const kRemoveRetryDelayMs = 50;
const kRetryableRemoveErrorCodes = new Set(["EBUSY", "EPERM", "ENOTEMPTY"]);
const kSleepBuffer = new Int32Array(new SharedArrayBuffer(4));

/** Removes a path recursively, retrying transient Windows deletion failures. */
export async function removeWithRetries(target: string): Promise<void> {
	for (let attempt = 0; ; attempt++) {
		try {
			await fsPromises.rm(target, kRemoveOptions);
			return;
		} catch (err) {
			if (!shouldRetryRemove(err, attempt)) throw err;
			// bun on Windows finalizes SQLite's db/-wal/-shm file and directory
			// handles on GC, so a closed database can still block deletion for
			// seconds. One forced major collection on the first retry releases
			// them immediately instead of burning the retry window.
			if (attempt === 0) Bun.gc(true);
			await Bun.sleep(kRemoveRetryDelayMs);
		}
	}
}

export function removeSyncWithRetries(target: string): void {
	for (let attempt = 0; ; attempt++) {
		try {
			fs.rmSync(target, kRemoveOptions);
			return;
		} catch (err) {
			if (!shouldRetryRemove(err, attempt)) throw err;
			if (attempt === 0) Bun.gc(true);
			sleepSync(kRemoveRetryDelayMs);
		}
	}
}

function shouldRetryRemove(err: unknown, attempt: number): boolean {
	return attempt < kRemoveRetries && process.platform === "win32" && isRetryableRemoveError(err);
}

function isRetryableRemoveError(err: unknown): boolean {
	return (
		typeof err === "object" &&
		err !== null &&
		"code" in err &&
		typeof err.code === "string" &&
		kRetryableRemoveErrorCodes.has(err.code)
	);
}

function sleepSync(ms: number): void {
	if ("sleepSync" in Bun && typeof Bun.sleepSync === "function") {
		Bun.sleepSync(ms);
		return;
	}
	Atomics.wait(kSleepBuffer, 0, 0, ms);
}

/**
 * Create a directory symlink in a platform-correct way. Windows denies
 * unprivileged file/dir symlinks (EPERM on `fs.symlink` without a type), but
 * allows directory *junctions*, which every test that links temp directories
 * should use instead. POSIX ignores the type argument.
 */
export function symlinkDirectorySync(target: string, linkPath: string): void {
	fs.symlinkSync(target, linkPath, process.platform === "win32" ? "junction" : "dir");
}

// A just-written directory can stay locked on Windows while an antivirus
// scanner or the search indexer reads its new files. Renaming it then fails
// with EACCES, EBUSY, or EPERM; retry with a bounded backoff.
const kRenameRetryDelaysMs = [100, 200, 400, 800, 1000, 1000, 1000, 1000, 1000, 1000, 1000] as const;
const kRetryableRenameErrorCodes = new Set(["EACCES", "EBUSY", "EPERM"]);

/** Rename a path, retrying transient Windows lock failures with a bounded backoff. */
export async function renameWithRetries(from: string, to: string): Promise<void> {
	for (let attempt = 0; ; attempt++) {
		try {
			await fsPromises.rename(from, to);
			return;
		} catch (err) {
			const delay = kRenameRetryDelaysMs[attempt];
			if (delay === undefined || process.platform !== "win32" || !isRetryableRenameError(err)) throw err;
			await Bun.sleep(delay);
		}
	}
}

function isRetryableRenameError(err: unknown): boolean {
	return (
		typeof err === "object" &&
		err !== null &&
		"code" in err &&
		typeof err.code === "string" &&
		kRetryableRenameErrorCodes.has(err.code)
	);
}
