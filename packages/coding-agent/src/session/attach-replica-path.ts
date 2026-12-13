/**
 * Attach replicas are local mirrors named `<backend-session-id>-<replica-id>.jsonl`.
 * They are a valid standalone transcript for recovery, but they are not a
 * conversation a picker should list: the backend row (or the canonical local
 * file) already names the same work. Timestamped forks and continuations never
 * use this shape.
 */
const ATTACH_REPLICA_BASENAME =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jsonl$/i;

/** True when `filePath` names an attach-mode replica mirror. */
export function isAttachReplicaPath(filePath: string | null | undefined): boolean {
	if (!filePath) return false;
	const base = filePath.replace(/\\/g, "/").split("/").pop() ?? "";
	return ATTACH_REPLICA_BASENAME.test(base);
}
