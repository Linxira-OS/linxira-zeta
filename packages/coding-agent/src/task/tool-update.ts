/**
 * Coalescing for a task call's tool updates.
 *
 * One `task` batch can run dozens of subagents, and every spawn reports its
 * progress on its own 150 ms cadence. Each report currently rebuilds the
 * batch-wide `TaskToolDetails` and paints the transcript card, so the parent's
 * TUI thread does O(spawns) work O(spawns) times per cadence — quadratic in
 * fan-out. A progress snapshot is cumulative (latest wins), the TUI paints at
 * its own frame ceiling anyway, and no consumer needs every intermediate state.
 *
 * This keeps the first update immediate (a spawn renders as soon as it exists),
 * then emits at most one trailing update per window, always the latest. A final
 * `flush()` publishes anything still pending. The coalescer drops only
 * superseded intermediate snapshots; the tool's final result is returned
 * through the normal result path and never depends on an update frame.
 */
import { logger } from "@linxiraos/pi-utils";

/** Default coalescing window for task tool updates, in milliseconds. */
export const TASK_TOOL_UPDATE_COALESCE_MS = 100;

export interface CoalescedToolUpdates<T> {
	/** Record the latest update; emits now or at the end of the current window. */
	update(value: T): void;
	/**
	 * Record a producer for the latest update. The snapshot is built only when
	 * a frame is actually emitted, so a burst of N reports across a batch does
	 * not rebuild the batch-wide view N times when the coalescer drops it.
	 */
	updateLazy(build: () => T): void;
	/** Emit the latest pending update immediately (no-op when none is pending). */
	flush(): void;
}

export interface CoalescedToolUpdatesOptions {
	/** Minimum spacing between two emitted updates. */
	windowMs?: number;
	/** Clock used for the window; injectable for tests. */
	now?: () => number;
	/** Timer source; injectable for tests. */
	schedule?: (callback: () => void, delayMs: number) => NodeJS.Timeout;
	/** Timer canceller paired with `schedule`. */
	cancel?: (timer: NodeJS.Timeout) => void;
}

/**
 * Build a leading + trailing coalescer around `emit`. Leading emissions stay
 * synchronous (their exceptions reach the caller as before); a trailing
 * emission runs from a timer and logs a failure instead of crashing the loop.
 */
export function createCoalescedToolUpdates<T>(
	emit: (value: T) => void,
	options: CoalescedToolUpdatesOptions = {},
): CoalescedToolUpdates<T> {
	const windowMs = options.windowMs ?? TASK_TOOL_UPDATE_COALESCE_MS;
	const now = options.now ?? Date.now;
	const schedule =
		options.schedule ??
		((callback, delayMs) => {
			const timer = setTimeout(callback, delayMs);
			timer.unref?.();
			return timer;
		});
	const cancel = options.cancel ?? clearTimeout;

	type Pending = { readonly value: T } | { readonly build: () => T };
	let pending: Pending | undefined;
	let timer: NodeJS.Timeout | undefined;
	let lastEmitAt = Number.NEGATIVE_INFINITY;

	const publish = (fromTimer: boolean): void => {
		if (pending === undefined) return;
		const queued = pending;
		pending = undefined;
		lastEmitAt = now();
		if (!fromTimer) {
			emit("build" in queued ? queued.build() : queued.value);
			return;
		}
		try {
			emit("build" in queued ? queued.build() : queued.value);
		} catch (error) {
			logger.warn("Task tool update listener failed", {
				error: error instanceof Error ? error.message : String(error),
			});
		}
	};

	const queue = (next: Pending): void => {
		pending = next;
		if (timer !== undefined) return;
		const elapsed = now() - lastEmitAt;
		if (elapsed >= windowMs) {
			publish(false);
			return;
		}
		timer = schedule(() => {
			timer = undefined;
			publish(true);
		}, windowMs - elapsed);
	};

	return {
		update(value: T): void {
			queue({ value });
		},
		updateLazy(build: () => T): void {
			queue({ build });
		},
		flush(): void {
			if (timer !== undefined) {
				cancel(timer);
				timer = undefined;
			}
			publish(false);
		},
	};
}

/**
 * Run a tool call's dispatch behind a coalescer. `run` receives the callback to
 * pass down (undefined when the caller supplied none). The last requested
 * snapshot is flushed when `run` settles; a detached spawn that reports after
 * the call returned keeps the coalescer alive through the callback it retained.
 */
export async function runWithCoalescedToolUpdates<TUpdate, TResult>(
	emit: ((update: TUpdate) => void) | undefined,
	run: (update: ((update: TUpdate) => void) | undefined) => Promise<TResult>,
	options: CoalescedToolUpdatesOptions = {},
): Promise<TResult> {
	if (emit === undefined) return run(undefined);
	const coalesced = createCoalescedToolUpdates(emit, options);
	// The callback exposes `flush` to producers that know a snapshot is terminal
	// (a spawn settling), so the final row state is not held for the window, and
	// `updateLazy` so a per-spawn report builds the batch-wide snapshot only if
	// the coalescer keeps it.
	const wrapped = Object.assign((update: TUpdate) => coalesced.update(update), {
		flush: () => coalesced.flush(),
		updateLazy: (build: () => TUpdate) => coalesced.updateLazy(build),
	});
	try {
		return await run(wrapped);
	} finally {
		coalesced.flush();
	}
}

/**
 * Publish a terminal update immediately when the producer holds a coalesced
 * callback (see {@link runWithCoalescedToolUpdates}); a plain callback needs no
 * flush and is left alone.
 */
export function flushToolUpdates<TUpdate>(update: ((update: TUpdate) => void) | undefined): void {
	if (!update || !("flush" in update)) return;
	const flush = update.flush;
	if (typeof flush === "function") flush.call(update);
}

/**
 * Queue an update whose value is built only when the coalescer emits it. A
 * plain callback (no coalescer around the call) receives the built value at
 * once, preserving its synchronous contract.
 */
export function enqueueToolUpdate<TUpdate>(
	update: ((update: TUpdate) => void) | undefined,
	build: () => TUpdate,
): void {
	if (!update) return;
	const deferred = update as { updateLazy?: (build: () => TUpdate) => void };
	if (typeof deferred.updateLazy === "function") deferred.updateLazy(build);
	else update(build());
}
