/**
 * The one conversation-deletion path shared by the TUI resume picker and the
 * Web gateway.
 *
 * Both surfaces describe the same user intent ("delete this conversation") and
 * must reach the same storage semantics: by default the transcript, its
 * artifacts and stale backups move to the shared trash (`~/.zeta/trash`), and
 * the permanent mode removes them outright. Either way this drops the
 * conversation's shared metadata (hidden flag, pin) and its history/stats rows
 * so a later session id reuse or a stale listing cannot resurrect state for a
 * deleted file.
 */
import { isEnoent, logger } from "@linxiraos/pi-utils";

import { purgeDeletedSessionRows } from "./session-db-purge";
import { readSessionHeaderId } from "./session-loader";
import { unpinSession } from "./session-pins";
import { FileSessionStorage, type SessionStorage } from "./session-storage";
import { moveSessionToTrash } from "./session-trash";
import { forgetSessionVisibility } from "./session-visibility";

export type SessionDeleteMode = "trash" | "permanent";

export interface DeleteSessionFilesOptions {
	/** `trash` (default) keeps the transcript recoverable; `permanent` erases it. */
	mode?: SessionDeleteMode;
	/** Storage override for custom session backends (tests, remote stores). */
	storage?: SessionStorage;
	/** Agent/config dir owning pins and visibility metadata. */
	agentDir?: string;
	/**
	 * Extra identities of the same conversation (canonical id, segment aliases)
	 * whose shared metadata must be cleared alongside the header id. Callers
	 * that already dropped the file can pass these so pin/visibility cleanup
	 * still happens after the header is gone.
	 */
	sessionIds?: readonly string[];
}

export interface DeleteSessionFilesResult {
	/** False when a permanent delete found the transcript already gone; metadata cleanup still ran. */
	deleted: boolean;
	sessionId?: string;
}

/**
 * Drop shared metadata (hidden flag, pin) for one or more ids of a deleted
 * conversation. Errors propagate so a delete cannot report success while the
 * shared metadata still pins/hides the next conversation reusing the id.
 */
export async function clearDeletedSessionMetadata(
	sessionIds: string | readonly string[],
	options: { agentDir?: string } = {},
): Promise<void> {
	const raw = typeof sessionIds === "string" ? [sessionIds] : sessionIds;
	const ids = [...new Set(raw.map(id => id.trim()).filter(id => id.length > 0))];
	for (const sessionId of ids) {
		await forgetSessionVisibility(sessionId, options.agentDir);
		await unpinSession(sessionId, options.agentDir);
	}
}

/**
 * Delete one conversation by transcript path. Missing files are a successful
 * no-op, matching the picker's ENOENT-is-success behavior.
 */
export async function deleteSessionFiles(
	sessionPath: string,
	options: DeleteSessionFilesOptions = {},
): Promise<DeleteSessionFilesResult> {
	let sessionId: string | undefined;
	try {
		sessionId = await readSessionHeaderId(sessionPath);
	} catch (error) {
		logger.warn("Failed to read session header before delete", { sessionPath, error: String(error) });
	}
	const storage = options.storage ?? new FileSessionStorage();
	const mode = options.mode ?? "trash";
	const metadataIds = new Set<string>();
	if (sessionId) metadataIds.add(sessionId);
	for (const id of options.sessionIds ?? []) {
		if (id.trim().length > 0) metadataIds.add(id.trim());
	}
	let deleted = true;
	if (mode === "permanent") {
		try {
			await storage.deleteSessionWithArtifacts(sessionPath);
		} catch (error) {
			if (!isEnoent(error)) throw error;
			// Already removed (for example AgentSession.newSession({drop:true})
			// dropped it first). Treat ENOENT as success; the purge below still
			// clears rows under every known id.
			deleted = false;
		}
	} else {
		// FileStorage owns the trash move; alternate storage backends that do not
		// implement it still share the same filesystem trash primitive.
		const trash = (
			storage as Partial<{
				moveSessionWithArtifactsToTrash(path: string): Promise<{ moved: boolean; entry: unknown | null }>;
			}>
		).moveSessionWithArtifactsToTrash;
		const moved = trash ? await trash.call(storage, sessionPath) : await moveSessionToTrash(sessionPath);
		deleted = moved.moved || moved.entry === null;
	}
	// Purge history/stats rows for the header id AND every canonical/segment
	// alias the caller knows: the storage helper only resolves the header id,
	// while titles/history may be indexed under the canonical conversation id.
	if (metadataIds.size === 0) {
		purgeDeletedSessionRows(sessionPath);
	} else {
		for (const id of metadataIds) purgeDeletedSessionRows(sessionPath, { sessionId: id });
	}
	if (metadataIds.size > 0) await clearDeletedSessionMetadata([...metadataIds], { agentDir: options.agentDir });
	return { deleted, ...(sessionId ? { sessionId } : {}) };
}
