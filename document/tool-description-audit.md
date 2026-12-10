# Built-in tool description audit

Status: audit only; no source or prompt changes. Scope: the high-frequency
selection surface (`read`, `bash`, `write`, `edit`, `grep`, `glob`, `find`,
`task`, `wait`, `todo`, `ask`, `web_search`). Specialized tools (`ast_grep`,
`lsp`, `eval`, memory/room/board tools) are not covered by this pass.

Method: read each model-facing description and example source, compare it with
the current schema and result behavior, and classify selection guidance,
examples, timing rules and result-shape documentation.

## Findings

| Tool | Selection rule | Examples | Result shape | Timing / when-not | Main gap |
| --- | --- | --- | --- | --- | --- |
| `read` | Static files/URLs/dirs/archives; line selectors | Selector examples; no call example | Implicit (contents/listing) | No "vs grep/glob/find" | Add one call example and routing line |
| `bash` | Shell execution; persistent session, jobs, services | No example | Background/service behavior; no fixed envelope | "Don't trunc"; no "prefer structured tools" | Add use/avoid header and one example |
| `write` | New file or whole-file replacement | None | Implicit | Explicit "SHOULD edit existing" | Add one create/replace example |
| `edit` | In-place edits; hashline/patch/apply_patch | Strong examples per mode | Native outcome; not in prose | First line: existing files → edit, new → write | Result shape could be explicit |
| `grep` | Literal/regex content search | Selector examples; no call example | Not documented | Routing: unknown symbol/behavior → find | Add one call example and output note |
| `glob` | File/dir names and paths | No call example | Not documented | Routing: behavior search → find | Add one example |
| `find` | Natural-language behavior search | No call example | Hit format (`path:start-end score`) | "MUST use first for unknown locations" | Strong; add one call example |
| `task` | Delegation/orchestration | Field examples; agent list | `agent://` / structured payload | Right-size guidance lives in system prompt | Add a compact use/avoid line |
| `wait` | Blocking on own jobs/replies | No call example | Auto-delivery semantics | Strong; explicit no-poll rules | Good; add one call example |
| `todo` | Task bookkeeping | Three call examples | State semantics, not output | Strong (same-response rule) | Good |
| `ask` | User decision form | Full HTML example | Submitted JSON | "Ask only for materially different tradeoffs" | Good |
| `web_search` | Web search; known URLs → read | Query syntax examples | Citations rule | "Prefer primary sources" | Good |

## What is correct

- `grep` / `glob` / `find` already state the routing between them, including
  "behavior → find, literals/regex → grep, names → glob".
- `write` explicitly routes existing files to `edit`; `edit` routes new files
  to `write`.
- `wait` has the strongest timing contract in the set (only when blocked, no
  polling, answer a waiting agent first).
- `todo` and `ask` have concrete call examples and explicit negative rules.
- `edit` (hashline/apply_patch) has real examples and strong invariants
  (seen lines, tags, patch envelope).

## What is missing or weak

1. **Selection guidance is split between the tool description and the system
   prompt.** `read` and `bash` describe mechanics, not "when this tool rather
   than the other one". A subagent or external consumer that sees only the
   tool description loses the routing.
2. **Examples are uneven.** `edit`, `todo`, `ask`, and `web_search` have real
   examples; `read`, `bash`, `write`, `grep`, `glob`, `find`, `task`, `wait`
   do not have a minimal model-facing call example.
3. **Result envelopes are mostly implicit.** Only `find`, `task`, `ask` and
   the background-service part of `bash` describe what comes back. `read`,
   `grep`, `glob`, `write`, and `edit` rely on the implementation.
4. **No negative example for shell fallback.** `bash` does not say "do not use
   it to read/grep when the structured tool gives a better envelope"; the
   system prompt says it, the tool description does not.
5. **Timing is often in the system prompt, not the tool.** `task` right-sizing
   and `bash` backgrounding are prompt-level; this is acceptable for the main
   agent but fragile for model-specific profiles and non-TUI hosts.

## Selection trace metrics

Define these on existing session JSONL tool calls; no new telemetry is needed.

- **wrong_tool**: a call to a tool other than the expected one where an
  equivalent structured tool exists (e.g. `bash cat` where `read` was expected).
- **missing_tool**: a required call never happened (e.g. no `read` before an
  edit, no `wait` before building on an unfinished job).
- **premature_call**: mutation/action before the prerequisite read, approval
  or plan.
- **late_call**: a tool called only after a failure or after the user repeats
  the request.
- **bad_args**: schema parse failure, missing required field, invalid path or
  selector.
- **redundant_call**: same tool/arguments repeated with no state change.
- **shell_fallback**: `bash` used for an operation a structured tool covers.
- **outcome_correlation**: pass/fail and cost/tokens grouped by the above.

Report rates per task and per 100 tool calls, plus a trace sample for each
classification. A smaller tool list is only justified if these rates improve
on Zeta's own fixtures.

## Recommended prompt changes (not applied)

1. Add a two-line header to `read`, `bash`, `write`, `grep`, `glob`, `find`,
   `task`, `wait`:
   `Use when: …` / `Do not use when: …`.
2. Add one minimal call example to each tool that lacks one.
3. Add one explicit routing sentence to `bash`: prefer `read`/`grep`/`edit`
   when their structured envelope is the point; use shell for pipelines,
   builds, and processes.
4. Add a short result-shape line to `read`, `grep`, `glob`, `write`, `edit`.
5. Keep the system prompt as the orchestration layer; do not duplicate the
   whole policy in every tool.
6. No profile or default-tool change follows from this audit (see ADR-0129).
