/**
 * Web Gateway — backend-owned session tabs.
 *
 * Connected TUI clients share one global tab strip across every project. The
 * strip is owned by the serving backend (not browser/TUI storage), so opening
 * or switching a tab in one client is visible to the other and survives a
 * backend restart:
 *
 * - `GET    /api/tabs`      current strip + live state/title/availability
 * - `POST   /api/tabs`      open/add a tab (attaches live or resumes the file)
 * - `PATCH  /api/tabs`      reorder/activate with an optimistic revision
 * - `DELETE /api/tabs/:id`  close a tab view (never stops the session)
 *
 * The registry is a small JSON file under `<config root>/serve/state/tabs.json`,
 * written atomically under the shared cross-process file lock (the same pattern
 * as the resume-picker preferences). It stores tab metadata only: live sessions
 * remain the existing `sessions` wrappers (`agents.ts`), and a tab resumes a
 * dormant conversation through the same `startRpcSession` machinery as the web
 * UI. Closing a tab never aborts, detaches, or disposes its backend session.
 */

import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as fsPromises from "node:fs/promises";
import * as path from "node:path";
import { getConfigRootDir, isEnoent, logger } from "@linxiraos/pi-utils";
import { withFileLock } from "@linxiraos/pi-utils/file-lock";
import { replaceFileAtomically } from "../../utils/atomic-file";
import { SESSION_CLIENT_HEADER, clientFromHeaderValue, hasDevPluginsCapability } from "../../session/session-client";
import { readSessionHeaderIdentitySync } from "../../session/session-header-id";
import type { SessionClient } from "../../session/session-entries";
import {
	getRpcSession,
	listLiveRpcSessions,
	SessionDeletedError,
	SessionOwnedElsewhereError,
	startRpcSession,
	type AgentSessionWrapper,
} from "./agents";
import { listAllSessionsWeb, resolveGatewaySessionTarget, sessionPathKey } from "./sessions";
import { resolveProject } from "./projects";
import type { SessionInfo } from "./types";

export const SESSION_TABS_VERSION = 1 as const;
export const SESSION_TABS_FILENAME = "tabs.json";
/** Test/portable override for the registry file (absolute or cwd-relative path). */
export const SESSION_TABS_FILE_ENV = "ZETA_SESSION_TABS_FILE";
/** The serve state directory below the profile's config root (`~/.zeta/serve/state`). */
export const SESSION_TABS_STATE_SUBDIR = path.join("serve", "state");

/** One persisted tab: stable view id plus the session it displays. */
export interface SessionTabRecord {
	id: string;
	/** Canonical conversation id; an alias resolves to this when the tab is opened. */
	sessionId: string;
	/** Canonical transcript path when known (used to resume after a restart). */
	sessionFile?: string;
	/** Session working directory (where the conversation was created). */
	cwd: string;
	/** Workspace/display root (the project root, or cwd when outside a repo). */
	workspace: string;
	/** Repository/project root used for grouping and the repo-name label. */
	projectRoot: string;
	/** Last known title; live requests prefer the session's own name. */
	title?: string;
	/** Position in the strip (array order is canonical; this mirrors it). */
	order: number;
	createdAt: string;
	updatedAt: string;
	/** Last activation timestamp, when the tab has ever been active. */
	lastActiveAt?: string;
}

/** The full persisted registry. */
export interface SessionTabsRegistry {
	readonly version: typeof SESSION_TABS_VERSION;
	/** Monotonic optimistic-concurrency revision, bumped by every mutation. */
	revision: number;
	tabs: SessionTabRecord[];
	activeTabId: string | null;
	activeSessionId: string | null;
	updatedAt: string;
}

/** A tab enriched with live session state for a client response. */
export interface SessionTabView {
	readonly id: string;
	readonly sessionId: string;
	readonly sessionFile: string | null;
	readonly cwd: string;
	readonly workspace: string;
	readonly projectRoot: string;
	/** Basename of the project/workspace root (repo name in the tab label). */
	readonly repoName: string;
	readonly order: number;
	readonly title?: string;
	readonly createdAt: string;
	readonly updatedAt: string;
	readonly lastActiveAt?: string;
	readonly active: boolean;
	/** False when neither a live wrapper nor an on-disk transcript can be found. */
	readonly available: boolean;
	readonly live: boolean;
	readonly activity?: "running" | "waiting" | "idle";
	readonly clientCount?: number;
	/** Visible warning for a missing/deleted session file. */
	readonly warning?: string;
}

export interface SessionTabsView {
	readonly version: typeof SESSION_TABS_VERSION;
	readonly revision: number;
	readonly tabs: SessionTabView[];
	readonly activeTabId: string | null;
	readonly activeSessionId: string | null;
	readonly updatedAt: string;
	readonly warnings: string[];
}

export interface SessionTabsOptions {
	/** Explicit registry path (tests/embedding); defaults to {@link sessionTabsRegistryPath}. */
	filePath?: string;
	/** Clock for deterministic tests. */
	now?: () => Date;
}

export class SessionTabsRevisionConflictError extends Error {
	readonly code = "revision-conflict";
	constructor(readonly revision: number) {
		super(`Stale tab revision; current revision is ${revision}`);
		this.name = "SessionTabsRevisionConflictError";
	}
}

export class SessionTabNotFoundError extends Error {
	readonly code = "session-not-found";
	constructor(readonly sessionId: string) {
		super(`Session ${sessionId} is no longer available`);
		this.name = "SessionTabNotFoundError";
	}
}

export class InvalidSessionTabsRequestError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "InvalidSessionTabsRequestError";
	}
}

/** Absolute path of the tab registry file. */
export function sessionTabsRegistryPath(env: NodeJS.ProcessEnv = process.env): string {
	const override = env[SESSION_TABS_FILE_ENV]?.trim();
	if (override) return path.resolve(override);
	return path.join(getConfigRootDir(), SESSION_TABS_STATE_SUBDIR, SESSION_TABS_FILENAME);
}

function json(data: unknown, status = 200): Response {
	return Response.json(data, { status });
}

function isoNow(now?: () => Date): string {
	return (now?.() ?? new Date()).toISOString();
}

function nonEmptyString(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}

function finiteTimestamp(value: unknown, fallback: string): string {
	return typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : fallback;
}

function emptyRegistry(now = new Date().toISOString()): SessionTabsRegistry {
	return {
		version: SESSION_TABS_VERSION,
		revision: 0,
		tabs: [],
		activeTabId: null,
		activeSessionId: null,
		updatedAt: now,
	};
}

function sanitizeTab(value: unknown, index: number, now: string): (SessionTabRecord & { _index: number }) | null {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
	const record = value as Record<string, unknown>;
	const id = nonEmptyString(record.id);
	const sessionId = nonEmptyString(record.sessionId);
	if (!id || !sessionId) return null;
	const sessionFile = nonEmptyString(record.sessionFile);
	const cwd = nonEmptyString(record.cwd) ?? "";
	const projectRoot = nonEmptyString(record.projectRoot) ?? cwd;
	const workspace = nonEmptyString(record.workspace) ?? projectRoot ?? cwd;
	const rawOrder = record.order;
	const order = typeof rawOrder === "number" && Number.isFinite(rawOrder) ? rawOrder : index;
	const createdAt = finiteTimestamp(record.createdAt, now);
	const updatedAt = finiteTimestamp(record.updatedAt, createdAt);
	const lastActiveAt = finiteTimestamp(record.lastActiveAt, "");
	const title = nonEmptyString(record.title);
	return {
		id,
		sessionId,
		...(sessionFile ? { sessionFile } : {}),
		cwd,
		workspace: workspace || cwd,
		projectRoot: projectRoot || cwd,
		...(title ? { title } : {}),
		order,
		createdAt,
		updatedAt,
		...(lastActiveAt ? { lastActiveAt } : {}),
		_index: index,
	};
}

/**
 * Validate/canonicalize arbitrary parsed JSON. Unknown fields are dropped,
 * duplicate ids/session ids collapse (first wins), and array order is rebuilt
 * from each tab's `order` (stable by original index).
 */
export function normalizeSessionTabsRegistry(raw: unknown, now = new Date().toISOString()): SessionTabsRegistry {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return emptyRegistry(now);
	const record = raw as Record<string, unknown>;
	const revision =
		typeof record.revision === "number" && Number.isFinite(record.revision) && record.revision >= 0
			? Math.floor(record.revision)
			: 0;
	const rawTabs = Array.isArray(record.tabs) ? record.tabs : [];
	const candidates = rawTabs
		.map((value, index) => sanitizeTab(value, index, now))
		.filter((tab): tab is SessionTabRecord & { _index: number } => tab !== null);
	candidates.sort((a, b) => a.order - b.order || a._index - b._index);
	const tabs: SessionTabRecord[] = [];
	const seenIds = new Set<string>();
	const seenSessions = new Set<string>();
	for (const candidate of candidates) {
		if (seenIds.has(candidate.id) || seenSessions.has(candidate.sessionId)) continue;
		seenIds.add(candidate.id);
		seenSessions.add(candidate.sessionId);
		const { _index: _drop, ...tab } = candidate;
		tabs.push({ ...tab, order: tabs.length });
	}
	const requestedActive = nonEmptyString(record.activeTabId);
	const requestedActiveSession = nonEmptyString(record.activeSessionId);
	const activeTab =
		(requestedActive ? tabs.find(tab => tab.id === requestedActive) : undefined) ??
		(requestedActiveSession ? tabs.find(tab => tab.sessionId === requestedActiveSession) : undefined) ??
		tabs[0];
	return {
		version: SESSION_TABS_VERSION,
		revision,
		tabs,
		activeTabId: activeTab?.id ?? null,
		activeSessionId: activeTab?.sessionId ?? null,
		updatedAt: finiteTimestamp(record.updatedAt, now),
	};
}

function registryFilePath(options: SessionTabsOptions = {}): string {
	return options.filePath ?? sessionTabsRegistryPath();
}

/** Read the registry; missing/corrupt reads degrade to an empty store (same contract as preferences). */
export async function loadSessionTabsRegistry(options: SessionTabsOptions = {}): Promise<SessionTabsRegistry> {
	const filePath = registryFilePath(options);
	const now = isoNow(options.now);
	try {
		return normalizeSessionTabsRegistry(JSON.parse(await fsPromises.readFile(filePath, "utf8")), now);
	} catch (error) {
		if (isEnoent(error)) return emptyRegistry(now);
		logger.warn("Failed to read session tabs registry; using empty state", { filePath, error: String(error) });
		return emptyRegistry(now);
	}
}

async function writeRegistryFile(filePath: string, registry: SessionTabsRegistry): Promise<void> {
	const temporaryPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
	try {
		await fsPromises.writeFile(temporaryPath, JSON.stringify(registry, null, "\t"), {
			encoding: "utf8",
			mode: 0o600,
		});
		await replaceFileAtomically(temporaryPath, filePath);
	} catch (error) {
		await fsPromises.rm(temporaryPath, { force: true }).catch(() => undefined);
		throw error;
	}
}

/** Overwrite the whole registry atomically under the cross-process lock. */
export async function saveSessionTabsRegistry(
	registry: SessionTabsRegistry,
	options: SessionTabsOptions = {},
): Promise<SessionTabsRegistry> {
	const filePath = registryFilePath(options);
	const normalized = normalizeSessionTabsRegistry(registry, isoNow(options.now));
	await fsPromises.mkdir(path.dirname(filePath), { recursive: true });
	await withFileLock(filePath, () => writeRegistryFile(filePath, normalized));
	return normalized;
}

/**
 * Read-modify-write the registry under one lock. The mutator receives a fresh
 * normalized copy; mutations are normalized again before the atomic publish.
 */
export async function updateSessionTabsRegistry(
	mutator: (registry: SessionTabsRegistry) => void | Promise<void>,
	options: SessionTabsOptions = {},
): Promise<SessionTabsRegistry> {
	const filePath = registryFilePath(options);
	await fsPromises.mkdir(path.dirname(filePath), { recursive: true });
	return withFileLock(filePath, async () => {
		const now = isoNow(options.now);
		let current: SessionTabsRegistry;
		try {
			current = normalizeSessionTabsRegistry(JSON.parse(await fsPromises.readFile(filePath, "utf8")), now);
		} catch (error) {
			if (!isEnoent(error)) {
				logger.warn("Failed to read session tabs registry during update; rebuilding", {
					filePath,
					error: String(error),
				});
			}
			current = emptyRegistry(now);
		}
		await mutator(current);
		const next = normalizeSessionTabsRegistry(current, now);
		await writeRegistryFile(filePath, next);
		return next;
	});
}

// ---------------------------------------------------------------------------
// Session resolution (reuses the gateway's existing RPC session machinery)
// ---------------------------------------------------------------------------

function liveTitle(wrapper: AgentSessionWrapper): string | undefined {
	try {
		return nonEmptyString(wrapper.getSession().sessionManager.getSessionName());
	} catch {
		return undefined;
	}
}

function liveCwd(wrapper: AgentSessionWrapper): string | undefined {
	try {
		return nonEmptyString(wrapper.getSession().sessionManager.getCwd());
	} catch {
		return undefined;
	}
}

function findLiveWrapper(ids: readonly string[], filePath: string | undefined): AgentSessionWrapper | undefined {
	for (const id of ids) {
		const wrapper = getRpcSession(id);
		if (wrapper?.isAlive()) return wrapper;
	}
	if (!filePath) return undefined;
	const wanted = sessionPathKey(filePath);
	for (const live of listLiveRpcSessions()) {
		if (!live.sessionFile || sessionPathKey(live.sessionFile) !== wanted) continue;
		const wrapper = getRpcSession(live.id);
		if (wrapper?.isAlive()) return wrapper;
	}
	return undefined;
}

interface ResolvedTabSession {
	readonly wrapper?: AgentSessionWrapper;
	readonly sessionId: string;
	readonly sessionFile?: string;
	readonly cwd: string;
	readonly projectRoot: string;
	readonly workspace: string;
	readonly title?: string;
}

async function resolveProjectRoot(cwd: string): Promise<string> {
	if (!cwd) return "";
	try {
		return (await resolveProject(cwd)).projectRoot || cwd;
	} catch {
		return cwd;
	}
}

async function resolveTabSession(
	input: { sessionId?: string; sessionFile?: string },
	runClient: SessionClient,
	enableDevPlugins: boolean,
): Promise<ResolvedTabSession> {
	const wantedId = nonEmptyString(input.sessionId);
	const wantedFile = nonEmptyString(input.sessionFile);
	if (!wantedId && !wantedFile) {
		throw new InvalidSessionTabsRequestError("sessionId or sessionFile is required");
	}

	const ids = new Set<string>();
	if (wantedId) ids.add(wantedId);
	let filePath = wantedFile ? path.resolve(wantedFile) : undefined;
	let info: SessionInfo | undefined;
	let canonicalId: string | undefined;

	const listing = await listAllSessionsWeb().catch(() => []);
	if (filePath) {
		const key = sessionPathKey(filePath);
		info = listing.find(entry => sessionPathKey(entry.path) === key);
		const header = fs.existsSync(filePath) ? readSessionHeaderIdentitySync(filePath) : undefined;
		if (!info && !header) {
			const live = findLiveWrapper([...ids], filePath);
			if (live) {
				const liveId = live.realSessionId;
				const cwd = liveCwd(live) ?? "";
				const projectRoot = (await resolveProjectRoot(cwd)) || cwd;
				return {
					wrapper: live,
					sessionId: liveId,
					sessionFile: live.sessionFile ?? filePath,
					cwd,
					projectRoot,
					workspace: projectRoot || cwd,
					title: liveTitle(live),
				};
			}
			throw new SessionTabNotFoundError(wantedId ?? filePath);
		}
		canonicalId = info?.id ?? header?.conversationId ?? header?.id;
		if (canonicalId) ids.add(canonicalId);
		if (header?.id) ids.add(header.id);
		for (const alias of info?.aliases ?? []) ids.add(alias);
	} else if (wantedId) {
		const live = findLiveWrapper([wantedId], undefined);
		if (live) {
			const cwd = liveCwd(live) ?? "";
			const projectRoot = (await resolveProjectRoot(cwd)) || cwd;
			return {
				wrapper: live,
				sessionId: live.realSessionId || wantedId,
				sessionFile: live.sessionFile ?? undefined,
				cwd,
				projectRoot,
				workspace: projectRoot || cwd,
				title: liveTitle(live),
			};
		}
		const target = await resolveGatewaySessionTarget(wantedId);
		if (!target) throw new SessionTabNotFoundError(wantedId);
		filePath = target.filePath;
		canonicalId = target.canonicalSessionId;
		for (const id of target.ids) ids.add(id);
		info = listing.find(
			entry => entry.id === canonicalId || sessionPathKey(entry.path) === sessionPathKey(filePath!),
		);
	}

	const live = findLiveWrapper([...ids], filePath);
	if (live) {
		const cwd = liveCwd(live) ?? info?.cwd ?? "";
		const projectRoot = (await resolveProjectRoot(cwd)) || cwd;
		return {
			wrapper: live,
			sessionId: live.realSessionId || canonicalId || wantedId || "",
			sessionFile: live.sessionFile ?? info?.path ?? filePath,
			cwd,
			projectRoot,
			workspace: projectRoot || cwd,
			title: liveTitle(live),
		};
	}

	const sessionId = canonicalId ?? wantedId;
	if (!sessionId) throw new SessionTabNotFoundError(wantedId ?? wantedFile ?? "unknown");
	if (!filePath) throw new SessionTabNotFoundError(sessionId);
	if (!fs.existsSync(filePath)) throw new SessionTabNotFoundError(sessionId);

	const started = await startRpcSession(
		sessionId,
		filePath,
		info?.cwd || undefined,
		undefined,
		undefined,
		runClient,
		undefined,
		undefined,
		undefined,
		{ enableDevPlugins },
	);
	const wrapper = started.session;
	const cwd = liveCwd(wrapper) ?? info?.cwd ?? "";
	const projectRoot = (await resolveProjectRoot(cwd)) || cwd;
	return {
		wrapper,
		sessionId: wrapper.realSessionId || started.realSessionId || sessionId,
		sessionFile: wrapper.sessionFile ?? info?.path ?? filePath,
		cwd,
		projectRoot,
		workspace: projectRoot || cwd,
		title: liveTitle(wrapper) ?? info?.name,
	};
}

// ---------------------------------------------------------------------------
// Read model
// ---------------------------------------------------------------------------

/** Project the persisted registry into the client DTO, enriching titles/liveness. */
export async function buildSessionTabsView(registry: SessionTabsRegistry): Promise<SessionTabsView> {
	const liveSessions = listLiveRpcSessions();
	const liveById = new Map(liveSessions.map(live => [live.id, live]));
	const liveByPath = new Map<string, (typeof liveSessions)[number]>();
	for (const live of liveSessions) {
		if (live.sessionFile) liveByPath.set(sessionPathKey(live.sessionFile), live);
	}
	let listing: SessionInfo[] = [];
	try {
		listing = await listAllSessionsWeb();
	} catch (error) {
		logger.debug("web-gateway: tabs session listing unavailable", { error: String(error) });
	}
	const infoById = new Map<string, SessionInfo>();
	const infoByPath = new Map<string, SessionInfo>();
	const infoByAlias = new Map<string, SessionInfo>();
	for (const info of listing) {
		infoById.set(info.id, info);
		infoByPath.set(sessionPathKey(info.path), info);
		for (const alias of info.aliases ?? []) infoByAlias.set(alias, info);
	}

	const warnings: string[] = [];
	const tabs: SessionTabView[] = [];
	for (const [index, tab] of registry.tabs.entries()) {
		const fileKey = tab.sessionFile ? sessionPathKey(tab.sessionFile) : undefined;
		const live = liveById.get(tab.sessionId) ?? (fileKey ? liveByPath.get(fileKey) : undefined);
		const info =
			infoById.get(tab.sessionId) ??
			infoByAlias.get(tab.sessionId) ??
			(fileKey ? infoByPath.get(fileKey) : undefined);
		let wrapperTitle: string | undefined;
		if (live) {
			const wrapper = getRpcSession(live.id);
			if (wrapper?.isAlive()) wrapperTitle = liveTitle(wrapper);
		}
		const sessionId = live?.id ?? info?.id ?? tab.sessionId;
		const sessionFile = live?.sessionFile ?? info?.path ?? tab.sessionFile ?? null;
		const available = Boolean(live || info || (sessionFile && fs.existsSync(sessionFile)));
		const cwd = info?.cwd || tab.cwd || "";
		const projectRoot = info?.projectRoot || tab.projectRoot || tab.workspace || cwd;
		const repoName = path.basename(projectRoot || cwd) || projectRoot || cwd;
		const title = wrapperTitle ?? info?.name ?? tab.title;
		const active = tab.id === registry.activeTabId;
		const warning = available ? undefined : `Session ${sessionId} is no longer available`;
		if (warning) warnings.push(warning);
		tabs.push({
			id: tab.id,
			sessionId,
			sessionFile,
			cwd,
			workspace: projectRoot || tab.workspace || cwd,
			projectRoot,
			repoName,
			order: index,
			...(title ? { title } : {}),
			createdAt: tab.createdAt,
			updatedAt: tab.updatedAt,
			...(tab.lastActiveAt ? { lastActiveAt: tab.lastActiveAt } : {}),
			active,
			available,
			live: Boolean(live),
			...(live ? { activity: live.activity, clientCount: live.clientCount } : {}),
			...(warning ? { warning } : {}),
		});
	}
	return {
		version: SESSION_TABS_VERSION,
		revision: registry.revision,
		tabs,
		activeTabId: registry.activeTabId,
		activeSessionId: registry.activeSessionId,
		updatedAt: registry.updatedAt,
		warnings,
	};
}

// ---------------------------------------------------------------------------
// Mutation helpers
// ---------------------------------------------------------------------------

function sameTabRecord(a: SessionTabRecord, b: SessionTabRecord): boolean {
	return (
		a.sessionId === b.sessionId &&
		a.sessionFile === b.sessionFile &&
		a.cwd === b.cwd &&
		a.workspace === b.workspace &&
		a.projectRoot === b.projectRoot &&
		a.title === b.title
	);
}

function activateRecord(registry: SessionTabsRegistry, tab: SessionTabRecord, now: string): void {
	registry.activeTabId = tab.id;
	registry.activeSessionId = tab.sessionId;
	tab.lastActiveAt = now;
}

// ---------------------------------------------------------------------------
// Route handlers
// ---------------------------------------------------------------------------

export async function handleListTabs(options: SessionTabsOptions = {}): Promise<Response> {
	try {
		const registry = await loadSessionTabsRegistry(options);
		return json(await buildSessionTabsView(registry));
	} catch (error) {
		logger.error("web-gateway: list tabs failed", { error: String(error) });
		return json({ error: String(error) }, 500);
	}
}

/** Input accepted by the shared open-tab mutation (HTTP route and Pages ops). */
export interface OpenSessionTabInput {
	readonly sessionId?: string;
	readonly sessionFile?: string;
	readonly title?: string;
	readonly activate?: boolean;
	readonly runClient?: SessionClient;
	readonly enableDevPlugins?: boolean;
}

/** Outcome of opening/attaching a session tab. */
export interface SessionTabOpenResult {
	readonly view: SessionTabsView;
	readonly tabId: string;
	/** Canonical session id the tab now displays. */
	readonly sessionId: string;
	readonly cwd: string;
	readonly workspace: string;
}

/**
 * Open (or refresh/activate) a tab for one live or on-disk session and return
 * the persisted view plus the tab it touched.
 */
export async function openSessionTab(
	input: OpenSessionTabInput,
	options: SessionTabsOptions = {},
): Promise<SessionTabOpenResult> {
	const sessionId = nonEmptyString(input.sessionId);
	const sessionFile = nonEmptyString(input.sessionFile);
	const activate = input.activate !== false;
	const resolved = await resolveTabSession(
		{ sessionId, sessionFile },
		input.runClient ?? "web",
		input.enableDevPlugins === true,
	);
	const requestedTitle = nonEmptyString(input.title);
	let openedTabId: string | undefined;
	const registry = await updateSessionTabsRegistry(current => {
		const now = isoNow(options.now);
		const existing = current.tabs.find(tab => tab.sessionId === resolved.sessionId);
		const title = requestedTitle ?? resolved.title ?? existing?.title;
		const incoming: SessionTabRecord = {
			id: existing?.id ?? `tab-${randomUUID()}`,
			sessionId: resolved.sessionId,
			...(resolved.sessionFile ? { sessionFile: resolved.sessionFile } : {}),
			cwd: resolved.cwd || existing?.cwd || "",
			workspace: resolved.workspace || resolved.projectRoot || existing?.workspace || resolved.cwd || "",
			projectRoot: resolved.projectRoot || existing?.projectRoot || resolved.cwd || "",
			...(title ? { title } : {}),
			order: existing?.order ?? current.tabs.length,
			createdAt: existing?.createdAt ?? now,
			updatedAt: now,
			...(existing?.lastActiveAt ? { lastActiveAt: existing.lastActiveAt } : {}),
		};
		if (existing) {
			openedTabId = existing.id;
			const merged: SessionTabRecord = {
				...existing,
				...incoming,
				createdAt: existing.createdAt,
			};
			const changed = !sameTabRecord(existing, merged);
			if (changed) Object.assign(existing, merged);
			if (activate && (!current.activeTabId || current.activeTabId !== existing.id || changed)) {
				activateRecord(current, existing, now);
				current.revision += 1;
			} else if (changed) {
				current.revision += 1;
			}
		} else {
			openedTabId = incoming.id;
			current.tabs.push(incoming);
			if (activate) activateRecord(current, incoming, now);
			current.revision += 1;
		}
		current.updatedAt = now;
	}, options);
	if (openedTabId === undefined) throw new InvalidSessionTabsRequestError("session tab was not stored");
	const view = await buildSessionTabsView(registry);
	const tab = view.tabs.find(entry => entry.id === openedTabId);
	return {
		view,
		tabId: openedTabId,
		sessionId: tab?.sessionId ?? resolved.sessionId,
		cwd: tab?.cwd ?? resolved.cwd,
		workspace: tab?.workspace ?? resolved.workspace,
	};
}

/** Outcome of activating or closing one tab. */
export interface SessionTabMutationResult {
	readonly view: SessionTabsView;
	readonly tabId: string;
	readonly sessionId: string;
	readonly cwd: string;
	readonly workspace: string;
}

/** Activate one tab under an optional optimistic revision. */
export async function activateSessionTab(
	tabId: string,
	revision?: number,
	options: SessionTabsOptions = {},
): Promise<SessionTabMutationResult> {
	const wanted = nonEmptyString(tabId);
	if (!wanted) throw new InvalidSessionTabsRequestError("tabId is required");
	const expected = normalizeRevision(revision);
	let target: SessionTabRecord | undefined;
	const registry = await updateSessionTabsRegistry(current => {
		if (expected !== undefined && current.revision !== expected) {
			throw new SessionTabsRevisionConflictError(current.revision);
		}
		const tab = current.tabs.find(entry => entry.id === wanted);
		if (!tab) throw new InvalidSessionTabsRequestError(`Unknown tab id: ${wanted}`);
		target = tab;
		if (current.activeTabId === tab.id) return;
		const now = isoNow(options.now);
		activateRecord(current, tab, now);
		current.revision += 1;
		current.updatedAt = now;
	}, options);
	if (target === undefined) throw new InvalidSessionTabsRequestError(`Unknown tab id: ${wanted}`);
	return {
		view: await buildSessionTabsView(registry),
		tabId: wanted,
		sessionId: target.sessionId,
		cwd: target.cwd,
		workspace: target.workspace,
	};
}

/** Close one tab view under an optional optimistic revision; never stops the session. */
export async function closeSessionTab(
	tabId: string,
	revision?: number,
	options: SessionTabsOptions = {},
): Promise<SessionTabMutationResult> {
	const wanted = nonEmptyString(tabId);
	if (!wanted) throw new SessionTabNotFoundError(tabId);
	const expected = normalizeRevision(revision);
	let removed: SessionTabRecord | undefined;
	const registry = await updateSessionTabsRegistry(current => {
		if (expected !== undefined && current.revision !== expected) {
			throw new SessionTabsRevisionConflictError(current.revision);
		}
		const index = current.tabs.findIndex(tab => tab.id === wanted);
		if (index < 0) throw new SessionTabNotFoundError(wanted);
		removed = current.tabs[index]!;
		current.tabs.splice(index, 1);
		current.tabs = current.tabs.map((tab, order) => ({ ...tab, order }));
		if (current.activeTabId === removed.id) {
			const next = current.tabs[Math.min(index, current.tabs.length - 1)];
			current.activeTabId = next?.id ?? null;
			current.activeSessionId = next?.sessionId ?? null;
		}
		current.revision += 1;
		current.updatedAt = isoNow(options.now);
	}, options);
	if (removed === undefined) throw new SessionTabNotFoundError(wanted);
	return {
		view: await buildSessionTabsView(registry),
		tabId: wanted,
		sessionId: removed.sessionId,
		cwd: removed.cwd,
		workspace: removed.workspace,
	};
}

function normalizeRevision(revision: number | undefined): number | undefined {
	if (revision === undefined) return undefined;
	if (typeof revision !== "number" || !Number.isFinite(revision) || revision < 0) {
		throw new InvalidSessionTabsRequestError("revision must be a nonnegative number");
	}
	return Math.floor(revision);
}

export async function handleOpenTab(req: Request, options: SessionTabsOptions = {}): Promise<Response> {
	let body: { sessionId?: unknown; sessionFile?: unknown; activate?: unknown; title?: unknown };
	try {
		body = (await req.json()) as typeof body;
	} catch {
		return json({ error: "Invalid JSON body" }, 400);
	}
	if (!body || typeof body !== "object" || Array.isArray(body)) {
		return json({ error: "Invalid request body" }, 400);
	}
	const sessionId = nonEmptyString(body.sessionId);
	const sessionFile = nonEmptyString(body.sessionFile);
	const activate = body.activate !== false;
	const runClient = clientFromHeaderValue(req.headers.get(SESSION_CLIENT_HEADER)) ?? "web";
	const enableDevPlugins = hasDevPluginsCapability(req.headers);
	const requestedTitle = nonEmptyString(body.title);
	try {
		const result = await openSessionTab(
			{ sessionId, sessionFile, title: requestedTitle, activate, runClient, enableDevPlugins },
			options,
		);
		return json(result.view);
	} catch (error) {
		if (error instanceof InvalidSessionTabsRequestError) return json({ error: error.message }, 400);
		if (error instanceof SessionTabNotFoundError) {
			return json({ error: error.message, code: "session-not-found" }, 404);
		}
		if (error instanceof SessionOwnedElsewhereError) {
			return json({ error: error.message, code: "session-owned-elsewhere" }, 409);
		}
		if (error instanceof SessionDeletedError) return json({ error: "Session not found" }, 404);
		logger.error("web-gateway: open tab failed", { sessionId, sessionFile, error: String(error) });
		return json({ error: String(error) }, 500);
	}
}

function parseTabOrder(value: unknown, registry: SessionTabsRegistry): string[] | null {
	if (!Array.isArray(value) || !value.every(entry => typeof entry === "string")) return null;
	const currentIds = new Set(registry.tabs.map(tab => tab.id));
	if (value.length !== registry.tabs.length || new Set(value).size !== value.length) return null;
	if (!value.every(id => currentIds.has(id))) return null;
	return value as string[];
}

export async function handlePatchTabs(req: Request, options: SessionTabsOptions = {}): Promise<Response> {
	let body: { revision?: unknown; activeTabId?: unknown; order?: unknown };
	try {
		body = (await req.json()) as typeof body;
	} catch {
		return json({ error: "Invalid JSON body" }, 400);
	}
	if (!body || typeof body !== "object" || Array.isArray(body)) {
		return json({ error: "Invalid request body" }, 400);
	}
	if (typeof body.revision !== "number" || !Number.isFinite(body.revision) || body.revision < 0) {
		return json({ error: "revision is required" }, 400);
	}
	const requestedRevision = Math.floor(body.revision);
	try {
		const registry = await updateSessionTabsRegistry(current => {
			if (current.revision !== requestedRevision) {
				throw new SessionTabsRevisionConflictError(current.revision);
			}
			const now = isoNow(options.now);
			let changed = false;
			if (body.order !== undefined) {
				const order = parseTabOrder(body.order, current);
				if (!order) throw new InvalidSessionTabsRequestError("order must list every tab id exactly once");
				const byId = new Map(current.tabs.map(tab => [tab.id, tab]));
				current.tabs = order.map((id, index) => ({ ...byId.get(id)!, order: index, updatedAt: now }));
				changed = true;
			}
			if (body.activeTabId !== undefined) {
				if (body.activeTabId !== null && typeof body.activeTabId !== "string") {
					throw new InvalidSessionTabsRequestError("activeTabId must be a tab id or null");
				}
				if (body.activeTabId === null) {
					if (current.activeTabId !== null) {
						current.activeTabId = null;
						current.activeSessionId = null;
						changed = true;
					}
				} else {
					const tab = current.tabs.find(entry => entry.id === body.activeTabId);
					if (!tab) throw new InvalidSessionTabsRequestError(`Unknown tab id: ${body.activeTabId}`);
					if (current.activeTabId !== tab.id) {
						activateRecord(current, tab, now);
						changed = true;
					}
				}
			}
			if (!changed) return;
			current.revision += 1;
			current.updatedAt = now;
		}, options);
		return json(await buildSessionTabsView(registry));
	} catch (error) {
		if (error instanceof SessionTabsRevisionConflictError) {
			const current = await loadSessionTabsRegistry(options);
			const view = await buildSessionTabsView(current);
			return json(
				{
					...view,
					error: error.message,
					code: "revision-conflict",
					revision: current.revision,
				},
				409,
			);
		}
		if (error instanceof InvalidSessionTabsRequestError) return json({ error: error.message }, 400);
		logger.error("web-gateway: patch tabs failed", { error: String(error) });
		return json({ error: String(error) }, 500);
	}
}

export async function handleDeleteTab(tabId: string, options: SessionTabsOptions = {}): Promise<Response> {
	try {
		// Removing a tab is view/registry-only: the backend session wrapper (and any
		// running turn) is left completely untouched.
		const result = await closeSessionTab(tabId, undefined, options);
		return json(result.view);
	} catch (error) {
		if (error instanceof SessionTabNotFoundError) return json({ error: "Tab not found" }, 404);
		logger.error("web-gateway: delete tab failed", { tabId, error: String(error) });
		return json({ error: String(error) }, 500);
	}
}
