Set, inspect, or clear a persistent GOAL on one direct first-level worker by its stable session id. The goal lives in the worker's own session and is journaled in its child transcript, so it survives idle turns and park/revive.

- `op: "set"` requires `objective` and optional `token_budget`. The worker enters Goal mode; its next turns carry the active goal instruction. Re-setting the same objective with the same budget is a no-op, so accumulated usage is not reset.
- `op: "get"` reports whether the goal is `active`, paused, budget-limited, or `complete`, plus remaining budget. It revives a parked worker to read its live state.
- `op: "clear"` drops the goal, leaves Goal mode, and restores the worker's pre-goal toolset.

Only a direct worker owned by this parent session can receive a goal (never a nested worker or another session's worker). Assigning a goal does not spawn an agent, create a new worker id, or change the worker's toolset beyond the hidden `goal` tool. Send the worker its next directive with `vibe_send`; goal mode supplies the persistent objective on each turn.
