# 0133. Capability inventory and paired TUI parity

- **Status:** Accepted
- **Date:** 2026-12-12
- **Deciders:** Owner (2026-12-12: prevent features from disappearing when adding features or changing layout)
- **Links:** [Capability inventory](../capability-inventory.md), [ADR-0132](0132-active-todo-versus-paused-roadmap.md), [Roadmap](../roadmap.md), [TUI regression tests](../../packages/coding-agent/test)

## Context

Zeta has repeatedly fixed a user-visible behavior, then lost it while adding a
feature or changing a layout. The loss is hard to see because the standalone
TUI and a TUI attached to a separate backend (`--backend`, `--backend-own`, or
`serve`) are different execution paths: a change can pass one path and regress
the other. Ordinary unit tests cover pieces, but no durable inventory says which
user-visible capability each change must preserve or which tests prove it.

## Decision

1. `document/capability-inventory.md` is the stable list of user-visible
   capabilities, keyed by IDs (`C01`, `C02`, …). Every new feature or layout
   change updates the row it touches in the same change.
2. Each row records standalone coverage, backend-attached coverage, TUI parity,
   and the guard tests. A removed capability or a removed guard requires an ADR
   explaining the removal; deleting the row is not enough.
3. `bun scripts/check-capability-inventory.ts` validates the table in normal CI.
   Release review runs it with `--release`: `partial` or `missing` parity fails
   unless the row carries an explicit `deferred=ADR-NNNN`.
4. TUI parity means paired coverage of the same semantic scenario in both modes:
   startup, resume/delete, TODO owner/archive, sidebar/subagents, tool cards,
   pickers, queue/steering, status/animation, reconnect/handoff, empty/error
   states, and attachments. Pixel-perfect equality is not required; the rendered
   semantic tree and state transitions are.
5. The 1.6.0 TUI workstream builds paired semantic fixtures on the existing TUI
   debug harness. Until those fixtures exist, the release strict mode keeps the
   affected rows visible instead of treating a unit test as parity.

## Consequences

- Adding a feature costs one inventory row and the tests that prove it in both
  modes.
- Removing a capability or its test is an explicit, reviewable decision.
- Release scope can be checked mechanically instead of relying on a remembered
  screenshot or a single test path.
- The inventory is intentionally small: it tracks capabilities, not every
  component or every internal helper.

## Alternatives

- Screenshot-only golden tests: rejected as the sole gate because layout churn
  would create noise and still miss state/flow differences.
- One giant end-to-end test: rejected because failures would not identify the
  capability that regressed.
- Keep the list only in TODO: rejected by ADR-0132; TODO is the current batch.

## Links

- [Capability inventory](../capability-inventory.md)
- [ADR-0132](0132-active-todo-versus-paused-roadmap.md)
- [Roadmap](../roadmap.md)
