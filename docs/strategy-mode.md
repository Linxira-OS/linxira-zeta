# Strategy mode

`/strategy` is a prompt-only execution mode. It changes how the model works;
it does not add tools or change permissions.

```text
/strategy review
/strategy qa
/strategy speed
/strategy delete-half
/strategy gremlin
/strategy off
/strategy status
```

Profiles may be combined with commas or spaces. Unknown profiles are rejected.
The active directive is injected as a hidden custom context message on each
turn. `/strategy prompt off` disables that injection while keeping the selected
profiles; `/strategy prompt on` restores it. The setting is
`strategy.promptInjection` (default on).

## Profiles

| Profile | Contract |
| --- | --- |
| `review` | Inspect the actual diff and callers; seek counterexamples; separate confirmed, suspected, and unverified findings |
| `qa` | Every bug fix needs a property or an explicit waiver; properties need an invariant, generator, shrinker, and reproducible seed |
| `speed` | Baseline, profile, change one variable, report real before/after numbers; never trade correctness or tests for a number |
| `delete-half` | Freeze public API and behavior, delete only in the named subsystem, run its tests and callers, list contract changes, roll back when evidence is insufficient |
| `gremlin` | Fixed seed, complete replayable input trace, minimized failure, bounded offline execution; only when explicitly enabled |

This mode does not duplicate `/review`, `/green`, `/plan`, or `/goal`. It is
orthogonal to them: `/review` and `/green` remain commands, while Strategy
supplies the required working discipline for the current task.

## Scope

- Session-local; a new session starts with no strategy.
- No tool injection in this version.
- Turning prompt injection off makes the mode a status-only marker.
- The directive cannot override user instructions or safety rules.
