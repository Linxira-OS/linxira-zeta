/**
 * Background self-update (`update.auto`).
 *
 * An interactive launch hands its update check to {@link runAutoUpdate}. When
 * the check finds a newer release, the launch spawns a detached worker
 * (`__zeta_worker_auto_update`) that installs it exactly as `zetacode update` would,
 * through whatever owns the install (build-service binary, bun, npm, Homebrew,
 * mise), while the launch shows the progress after the welcome banner's version
 * label. The worker outlives the session, so quitting mid-download never
 * strands a half-run package manager; the next launch simply starts the new
 * build. The same worker restores a kept previous install when it is spawned
 * with `ZETA_UPDATE_JOB=restore` ({@link runAutoUpdateRestore}).
 *
 * One status file (`~/.zeta/update/auto-update.json`) connects them; its
 * versioned model lives in `update-status.ts`. Only the worker holding its lock
 * writes it, and the OS drops that lock when the worker exits, so "lock held"
 * is how any launch knows a worker is running: it follows that worker instead
 * of starting another, and reads the outcome once the lock is free. The worker
 * also takes the install lock before it writes a running status, so a CLI
 * update in another terminal is never raced, and a busy lock never clobbers
 * the previous status. A finished attempt at a version holds off the next
 * attempt at it for {@link RETRY_AFTER_MS}; meanwhile a failed one falls back
 * to the startup notice.
 *
 * Running sessions keep their files: a binary install renames the running
 * `zeta.exe` aside (Windows permits that for a mapped image, not an overwrite)
 * and keeps a verified copy as the restore point, and the natives loader runs
 * each release's `.node` from a per-version copy under `~/.zeta/natives/`, so
 * bun and npm can replace the `node_modules` copy an old session would
 * otherwise lock.
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import {
	APP_NAME,
	CLI_BIN_NAME,
	compareVersions,
	isFileLockHeld,
	logger,
	tryAcquireFileLock,
	VERSION,
} from "@linxiraos/pi-utils";
import type { FileLockHandle } from "@linxiraos/pi-utils/file-lock";
import type { Subprocess } from "bun";
import type { VersionUpdate } from "../modes/view-model/prompt/welcome";
import { spawnDetached } from "../subprocess/detached";
import { resolveWorkerSpawnCmd, workerEnvFromParent } from "../subprocess/worker-client";
import { readRestorePoint, readRestorePointSummary } from "./update-restore-state";
import { runRestoreCommand } from "./update-restore";
import {
	describeAutoUpdate,
	isFinalUpdatePhase,
	readUpdateStatus,
	updateLogPath,
	updateStatusPath,
	UpdateStatusWriter,
	type UpdateJob,
	type UpdateRestoreSummary,
	type UpdateStatusWrite,
} from "./update-status";
import {
	canSelfUpdate,
	isInstallLockHeld,
	runUpdateCommand,
	syncRelayAfterVerifiedUpdate,
	tryAcquireInstallLock,
	type UpdateOutcome,
	type UpdateProgressListener,
	verifyInstalledVersion,
} from "./update-cli";
import { AUTO_UPDATE_WORKER_ARG } from "./worker-selectors";

export {
	describeAutoUpdate,
	estimateTransfer,
	parseUpdateStatus,
	readUpdateStatus,
	UPDATE_STATUS_SCHEMA,
	updateLogPath,
	updateStatusPath,
	type UpdateMethod,
	type UpdatePhase,
	type UpdateRestoreSummary,
	type UpdateStatus,
} from "./update-status";

/** Env var carrying the version the spawning launch's check offered. */
const TARGET_ENV = "ZETA_AUTO_UPDATE_TARGET";

/** Env var (value `restore`) selecting the worker's restore mode. */
export const UPDATE_JOB_ENV = "ZETA_UPDATE_JOB";

/** How often a launch re-reads the status file while a worker runs. */
const POLL_MS = 250;

/** A finished attempt at a version holds off the next attempt at that version this long. */
export const RETRY_AFTER_MS = 6 * 60 * 60_000;

/** Hard stop for a worker; a binary download alone gives up after 15 minutes. */
const WORKER_DEADLINE_MS = 30 * 60_000;

/** Where {@link runAutoUpdate} reports. */
export interface AutoUpdateSinks {
	/** Show, or with `null` clear, the indicator after the welcome banner's version. */
	show(update: VersionUpdate | null): void;
	/** Fall back to the startup notice that tells the user to run `zetacode update`. */
	notify(version: string): void;
}

/**
 * Whether a launch whose check offered `target` starts a worker, given the
 * status `last` left by the previous run: always for a new version, else once
 * that run is {@link RETRY_AFTER_MS} old, however it ended.
 */
export function shouldStartWorker(
	last: { target?: string; at: number } | undefined,
	target: string,
	now = Date.now(),
): boolean {
	if (last?.target !== target) return true;
	return now - last.at >= RETRY_AFTER_MS;
}

/** How {@link runAutoUpdate} starts; a user's explicit request retries a recent failure. */
export interface AutoUpdateOptions {
	/** Retry even when a recent attempt at this version already ended (a click on the welcome line). */
	readonly retry?: boolean;
}

/**
 * Launch side of auto-update. Follows a worker another launch already runs;
 * otherwise, once `check` resolves to a newer version, starts a worker, unless
 * a recent attempt at that version finished: then it shows that attempt's
 * install as ready, or after a failure the startup notice. Where zetacode cannot
 * update itself (Tern, Nix, a source checkout) the check only feeds the notice.
 * Resolves when the worker ends or nothing needs doing; never throws.
 */
export async function runAutoUpdate(
	check: Promise<string | undefined>,
	sinks: AutoUpdateSinks,
	options?: AutoUpdateOptions,
): Promise<void> {
	try {
		if (!(await canSelfUpdate())) {
			const version = await check;
			if (version) sinks.notify(version);
			return;
		}
		const file = updateStatusPath();
		if (isFileLockHeld(file)) return await follow(file, sinks);
		const target = await check;
		// Another launch may have started a worker while this one was checking.
		if (isFileLockHeld(file)) return await follow(file, sinks);
		if (!target) return;
		const last = await readUpdateStatus(file);
		if (last && !options?.retry && !shouldStartWorker(last, target)) {
			const shown = describeAutoUpdate(last);
			if (shown?.phase === "ready") sinks.show(shown);
			else if (last.phase !== "current") sinks.notify(target);
			return;
		}
		// A CLI update in another terminal holds only the install lock, not the
		// worker's status lock: never start a second installer beside it.
		if (isInstallLockHeld()) {
			logger.debug("auto-update: another update holds the install lock; not starting a worker");
			return;
		}
		await fs.mkdir(path.dirname(file), { recursive: true });
		const { cmd, cwd } = resolveWorkerSpawnCmd(AUTO_UPDATE_WORKER_ARG);
		// Appending: a worker that loses the start race to a live one must not clobber its log.
		const { proc } = spawnDetached(cmd, cwd, workerEnvFromParent({ [TARGET_ENV]: target }), updateLogPath(), {
			append: true,
		});
		await follow(file, sinks, { target, worker: proc });
	} catch (err) {
		logger.warn("auto-update: stopped", { error: err instanceof Error ? err.message : String(err) });
	}
}

/**
 * Restore the kept previous install through the same detached worker and
 * status file, in restore mode. The version comes from the trusted restore
 * manifest only; no caller-supplied version or URL is accepted.
 */
export async function runAutoUpdateRestore(sinks: AutoUpdateSinks): Promise<void> {
	try {
		if (!(await canSelfUpdate())) return;
		const file = updateStatusPath();
		if (isFileLockHeld(file)) return await follow(file, sinks);
		if (isInstallLockHeld()) {
			logger.debug("auto-update: another update holds the install lock; not starting a restore worker");
			return;
		}
		const point = await readRestorePoint();
		// A command/unsupported point has no version Zeta may install on its own;
		// the page shows its exact command instead.
		if (!point || (point.kind !== "binary" && point.kind !== "package")) return;
		await fs.mkdir(path.dirname(file), { recursive: true });
		const { cmd, cwd } = resolveWorkerSpawnCmd(AUTO_UPDATE_WORKER_ARG);
		const { proc } = spawnDetached(cmd, cwd, workerEnvFromParent({ [UPDATE_JOB_ENV]: "restore" }), updateLogPath(), {
			append: true,
		});
		await follow(file, sinks, { target: point.version, worker: proc });
	} catch (err) {
		logger.warn("auto-update: restore stopped", { error: err instanceof Error ? err.message : String(err) });
	}
}

/** A worker this launch spawned, with the version its request named. */
interface SpawnedWorker {
	target: string;
	worker: Subprocess;
}

/**
 * Mirror the running worker's status into `sinks` until its lock is free (and
 * the worker this launch spawned, if any, has exited), then show how the run
 * ended. A run that ended without a final status (killed, crashed) shows as
 * failed; a failure also gets the startup notice, since the banner may have
 * scrolled into history or be hidden (`startup.quiet`).
 */
async function follow(file: string, sinks: AutoUpdateSinks, spawned?: SpawnedWorker): Promise<void> {
	const since = Date.now();
	let exited = spawned === undefined;
	void spawned?.worker.exited.then(() => {
		exited = true;
	});
	let live = false;
	let shown: string | undefined;
	const show = (update: VersionUpdate | null): void => {
		const key = JSON.stringify(update);
		if (key === shown) return;
		shown = key;
		sinks.show(update);
	};
	if (spawned) show({ phase: "updating", version: spawned.target });
	// The worker stops itself at its deadline; the margin covers its final write.
	while (Date.now() - since < WORKER_DEADLINE_MS + 60_000) {
		const held = isFileLockHeld(file);
		// Free lock and no spawned worker still starting up: the run is over.
		if (!held && exited) break;
		const state = held ? await readUpdateStatus(file) : undefined;
		// Under a held lock a final status is either the previous run's (the
		// worker has not written yet) or this run's just before release.
		if (state && !isFinalUpdatePhase(state.phase)) {
			live = true;
			show(describeAutoUpdate(state));
		}
		await Bun.sleep(POLL_MS);
	}
	const final = await readUpdateStatus(file);
	let outcome: VersionUpdate | null;
	if (final && isFinalUpdatePhase(final.phase) && (live || final.at >= since)) {
		outcome = describeAutoUpdate(final);
	} else if (live || spawned) {
		const version = final?.version ?? final?.target ?? spawned?.target;
		outcome = version === undefined ? null : { phase: "failed", version };
	} else {
		return;
	}
	show(outcome);
	if (outcome?.phase === "failed") sinks.notify(outcome.version);
}

/** Why a worker could not start, or the locks it holds. */
export type WorkerLockResult =
	| { kind: "acquired"; status: FileLockHandle; install: FileLockHandle }
	| { kind: "status-busy" }
	| { kind: "install-busy" };

/**
 * Take the status lock and then the install lock before a worker writes any
 * running status. Another worker (status lock) or a CLI update in another
 * terminal (install lock) makes this return "busy" without touching the status
 * file or spawning an installer.
 */
export function acquireAutoUpdateWorkerLocks(
	options: { statusFile?: string; installStateDir?: string } = {},
): WorkerLockResult {
	const status = tryAcquireFileLock(options.statusFile ?? updateStatusPath());
	if (!status) return { kind: "status-busy" };
	const install = tryAcquireInstallLock(options.installStateDir);
	if (!install) {
		status.release();
		return { kind: "install-busy" };
	}
	return { kind: "acquired", status, install };
}

/** Settling seams so the worker's final status is testable without PATH or a manifest. */
interface SettleOptions {
	verify: typeof verifyInstalledVersion;
	readRestoreSummary: () => Promise<UpdateRestoreSummary | undefined>;
}

/** The final status for an install `outcome`; an install counts once the PATH launcher reports a newer version. */
async function settleInstall(
	outcome: UpdateOutcome,
	writer: UpdateStatusWriter,
	options: SettleOptions,
): Promise<UpdateStatusWrite> {
	const restore = await options.readRestoreSummary();
	switch (outcome.kind) {
		case "current":
		case "available":
			return {
				phase: "current",
				previousVersion: VERSION,
				detail: `${CLI_BIN_NAME} is up to date.`,
				restore,
			};
		case "unsupported":
			return { phase: "failed", error: outcome.reason, restore };
		case "installed": {
			await writer.progress({
				phase: "verifying",
				version: outcome.version,
				method: writer.method,
				detail: `Checking the installed ${CLI_BIN_NAME} launcher…`,
			});
			const { actual, path: launcher } = await options.verify(outcome.version);
			if (actual !== undefined && compareVersions(actual, VERSION) > 0) {
				// The installer already synced an exact verification. The worker also
				// accepts a different newer version (e.g. a concurrent package update).
				if (actual !== outcome.version) await syncRelayAfterVerifiedUpdate(launcher);
				return {
					phase: "ready",
					version: actual,
					previousVersion: VERSION,
					method: writer.method,
					detail: `${CLI_BIN_NAME} ${actual} is installed; restart to apply it.`,
					restore,
				};
			}
			return {
				phase: "failed",
				version: outcome.version,
				previousVersion: VERSION,
				restore,
				error: `${launcher ?? APP_NAME} still reports ${actual ?? "no version"}`,
			};
		}
	}
}

/** Injectable seams for {@link executeAutoUpdateJob}; production uses the real worker stack. */
export interface AutoUpdateJobOptions {
	job: UpdateJob;
	statusFile: string;
	target?: string;
	/** Install lease the worker already holds. */
	installLock?: FileLockHandle;
	/** Manifest directory override for tests. */
	restoreDir?: string;
	/** Restore execution seam; production runs {@link runRestoreCommand}. */
	runRestore?: typeof runRestoreCommand;
	/** Install execution seam; production runs the update command under the held lock. */
	runInstall?: (onProgress: UpdateProgressListener) => Promise<UpdateOutcome>;
	/** Installed-version seam used to settle a run. */
	verify?: typeof verifyInstalledVersion;
	/** Restore-summary seam; production reads the on-disk manifest. */
	readRestoreSummary?: () => Promise<UpdateRestoreSummary | undefined>;
}

/**
 * Run one worker job against `statusFile`, writing every status transition and
 * returning the final one. Never exits, so the worker entry and tests share one
 * implementation. A restore takes its version from the trusted manifest only.
 */
export async function executeAutoUpdateJob(options: AutoUpdateJobOptions): Promise<UpdateStatusWrite> {
	const { job, statusFile } = options;
	const writer = new UpdateStatusWriter(statusFile, options.target, job);
	const readRestoreSummary = options.readRestoreSummary ?? (() => readRestorePointSummary(options.restoreDir));
	const verify = options.verify ?? verifyInstalledVersion;
	// Writes are serialized inside the writer; awaiting here only orders the
	// queue, so a status read right after a stage always sees that stage.
	const onProgress: UpdateProgressListener = progress => {
		void writer.progress(progress);
	};

	// The final status is written here, not by the caller, so the file always
	// ends with the outcome (and a runner that never returns leaves the last
	// phase visible until the worker's deadline).
	const final = await (async (): Promise<UpdateStatusWrite> => {
		if (job === "restore") {
			const point = await readRestorePoint(options.restoreDir);
			if (!point) return { phase: "failed", error: "No restore point is kept." };
			await writer.put({
				phase: "restoring",
				version: point.version,
				restore: await readRestoreSummary(),
				detail: `Restoring ${CLI_BIN_NAME} ${point.version}…`,
			});
			let outcome: Awaited<ReturnType<typeof runRestoreCommand>>;
			try {
				outcome = await (options.runRestore ?? runRestoreCommand)({
					onProgress,
					...(options.restoreDir !== undefined ? { restoreDir: options.restoreDir } : {}),
				});
			} catch (err) {
				return {
					phase: "failed",
					version: point.version,
					error: err instanceof Error ? err.message : String(err),
					restore: await readRestoreSummary(),
				};
			}
			if (outcome.kind === "unsupported") {
				return { phase: "failed", error: outcome.reason, restore: await readRestoreSummary() };
			}
			await writer.progress({
				phase: "verifying",
				version: outcome.version,
				detail: `Checking the restored ${CLI_BIN_NAME} launcher…`,
			});
			const verification = await verify(outcome.version);
			if (verification.actual !== outcome.version) {
				return {
					phase: "failed",
					version: outcome.version,
					error: `${verification.path ?? APP_NAME} still reports ${verification.actual ?? "no version"}`,
					restore: await readRestoreSummary(),
				};
			}
			return {
				phase: "ready",
				version: outcome.version,
				...(outcome.previousVersion !== undefined ? { previousVersion: outcome.previousVersion } : {}),
				method: point.method,
				detail: `Restored ${CLI_BIN_NAME} ${outcome.version}; restart to apply it.`,
				restore: await readRestoreSummary(),
			};
		}

		await writer.put({
			phase: "checking",
			previousVersion: VERSION,
			detail: "Checking for updates…",
		});
		const runInstall =
			options.runInstall ??
			(() =>
				runUpdateCommand({
					force: false,
					check: false,
					...(options.installLock !== undefined ? { installLock: options.installLock } : {}),
					onProgress,
				}));
		let outcome: UpdateOutcome;
		try {
			outcome = await runInstall(onProgress);
		} catch (err) {
			return {
				phase: "failed",
				version: writer.version,
				previousVersion: VERSION,
				error: err instanceof Error ? err.message : String(err),
				restore: await readRestoreSummary(),
			};
		}
		return await settleInstall(outcome, writer, { verify, readRestoreSummary });
	})();
	await writer.put(final);
	return final;
}

/**
 * Worker entry (`__zeta_worker_auto_update`): install the newest release the
 * way `zetacode update` would, or restore the kept previous install when
 * `ZETA_UPDATE_JOB=restore`, mirroring progress into the status file and
 * recording the outcome. Exits at once, without writing a status, when another
 * worker holds the status lock or any update holds the install lock.
 */
export async function runAutoUpdateWorker(): Promise<never> {
	const job: UpdateJob = process.env[UPDATE_JOB_ENV] === "restore" ? "restore" : "install";
	const file = updateStatusPath();
	await fs.mkdir(path.dirname(file), { recursive: true });
	const locks = acquireAutoUpdateWorkerLocks({ statusFile: file });
	if (locks.kind !== "acquired") {
		// A busy install lock must not overwrite the status the other update owns.
		console.log(`auto-update: worker not started (${locks.kind})`);
		process.exit(0);
	}
	// Launches open the log for appending; the run that owns the lock starts it afresh.
	await fs.truncate(updateLogPath(), 0).catch(() => {});
	const writer = new UpdateStatusWriter(file, process.env[TARGET_ENV] || undefined, job);
	let finished = false;
	const finish = async (update: UpdateStatusWrite): Promise<never> => {
		finished = true;
		// `executeAutoUpdateJob` already wrote this outcome; writing it again here
		// keeps the deadline path and an unexpected throw covered too.
		await writer.put(update);
		// stdout is the worker log (`auto-update.log`), after `zetacode update`'s own output.
		console.log([`auto-update[${job}]:`, update.phase, update.version, update.error].filter(Boolean).join(" "));
		locks.install.release();
		locks.status.release();
		process.exit(update.phase === "failed" ? 1 : 0);
	};
	const deadline = setTimeout(() => {
		if (finished) return;
		void finish({
			phase: "failed",
			version: writer.version,
			error: `gave up after ${WORKER_DEADLINE_MS / 60_000} minutes`,
		});
	}, WORKER_DEADLINE_MS);
	let final: UpdateStatusWrite;
	try {
		// The job writes every transition, including the final status.
		final = await executeAutoUpdateJob({
			job,
			statusFile: file,
			installLock: locks.install,
			...(process.env[TARGET_ENV] ? { target: process.env[TARGET_ENV] } : {}),
		});
	} catch (err) {
		final = { phase: "failed", version: writer.version, error: err instanceof Error ? err.message : String(err) };
	}
	clearTimeout(deadline);
	return finish(final);
}
