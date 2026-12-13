# 0136. Attach mirrors the canonical journal, not the web conversation DTO

- **Status:** Accepted
- **Date:** 2026-12-12
- **Deciders:** Zeta owner
- **Links:** [0125](0125-zetacode-host-owns-sessions.md), [attach-link.ts](../../packages/coding-agent/src/backend/attach-link.ts), [sessions.ts](../../packages/coding-agent/src/server/web-gateway/sessions.ts), [selector-controller.ts](../../packages/coding-agent/src/modes/controllers/selector-controller.ts), [attach-session-merge.test.ts](../../packages/coding-agent/test/attach-session-merge.test.ts)

## Context

`BackendAttachLink.#activateReplica` seeded the local replica from
`GET /api/sessions/:id`'s `context.messages`. That is the web UI projection:
`normalizeToolCalls` renames runtime tool calls to
`toolCallId`/`toolName`/`input`, and `buildContextEntries` keeps only the latest
compaction plus its kept tail. The replica reader pairs tool calls on the
runtime `id`, so every historical call looked dangling and rendered
"1 tool call elided — no result on this branch"; later attach clients also saw
only the compaction window, unlike the first client's incremental journal.

Separately, a replica in the standard sessions tree is a valid session file but
not a conversation: it has a second UUID and a second row. `/resume` showed the
same work twice, and attach mode listed only backend rows, hiding local history
when the backend store was empty.

## Decision

1. When the backend is loopback and its canonical transcript path is known,
   `#activateReplica` streams the canonical journal with
   `visitEntriesFromFile`, preserving entry types, ids, parent ids and runtime
   tool-call fields. Compaction entries stay compaction entries.
2. The projected `context.messages` remains the fallback for remote or
   file-less backends. Before writing it, `normalizeAttachToolCalls` restores
   `id`/`name`/`arguments` from the web shape. This is a compatibility path, not
   the preferred seed.
3. Attach replicas are named `<backend-session-id>-<replica-id>.jsonl` and are
   excluded from picker rows. A loopback backend's replica is placed outside
   the standard sessions tree even if the canonical file has not been saved
   yet, so a first-save race cannot create a duplicate picker row.
4. Attach mode merges backend rows with the local `SessionManager` tree, dedupes
   by session id (backend wins), and selecting a local-only row detaches the
   backend before resuming it. Delete and rename keep the backend route for
   `backend:` rows and the local storage route for local rows.
5. `loadResumeDirectory` consumes the listing's `complete` promise; a resume
   directory is a snapshot used for counts and grouping and must not be built
   from the indexed-title pre-scan alone.
6. Subagent roster status checks a terminal `taskStatus` before `idle`/`parked`;
   a pruned row (`persisted: true`) with no live session is a finished run, not
   activity. A snapshot emits no progress frame for a terminal row that was
   never started locally.

## Consequences

- Every client attached to the same loopback session seeds the same full
  transcript; the first-client/second-client display asymmetry disappears.
- Tool results pair again, so `/tree`, rewind and `/resume` see real history.
- The seed can be large (a 72 MB journal); attach pays the read cost on the
  first snapshot and on resync.
- Remote backends still use the bounded projection until they expose a runtime
  transcript endpoint; their tool calls pair, but compaction history remains
  windowed.
- Replicas stay recoverable on disk but no longer inflate the picker.
- Resume waits for the full scan; the picker's own two-pass path is unchanged.

## Alternatives

- **Keep the DTO and only rename tool fields:** rejected; it fixes pairing but
  still bakes the compaction window into the replica and into later resume.
- **Attach the canonical file directly:** rejected; two processes would write
  one journal.
- **Filter duplicates only in the picker:** rejected; the duplicate seed also
  corrupts the local resume history and the first-save race remains.
- **Full transcript endpoint for remote backends now:** deferred; it needs a
  bounded paging contract.

## Links

- [Attach link](../../packages/coding-agent/src/backend/attach-link.ts)
- [Gateway session projection](../../packages/coding-agent/src/server/web-gateway/sessions.ts)
- [Attach picker merge](../../packages/coding-agent/src/modes/controllers/attach-session-merge.ts)
- [Resume loader](../../packages/coding-agent/src/resume/directory.ts)
- [Subagent mirror](../../packages/coding-agent/src/backend/subagent-mirror.ts)
