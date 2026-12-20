/**
 * One live agent session per Team worker/task worktree.
 *
 * A Team worktree is a worker's private checkout: two sessions writing there
 * would race branches, module leases and the task claim. Startup therefore
 * takes a machine-local owner lease keyed by the worktree root and refuses a
 * second live session before any session is created. Read-only browsing (the
 * `git status`, `git log`, and the Team Hub browsing) opens no session and takes no lease.
 *
 * The lease follows the same OS-file rules as `utils/repo-lock.ts`: `wx`
 * creation is atomic across threads and processes, a dead same-host holder is
 * stolen, a remote holder only after `REMOTE_HOST_STALE_MS`, and release
 * removes the file only when it still carries this acquisition's token.
 * Unlike the short git mutation lock (`withRepoLock`), this one covers the
 * whole session lifetime and is Team-specific ownership of a private worktree;
 * subagents inside that session share its checkout optimistically (ADR-0171).
 */
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as fsp from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { logger } from "@linxiraos/pi-utils";
import { assertTeamLaunchAllowed, teamWorktreeRoot } from "./entry";
import { TeamWorktreeSessionConflictError } from "./errors";
import { canonicalPath } from "./paths";

/** How long a waiter polls for the current session to exit. */
const DEFAULT_WAIT_MS = 30_000;
/** A malformed owner file is abandoned after this long. */
const CORRUPT_GRACE_MS = 30_000;
/** A remote-host owner is only stolen after this long. */
const REMOTE_HOST_STALE_MS = 6 * 60 * 60_000;
/** Same-PID owners cannot be probed for liveness; treat a very old file as leaked. */
const SAME_PID_STALE_MS = 6 * 60 * 60_000;
const RETRY_MIN_MS = 10;
const RETRY_MAX_MS = 200;

/** The live session currently owning a Team worktree. */
export interface TeamWorktreeLeaseOwner {
	token: string;
	pid: number;
	host: string;
	/** Epoch milliseconds at acquisition. */
	startedAt: number;
	label?: string;
}

/** A held worktree session lease. `release` and `releaseSync` are idempotent. */
export interface TeamWorktreeLease {
	/** Canonical worker/task worktree root this lease owns. */
	readonly worktreeRoot: string;
	readonly token: string;
	readonly owner: TeamWorktreeLeaseOwner;
	release(): Promise<void>;
	/** Last-resort cleanup for synchronous process-exit hooks. */
	releaseSync(): void;
}

export interface AcquireTeamWorktreeLeaseOptions {
	/** Human label for the owner (shown in a second launch's refusal). */
	label?: string;
	/** Poll for the holder to exit instead of refusing immediately. Default false. */
	wait?: boolean;
	timeoutMs?: number;
	signal?: AbortSignal;
}

function lockRoot(): string {
	const configured = process.env.PI_REPO_LOCK_DIR?.trim();
	return configured ? path.resolve(configured) : path.join(os.tmpdir(), "zeta-repo-locks");
}

function hashKey(key: string): string {
	const normalized = process.platform === "win32" ? key.toLowerCase() : key;
	return createHash("sha256").update(normalized).digest("hex").slice(0, 32);
}

/** Machine-local owner file for `worktreeRoot`. Exported for tests and diagnostics. */
export function teamWorktreeLeasePath(worktreeRoot: string): string {
	return path.join(lockRoot(), `team-worktree-${hashKey(canonicalPath(worktreeRoot))}.json`);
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

interface ReadOwnerResult {
	owner: TeamWorktreeLeaseOwner | undefined;
	ageMs: number;
}

function parseOwner(text: string): TeamWorktreeLeaseOwner | undefined {
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		return undefined;
	}
	if (!value || typeof value !== "object") return undefined;
	const record = value as Partial<TeamWorktreeLeaseOwner>;
	if (typeof record.token !== "string") return undefined;
	if (typeof record.pid !== "number" || typeof record.startedAt !== "number") return undefined;
	return {
		token: record.token,
		pid: record.pid,
		host: typeof record.host === "string" ? record.host : hostId(),
		startedAt: record.startedAt,
		...(typeof record.label === "string" ? { label: record.label } : {}),
	};
}

async function readOwner(file: string): Promise<ReadOwnerResult> {
	try {
		const [text, stat] = await Promise.all([fsp.readFile(file, "utf8"), fsp.stat(file)]);
		return { owner: parseOwner(text), ageMs: Date.now() - stat.mtimeMs };
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return { owner: undefined, ageMs: 0 };
		throw error;
	}
}

function ownerIsStale(owner: TeamWorktreeLeaseOwner | undefined, ageMs: number): boolean {
	if (!owner) return ageMs > CORRUPT_GRACE_MS;
	if (owner.host !== hostId()) return Date.now() - owner.startedAt > REMOTE_HOST_STALE_MS;
	if (owner.pid !== process.pid) return !processAlive(owner.pid);
	// Another session in this process: no per-session liveness probe exists, so
	// only a very old file is treated as leaked.
	return Date.now() - owner.startedAt > SAME_PID_STALE_MS;
}

/**
 * Read the owner of `cwd`'s Team worktree, including a stale owner that a new
 * acquisition would steal. `undefined` when the worktree is unleased.
 */
export async function readTeamWorktreeLease(cwd: string): Promise<TeamWorktreeLeaseOwner | undefined> {
	const root = teamWorktreeRoot(cwd) ?? canonicalPath(cwd);
	return (await readOwner(teamWorktreeLeasePath(root))).owner;
}

/**
 * Take the exclusive session lease for `worktreeRoot` (a canonical Team
 * worker/task worktree). A live holder is refused with
 * {@link TeamWorktreeSessionConflictError}; stale owners are stolen.
 */
export async function acquireTeamWorktreeLease(
	worktreeRoot: string,
	options: AcquireTeamWorktreeLeaseOptions = {},
): Promise<TeamWorktreeLease> {
	const root = canonicalPath(worktreeRoot);
	const file = teamWorktreeLeasePath(root);
	const token = `${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
	const startedAt = Date.now();
	const owner: TeamWorktreeLeaseOwner = {
		token,
		pid: process.pid,
		host: hostId(),
		startedAt,
		...(options.label ? { label: options.label } : {}),
	};
	const deadline = Date.now() + Math.max(0, options.timeoutMs ?? DEFAULT_WAIT_MS);
	let delay = RETRY_MIN_MS;
	await fsp.mkdir(path.dirname(file), { recursive: true });

	for (;;) {
		if (options.signal?.aborted) {
			throw options.signal.reason instanceof Error
				? options.signal.reason
				: new Error("Team worktree lease acquisition aborted");
		}
		try {
			await fsp.writeFile(file, `${JSON.stringify(owner)}\n`, { flag: "wx" });
			let released = false;
			const release = async (): Promise<void> => {
				if (released) return;
				released = true;
				try {
					const current = await readOwner(file);
					if (current.owner?.token === token) await fsp.rm(file, { force: true });
				} catch (error) {
					logger.warn("team worktree lease release failed", {
						worktreeRoot: root,
						error: error instanceof Error ? error.message : String(error),
					});
				}
			};
			const releaseSync = (): void => {
				if (released) return;
				released = true;
				try {
					const current = parseOwner(fs.readFileSync(file, "utf8"));
					if (current?.token === token) fs.rmSync(file, { force: true });
				} catch (error) {
					if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
						logger.warn("team worktree lease release failed", {
							worktreeRoot: root,
							error: error instanceof Error ? error.message : String(error),
						});
					}
				}
			};
			return { worktreeRoot: root, token, owner, release, releaseSync };
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		}

		const { owner: holder, ageMs } = await readOwner(file);
		if (holder === undefined && ageMs === 0) continue; // released between create and read
		if (ownerIsStale(holder, ageMs)) {
			logger.debug("team worktree lease: stealing stale owner", {
				worktreeRoot: root,
				pid: holder?.pid,
				ageMs,
			});
			await fsp.rm(file, { force: true });
			continue;
		}
		if (!options.wait) throw new TeamWorktreeSessionConflictError(root, holder);
		if (Date.now() >= deadline) {
			throw new TeamWorktreeSessionConflictError(
				root,
				holder,
				`Waited ${Math.round((options.timeoutMs ?? DEFAULT_WAIT_MS) / 1000)}s.`,
			);
		}
		await sleep(delay);
		delay = Math.min(RETRY_MAX_MS, Math.round(delay * 1.5));
	}
}

/**
 * The launch entry point: refuse a base repository, then lease the containing
 * worker/task worktree. Returns `undefined` outside the Team worktree layout
 * (an ordinary directory or the Team root).
 */
export async function acquireTeamWorktreeLaunchLease(
	cwd: string,
	options: AcquireTeamWorktreeLeaseOptions = {},
): Promise<TeamWorktreeLease | undefined> {
	const { worktreeRoot } = assertTeamLaunchAllowed(cwd);
	if (!worktreeRoot) return undefined;
	return await acquireTeamWorktreeLease(worktreeRoot, options);
}
