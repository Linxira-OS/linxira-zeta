Starts persistent conversational coding-agent worker session (edit, bash, grep, everything).

CLI flavor by task:

- `fast`: low-latency model; mechanical, well-specified work (renames, boilerplate, running tests, data collection).
- `good`: strong model; hard work (design, debugging, multi-file changes, judgment calls).

`prompt`: first session instruction. Worker starts with NO context beyond it; include files, constraints, acceptance criteria.
`name`: optional session label; otherwise generated.
`cwd`: optional worker working directory or git worktree; defaults to the director's cwd. Give concurrent writers distinct worktrees so their per-checkout writer leases run in parallel instead of serializing.
`persona`: optional Team persona id. The persona's role, model/thinking preferences,
skills, permissions, memory scope and scoped plugin pack are prepended to `prompt`.
Repository `AGENTS.md` remains repository guidance, never the persona.

`role` is the worker's DURABLE module identity (`docs`, `tests`, `registry`, `signing`, `ui`, `ci`) — never an assignment (`docs-fix`, `registry-audit`, `task-1`). Call `vibe_list` first. If the role already exists, continue it with `vibe_send`; NEVER spawn a second worker for the same role. The first spawn of a new module role must pass `newRole: true`. `newGeneration: true` is only for replacing an idle or dead role, not for a new task.

`outputSchema` optionally requests a structured verdict for this first turn (same JTD/JSON-schema shape as `task`); `schemaMode` defaults to `permissive` and `strict` fails an invalid output. The verdict is validated/published at `agent://<id>/<field>` and summarized by a `<structured ... />` line in the turn result. Omit both for the normal prose result.

`handoffTo` optionally names another live direct worker session (not itself) as the verifier. When this first turn settles successfully, its compact `<vibe-turn>` result — including the structured verdict and `agent://`/`history://` handles — is delivered directly to that worker as a steered or new turn; the source turn result also records `<handoff ... />`. The target is explicit and one-shot: the automatic handoff turn carries no handoff target of its own, unknown/dead/self targets are rejected before dispatch, and failed source turns still self-deliver to the director for recovery. Use it instead of waiting for the result and relaying it yourself.

Returns session id immediately. On worker completion, the turn result self-delivers with compact activity counts, the worker response preview, and output/transcript artifact references (`agent://<id>` / `history://<id>`); the per-tool trace stays on the live screen, not in the delivered result. Do not wait unless blocked; direct other sessions.

Session persists after turn; remembers whole conversation. Same-workstream follow-up: `vibe_send`; NEVER spawn second session.
