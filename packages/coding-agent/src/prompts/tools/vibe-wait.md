Blocks until ONE watched session finishes its current turn, the timeout elapses, or you are interrupted — not until all finish. Re-issue to keep waiting.

Turn results normally deliver themselves; you NEVER need this to receive output. Use it only when you are completely blocked and cannot direct any other session.

- `sessions` — ids to watch. Omit to watch every session with a turn in flight.
- `timeout` — seconds to wait (default 30).

A finished turn's compact result (activity counts + response + artifact references) is returned here and will not be re-delivered separately. A structured turn includes its `<structured ... />` status and sidecar pointers.
