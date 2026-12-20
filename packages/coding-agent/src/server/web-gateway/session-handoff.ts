/**
 * Ownership handoff and mode-migration service for the web gateway.
 *
 * Three cooperating flows, all keeping one writer per session:
 *
 * - `GET /api/sessions/live` — cheap live session list for startup owner
 *   resolution (no disk scan, canonical/segment ids and attached client count).
 * - `POST /api/sessions/adopt` + `/adopt/commit` — a standalone process hands
 *   its session file to this backend. Prepare reserves a nonce (TTL) after
 *   validating the file/header/cwd and that no live wrapper owns it; commit
 *   starts the wrapper fail-closed, so a lease race surfaces as 409.
 * - `POST /api/sessions/:id/handoff/local` (+ `/commit`, `/cancel`) — a local
 *   attached client demotes a backend-owned session back to standalone
 *   ownership. Prepare waits for idle while rejecting new prompts, flushes and
 *   materializes the file; commit destroys the wrapper and confirms the
 *   ownership lease was released before the client reclaims it.
 * - `POST /api/sessions/:id/terminate` — abort/destroy a live wrapper for
 *   `/exit`, keeping the transcript and artifact files.
 *
 * Adopt and local-handoff routes are loopback-only in `web-gateway.ts`; they
 * transfer ownership of files on this machine and are never remote operations.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { readSessionHeaderIdentitySync } from "../../session/session-header-id";
import { isSessionLeaseHeld } from "../../session/session-storage";
import { logger, toError } from "@linxiraos/pi-utils";
import {
	type AgentSessionWrapper,
	type LiveRpcSessionInfo,
	SessionDeletedError,
	SessionOwnedElsewhereError,
	getRpcSession,
	listLiveRpcSessions,
	sessions,
	startRpcSession,
} from "./agents";
import { isGatewayDraining } from "./draining";
import { resolveSessionAliases, resolveSessionIdByPath, resolveSessionPath } from "./sessions";

const ADOPT_RESERVATION_TTL_MS = 60_000;
const ADOPT_COMMITTED_TTL_MS = 60_000;
const HANDOFF_RESERVATION_TTL_MS = 30_000;
const HANDOFF_COMMITTED_TTL_MS = 60_000;
const DEFAULT_HANDOFF_WAIT_MS = 5_000;
const MAX_HANDOFF_WAIT_MS = 60_000;

function json(data: unknown, status = 200, headers?: Record<string, string>): Response {
	return Response.json(data, { status, headers });
}

function nonceOf(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	if (trimmed.length < 8 || trimmed.length > 128) return undefined;
	return /^[A-Za-z0-9_-]+$/.test(trimmed) ? trimmed : undefined;
}

function finiteNumber(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function normalizeFileKey(filePath: string): string {
	const resolved = path.resolve(filePath).replace(/\\/g, "/");
	return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function validateCwd(value: unknown): { cwd: string } | { error: string } {
	if (typeof value !== "string" || value.trim().length === 0) {
		return { error: "cwd is required and must be an existing directory" };
	}
	const cwd = path.resolve(value);
	try {
		if (!fs.statSync(cwd).isDirectory()) return { error: `cwd is not a directory: ${cwd}` };
	} catch {
		return { error: `cwd does not exist: ${cwd}` };
	}
	return { cwd };
}

async function findLiveWrapper(sessionId: string): Promise<AgentSessionWrapper | undefined> {
	const direct = getRpcSession(sessionId);
	if (direct?.isAlive()) return direct;
	for (const wrapper of sessions.values()) {
		if (wrapper.isAlive() && wrapper.realSessionId === sessionId) return wrapper;
	}
	try {
		const filePath = await resolveSessionPath(sessionId);
		if (!filePath) return undefined;
		const wanted = normalizeFileKey(filePath);
		for (const wrapper of sessions.values()) {
			if (!wrapper.isAlive()) continue;
			const liveFile = wrapper.getSession().sessionManager.getSessionFile() ?? wrapper.sessionFile;
			if (liveFile && normalizeFileKey(liveFile) === wanted) return wrapper;
		}
		const canonical = (await resolveSessionIdByPath(filePath)) ?? sessionId;
		const byCanonical = getRpcSession(canonical);
		if (byCanonical?.isAlive()) return byCanonical;
		for (const alias of await resolveSessionAliases(sessionId, filePath, canonical)) {
			const candidate = sessions.get(alias);
			if (candidate?.isAlive()) return candidate;
		}
	} catch {
		// Alias resolution is a fallback; a miss just means "no live wrapper".
	}
	return undefined;
}

function liveWrapperForIdentity(canonicalId: string, sessionFile: string): AgentSessionWrapper | undefined {
	const fileKey = normalizeFileKey(sessionFile);
	for (const wrapper of sessions.values()) {
		if (!wrapper.isAlive()) continue;
		if (wrapper.realSessionId === canonicalId) return wrapper;
		const liveFile = wrapper.getSession().sessionManager.getSessionFile() ?? wrapper.sessionFile;
		if (liveFile && normalizeFileKey(liveFile) === fileKey) return wrapper;
	}
	return undefined;
}

// ---------------------------------------------------------------------------
// Live listing
// ---------------------------------------------------------------------------

export interface LiveSessionsResponse {
	sessions: LiveRpcSessionInfo[];
	draining: boolean;
}

export function handleLiveSessionsGet(): Response {
	return json({ sessions: listLiveRpcSessions(), draining: isGatewayDraining() } satisfies LiveSessionsResponse, 200, {
		"cache-control": "no-store",
	});
}

// ---------------------------------------------------------------------------
// Adopt (standalone -> backend)
// ---------------------------------------------------------------------------

interface AdoptReservation {
	nonce: string;
	sessionId: string;
	segmentId: string;
	sessionFile: string;
	cwd: string;
	size: number;
	mtimeMs: number;
	expiresAt: number;
	timer: NodeJS.Timeout;
}

interface AdoptResult {
	ok: true;
	nonce: string;
	sessionId: string;
	segmentId: string;
	conversationId: string;
	sessionFile: string;
	cwd: string;
	size: number;
	mtimeMs: number;
	live: boolean;
}

const adoptReservations = new Map<string, AdoptReservation>();
const adoptCommitted = new Map<string, { result: AdoptResult; expiresAt: number; timer: NodeJS.Timeout }>();

function releaseAdoptReservation(nonce: string): void {
	const reservation = adoptReservations.get(nonce);
	if (!reservation) return;
	adoptReservations.delete(nonce);
	clearTimeout(reservation.timer);
}

function releaseExpiredAdoptReservations(now: number): void {
	for (const [nonce, reservation] of adoptReservations) {
		if (reservation.expiresAt <= now) releaseAdoptReservation(nonce);
	}
}

function adoptReservationForResponse(reservation: AdoptReservation): AdoptResult {
	return {
		ok: true,
		nonce: reservation.nonce,
		sessionId: reservation.sessionId,
		segmentId: reservation.segmentId,
		conversationId: reservation.sessionId,
		sessionFile: reservation.sessionFile,
		cwd: reservation.cwd,
		size: reservation.size,
		mtimeMs: reservation.mtimeMs,
		live: false,
	};
}

function adoptConflict(sessionId: string, sessionFile: string): AdoptReservation | undefined {
	for (const reservation of adoptReservations.values()) {
		if (reservation.sessionId === sessionId) return reservation;
		if (normalizeFileKey(reservation.sessionFile) === normalizeFileKey(sessionFile)) return reservation;
	}
	return undefined;
}

function validateAdoptFile(body: Record<string, unknown>):
	| {
			sessionFile: string;
			canonicalId: string;
			segmentId: string;
			cwd: string;
			size: number;
			mtimeMs: number;
	  }
	| { response: Response } {
	if (typeof body.sessionFile !== "string" || body.sessionFile.trim().length === 0) {
		return { response: json({ error: "sessionFile is required" }, 400) };
	}
	const sessionFile = path.resolve(body.sessionFile);
	let stat: fs.Stats;
	try {
		stat = fs.statSync(sessionFile);
	} catch {
		return {
			response: json({ error: `Session file not found: ${sessionFile}`, code: "session-file-not-found" }, 404),
		};
	}
	if (!stat.isFile()) {
		return { response: json({ error: `Session path is not a file: ${sessionFile}` }, 400) };
	}
	const identity = readSessionHeaderIdentitySync(sessionFile);
	if (!identity) {
		return {
			response: json(
				{ error: `Session file has no valid session header: ${sessionFile}`, code: "invalid-session-file" },
				400,
			),
		};
	}
	const canonicalId = identity.conversationId ?? identity.id;
	if (body.sessionId !== undefined) {
		if (typeof body.sessionId !== "string" || (body.sessionId !== canonicalId && body.sessionId !== identity.id)) {
			return {
				response: json(
					{ error: "sessionId does not match the session file header", code: "session-identity-mismatch" },
					409,
				),
			};
		}
	}
	if (body.conversationId !== undefined) {
		if (typeof body.conversationId !== "string" || body.conversationId !== canonicalId) {
			return {
				response: json(
					{ error: "conversationId does not match the session file header", code: "session-identity-mismatch" },
					409,
				),
			};
		}
	}
	if (body.segmentId !== undefined) {
		if (typeof body.segmentId !== "string" || body.segmentId !== identity.id) {
			return {
				response: json(
					{ error: "segmentId does not match the session file header", code: "session-identity-mismatch" },
					409,
				),
			};
		}
	}
	const cwdResult = validateCwd(body.cwd);
	if ("error" in cwdResult) return { response: json({ error: cwdResult.error, code: "invalid-cwd" }, 400) };
	if (body.size !== undefined) {
		const size = finiteNumber(body.size);
		if (size === undefined || size !== stat.size) {
			return {
				response: json(
					{ error: "Session file size changed since it was suspended", code: "session-file-changed" },
					409,
				),
			};
		}
	}
	if (body.mtimeMs !== undefined) {
		const mtimeMs = finiteNumber(body.mtimeMs);
		if (mtimeMs === undefined || mtimeMs !== stat.mtimeMs) {
			return {
				response: json({ error: "Session file changed since it was suspended", code: "session-file-changed" }, 409),
			};
		}
	}
	return {
		sessionFile,
		canonicalId,
		segmentId: identity.id,
		cwd: cwdResult.cwd,
		size: stat.size,
		mtimeMs: stat.mtimeMs,
	};
}

export async function handleSessionAdopt(req: Request): Promise<Response> {
	if (isGatewayDraining()) {
		return json({ error: "backend is draining; no sessions can be adopted", code: "draining" }, 503);
	}
	const raw = (await req.json().catch(() => null)) as unknown;
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return json({ error: "invalid adopt request" }, 400);
	const body = raw as Record<string, unknown>;
	const nonce = nonceOf(body.nonce);
	if (!nonce) return json({ error: "nonce is required" }, 400);
	const now = Date.now();
	releaseExpiredAdoptReservations(now);

	const committed = adoptCommitted.get(nonce);
	if (committed) {
		if (committed.expiresAt > now) return json(committed.result);
		adoptCommitted.delete(nonce);
		clearTimeout(committed.timer);
	}
	const existing = adoptReservations.get(nonce);
	if (existing && existing.expiresAt > now) {
		const validated = validateAdoptFile(body);
		if ("response" in validated) return validated.response;
		if (
			validated.canonicalId === existing.sessionId &&
			normalizeFileKey(validated.sessionFile) === normalizeFileKey(existing.sessionFile)
		) {
			return json(adoptReservationForResponse(existing));
		}
		return json({ error: "nonce was already used for a different session", code: "nonce-conflict" }, 409);
	}

	const validated = validateAdoptFile(body);
	if ("response" in validated) return validated.response;
	if (isGatewayDraining()) {
		return json({ error: "backend is draining; no sessions can be adopted", code: "draining" }, 503);
	}
	const existingLive = liveWrapperForIdentity(validated.canonicalId, validated.sessionFile);
	if (existingLive) {
		return json(
			{
				error: `Session ${validated.canonicalId} is already live in this backend`,
				code: "session-already-live",
				sessionId: existingLive.realSessionId,
				sessionFile: existingLive.sessionFile,
			},
			409,
		);
	}
	const conflict = adoptConflict(validated.canonicalId, validated.sessionFile);
	if (conflict) {
		return json(
			{
				error: `Session ${validated.canonicalId} already has a pending adoption reservation`,
				code: "adoption-in-progress",
				nonce: conflict.nonce,
			},
			409,
		);
	}
	const timer = setTimeout(() => {
		const current = adoptReservations.get(nonce);
		if (current?.timer === timer) adoptReservations.delete(nonce);
	}, ADOPT_RESERVATION_TTL_MS);
	timer.unref?.();
	const reservation: AdoptReservation = {
		nonce,
		sessionId: validated.canonicalId,
		segmentId: validated.segmentId,
		sessionFile: validated.sessionFile,
		cwd: validated.cwd,
		size: validated.size,
		mtimeMs: validated.mtimeMs,
		expiresAt: now + ADOPT_RESERVATION_TTL_MS,
		timer,
	};
	adoptReservations.set(nonce, reservation);
	return json(adoptReservationForResponse(reservation));
}

export async function handleSessionAdoptCommit(req: Request): Promise<Response> {
	if (isGatewayDraining()) {
		return json({ error: "backend is draining; sessions cannot be adopted", code: "draining" }, 503);
	}
	const raw = (await req.json().catch(() => null)) as unknown;
	if (!raw || typeof raw !== "object" || Array.isArray(raw))
		return json({ error: "invalid adopt commit request" }, 400);
	const body = raw as Record<string, unknown>;
	const nonce = nonceOf(body.nonce);
	if (!nonce) return json({ error: "nonce is required" }, 400);
	const now = Date.now();
	releaseExpiredAdoptReservations(now);
	const committed = adoptCommitted.get(nonce);
	if (committed) {
		if (committed.expiresAt > now) return json(committed.result);
		adoptCommitted.delete(nonce);
		clearTimeout(committed.timer);
	}
	const reservation = adoptReservations.get(nonce);
	if (!reservation || reservation.expiresAt <= now) {
		releaseAdoptReservation(nonce);
		return json({ error: "Adoption reservation not found or expired", code: "adopt-not-prepared" }, 409);
	}
	if (
		typeof body.sessionFile === "string" &&
		normalizeFileKey(body.sessionFile) !== normalizeFileKey(reservation.sessionFile)
	) {
		return json({ error: "sessionFile does not match the adoption reservation", code: "nonce-conflict" }, 409);
	}
	if (
		typeof body.sessionId === "string" &&
		body.sessionId !== reservation.sessionId &&
		body.sessionId !== reservation.segmentId
	) {
		return json({ error: "sessionId does not match the adoption reservation", code: "nonce-conflict" }, 409);
	}
	if (body.size !== undefined && finiteNumber(body.size) !== reservation.size) {
		releaseAdoptReservation(reservation.nonce);
		return json({ error: "Session file size changed since preparation", code: "session-file-changed" }, 409);
	}
	if (body.mtimeMs !== undefined && finiteNumber(body.mtimeMs) !== reservation.mtimeMs) {
		releaseAdoptReservation(reservation.nonce);
		return json({ error: "Session file changed since preparation", code: "session-file-changed" }, 409);
	}
	// Re-validate the file right before starting the wrapper: the standalone
	// process released its lease, so any change here is another writer (or a
	// concurrent commit) and must fail closed.
	const validated = validateAdoptFile({
		sessionFile: reservation.sessionFile,
		sessionId: reservation.sessionId,
		segmentId: reservation.segmentId,
		cwd: reservation.cwd,
		size: reservation.size,
		mtimeMs: reservation.mtimeMs,
	});
	if ("response" in validated) {
		releaseAdoptReservation(reservation.nonce);
		return validated.response;
	}
	if (
		validated.canonicalId !== reservation.sessionId ||
		validated.segmentId !== reservation.segmentId ||
		normalizeFileKey(validated.sessionFile) !== normalizeFileKey(reservation.sessionFile) ||
		validated.size !== reservation.size ||
		validated.mtimeMs !== reservation.mtimeMs
	) {
		releaseAdoptReservation(reservation.nonce);
		return json({ error: "Session file changed since adoption was prepared", code: "session-file-changed" }, 409);
	}
	if (isGatewayDraining()) {
		releaseAdoptReservation(reservation.nonce);
		return json({ error: "backend is draining; sessions cannot be adopted", code: "draining" }, 503);
	}
	let started: { session: AgentSessionWrapper; realSessionId: string };
	try {
		started = await startRpcSession(
			reservation.sessionId,
			reservation.sessionFile,
			reservation.cwd,
			undefined,
			undefined,
			"cli",
		);
	} catch (error) {
		releaseAdoptReservation(reservation.nonce);
		if (error instanceof SessionOwnedElsewhereError) {
			return json({ error: error.message, code: "session-owned-elsewhere" }, 409);
		}
		if (error instanceof SessionDeletedError) {
			return json({ error: error.message, code: "session-deleted" }, 409);
		}
		logger.error("web-gateway: adopt commit failed", {
			sessionId: reservation.sessionId,
			error: String(error),
		});
		return json(
			{
				error: `Could not start backend session: ${error instanceof Error ? error.message : String(error)}`,
				code: "adopt-start-failed",
			},
			500,
		);
	}
	const manager = started.session.getSession().sessionManager;
	const result: AdoptResult = {
		ok: true,
		nonce,
		sessionId: started.realSessionId,
		segmentId: manager.getSegmentId(),
		conversationId: manager.getSessionId(),
		sessionFile: manager.getSessionFile() ?? started.session.sessionFile ?? reservation.sessionFile,
		cwd: manager.getCwd() ?? reservation.cwd,
		size: reservation.size,
		mtimeMs: reservation.mtimeMs,
		live: true,
	};
	releaseAdoptReservation(reservation.nonce);
	rememberAdoptCommitted(nonce, result);
	return json(result);
}

function rememberAdoptCommitted(nonce: string, result: AdoptResult): void {
	const timer = setTimeout(() => {
		const entry = adoptCommitted.get(nonce);
		if (entry?.timer === timer) adoptCommitted.delete(nonce);
	}, ADOPT_COMMITTED_TTL_MS);
	timer.unref?.();
	adoptCommitted.set(nonce, { result, expiresAt: Date.now() + ADOPT_COMMITTED_TTL_MS, timer });
}

// ---------------------------------------------------------------------------
// Local handoff (backend -> standalone, `/local`)
// ---------------------------------------------------------------------------

interface HandoffReservation {
	nonce: string;
	sessionId: string;
	wrapper: AgentSessionWrapper;
	sessionFile: string;
	cwd: string;
	segmentId: string;
	conversationId: string;
	size: number;
	mtimeMs: number;
	expiresAt: number;
	timer: NodeJS.Timeout;
}

interface HandoffPreparedResult {
	ok: true;
	nonce: string;
	sessionId: string;
	sessionFile: string;
	cwd: string;
	segmentId: string;
	conversationId: string;
	size: number;
	mtimeMs: number;
	idle: boolean;
}

interface HandoffCommittedResult {
	ok: true;
	nonce: string;
	terminated: true;
	sessionId: string;
	sessionFile: string;
	cwd: string;
	segmentId: string;
	conversationId: string;
}

const handoffReservationsBySession = new Map<string, HandoffReservation>();
const handoffReservationsByNonce = new Map<string, HandoffReservation>();
const handoffCommitted = new Map<
	string,
	{ result: HandoffCommittedResult; expiresAt: number; timer: NodeJS.Timeout }
>();

function releaseHandoffReservation(reservation: HandoffReservation, restoreInput: boolean): void {
	if (handoffReservationsByNonce.get(reservation.nonce) === reservation) {
		handoffReservationsByNonce.delete(reservation.nonce);
	}
	if (handoffReservationsBySession.get(reservation.sessionId) === reservation) {
		handoffReservationsBySession.delete(reservation.sessionId);
	}
	clearTimeout(reservation.timer);
	if (restoreInput) reservation.wrapper.releaseHandoffNonce(reservation.nonce);
}

function prepareResultOf(reservation: HandoffReservation): HandoffPreparedResult {
	return {
		ok: true,
		nonce: reservation.nonce,
		sessionId: reservation.sessionId,
		sessionFile: reservation.sessionFile,
		cwd: reservation.cwd,
		segmentId: reservation.segmentId,
		conversationId: reservation.conversationId,
		size: reservation.size,
		mtimeMs: reservation.mtimeMs,
		idle: true,
	};
}

function handoffCommittedFor(nonce: string): HandoffCommittedResult | undefined {
	const entry = handoffCommitted.get(nonce);
	if (!entry) return undefined;
	if (entry.expiresAt > Date.now()) return entry.result;
	handoffCommitted.delete(nonce);
	clearTimeout(entry.timer);
	return undefined;
}

function rememberHandoffCommitted(nonce: string, result: HandoffCommittedResult): void {
	const timer = setTimeout(() => {
		const entry = handoffCommitted.get(nonce);
		if (entry?.timer === timer) handoffCommitted.delete(nonce);
	}, HANDOFF_COMMITTED_TTL_MS);
	timer.unref?.();
	handoffCommitted.set(nonce, { result, expiresAt: Date.now() + HANDOFF_COMMITTED_TTL_MS, timer });
}

export async function handleLocalHandoffPrepare(req: Request, sessionId: string): Promise<Response> {
	const raw = (await req.json().catch(() => null)) as unknown;
	const body = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
	const nonce = nonceOf(body.nonce);
	if (!nonce) return json({ error: "nonce is required" }, 400);
	const committed = handoffCommittedFor(nonce);
	if (committed) {
		if (committed.sessionId === sessionId) return json(committed);
		return json({ error: "nonce was already used for a different session", code: "nonce-conflict" }, 409);
	}
	const existingByNonce = handoffReservationsByNonce.get(nonce);
	if (existingByNonce) {
		if (existingByNonce.sessionId === sessionId) return json(prepareResultOf(existingByNonce));
		return json({ error: "nonce was already used for a different session", code: "nonce-conflict" }, 409);
	}
	const wrapper = await findLiveWrapper(sessionId);
	if (!wrapper?.isAlive()) {
		return json({ error: `Session ${sessionId} is not live in this backend`, code: "session-not-live" }, 404);
	}
	const existing = handoffReservationsBySession.get(wrapper.realSessionId);
	if (existing) {
		if (existing.nonce === nonce) return json(prepareResultOf(existing));
		return json(
			{
				error: `Session ${wrapper.realSessionId} already has a pending local handoff`,
				code: "handoff-in-progress",
				nonce: existing.nonce,
			},
			409,
		);
	}
	const attachedClients = wrapper.attachedClientCount();
	if (attachedClients > 1) {
		return json(
			{
				error: `Session ${wrapper.realSessionId} has ${attachedClients} attached clients; close the others before /standalone.`,
				code: "session-multiple-clients",
				attachedClients,
			},
			409,
		);
	}
	if (!wrapper.setHandoffNonce(nonce)) {
		return json({ error: "Session already has a pending local handoff", code: "handoff-in-progress" }, 409);
	}
	const timeoutMs = Math.min(
		MAX_HANDOFF_WAIT_MS,
		Math.max(0, finiteNumber(body.timeoutMs) ?? DEFAULT_HANDOFF_WAIT_MS),
	);
	const inner = wrapper.getSession();
	try {
		const boundary = await inner.beginHandoff({ wait: true, timeoutMs });
		if (!boundary.ok) {
			wrapper.releaseHandoffNonce(nonce);
			return json(
				{
					error: `Session ${wrapper.realSessionId} is busy; finish or cancel current work before moving it local.`,
					code: "session-busy",
					reasons: boundary.reasons,
				},
				409,
			);
		}
		const reasons = wrapper.handoffIdleReasons();
		if (reasons.length > 0) {
			wrapper.releaseHandoffNonce(nonce);
			return json(
				{
					error: `Session ${wrapper.realSessionId} is busy; finish or cancel current work before moving it local.`,
					code: "session-busy",
					reasons,
				},
				409,
			);
		}
		const manager = inner.sessionManager;
		await manager.ensureOnDisk();
		await wrapper.flushToDisk();
		const file = manager.getSessionFile();
		if (!file) throw new Error("Session has no file path");
		const stat = fs.statSync(file);
		if (!stat.isFile()) throw new Error(`Session path is not a file: ${file}`);
		const identity = readSessionHeaderIdentitySync(file);
		if (!identity) throw new Error(`Session file has no valid header: ${file}`);
		const reservation: HandoffReservation = {
			nonce,
			sessionId: wrapper.realSessionId,
			wrapper,
			sessionFile: path.resolve(file),
			cwd: path.resolve(manager.getCwd()),
			segmentId: identity.id,
			conversationId: identity.conversationId ?? identity.id,
			size: stat.size,
			mtimeMs: stat.mtimeMs,
			expiresAt: Date.now() + HANDOFF_RESERVATION_TTL_MS,
			timer: setTimeout(() => {
				const current = handoffReservationsByNonce.get(nonce);
				if (current) releaseHandoffReservation(current, true);
			}, HANDOFF_RESERVATION_TTL_MS),
		};
		reservation.timer.unref?.();
		handoffReservationsByNonce.set(nonce, reservation);
		handoffReservationsBySession.set(wrapper.realSessionId, reservation);
		return json(prepareResultOf(reservation));
	} catch (error) {
		wrapper.releaseHandoffNonce(nonce);
		const typed = toError(error);
		logger.error("web-gateway: local handoff prepare failed", {
			sessionId: wrapper.realSessionId,
			error: typed.message,
		});
		return json(
			{
				error: `Could not prepare session for local handoff: ${typed.message}`,
				code: "handoff-prepare-failed",
			},
			500,
		);
	}
}

export async function handleLocalHandoffCommit(req: Request, sessionId: string): Promise<Response> {
	const raw = (await req.json().catch(() => null)) as unknown;
	const body = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
	const nonce = nonceOf(body.nonce);
	if (!nonce) return json({ error: "nonce is required" }, 400);
	const committed = handoffCommittedFor(nonce);
	if (committed) {
		if (committed.sessionId === sessionId) return json(committed);
		return json({ error: "nonce was already used for a different session", code: "nonce-conflict" }, 409);
	}
	const reservation = handoffReservationsByNonce.get(nonce);
	if (!reservation) {
		return json({ error: "Local handoff reservation not found or expired", code: "handoff-not-prepared" }, 409);
	}
	if (reservation.sessionId !== sessionId) {
		const requested = await findLiveWrapper(sessionId);
		if (!requested || requested !== reservation.wrapper) {
			return json({ error: "nonce does not match this session", code: "nonce-conflict" }, 409);
		}
	}
	const wrapper = reservation.wrapper;
	if (!wrapper.isAlive()) {
		releaseHandoffReservation(reservation, false);
		const lease = isSessionLeaseHeld(reservation.segmentId);
		if (lease === false) {
			const result: HandoffCommittedResult = {
				ok: true,
				nonce,
				terminated: true,
				sessionId: reservation.sessionId,
				sessionFile: reservation.sessionFile,
				cwd: reservation.cwd,
				segmentId: reservation.segmentId,
				conversationId: reservation.conversationId,
			};
			rememberHandoffCommitted(nonce, result);
			return json(result);
		}
		return json(
			{
				error: "Session is no longer live and its ownership lease could not be confirmed released",
				code: "lease-not-released",
			},
			409,
		);
	}
	const reasons = wrapper.handoffIdleReasons();
	if (reasons.length > 0) {
		releaseHandoffReservation(reservation, true);
		return json(
			{
				error: `Session ${wrapper.realSessionId} is busy; finish or cancel current work before moving it local.`,
				code: "session-busy",
				reasons,
			},
			409,
		);
	}
	const inner = wrapper.getSession();
	const manager = inner.sessionManager;
	try {
		await manager.ensureOnDisk();
		await wrapper.flushToDisk();
	} catch (error) {
		releaseHandoffReservation(reservation, true);
		return json(
			{
				error: `Could not flush session before local handoff: ${toError(error).message}`,
				code: "handoff-flush-failed",
			},
			500,
		);
	}
	const file = manager.getSessionFile();
	if (!file) {
		releaseHandoffReservation(reservation, true);
		return json({ error: "Session has no file path", code: "handoff-flush-failed" }, 500);
	}
	const identity = readSessionHeaderIdentitySync(file);
	const canonicalSessionId = wrapper.realSessionId;
	const cwd = path.resolve(manager.getCwd());
	const segmentId = identity?.id ?? manager.getSegmentId();
	const conversationId = identity?.conversationId ?? manager.getSessionId();
	// Destroying the wrapper disposes the inner session, which seals the
	// manager, flushes its final state and releases the ownership lease.
	releaseHandoffReservation(reservation, false);
	let destroyError: unknown;
	try {
		await wrapper.destroy();
	} catch (error) {
		destroyError = error;
	}
	const lease = isSessionLeaseHeld(segmentId);
	if (destroyError) {
		return json(
			{
				error: `Session teardown failed during local handoff: ${toError(destroyError).message}`,
				code: "handoff-destroy-failed",
				leaseReleased: lease === false,
			},
			500,
		);
	}
	if (lease !== false) {
		return json(
			{
				error:
					lease === true
						? "Session ownership lease is still held after destroying the live wrapper."
						: "Could not confirm the session ownership lease was released.",
				code: "lease-not-released",
			},
			500,
		);
	}
	const result: HandoffCommittedResult = {
		ok: true,
		nonce,
		terminated: true,
		sessionId: canonicalSessionId,
		sessionFile: path.resolve(file),
		cwd,
		segmentId,
		conversationId,
	};
	rememberHandoffCommitted(nonce, result);
	return json(result);
}

export async function handleLocalHandoffCancel(req: Request, sessionId: string): Promise<Response> {
	const raw = (await req.json().catch(() => null)) as unknown;
	const body = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
	const nonce = nonceOf(body.nonce);
	if (!nonce) return json({ error: "nonce is required" }, 400);
	const reservation = handoffReservationsByNonce.get(nonce);
	if (!reservation) return json({ ok: true, cancelled: false });
	if (reservation.sessionId !== sessionId && reservation.wrapper.realSessionId !== sessionId) {
		return json({ error: "nonce does not match this session", code: "nonce-conflict" }, 409);
	}
	releaseHandoffReservation(reservation, true);
	return json({ ok: true, cancelled: true });
}

// ---------------------------------------------------------------------------
// Terminate (`/exit` while attached)
// ---------------------------------------------------------------------------

export async function handleSessionTerminate(sessionId: string): Promise<Response> {
	const wrapper = await findLiveWrapper(sessionId);
	if (!wrapper?.isAlive()) {
		return json({ ok: true, terminated: false, live: false, sessionId });
	}
	const canonicalSessionId = wrapper.realSessionId;
	const manager = wrapper.getSession().sessionManager;
	const sessionFile = manager.getSessionFile() ?? wrapper.sessionFile;
	const cwd = manager.getCwd();
	const segmentId = manager.getSegmentId();
	for (const [nonce, reservation] of handoffReservationsByNonce) {
		if (reservation.wrapper !== wrapper) continue;
		releaseHandoffReservation(reservation, false);
		const committed = handoffCommitted.get(nonce);
		if (committed) {
			handoffCommitted.delete(nonce);
			clearTimeout(committed.timer);
		}
	}
	try {
		await wrapper.destroy();
	} catch (error) {
		logger.error("web-gateway: session terminate failed", {
			sessionId: canonicalSessionId,
			error: String(error),
		});
		return json(
			{
				error: `Failed to terminate session: ${toError(error).message}`,
				code: "terminate-failed",
			},
			500,
		);
	}
	return json({
		ok: true,
		terminated: true,
		live: false,
		sessionId: canonicalSessionId,
		sessionFile: sessionFile ?? null,
		cwd,
		segmentId,
	});
}

/** Test-only reset of reservation state between cases in one process. */
export function __resetSessionHandoffStateForTests(): void {
	for (const reservation of adoptReservations.values()) clearTimeout(reservation.timer);
	adoptReservations.clear();
	for (const committed of adoptCommitted.values()) clearTimeout(committed.timer);
	adoptCommitted.clear();
	for (const reservation of handoffReservationsByNonce.values()) {
		clearTimeout(reservation.timer);
		reservation.wrapper.releaseHandoffNonce(reservation.nonce);
	}
	handoffReservationsByNonce.clear();
	handoffReservationsBySession.clear();
	for (const committed of handoffCommitted.values()) clearTimeout(committed.timer);
	handoffCommitted.clear();
}
