# 0144. Carry the compaction count across transcript segments

- **Status:** Accepted
- **Date:** 2026-12-14
- **Deciders:** Zeta owner
- **Links:** [0142](0142-session-identity-canonical.md), [session manager](../../packages/coding-agent/src/session/session-manager.ts), [status line](../../packages/coding-agent/src/modes/interactive/status-line.ts)

## Context

Compaction rotates a conversation into a new JSONL segment and writes only
the latest compaction entry plus its retained tail. `SessionManager` counted
compaction entries in the loaded file only, so a status line could show `×1`
after the conversation had compacted many times. The resume picker separately
counts continuation files; its old “rotations” label made that file-segment
count easy to confuse with the compaction count.

## Decision

1. A v4 segment header may carry `compactionCountBase`, the number of
   compactions in earlier continuation segments. A new segment records the
   retained tail's own compaction entries separately; the displayed total is
   `base + current segment index count`.
2. A legacy segment without `compactionCountBase` derives the base by walking
   `continuationOf` ancestors once on open and summing their compaction
   entries. Ancestor files are read without rewriting them.
3. `getCompactionCount()` is the single source for the status line, attach
   state, and web context. An attach replica may still set an explicit
   backend-owned override; that override remains authoritative.
4. The resume picker's file count is a **segment** count, not a compaction
   count. User-facing copy says “sessions segments” / “会话分段”, never the
   ambiguous “rotations”. A segment count does not alter the canonical
   conversation id (ADR-0142).

## Consequences

- The status line and backend `context.compactionCount` stay correct after a
  segment rotation and after reconnecting to a restarted backend.
- A new header field is backward-compatible; old files are not rewritten and
  are counted by the ancestor scan.
- Opening a deeply rotated legacy conversation does one bounded read of each
  ancestor segment. This is a correctness tradeoff; the normal case has a
  header base and skips the walk.
- Resume UI can show both independent facts: compaction count (status line)
  and transcript segment count (resume details).

## Alternatives

- Derive the count from the current file only: rejected; it resets after every
  rotation.
- Put the count in the mutable title slot: rejected; it is part of the
  session's durable transcript metadata, not display state.
- Reuse the segment count as the compaction count: rejected; they measure
  different things.

## Links

- [ADR-0142](0142-session-identity-canonical.md)
- [Session manager](../../packages/coding-agent/src/session/session-manager.ts)
- [Compaction segment tests](../../packages/coding-agent/test/session/compaction-segment.test.ts)
- [REQ-233](../requirements-ledger.md)
