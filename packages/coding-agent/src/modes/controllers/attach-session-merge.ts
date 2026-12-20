import { isAttachReplicaPath } from "../../session/attach-replica-path";
import type { SessionInfo } from "../../session/session-listing";
import { compareSessionRecency, type SessionSelectorEntry } from "../view-model/overlays/session-selector";
import { mergeLivenessFacts } from "../view-model/overlays/session-liveness";

/** Adapt a local session row to the picker row shape shared with backend rows. */
export function sessionInfoToSelectorEntry(info: SessionInfo): SessionSelectorEntry {
	return {
		path: info.path,
		id: info.id,
		...(info.segmentId ? { segmentId: info.segmentId } : {}),
		cwd: info.cwd,
		...(info.title ? { title: info.title } : {}),
		created: info.created,
		modified: info.modified,
		size: info.size,
		firstMessage: info.firstMessage,
		allMessagesText: info.allMessagesText,
		...(info.status ? { status: info.status } : {}),
		...(info.mode ? { mode: info.mode } : {}),
		...(info.modeDetail ? { modeDetail: info.modeDetail } : {}),
		...(info.model ? { model: info.model } : {}),
		...(info.continuationCount ? { continuationCount: info.continuationCount } : {}),
		...(info.parentSessionPath ? { parentSessionPath: info.parentSessionPath } : {}),
		...(info.branch ? { branch: info.branch } : {}),
	};
}

/**
 * Merge backend rows with the client's local session tree. Backend rows win on
 * an id collision because they carry the live title and branch; replicas are
 * never listed. The result is newest-first for the picker.
 */
export function mergeAttachSessions(
	backend: readonly SessionSelectorEntry[],
	local: readonly SessionSelectorEntry[],
): SessionSelectorEntry[] {
	const byId = new Map<string, SessionSelectorEntry>();
	for (const entry of backend) {
		if (isAttachReplicaPath(entry.path)) continue;
		byId.set(entry.id, entry);
	}
	for (const entry of local) {
		if (isAttachReplicaPath(entry.path)) continue;
		const current = byId.get(entry.id);
		if (current) {
			byId.set(entry.id, mergeLivenessFacts(current, entry));
			continue;
		}
		byId.set(entry.id, entry);
	}
	return [...byId.values()].sort(compareSessionRecency);
}
