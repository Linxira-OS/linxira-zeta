Send a worker session message by id from `vibe_spawn`/`vibe_list`. Session retains full conversation history; refer naturally ("now do the same for the other module").

Target one worker with `session`, or many with `sessions` (never both). A batch delivers the same body to every named worker concurrently and reports one result per target, with a headline like `Sent to 3/4 workers: 1 turn, 1 steered, 1 queued, 1 failed — id: reason`. Per-target delivery is the same as the single form: one dead or unknown id fails alone and never blocks the rest.

Returns immediately with an ack:
- `turn`: worker idle → new turn; result self-delivers when done.
- `steered`: worker mid-turn → message injected into the running turn as live steering.
- `queued`: worker mid-turn and not currently steerable → message runs automatically as next turn.

For a new turn, optional `outputSchema` requests a structured verdict (same JTD/JSON-schema shape as `task`); `schemaMode` defaults to `permissive` and `strict` fails an invalid output. The verdict is validated/published at `agent://<id>/<field>` and summarized by a `<structured ... />` line in the turn result. Omit both for the normal prose result. A schema cannot be attached while a turn is already in flight — wait or use it when starting the next turn.

`handoffTo` optionally names a live direct verifier worker session (not the source itself). When the new turn settles successfully, its compact `<vibe-turn>` result with structured verdict and `agent://`/`history://` handles is delivered directly to that target as a steered or new turn; the source result records `<handoff ... />`. It is explicit and one-shot (no automatic chain), is rejected while a turn is in flight, and failed source turns still self-deliver to the director for recovery. Use it instead of relaying a worker result yourself.

`outputSchema`, `schemaMode` and `handoffTo` bind one turn to one verdict/verifier, so they are single-target only: a `sessions` batch rejects them.

Use for follow-ups, corrections, scope changes, review requests. NEVER re-explain prior context; session already has it.
