/**
 * Versioned status of the self-update worker (`~/.zeta/update/auto-update.json`).
 *
 * The detached worker writes it; every launch and the in-app update page read
 * it. Schema 1 (no `schema` field) only knew
 * `checking/downloading/installing/done/current/failed`; schema 2 adds
 * `available`, `verifying`, `ready`, `restoring`, a restore job, transfer
 * speed/ETA, the install method, and the kept restore point. Readers accept
 * both and write only schema 2. Unknown phases, unknown schemas, and malformed
 * JSON read as "no status" instead of guessing; a v1 `done` means `ready`.
 *
 * The model holds no credentials and no executable path: the log path is
 * derived from {@link updateLogPath}, never read from the file.
 */
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import {
	compareVersions,
	getUpdateStateDir,
	isBunTestRuntime,
	isEnoent,
	isRecord,
	logger,
	VERSION,
} from "@linxiraos/pi-utils";
import type { VersionUpdate } from "../modes/view-model/prompt/welcome";

/** Schema this build writes. Schema 1 is the field-less legacy shape. */
export const UPDATE_STATUS_SCHEMA = 2;

/** Which command the worker runs; `install` is the default and the legacy meaning. */
export type UpdateJob = "install" | "restore";

/** Canonical worker phases; `available`, `ready`, `failed`, and `current` end a run. */
export type UpdatePhase =
	| "checking"
	| "available"
	| "downloading"
	| "verifying"
	| "installing"
	| "ready"
	| "failed"
	| "current"
	| "restoring";

/** How an install is performed, or how a kept restore point returns a version. */
export type UpdateMethod = "binary" | "bun" | "npm" | "brew" | "mise" | "nix";

/** Every phase, mapped to whether it ends a run. */
const PHASE_IS_FINAL: Record<UpdatePhase, boolean> = {
	checking: false,
	available: true,
	downloading: false,
	verifying: false,
	installing: false,
	ready: true,
	failed: true,
	current: true,
	restoring: false,
};

/** Whether `phase` ends a worker run. */
export function isFinalUpdatePhase(phase: UpdatePhase): boolean {
	return PHASE_IS_FINAL[phase];
}

const KNOWN_PHASES: Record<string, UpdatePhase> = {
	checking: "checking",
	available: "available",
	downloading: "downloading",
	verifying: "verifying",
	installing: "installing",
	ready: "ready",
	failed: "failed",
	current: "current",
	restoring: "restoring",
	// v1 name for a finished install.
	done: "ready",
};

const KNOWN_METHODS: Record<string, UpdateMethod> = {
	binary: "binary",
	bun: "bun",
	npm: "npm",
	brew: "brew",
	mise: "mise",
	nix: "nix",
};

/** The one previous install an explicit restore can return to, as shown in the status. */
export interface UpdateRestoreSummary {
	/** Whether restore can run without asking the user to run a command. */
	available: boolean;
	/** Exact version the point restores, when one is kept. */
	version?: string;
	/** How that version would be restored. */
	method?: UpdateMethod;
	/** Why automatic restore is unavailable. */
	reason?: string;
	/** Exact manual command for a manager Zeta cannot pin automatically. */
	command?: string;
}

/** The worker's status file. */
export interface UpdateStatus {
	/** 2 for files written by this build; 1 for the legacy shape. */
	schema: number;
	job: UpdateJob;
	phase: UpdatePhase;
	/** Version the spawning launch's check offered; keys the retry hold-off. */
	target?: string;
	/** Version being installed or restored, or (`ready`) the version PATH now reports. */
	version?: string;
	/** Version the install replaced (the version of the kept restore point when known). */
	previousVersion?: string;
	/** Bytes downloaded so far of `total`. */
	received?: number;
	total?: number;
	/** Download speed in bytes per second. */
	speed?: number;
	/** Seconds left at `speed`, when both remaining bytes and speed are known. */
	etaSeconds?: number;
	/** `Date.now()` when the worker started; elapsed time is `at - startedAt`. */
	startedAt?: number;
	/** Install method, when known. */
	method?: UpdateMethod;
	/** Human-readable current step. */
	detail?: string;
	/** The kept restore point. */
	restore?: UpdateRestoreSummary;
	/** Why the run failed. */
	error?: string;
	/** `Date.now()` at the write. */
	at: number;
}

/** A status write; the writer stamps the schema, job, start time, target, and `at`. */
export type UpdateStatusWrite = Omit<UpdateStatus, "schema" | "job" | "startedAt" | "target" | "at">;

/** What {@link UpdateStatusWriter.progress} receives from the installer. */
export interface UpdateStatusProgress {
	phase: "downloading" | "verifying" | "installing";
	version: string;
	received?: number;
	total?: number;
	method?: UpdateMethod;
	detail?: string;
}

/**
 * The self-update state directory that holds the status file, worker log, the
 * install lock, and the restore point. `ZETA_UPDATE_STATE_DIR` relocates it for
 * embedded hosts and tests; `bun test` processes get a private temp directory
 * (like {@link getLogsDir}) so no suite writes the developer's real
 * `~/.zeta/update`; production uses `~/.zeta/update`.
 */
export function updateStateDir(): string {
	const override = process.env.ZETA_UPDATE_STATE_DIR?.trim();
	if (override && override.length > 0) return path.resolve(override);
	if (isBunTestRuntime()) return path.join(os.tmpdir(), `zetacode-test-update-${process.pid}`);
	return getUpdateStateDir();
}

/** The status file (`auto-update.json`) inside the update state directory. */
export function updateStatusPath(): string {
	return path.join(updateStateDir(), "auto-update.json");
}

/** The worker log (`auto-update.log`) inside the update state directory. */
export function updateLogPath(): string {
	return path.join(updateStateDir(), "auto-update.log");
}

/**
 * The install lock (`install`) inside the update state directory. `zetacode
 * update`, the auto-update worker, and a restore all hold it while they change
 * the install, so an observer (the in-app update page) can tell that another
 * updater is running without loading the update CLI.
 */
export function updateInstallLockPath(stateDir = updateStateDir()): string {
	return path.join(stateDir, "install");
}

function optionalString(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

function optionalNumber(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function optionalMethod(value: unknown): UpdateMethod | undefined {
	return typeof value === "string" && Object.hasOwn(KNOWN_METHODS, value) ? KNOWN_METHODS[value] : undefined;
}

function parseRestoreSummary(value: unknown): UpdateRestoreSummary | undefined {
	if (!isRecord(value) || typeof value.available !== "boolean") return undefined;
	const summary: UpdateRestoreSummary = { available: value.available };
	const version = optionalString(value.version);
	const method = optionalMethod(value.method);
	const reason = optionalString(value.reason);
	const command = optionalString(value.command);
	if (version !== undefined) summary.version = version;
	if (method !== undefined) summary.method = method;
	if (reason !== undefined) summary.reason = reason;
	if (command !== undefined) summary.command = command;
	return summary;
}

/**
 * Parse a status file. Undefined when the JSON is malformed (e.g. read
 * mid-write), the schema is unknown, the phase is unknown, or the stamp is
 * missing; a v1 file is accepted and its `done` phase becomes `ready`.
 */
export function parseUpdateStatus(text: string): UpdateStatus | undefined {
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		return undefined;
	}
	if (!isRecord(value) || typeof value.at !== "number" || !Number.isFinite(value.at)) return undefined;
	const schema = value.schema === undefined ? 1 : value.schema;
	if (schema !== 1 && schema !== UPDATE_STATUS_SCHEMA) return undefined;
	const phase =
		typeof value.phase === "string" && Object.hasOwn(KNOWN_PHASES, value.phase)
			? KNOWN_PHASES[value.phase]
			: undefined;
	if (phase === undefined) return undefined;

	const status: UpdateStatus = {
		schema,
		job: value.job === "restore" ? "restore" : "install",
		phase,
		at: value.at,
	};
	const target = optionalString(value.target);
	const version = optionalString(value.version);
	const previousVersion = optionalString(value.previousVersion);
	const received = optionalNumber(value.received);
	const total = optionalNumber(value.total);
	const speed = optionalNumber(value.speed);
	const etaSeconds = optionalNumber(value.etaSeconds);
	const startedAt = optionalNumber(value.startedAt);
	const method = optionalMethod(value.method);
	const detail = optionalString(value.detail);
	const restore = parseRestoreSummary(value.restore);
	const error = optionalString(value.error);
	if (target !== undefined) status.target = target;
	if (version !== undefined) status.version = version;
	if (previousVersion !== undefined) status.previousVersion = previousVersion;
	if (received !== undefined) status.received = received;
	if (total !== undefined) status.total = total;
	if (speed !== undefined) status.speed = speed;
	if (etaSeconds !== undefined) status.etaSeconds = etaSeconds;
	if (startedAt !== undefined) status.startedAt = startedAt;
	if (method !== undefined) status.method = method;
	if (detail !== undefined) status.detail = detail;
	if (restore !== undefined) status.restore = restore;
	if (error !== undefined) status.error = error;
	return status;
}

/** Read a status file; undefined when absent, malformed, or unreadable mid-write. */
export async function readUpdateStatus(file = updateStatusPath()): Promise<UpdateStatus | undefined> {
	try {
		// node:fs rather than Bun.file: on Windows a rejected Bun.file read holds no loop handle (#13470).
		return parseUpdateStatus(await fs.readFile(file, "utf8"));
	} catch (err) {
		if (!isEnoent(err)) logger.debug("auto-update: status file unreadable", { file, error: String(err) });
		return undefined;
	}
}

/** The status fields the welcome banner reads; a v1-shaped caller may omit the rest. */
export interface UpdateStatusView {
	job?: UpdateJob;
	phase: UpdatePhase | "done";
	target?: string;
	version?: string;
	received?: number;
	total?: number;
	at?: number;
}

/**
 * What the welcome banner shows for a worker's `status`; null when nothing (no
 * update, or no version to name). A restore that returns to an older version
 * still shows `ready`, since a restart is what applies it. A legacy `done`
 * phase maps to `ready` here too, so callers holding an unparsed v1 object see
 * the same banner.
 */
export function describeAutoUpdate(state: UpdateStatusView): VersionUpdate | null {
	const version = state.version ?? state.target;
	if (version === undefined) return null;
	switch (state.phase === "done" ? "ready" : state.phase) {
		case "checking":
		case "verifying":
		case "installing":
		case "restoring":
			return { phase: "updating", version };
		case "downloading":
			return {
				phase: "updating",
				version,
				fraction: state.total ? (state.received ?? 0) / state.total : undefined,
			};
		case "available":
			return { phase: "available", version };
		case "ready":
			if (state.job === "restore") return { phase: "ready", version };
			return compareVersions(version, VERSION) > 0 ? { phase: "ready", version } : null;
		case "failed":
			return { phase: "failed", version };
		case "current":
			return null;
	}
}

/** Bytes/second and remaining seconds between two cumulative download samples. */
export interface TransferMetrics {
	speed?: number;
	etaSeconds?: number;
}

/** Least time between two status writes in the same phase. */
const PROGRESS_WRITE_MS = 200;

/**
 * Estimate download speed and ETA between two cumulative byte samples. The
 * first sample only anchors the measurement; a sample that does not advance
 * yields no speed rather than inventing one. `etaSeconds` is present only when
 * `total` is known and not yet reached.
 */
export function estimateTransfer(
	previous: { received: number; at: number },
	current: { received: number; at: number },
	total?: number,
): TransferMetrics {
	const elapsedSeconds = (current.at - previous.at) / 1000;
	const received = current.received - previous.received;
	if (!(elapsedSeconds > 0) || !(received > 0)) return {};
	const speed = received / elapsedSeconds;
	if (!Number.isFinite(speed) || speed <= 0) return {};
	return {
		speed,
		etaSeconds: total !== undefined && total > current.received ? (total - current.received) / speed : undefined,
	};
}

/** Serialized status writes with progress throttled; only the lock holder makes them. */
export class UpdateStatusWriter {
	#queue: Promise<void> = Promise.resolve();
	#phase: UpdatePhase | undefined;
	#writtenAt = 0;
	#startedAt: number;
	#download: { received: number; at: number } | undefined;
	#now: () => number;
	/** Version the install reported last, kept for a failure that names none. */
	version: string | undefined;
	/** Install method reported last. */
	method: UpdateMethod | undefined;

	constructor(
		private readonly file: string,
		private readonly target: string | undefined,
		private readonly job: UpdateJob = "install",
		options: { now?: () => number } = {},
	) {
		this.#now = options.now ?? Date.now;
		this.#startedAt = this.#now();
	}

	put(update: UpdateStatusWrite): Promise<void> {
		const at = this.#now();
		const state: UpdateStatus = {
			schema: UPDATE_STATUS_SCHEMA,
			job: this.job,
			...update,
			target: this.target,
			startedAt: this.#startedAt,
			at,
		};
		this.#phase = state.phase;
		this.#writtenAt = at;
		if (state.version !== undefined) this.version = state.version;
		if (state.method !== undefined) this.method = state.method;
		const text = JSON.stringify(state);
		this.#queue = this.#queue
			.then(() => Bun.write(this.file, text))
			.then(
				() => {},
				err => logger.warn("auto-update: status write failed", { error: String(err) }),
			);
		return this.#queue;
	}

	progress(progress: UpdateStatusProgress): Promise<void> {
		const at = this.#now();
		const complete =
			progress.phase === "downloading" && progress.total !== undefined && (progress.received ?? 0) >= progress.total;
		// Throttle same-phase samples, but always publish the completion sample.
		if (progress.phase === this.#phase && !complete && at - this.#writtenAt < PROGRESS_WRITE_MS) {
			return Promise.resolve();
		}

		const update: UpdateStatusWrite = {
			phase: progress.phase,
			version: progress.version,
			method: progress.method ?? this.method,
			detail: progress.detail,
		};
		if (progress.phase === "downloading") {
			const received = Math.max(0, progress.received ?? 0);
			if (this.#phase !== "downloading" || this.#download === undefined || received < this.#download.received) {
				this.#download = { received, at };
			}
			const metrics = estimateTransfer(this.#download, { received, at }, progress.total);
			update.received = received;
			if (progress.total !== undefined) update.total = progress.total;
			if (metrics.speed !== undefined) update.speed = metrics.speed;
			if (metrics.etaSeconds !== undefined) update.etaSeconds = metrics.etaSeconds;
		} else {
			this.#download = undefined;
		}
		return this.put(update);
	}
}
