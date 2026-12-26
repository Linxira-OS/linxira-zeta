/**
 * `POST /api/sessions/ask` — ask a session that has no live process.
 *
 * The serve host activates the target transcript (or reuses its own live
 * wrapper), sends one provenance-stamped prompt, waits for that turn, returns
 * the final assistant text, and tears a temporary activation down again. The
 * target keeps its own copy of the prompt and answer; the asker's tool result
 * keeps the returned answer.
 *
 * Target selection is repo-scoped: an explicit `sessionId`, or a `cwd` plus
 * `which` ("latest", "oldest", or a zero-based past index). The caller's own
 * session is excluded so "latest" means the newest *other* session in that
 * repository. A busy target is refused rather than steered, and the route never
 * queues: when no serve can answer, the caller sees a failure, not a promise.
 */
import * as path from "node:path";
import { logger, resolveEquivalentPath } from "@linxiraos/pi-utils";
import {
	SessionDeletedError,
	SessionOwnedElsewhereError,
	startRpcSession,
	type AgentSessionWrapper as Wrapper,
} from "./agents";
import { listAllSessionsWeb, resolveGatewaySessionTarget } from "./sessions";
import type { SessionInfo } from "./types";

/** Default wait for the target turn; the tool and route can lower or raise it within bounds. */
export const SESSION_ASK_DEFAULT_TIMEOUT_MS = 120_000;
export const SESSION_ASK_MIN_TIMEOUT_MS = 1_000;
export const SESSION_ASK_MAX_TIMEOUT_MS = 10 * 60_000;

/** How a `cwd` selector picks among that repository's sessions. */
export type SessionAskWhich = "latest" | "oldest" | number;

/** Who asked, kept for provenance and for excluding the caller from "latest". */
export interface SessionAskRequester {
	sessionId?: string;
	cwd?: string;
	agentId?: string;
	/** Human/model-facing label for the asker; defaults to the agent id or session id. */
	label?: string;
}

export interface SessionAskRequest {
	/** Exact session id (canonical id or historical segment alias). */
	sessionId?: string;
	/** Repository or workspace directory; sessions under it are candidates. */
	cwd?: string;
	/** Which matching session: latest (default), oldest, or a zero-based past index. */
	which?: SessionAskWhich;
	message: string;
	requester?: SessionAskRequester;
	timeoutMs?: number;
	/** Keep a temporarily activated target running after the answer (default: shut it down). */
	keepAlive?: boolean;
}

export interface SessionAskTarget {
	sessionId: string;
	sessionFile: string;
	cwd: string;
	title?: string;
	modified: string;
}

export interface SessionAskResult {
	sessionId: string;
	sessionFile: string;
	cwd: string;
	title?: string;
	/** True when this request opened the transcript; false when it was already live. */
	activated: boolean;
	answer: string;
}

/** A machine-readable failure the HTTP route maps to a status. */
export class SessionAskError extends Error {
	readonly code: string;
	readonly status: number;
	constructor(code: string, status: number, message: string) {
		super(message);
		this.name = "SessionAskError";
		this.code = code;
		this.status = status;
	}
}

export class SessionAskNotFoundError extends SessionAskError {
	constructor(message: string) {
		super("session-not-found", 404, message);
		this.name = "SessionAskNotFoundError";
	}
}

export class SessionAskBusyError extends SessionAskError {
	constructor(message: string) {
		super("session-busy", 409, message);
		this.name = "SessionAskBusyError";
	}
}

export class SessionAskTimeoutError extends SessionAskError {
	constructor(message: string) {
		super("ask-timeout", 504, message);
		this.name = "SessionAskTimeoutError";
	}
}

export class SessionAskNoAnswerError extends SessionAskError {
	constructor(message: string) {
		super("ask-no-answer", 502, message);
		this.name = "SessionAskNoAnswerError";
	}
}

export class SessionAskAbortedError extends SessionAskError {
	constructor(message = "The ask was aborted before an answer arrived.") {
		super("ask-aborted", 503, message);
		this.name = "SessionAskAbortedError";
	}
}

/** One ask in flight per session: a conversation runs one turn at a time. */
const inFlightAsks = new Set<string>();

export interface SessionAskDelivery {
	target: SessionAskTarget;
	wrapper: Wrapper;
	/** True when this call opened the wrapper and therefore owns its shutdown. */
	activated: boolean;
}

/** Injectable seams: the route and tests share the same ask flow. */
export interface SessionAskDeps {
	resolveTarget(
		selector: { sessionId?: string; cwd?: string; which?: SessionAskWhich },
		excludeSessionId?: string,
	): Promise<SessionAskTarget | null>;
	startSession(target: SessionAskTarget): Promise<SessionAskDelivery>;
	isBusy(wrapper: Wrapper): boolean;
	/** Send one prompt and resolve with the turn's final assistant text. */
	prompt(wrapper: Wrapper, promptText: string, timeoutMs: number, signal?: AbortSignal): Promise<string>;
	dispose(wrapper: Wrapper): Promise<void>;
}

/** Same-directory comparison, with Windows case folding. */
function samePath(a: string, b: string): boolean {
	const left = process.platform === "win32" ? a.toLowerCase() : a;
	const right = process.platform === "win32" ? b.toLowerCase() : b;
	return left === right;
}

/** Whether `child` is `root` or sits below it (both already resolved). */
function pathWithin(child: string, root: string): boolean {
	if (samePath(child, root)) return true;
	const normalizedRoot = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
	const left = process.platform === "win32" ? child.toLowerCase() : child;
	const right = process.platform === "win32" ? normalizedRoot.toLowerCase() : normalizedRoot;
	return left.startsWith(right);
}

function targetFromInfo(info: SessionInfo): SessionAskTarget {
	return {
		sessionId: info.id,
		sessionFile: info.path,
		cwd: info.cwd,
		...(info.name ? { title: info.name } : {}),
		modified: info.modified,
	};
}

function sortNewestFirst(a: SessionInfo, b: SessionInfo): number {
	const byModified = b.modified.localeCompare(a.modified);
	if (byModified !== 0) return byModified;
	const byCreated = b.created.localeCompare(a.created);
	return byCreated !== 0 ? byCreated : a.id.localeCompare(b.id);
}

/** Whether a listed session belongs to `requested` (same repo, subdirectory, or parent workspace). */
function matchesRequestedProject(info: SessionInfo, requested: string): boolean {
	const roots = [info.projectRoot, info.cwd]
		.filter((candidate): candidate is string => typeof candidate === "string" && candidate.length > 0)
		.map(candidate => resolveEquivalentPath(candidate));
	return roots.some(root => pathWithin(requested, root) || pathWithin(root, requested));
}

/**
 * Resolve a selector against the shared session store. Explicit ids must be
 * listable (the listing is what keeps tombstoned/attach-replica files out).
 */
export async function resolveAskTarget(
	selector: { sessionId?: string; cwd?: string; which?: SessionAskWhich },
	excludeSessionId?: string,
	listSessions: () => Promise<SessionInfo[]> = listAllSessionsWeb,
): Promise<SessionAskTarget | null> {
	if (selector.sessionId) {
		const resolved = await resolveGatewaySessionTarget(selector.sessionId);
		if (!resolved) return null;
		const infos = await listSessions();
		const info = infos.find(
			candidate =>
				candidate.id === resolved.canonicalSessionId ||
				candidate.path === resolved.filePath ||
				resolved.ids.includes(candidate.id) ||
				samePath(candidate.path, resolved.filePath),
		);
		if (!info) return null;
		if (excludeSessionId !== undefined && (info.id === excludeSessionId || resolved.ids.includes(excludeSessionId))) {
			return null;
		}
		return targetFromInfo(info);
	}
	if (!selector.cwd) return null;
	const requested = resolveEquivalentPath(selector.cwd);
	const infos = (await listSessions())
		.filter(info => excludeSessionId === undefined || info.id !== excludeSessionId)
		.filter(info => matchesRequestedProject(info, requested))
		.sort(sortNewestFirst);
	const which = selector.which ?? "latest";
	let index: number;
	if (which === "latest") index = 0;
	else if (which === "oldest") index = infos.length - 1;
	else index = which;
	const info = infos[index];
	return info ? targetFromInfo(info) : null;
}

/** Prompt envelope: the target model learns who asked and that the answer is returned. */
export function composeAskPrompt(request: SessionAskRequest, target: SessionAskTarget): string {
	const requester = request.requester;
	const from =
		requester?.label?.trim() || requester?.agentId?.trim() || requester?.sessionId?.trim() || "another Zeta session";
	const lines = [
		"[Cross-session ask]",
		`From: ${from}${requester?.sessionId ? ` (session ${requester.sessionId})` : ""}`,
		...(requester?.cwd ? [`Requester workspace: ${requester.cwd}`] : []),
		`To: ${target.title?.trim() || target.sessionId} (session ${target.sessionId})`,
		"This message was delivered by another Zeta session through zetacode serve. Its final assistant reply is returned to that asker; this conversation keeps its own copy.",
		"",
		request.message,
	];
	return lines.join("\n");
}

/** Map the runtime's busy rejection to the route's typed 409. */
function asAskError(error: unknown): Error {
	if (error instanceof SessionAskError) return error;
	if (error instanceof SessionOwnedElsewhereError) {
		return new SessionAskError("session-owned-elsewhere", 409, error.message);
	}
	if (error instanceof SessionDeletedError) return new SessionAskNotFoundError("Session not found");
	if (error instanceof Error && error.name === "AgentBusyError") {
		return new SessionAskBusyError(`Session is already running a turn: ${error.message}`);
	}
	return error instanceof Error ? error : new Error(String(error));
}

/** One prompt turn plus its last assistant text; never returns a previous turn's answer. */
async function promptTurn(
	wrapper: Wrapper,
	promptText: string,
	timeoutMs: number,
	signal?: AbortSignal,
): Promise<string> {
	if (signal?.aborted) throw new SessionAskAbortedError();
	const inner = wrapper.getSession();
	const before = inner.agent.state.messages.length;
	const { promise: gate, resolve: settle } = Promise.withResolvers<"turn" | "timeout" | "aborted">();
	const timer = setTimeout(() => settle("timeout"), timeoutMs);
	timer.unref?.();
	const onAbort = (): void => settle("aborted");
	signal?.addEventListener("abort", onAbort, { once: true });
	// The turn is started once; the race only decides whether we keep waiting.
	const turn = wrapper.send({ type: "prompt", message: promptText });
	turn.catch(() => {
		// The race below observes this rejection; a late rejection after a
		// timeout/abort must not surface as unhandled.
	});
	let outcome: "turn" | "timeout" | "aborted";
	try {
		outcome = await Promise.race([turn.then(() => "turn" as const), gate]);
	} catch (error) {
		throw asAskError(error);
	} finally {
		clearTimeout(timer);
		signal?.removeEventListener("abort", onAbort);
	}
	if (outcome === "timeout") {
		throw new SessionAskTimeoutError(
			`The target turn did not finish within ${Math.round(timeoutMs / 1000)}s; no answer was returned.`,
		);
	}
	if (outcome === "aborted") throw new SessionAskAbortedError();
	const answer = await wrapper.send({ type: "get_last_assistant_text" });
	const text = (answer as { text?: unknown } | undefined)?.text;
	if (typeof text !== "string" || text.trim().length === 0) {
		throw new SessionAskNoAnswerError("The target turn finished without assistant text; no answer was returned.");
	}
	const hadAssistant = inner.agent.state.messages.slice(before).some(message => message.role === "assistant");
	if (!hadAssistant) {
		throw new SessionAskNoAnswerError(
			"The target did not produce an assistant message; the previous answer was not reused.",
		);
	}
	return text;
}

const defaultDeps: SessionAskDeps = {
	resolveTarget: (selector, excludeSessionId) => resolveAskTarget(selector, excludeSessionId),
	async startSession(target) {
		const { session, started } = await startRpcSession(target.sessionId, target.sessionFile);
		return { target, wrapper: session, activated: started };
	},
	isBusy: wrapper => wrapper.isRunning(),
	prompt: promptTurn,
	dispose: wrapper => wrapper.destroy(),
};

/** Ask one target through a delivery port; caller is responsible for permission. */
export async function askSessionTarget(
	request: SessionAskRequest,
	target: SessionAskTarget,
	overrides: Partial<SessionAskDeps> = {},
	signal?: AbortSignal,
): Promise<SessionAskResult> {
	const deps: SessionAskDeps = { ...defaultDeps, ...overrides };
	if (inFlightAsks.has(target.sessionId)) {
		throw new SessionAskBusyError(`Another cross-session ask is already running for session ${target.sessionId}.`);
	}
	inFlightAsks.add(target.sessionId);
	let delivery: SessionAskDelivery | undefined;
	let primaryError: unknown;
	try {
		delivery = await deps.startSession(target);
		if (deps.isBusy(delivery.wrapper)) {
			throw new SessionAskBusyError(
				`Session ${target.sessionId} is already running a turn; the ask was not injected.`,
			);
		}
		const answer = await deps.prompt(
			delivery.wrapper,
			composeAskPrompt(request, target),
			request.timeoutMs ?? SESSION_ASK_DEFAULT_TIMEOUT_MS,
			signal,
		);
		return {
			sessionId: target.sessionId,
			sessionFile: target.sessionFile,
			cwd: target.cwd,
			...(target.title ? { title: target.title } : {}),
			activated: delivery.activated,
			answer,
		};
	} catch (error) {
		primaryError = asAskError(error);
		throw primaryError;
	} finally {
		// A temporary activation never outlives the ask unless explicitly kept.
		// An already-live wrapper belongs to its owner and is never destroyed here.
		if (delivery?.activated && request.keepAlive !== true) {
			if (primaryError instanceof SessionAskTimeoutError || primaryError instanceof SessionAskAbortedError) {
				await delivery.wrapper.send({ type: "abort" }).catch(() => undefined);
			}
			try {
				await deps.dispose(delivery.wrapper);
			} catch (error) {
				logger.warn("session-ask: temporary activation shutdown failed", {
					sessionId: target.sessionId,
					error: error instanceof Error ? error.message : String(error),
				});
			}
		}
		inFlightAsks.delete(target.sessionId);
	}
}

function optionalString(value: unknown): string | undefined {
	return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

function optionalRequester(value: unknown): SessionAskRequester | undefined {
	if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
	const raw = value as Record<string, unknown>;
	const requester: SessionAskRequester = {
		...(optionalString(raw.sessionId) ? { sessionId: optionalString(raw.sessionId) } : {}),
		...(optionalString(raw.cwd) ? { cwd: optionalString(raw.cwd) } : {}),
		...(optionalString(raw.agentId) ? { agentId: optionalString(raw.agentId) } : {}),
		...(optionalString(raw.label) ? { label: optionalString(raw.label) } : {}),
	};
	return Object.keys(requester).length > 0 ? requester : undefined;
}

function parseWhich(value: unknown): SessionAskWhich | undefined {
	if (value === undefined || value === "latest" || value === "oldest") return value;
	if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return value;
	return undefined;
}

/** JSON response for the ask route. Kept here so the agent client shares the shape. */
export function sessionAskResponse(result: SessionAskResult): Response {
	return Response.json({
		success: true,
		sessionId: result.sessionId,
		sessionFile: result.sessionFile,
		cwd: result.cwd,
		...(result.title ? { title: result.title } : {}),
		activated: result.activated,
		answer: result.answer,
	});
}

/** Route handler: validates, resolves, asks, and reports typed failures. */
export async function handleSessionAsk(req: Request, overrides: Partial<SessionAskDeps> = {}): Promise<Response> {
	const raw = await req.json().catch(() => null);
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return Response.json({ error: "invalid ask request", code: "invalid-request" }, { status: 400 });
	}
	const body = raw as Record<string, unknown>;
	const message = typeof body.message === "string" ? body.message : "";
	if (message.trim().length === 0) {
		return Response.json({ error: "message is required", code: "invalid-request" }, { status: 400 });
	}
	const sessionId = optionalString(body.sessionId);
	const cwd = optionalString(body.cwd);
	if (sessionId === undefined && cwd === undefined) {
		return Response.json({ error: "sessionId or cwd is required", code: "invalid-request" }, { status: 400 });
	}
	if (sessionId !== undefined && cwd !== undefined) {
		return Response.json({ error: "provide sessionId or cwd, not both", code: "invalid-request" }, { status: 400 });
	}
	const which = parseWhich(body.which);
	if (body.which !== undefined && which === undefined) {
		return Response.json(
			{ error: "which must be latest, oldest, or a non-negative index", code: "invalid-request" },
			{ status: 400 },
		);
	}
	const requester = optionalRequester(body.requester);
	if (sessionId !== undefined && requester?.sessionId !== undefined && sessionId === requester.sessionId) {
		return Response.json({ error: "cannot ask the asking session", code: "self-ask" }, { status: 400 });
	}
	const timeoutMs =
		typeof body.timeoutMs === "number" && Number.isSafeInteger(body.timeoutMs)
			? Math.min(Math.max(body.timeoutMs, SESSION_ASK_MIN_TIMEOUT_MS), SESSION_ASK_MAX_TIMEOUT_MS)
			: SESSION_ASK_DEFAULT_TIMEOUT_MS;
	const request: SessionAskRequest = {
		...(sessionId !== undefined ? { sessionId } : {}),
		...(cwd !== undefined ? { cwd } : {}),
		...(which !== undefined ? { which } : {}),
		message,
		...(requester ? { requester } : {}),
		timeoutMs,
		...(body.keepAlive === true ? { keepAlive: true } : {}),
	};
	const deps: SessionAskDeps = { ...defaultDeps, ...overrides };
	try {
		const target = await deps.resolveTarget(
			{
				...(sessionId !== undefined ? { sessionId } : {}),
				...(cwd !== undefined ? { cwd } : {}),
				...(which !== undefined ? { which } : {}),
			},
			requester?.sessionId,
		);
		if (!target) {
			throw new SessionAskNotFoundError(
				sessionId !== undefined
					? `No session "${sessionId}" was found.`
					: `No session was found for ${cwd}${typeof which === "number" ? ` at index ${which}` : ""}.`,
			);
		}
		if (requester?.sessionId !== undefined && target.sessionId === requester.sessionId) {
			return Response.json({ error: "cannot ask the asking session", code: "self-ask" }, { status: 400 });
		}
		const result = await askSessionTarget(request, target, deps, req.signal);
		return sessionAskResponse(result);
	} catch (error) {
		const mapped = asAskError(error);
		if (mapped instanceof SessionAskError) {
			return Response.json({ error: mapped.message, code: mapped.code }, { status: mapped.status });
		}
		logger.error("session-ask: ask failed", {
			error: mapped instanceof Error ? mapped.message : String(mapped),
		});
		return Response.json(
			{ error: mapped instanceof Error ? mapped.message : String(mapped), code: "ask-failed" },
			{ status: 502 },
		);
	}
}
