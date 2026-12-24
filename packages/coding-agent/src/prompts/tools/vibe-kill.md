Terminates worker session: aborts in-flight turn, if any; discards session. Conversation cannot continue; transcript remains readable at `history://<id>`.

Target one worker with `session` or many with `sessions` (never both). A batch kills the named sessions concurrently with the same per-target teardown, then reports one line per target plus a headline like `Killed 2/3 sessions — id: reason`. A target that fails keeps its state; the others still terminate.

Kill stuck, looping, or completed-workstream sessions. Free dead weight → legible roster.
