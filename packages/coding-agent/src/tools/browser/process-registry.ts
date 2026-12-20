/**
 * Durable ownership registry for browser processes zeta starts.
 *
 * Browser tabs can leak Chromium / Electron process trees when cleanup times
 * out, a session is disposed abnormally, or a zetacode process crashes. The
 * in-process handle maps die with that process, so this module records one
 * JSON file per zeta-launched browser process under the project's daemon
 * runtime directory. A later event-driven janitor (daemon start/restore,
 * shared-browser attach, session dispose, `ps`/stop) reaps records whose
 * owning zetacode process is gone.
 *
 * Safety contract:
 *  - Only processes zeta launched and recorded here (or tagged with
 *    `ZETA_BROWSER_OWNER` and matching browser automation flags, handled by the
 *    leftover-process reaper) are ever terminated. Borrowed CDP endpoints,
 *    relay browsers, and user Chrome have no record and are never scanned.
 *  - A recorded PID is verified against its recorded start time before any
 *    signal is sent; a live PID that does not match is left alone and the
 *    stale record is dropped.
 *  - A `shared-daemon` record belongs to a daemon-supervised unit whose
 *    lifecycle (leases, idle stop, restore) is owned by the daemon. The
 *    janitor cleans the record once its process is gone but never kills a
 *    shared daemon by owner death.
 *  - Temporary profiles (`omp-chrome-profile-*` under the OS temp directory)
 *    are only removed when referenced by a dead/killed record or when their
 *    lock/active-port proves they are orphaned. User profiles are never
 *    scanned.
 */
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { Stats } from "node:fs";
import {
	getDaemonRuntimeDir,
	getDaemonRuntimeRoot,
	getProjectDir,
	isEnoent,
	isPidAlive,
	isRecord,
	logger,
	removeWithRetries,
} from "@linxiraos/pi-utils";
import { Process, ProcessStatus } from "@linxiraos/pi-natives";

/** Kind of zeta-launched browser process recorded in the registry. */
export type BrowserProcessKind =
	| "spawned-app"
	| "process-local"
	| "shared-daemon"
	| "plan-image"
	| "signin"
	| "webkit-host";

/** On-disk record for one zeta-launched browser process. */
export interface BrowserProcessRecord {
	pid: number;
	/** OS process start time (ms since epoch) used as a pid-reuse guard; null when unreadable. */
	startTime: number | null;
	kind: BrowserProcessKind;
	executable: string;
	profileDir: string | null;
	projectDir: string;
	ownerPid: number;
	ownerSessionId: string | null;
	daemonName: string | null;
	updatedAt: number;
}

export interface BrowserProcessInput {
	pid: number;
	startTime?: number | null;
	kind: BrowserProcessKind;
	executable: string;
	profileDir?: string | null;
	projectDir?: string;
	ownerPid?: number;
	ownerSessionId?: string | null;
	daemonName?: string | null;
	updatedAt?: number;
}

const REGISTRY_DIRNAME = "browser-processes";
const TEMP_PROFILE_PREFIX = "omp-chrome-profile-";
const START_TIME_TOLERANCE_MS = 1_000;
const DEFAULT_PROFILE_GRACE_MS = 60_000;
/** Kinds whose owner death makes the process safe for the janitor to reap. */
const OWNED_KILLABLE_KINDS: Record<BrowserProcessKind, boolean> = {
	"spawned-app": true,
	"process-local": true,
	"shared-daemon": false,
	"plan-image": true,
	signin: true,
	"webkit-host": true,
};

/** Registry directories this process has written or scanned, so session cleanup does not need a projectDir. */
const knownRegistryDirs = new Set<string>();
/** In-process pid -> registry file, for direct cleanup without rescanning. */
const knownFilesByPid = new Map<number, string>();

/** Registry directory for one project's browser process records. */
export function browserProcessRegistryDir(projectDir: string = getProjectDir()): string {
	const dir = path.join(getDaemonRuntimeDir(projectDir), REGISTRY_DIRNAME);
	knownRegistryDirs.add(path.resolve(dir));
	return dir;
}

function recordFile(dir: string, pid: number): string {
	return path.join(dir, `${pid}.json`);
}

function parseRecord(value: unknown): BrowserProcessRecord | undefined {
	if (!isRecord(value)) return undefined;
	const { pid, startTime, kind, executable, projectDir, ownerPid, updatedAt } = value;
	if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid <= 0) return undefined;
	if (startTime !== null && (typeof startTime !== "number" || !Number.isFinite(startTime))) return undefined;
	if (typeof kind !== "string" || kind.length === 0) return undefined;
	if (typeof executable !== "string" || executable.length === 0) return undefined;
	if (typeof projectDir !== "string" || projectDir.length === 0) return undefined;
	if (typeof ownerPid !== "number" || !Number.isSafeInteger(ownerPid) || ownerPid <= 0) return undefined;
	if (typeof updatedAt !== "number" || !Number.isFinite(updatedAt)) return undefined;
	return {
		pid,
		startTime,
		kind: kind as BrowserProcessKind,
		executable,
		profileDir: typeof value.profileDir === "string" ? value.profileDir : null,
		projectDir,
		ownerPid,
		ownerSessionId: typeof value.ownerSessionId === "string" ? value.ownerSessionId : null,
		daemonName: typeof value.daemonName === "string" ? value.daemonName : null,
		updatedAt,
	};
}

async function writeRecord(file: string, record: BrowserProcessRecord): Promise<void> {
	const dir = path.dirname(file);
	await fs.mkdir(dir, { recursive: true });
	const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
	try {
		await Bun.write(tmp, JSON.stringify(record));
		await fs.rename(tmp, file);
	} catch (error) {
		await fs.rm(tmp, { force: true }).catch(() => undefined);
		throw error;
	}
}

/**
 * Record a zeta-launched browser process. Best-effort: a registry write
 * failure must never break a browser launch, and the caller's direct handle
 * cleanup still terminates the process.
 */
export async function registerBrowserProcess(input: BrowserProcessInput): Promise<BrowserProcessRecord> {
	const projectDir = input.projectDir && input.projectDir.length > 0 ? input.projectDir : getProjectDir();
	const startTime =
		input.startTime !== undefined ? input.startTime : (Process.fromPid(input.pid)?.startTime() ?? null);
	const record: BrowserProcessRecord = {
		pid: input.pid,
		startTime,
		kind: input.kind,
		executable: input.executable,
		profileDir: input.profileDir ?? null,
		projectDir,
		ownerPid: input.ownerPid ?? process.pid,
		ownerSessionId: input.ownerSessionId ?? null,
		daemonName: input.daemonName ?? null,
		updatedAt: input.updatedAt ?? Date.now(),
	};
	const dir = browserProcessRegistryDir(projectDir);
	const file = recordFile(dir, record.pid);
	try {
		await writeRecord(file, record);
		knownFilesByPid.set(record.pid, file);
	} catch (error) {
		logger.debug("Failed to record browser process ownership", {
			pid: record.pid,
			kind: record.kind,
			error: error instanceof Error ? error.message : String(error),
		});
	}
	return record;
}

/** Drop the record for `pid` (normal close or after a confirmed kill). */
export async function forgetBrowserProcess(pid: number, projectDir?: string): Promise<void> {
	const files = new Set<string>();
	if (projectDir) files.add(recordFile(browserProcessRegistryDir(projectDir), pid));
	const known = knownFilesByPid.get(pid);
	if (known) files.add(known);
	knownFilesByPid.delete(pid);
	if (files.size === 0) return; // no known/owned record to remove
	for (const file of files) {
		await fs.rm(file, { force: true }).catch(() => undefined);
	}
}

/** On-disk record with its path, used by scans and the janitor. */
interface StoredBrowserProcess {
	record: BrowserProcessRecord;
	file: string;
}

async function readDirRecords(dir: string): Promise<StoredBrowserProcess[]> {
	let entries: string[];
	try {
		entries = await fs.readdir(dir);
	} catch (error) {
		if (isEnoent(error)) return [];
		throw error;
	}
	const stored: StoredBrowserProcess[] = [];
	for (const entry of entries) {
		if (!entry.endsWith(".json")) continue;
		const file = path.join(dir, entry);
		let raw: unknown;
		try {
			raw = (await Bun.file(file).json()) as unknown;
		} catch {
			continue; // torn or malformed record; another process may be rewriting it
		}
		const record = parseRecord(raw);
		if (!record) continue; // corrupt shape — tolerate and never act on it
		knownRegistryDirs.add(path.resolve(dir));
		stored.push({ record, file });
	}
	return stored;
}

async function allRegistryDirs(): Promise<string[]> {
	const dirs = new Set<string>([path.resolve(browserProcessRegistryDir())]);
	for (const dir of knownRegistryDirs) dirs.add(dir);
	let projects: string[];
	try {
		projects = await fs.readdir(getDaemonRuntimeRoot());
	} catch (error) {
		if (!isEnoent(error)) {
			logger.debug("Failed to list daemon runtime projects for browser process sweep", {
				error: error instanceof Error ? error.message : String(error),
			});
		}
		projects = [];
	}
	for (const project of projects) {
		dirs.add(path.resolve(path.join(getDaemonRuntimeRoot(), project, REGISTRY_DIRNAME)));
	}
	return [...dirs];
}

/** Directories a query or sweep should read. */
function selectRegistryDirs(opts: { projectDir?: string; registryDir?: string }): Promise<string[]> | string[] {
	if (opts.registryDir) return [path.resolve(opts.registryDir)];
	if (opts.projectDir) return [path.resolve(browserProcessRegistryDir(opts.projectDir))];
	return allRegistryDirs();
}

/** Read valid browser process records (corrupt/torn files are skipped). */
export async function collectBrowserProcessRecords(
	opts: {
		projectDir?: string;
		registryDir?: string;
	} = {},
): Promise<BrowserProcessRecord[]> {
	const dirs = await selectRegistryDirs(opts);
	const records: BrowserProcessRecord[] = [];
	for (const dir of dirs) {
		for (const stored of await readDirRecords(dir)) records.push(stored.record);
	}
	return records;
}

function startTimeMatches(record: BrowserProcessRecord, ref: Process): boolean {
	if (record.startTime === null) return false;
	const observed = ref.startTime();
	return observed !== null && Math.abs(observed - record.startTime) <= START_TIME_TOLERANCE_MS;
}

function isRunning(pid: number): boolean {
	const ref = Process.fromPid(pid);
	return ref !== null && ref.status() === ProcessStatus.Running;
}

/** Confirm the recorded process is no longer running (same pid/startTime identity). */
async function confirmExited(record: BrowserProcessRecord): Promise<boolean> {
	const ref = Process.fromPid(record.pid);
	if (!ref || ref.status() !== ProcessStatus.Running) return true;
	if (!startTimeMatches(record, ref)) return true; // pid was reused by a different process
	try {
		const exited = await ref.waitForExit({ timeoutMs: 1_500 });
		if (exited) return true;
	} catch {
		// fall through to a final status check
	}
	const after = Process.fromPid(record.pid);
	if (!after || after.status() !== ProcessStatus.Running) return true;
	return !startTimeMatches(record, after);
}

/**
 * Terminate a recorded browser process after verifying its PID and start time.
 * Deletes the record only after exit is confirmed; a still-running process
 * keeps its record for a later sweep. Returns true when the process is gone.
 */
export async function terminateOwnedBrowserProcess(
	record: BrowserProcessRecord,
	registryDir?: string,
): Promise<boolean> {
	const file = recordFile(registryDir ?? browserProcessRegistryDir(record.projectDir), record.pid);
	const ref = Process.fromPid(record.pid);
	if (!ref || ref.status() !== ProcessStatus.Running) {
		await fs.rm(file, { force: true }).catch(() => undefined);
		knownFilesByPid.delete(record.pid);
		return true;
	}
	if (record.startTime === null || !startTimeMatches(record, ref)) {
		// PID reuse or unverifiable start time: never signal an unknown process.
		logger.debug("Dropping stale browser process record without killing", {
			pid: record.pid,
			kind: record.kind,
			recordedStart: record.startTime,
			observedStart: ref.startTime(),
		});
		await fs.rm(file, { force: true }).catch(() => undefined);
		knownFilesByPid.delete(record.pid);
		return false;
	}
	try {
		// Only pass `group` when the target leads its own process group; otherwise
		// the native call would signal zeta's own group. Descendants are captured
		// and killed by `terminate` either way.
		const group = ref.groupId() === ref.pid;
		await ref.terminate({ group, gracefulMs: 1_000, timeoutMs: 5_000 });
	} catch (error) {
		logger.debug("Browser process terminate failed", {
			pid: record.pid,
			kind: record.kind,
			error: error instanceof Error ? error.message : String(error),
		});
	}
	if (!(await confirmExited(record))) {
		logger.warn("Browser process did not exit after termination; keeping its record", {
			pid: record.pid,
			kind: record.kind,
		});
		return false;
	}
	await fs.rm(file, { force: true }).catch(() => undefined);
	knownFilesByPid.delete(record.pid);
	return true;
}

function isTempProfileDir(profileDir: string, tempDirs: readonly string[]): boolean {
	if (!path.basename(profileDir).startsWith(TEMP_PROFILE_PREFIX)) return false;
	const resolved = path.resolve(profileDir);
	for (const tempDir of tempDirs) {
		const base = path.resolve(tempDir);
		const sep = path.sep;
		if (resolved === base || resolved.toLowerCase().startsWith(`${base}${sep}`.toLowerCase())) return true;
	}
	return false;
}

async function removeOrphanProfileDir(profileDir: string, tempDirs: readonly string[]): Promise<boolean> {
	if (!isTempProfileDir(profileDir, tempDirs)) return false;
	let stat: Stats;
	try {
		stat = await fs.lstat(profileDir);
	} catch {
		return false;
	}
	if (!stat.isDirectory()) return false;
	try {
		await removeWithRetries(profileDir);
		return true;
	} catch (error) {
		logger.debug("Failed to remove orphan browser profile", {
			dir: profileDir,
			error: error instanceof Error ? error.message : String(error),
		});
		return false;
	}
}

/** Whether a live browser still holds `profileDir` according to Chromium's SingletonLock / command line. */
async function profileLockedByLiveProcess(profileDir: string): Promise<boolean> {
	const lockPath = path.join(profileDir, "SingletonLock");
	let target: string | null = null;
	try {
		target = await fs.readlink(lockPath);
	} catch {
		try {
			target = (await Bun.file(lockPath).text()).trim();
		} catch {
			target = null;
		}
	}
	if (target) {
		const match = /-(\d+)$/.exec(target);
		const pid = match ? Number(match[1]) : undefined;
		if (pid !== undefined && pid > 1) {
			const ref = Process.fromPid(pid);
			if (ref && ref.status() === ProcessStatus.Running) {
				try {
					const args = ref.args();
					const normalized = path.resolve(profileDir);
					if (args.some(arg => arg.includes(profileDir) || arg.includes(normalized))) return true;
				} catch {
					// Cannot read the owner's command line; assume the live lock owner still holds it.
					return true;
				}
				// The lock names a recycled/unrelated pid; the profile is orphaned.
				return false;
			}
		}
	}
	return false;
}

async function profileHasDevToolsPort(profileDir: string): Promise<boolean> {
	try {
		const stat = await fs.stat(path.join(profileDir, "DevToolsActivePort"));
		return stat.isFile();
	} catch {
		return false;
	}
}

export interface BrowserJanitorOptions {
	/** Restrict to one project's registry; omitted sweeps every project runtime dir. */
	projectDir?: string;
	/** Direct registry dir override for tests. */
	registryDir?: string;
	/** Temporary roots scanned for orphan `omp-chrome-profile-*` dirs; defaults to the OS temp dir. */
	tempDirs?: readonly string[];
	now?: () => number;
	/** Owner liveness probe; injectable for tests. */
	isOwnerAlive?: (pid: number) => boolean;
	/** Grace window before a dead owner's process record is reaped; default 0. */
	graceMs?: number;
	/** Grace window for unrecorded temporary profiles without a dead lock; default 60 s. */
	profileGraceMs?: number;
	/** When false, records are scanned and cleaned but no process is signalled. */
	terminate?: boolean;
}

export interface BrowserJanitorResult {
	killed: number;
	removedRecords: number;
	removedProfiles: number;
}

/**
 * Event-driven janitor: reap dead-owner browser process records and orphan
 * temporary profiles. Live owners are skipped; a shared daemon record is
 * never killed by owner death (the daemon owns its unit lifecycle). Corrupt or
 * torn records are tolerated. Never throws.
 */
export async function sweepBrowserJanitor(opts: BrowserJanitorOptions = {}): Promise<BrowserJanitorResult> {
	const result: BrowserJanitorResult = { killed: 0, removedRecords: 0, removedProfiles: 0 };
	const now = opts.now ?? Date.now;
	const isOwnerAlive = opts.isOwnerAlive ?? isPidAlive;
	const graceMs = opts.graceMs ?? 0;
	const profileGraceMs = opts.profileGraceMs ?? DEFAULT_PROFILE_GRACE_MS;
	const tempDirs = opts.tempDirs ?? [os.tmpdir()];
	const terminate = opts.terminate !== false;
	const activeProfileDirs = new Set<string>();
	const orphanProfileDirs = new Set<string>();
	let dirs: string[];
	try {
		dirs = await selectRegistryDirs(opts);
	} catch (error) {
		logger.debug("Failed to resolve browser process registry dirs", {
			error: error instanceof Error ? error.message : String(error),
		});
		return result;
	}
	for (const dir of dirs) {
		let stored: StoredBrowserProcess[];
		try {
			stored = await readDirRecords(dir);
		} catch (error) {
			if (!isEnoent(error)) {
				logger.debug("Failed to read browser process registry", {
					dir,
					error: error instanceof Error ? error.message : String(error),
				});
			}
			continue;
		}
		for (const { record } of stored) {
			const profileDir = record.profileDir;
			const ref = Process.fromPid(record.pid);
			const running = ref !== null && ref.status() === ProcessStatus.Running;
			if (!running || record.startTime === null || !startTimeMatches(record, ref)) {
				// Process is already gone (or the pid was reused by an unrelated process):
				// drop the stale record and release a temporary profile it left behind.
				await fs.rm(recordFile(dir, record.pid), { force: true }).catch(() => undefined);
				knownFilesByPid.delete(record.pid);
				result.removedRecords++;
				if (profileDir && isTempProfileDir(profileDir, tempDirs)) orphanProfileDirs.add(profileDir);
				continue;
			}
			if (isOwnerAlive(record.ownerPid) || record.ownerPid === process.pid) {
				// Live owner: never touch its browser or profile.
				if (profileDir) activeProfileDirs.add(path.resolve(profileDir));
				continue;
			}
			if (record.kind === "shared-daemon") {
				// Shared Chromium units are reaped by the daemon's lease/idle policy.
				if (profileDir) activeProfileDirs.add(path.resolve(profileDir));
				continue;
			}
			if (OWNED_KILLABLE_KINDS[record.kind] !== true) {
				if (profileDir) activeProfileDirs.add(path.resolve(profileDir));
				continue;
			}
			if (now() - record.updatedAt < graceMs || !terminate) {
				if (profileDir) activeProfileDirs.add(path.resolve(profileDir));
				continue;
			}
			if (await terminateOwnedBrowserProcess(record, dir)) {
				result.killed++;
				result.removedRecords++;
				if (profileDir && isTempProfileDir(profileDir, tempDirs)) orphanProfileDirs.add(profileDir);
			} else if (profileDir) {
				activeProfileDirs.add(path.resolve(profileDir));
			}
		}
	}

	// Remove profiles referenced by dead/killed records first (authoritative, no age check).
	for (const profileDir of orphanProfileDirs) {
		if (activeProfileDirs.has(path.resolve(profileDir))) continue;
		if (await removeOrphanProfileDir(profileDir, tempDirs)) result.removedProfiles++;
	}

	// Then scan temp roots for unrecorded orphan `omp-chrome-profile-*` dirs.
	const nowMs = now();
	for (const tempDir of tempDirs) {
		let entries: string[];
		try {
			entries = await fs.readdir(tempDir);
		} catch {
			continue;
		}
		for (const entry of entries) {
			if (!entry.startsWith(TEMP_PROFILE_PREFIX)) continue;
			const profileDir = path.join(tempDir, entry);
			const resolved = path.resolve(profileDir);
			if (activeProfileDirs.has(resolved) || orphanProfileDirs.has(resolved)) continue;
			let stat: Stats;
			try {
				stat = await fs.lstat(profileDir);
			} catch {
				continue;
			}
			if (!stat.isDirectory()) continue;
			try {
				if (await profileLockedByLiveProcess(profileDir)) continue;
			} catch {
				continue; // cannot prove it is orphaned — leave it alone
			}
			const lockPath = path.join(profileDir, "SingletonLock");
			let hasDeadLock = false;
			try {
				const target = await fs.readlink(lockPath);
				const match = /-(\d+)$/.exec(target);
				if (match && !isPidAlive(Number(match[1]))) hasDeadLock = true;
			} catch {
				// no readable lock
			}
			const hasActivePort = await profileHasDevToolsPort(profileDir);
			const oldEnough = nowMs - stat.mtimeMs >= profileGraceMs;
			if (!hasDeadLock && !oldEnough) continue;
			// A profile with a DevToolsActivePort but no dead lock and no old age may still be starting.
			if (hasActivePort && !hasDeadLock && !oldEnough) continue;
			if (await removeOrphanProfileDir(profileDir, tempDirs)) result.removedProfiles++;
		}
	}
	if (result.killed > 0 || result.removedProfiles > 0) {
		logger.debug("Browser process janitor swept leftovers", { ...result });
	}
	return result;
}

/**
 * Force-clean browser process records owned by `ownerSessionId` in this
 * process. Used by session-scoped cleanup as a backstop when tab/browser
 * cleanup timed out. Shared-daemon records are never killed here (their lease
 * release stops them through the daemon), and records from other zetacode
 * processes are left to the dead-owner janitor.
 */
export async function terminateOwnedBrowserProcesses(
	ownerSessionId: string,
	opts: {
		projectDir?: string;
		ownerPid?: number;
		tempDirs?: readonly string[];
		/** Pids still shared with another live session; never force-killed here. */
		excludePids?: ReadonlySet<number>;
	} = {},
): Promise<number> {
	if (!ownerSessionId) return 0;
	const ownerPid = opts.ownerPid ?? process.pid;
	const dirs = new Set<string>(await allRegistryDirs());
	if (opts.projectDir) dirs.add(path.resolve(browserProcessRegistryDir(opts.projectDir)));
	const tempDirs = opts.tempDirs ?? [os.tmpdir()];
	let killed = 0;
	for (const dir of dirs) {
		let stored: StoredBrowserProcess[];
		try {
			stored = await readDirRecords(dir);
		} catch {
			continue;
		}
		for (const { record } of stored) {
			if (record.ownerPid !== ownerPid || record.ownerSessionId !== ownerSessionId) continue;
			if (opts.excludePids?.has(record.pid)) continue;
			if (OWNED_KILLABLE_KINDS[record.kind] !== true) continue;
			if (await terminateOwnedBrowserProcess(record, dir)) {
				killed++;
				if (record.profileDir && isTempProfileDir(record.profileDir, tempDirs)) {
					await removeOrphanProfileDir(record.profileDir, tempDirs);
				}
			}
		}
	}
	return killed;
}

/** Test-only reset of in-process registry bookkeeping. */
export function resetBrowserProcessRegistryForTest(): void {
	knownRegistryDirs.clear();
	knownFilesByPid.clear();
}

/** Wait briefly for `pid` to exit; returns true once it is gone or already absent. */
export async function waitForBrowserProcessExit(pid: number, timeoutMs = 1_500): Promise<boolean> {
	const ref = Process.fromPid(pid);
	if (!ref || ref.status() !== ProcessStatus.Running) return true;
	try {
		if (await ref.waitForExit({ timeoutMs })) return true;
	} catch {
		// fall through to status check
	}
	const after = Process.fromPid(pid);
	return !after || after.status() !== ProcessStatus.Running;
}

/** Export for tests: whether a live process still matches the recorded identity. */
export function browserProcessMatches(record: BrowserProcessRecord): boolean {
	const ref = Process.fromPid(record.pid);
	return ref !== null && ref.status() === ProcessStatus.Running && startTimeMatches(record, ref);
}

/** Export for tests/consumers that only have a pid and want a safe liveness check. */
export function isBrowserProcessAlive(pid: number): boolean {
	return isRunning(pid);
}
