/**
 * Resolve which already-running Zeta backend hosts a session that is live on
 * this machine.
 *
 * Startup auto-attach (the standalone `zeta` launcher) and `/local`/`/quit`
 * migration must never guess by cwd alone: two different conversations can
 * share a directory, while one conversation can move between segment files.
 * A live backend reports its hosted sessions cheaply on `GET /api/sessions/live`;
 * we match by canonical conversation id, segment id, or normalized file path.
 *
 * Hard invariant: discovery here only probes registered, healthy, same-version
 * hosts. It never starts a host (no ensureHost) and never writes.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { VERSION } from "@linxiraos/pi-utils";
import { readSessionHeaderIdentitySync } from "../session/session-header-id";
import { isSessionLeaseHeld } from "../session/session-storage";
import { type BackendLiveSession, type BackendTarget, BackendClient, discoverBackends } from "./client";

export interface LiveSessionQuery {
	/** Canonical conversation id (or historical segment alias). */
	sessionId?: string;
	conversationId?: string;
	/** Current JSONL segment id / header id. */
	segmentId?: string;
	/** Absolute path of the session's JSONL file. */
	sessionFile?: string;
}

export interface LiveOwnerMatch {
	readonly target: BackendTarget;
	readonly live: BackendLiveSession;
}

export type LiveOwnerResolution =
	| { kind: "none" }
	| { kind: "owner"; match: LiveOwnerMatch }
	| { kind: "ambiguous"; matches: LiveOwnerMatch[] };

export interface LiveSessionLookupOptions {
	url?: string;
	env?: Record<string, string | undefined>;
	registryFile?: string;
	timeoutMs?: number;
	fetchImpl?: typeof fetch;
	/** Test/injection seam; defaults to `discoverBackends`. */
	discoverAll?: typeof discoverBackends;
}

function normalizeFileKey(filePath: string): string {
	const resolved = path.resolve(filePath).replace(/\\/g, "/");
	return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

/** Whether one live backend session is the query's conversation. Never matches cwd alone. */
export function liveSessionMatchesQuery(live: BackendLiveSession, query: LiveSessionQuery): boolean {
	const ids = new Set<string>();
	for (const value of [query.sessionId, query.conversationId, query.segmentId]) {
		if (typeof value === "string" && value.length > 0) ids.add(value);
	}
	if (ids.size > 0) {
		const liveIds = [live.id, live.conversationId, live.segmentId].filter(
			(value): value is string => typeof value === "string" && value.length > 0,
		);
		for (const liveId of liveIds) {
			if (ids.has(liveId)) return true;
		}
	}
	if (query.sessionFile && typeof live.sessionFile === "string" && live.sessionFile.length > 0) {
		if (normalizeFileKey(live.sessionFile) === normalizeFileKey(query.sessionFile)) return true;
	}
	return false;
}

export function describeLiveOwnerMatch(match: LiveOwnerMatch): string {
	const gateway = match.target.identity.gatewayUrl ?? match.target.baseUrl;
	return `pid ${match.target.identity.pid} v${match.target.identity.version} at ${gateway} (session ${match.live.id})`;
}

export function formatAmbiguousLiveOwnerMessage(subject: string, matches: readonly LiveOwnerMatch[]): string {
	return (
		`${subject} is live on ${matches.length} Zeta backends:\n` +
		matches.map(match => `  - ${describeLiveOwnerMatch(match)}`).join("\n") +
		"\nAttach to one explicitly with `zetacode --attach-session <id> --backend-url <url>` or close the others."
	);
}

/** Probe registered same-version backends for live sessions matching `query`. */
export async function findLiveSessionOwners(
	query: LiveSessionQuery,
	options: LiveSessionLookupOptions = {},
): Promise<LiveOwnerMatch[]> {
	const discoverAll = options.discoverAll ?? discoverBackends;
	let targets: BackendTarget[];
	try {
		targets = await discoverAll({
			url: options.url,
			env: options.env ?? process.env,
			timeoutMs: options.timeoutMs,
			fetchImpl: options.fetchImpl,
			registryFile: options.registryFile,
		});
	} catch {
		return [];
	}
	const sameVersion = targets.filter(target => target.identity.version === VERSION);
	const matches: LiveOwnerMatch[] = [];
	const seen = new Set<string>();
	for (const target of sameVersion) {
		try {
			const client = new BackendClient(target.baseUrl, options.fetchImpl ?? fetch);
			const { sessions } = await client.listLiveSessions();
			for (const live of sessions) {
				if (!liveSessionMatchesQuery(live, query)) continue;
				const key = `${target.identity.pid}:${live.id}`;
				if (seen.has(key)) continue;
				seen.add(key);
				matches.push({ target, live });
			}
		} catch {
			// A backend that cannot answer its live list is not an owner candidate.
		}
	}
	return matches;
}

export async function resolveLiveSessionOwner(
	query: LiveSessionQuery,
	options: LiveSessionLookupOptions = {},
): Promise<LiveOwnerResolution> {
	const matches = await findLiveSessionOwners(query, options);
	if (matches.length === 0) return { kind: "none" };
	if (matches.length === 1) return { kind: "owner", match: matches[0]! };
	return { kind: "ambiguous", matches };
}

export interface StartupLiveOwnerOptions extends LiveSessionLookupOptions {
	/** JSONL file the launch selected/resumed. */
	sessionFile?: string;
	/** Canonical conversation id known to the manager, when any. */
	sessionId?: string;
	/** Header segment id override (defaults to the file header). */
	segmentId?: string;
	/** Test seam for the ownership lease probe. */
	leaseProbe?: (segmentId: string) => boolean | null;
}

export type StartupLiveOwnerResult =
	/** No target file, file not on disk, or lease free: stay local. */
	| { kind: "local" }
	/** Exactly one same-version backend hosts the target session. */
	| { kind: "attach"; match: LiveOwnerMatch; file: string; segmentId: string; conversationId: string }
	/** More than one backend claims the session; refuse to guess. */
	| { kind: "ambiguous"; matches: LiveOwnerMatch[]; file: string; segmentId: string; conversationId: string }
	/** Lease is held (or unprobeable) but no same-version backend reports a live owner. */
	| {
			kind: "owned-elsewhere";
			file: string;
			segmentId: string;
			conversationId: string;
			lease: true | null;
	  };

/**
 * Startup decision for a selected session file: when its segment lease is
 * held, find the unique already-running same-version backend that hosts it.
 * Never probes hosts when the lease is free, and never starts a host.
 */
export async function resolveStartupSessionOwner(options: StartupLiveOwnerOptions): Promise<StartupLiveOwnerResult> {
	if (!options.sessionFile) return { kind: "local" };
	const file = path.resolve(options.sessionFile);
	if (!fs.existsSync(file)) return { kind: "local" };
	const identity = readSessionHeaderIdentitySync(file);
	if (!identity) return { kind: "local" };
	const segmentId = identity.id;
	const conversationId =
		identity.conversationId ?? (options.sessionId && options.sessionId.length > 0 ? options.sessionId : segmentId);
	const lease = options.leaseProbe ? options.leaseProbe(segmentId) : isSessionLeaseHeld(segmentId);
	if (lease === false) return { kind: "local" };
	const query: LiveSessionQuery = {
		sessionId: options.sessionId ?? conversationId,
		conversationId,
		segmentId,
		sessionFile: file,
	};
	const matches = await findLiveSessionOwners(query, options);
	if (matches.length === 1) {
		return { kind: "attach", match: matches[0]!, file, segmentId, conversationId };
	}
	if (matches.length > 1) {
		return { kind: "ambiguous", matches, file, segmentId, conversationId };
	}
	return { kind: "owned-elsewhere", file, segmentId, conversationId, lease };
}
