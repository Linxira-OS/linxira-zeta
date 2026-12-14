/**
 * Background replacement of older default backends after an update.
 *
 * `ensureHost` already tries a bounded handoff at startup. A host with a long
 * turn keeps running and the launch falls back to a same-version side-by-side
 * instance; this watcher then waits for the old default host to become idle and
 * hands it off on its existing ports. Isolated (`--backend-own`) instances are
 * never touched, and a busy host is never restarted.
 */
import { VERSION } from "@linxiraos/pi-utils";
import { liveBackendTargets, migrateBackends, type BackendTargetInfo } from "./control";
import { fetchBackendWorkState } from "./handoff";

export interface BackendCatchUpOptions {
	cwd: string;
	version?: string;
	/** Time between idle probes. */
	intervalMs?: number;
	/** Stop watching after this long; 0 watches until stopped. */
	timeoutMs?: number;
	discover?: typeof liveBackendTargets;
	workState?: typeof fetchBackendWorkState;
	migrate?: typeof migrateBackends;
	now?: () => number;
}

/** One sweep: migrate only stale default hosts that report idle. */
export async function migrateIdleBackendsOnce(options: BackendCatchUpOptions): Promise<BackendTargetInfo[]> {
	const version = options.version ?? VERSION;
	const discover = options.discover ?? liveBackendTargets;
	const workState = options.workState ?? fetchBackendWorkState;
	const migrate = options.migrate ?? migrateBackends;
	const stale = (await discover()).filter(target => !target.own && target.identity.version !== version);
	if (stale.length === 0) return [];
	const idle: BackendTargetInfo[] = [];
	for (const target of stale) {
		try {
			if ((await workState(target))?.idle === true) idle.push(target);
		} catch {
			// An unreachable probe is not permission to restart it.
		}
	}
	if (idle.length === 0) return [];
	await migrate({ cwd: options.cwd, targets: idle, timeoutMs: 0, waitForIdle: false, allowRestart: false });
	return idle;
}

/**
 * Schedule repeated idle-only catch-up sweeps. The timer is unref'd so a TUI
 * that exits does not wait for an old host's long turn. Returns a stop function.
 */
export function scheduleBackendCatchUp(options: BackendCatchUpOptions): () => void {
	const intervalMs = Math.max(1_000, options.intervalMs ?? 15_000);
	const now = options.now ?? Date.now;
	const deadline = options.timeoutMs === 0 ? Number.POSITIVE_INFINITY : now() + (options.timeoutMs ?? 30 * 60_000);
	let stopped = false;
	let timer: NodeJS.Timeout | undefined;
	let running = false;

	const stop = (): void => {
		stopped = true;
		if (timer) clearTimeout(timer);
		timer = undefined;
	};

	const tick = async (): Promise<void> => {
		if (stopped || running) return;
		running = true;
		try {
			await migrateIdleBackendsOnce(options);
		} catch {
			// Retry on the next tick; a transient discovery/probe failure is not fatal.
		} finally {
			running = false;
			if (stopped || now() >= deadline) {
				stop();
				return;
			}
			timer = setTimeout(() => void tick(), intervalMs);
			timer.unref?.();
		}
	};

	void tick();
	return stop;
}
