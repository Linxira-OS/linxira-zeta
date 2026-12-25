# 0204. RPC attach identity and revocation

- **Status:** Proposed — additive attachment id/revocation implemented locally (merge `c0c6dce88ca`); owner acceptance of the close-code contract pending
- **Date:** 2026-12-25
- **Deciders:** Zeta owner (D2 request); implementation defaults delegated to the main agent
- **Links:** [0174](0174-liveness-safe-attach-and-cross-host-resume.md), [0125](0125-zetacode-host-owns-sessions.md), [0200](0200-terminal-rail-agent-section.md), [0139](0139-standalone-first-serve-optional.md), [pi-rust D1 survey](../rust-kernel-investigation.md#6-d1-transportcontract-candidate-list-2026-12-25)

## Context

ADR-0174 made attach liveness-safe and cross-host resume possible. Several
surfaces can hold an RPC WebSocket for the same backend session at once: the
attached TUI, a Pages/terminal view, and a Team/remote takeover. Today the
socket is the only identity; a handoff, takeover or wrapper disposal can leave
an older socket with no revocable identity. That socket can still receive
events and, depending on the path, admit a command after the new owner took
over. This is a stale-driver hazard, not a remote authentication boundary: the
RPC plane is loopback/ticket-gated.

The D1 read-only survey of `yannelli/pi-rust` v0.12.41 (`af99c6c`) found the
smallest transferable contract: mint a distinct attachment id per attach, track
attachments per session, and make explicit release/revocation close the old
attachments. Zeta already has the session ownership and multi-surface model, so
this is an additive extension, not a pi-style exclusive triple on every call.

## Decision

1. **Attachment identity is additive.** Each successful RPC WebSocket attach
   mints an opaque, server-chosen `attachmentId`. The initial `ready` frame
   carries it as an optional field; older clients ignore unknown fields. No
   client-supplied target is required, and multiple attachments per session
   remain legitimate (TUI + Pages + Team).
2. **Per-session attachment registry.** The backend tracks live attachments by
   session and attachment id. A normal socket close removes its own record. No
   attachment token is persisted or exposed outside the authenticated socket.
3. **Revocation is explicit.** When the backend hands off, a Team/remote
   takeover replaces the owner, or the owning wrapper is disposed, the old
   attachments are closed with the dedicated application close code **4009**
   and reason `attachment revoked: session moved`. The session and its durable
   state are not disposed by an attachment close.
4. **The close is the signal.** This slice does not add a second attachment
   event stream or enforce exact-target fencing on every request. The client
   maps 4009 to “session moved; reattach once”, never a blind retry loop. The
   `ready` id is diagnostic/fencing data for this slice.
5. **No TSP change.** This is the session RPC plane, not the terminal
   presentation contract; `packages/wire/src/tsp.ts` stays untouched.

## Implementation status

Implemented locally by the D2 slice (merge `c0c6dce88ca`): `rpc-attachments.ts` mints
a per-attach id and registers the revoker; `ready` carries the optional
`attachmentId`; `AgentSessionWrapper` disposal and fork move/revoke the
attachments; `rpc-ws` releases its own record on normal close and closes
revoked sockets with 4009 before unregistering. The attach client maps 4009 to
one reattach, then stops, while ordinary transport closes keep the existing
reconnect behavior. Focused tests: `rpc-attachment-revocation` (9) and the
gateway attach roundtrip; `bun run check:ts` passes. The ADR remains Proposed
until the owner accepts the 4009 close contract as a stable client surface.

## Consequences

- A stale driver can be told to stop without killing the backend session or the
  other attached surfaces.
- Old clients see an unknown optional field and a new close code; a client that
  does not understand 4009 must not treat it as a transient network failure.
- An explicit revoke is a best-effort close: a socket that cannot close is
  removed from the registry and cannot receive a later command through it.
- The protocol version does not need a bump for the optional field; the close
  code is additive application behavior. The owner still needs to accept the
  code/reason contract before this is a stable client surface.

## Alternatives

- **Enforce one attachment per session (pi triple).** Rejected: it would break
  the deliberate TUI + Pages + Team multi-surface behavior.
- **Add a new attachment event stream.** Deferred: the close code is enough for
  the stale-driver hazard; a second event surface should wait for a consumer.
- **Make the attachment id a bearer credential.** Rejected: it is diagnostic
  and local fencing, not an authentication token.

## Links

- [ADR-0174: liveness-safe attach and cross-host resume](0174-liveness-safe-attach-and-cross-host-resume.md)
- [ADR-0201: remote endpoints, pairing and 2FA](0201-remote-endpoint-device-auth.md)
- [ADR-0139: standalone first, serve optional](0139-standalone-first-serve-optional.md)
- [pi-rust D1 transport survey](../rust-kernel-investigation.md#6-d1-transportcontract-candidate-list-2026-12-25)
