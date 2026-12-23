/**
 * Process-local reverse-control invalidation bus (ADR-0180 slice 3).
 *
 * Serve gateway writers (settings, models, plugins, web-config, board) and the
 * Pages backend-tab operations call {@link publishStateInvalidation} after a
 * durable mutation succeeds. The
 * pages host subscribes to fan the existing `state.changed` event out to
 * registered page sockets, and the live-session registry subscribes to bump
 * runtime state versions so attached TUI/RPC clients resync through their
 * existing `state_version_changed` / `state_changed` paths.
 *
 * This module is intentionally dependency-free (no web-gateway or pages-host
 * imports) so both sides can use it without introducing an import cycle. It is
 * not a wire contract: no event here is serialized to clients.
 */

import { logger } from "@linxiraos/pi-utils";

/** Durable domains whose successful writes invalidate cached client state. */
export const STATE_INVALIDATION_DOMAINS = ["settings", "models", "plugins", "web-config", "board", "tabs"] as const;

export type StateInvalidationDomain = (typeof STATE_INVALIDATION_DOMAINS)[number];

/** Settings family layers use the same global/project split as their writers. */
export type StateInvalidationScope = "global" | "project";

/** Caller-supplied fields for one invalidation; stamped into an event below. */
export interface StateInvalidationInput {
	readonly domain: StateInvalidationDomain;
	/** Workspace or project root the write belongs to, when known. */
	readonly cwd?: string;
	/** Global/project layer, when the domain has one. */
	readonly scope?: StateInvalidationScope;
	/** Domain-specific hint for logs/tests (for example a setting path). */
	readonly detail?: string;
}

/** Stamped invalidation delivered to in-process subscribers. */
export interface StateInvalidationEvent {
	readonly domain: StateInvalidationDomain;
	readonly cwd?: string;
	readonly scope?: StateInvalidationScope;
	readonly detail?: string;
	/** Monotonic process-local sequence for ordering and tests. */
	readonly revision: number;
	/** ISO timestamp taken when the mutation completed. */
	readonly occurredAt: string;
}

export type StateInvalidationListener = (event: StateInvalidationEvent) => void;

const listeners = new Set<StateInvalidationListener>();
let revision = 0;

/** Subscribe to successful state invalidations; returns an unsubscribe function. */
export function subscribeStateInvalidation(listener: StateInvalidationListener): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

/** Publish one invalidation to every subscriber and return the stamped event. */
export function publishStateInvalidation(
	input: StateInvalidationInput | StateInvalidationDomain,
): StateInvalidationEvent {
	const payload: StateInvalidationInput = typeof input === "string" ? { domain: input } : input;
	revision += 1;
	const event: StateInvalidationEvent = {
		domain: payload.domain,
		...(payload.cwd === undefined ? {} : { cwd: payload.cwd }),
		...(payload.scope === undefined ? {} : { scope: payload.scope }),
		...(payload.detail === undefined ? {} : { detail: payload.detail }),
		revision,
		occurredAt: new Date().toISOString(),
	};
	for (const listener of [...listeners]) {
		try {
			listener(event);
		} catch (error) {
			logger.warn("State invalidation listener failed", {
				domain: event.domain,
				revision: event.revision,
				error: error instanceof Error ? error.message : String(error),
			});
		}
	}
	return event;
}
