Starts persistent conversational coding-agent worker session (edit, bash, grep, everything).

CLI flavor by task:

- `fast`: low-latency model; mechanical, well-specified work (renames, boilerplate, running tests, data collection).
- `good`: strong model; hard work (design, debugging, multi-file changes, judgment calls).

`prompt`: first session instruction. Worker starts with NO context beyond it; include files, constraints, acceptance criteria.
`name`: optional session label; otherwise generated.
`cwd`: optional worker working directory or git worktree; defaults to the director's cwd. Workers in the same checkout may write concurrently (optimistic shared tree: concurrent edits to the same file can overwrite each other); give concurrent writers distinct worktrees when they need separate checkouts. Team module leases still serialize writers in the same project/module.
`persona`: optional Team persona role-pack id (`.zeta/personas/<id>.json`); defaults to the role id. Only that persona is applied to this worker (never the main's or another role's persona); the worker identity layers are global user instructions -> repository `AGENTS.md` -> `.zeta/team-profile.md` -> persona role pack -> assignment scope. Repository `AGENTS.md` remains repository guidance, never the persona.

`role` is the worker's DURABLE role id from the Team catalog (`team_config { op: "role.list" }`) — never an assignment (`docs-fix`, `registry-audit`, `task-1`). Call `vibe_list` first. If the role already exists, continue it with `vibe_send`; NEVER spawn a second worker for the same role. Unknown or retired roles fail with the list of available catalog roles; define a durable role first with `team_config { op: "role.put" }`. A v1 Team must run `team_config { op: "team.upgrade" }` before spawning. `newGeneration: true` is only for replacing an idle or dead role, not for a new task.

`outputSchema` optionally requests a structured verdict for this first turn (same JTD/JSON-schema shape as `task`); `schemaMode` defaults to `permissive` and `strict` fails an invalid output. The verdict is validated/published at `agent://<id>/<field>` and summarized by a `<structured ... />` line in the turn result. Omit both for the normal prose result.

`handoffTo` optionally names another live direct worker session (not itself) as the verifier. When this first turn settles successfully, its compact `<vibe-turn>` result — including the structured verdict and `agent://`/`history://` handles — is delivered directly to that worker as a steered or new turn; the source turn result also records `<handoff ... />`. The target is explicit and one-shot: the automatic handoff turn carries no handoff target of its own, unknown/dead/self targets are rejected before dispatch, and failed source turns still self-deliver to the director for recovery. Use it instead of waiting for the result and relaying it yourself.

Returns session id immediately. On worker completion, the turn result self-delivers with compact activity counts, the worker response preview, and output/transcript artifact references (`agent://<id>` / `history://<id>`); the per-tool trace stays on the live screen, not in the delivered result. Do not wait unless blocked; direct other sessions.

Session persists after turn; remembers whole conversation. Same-workstream follow-up: `vibe_send`; NEVER spawn second session.
