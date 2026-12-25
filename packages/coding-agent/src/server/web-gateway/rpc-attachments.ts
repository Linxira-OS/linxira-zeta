/**
 * Live RPC attachments per hosted session (ADR-0203).
 *
 * Each WebSocket attach mints an opaque server-chosen id. The registry is the
 * ownership point for explicit revocation: a handoff, takeover or wrapper
 * disposal moves the session, so every attachment registered for it is removed
 * from this map *before* its socket is closed. Removal first is what stops an
 * old attachment from receiving a later command or event even when the close
 * itself throws.
 *
 * A normal socket close releases only its own record. Multiple attachments for
 * one session are legitimate (TUI + Pages + Team).
 */
import { randomUUID } from "node:crypto";
import { RPC_ATTACHMENT_REVOKED_CLOSE_CODE, RPC_ATTACHMENT_REVOKED_REASON } from "../../modes/rpc/rpc-attach-close";

/** One live attach; the id appears in the `ready` frame. */
export interface RpcAttachment {
	readonly id: string;
	/** Mutable: a wrapper fork re-keys its session under a new id. */
	sessionId: string;
}

/** Closes the attachment's socket with the given application close code. */
export type RpcAttachmentRevoker = (code: number, reason: string) => void;

interface AttachmentRecord {
	readonly attachment: RpcAttachment;
	readonly revoke: RpcAttachmentRevoker;
}

/** Session id → attachment id → record; module-level because the gateway process is long-lived. */
const attachmentsBySession = new Map<string, Map<string, AttachmentRecord>>();

/** Mint an attachment id and register its revoker under the session it attaches to. */
export function registerRpcAttachment(sessionId: string, revoke: RpcAttachmentRevoker): RpcAttachment {
	const attachment: RpcAttachment = { id: randomUUID(), sessionId };
	let records = attachmentsBySession.get(sessionId);
	if (!records) {
		records = new Map();
		attachmentsBySession.set(sessionId, records);
	}
	records.set(attachment.id, { attachment, revoke });
	return attachment;
}

/** Normal close: drop this attachment only. Idempotent. */
export function releaseRpcAttachment(attachment: RpcAttachment): void {
	const records = attachmentsBySession.get(attachment.sessionId);
	if (!records) return;
	records.delete(attachment.id);
	if (records.size === 0) attachmentsBySession.delete(attachment.sessionId);
}

/**
 * The session moved: remove every attachment for it, then close each socket
 * with 4009. A throwing close is swallowed; the record is already gone, so the
 * attachment cannot receive anything later. Returns how many were revoked.
 */
export function revokeRpcAttachments(sessionId: string): number {
	const records = attachmentsBySession.get(sessionId);
	if (!records) return 0;
	attachmentsBySession.delete(sessionId);
	let revoked = 0;
	for (const record of records.values()) {
		revoked += 1;
		try {
			record.revoke(RPC_ATTACHMENT_REVOKED_CLOSE_CODE, RPC_ATTACHMENT_REVOKED_REASON);
		} catch {
			// Already closed or the transport refused; unregistration stands.
		}
	}
	return revoked;
}

/**
 * The wrapper followed its inner session to a new id (fork). Keep existing
 * attachments revocable under the id a later disposal will use.
 */
export function moveRpcAttachments(fromSessionId: string, toSessionId: string): void {
	if (fromSessionId === toSessionId) return;
	const records = attachmentsBySession.get(fromSessionId);
	if (!records) return;
	attachmentsBySession.delete(fromSessionId);
	let target = attachmentsBySession.get(toSessionId);
	if (!target) {
		target = new Map();
		attachmentsBySession.set(toSessionId, target);
	}
	for (const [id, record] of records) {
		// The revoker closure holds the same object, so a normal close after the
		// fork still releases the record from its new bucket.
		record.attachment.sessionId = toSessionId;
		target.set(id, record);
	}
}

/** Test isolation: the registry is process-wide, like the gateway. */
export function __resetRpcAttachmentsForTests(): void {
	attachmentsBySession.clear();
}
