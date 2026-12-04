/**
 * Cross-process serialization for git mutations and for whole-checkout writers.
 *
 * Git uses O_EXCL lock files (`index.lock`, `packed-refs.lock`, …) with no
 * waiter, so concurrent mutations against the same repository fail immediately
 * rather than block. Worktrees share the primary repo's metadata, so racing
 * across worktrees has the same failure mode.
 *
 * A module-level promise chain only serialized callers in one JavaScript
 * realm: worker threads and other omp processes each had their own map. This
 * module therefore takes an *OS-level* lock — an exclusively created file in a
 * machine-local lock directory. `wx` creation is atomic across threads and
 * processes, so isolated patch apply and branch cherry-pick now serialize
 * against every omp instance touching the same checkout.
 *
 * Two kinds of lock share the primitive:
 *
 * - {@link withRepoLock}: short critical sections (patch apply, stash/cherry
 *   pick). Keyed by the primary repo root, so linked worktrees queue together.
 * - {@link acquireWriterLease}: a long-lived lease on one checkout for a
 *   write-capable subagent's run. Read-only scouts never take one, so they stay
 *   parallel; a descendant of the current writer joins the lease (its parent is
 *   blocked in the `task` call), while a sibling waits or is refused.
 *
 * Lock files carry `{pid, host, token, at}`. A lock held by a dead process on
 * this host is stolen; a malformed/old file is stolen after a grace period; a
 * live holder is never preempted.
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
/** Default wait for a checkout writer lease. */
const DEFAULT_WRITER_LEASE_TIMEOUT_MS = 30 * 60_000;
/** A file whose owner cannot be read is considered abandoned after this long. */
const CORRUPT_LOCK_GRACE_MS = 30_000;
/** Self-hosted same-PID lock with no way to prove liveness (a dead worker thread). */
const SAME_PID_STALE_MS = 60 * 60_000;
/** A remote-host lock is only stolen after this long. */
const REMOTE_HOST_STALE_MS = 6 * 60 * 60_000;
/** Same-host live-process writer holdings older than this are treated as leaked. */
const WRITER_HOLDING_STALE_MS = 6 * 60 * 60_000;
const RETRY_MIN_MS = 10;
const RETRY_MAX_MS = 200;

interface LockOwner {
	token: string;
	pid: number;
	host: string;
	at: number;
	label?: string;
}

interface WriterHolding {
	token: string;
	agentId: string;
	parentAgentId?: string;
	pid: number;
	host: string;
	at: number;
	label?: string;
}

/** A held checkout writer lease. `release` is idempotent. */
export interface WriterLease {
	readonly checkoutRoot: string;
	readonly agentId: string;
	release(): Promise<void>;
}

/** A second writer asked for a checkout with `wait: false`, or timed out. */
export class WriterLeaseConflictError extends Error {
	readonly checkoutRoot: string;
	readonly holder: string | undefined;

	constructor(checkoutRoot: string, holder?: string, detail?: string) {
		const named = holder ? `agent "${holder}"` : "another agent";
		super(
			`Checkout ${checkoutRoot} is already being written by ${named}. ` +
				`${detail ?? "Wait for it to finish, give the writer an isolated checkout, or run writers one at a time."}`,
		);
		this.name = "WriterLeaseConflictError";
		this.checkoutRoot = checkoutRoot;
		this.holder = holder;
	}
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

/** The checkout a writer lease serializes: a linked worktree is its own checkout. */
export function writerCheckoutRoot(cwd: string): string {
	return vcs.repo(cwd)?.root() ?? path.resolve(cwd);
}

/** Metadata file listing `cwd`'s checkout writer holdings. */
export function writerLeasePath(cwd: string): string {
	return path.join(lockRoot(), `writer-${hashKey(writerCheckoutRoot(cwd))}.json`);
}

function writerGuardPath(cwd: string): string {
	return path.join(lockRoot(), `writer-${hashKey(writerCheckoutRoot(cwd))}.guard`);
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
	if (owner.host !== hostId()) return Date.now() - owner.at > REMOTE_HOST_STALE_MS;
	if (owner.pid !== process.pid) return !processAlive(owner.pid);
	// Another thread of this process holds it. There is no reliable per-thread
	// liveness probe, so only a very old file is treated as abandoned.
	return Date.now() - owner.at > envMs("PI_REPO_LOCK_SELF_STALE_MS", SAME_PID_STALE_MS);
}

/**
 * Take `file` exclusively. Polls with jittered exponential backoff; a dead
 * holder is stolen. The returned release removes the file only if it still
 * carries this acquisition's token.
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
			await fs.rm(file, { force: true });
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

/**
 * Serialize an async block that mutates a git repository against every other
 * caller — in this thread, another worker thread, or another omp process —
 * operating on the same primary repository. Keyed by the primary repo root, so
 * worktrees of the same repo share one queue. A failing block does not poison
 * the lock for the next caller.
 *
 * Not reentrant: do NOT nest acquisitions for the same repo.
 */
export async function withRepoLock<T>(cwd: string, fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
	const release = await acquireFileLock(repoLockPath(cwd), {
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
}

async function readWriterHoldings(file: string): Promise<WriterHolding[]> {
	let text: string;
	try {
		text = await fs.readFile(file, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw error;
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		// A partial write: an empty list lets the next acquisition repair it.
		return [];
	}
	const raw = Array.isArray(parsed) ? parsed : [];
	const holdings: WriterHolding[] = [];
	for (const value of raw) {
		if (!value || typeof value !== "object") continue;
		const holding = value as Partial<WriterHolding>;
		if (typeof holding.agentId !== "string" || typeof holding.token !== "string") continue;
		if (typeof holding.at !== "number" || typeof holding.pid !== "number") continue;
		const host = typeof holding.host === "string" ? holding.host : hostId();
		const stale =
			host !== hostId()
				? Date.now() - holding.at > REMOTE_HOST_STALE_MS
				: holding.pid !== process.pid
					? !processAlive(holding.pid)
					: Date.now() - holding.at > envMs("PI_WRITER_LEASE_STALE_MS", WRITER_HOLDING_STALE_MS);
		if (stale) continue;
		holdings.push({
			token: holding.token,
			agentId: holding.agentId,
			parentAgentId: typeof holding.parentAgentId === "string" ? holding.parentAgentId : undefined,
			pid: holding.pid,
			host,
			at: holding.at,
			label: typeof holding.label === "string" ? holding.label : undefined,
		});
	}
	return holdings;
}

async function writeWriterHoldings(file: string, holdings: readonly WriterHolding[]): Promise<void> {
	if (holdings.length === 0) {
		await fs.rm(file, { force: true });
		return;
	}
	await fs.writeFile(file, `${JSON.stringify(holdings)}\n`);
}

/**
 * Acquire the exclusive writer lease for the checkout containing `cwd`.
 *
 * `ancestorIds` is the requester's parent chain (its parent, grandparent, …).
 * A holder in that chain is the ancestor whose `task` call this run serves, so
 * the lease is joined instead of contended; unrelated holders — a sibling or a
 * different session — are a conflict. With `wait: false` a conflict throws
 * immediately; otherwise this waits up to `timeoutMs`.
 */
export async function acquireWriterLease(
	cwd: string,
	options: {
		agentId: string;
		parentAgentId?: string;
		/** Parent chain of `agentId` (excluding itself), nearest first. */
		ancestorIds?: readonly string[];
		wait?: boolean;
		timeoutMs?: number;
		signal?: AbortSignal;
		label?: string;
	},
): Promise<WriterLease> {
	const checkoutRoot = writerCheckoutRoot(cwd);
	const file = writerLeasePath(cwd);
	const guardFile = writerGuardPath(cwd);
	const token = newToken();
	const timeoutMs = options.timeoutMs ?? envMs("PI_WRITER_LEASE_TIMEOUT_MS", DEFAULT_WRITER_LEASE_TIMEOUT_MS);
	const wait = options.wait !== false;
	const deadline = Date.now() + Math.max(0, timeoutMs);
	const ancestors = new Set(options.ancestorIds ?? []);
	if (options.parentAgentId) ancestors.add(options.parentAgentId);
	let conflict: WriterHolding | undefined;
	let delay = RETRY_MIN_MS;
	for (;;) {
		throwIfAborted(options.signal);
		const releaseGuard = await acquireFileLock(guardFile, {
			signal: options.signal,
			timeoutMs: Math.min(timeoutMs, DEFAULT_REPO_LOCK_TIMEOUT_MS),
			label: "checkout writer-lease guard",
		});
		try {
			const holders = await readWriterHoldings(file);
			const blocker = holders.find(
				holding => !ancestors.has(holding.agentId) && holding.agentId !== options.agentId,
			);
			if (!blocker) {
				const holding: WriterHolding = {
					token,
					agentId: options.agentId,
					...(options.parentAgentId ? { parentAgentId: options.parentAgentId } : {}),
					pid: process.pid,
					host: hostId(),
					at: Date.now(),
					...(options.label ? { label: options.label } : {}),
				};
				await writeWriterHoldings(file, [...holders, holding]);
				let released = false;
				return {
					checkoutRoot,
					agentId: options.agentId,
					release: async () => {
						if (released) return;
						released = true;
						let releaseMeta: (() => Promise<void>) | undefined;
						try {
							releaseMeta = await acquireFileLock(guardFile, {
								timeoutMs: DEFAULT_REPO_LOCK_TIMEOUT_MS,
								label: "checkout writer-lease guard",
							});
							const current = await readWriterHoldings(file);
							await writeWriterHoldings(
								file,
								current.filter(entry => entry.token !== token),
							);
						} catch (error) {
							logger.warn("writer lease release failed", {
								checkoutRoot,
								error: error instanceof Error ? error.message : String(error),
							});
						} finally {
							await releaseMeta?.();
						}
					},
				};
			}
			conflict = blocker;
		} finally {
			await releaseGuard();
		}
		if (!wait) {
			throw new WriterLeaseConflictError(checkoutRoot, conflict?.agentId);
		}
		if (Date.now() >= deadline) {
			throw new WriterLeaseConflictError(
				checkoutRoot,
				conflict?.agentId,
				`Waited ${Math.round(timeoutMs / 1000)}s for it to finish.`,
			);
		}
		await sleep(delay);
		delay = Math.min(RETRY_MAX_MS, Math.round(delay * 1.5));
	}
}

/** Run `fn` while holding the checkout writer lease; always releases. */
export async function withWriterLease<T>(
	cwd: string,
	options: Parameters<typeof acquireWriterLease>[1],
	fn: () => Promise<T>,
): Promise<T> {
	const lease = await acquireWriterLease(cwd, options);
	try {
		return await fn();
	} finally {
		await lease.release();
	}
}
