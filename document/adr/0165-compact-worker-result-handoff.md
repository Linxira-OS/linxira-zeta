# 0165. Worker results hand off compact structured metadata and artifact references

- **Status:** Accepted
- **Date:** 2026-12-19
- **Deciders:** Zeta owner (master backlog item 6); implementation by the `zeta-core` worker
- **Links:** [task tool](../../docs/tools/task.md), [Vibe mode](../../docs/vibe-mode.md), [task result summary](../../packages/coding-agent/src/task/result-summary.ts), [Vibe runtime](../../packages/coding-agent/src/vibe/runtime.ts), [ADR-0164](0164-batch-task-dependency-dag.md)

## Context

Task and Vibe workers already persist their results as artifacts: `<id>.md`
for the full output, `<id>.json` for a structured payload, isolation patch and
branch artifacts, and `<id>.jsonl`/`history://<id>` for the transcript. Two
delivery gaps still made verification need extra main-agent relaying or context
bloat:

- A task result summary showed the raw payload/preview but did not tell the
  reader that the result was structured, which validation status it had, or
  where to read individual fields (`agent://<id>/<field>`). Isolated patch and
  branch paths existed only in `SingleResult` details, so a verifier receiving
  the result through `# Prerequisite results` could not see them.
- A Vibe turn result replayed up to 40 tool-call trace lines into the
  director's context on every turn and advertised `agent://<id>` only when the
  response preview was truncated. The trace is already available on the live
  screen and in `history://<id>`.

Batch `dependsOn` (ADR-0164) already routes a prerequisite's compact result to
a dependent task, so a verifier task can receive the conclusion without main as
a message bus once the envelope carries the structured and artifact handles.

## Decision

1. **Task result envelope carries handoff metadata.** When `SingleResult`
   has `structuredOutput`, the `<task-result>` envelope includes
   `<structured status="…" source="…" mode="…" />`; when the output artifact
   exists it also carries `payload="agent://<id>"` and
   `fields="agent://<id>/<field>"`. When isolation produced a patch, nested
   patches, or a branch, the envelope includes an `<artifacts>` block with
   `<artifact kind="patch|branch" ref="…" />` entries.
2. **The prerequisite handoff reuses the same envelope.** A dependent task
   (`dependsOn`) receives the enriched compact summary under
   `# Prerequisite results`. No new store, schema sidecar, or message format is
   introduced: `agent://<id>`, `<id>.json`, patch files, and branch names remain
   the authoritative artifacts.
3. **Vibe turn delivery is compact.** The delivered `<vibe-turn>` result keeps
   the activity counts (`<activity tool-calls="…" requests="…" />`), the
   preview-capped response, an output artifact reference when the turn
   published one (`agent://<id>`), and a transcript reference
   (`history://<id>`). The per-tool trace list is not replayed into the
   delivered result; it remains in the live worker screen and transcript.
4. **No new trust boundary.** Artifact references are the same `agent://` /
   `history://` handles the agent already reads; result payloads remain
   untrusted text with existing harness-tag escaping.

## Consequences

- A verifier task depending on an implementer or researcher sees the structured
  status, field-extraction path, and patch/branch references directly in its
  prerequisite context without main relaying them.
- Vibe turn deliveries stop growing with tool count, keeping director context
  focused on the conclusion and handles while retaining full history on demand.
- Plain inline results are unchanged: no extra `<structured>` or `<artifacts>`
  block appears when those references do not exist.
- A verifier that needs a value reads `agent://<id>/<field>` or the patch path;
  it does not need a parallel verification state file.

## Alternatives

- **Add a separate verification record/database.** Rejected: duplicates
  `agent://` artifacts and `history://` transcripts, and creates a second truth
  store to keep in sync.
- **Keep the Vibe trace list but cap it lower.** Rejected: still injects tool
  calls into context on every turn; the live screen and transcript already
  expose them.
- **Remove the task output preview and emit references only.** Rejected: short
  results need no extra read turn; previews with pointers remain the compact
  default.

## Links

- [task tool](../../docs/tools/task.md)
- [Vibe mode](../../docs/vibe-mode.md)
- [task result summary](../../packages/coding-agent/src/task/result-summary.ts)
- [Vibe runtime](../../packages/coding-agent/src/vibe/runtime.ts)
- [ADR-0164](0164-batch-task-dependency-dag.md)
