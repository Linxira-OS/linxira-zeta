/**
 * Host actions only the process that owns `zetacode serve` can perform.
 *
 * The gateway is the control surface every attached client reaches; the serve
 * command registers the handler once its listeners are bound. Keeping the
 * callback here (instead of importing the CLI from the gateway) preserves the
 * dependency direction: gateway → control plane, never gateway → command.
 */

import { backendWorkState } from "./idle-state";

export type ServeRestartHandler = () => void | Promise<void>;

/**
 * Delay between accepting the HTTP request and taking the listener down. The
 * response body must reach the client before `shutdown()` closes the socket;
 * a microtask runs before Bun flushes the response (observed as an empty 200).
 */
const RESTART_FLUSH_DELAY_MS = 100;

let restartHandler: ServeRestartHandler | null = null;

/** Install the current process's restart action (serve CLI). */
export function registerServeRestartHandler(handler: ServeRestartHandler | null): void {
	restartHandler = handler;
}

/** Whether this process can restart itself (false in tests/library embeds). */
export function canRestartServe(): boolean {
	return restartHandler !== null;
}

/** Body a caller may post to `/api/server/restart`. */
export interface ServeRestartRequest {
	/** Restart even while the backend has active work. */
	force?: boolean;
}

export type ServeRestartReply =
	| { accepted: true }
	| { accepted: false; reason: "busy"; reasons: string[] }
	| { accepted: false; reason: string };

/**
 * Accept a restart request and run the handler in the background so the HTTP
 * response can flush before the listener goes down. Active work (turns,
 * dialogs, queued input, admitted submissions, subagents) refuses the restart
 * unless the caller explicitly forces it. The caller is expected to reconnect;
 * clients that see the socket close without a new identity record should retry
 * discovery.
 */
export function requestServeRestart(request: ServeRestartRequest = {}): ServeRestartReply {
	if (request.force !== true) {
		const state = backendWorkState();
		if (!state.idle) return { accepted: false, reason: "busy", reasons: state.reasons };
	}
	const handler = restartHandler;
	if (!handler) return { accepted: false, reason: "this server was not started by `zetacode serve`" };
	const timer = setTimeout(() => {
		void Promise.resolve()
			.then(handler)
			.catch(() => {
				// The handler owns its failure reporting; a restart request must
				// never reject into the HTTP response after it was accepted.
			});
	}, RESTART_FLUSH_DELAY_MS);
	timer.unref?.();
	return { accepted: true };
}

// ---------------------------------------------------------------------------
// Version handoff
// ---------------------------------------------------------------------------

/** Body a newer client posts to `/api/server/handoff`. */
export interface ServeHandoffRequest {
	/** Caller-generated id echoed in the audit trail and the response. */
	nonce: string;
	/** Full argv of the replacement `serve` process (absolute executable first). */
	command: string[];
	cwd?: string;
	/** Budget for the replacement to answer its identity. */
	timeoutMs?: number;
	/** Drain active work instead of refusing a busy backend. */
	waitForIdle?: boolean;
	/** How long to keep draining before answering busy (default 30m, max 24h). */
	waitTimeoutMs?: number;
}

export type ServeHandoffReply =
	| { status: "ready"; nonce: string }
	| { status: "busy"; nonce: string; reasons: string[] }
	| { status: "unavailable"; nonce: string; reason: string };

export type ServeHandoffHandler = (
	request: ServeHandoffRequest,
) => Promise<{ status: "ready" | "busy"; reasons?: string[] }>;

let handoffHandler: ServeHandoffHandler | null = null;

/** Install the current serve process's handoff action. */
export function registerServeHandoffHandler(handler: ServeHandoffHandler | null): void {
	handoffHandler = handler;
}

/** Whether this process participates in version handoff. */
export function canHandoffServe(): boolean {
	return handoffHandler !== null;
}

/**
 * Decide immediately (busy answers must reach the client before anything is
 * torn down), then run an accepted handoff in the background so the HTTP
 * response can flush first.
 */
export async function requestServeHandoff(request: ServeHandoffRequest): Promise<ServeHandoffReply> {
	const handler = handoffHandler;
	if (!handler)
		return { status: "unavailable", nonce: request.nonce, reason: "handoff is not supported by this backend" };
	const decision = await handler(request);
	if (decision.status === "busy") return { status: "busy", nonce: request.nonce, reasons: decision.reasons ?? [] };
	return { status: "ready", nonce: request.nonce };
}
