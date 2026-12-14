# 0142. Canonical session identity

- **Status:** Accepted
- **Date:** 2026-12-14
- **Deciders:** Zeta owner
- **Links:** [0125](0125-zetacode-host-owns-sessions.md), [0139](0139-standalone-first-serve-optional.md), [session identity](../../packages/coding-agent/src/session/session-identity.ts), [session manager](../../packages/coding-agent/src/session/session-manager.ts)

## Context

A transcript is one JSONL file, and its header `id` was treated as the
session's identity. Compaction and contested-file moves continue the same
conversation in a **new** file, though, so `#moveOffSessionFile` minted a new
`id` each time. Everything keyed by that id then disagreed about what "the
session" was: a backend registered the pre-compaction id, an attach client
replicated it, and the post-compaction conversation could not be resumed or
attached by the id the user still held. Listing showed one row per file, so
one conversation appeared several times and its size/turns were split.

The file id cannot simply be made immutable: the filename and
`continuationOf` links name a file, old readers verify the header id, and
file leases must distinguish two files. The conversation needs an identity
separate from the file that happens to hold it.

## Decision

1. **One conversation, one immutable `conversationId`.** It is minted once,
   with the existing UUIDv7 helper (`mintSessionId`), when the conversation
   starts. Compaction, contested-file moves, and `continuationOf` rotation
   preserve it. A fork or explicit branch is a new conversation and mints a
   new one, keeping `parentSession` ancestry.
2. **Each JSONL file is a segment.** `segmentId` changes per file. The legacy
   header `id` remains the segment id for file compatibility (filename, file
   leases, `continuationOf`, old readers). Header v4 records both:
   `conversationId`, `segmentId`, `identityHash`, `createdAt`, plus the
   existing `timestamp` (this file's creation time) and optional
   `parentSession` / `continuationOf`. `id` and `segmentId` carry the same
   value; `id` is authoritative.
3. **Integrity hash.** `identityHash` is a header-integrity hash over the
   immutable identity inputs, not a transcript content hash:

   ```
   identityHash = "sha256:" + sha256(
     "zeta-session-v1\n" + conversationId + "\n" + createdAt + "\n" + rootOrigin
   )
   ```

   `createdAt` is the conversation creation time (`header.createdAt`), stable
   across segments. `rootOrigin` is the stable origin representation:
   the empty string for a personal session, else the normalized
   `SessionOrigin` (`kind`, `channel`, `chatId`, `botSessionId`,
   `workspaceAlias`, `agentId`, `bindingId`) as JSON in that fixed field
   order, omitting absent fields. A malformed origin normalizes to personal.
   Opening a v4 header that records a hash verifies it and rejects a mismatch;
   a v4 header written before the stamp (or by a version-only writer) has no
   hash and is handled as legacy.
4. **Legacy v3-and-older headers are never rewritten for identity.** Their
   canonical id is derived by walking `continuationOf` back to the earliest
   segment still on disk; that segment's id and creation time are the
   conversation's. Every historical segment id stays an alias that resolves
   forward to the current segment. Migration stops at v3; only a new segment
   written for an existing conversation gets v4 fields.
5. **External identity is the canonical id.** `SessionInfo.id`, the web/TSP
   session DTO, backend registry keys, resume/attach keys, and session-change
   detection use `conversationId`. The file path stays a separate field.
   `--resume`, `/resume`, and `--attach-session` accept the canonical id and
   any historical segment id, resolving to the current segment. The backend
   listing exposes historical ids as aliases, never attach-replica ids:
   a replica is a local recovery mirror, not a resumable session.
6. **Listing collapses a conversation.** Segments linked by `continuationOf`
   (or sharing a v4 `conversationId`) render as one row: summed JSONL size,
   summed message/assistant-turn counts, oldest title/first prompt, and the
   newest segment's mode, model, status, path and modified time. An unrotated
   session is unchanged.
7. Session modes remain `normal` / `vibe` / `team` with plan/goal detail.
   Roleplay is not a session mode and this decision adds none.

## Consequences

- Compaction no longer invalidates a resume/attach key; a running backend and
  an attach client keep one identity across segment rotation.
- Two ids now exist on disk. Readers that need the file must use `id` /
  `segmentId`; readers that name the conversation must use `conversationId`.
  Mixing them is the main compatibility hazard this ADR records.
- A v4 hash binds the conversation id, creation time, and origin. Changing
  origin (`setOrigin`) recomputes it. Metadata such as title, cwd, or entries
  is not covered: this detects a corrupted/edited header identity, not a
  rewritten transcript.
- Legacy files stay byte-identical on open. Alias resolution depends on the
  old segment still being reachable by `continuationOf` or by a listing scan;
  a deleted ancestor leaves the earliest reachable segment as canonical.
- Attach replicas retain a standalone random identity, are excluded from
  pickers, gateway listings, and resume-id lookup, and are valid only as
  recovery transcripts.

## Alternatives

- **Make the file header `id` immutable and reuse it across files.** Rejected:
  one id would name two files simultaneously, breaking file leases,
  `continuationOf`, filenames, and old readers.
- **Rewrite legacy files with a canonical id.** Rejected: rewriting user
  transcripts for a hotfix is irreversible and unnecessary; deriving the id
  keeps old files untouched.
- **Hash the transcript content.** Rejected: the contract is header identity;
  a content hash would change on every append and force full reads on open.
- **Advertise replica ids as sessions.** Rejected: the backend row already
  names the work; a replica id would let a new attach auto-select a mirror.

## Links

- [Identity helpers](../../packages/coding-agent/src/session/session-identity.ts)
- [Session header and version](../../packages/coding-agent/src/session/session-entries.ts)
- [Segment move and lifecycle](../../packages/coding-agent/src/session/session-manager.ts)
- [Listing and resume resolution](../../packages/coding-agent/src/session/session-listing.ts)
- [Backend attach](../../packages/coding-agent/src/backend/attach-link.ts)
