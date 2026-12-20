/**
 * Standalone (`zeta`) -> background backend promotion, used by `/quit`.
 *
 * The local process is the current owner. Promotion:
 *   1. enters an AgentSession handoff boundary (waits idle, rejects input);
 *   2. materializes/flushed the transcript and follows the latest continuation;
 *   3. asks the backend to reserve adoption of that exact file (nonce + stamp);
 *   4. suspends the local SessionManager (freeze, flush, close writer, release
 *      the ownership lease) and returns its disk stamp;
 *   5. commits adoption (the backend starts its wrapper fail-closed);
 *   6. confirms the session appears in `GET /api/sessions/live`;
 *   7. seals and disposes the local session (no further writes) so the caller
 *      can exit the TUI.
 *
 * Any failure before step 6 rolls back with `resumeAfterFailedHandoff`: the
 * disk stamp must still match and the fail-closed lease reclaim must succeed,
 * otherwise the local manager stays frozen and the error says so.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { randomUUID } from "node:crypto";
import { VERSION } from "@linxiraos/pi-utils";
import type { AgentSession } from "../session/agent-session";
import type { SessionHandoffStamp } from "../session/session-manager";
import { readSessionHeaderIdentitySync } from "../session/session-header-id";
import { findSessionContinuation } from "../session/session-listing";
import type { ServeIdentity } from "../server/web-gateway/identity";
import { probeServeIdentity } from "../server/serve-registry";
import {
	type BackendAdoptResult,
	type BackendLiveSession,
	BackendClient,
	backendErrorReasons,
	discoverBackends,
} from "./client";

export interface PromoteHostTarget {
	baseUrl: string;
	identity?: ServeIdentity;
}

export interface PromoteToHostOptions {
	session: AgentSession;
	/** Working directory recorded on the adopted session (defaults to the manager cwd). */
	cwd?: string;
	/** Reuse a running host or explicitly start one (only ever called for `/quit`). */
	resolveHost: () => Promise<PromoteHostTarget>;
	fetchImpl?: typeof fetch;
	boundaryTimeoutMs?: number;
	confirmTimeoutMs?: number;
	nonce?: string;
	now?: () => number;
	sleep?: (ms: number) => Promise<unknown>;
	onStatus?: (message: string) => void;
	signal?: AbortSignal;
}

export type PromoteFailureStage = "boundary" | "disk" | "host" | "prepare" | "suspend" | "commit" | "confirm";

export type PromoteToHostResult =
	| {
			ok: true;
			sessionId: string;
			segmentId: string;
			conversationId: string;
			sessionFile: string;
			cwd: string;
			baseUrl: string;
			identity?: ServeIdentity;
			warning?: string;
	  }
	| {
			ok: false;
			error: string;
			stage: PromoteFailureStage;
			rolledBack: boolean;
			reasons?: string[];
	  };

function normalizeFileKey(filePath: string): string {
	const resolved = path.resolve(filePath).replace(/\\/g, "/");
	return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function matchesLive(
	live: BackendLiveSession,
	expected: { sessionId: string; segmentId: string; sessionFile: string },
): boolean {
	if (live.id === expected.sessionId || live.conversationId === expected.sessionId) return true;
	if (live.segmentId === expected.segmentId || live.id === expected.segmentId) return true;
	if (typeof live.sessionFile === "string" && live.sessionFile.length > 0) {
		return normalizeFileKey(live.sessionFile) === normalizeFileKey(expected.sessionFile);
	}
	return false;
}

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

async function rollbackLocal(
	session: AgentSession,
	stamp: SessionHandoffStamp,
	error: string,
	stage: PromoteFailureStage,
	reasons?: string[],
): Promise<PromoteToHostResult> {
	const rolledBack = session.sessionManager.resumeAfterFailedHandoff(stamp);
	if (rolledBack) session.endHandoff();
	return {
		ok: false,
		error: rolledBack
			? error
			: `${error} The session file changed or could not be re-claimed; local writes remain frozen to avoid clobbering it.`,
		stage,
		rolledBack,
		...(reasons && reasons.length > 0 ? { reasons } : {}),
	};
}

export async function promoteSessionToHost(options: PromoteToHostOptions): Promise<PromoteToHostResult> {
	const { session } = options;
	const manager = session.sessionManager;
	const fetchImpl = options.fetchImpl ?? fetch;
	const now = options.now ?? Date.now;
	const sleep = options.sleep ?? ((ms: number) => Bun.sleep(ms));
	const boundary = await session.beginHandoff({
		wait: true,
		timeoutMs: options.boundaryTimeoutMs ?? 10_000,
		signal: options.signal,
	});
	if (!boundary.ok) {
		session.endHandoff();
		return {
			ok: false,
			error: `Cannot hand off the session while work is still running: ${boundary.reasons.join("; ")}`,
			stage: "boundary",
			rolledBack: true,
			reasons: boundary.reasons,
		};
	}

	let rawFile: string;
	try {
		await manager.ensureOnDisk();
		await session.flushToDisk();
		const file = manager.getSessionFile();
		if (!file || !manager.isSessionOnDisk?.()) {
			throw new Error("Session has no materialized file on disk");
		}
		rawFile = file;
	} catch (error) {
		session.endHandoff();
		return {
			ok: false,
			error: `Cannot hand off the session: ${errorText(error)}`,
			stage: "disk",
			rolledBack: true,
		};
	}

	// Follow a newer continuation file of the same conversation when one exists
	// (e.g. a previous contested move); adopt that segment instead of an old copy.
	let adoptFile = rawFile;
	const conversationId = manager.getSessionId();
	const continuation = await findSessionContinuation(rawFile).catch(() => undefined);
	if (continuation) {
		const continuationFile = continuation.session.path;
		const continuationIdentity = readSessionHeaderIdentitySync(continuationFile);
		if (continuationIdentity && (continuationIdentity.conversationId ?? continuationIdentity.id) === conversationId) {
			adoptFile = continuationFile;
		}
	}
	const adoptIdentity = readSessionHeaderIdentitySync(adoptFile);
	if (!adoptIdentity) {
		session.endHandoff();
		return {
			ok: false,
			error: `Cannot hand off the session: ${adoptFile} has no valid session header`,
			stage: "disk",
			rolledBack: true,
		};
	}
	let adoptStat: fs.Stats;
	try {
		adoptStat = fs.statSync(adoptFile);
	} catch (error) {
		session.endHandoff();
		return {
			ok: false,
			error: `Cannot hand off the session: ${errorText(error)}`,
			stage: "disk",
			rolledBack: true,
		};
	}
	const cwd = options.cwd ?? manager.getCwd();

	options.onStatus?.("Starting background host…");
	let host: PromoteHostTarget;
	try {
		host = await options.resolveHost();
		if (!host.baseUrl) throw new Error("the host did not report a gateway URL");
	} catch (error) {
		session.endHandoff();
		return {
			ok: false,
			error: `Cannot hand off the session to a background host: ${errorText(error)}`,
			stage: "host",
			rolledBack: true,
		};
	}
	const client = new BackendClient(host.baseUrl, fetchImpl);
	const nonce = options.nonce ?? randomUUID();

	options.onStatus?.("Preparing session handoff…");
	try {
		await client.prepareAdopt({
			nonce,
			sessionFile: adoptFile,
			sessionId: conversationId,
			segmentId: adoptIdentity.id,
			conversationId,
			cwd,
			size: adoptStat.size,
			mtimeMs: adoptStat.mtimeMs,
		});
	} catch (error) {
		session.endHandoff();
		const reasons = backendErrorReasons(error);
		return {
			ok: false,
			error: `The background host refused the handoff: ${errorText(error)}`,
			stage: "prepare",
			rolledBack: true,
			...(reasons.length > 0 ? { reasons } : {}),
		};
	}

	options.onStatus?.("Suspending local session…");
	let stamp: SessionHandoffStamp;
	try {
		stamp = await manager.suspendForHandoff();
	} catch (error) {
		session.endHandoff();
		return {
			ok: false,
			error: `Could not suspend the local session for handoff: ${errorText(error)}`,
			stage: "suspend",
			rolledBack: true,
		};
	}

	options.onStatus?.("Committing session handoff…");
	let committed: BackendAdoptResult;
	try {
		committed = await client.commitAdopt({
			nonce,
			sessionFile: adoptFile,
			sessionId: conversationId,
			size: adoptStat.size,
			mtimeMs: adoptStat.mtimeMs,
		});
	} catch (error) {
		const reasons = backendErrorReasons(error);
		return rollbackLocal(
			session,
			stamp,
			`The background host could not adopt the session: ${errorText(error)}`,
			"commit",
			reasons,
		);
	}

	options.onStatus?.("Confirming the session is live…");
	const confirmDeadline = now() + (options.confirmTimeoutMs ?? 5_000);
	let liveConfirmed = false;
	for (;;) {
		try {
			const { sessions } = await client.listLiveSessions();
			if (
				sessions.some(live =>
					matchesLive(live, {
						sessionId: committed.sessionId,
						segmentId: committed.segmentId,
						sessionFile: committed.sessionFile || adoptFile,
					}),
				)
			) {
				liveConfirmed = true;
				break;
			}
		} catch {
			// Transient probe failure; retry until deadline.
		}
		if (now() >= confirmDeadline) break;
		await sleep(100);
	}
	if (!liveConfirmed) {
		// The commit response said the wrapper started, but the host did not
		// report it live. Terminate the backend copy so the local session can
		// reclaim its lease; if even rollback cannot confirm ownership, freeze
		// local writes and leave both sides to the operator.
		let terminateError: string | undefined;
		try {
			await client.terminateSession(committed.sessionId);
		} catch (error) {
			terminateError = errorText(error);
		}
		const rolledBack = session.sessionManager.resumeAfterFailedHandoff(stamp);
		if (rolledBack) session.endHandoff();
		const detail = terminateError
			? ` (terminating the unconfirmed backend session also failed: ${terminateError})`
			: "";
		return {
			ok: false,
			error: rolledBack
				? `The backend did not confirm the handed-off session is live; restored the local session.${detail}`
				: `The backend did not confirm the handed-off session is live, and the local session could not be reclaimed; local writes remain frozen.${detail}`,
			stage: "confirm",
			rolledBack,
		};
	}

	options.onStatus?.("Closing local session…");
	let warning: string | undefined;
	try {
		// Seal before dispose so the local exit record and any late handler
		// cannot append next to the backend-owned transcript.
		manager.seal();
		await session.dispose();
	} catch (error) {
		warning = `Local session teardown reported: ${errorText(error)}`;
	}
	return {
		ok: true,
		sessionId: committed.sessionId,
		segmentId: committed.segmentId ?? adoptIdentity.id,
		conversationId: committed.conversationId ?? conversationId,
		sessionFile: committed.sessionFile || adoptFile,
		cwd: committed.cwd || cwd,
		baseUrl: host.baseUrl,
		...(host.identity === undefined ? {} : { identity: host.identity }),
		...(warning === undefined ? {} : { warning }),
	};
}

export interface PromotionHostResolutionOptions {
	cwd: string;
	/** Explicit user action (`/quit`) may start the background host when none runs. */
	ensureHost?: (options: { cwd: string; channels?: boolean; recover?: boolean }) => Promise<{
		webUrl?: string;
		gatewayUrl?: string | null;
		identity?: ServeIdentity;
	}>;
	discoverAll?: typeof discoverBackends;
	probe?: typeof probeServeIdentity;
	env?: Record<string, string | undefined>;
	registryFile?: string;
	timeoutMs?: number;
	fetchImpl?: typeof fetch;
}

/**
 * Find the backend that `/quit` promotes into: reuse the single healthy
 * same-version host when one runs, otherwise explicitly ensure/start one.
 * Multiple same-version hosts are ambiguous and refused rather than guessed.
 */
export async function resolvePromotionHost(options: PromotionHostResolutionOptions): Promise<PromoteHostTarget> {
	const discoverAll = options.discoverAll ?? discoverBackends;
	const targets = (
		await discoverAll({
			env: options.env ?? process.env,
			registryFile: options.registryFile,
			timeoutMs: options.timeoutMs,
			fetchImpl: options.fetchImpl,
		})
	).filter(target => target.identity.version === VERSION);
	if (targets.length === 1) {
		return { baseUrl: targets[0]!.baseUrl, identity: targets[0]!.identity };
	}
	if (targets.length > 1) {
		throw new Error(
			`${targets.length} Zeta hosts are running:\n` +
				targets
					.map(
						target =>
							`  - pid ${target.identity.pid} v${target.identity.version} at ${
								target.identity.gatewayUrl ?? target.baseUrl
							}`,
					)
					.join("\n") +
				"\nClose the extra hosts before /quit hands this session off.",
		);
	}
	if (!options.ensureHost) {
		throw new Error("No running Zeta host is available and host startup is disabled for this launch.");
	}
	const ensured = await options.ensureHost({ cwd: options.cwd, channels: false, recover: true });
	const baseUrl = (ensured.gatewayUrl ?? ensured.webUrl ?? "").trim();
	if (!baseUrl) throw new Error("The Zeta host did not report a gateway URL.");
	const probe = options.probe ?? probeServeIdentity;
	let identity = ensured.identity;
	if (!identity) identity = (await probe(baseUrl, { fetchImpl: options.fetchImpl, timeoutMs: 2_000 })) ?? undefined;
	if (identity && identity.version !== VERSION) {
		throw new Error(`The Zeta host runs version ${identity.version}; this CLI is ${VERSION}.`);
	}
	return identity ? { baseUrl, identity } : { baseUrl };
}
