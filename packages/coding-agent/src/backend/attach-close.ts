/**
 * Close policy for the attach control plane (ADR-0204).
 *
 * `4009` is explicit revocation because the session moved (local handoff, a
 * Team/remote takeover, or wrapper disposal), not a dropped network
 * connection. The client gets one reattach attempt; a second revocation is
 * terminal so a non-transient close cannot turn into a retry storm.
 */
import { RPC_ATTACHMENT_REVOKED_CLOSE_CODE } from "../modes/rpc/rpc-attach-close";

export type AttachmentCloseAction = "retry" | "reattach-once" | "stop";

export function attachmentCloseAction(code: number | undefined, reattachUsed: boolean): AttachmentCloseAction {
	if (code !== RPC_ATTACHMENT_REVOKED_CLOSE_CODE) return "retry";
	return reattachUsed ? "stop" : "reattach-once";
}
