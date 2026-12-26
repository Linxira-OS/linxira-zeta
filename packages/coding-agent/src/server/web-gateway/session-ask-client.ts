/**
 * Agent-side bridge to the serve ask route.
 *
 * A session that wants a closed/past transcript answered cannot open it
 * itself: it would become a second writer while a serve may own the store.
 * This module discovers the machine-local `zetacode serve` (the process's own
 * serve when it has one), posts the ask to `/api/sessions/ask`, and returns
 * the answer. Discovery is a hint plus probe, exactly like attach; the route
 * remains the authority. When no serve answers, the caller gets a typed
 * failure and knows whether a request could have been sent.
 */
import {
	identityProbeUrls,
	listServeRegistrations,
	probeServeIdentity,
	type ServeRegistration,
} from "../serve-registry";
import { serveIdentity } from "./identity";
import type { SessionAskRequest, SessionAskResult, SessionAskWhich } from "./session-ask";

/** Failure with a stable code for the tool and tests. */
export class CrossSessionAskError extends Error {
	constructor(
		readonly code: string,
		message: string,
		readonly status?: number,
	) {
		super(message);
		this.name = "CrossSessionAskError";
	}
}

export interface AskSessionDispatchRequest {
	sessionId?: string;
	cwd?: string;
	which?: SessionAskWhich;
	message: string;
	requester?: SessionAskRequest["requester"];
	timeoutMs?: number;
}

export type AskSessionDispatchResult = SessionAskResult;

export interface AskSessionDispatchOptions {
	signal?: AbortSignal;
	fetchImpl?: typeof fetch;
	env?: NodeJS.ProcessEnv;
	/** Test seam: registrations already read from disk. */
	registrations?: () => ServeRegistration[];
	/** Test seam: identity probe override. */
	probe?: (url: string) => Promise<{ pid: number } | null>;
}

interface ServeCandidate {
	base: string;
	registration: ServeRegistration;
}

function normalizeBase(url: string): string {
	return url.replace(/\/+$/, "");
}

function sameDir(a: string, b: string): boolean {
	const left = process.platform === "win32" ? a.toLowerCase() : a;
	const right = process.platform === "win32" ? b.toLowerCase() : b;
	return left === right;
}

function dirWithin(child: string, root: string): boolean {
	if (sameDir(child, root)) return true;
	const separator = process.platform === "win32" ? "\\" : "/";
	const normalized = root.endsWith(separator) ? root : `${root}${separator}`;
	const left = process.platform === "win32" ? child.toLowerCase() : child;
	const right = process.platform === "win32" ? normalized.toLowerCase() : normalized;
	return left.startsWith(right);
}

function workspaceMatch(registration: ServeRegistration, targetCwd: string | undefined): boolean {
	if (!targetCwd || !registration.cwd) return false;
	return dirWithin(registration.cwd, targetCwd) || dirWithin(targetCwd, registration.cwd);
}

/** Candidates in preference order: this process's serve, same workspace, then the rest. */
function rankCandidate(candidate: ServeCandidate, targetCwd: string | undefined): number {
	if (candidate.registration.pid === process.pid) return 3;
	return workspaceMatch(candidate.registration, targetCwd) ? 2 : 1;
}

async function discoverServes(
	options: AskSessionDispatchOptions,
	targetCwd: string | undefined,
): Promise<ServeCandidate[]> {
	const registrations = options.registrations?.() ?? listServeRegistrations({ env: options.env });
	const probe = options.probe ?? (url => probeServeIdentity(url, { fetchImpl: options.fetchImpl }));
	const candidates: ServeCandidate[] = [];
	for (const registration of registrations) {
		for (const url of identityProbeUrls(registration.webUrl)) {
			const identity = await probe(url);
			if (!identity || identity.pid !== registration.pid) continue;
			candidates.push({ base: normalizeBase(url), registration });
			break;
		}
	}
	return candidates.sort((a, b) => rankCandidate(b, targetCwd) - rankCandidate(a, targetCwd));
}

function requestBody(request: AskSessionDispatchRequest): string {
	return JSON.stringify({
		...(request.sessionId ? { sessionId: request.sessionId } : {}),
		...(request.cwd ? { cwd: request.cwd } : {}),
		...(request.which !== undefined ? { which: request.which } : {}),
		message: request.message,
		...(request.requester ? { requester: request.requester } : {}),
		...(request.timeoutMs !== undefined ? { timeoutMs: request.timeoutMs } : {}),
	});
}

interface AskResponseBody {
	success?: unknown;
	sessionId?: unknown;
	sessionFile?: unknown;
	cwd?: unknown;
	title?: unknown;
	activated?: unknown;
	answer?: unknown;
	error?: unknown;
	code?: unknown;
}

function parseAnswer(body: AskResponseBody): AskSessionDispatchResult {
	if (
		body.success !== true ||
		typeof body.sessionId !== "string" ||
		typeof body.sessionFile !== "string" ||
		typeof body.cwd !== "string" ||
		typeof body.answer !== "string" ||
		typeof body.activated !== "boolean"
	) {
		throw new CrossSessionAskError("ask-invalid-response", "The serve returned an invalid ask response.");
	}
	return {
		sessionId: body.sessionId,
		sessionFile: body.sessionFile,
		cwd: body.cwd,
		...(typeof body.title === "string" ? { title: body.title } : {}),
		activated: body.activated,
		answer: body.answer,
	};
}

function errorMessage(body: AskResponseBody, fallback: string): { message: string; code: string } {
	return {
		message: typeof body.error === "string" && body.error.length > 0 ? body.error : fallback,
		code: typeof body.code === "string" && body.code.length > 0 ? body.code : "ask-failed",
	};
}

/**
 * Ask a closed or past session through a serve. Throws {@link CrossSessionAskError}
 * with `code: "no-serve"` before any request when discovery finds none, and
 * with the serve's own code for a route failure. An ambiguous network failure
 * says so instead of claiming the message was dropped.
 */
export async function askSessionViaServe(
	request: AskSessionDispatchRequest,
	options: AskSessionDispatchOptions = {},
): Promise<AskSessionDispatchResult> {
	if (options.signal?.aborted) throw new CrossSessionAskError("ask-aborted", "The ask was aborted.");
	const own = serveIdentity();
	const ownBase = own.webUrl ? normalizeBase(identityProbeUrls(own.webUrl)[0] ?? own.webUrl) : undefined;
	const discovered = await discoverServes(options, request.cwd);
	const candidates: ServeCandidate[] = ownBase
		? [
				{
					base: ownBase,
					registration: {
						pid: process.pid,
						webUrl: own.webUrl ?? ownBase,
						statsUrl: "",
						gatewayUrl: null,
						version: own.version,
						startedAt: own.startedAt,
						cwd: request.cwd ?? "",
					},
				},
				...discovered.filter(candidate => candidate.registration.pid !== process.pid),
			]
		: discovered;
	if (candidates.length === 0) {
		throw new CrossSessionAskError(
			"no-serve",
			"No running zetacode serve was found, and closed or past sessions are askable only through a serve. " +
				"Start `zetacode serve` in the target workspace and retry. No message was sent.",
		);
	}
	const doFetch = options.fetchImpl ?? fetch;
	let notFound: CrossSessionAskError | undefined;
	let ownedElsewhere: CrossSessionAskError | undefined;
	for (const candidate of candidates) {
		let response: Response;
		try {
			response = await doFetch(`${candidate.base}/api/sessions/ask`, {
				method: "POST",
				headers: { "content-type": "application/json", accept: "application/json" },
				body: requestBody(request),
				...(options.signal ? { signal: options.signal } : {}),
			});
		} catch (error) {
			const reason = error instanceof Error ? error.message : String(error);
			throw new CrossSessionAskError(
				"serve-unreachable",
				`The serve at ${candidate.base} could not be reached (${reason}). No answer was returned; ` +
					"the target transcript may or may not show the ask.",
			);
		}
		const body = (await response.json().catch(() => ({}))) as AskResponseBody;
		if (response.ok) return parseAnswer(body);
		const { message, code } = errorMessage(body, `Ask failed with HTTP ${response.status}.`);
		if (response.status === 404 && code === "session-not-found") {
			notFound = new CrossSessionAskError(code, message, response.status);
			continue;
		}
		if (response.status === 409 && code === "session-owned-elsewhere") {
			// Another serve may own the live wrapper; its shared store activation
			// is the one that can answer without a second writer.
			ownedElsewhere = new CrossSessionAskError(code, message, response.status);
			continue;
		}
		throw new CrossSessionAskError(code, message, response.status);
	}
	throw (
		ownedElsewhere ??
		notFound ??
		new CrossSessionAskError(
			"session-not-found",
			"The session was not found on any running serve. No message was sent.",
		)
	);
}
