The todo tool just reported that phase "{{phase}}" is fully completed.

Before continuing with the next phase, call `tracking_update` with
`op: "sync_todo"` and no phase payload. The runtime derives the stage and
phase rows from the current todo list, so a compacted or resumed session keeps
a durable record of where the work stands.
