/**
 * Shared Serve event consumption for the external pages.
 *
 * The browser transport owns the WebSocket and reconnects it; this module
 * turns the delivered `ClientEvent` stream into one coalesced invalidation
 * signal per burst, and the client's `HostEventGate` makes the stream safe to
 * consume without a full reducer:
 *
 * - duplicate envelopes are dropped before they reach page listeners;
 * - an `authorityEpoch` change or a non-contiguous `cursor` synthesizes one
 *   local `resync.required` so pages reload instead of stitching stale state;
 * - a reconnect emits one `resync.required` because the Host does not buffer
 *   events while a socket is closed;
 * - `resync.required` from the Host is forwarded unchanged (never doubled).
 *
 * Pages subscribe through {@link createHostEventController} or the React
 * {@link useHostInvalidation} hook. Both coalesce a synchronous burst of
 * events into one listener call so a single Host transition cannot fan out
 * into several identical refetches.
 */
import { useEffect, useRef } from "react";
import type { ClientEvent, PagesClient, Unsubscribe } from "@linxiraos/pages-contract";

/** Reasons carried by synthesized or transport-origin resync events. */
export const HOST_RESYNC_REASONS = {
	authorityEpochChanged: "authority_epoch_changed",
	cursorGap: "event_cursor_gap",
	reconnect: "event_socket_reconnected",
} as const;

export type HostResyncReason = (typeof HOST_RESYNC_REASONS)[keyof typeof HOST_RESYNC_REASONS];

/** Whether a Host event means page read models may be stale. */
export function isHostInvalidationEvent(event: ClientEvent): boolean {
	switch (event.kind) {
		case "snapshot":
		case "state.changed":
		case "resync.required":
		case "conversation.changed":
		case "computer.changed":
			return true;
		default:
			return false;
	}
}

function cursorValue(cursor: unknown): bigint | undefined {
	if (typeof cursor !== "string" || !/^(0|[1-9][0-9]*)$/u.test(cursor)) return undefined;
	return BigInt(cursor);
}

/**
 * Stabilize the raw Transport listener: one event is delivered once, and a
 * cursor/epoch discontinuity becomes an explicit `resync.required` ahead of
 * the event that exposed it.
 */
export class HostEventGate {
	readonly #now: () => string;
	readonly #seenLimit: number;
	readonly #seen = new Set<string>();
	readonly #seenOrder: string[] = [];
	#epoch: number | undefined;
	#cursor: string | undefined;
	#seedCursor: string | undefined;

	constructor(options: { readonly now?: () => string; readonly seenLimit?: number } = {}) {
		this.#now = options.now ?? (() => new Date().toISOString());
		this.#seenLimit = Math.max(8, options.seenLimit ?? 128);
	}

	/** Forget the delivery baseline (session reset). */
	reset(): void {
		this.#epoch = undefined;
		this.#cursor = undefined;
		this.#seedCursor = undefined;
		this.#seen.clear();
		this.#seenOrder.length = 0;
	}

	/**
	 * Seed the expected cursor from the bootstrap resume point. Ignored once
	 * any event has already arrived, so a late bootstrap answer cannot
	 * retroactively reinterpret the live stream.
	 */
	prime(cursor: string | undefined): void {
		if (this.#epoch !== undefined || this.#cursor !== undefined) return;
		if (typeof cursor === "string" && cursorValue(cursor) !== undefined) this.#seedCursor = cursor;
	}

	/** Process one Transport event and return the events to deliver, in order. */
	accept(event: ClientEvent): readonly ClientEvent[] {
		if (event === null || typeof event !== "object" || typeof event.kind !== "string") return [];
		const identity = this.#identity(event);
		if (this.#seen.has(identity)) return [];
		this.#remember(identity);

		if (event.kind === "resync.required") {
			// The Host (or transport reconnect) already asked for a resync;
			// never synthesize a second one for the same envelope.
			this.#adopt(event);
			return [event];
		}

		const cursor = typeof event.cursor === "string" ? event.cursor : "";
		const parsed = cursorValue(cursor);
		if (this.#epoch === undefined) {
			const seed = this.#seedCursor === undefined ? undefined : cursorValue(this.#seedCursor);
			this.#epoch = event.authorityEpoch;
			this.#cursor = cursor;
			this.#seedCursor = undefined;
			if (seed !== undefined && parsed !== undefined && parsed !== seed + 1n) {
				return [this.#synthetic(event, HOST_RESYNC_REASONS.cursorGap), event];
			}
			return [event];
		}

		const previous = cursorValue(this.#cursor);
		const epochChanged = event.authorityEpoch !== this.#epoch;
		const cursorGap = !epochChanged && previous !== undefined && parsed !== undefined && parsed !== previous + 1n;
		this.#epoch = event.authorityEpoch;
		this.#cursor = cursor;
		this.#seedCursor = undefined;

		if (epochChanged) return [this.#synthetic(event, HOST_RESYNC_REASONS.authorityEpochChanged), event];
		if (cursorGap) return [this.#synthetic(event, HOST_RESYNC_REASONS.cursorGap), event];
		return [event];
	}

	#identity(event: ClientEvent): string {
		const reason = event.kind === "resync.required" ? `:${event.reason}` : "";
		const cursor = typeof event.cursor === "string" ? event.cursor : "";
		const occurredAt = typeof event.occurredAt === "string" ? event.occurredAt : "";
		return `${event.authorityEpoch}:${cursor}:${event.kind}${reason}:${occurredAt}`;
	}

	#remember(identity: string): void {
		this.#seen.add(identity);
		this.#seenOrder.push(identity);
		while (this.#seenOrder.length > this.#seenLimit) {
			const oldest = this.#seenOrder.shift();
			if (oldest !== undefined) this.#seen.delete(oldest);
		}
	}

	#adopt(event: ClientEvent): void {
		if (typeof event.authorityEpoch === "number" && Number.isFinite(event.authorityEpoch) && event.authorityEpoch > 0) {
			this.#epoch = event.authorityEpoch;
		}
		if (typeof event.cursor === "string" && cursorValue(event.cursor) !== undefined) this.#cursor = event.cursor;
		this.#seedCursor = undefined;
	}

	#synthetic(source: ClientEvent, reason: HostResyncReason): ClientEvent {
		return {
			kind: "resync.required",
			reason,
			authorityEpoch: source.authorityEpoch,
			...(source.runtimeEpoch !== undefined ? { runtimeEpoch: source.runtimeEpoch } : {}),
			stateVersion: source.stateVersion,
			cursor: source.cursor,
			occurredAt:
				typeof source.occurredAt === "string" && source.occurredAt !== "" ? source.occurredAt : this.#now(),
		};
	}
}

/** One coalesced invalidation delivered to page subscribers. */
export interface HostInvalidation {
	/** `resync.required` reason for a resync, otherwise the event kind. */
	readonly reason: string;
	readonly event: ClientEvent;
}

export interface HostEventControllerOptions {
	/**
	 * Coalesce window in milliseconds. `0` (default) flushes on a microtask so
	 * one synchronous burst becomes one listener call without wall-clock delay.
	 */
	readonly coalesceMs?: number;
	readonly onError?: (error: unknown) => void;
}

export interface HostEventController {
	subscribe(listener: (invalidation: HostInvalidation) => void): Unsubscribe;
	dispose(): void;
	readonly disposed: boolean;
}

function invalidationFor(event: ClientEvent): HostInvalidation {
	return { reason: event.kind === "resync.required" ? event.reason : event.kind, event };
}

/**
 * Subscribe to the Host event stream and notify subscribers once per burst of
 * invalidating events. `client` may be absent while a page renders in a test
 * or before pairing; the returned controller still accepts listeners.
 */
export function createHostEventController(
	client: Pick<PagesClient, "subscribe"> | undefined,
	options: HostEventControllerOptions = {},
): HostEventController {
	const listeners = new Set<(invalidation: HostInvalidation) => void>();
	const coalesceMs = Math.max(0, options.coalesceMs ?? 0);
	let timer: ReturnType<typeof setTimeout> | undefined;
	let microtaskScheduled = false;
	let pending: HostInvalidation | undefined;
	let disposed = false;

	const flush = () => {
		if (timer !== undefined) {
			clearTimeout(timer);
			timer = undefined;
		}
		microtaskScheduled = false;
		const next = pending;
		pending = undefined;
		if (disposed || next === undefined) return;
		for (const listener of [...listeners]) {
			try {
				listener(next);
			} catch (error) {
				options.onError?.(error);
			}
		}
	};

	const schedule = () => {
		if (disposed) return;
		if (coalesceMs > 0) {
			if (timer === undefined) timer = setTimeout(flush, coalesceMs);
			return;
		}
		if (microtaskScheduled) return;
		microtaskScheduled = true;
		queueMicrotask(flush);
	};

	const unsubscribeClient =
		client && typeof client.subscribe === "function"
			? client.subscribe({ scope: "all" }, event => {
					if (disposed || !isHostInvalidationEvent(event)) return;
					pending = invalidationFor(event);
					schedule();
				})
			: () => {};

	return {
		get disposed(): boolean {
			return disposed;
		},
		subscribe(listener: (invalidation: HostInvalidation) => void): Unsubscribe {
			if (disposed) return () => {};
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		dispose(): void {
			if (disposed) return;
			disposed = true;
			if (timer !== undefined) {
				clearTimeout(timer);
				timer = undefined;
			}
			pending = undefined;
			listeners.clear();
			unsubscribeClient();
		},
	};
}

/** React binding for pages: runs `onInvalidate` once per Host event burst. */
export function useHostInvalidation(
	client: Pick<PagesClient, "subscribe"> | undefined,
	onInvalidate: (invalidation: HostInvalidation) => void,
	options: { readonly enabled?: boolean; readonly coalesceMs?: number } = {},
): void {
	const callbackRef = useRef(onInvalidate);
	callbackRef.current = onInvalidate;
	const enabled = options.enabled ?? true;
	const coalesceMs = options.coalesceMs ?? 0;

	useEffect(() => {
		if (!enabled || !client || typeof client.subscribe !== "function") return;
		const controller = createHostEventController(client, { coalesceMs });
		const off = controller.subscribe(invalidation => callbackRef.current(invalidation));
		return () => {
			off();
			controller.dispose();
		};
	}, [client, coalesceMs, enabled]);
}

/** One in-flight async refresh; concurrent triggers are dropped. */
export interface SingleFlight {
	readonly busy: boolean;
	run(work: () => Promise<void> | void): Promise<boolean>;
}

/**
 * Skip a refresh while the previous one is still running. Used by page
 * loaders so an event burst, visibility resume and poll tick cannot overlap
 * the same read into a double fetch.
 */
export function createSingleFlight(): SingleFlight {
	let active: Promise<void> | undefined;
	return {
		get busy(): boolean {
			return active !== undefined;
		},
		async run(work: () => Promise<void> | void): Promise<boolean> {
			if (active !== undefined) return false;
			const task = Promise.resolve().then(work);
			const settled = task.then(
				() => undefined,
				() => undefined,
			);
			active = settled;
			try {
				await task;
				return true;
			} finally {
				if (active === settled) active = undefined;
			}
		},
	};
}
