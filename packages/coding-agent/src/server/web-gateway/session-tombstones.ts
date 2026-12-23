/**
 * Short-lived deletion tombstones for gateway session operations.
 *
 * HTTP deletion and the RPC `delete_session` transition both tear a session
 * down asynchronously (dispose/close, artifact move, cache invalidation). A
 * concurrent open, event stream, command or `startRpcSession` that races that
 * window must fail closed instead of reopening the file being deleted or
 * materializing a fresh header-only JSONL for the same id. After a successful
 * delete the tombstone stays for a small window so late clients still holding
 * the old id get "not found" rather than recreating the session.
 */

import * as path from "node:path";

/** How long a completed deletion keeps rejecting requests for the old id/path. */
export const SESSION_DELETION_TOMBSTONE_MS = 30_000;

interface TombstoneEntry {
	expiresAt: number;
	token: number;
}

const tombstones = new Map<string, TombstoneEntry>();
let nextToken = 1;

function normalizePathKey(filePath: string): string {
	const normalized = process.platform === "win32" ? path.win32.normalize(filePath) : path.posix.normalize(filePath);
	return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function idKey(sessionId: string): string {
	return `id\u0000${sessionId}`;
}

function pathKey(filePath: string): string {
	return `path\u0000${normalizePathKey(filePath)}`;
}

function pruneExpired(now: number): void {
	for (const [key, entry] of tombstones) {
		if (entry.expiresAt <= now) tombstones.delete(key);
	}
}

/**
 * True when `sessionId` or `filePath` was deleted (or is being deleted) inside
 * the tombstone window.
 */
export function isSessionDeleted(sessionId?: string | null, filePath?: string | null): boolean {
	const now = Date.now();
	pruneExpired(now);
	if (sessionId && tombstones.has(idKey(sessionId))) return true;
	if (filePath && tombstones.has(pathKey(filePath))) return true;
	return false;
}

/** True when any identity in `ids` or `filePath` is tombstoned. */
export function isSessionTombstoned(ids: Iterable<string>, filePath?: string | null): boolean {
	if (filePath && isSessionDeleted(undefined, filePath)) return true;
	for (const id of ids) {
		if (isSessionDeleted(id)) return true;
	}
	return false;
}

export interface SessionDeletionTombstone {
	/** Add identities discovered while the deletion is already in flight. */
	add(ids: Iterable<string>, filePath?: string | null): void;
	/** Keep the tombstone for the post-deletion window (refresh from now). */
	commit(): void;
	/** Roll back: the deletion failed, so the session remains reachable. */
	abort(): void;
}

/** Mark a deletion attempt so concurrent gateway operations fail closed. */
export function beginSessionDeletion(
	ids: Iterable<string>,
	filePath?: string | null,
	ttlMs: number = SESSION_DELETION_TOMBSTONE_MS,
): SessionDeletionTombstone {
	const token = nextToken++;
	const keys = new Set<string>();
	for (const id of ids) {
		if (id) keys.add(idKey(id));
	}
	if (filePath) keys.add(pathKey(filePath));
	let expiresAt = Date.now() + ttlMs;
	for (const key of keys) tombstones.set(key, { expiresAt, token });
	return {
		add(extraIds: Iterable<string>, extraFilePath?: string | null): void {
			const now = Date.now();
			expiresAt = Math.max(expiresAt, now + ttlMs);
			for (const id of extraIds) {
				if (!id) continue;
				const key = idKey(id);
				if (keys.has(key)) continue;
				keys.add(key);
				tombstones.set(key, { expiresAt, token });
			}
			if (extraFilePath) {
				const key = pathKey(extraFilePath);
				if (!keys.has(key)) {
					keys.add(key);
					tombstones.set(key, { expiresAt, token });
				}
			}
		},
		commit(): void {
			const nextExpiry = Date.now() + ttlMs;
			for (const key of keys) {
				const current = tombstones.get(key);
				if (current && current.token === token) tombstones.set(key, { expiresAt: nextExpiry, token });
			}
		},
		abort(): void {
			for (const key of keys) {
				if (tombstones.get(key)?.token === token) tombstones.delete(key);
			}
		},
	};
}

/** Test isolation: clear every tombstone. */
export function __resetSessionDeletionTombstonesForTests(): void {
	tombstones.clear();
}
