/**
 * Client for a running `zetacode serve` backend.
 *
 * The backend already hosts every live session and the web UI talks to it over
 * the web-gateway RPC surface: `GET /api/sessions` for discovery,
 * `POST /api/agent/new` for a session in a cwd, `POST /api/agent/:id` for
 * commands (prompt/abort/mode…), and `GET /api/agent/:id/events` for the SSE
 * stream. This module is a thin typed client over exactly that protocol — no
 * second transport and no new wire format.
 *
 * Discovery is a hint, never an authority: an explicit URL / `ZETA_GATEWAY_URL`
 * is probed first, then `ZETA_WEB_GATEWAY_PORT`, then the serve registry's
 * published gateway/web URL. The identity endpoint (`/api/server/identity`)
 * proves the port belongs to a healthy Zeta instance.
 */

import * as path from "node:path";
import { isRecord, readLines, ZETA_GATEWAY_PORT } from "@linxiraos/pi-utils";
import {
	identityProbeUrls,
	isPidAlive,
	listServeRegistrations,
	probeServeIdentity,
	SERVE_REGISTRY_ENV,
	serveRegistryPath,
} from "../server/serve-registry";
import type { ServeIdentity } from "../server/web-gateway/identity";
import type { UsageStatistics } from "../session/session-entries";
import { DEV_PLUGINS_CAPABILITY, SESSION_CAPABILITIES_HEADER } from "../session/session-client";

/** Standalone web-gateway port used when no env override is set. */
export const DEFAULT_BACKEND_PORT = ZETA_GATEWAY_PORT;

/** Discovery budget: a client launch must not stall on a missing backend. */
export const DEFAULT_BACKEND_PROBE_TIMEOUT_MS = 1500;

/** Where the gateway can be reached, plus the identity that answered. */
export interface BackendTarget {
	baseUrl: string;
	identity: ServeIdentity;
}

/** One row from `GET /api/sessions` (web-ui `SessionInfo` contract). */
export interface BackendSessionInfo {
	path?: string;
	/** Canonical conversation id (ADR-0142). */
	id: string;
	/** Historical segment ids that also address this conversation. */
	aliases?: string[];
	cwd: string;
	name?: string;
	created?: string;
	modified?: string;
	messageCount?: number;
	firstMessage?: string;
	size?: number;
	continuationCount?: number;
	/** `provider/model` of the newest persisted assistant reply. */
	model?: string;
	parentSessionId?: string;
	projectRoot?: string;
	/** Branch the session's cwd sat on when the backend listed it. */
	branch?: string;
	/** Branch of a linked worktree; superseded by `branch` for attachment. */
	worktreeBranch?: string;
	temp?: boolean;
	/** Default-space bot session tag ("relay" | "bot" | "draft"); backend-owned. */
	tag?: string;
	/** True when another local process (standalone zeta) holds this session's lease. */
	ownedExternally?: boolean;
	/**
	 * True for a header-only/0-turn stub with no title or first prompt.
	 * Auto-selection and pickers skip these; an explicit session id still works.
	 */
	empty?: boolean;
}

export interface BackendLiveSession {
	id: string;
	/** Canonical transcript file when known. */
	sessionFile?: string | null;
	/** Current JSONL segment id when the host reports it. */
	segmentId?: string;
	/** Canonical conversation id when the host reports it. */
	conversationId?: string;
	/** Live working directory when the host reports it. */
	cwd?: string;
	activity: "running" | "waiting" | "idle";
	clientCount?: number;
	/** Distinct attached client surfaces (SSE streams / protocol sockets). */
	attachedClients?: number;
	owner?: "host" | "standalone" | "remote";
	hostId?: string;
}

export interface BackendLiveSessionsResult {
	sessions: BackendLiveSession[];
	draining: boolean;
}

export interface BackendAdoptRequest {
	nonce: string;
	sessionFile: string;
	sessionId?: string;
	segmentId?: string;
	conversationId?: string;
	cwd: string;
	size?: number;
	mtimeMs?: number;
}

export interface BackendAdoptResult {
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

export interface BackendLocalHandoffPrepareResult {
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

export interface BackendLocalHandoffCommitResult {
	ok: true;
	nonce: string;
	terminated: true;
	sessionId: string;
	sessionFile: string;
	cwd: string;
	segmentId: string;
	conversationId: string;
}

export interface BackendTerminateSessionResult {
	ok: true;
	terminated: boolean;
	live?: boolean;
	sessionId: string;
	sessionFile?: string | null;
	cwd?: string;
	segmentId?: string;
}

export interface BackendLiveAgent {
	id: string;
	address: string;
	role: string;
	status: "running" | "idle" | "parked" | "gone";
	local: boolean;
	workspaceId?: string;
	workspaceAlias?: string;
	workspaceRoot?: string;
}

export interface BackendSessionList {
	sessions: BackendSessionInfo[];
	runningSessionIds?: string[];
	liveSessions?: BackendLiveSession[];
	liveAgents?: BackendLiveAgent[];
}

/** One local calendar day of `/usage` activity (`GET /api/usage/activity`). */
export interface BackendUsageActivityPoint {
	day: string;
	cost: number;
	requests: number;
}

function isBackendUsageActivityPoint(value: unknown): value is BackendUsageActivityPoint {
	return (
		isRecord(value) &&
		typeof value.day === "string" &&
		typeof value.cost === "number" &&
		typeof value.requests === "number"
	);
}

/** One backend-owned session tab (`GET /api/tabs`). */
export interface BackendTab {
	id: string;
	sessionId: string;
	sessionFile: string | null;
	cwd: string;
	workspace: string;
	projectRoot: string;
	repoName: string;
	order: number;
	title?: string;
	createdAt: string;
	updatedAt: string;
	lastActiveAt?: string;
	active: boolean;
	available: boolean;
	live: boolean;
	activity?: "running" | "waiting" | "idle";
	clientCount?: number;
	warning?: string;
}

/** The shared global tab strip, as the backend reports it. */
export interface BackendTabsState {
	revision: number;
	tabs: BackendTab[];
	activeTabId: string | null;
	activeSessionId: string | null;
	updatedAt: string;
	warnings: string[];
}

export interface BackendOpenTabInput {
	sessionId?: string;
	sessionFile?: string;
	activate?: boolean;
	title?: string;
}

export interface BackendPatchTabsInput {
	revision: number;
	activeTabId?: string | null;
	order?: string[];
}

function normalizeBackendTabsState(body: unknown): BackendTabsState {
	const record = isRecord(body) ? body : {};
	const tabs = Array.isArray(record.tabs)
		? record.tabs.filter((tab): tab is BackendTab => isRecord(tab) && typeof tab.id === "string")
		: [];
	return {
		revision: typeof record.revision === "number" && Number.isFinite(record.revision) ? record.revision : 0,
		tabs,
		activeTabId: typeof record.activeTabId === "string" ? record.activeTabId : null,
		activeSessionId: typeof record.activeSessionId === "string" ? record.activeSessionId : null,
		updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : "",
		warnings: Array.isArray(record.warnings)
			? record.warnings.filter((warning): warning is string => typeof warning === "string")
			: [],
	};
}

/** A raw shell of the session detail DTO; only fields the client uses are typed. */
export interface BackendSessionDetail {
	sessionId: string;
	filePath?: string;
	info?: BackendSessionInfo | null;
	leafId?: string | null;
	tree?: unknown[];
	/** Cumulative usage over all continuation segments (live or reconstructed legacy). */
	usageStatistics?: UsageStatistics;
	/** Usage of segments before the file's current entries; seeds a replica header. */
	usageBase?: UsageStatistics;
	context?: {
		messages?: unknown[];
		entryIds?: string[];
		thinkingLevel?: string;
		model?: { provider: string; modelId: string } | null;
		/** Compactions on the backend's active branch. */
		compactionCount?: number;
	};
}

/** SSE frame from `GET /api/agent/:id/events`. */
export interface BackendEvent {
	type: string;
	[key: string]: unknown;
}

export interface DiscoverBackendOptions {
	/** Explicit backend URL (CLI flag), tried first. */
	url?: string;
	env?: Record<string, string | undefined>;
	timeoutMs?: number;
	fetchImpl?: typeof fetch;
	/** Registry file override (tests). */
	registryFile?: string;
}

/** Every URL discovery should try, in priority order. */
export function backendCandidateUrls(options: DiscoverBackendOptions = {}): string[] {
	const env = options.env ?? process.env;
	const candidates: string[] = [];
	const push = (raw: string | undefined): void => {
		if (!raw) return;
		const trimmed = raw.trim();
		if (!trimmed) return;
		let base: string;
		try {
			base = new URL(trimmed).origin;
		} catch {
			return;
		}
		if (!candidates.includes(base)) candidates.push(base);
	};

	push(options.url);
	push(env.ZETA_GATEWAY_URL);
	// An explicit address pins discovery. Adding the default port or every
	// registered instance here would turn a deliberate pin into an ambiguity
	// error whenever another backend happens to be running.
	if (candidates.length > 0) return candidates;
	const port = env.ZETA_WEB_GATEWAY_PORT;
	if (port && /^\d+$/.test(port.trim())) return [`http://127.0.0.1:${port.trim()}`];
	push(`http://127.0.0.1:${DEFAULT_BACKEND_PORT}`);

	try {
		const file =
			options.registryFile ??
			(env[SERVE_REGISTRY_ENV] ? path.resolve(env[SERVE_REGISTRY_ENV]!) : serveRegistryPath());
		for (const registration of listServeRegistrations({ file, env })) {
			if (!isPidAlive(registration.pid)) continue;
			// The gateway is the attach data plane; the web origin is the fallback
			// when an instance was started without a standalone gateway.
			if (registration.gatewayUrl) push(registration.gatewayUrl);
			for (const url of identityProbeUrls(registration.webUrl)) push(url);
		}
	} catch {
		// Registry unreadable is "no hint", not a discovery failure.
	}

	return candidates;
}

/**
 * Find a healthy backend. Returns null when nothing answers — the caller then
 * keeps today's in-process behaviour.
 */
export async function discoverBackend(options: DiscoverBackendOptions = {}): Promise<BackendTarget | null> {
	for (const baseUrl of backendCandidateUrls(options)) {
		const identity = await probeServeIdentity(baseUrl, {
			fetchImpl: options.fetchImpl,
			timeoutMs: options.timeoutMs ?? DEFAULT_BACKEND_PROBE_TIMEOUT_MS,
		});
		if (identity) return { baseUrl, identity };
	}
	return null;
}

/**
 * Every healthy backend reachable through the current hints, deduplicated by
 * pid (one instance can answer on both its gateway and web origins).
 *
 * Attach refuses to guess when this returns more than one: two live serve
 * instances usually mean two different session stores, so silently picking the
 * newest registration would attach the operator to the wrong backend.
 */
export async function discoverBackends(options: DiscoverBackendOptions = {}): Promise<BackendTarget[]> {
	const found: BackendTarget[] = [];
	const seenPids = new Set<number>();
	for (const baseUrl of backendCandidateUrls(options)) {
		const identity = await probeServeIdentity(baseUrl, {
			fetchImpl: options.fetchImpl,
			timeoutMs: options.timeoutMs ?? DEFAULT_BACKEND_PROBE_TIMEOUT_MS,
		});
		if (!identity || seenPids.has(identity.pid)) continue;
		seenPids.add(identity.pid);
		found.push({ baseUrl, identity });
	}
	return found;
}

/** Normalize a cwd for cross-platform comparison (Windows is case-insensitive). */
export function normalizeCwdForCompare(cwd: string): string {
	const normalized = cwd.replace(/\\/g, "/").replace(/\/+$/, "");
	return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

/**
 * Shared empty-session predicate for backend listings. The gateway computes
 * `empty` with the runtime `isEmptySession` predicate (header-only stubs with
 * no title or first prompt); older hosts that omit the flag fall back to the
 * same observable shape without dropping rows that merely lack counters.
 */
export function isEmptyBackendSession(
	session: Pick<BackendSessionInfo, "empty" | "name" | "firstMessage" | "messageCount">,
): boolean {
	if (session.empty !== undefined) return session.empty;
	if (session.messageCount !== 0) return false;
	if (session.name?.trim()) return false;
	const first = session.firstMessage?.trim();
	return first === undefined || first === "" || first === "(no messages)";
}

/**
 * Most recently modified session bound to `cwd`, or undefined. Sessions for
 * every repository are considered; only the exact cwd matches (the same rule
 * `zeta serve` uses for project grouping).
 */
export function pickMostRecentSessionForCwd(
	sessions: readonly BackendSessionInfo[],
	cwd: string,
	branch?: string | null,
): BackendSessionInfo | undefined {
	const target = normalizeCwdForCompare(cwd);
	const candidates = sessions.filter(
		// Bot/relay/draft sessions are the backend's own surfaces (IM channel,
		// shared web chat). A terminal that auto-attaches wants a user session;
		// an explicit `--attach-session <id>` can still reach them.
		session =>
			session.cwd !== undefined &&
			normalizeCwdForCompare(session.cwd) === target &&
			!session.tag &&
			// A standalone zeta process owns this session; attaching would split it.
			!session.ownedExternally &&
			// A freshly created/header-only stub must never become the auto-attach
			// target (or the backend bootstrap would attach to an empty ghost); an
			// empty-only folder therefore falls through to "create a new session".
			!isEmptyBackendSession(session),
	);
	const newest = (list: readonly BackendSessionInfo[]): BackendSessionInfo | undefined =>
		list.reduce<BackendSessionInfo | undefined>((best, session) => {
			if (!best) return session;
			const a = session.modified ?? session.created ?? "";
			const b = best.modified ?? best.created ?? "";
			return a > b ? session : best;
		}, undefined);

	const wanted = branch?.trim();
	if (!wanted) return newest(candidates);
	const sameBranch = candidates.filter(session => session.branch === wanted);
	if (sameBranch.length > 0) return newest(sameBranch);
	// Sessions written before branch binding carry no branch at all. Adopt the
	// newest such session so an upgrade keeps its transcript; a cwd that has
	// sessions on *other* branches means the user switched branches and wants a
	// fresh session for this one.
	return candidates.length > 0 && candidates.every(session => !session.branch) ? newest(candidates) : undefined;
}

/** Sort newest-first for display (`zetacode attach --list`). */
export function sortSessionsNewestFirst(sessions: readonly BackendSessionInfo[]): BackendSessionInfo[] {
	return [...sessions].sort((a, b) => {
		const left = a.modified ?? a.created ?? "";
		const right = b.modified ?? b.created ?? "";
		if (left === right) return a.id.localeCompare(b.id);
		return left < right ? 1 : -1;
	});
}

export class BackendHttpError extends Error {
	constructor(
		readonly status: number,
		message: string,
		readonly body?: unknown,
	) {
		super(message);
		this.name = "BackendHttpError";
	}
}

/** Busy reasons attached to a 409 handoff response, when present. */
export function backendErrorReasons(error: unknown): string[] {
	if (!(error instanceof BackendHttpError) || !isRecord(error.body)) return [];
	const reasons = error.body.reasons;
	return Array.isArray(reasons) ? reasons.filter((reason): reason is string => typeof reason === "string") : [];
}

/** Backend error code (e.g. `session-owned-elsewhere`) when present. */
export function backendErrorCode(error: unknown): string | undefined {
	if (!(error instanceof BackendHttpError) || !isRecord(error.body)) return undefined;
	return typeof error.body.code === "string" ? error.body.code : undefined;
}

/** Per-client capabilities requested on the gateway session it creates or revives. */
export interface BackendClientOptions {
	/** Ask the host to expose the session-local plugin dev lifecycle (TUI/ACP). */
	readonly enableDevPlugins?: boolean;
}

/** Typed HTTP/SSE client over one gateway origin. */
export class BackendClient {
	/** Trailing slashes are stripped so every path concatenation is safe. */
	readonly baseUrl: string;
	readonly #capabilityHeaders: Readonly<Record<string, string>>;

	constructor(
		baseUrl: string,
		private readonly fetchImpl: typeof fetch = fetch,
		options: BackendClientOptions = {},
	) {
		this.baseUrl = baseUrl.replace(/\/+$/, "");
		this.#capabilityHeaders = options.enableDevPlugins
			? { [SESSION_CAPABILITIES_HEADER]: DEV_PLUGINS_CAPABILITY }
			: {};
	}

	private async request(pathname: string, init?: RequestInit): Promise<Response> {
		const response = await this.fetchImpl(`${this.baseUrl}${pathname}`, {
			...init,
			headers: {
				accept: "application/json",
				...(init?.body ? { "content-type": "application/json" } : {}),
				...this.#capabilityHeaders,
				...init?.headers,
			},
		});
		if (!response.ok) {
			let message = `HTTP ${response.status}`;
			let parsed: unknown;
			try {
				parsed = await response.json();
				if (isRecord(parsed) && typeof parsed.error === "string") message = parsed.error;
			} catch {
				// non-JSON error body: keep the status
			}
			throw new BackendHttpError(response.status, message, parsed);
		}
		return response;
	}

	/** The serving process's identity, or null when the port is not a healthy Zeta host. */
	async serverIdentity(signal?: AbortSignal): Promise<ServeIdentity | null> {
		try {
			const response = await this.fetchImpl(`${this.baseUrl}/api/server/identity`, {
				headers: { accept: "application/json" },
				signal: signal ?? AbortSignal.timeout(2_000),
			});
			if (!response.ok) return null;
			const body = (await response.json()) as Partial<ServeIdentity> | null;
			if (!body || body.app !== "zeta" || typeof body.version !== "string" || typeof body.pid !== "number") {
				return null;
			}
			return body as ServeIdentity;
		} catch {
			return null;
		}
	}

	/**
	 * Ask the serve process that owns this gateway to restart itself.
	 * `accepted: false` means the listener was started by a library/embed (or
	 * another host), not by `zetacode serve`; the caller must report that
	 * instead of pretending the restart happened.
	 */
	async restartServer(options: { force?: boolean } = {}): Promise<{
		accepted: boolean;
		reason?: string;
		reasons?: string[];
	}> {
		const response = await this.request("/api/server/restart", {
			method: "POST",
			...(options.force ? { body: JSON.stringify({ force: true }) } : {}),
		});
		const body = (await response.json()) as { accepted?: unknown; reason?: unknown; reasons?: unknown };
		return {
			accepted: body.accepted === true,
			...(typeof body.reason === "string" ? { reason: body.reason } : {}),
			...(Array.isArray(body.reasons)
				? { reasons: body.reasons.filter((entry): entry is string => typeof entry === "string") }
				: {}),
		};
	}

	/** Sessions across every repository, optionally including archived ones. */
	async listSessions(options: { archived?: boolean; signal?: AbortSignal } = {}): Promise<BackendSessionList> {
		const pathname = options.archived ? "/api/sessions/archived" : "/api/sessions";
		const response = await this.request(pathname, { signal: options.signal });
		const body = (await response.json()) as BackendSessionList;
		return {
			sessions: Array.isArray(body.sessions) ? body.sessions : [],
			runningSessionIds: Array.isArray(body.runningSessionIds) ? body.runningSessionIds : [],
			liveSessions: Array.isArray(body.liveSessions) ? body.liveSessions : [],
			liveAgents: Array.isArray(body.liveAgents) ? body.liveAgents : [],
		};
	}

	/**
	 * Daily `/usage` activity from the backend's stats database. Without `sync`
	 * this answers the stored rows immediately (first paint); `sync: true` waits
	 * for the coalesced transcript sync and returns the fresh rows.
	 */
	async getUsageActivity(
		options: { sync?: boolean; signal?: AbortSignal } = {},
	): Promise<BackendUsageActivityPoint[]> {
		const response = await this.request(options.sync ? "/api/usage/activity?sync=1" : "/api/usage/activity", {
			signal: options.signal,
		});
		const body = (await response.json()) as { points?: unknown };
		if (!Array.isArray(body.points)) return [];
		return body.points
			.filter(isBackendUsageActivityPoint)
			.map(point => ({ day: point.day, cost: point.cost, requests: point.requests }));
	}

	/**
	 * Resolve and validate a workspace directory on the host (`POST
	 * /api/cwd/validate`) and return its canonical path. The host also registers
	 * it as a readable root, so a following session there can use its files.
	 */
	async validateWorkspace(cwd: string, signal?: AbortSignal): Promise<string> {
		const response = await this.request("/api/cwd/validate", {
			method: "POST",
			body: JSON.stringify({ cwd }),
			signal,
		});
		const body = (await response.json()) as { cwd?: unknown };
		if (typeof body.cwd !== "string" || body.cwd.length === 0) {
			throw new Error("Backend did not report the workspace directory");
		}
		return body.cwd;
	}

	/** Delete one backend session by id (`DELETE /api/sessions/:id`). */
	async deleteSession(sessionId: string, signal?: AbortSignal): Promise<void> {
		await this.request(`/api/sessions/${encodeURIComponent(sessionId)}`, { method: "DELETE", signal });
	}

	/** Cheap live-session list (`GET /api/sessions/live`) without a disk scan. */
	async listLiveSessions(signal?: AbortSignal): Promise<BackendLiveSessionsResult> {
		const response = await this.request("/api/sessions/live", { signal });
		const body = (await response.json()) as { sessions?: unknown; draining?: unknown };
		const sessions = Array.isArray(body.sessions)
			? body.sessions.filter(
					(entry): entry is BackendLiveSession =>
						isRecord(entry) && typeof entry.id === "string" && typeof entry.activity === "string",
				)
			: [];
		return { sessions, draining: body.draining === true };
	}

	/** Reserve an adoption of a suspended standalone session (`POST /api/sessions/adopt`). */
	async prepareAdopt(input: BackendAdoptRequest, signal?: AbortSignal): Promise<BackendAdoptResult> {
		const response = await this.request("/api/sessions/adopt", {
			method: "POST",
			body: JSON.stringify(input),
			signal,
		});
		return (await response.json()) as BackendAdoptResult;
	}

	/** Commit a reserved adoption, starting the backend wrapper fail-closed (`POST /api/sessions/adopt/commit`). */
	async commitAdopt(
		input: { nonce: string; sessionFile?: string; sessionId?: string; size?: number; mtimeMs?: number },
		signal?: AbortSignal,
	): Promise<BackendAdoptResult> {
		const response = await this.request("/api/sessions/adopt/commit", {
			method: "POST",
			body: JSON.stringify(input),
			signal,
		});
		return (await response.json()) as BackendAdoptResult;
	}

	/** Prepare a local handoff of a backend-owned session (`POST /api/sessions/:id/handoff/local`). */
	async prepareLocalHandoff(
		sessionId: string,
		input: { nonce: string; timeoutMs?: number },
		signal?: AbortSignal,
	): Promise<BackendLocalHandoffPrepareResult> {
		const response = await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/handoff/local`, {
			method: "POST",
			body: JSON.stringify(input),
			signal,
		});
		return (await response.json()) as BackendLocalHandoffPrepareResult;
	}

	/** Commit a prepared local handoff, destroying the wrapper and releasing its lease. */
	async commitLocalHandoff(
		sessionId: string,
		nonce: string,
		signal?: AbortSignal,
	): Promise<BackendLocalHandoffCommitResult> {
		const response = await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/handoff/local/commit`, {
			method: "POST",
			body: JSON.stringify({ nonce }),
			signal,
		});
		return (await response.json()) as BackendLocalHandoffCommitResult;
	}

	/** Release a prepared local handoff reservation without destroying the session. */
	async cancelLocalHandoff(
		sessionId: string,
		nonce: string,
		signal?: AbortSignal,
	): Promise<{ ok: boolean; cancelled: boolean }> {
		const response = await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/handoff/local/cancel`, {
			method: "POST",
			body: JSON.stringify({ nonce }),
			signal,
		});
		return (await response.json()) as { ok: boolean; cancelled: boolean };
	}

	/** Abort/destroy a live backend wrapper for `/exit`, keeping the transcript files. */
	async terminateSession(sessionId: string, signal?: AbortSignal): Promise<BackendTerminateSessionResult> {
		const response = await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/terminate`, {
			method: "POST",
			signal,
		});
		return (await response.json()) as BackendTerminateSessionResult;
	}

	/** The backend's global tab strip (all projects) plus the active tab/session. */
	async getTabs(signal?: AbortSignal): Promise<BackendTabsState> {
		const response = await this.request("/api/tabs", { signal });
		return normalizeBackendTabsState(await response.json());
	}

	/** Open or activate a backend tab; resumes a dormant session via the backend's RPC store. */
	async openTab(input: BackendOpenTabInput, signal?: AbortSignal): Promise<BackendTabsState> {
		const response = await this.request("/api/tabs", {
			method: "POST",
			body: JSON.stringify(input),
			signal,
		});
		return normalizeBackendTabsState(await response.json());
	}

	/** Reorder/activate tabs with optimistic revision checking (409 on a stale revision). */
	async patchTabs(input: BackendPatchTabsInput, signal?: AbortSignal): Promise<BackendTabsState> {
		const response = await this.request("/api/tabs", {
			method: "PATCH",
			body: JSON.stringify(input),
			signal,
		});
		return normalizeBackendTabsState(await response.json());
	}

	/** Close one tab view; the backend session (and any running turn) keeps running. */
	async deleteTab(tabId: string, signal?: AbortSignal): Promise<BackendTabsState> {
		const response = await this.request(`/api/tabs/${encodeURIComponent(tabId)}`, { method: "DELETE", signal });
		return normalizeBackendTabsState(await response.json());
	}

	/** Rename the backend-owned session title (`PATCH /api/sessions/:id`). */
	async renameSession(sessionId: string, name: string, signal?: AbortSignal): Promise<void> {
		await this.request(`/api/sessions/${encodeURIComponent(sessionId)}`, {
			method: "PATCH",
			body: JSON.stringify({ name }),
			signal,
		});
	}

	/** Newest session bound to `cwd` and, when given, the same branch. */
	async findSessionForCwd(
		cwd: string,
		branch?: string | null,
		signal?: AbortSignal,
	): Promise<BackendSessionInfo | undefined> {
		const { sessions } = await this.listSessions({ signal });
		return pickMostRecentSessionForCwd(sessions, cwd, branch);
	}

	/** Create a session bound to `cwd` and the branch the caller sees (`ensure_session`). */
	async createSession(cwd: string, branch?: string | null, signal?: AbortSignal): Promise<string> {
		const response = await this.request("/api/agent/new", {
			method: "POST",
			body: JSON.stringify({ cwd, type: "ensure_session", ...(branch ? { branch } : {}) }),
			signal,
		});
		const body = (await response.json()) as { sessionId?: unknown; error?: unknown };
		if (typeof body.sessionId !== "string" || body.sessionId.length === 0) {
			throw new Error(
				typeof body.error === "string" ? body.error : "Backend did not return a session id for the new session",
			);
		}
		return body.sessionId;
	}

	/** Attach target resolution shared by the TUI and print paths. */
	async resolveSession(
		options: {
			cwd: string;
			/** Branch the client sits on; a session belongs to one (cwd, branch) pair. */
			branch?: string | null;
			sessionId?: string;
			newSession?: boolean;
			signal?: AbortSignal;
		} = { cwd: process.cwd() },
	): Promise<{ sessionId: string; created: boolean }> {
		if (options.sessionId) {
			// `--attach-session` may name an old segment id; the backend lists it
			// as an alias of the conversation's canonical id. Resolve before the
			// event stream/registry start so every later call uses one id.
			const { sessions } = await this.listSessions({ signal: options.signal });
			const exact = sessions.find(session => session.id === options.sessionId);
			const aliased = exact ?? sessions.find(session => session.aliases?.includes(options.sessionId!));
			return { sessionId: aliased?.id ?? options.sessionId, created: false };
		}
		if (!options.newSession) {
			const existing = await this.findSessionForCwd(options.cwd, options.branch, options.signal);
			if (existing) return { sessionId: existing.id, created: false };
		}
		return { sessionId: await this.createSession(options.cwd, options.branch, options.signal), created: true };
	}

	async getSession(sessionId: string, signal?: AbortSignal): Promise<BackendSessionDetail> {
		const response = await this.request(`/api/sessions/${encodeURIComponent(sessionId)}`, { signal });
		return (await response.json()) as BackendSessionDetail;
	}

	/** The serve process's shared coordinator session id, when it hosts one. */
	async getCurrentSessionId(signal?: AbortSignal): Promise<string> {
		const response = await this.request("/api/agent/current", { signal });
		const body = (await response.json()) as { sessionId?: unknown; error?: unknown };
		if (typeof body.sessionId !== "string" || body.sessionId.length === 0) {
			throw new Error(typeof body.error === "string" ? body.error : "no shared session");
		}
		return body.sessionId;
	}

	/** State snapshot (`{running, state?}`) for a session. */
	async getState(sessionId: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
		const response = await this.request(`/api/agent/${encodeURIComponent(sessionId)}`, { signal });
		return (await response.json()) as Record<string, unknown>;
	}

	/**
	 * The backend session's `local://` artifacts (newest first). Names are
	 * root-relative and `/`-separated; no host path crosses the wire.
	 */
	async listLocalArtifacts(
		sessionId: string,
		signal?: AbortSignal,
	): Promise<Array<{ name: string; url: string; size: number; mtimeMs: number }>> {
		const response = await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/artifacts`, { signal });
		const body = (await response.json()) as { entries?: unknown };
		if (!Array.isArray(body.entries)) return [];
		return body.entries.filter(
			(entry): entry is { name: string; url: string; size: number; mtimeMs: number } =>
				isRecord(entry) &&
				typeof entry.name === "string" &&
				typeof entry.url === "string" &&
				typeof entry.size === "number" &&
				typeof entry.mtimeMs === "number",
		);
	}

	/** One `local://` file from the backend session, as raw bytes. */
	async readLocalArtifact(sessionId: string, name: string, signal?: AbortSignal): Promise<Uint8Array> {
		const response = await this.request(
			`/api/sessions/${encodeURIComponent(sessionId)}/artifacts/${encodeURIComponent(name)}`,
			{ signal },
		);
		return new Uint8Array(await response.arrayBuffer());
	}

	/** Replace one `local://` file in the backend session. */
	async writeLocalArtifact(sessionId: string, name: string, data: Uint8Array, signal?: AbortSignal): Promise<void> {
		await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/artifacts/${encodeURIComponent(name)}`, {
			method: "PUT",
			body: data,
			headers: { "content-type": "application/octet-stream" },
			signal,
		});
	}

	/** Send one RPC command and return its `data` payload. */
	async send(sessionId: string, command: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
		const response = await this.request(`/api/agent/${encodeURIComponent(sessionId)}`, {
			method: "POST",
			body: JSON.stringify(command),
			signal,
		});
		const body = (await response.json()) as { success?: boolean; data?: unknown; error?: unknown };
		if (body.success !== true || body.error !== undefined) {
			throw new Error(typeof body.error === "string" ? body.error : "Backend command failed");
		}
		return body.data;
	}

	/** Answer an extension-UI dialog by request id (session-less route). */
	async respondExtensionUi(body: Record<string, unknown>, signal?: AbortSignal): Promise<void> {
		await this.request("/api/extension-ui/response", {
			method: "POST",
			body: JSON.stringify(body),
			signal,
		});
	}

	/**
	 * Open the session event stream and yield parsed frames until aborted.
	 * The stream auto-starts a disk session on the backend when needed, exactly
	 * like the web UI's `EventSource`.
	 */
	async *events(
		sessionId: string,
		options: { since?: number; signal?: AbortSignal } = {},
	): AsyncGenerator<BackendEvent> {
		const query = options.since && options.since > 0 ? `?since=${options.since}` : "";
		const response = await this.fetchImpl(
			`${this.baseUrl}/api/agent/${encodeURIComponent(sessionId)}/events${query}`,
			{
				headers: { accept: "text/event-stream", ...this.#capabilityHeaders },
				signal: options.signal,
			},
		);
		if (!response.ok || !response.body) {
			const hint =
				response.status === 404
					? " (the session id is not on this backend; it may have restarted — use backend status --json for the current id)"
					: "";
			let detail = "";
			try {
				const text = await response.text();
				const parsed = JSON.parse(text) as { error?: unknown };
				detail = typeof parsed.error === "string" ? `: ${parsed.error}` : text.trim() ? `: ${text.trim()}` : "";
			} catch {
				// keep the status-only message
			}
			throw new BackendHttpError(response.status, `event stream HTTP ${response.status}${detail || hint}`);
		}
		for await (const event of readSseEvents(response.body, options.signal)) {
			yield event;
		}
	}

	/**
	 * Open the backend's subagent roster stream (snapshot + lifecycle/progress).
	 * Frames are the gateway's `SubagentEventFrame` union, not session events.
	 */
	async *subagentEvents(
		sessionId: string,
		options: { signal?: AbortSignal } = {},
	): AsyncGenerator<Record<string, unknown>> {
		const response = await this.fetchImpl(
			`${this.baseUrl}/api/agent/${encodeURIComponent(sessionId)}/subagents/events`,
			{
				headers: { accept: "text/event-stream" },
				signal: options.signal,
			},
		);
		if (!response.ok || !response.body) {
			throw new BackendHttpError(response.status, `subagent stream HTTP ${response.status}`);
		}
		for await (const event of readSseEvents(response.body, options.signal)) {
			yield event as unknown as Record<string, unknown>;
		}
	}
}

/** Parse `data:` frames from an SSE byte stream, keeping JSON payloads only. */
export async function* readSseEvents(
	stream: ReadableStream<Uint8Array>,
	signal?: AbortSignal,
): AsyncGenerator<BackendEvent> {
	const decoder = new TextDecoder();
	let dataLines: string[] = [];
	const flush = function* (): Generator<BackendEvent> {
		if (dataLines.length === 0) return;
		const payload = dataLines.join("\n");
		dataLines = [];
		if (!payload.trim()) return;
		try {
			const parsed = JSON.parse(payload) as unknown;
			if (isRecord(parsed) && typeof parsed.type === "string") yield parsed as BackendEvent;
		} catch {
			// Malformed frame: drop it, the stream stays alive.
		}
	};
	for await (const bytes of readLines(stream, signal)) {
		const line = decoder.decode(bytes).replace(/\r$/, "");
		if (line === "") {
			yield* flush();
			continue;
		}
		if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
	}
	yield* flush();
}
