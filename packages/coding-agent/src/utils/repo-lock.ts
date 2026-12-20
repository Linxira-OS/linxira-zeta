/**
 * Cross-process serialization for short git mutations.
 *
 * Git uses O_EXCL lock files (`index.lock`, `packed-refs.lock`, …) with no
 * waiter, so concurrent mutations against the same repository fail immediately
 * rather than block. Worktrees share the primary repo's metadata, so racing
 * across worktrees has the same failure mode.
 *
 * A module-level promise chain only serialized callers in one JavaScript
 * realm: worker threads and other omp processes each had their own map. This
 * module therefore takes an *OS-level* lock — an exclusively created file in a
 * machine-local lock directory — and also keeps a same-realm promise queue so
 * local callers do not poll against each other. `wx` creation is atomic across
 * threads and processes, so isolated patch apply and branch cherry-pick
 * serialize against every omp instance touching the same checkout.
 *
 * This is a short critical-section lock keyed by the primary repo root
 * ({@link withRepoLock}), so linked worktrees queue together. It is not a
 * whole-run checkout writer lease: parallel subagents and Vibe/Team workers
 * share an optimistic working tree by default (ADR-0171), and callers that
 * need separate checkouts use isolated task workspaces or separate worktrees.
 * Session JSON ownership/publish locks are independent per-session locks.
 *
 * Lock files carry `{pid, host, token, at}`. A lock held by a dead process on
 * this host is stolen; a malformed/old file is stolen after a grace period; a
 * live holder is never preempted. Stale removal first renames the lock to a
 * unique claim path and verifies it still carries the stale holder's token, so
 * a stale stealer cannot unconditionally remove a fresh replacement lock.
 */
import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import * as vcs from "@linxiraos/pi-natives/vcs";
import { logger } from "@linxiraos/pi-utils";
import { throwIfAborted } from "../tools/tool-errors";

/** Default wait for a short repo critical section. */
const DEFAULT_REPO_LOCK_TIMEOUT_MS = 120_000;
/** A file whose owner cannot be read is considered abandoned after this long. */
const CORRUPT_LOCK_GRACE_MS = 30_000;
/** Self-hosted same-PID lock with no way to prove liveness (a dead worker thread). */
const SAME_PID_STALE_MS = 60 * 60_000;
/** A remote-host lock is only stolen after this long. */
const REMOTE_HOST_STALE_MS = 6 * 60 * 60_000;
/** Fresh locks are assumed live without an OS liveness probe. */
const LIVE_PROBE_GRACE_MS = 1_000;
const RETRY_MIN_MS = 10;
const RETRY_MAX_MS = 200;

interface LockOwner {
	token: string;
	pid: number;
	host: string;
	at: number;
	label?: string;
}

function envMs(name: string, fallback: number): number {
	const raw = process.env[name]?.trim();
	if (!raw) return fallback;
	const value = Number(raw);
	return Number.isFinite(value) && value >= 0 ? value : fallback;
}

/** Machine-local directory for every lock and lease. Tests isolate it by env. */
function lockRoot(): string {
	const configured = process.env.PI_REPO_LOCK_DIR?.trim();
	return configured ? path.resolve(configured) : path.join(os.tmpdir(), "zeta-repo-locks");
}

function keyPath(key: string): string {
	return path.resolve(key);
}

function hashKey(key: string): string {
	const normalized = process.platform === "win32" ? keyPath(key).toLowerCase() : keyPath(key);
	return createHash("sha256").update(normalized).digest("hex").slice(0, 32);
}

/** Lock file guarding mutations of `cwd`'s primary repository. */
export function repoLockPath(cwd: string): string {
	const key = vcs.repo(cwd)?.primaryRoot() ?? cwd;
	return path.join(lockRoot(), `repo-${hashKey(key)}.lock`);
}

function newToken(): string {
	return `${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function hostId(): string {
	return os.hostname();
}

function processAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

function sleep(ms: number): Promise<void> {
	const { promise, resolve } = Promise.withResolvers<void>();
	setTimeout(resolve, ms);
	return promise;
}

async function readOwner(file: string): Promise<{ owner: LockOwner | undefined; ageMs: number }> {
	try {
		const [text, stat] = await Promise.all([fs.readFile(file, "utf8"), fs.stat(file)]);
		let owner: LockOwner | undefined;
		try {
			const parsed: unknown = JSON.parse(text);
			if (parsed && typeof parsed === "object") owner = parsed as LockOwner;
		} catch {
			// A partially written/corrupt file: judged by its age below.
		}
		return { owner, ageMs: Date.now() - stat.mtimeMs };
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return { owner: undefined, ageMs: 0 };
		throw error;
	}
}

function ownerIsStale(owner: LockOwner | undefined, ageMs: number): boolean {
	if (!owner) return ageMs > CORRUPT_LOCK_GRACE_MS;
	const age = Date.now() - owner.at;
	if (owner.host !== hostId()) return age > REMOTE_HOST_STALE_MS;
	if (owner.pid !== process.pid) {
		// Only probe for a dead PID once the lock is older than the grace
		// period: a live short critical section releases in milliseconds, and
		// probing a fresh PID on Windows can stall the poll loop.
		if (age < LIVE_PROBE_GRACE_MS && ageMs < LIVE_PROBE_GRACE_MS) return false;
		return !processAlive(owner.pid);
	}
	// Another thread of this process holds it. There is no reliable per-thread
	// liveness probe, so only a very old file is treated as abandoned.
	return age > envMs("PI_REPO_LOCK_SELF_STALE_MS", SAME_PID_STALE_MS);
}

/**
 * Remove a lock file we judged stale without unlinking a fresh replacement:
 * rename the current file to a unique claim path, verify it still carries the
 * stale holder's token, and drop it. If a newer lock was renamed by mistake,
 * restore it with a hard link (atomic, never overwrites a concurrent claim).
 */
async function stealStaleLock(file: string, staleToken: string | undefined, corrupt: boolean): Promise<void> {
	const claim = `${file}.stale-${newToken()}`;
	try {
		await fs.rename(file, claim);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
		throw error;
	}
	const moved = await readOwner(claim);
	const sameLock = staleToken
		? moved.owner?.token === staleToken
		: corrupt && moved.owner === undefined && moved.ageMs > CORRUPT_LOCK_GRACE_MS;
	if (sameLock) {
		await fs.rm(claim, { force: true });
		return;
	}
	try {
		await fs.link(claim, file);
		await fs.rm(claim, { force: true });
	} catch (error) {
		logger.warn("repo-lock: stale claim raced a newer lock", {
			file,
			error: error instanceof Error ? error.message : String(error),
		});
		await fs.rm(claim, { force: true }).catch(() => undefined);
	}
}

/**
 * Take `file` exclusively. Polls with jittered exponential backoff; a dead
 * holder's lock is moved aside with a unique rename claim. The returned
 * release removes the file only if it still carries this acquisition's token.
 */
async function acquireFileLock(
	file: string,
	options: { signal?: AbortSignal; timeoutMs: number; label?: string },
): Promise<() => Promise<void>> {
	const { signal } = options;
	const deadline = Date.now() + Math.max(0, options.timeoutMs);
	let delay = RETRY_MIN_MS;
	await fs.mkdir(path.dirname(file), { recursive: true });
	for (;;) {
		throwIfAborted(signal);
		const token = newToken();
		const owner: LockOwner = {
			token,
			pid: process.pid,
			host: hostId(),
			at: Date.now(),
			...(options.label ? { label: options.label } : {}),
		};
		try {
			await fs.writeFile(file, `${JSON.stringify(owner)}\n`, { flag: "wx" });
			return async () => {
				try {
					const current = await readOwner(file);
					if (current.owner?.token === token) await fs.rm(file, { force: true });
				} catch (error) {
					logger.warn("repo-lock: release failed", {
						file,
						error: error instanceof Error ? error.message : String(error),
					});
				}
			};
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		}
		const { owner: holder, ageMs } = await readOwner(file);
		if (holder === undefined && ageMs === 0) continue; // released between open and read
		if (ownerIsStale(holder, ageMs)) {
			logger.debug("repo-lock: stealing stale lock", {
				file,
				pid: holder?.pid,
				ageMs,
			});
			await stealStaleLock(file, holder?.token, holder === undefined);
			continue;
		}
		if (Date.now() >= deadline) {
			throw new Error(
				`Timed out waiting for ${options.label ?? "repository lock"} at ${file}` +
					(holder ? ` (held by pid ${holder.pid} on ${holder.host})` : ""),
			);
		}
		await sleep(delay);
		delay = Math.min(RETRY_MAX_MS, Math.round(delay * 1.5));
	}
}

const localQueues = new Map<string, Promise<void>>();

function waitForTurn(previous: Promise<void>, signal?: AbortSignal): Promise<void> {
	if (!signal) return previous;
	if (signal.aborted) return Promise.reject(signal.reason ?? new Error("Repository lock acquisition aborted"));
	const { promise, resolve, reject } = Promise.withResolvers<void>();
	let settled = false;
	const cleanup = (): void => signal.removeEventListener("abort", onAbort);
	const onAbort = (): void => {
		if (settled) return;
		settled = true;
		cleanup();
		reject(signal.reason ?? new Error("Repository lock acquisition aborted"));
	};
	signal.addEventListener("abort", onAbort, { once: true });
	previous.then(() => {
		if (settled) return;
		settled = true;
		cleanup();
		resolve();
	});
	return promise;
}

/**
 * Serialize an async block that mutates a git repository against every other
 * caller — in this thread, another worker thread, or another omp process —
 * operating on the same primary repository. Keyed by the primary repo root, so
 * worktrees of the same repo share one queue. A failing block does not poison
 * the lock for the next caller.
 *
 * Same-realm callers queue through a promise chain before contending for the
 * OS-file lock, so they do not back off against each other; another process
 * still contends through the file lock.
 *
 * Not reentrant: do NOT nest acquisitions for the same repo.
 */
export async function withRepoLock<T>(cwd: string, fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
	const key = repoLockPath(cwd);
	const previous = localQueues.get(key);
	const gate = Promise.withResolvers<void>();
	const tail = previous ? previous.then(() => gate.promise) : gate.promise;
	localQueues.set(key, tail);
	try {
		if (previous) await waitForTurn(previous, signal);
		throwIfAborted(signal);
		const release = await acquireFileLock(key, {
			signal,
			timeoutMs: envMs("PI_REPO_LOCK_TIMEOUT_MS", DEFAULT_REPO_LOCK_TIMEOUT_MS),
			label: "repository lock",
		});
		try {
			throwIfAborted(signal);
			return await fn();
		} finally {
			await release();
		}
	} finally {
		gate.resolve();
		void tail.finally(() => {
			if (localQueues.get(key) === tail) localQueues.delete(key);
		});
	}
}
