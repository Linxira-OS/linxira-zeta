/**
 * The in-app update page (`zeta.update`): one rendering of the self-update
 * worker's status file, the phase formatter every backend draws, and the
 * model the panel and its terminal look subscribe to.
 *
 * The page never installs anything itself. It opens on the offered version,
 * asks the host for a check when nothing is offered, and requests install or
 * restore through the existing coordinator (`runAutoUpdate` /
 * `runAutoUpdateRestore`), whose detached worker writes the status this model
 * reads. The status file is the only progress source, so a CLI update in
 * another terminal and an in-app install show the same page. A phase that
 * cannot report bytes (verifying, a package-manager install) stays
 * indeterminate: the page never derives a percentage for it.
 */
import { signal, type Signal } from "@linxiraos/pi-tui";
import { compareVersions, formatBytes, VERSION } from "@linxiraos/pi-utils";
import type {
	UpdateJob,
	UpdateMethod,
	UpdatePhase,
	UpdateRestoreSummary,
	UpdateStatus,
} from "../../../cli/update-status";
import { formatMessage, M } from "../../../i18n";

/** What the page's controls ask the host to do. */
export type UpdatePageAction = "install" | "check" | "restore" | "restart" | "close" | "copy";

/**
 * The state the page renders: a worker status file, the page's own check
 * (`checking` while it runs, `available` once it finds a version), or a failure
 * the page hit before any worker wrote one.
 */
export type UpdatePageState =
	| UpdateStatus
	| { readonly phase: "checking" }
	| { readonly phase: "available"; readonly version: string }
	| { readonly phase: "failed"; readonly error: string };

/** The kept restore point as the page offers it. */
export interface UpdateRestoreView {
	/** Whether the page may offer the Restore button. */
	readonly available: boolean;
	/** Version the point returns to. */
	readonly version?: string;
	readonly method?: UpdateMethod;
	/** Why the point cannot be restored automatically. */
	readonly reason?: string;
	/** The exact manual command for a manager Zeta cannot pin. */
	readonly command?: string;
}

/** How the page renders one state. */
export interface UpdatePageView {
	readonly phase: UpdatePhase | "checking";
	/** Which command the worker runs; `install` unless a restore is running. */
	readonly job: UpdateJob;
	/** Version the running build reports. */
	readonly currentVersion: string;
	/** Version being checked, installed, restored, or offered. */
	readonly targetVersion?: string;
	/** Version before this run (the version the install replaces). */
	readonly previousVersion?: string;
	/** How the install runs, when the worker reported it. */
	readonly method?: UpdateMethod;
	/** The worker's human-readable step. */
	readonly detail?: string;
	/** Bytes downloaded so far; only a byte-counting phase sets it. */
	readonly received?: number;
	/** Download size; only a byte-counting phase sets it. */
	readonly total?: number;
	/** Fraction of `total` received (0–1); only a byte-counting phase sets it. */
	readonly fraction?: number;
	/** Download speed, bytes per second. */
	readonly speed?: number;
	/** Seconds left at `speed`. */
	readonly etaSeconds?: number;
	/** Why the run failed. */
	readonly error?: string;
	/** The kept restore point, as the page offers it. */
	readonly restore?: UpdateRestoreView;
	/** The primary control now: install, check, restore, restart, or none. */
	readonly primary?: UpdatePageAction;
	/** Whether a worker is mid-run (the page polls while it is). */
	readonly running: boolean;
	/** Whether a restart applies what the worker finished. */
	readonly restartRequired: boolean;
}

/** Every phase, mapped to whether it ends a run. */
const FINAL_PHASES: Record<string, true> = {
	available: true,
	ready: true,
	failed: true,
	current: true,
};

/** Whether `phase` ends a worker run (the page then polls the file no more). */
export function isFinalPagePhase(phase: UpdatePhase | "checking"): boolean {
	return FINAL_PHASES[phase] === true;
}

/** Whether the phase counts bytes: only `downloading` ever reports a fraction. */
export function phaseCountsBytes(phase: UpdatePhase | "checking"): boolean {
	return phase === "downloading";
}

/** The restore point as the page offers it. */
function restoreView(restore: UpdateRestoreSummary | undefined): UpdateRestoreView | undefined {
	if (!restore) return undefined;
	return {
		available: restore.available,
		...(restore.version !== undefined ? { version: restore.version } : {}),
		...(restore.method !== undefined ? { method: restore.method } : {}),
		...(restore.reason !== undefined ? { reason: restore.reason } : {}),
		...(restore.command !== undefined ? { command: restore.command } : {}),
	};
}

/** The primary control of a phase: what Enter does. */
function primaryOf(phase: UpdatePhase | "checking"): {
	primary?: UpdatePageAction;
	restartRequired: boolean;
} {
	switch (phase) {
		case "available":
			return { primary: "install", restartRequired: false };
		case "current":
		case "failed":
			return { primary: "check", restartRequired: false };
		case "ready":
			return { primary: "restart", restartRequired: true };
		default:
			return { restartRequired: false };
	}
}

/** The version a status names as its target. */
function targetOf(state: UpdatePageState | undefined): string | undefined {
	if (!state) return undefined;
	switch (state.phase) {
		case "checking":
			return undefined;
		case "available":
			return state.version;
		case "failed":
			return undefined;
		default:
			return state.version ?? state.target;
	}
}

/**
 * The page's rendering of `state`. `live` supplies what the host already knows
 * (the running build, the offered version, the kept restore point) so a status
 * that names none of them still shows the versions the user compares.
 */
export function updatePageView(
	state: UpdatePageState | undefined,
	live: { version?: string; offered?: string; restore?: UpdateRestoreSummary } = {},
): UpdatePageView {
	const currentVersion = live.version ?? VERSION;
	const fromStatus =
		state && state.phase !== "checking" && state.phase !== "available" && "job" in state ? state : undefined;
	const restore = restoreView(fromStatus?.restore) ?? restoreView(live.restore);
	if (!state) {
		const offered = live.offered;
		if (offered !== undefined && compareVersions(offered, currentVersion) > 0) {
			return {
				phase: "available",
				job: "install",
				currentVersion,
				targetVersion: offered,
				...(restore ? { restore } : {}),
				primary: "install",
				running: false,
				restartRequired: false,
			};
		}
		return {
			phase: "current",
			job: "install",
			currentVersion,
			...(restore ? { restore } : {}),
			primary: "check",
			running: false,
			restartRequired: false,
		};
	}
	if (state.phase === "checking") {
		return {
			phase: "checking",
			job: "install",
			currentVersion,
			...(live.offered !== undefined ? { targetVersion: live.offered } : {}),
			...(restore ? { restore } : {}),
			running: true,
			restartRequired: false,
		};
	}
	if (state.phase === "available") {
		return {
			phase: "available",
			job: "install",
			currentVersion,
			targetVersion: state.version,
			...(restore ? { restore } : {}),
			primary: "install",
			running: false,
			restartRequired: false,
		};
	}
	if (state.phase === "failed" && !("job" in state)) {
		return {
			phase: "failed",
			job: "install",
			currentVersion,
			error: state.error,
			...(restore ? { restore } : {}),
			primary: "check",
			running: false,
			restartRequired: false,
		};
	}
	const status = state as UpdateStatus;
	const job: UpdateJob = status.job ?? "install";
	const phase = status.phase;
	const targetVersion = status.version ?? status.target;
	const bytes = phaseCountsBytes(phase);
	const total = bytes ? status.total : undefined;
	const received = bytes ? status.received : undefined;
	const fraction =
		total !== undefined && total > 0 && received !== undefined
			? Math.min(1, Math.max(0, received / total))
			: undefined;
	const { primary, restartRequired } = primaryOf(phase);
	return {
		phase,
		job,
		currentVersion,
		...(targetVersion !== undefined ? { targetVersion } : {}),
		...(status.previousVersion !== undefined ? { previousVersion: status.previousVersion } : {}),
		...(status.method !== undefined ? { method: status.method } : {}),
		...(status.detail !== undefined ? { detail: status.detail } : {}),
		...(received !== undefined ? { received } : {}),
		...(total !== undefined ? { total } : {}),
		...(fraction !== undefined ? { fraction } : {}),
		...(bytes && status.speed !== undefined ? { speed: status.speed } : {}),
		...(bytes && status.etaSeconds !== undefined ? { etaSeconds: status.etaSeconds } : {}),
		...(status.error !== undefined ? { error: status.error } : {}),
		...(restore ? { restore } : {}),
		...(primary !== undefined ? { primary } : {}),
		running: !isFinalPagePhase(phase),
		restartRequired,
	};
}

/** A method's display name. */
export function methodLabel(method: UpdateMethod | undefined): string | undefined {
	switch (method) {
		case "binary":
			return M.upMethodBinary;
		case "bun":
			return "bun";
		case "npm":
			return "npm";
		case "brew":
			return M.upMethodBrew;
		case "mise":
			return "mise";
		case "nix":
			return "Nix";
		default:
			return undefined;
	}
}

/** The phase's headline: what the page is doing now. */
export function phaseTitle(view: UpdatePageView): string {
	switch (view.phase) {
		case "available":
			return M.upPhaseAvailable;
		case "checking":
			return M.upPhaseChecking;
		case "downloading":
			return M.upPhaseDownloading;
		case "verifying":
			return M.upPhaseVerifying;
		case "installing":
			return M.upPhaseInstalling;
		case "ready":
			return M.upPhaseReady;
		case "failed":
			return M.upPhaseFailed;
		case "current":
			return M.upPhaseCurrent;
		case "restoring":
			return M.upPhaseRestoring;
	}
}

/** A short duration for an ETA (`45s`, `2m 5s`). */
export function formatDurationShort(ms: number): string {
	const seconds = Math.max(0, Math.round(ms / 1000));
	if (seconds < 60) return `${seconds}s`;
	const minutes = Math.floor(seconds / 60);
	const rest = seconds % 60;
	return rest > 0 ? `${minutes}m ${rest}s` : `${minutes}m`;
}

/**
 * The bytes line: `4.2MB of 9.8MB · 1.2MB/s · 5s left`, when the phase counts
 * bytes and the worker reported them. Undefined when the phase has no byte
 * count, so no caller can print a percentage for a manager install.
 */
export function progressText(view: UpdatePageView): string | undefined {
	if (view.received === undefined) return undefined;
	const head =
		view.total !== undefined
			? formatMessage(M.upBytesFmt, formatBytes(view.received), formatBytes(view.total))
			: formatBytes(view.received);
	const parts = [head];
	if (view.speed !== undefined && view.speed > 0)
		parts.push(formatMessage(M.upSpeedFmt, formatBytes(Math.round(view.speed))));
	if (view.etaSeconds !== undefined)
		parts.push(formatMessage(M.upEtaFmt, formatDurationShort(view.etaSeconds * 1000)));
	return parts.join(" · ");
}

/**
 * The step line: the worker's detail, or the phase's own fallback. A
 * package-manager install names the manager so a long silent step is explained
 * rather than shown as a stalled percentage.
 */
export function stepText(view: UpdatePageView): string | undefined {
	if (view.detail !== undefined && view.detail.length > 0) return view.detail;
	switch (view.phase) {
		case "downloading":
			return M.upStepDownloading;
		case "verifying":
			return M.upStepVerifying;
		case "installing": {
			const method = methodLabel(view.method);
			return method !== undefined ? formatMessage(M.upStepInstallingFmt, method) : M.upStepInstalling;
		}
		case "restoring":
			return M.upStepRestoring;
		case "checking":
			return M.upStepChecking;
		default:
			return undefined;
	}
}

/**
 * The exact command a package-manager step runs, for the page's command hint.
 * Only the managers whose step has no byte progress need it; a binary install
 * reports bytes, and a failure carries the worker's recovery hint.
 */
export function managerCommandHint(view: UpdatePageView): string | undefined {
	if (view.phase !== "installing" || view.job === "restore") return undefined;
	if (view.method !== "bun" && view.method !== "npm") return undefined;
	const version = view.targetVersion;
	return `${view.method} install -g @linxiraos/zeta${version !== undefined ? `@${version}` : ""}`;
}

/** The restore section as the page offers it: available, manual command, or unavailable. */
export interface UpdateRestoreOffer {
	/** Whether the Restore button is offered. */
	readonly canRestore: boolean;
	/** The version the point returns to, when known. */
	readonly version?: string;
	readonly method?: UpdateMethod;
	/** Why automatic restore is unavailable or refused. */
	readonly reason?: string;
	/** The exact manual command the user must run instead. */
	readonly command?: string;
}

/** The restore offer of a view: an explicit action only when Zeta can perform it. */
export function restoreOffer(view: UpdatePageView): UpdateRestoreOffer | undefined {
	const restore = view.restore;
	if (!restore) return undefined;
	return {
		canRestore: restore.available,
		...(restore.version !== undefined ? { version: restore.version } : {}),
		...(restore.method !== undefined ? { method: restore.method } : {}),
		...(restore.reason !== undefined ? { reason: restore.reason } : {}),
		...(restore.command !== undefined ? { command: restore.command } : {}),
	};
}

/** A one-line restore summary for the page, or why it is unavailable. */
export function restoreSummaryText(offer: UpdateRestoreOffer): string {
	const version = offer.version !== undefined ? `v${offer.version}` : undefined;
	const method = methodLabel(offer.method);
	if (offer.canRestore) {
		const target = [version, method].filter((part): part is string => part !== undefined).join(" · ");
		return target.length > 0 ? formatMessage(M.upRestorePointFmt, target) : M.upRestorePoint;
	}
	if (offer.command !== undefined) return formatMessage(M.upRestoreManualFmt, offer.command);
	return offer.reason ?? M.upRestoreUnavailable;
}

/** What the page's status line reads: the phase title plus the step or byte line. */
export function statusLineText(view: UpdatePageView): string {
	const step = stepText(view);
	const progress = progressText(view);
	const parts = [phaseTitle(view)];
	if (step !== undefined && step !== phaseTitle(view)) parts.push(step);
	if (progress !== undefined) parts.push(progress);
	return parts.join(" · ");
}

/** Why the page could not start an install or restore. */
export type UpdatePageFailure =
	| { readonly kind: "busy" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "unsupported"; readonly reason: string };

/** The notice the page shows for a refused action. */
export function failureText(failure: UpdatePageFailure): string {
	switch (failure.kind) {
		case "busy":
			return M.upBusyInstall;
		case "unsupported":
			return formatMessage(M.upUnsupportedFmt, failure.reason);
		case "error":
			return formatMessage(M.upFailedFmt, failure.message);
	}
}

/** The banner the host holds for the welcome card and start screen. */
export interface UpdatePageBanner {
	readonly phase: "available" | "updating" | "ready" | "failed";
	readonly version: string;
}

/** How the page obtains its status and starts work; the interactive mode supplies the real ones. */
export interface UpdatePageHost {
	/** The running build's version (the version the page compares against). */
	readonly version: string;
	/** The current banner state of the startup check (offered, running, ready, failed). */
	update(): UpdatePageBanner | null;
	/** Whether another updater already holds the install lock. */
	busy(): boolean;
	/** Read the worker's status file. */
	readStatus(): Promise<UpdateStatus | undefined>;
	/** Read the kept restore point. */
	readRestore(): Promise<UpdateRestoreSummary | undefined>;
	/** Check the configured channel; resolves to a newer version or undefined. */
	check(): Promise<string | undefined>;
	/** Install `version` through the detached worker (resolves when the run ends). */
	install(version: string): Promise<void>;
	/** Restore the kept point through the detached restore worker (resolves when the run ends). */
	restore(): Promise<void>;
	/** Relaunch once a restart applies a finished install or restore. */
	restart(): void;
	/** Close the page. */
	close(): void;
	/** Copy text (the manual restore command); a host without a clipboard omits it. */
	copy?(text: string): Promise<void> | void;
}

/** What the page and its look read. */
export interface UpdatePageSnapshot {
	readonly view: UpdatePageView;
	/** Why the last requested action was refused or failed. */
	readonly notice?: string;
	/** Whether another updater holds the install lock right now. */
	readonly busy: boolean;
	/** Whether the page itself is running a check. */
	readonly checking: boolean;
	/** The manual command the page offers to copy, when the restore cannot be automatic. */
	readonly command?: string;
	/** Where the worker logs its steps. */
	readonly logPath: string;
}

/** How often the page re-reads the status file while a run is live. */
export const UPDATE_PAGE_POLL_MS = 250;

/** Every how many polls the kept restore point is re-read. */
const RESTORE_POLL_TICKS = 8;

export interface UpdatePageModelOptions {
	readonly host: UpdatePageHost;
	/** The worker's log file, shown so a failed step can be inspected. */
	readonly logPath: string;
	/** Poll interval override (tests). */
	readonly pollMs?: number;
}

/**
 * The page's state machine. It reads the worker's status file (the coordinator
 * remains the only writer), starts install/restore through the host, and
 * refuses to start a second installer while the install lock is held.
 */
export class UpdatePageModel {
	readonly #host: UpdatePageHost;
	readonly #logPath: string;
	readonly #pollMs: number;
	readonly #snapshot: Signal<UpdatePageSnapshot>;
	#state: UpdatePageState | undefined;
	#restore: UpdateRestoreSummary | undefined;
	#notice: string | undefined;
	#checking = false;
	#request: "install" | "restore" | "check" | undefined;
	#timer: Timer | undefined;
	#ticks = 0;
	#disposed = false;

	constructor(options: UpdatePageModelOptions) {
		this.#host = options.host;
		this.#logPath = options.logPath;
		this.#pollMs = options.pollMs ?? UPDATE_PAGE_POLL_MS;
		this.#snapshot = signal<UpdatePageSnapshot>({
			view: updatePageView(undefined, { version: options.host.version }),
			busy: false,
			checking: false,
			logPath: options.logPath,
		});
	}

	/** The live snapshot the panel and its look draw. */
	get snapshot(): Signal<UpdatePageSnapshot> {
		return this.#snapshot;
	}

	/** Read the page's current state (the last status or local check). */
	get state(): UpdatePageState | undefined {
		return this.#state;
	}

	/**
	 * Open the page: adopt a live worker run, else the offered version, else
	 * check the configured channel. A finished run that applies on restart is
	 * adopted too, so a relaunch of the page never hides it.
	 */
	async open(): Promise<void> {
		const file = await this.#readStatus();
		if (file && !isFinalPagePhase(file.phase)) this.#state = file;
		else if (file?.phase === "ready" && file.job === "restore") this.#state = file;
		else if (
			file?.phase === "ready" &&
			file.job !== "restore" &&
			file.version !== undefined &&
			compareVersions(file.version, this.#host.version) > 0
		)
			this.#state = file;

		const banner = this.#host.update();
		if (this.#state === undefined && banner?.phase === "available")
			this.#state = { phase: "available", version: banner.version };
		if (this.#state === undefined && banner?.phase === "ready")
			this.#state = { schema: 2, job: "install", phase: "ready", version: banner.version, at: Date.now() };
		if (this.#state === undefined && banner?.phase === "failed") this.#state = { phase: "failed", error: "" };

		this.#restore = await this.#host.readRestore().catch(() => undefined);
		if (this.#state === undefined) {
			await this.check();
			return;
		}
		this.#publish();
		this.#syncPolling();
	}

	/** Check the configured channel; a newer version is offered for install. */
	async check(): Promise<void> {
		if (this.#request !== undefined || this.#disposed) return;
		this.#request = "check";
		this.#checking = true;
		this.#notice = undefined;
		this.#state = { phase: "checking" };
		this.#publish();
		try {
			const version = await this.#host.check();
			this.#state =
				version !== undefined
					? { phase: "available", version }
					: { schema: 2, job: "install", phase: "current", at: Date.now() };
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			this.#state = { phase: "failed", error: message };
			this.#notice = failureText({ kind: "error", message });
		} finally {
			this.#request = undefined;
			this.#checking = false;
			this.#publish();
			this.#syncPolling();
		}
	}

	/**
	 * Install `version` through the detached worker. A held install lock refuses
	 * before anything is spawned; the page then shows the busy notice and keeps
	 * polling, so the other updater's progress still appears here.
	 */
	async install(version?: string): Promise<void> {
		if (this.#request !== undefined || this.#disposed) return;
		if (this.#host.busy()) {
			this.#notice = failureText({ kind: "busy" });
			this.#publish();
			this.#syncPolling();
			return;
		}
		const banner = this.#host.update();
		const target = version ?? targetOf(this.#state) ?? (banner?.phase === "available" ? banner.version : undefined);
		if (target === undefined) {
			await this.check();
			return;
		}
		await this.#run("install", () => this.#host.install(target), {
			schema: 2,
			job: "install",
			phase: "checking",
			target,
			version: target,
			at: Date.now(),
		});
	}

	/**
	 * Restore the kept previous install through the detached restore worker.
	 * A point no manager can pin shows its exact command instead of pretending
	 * to restore; a held install lock refuses before anything is spawned.
	 */
	async restore(): Promise<void> {
		if (this.#request !== undefined || this.#disposed) return;
		const offer = this.#snapshot().view.restore;
		if (!offer || !offer.available) {
			this.#notice = offer?.command ? formatMessage(M.upRestoreManualFmt, offer.command) : M.upRestoreNone;
			this.#publish();
			return;
		}
		if (this.#host.busy()) {
			this.#notice = failureText({ kind: "busy" });
			this.#publish();
			this.#syncPolling();
			return;
		}
		await this.#run("restore", () => this.#host.restore(), {
			schema: 2,
			job: "restore",
			phase: "restoring",
			...(offer.version !== undefined ? { version: offer.version } : {}),
			at: Date.now(),
		});
	}

	/** Run the view's primary control (Enter, or a second activation of the version line). */
	async activate(): Promise<void> {
		const snapshot = this.#snapshot();
		if (snapshot.busy && snapshot.view.primary !== "restart" && snapshot.view.primary !== "check") {
			this.#notice = failureText({ kind: "busy" });
			this.#publish();
			return;
		}
		switch (snapshot.view.primary) {
			case "install":
				await this.install(snapshot.view.targetVersion);
				return;
			case "restore":
				await this.restore();
				return;
			case "restart":
				this.restart();
				return;
			case "check":
			default:
				await this.check();
				return;
		}
	}

	/** Restart the process so a finished install or restore applies. */
	restart(): void {
		this.#host.restart();
	}

	/** Copy the page's manual command, when it has one. */
	async copyCommand(): Promise<void> {
		const command = this.#snapshot().command;
		if (command === undefined) return;
		try {
			await this.#host.copy?.(command);
			this.#notice = M.upCopied;
		} catch (err) {
			this.#notice = failureText({ kind: "error", message: err instanceof Error ? err.message : String(err) });
		}
		this.#publish();
	}

	/** Close the page (the host owns the overlay; the worker keeps running). */
	close(): void {
		this.dispose();
		this.#host.close();
	}

	/** Stop polling; the page is gone. */
	dispose(): void {
		this.#disposed = true;
		this.#stopPolling();
	}

	/**
	 * Re-read the status file and the restore point once. `settling` adopts a
	 * final status too (the end of a page-requested run); otherwise a final file
	 * only replaces a state that is not itself waiting on the host.
	 */
	async poll(settling = false): Promise<void> {
		if (this.#disposed) return;
		const file = await this.#readStatus();
		if (file !== undefined) {
			const local = this.#state;
			const localPending = local !== undefined && !isFinalPagePhase(local.phase);
			const adopt = settling || this.#request !== undefined || !localPending;
			// A live worker always wins; a final file only when this page asked for
			// the run (or no local check/offer is pending).
			if (!isFinalPagePhase(file.phase) || adopt) {
				this.#state = file;
				if (isFinalPagePhase(file.phase)) this.#notice = undefined;
			}
		}
		this.#ticks++;
		if (this.#ticks % RESTORE_POLL_TICKS === 0 || this.#request === undefined) {
			this.#restore = await this.#host.readRestore().catch(() => this.#restore);
		}
		this.#publish();
		this.#syncPolling();
	}

	/** One page-requested run: refused when busy, followed through the status file. */
	async #run(kind: "install" | "restore", run: () => Promise<void>, pending: UpdateStatus): Promise<void> {
		this.#request = kind;
		this.#notice = undefined;
		this.#state = pending;
		this.#publish();
		this.#syncPolling();
		try {
			await run();
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			this.#state = { phase: "failed", error: message };
			this.#notice = failureText({ kind: "error", message });
			this.#request = undefined;
			this.#publish();
			this.#syncPolling();
			return;
		}
		// The coordinator writes the final status before it resolves; adopt it so
		// the page ends on the outcome. A run that wrote none (spawn refused,
		// worker killed) must say so rather than keep a spinner alive.
		this.#request = undefined;
		await this.poll(true);
		if (this.#state !== undefined && !isFinalPagePhase(this.#state.phase))
			this.#notice = this.#notice ?? M.upNoStatus;
		this.#publish();
		this.#syncPolling();
	}

	async #readStatus(): Promise<UpdateStatus | undefined> {
		try {
			return await this.#host.readStatus();
		} catch {
			return undefined;
		}
	}

	#syncPolling(): void {
		const pending =
			this.#request !== undefined || (this.#state !== undefined && !isFinalPagePhase(this.#state.phase));
		if (!pending) {
			this.#stopPolling();
			return;
		}
		if (this.#timer !== undefined) return;
		this.#timer = setInterval(() => void this.poll(), this.#pollMs);
		// A polling page must not keep a non-interactive process alive.
		this.#timer.unref?.();
	}

	#stopPolling(): void {
		if (this.#timer === undefined) return;
		clearInterval(this.#timer);
		this.#timer = undefined;
	}

	#publish(): void {
		const banner = this.#host.update();
		const view = updatePageView(this.#state, {
			version: this.#host.version,
			...(banner?.phase === "available" ? { offered: banner.version } : {}),
			...(this.#restore !== undefined ? { restore: this.#restore } : {}),
		});
		this.#snapshot.set({
			view,
			...(this.#notice !== undefined ? { notice: this.#notice } : {}),
			busy: this.#host.busy(),
			checking: this.#checking,
			...(view.restore?.command !== undefined ? { command: view.restore.command } : {}),
			logPath: this.#logPath,
		});
	}
}
