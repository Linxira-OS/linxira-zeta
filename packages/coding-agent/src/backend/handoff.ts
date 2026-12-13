/**
 * Client half of the version-handoff protocol.
 *
 * A client that discovers a different-version backend posts `/api/server/handoff`
 * with a nonce and the argv of the replacement `serve`. The old process answers
 * `ready` only when it is idle, then releases its listeners and starts the
 * replacement itself. This client only observes: it never signals a process.
 */
import { randomUUID } from "node:crypto";
import { VERSION } from "@linxiraos/pi-utils";
import { resolveCliInvocation } from "../commands/daemon";
import { probeServeIdentity } from "../server/serve-registry";

/** The subset of an identity the handoff needs. */
export interface HandoffIdentity {
	pid: number;
	version: string;
	webUrl?: string;
	statsUrl?: string;
	gatewayUrl?: string | null;
}

export interface HandoffTarget {
	identity: HandoffIdentity;
	/** Base URL that answered the identity (gateway preferred). */
	baseUrl: string;
}

export type HandoffOutcome =
	| { status: "ready"; nonce: string; newIdentity: HandoffIdentity | null }
	| { status: "busy"; nonce: string; reasons: string[] }
	| { status: "unavailable"; nonce: string; reason: string };

export interface RequestHandoffOptions extends HandoffTarget {
	cwd: string;
	/** Budget for the replacement to answer its identity (default 30s). */
	timeoutMs?: number;
	/** Drain an active turn before swapping instead of refusing a busy host. */
	waitForIdle?: boolean;
	/** How long the old host may drain before answering busy (default 30m). */
	waitTimeoutMs?: number;
	/** Full argv of the replacement; defaults to this CLI + `serve` on the same ports. */
	command?: string[];
	fetchImpl?: typeof fetch;
	probe?: typeof probeServeIdentity;
	sleep?: (ms: number) => Promise<unknown>;
	now?: () => number;
}

function portOf(url: string | null | undefined): number | null {
	if (!url) return null;
	try {
		const port = Number(new URL(url).port);
		return Number.isSafeInteger(port) && port > 0 ? port : null;
	} catch {
		return null;
	}
}

/** Replacement argv that binds the old instance's ports (if they are known). */
export function handoffCommandFor(identity: HandoffIdentity): string[] {
	const command = [...resolveCliInvocation(), "serve", "--no-browser"];
	const webPort = portOf(identity.webUrl);
	const statsPort = portOf(identity.statsUrl);
	const gatewayPort = portOf(identity.gatewayUrl);
	if (webPort !== null) command.push("--web-port", String(webPort));
	if (statsPort !== null) command.push("--stats-port", String(statsPort));
	if (gatewayPort !== null) command.push("--gateway-port", String(gatewayPort));
	return command;
}

/** Where the handoff endpoint is reachable (gateway first). */
function controlUrl(options: HandoffTarget): string {
	const gateway = options.identity.gatewayUrl;
	return (gateway || options.baseUrl).replace(/\/+$/, "");
}

/** Ask a backend to hand off; wait for the replacement when it says ready. */
export async function requestBackendHandoff(options: RequestHandoffOptions): Promise<HandoffOutcome> {
	const nonce = randomUUID();
	const timeoutMs = Math.max(1_000, options.timeoutMs ?? 30_000);
	const waitTimeoutMs = options.waitForIdle
		? Math.min(Math.max(1_000, options.waitTimeoutMs ?? 30 * 60_000), 24 * 60 * 60_000)
		: undefined;
	const command = options.command ?? handoffCommandFor(options.identity);
	const doFetch = options.fetchImpl ?? fetch;
	let reply: { status?: unknown; reasons?: unknown; reason?: unknown };
	try {
		const response = await doFetch(`${controlUrl(options)}/api/server/handoff`, {
			method: "POST",
			headers: { "content-type": "application/json", accept: "application/json" },
			body: JSON.stringify({
				nonce,
				command,
				cwd: options.cwd,
				timeoutMs,
				...(waitTimeoutMs === undefined ? {} : { waitForIdle: true, waitTimeoutMs }),
			}),
			// A draining handoff intentionally holds this request until the active
			// turn finishes; leave room for the replacement's identity probe too.
			signal: AbortSignal.timeout(Math.max(10_000, (waitTimeoutMs ?? 0) + timeoutMs + 5_000)),
		});
		reply = (await response.json().catch(() => ({}))) as typeof reply;
		if (response.status === 409) {
			return {
				status: "busy",
				nonce,
				reasons: Array.isArray(reply.reasons)
					? reply.reasons.filter((r): r is string => typeof r === "string")
					: [],
			};
		}
		if (!response.ok || reply.status !== "ready") {
			return {
				status: "unavailable",
				nonce,
				reason: typeof reply.reason === "string" ? reply.reason : `HTTP ${response.status}`,
			};
		}
	} catch (error) {
		return {
			status: "unavailable",
			nonce,
			reason: error instanceof Error ? error.message : String(error),
		};
	}

	const probe = options.probe ?? probeServeIdentity;
	const sleep = options.sleep ?? ((ms: number) => Bun.sleep(ms));
	const now = options.now ?? Date.now;
	const gateway = options.identity.gatewayUrl || options.baseUrl;
	const deadline = now() + timeoutMs;
	for (;;) {
		const identity = await probe(gateway, { timeoutMs: 1_000 });
		if (identity && identity.pid !== options.identity.pid) {
			return { status: "ready", nonce, newIdentity: identity };
		}
		if (now() >= deadline) {
			return {
				status: "unavailable",
				nonce,
				reason: `the replacement did not answer on ${gateway} within ${timeoutMs}ms (the old backend keeps serving)`,
			};
		}
		await sleep(150);
	}
}

/** Read the backend's idle/busy state (used by status/handoff/restart). */
export interface RemoteWorkState {
	idle: boolean;
	reasons: string[];
	liveSessions: number;
	busySessions: number;
}

export async function fetchBackendWorkState(
	target: Pick<HandoffTarget, "identity" | "baseUrl">,
	fetchImpl: typeof fetch = fetch,
): Promise<RemoteWorkState | null> {
	const base = controlUrl(target);
	try {
		const response = await fetchImpl(`${base}/api/server/work-state`, {
			headers: { accept: "application/json" },
			signal: AbortSignal.timeout(3_000),
		});
		if (!response.ok) return null;
		const body = (await response.json()) as Partial<RemoteWorkState>;
		return {
			idle: body.idle === true,
			reasons: Array.isArray(body.reasons) ? body.reasons.filter((r): r is string => typeof r === "string") : [],
			liveSessions: typeof body.liveSessions === "number" ? body.liveSessions : 0,
			busySessions: typeof body.busySessions === "number" ? body.busySessions : 0,
		};
	} catch {
		return null;
	}
}

/** Flush transcripts over the control surface. */
export async function flushBackendRemote(
	target: Pick<HandoffTarget, "identity" | "baseUrl">,
	fetchImpl: typeof fetch = fetch,
): Promise<{ flushed: number; failed: string[] } | null> {
	const base = controlUrl(target);
	try {
		const response = await fetchImpl(`${base}/api/server/sessions/flush`, {
			method: "POST",
			signal: AbortSignal.timeout(10_000),
		});
		if (!response.ok) return null;
		const body = (await response.json()) as { flushed?: unknown; failed?: unknown };
		return {
			flushed: typeof body.flushed === "number" ? body.flushed : 0,
			failed: Array.isArray(body.failed) ? body.failed.filter((f): f is string => typeof f === "string") : [],
		};
	} catch {
		return null;
	}
}

/** The version a handoff replacement must run (this CLI). */
export const HANDOFF_TARGET_VERSION = VERSION;
