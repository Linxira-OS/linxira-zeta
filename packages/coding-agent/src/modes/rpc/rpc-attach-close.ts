/**
 * Application close codes for the RPC WebSocket attach plane (ADR-0203).
 *
 * The backend owns the session: a normal socket close only detaches. When the
 * session moves (local handoff, a Team/remote takeover, or wrapper disposal),
 * the old attachments are closed explicitly with `4009` instead of looking
 * like a dropped network connection. A client maps that code to one reattach
 * attempt, never to its transport backoff loop.
 */
export const RPC_ATTACHMENT_REVOKED_CLOSE_CODE = 4009;
export const RPC_ATTACHMENT_REVOKED_REASON = "attachment revoked: session moved";
