Send one message to every live direct worker session in this Vibe/Team scope in a single call (parity with `write agent://all`), or pass `sessions` to target a named subset. Each worker receives the same body as a direct `vibe_send`: steered into a streaming turn, queued mid-turn, or starting its next turn. Use it for shared constraints, a changed decision, or a common status request; keep per-worker assignments in `vibe_send`.

A subset is a deliberate recipient list: only the named workers receive it, unknown ids fail individually in the receipt, and the Team room-only fallback never applies. Omit `sessions` for the every-live-worker form.

In Team mode, when no live direct worker accepts the broadcast, the same call records one room-only fallback event in the Team room so revived workers can read it from the room log. The receipt lists each worker's delivery mode and any failures.
