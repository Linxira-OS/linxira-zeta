# 0162. Release order: clean main before 1.6.0; MyGo and Zeta features first, Team/TSP in 2.0

- **Status:** Accepted
- **Date:** 2026-12-18
- **Deciders:** Zeta owner (decision recorded 2026-12-18)
- **Links:** [ADR-0160](0160-terminal-native-go-ui.md), [ADR-0161](0161-owner-only-clean-release-history.md), [roadmap](../roadmap.md), [release](../release.md), [release policy](../../scripts/release-policy.ts), [release lines](../../scripts/release-lines.ts), [TSP acceptance](../tsp-acceptance.md)

## Context

The roadmap carried conflicting statements for 1.6.0: one section defined it
as cross-agent collaboration with Zeta as orchestrator, while the version gate
described a TSP-quality release. Meanwhile ADR-0160 made the native MyGo UI
rewrite the December mainline and left P2–P6 parity and packaging unfinished.
The owner has now settled the sequence:

- clean up the default branch before the 1.6.0 release;
- then return to the MyGo line and strengthen Zeta's own features;
- after that move to 2.0, which finally delivers the stronger and better-looking
  TSP. 2.0 will come later; it is not allowed to delay 1.6.0.

`1.6.0` is already owner-reserved by `scripts/release-policy.ts` and
`scripts/release-lines.ts`; no automatic script may select it. The branch
rebuild required to remove the upstream Contributors display is recorded in
ADR-0161.

## Decision

1. **Clean branch is a pre-1.6.0 gate.** Complete the ADR-0161 rebuild (owner-only
   `main`, `archive/upstream-pre-2.0`, `BRANCHES.md`, clean-history guard) before
   creating any 1.6.0 tag. `1.6.0` ships from the rebuilt `main`, not from the
   predecessor history.
2. **1.6.0 scope.** Ship the MyGo native-frontend line through its P2–P6
   acceptance (native shell/TSP, terminal/Conn, panels, browser CDP fallback,
   Linux/Windows packaging) and Zeta's own feature hardening on that line. Keep
   the existing Linux/Windows packaged Terminal host matrix and open SDK/wire
   evidence in [TSP acceptance](../tsp-acceptance.md). Do not include the 2.0
   cross-agent collaboration/Team expansion or the full prettier TSP redesign.
3. **After 1.6.0.** Return to the MyGo line and strengthen Zeta's distinctive
   features before 2.0. 2.0 starts only after that work and the 1.6.0
   acceptance; it covers Team/cross-agent enhancements and the complete
   stronger, better-looking TSP release. No 2.0 feature work starts on the
   archived predecessor history.
4. **Close the roadmap conflict.** The former “1.6.0: cross-agent collaboration”
   and “1.6.0 candidate additions” sections move to 2.0 candidates. Items not
   explicitly scheduled for 1.6.0 are deferred; TUI connected-vs-standalone
   parity and TSP acceptance evidence remain release gates, not permission to
   expand 1.6.0 scope.
5. **Owner confirmation.** 1.6.0 still requires explicit owner confirmation
   (`--owner-confirmed-1.6.0` / recorded owner decision). 2.0 is later and has
   no date commitment in this ADR.

## Consequences

- 1.6.0 is no longer blocked by the old cross-agent collaboration scope; its
  critical path is MyGo P2–P6 plus the clean-history cutover.
- 1.6.0 becomes the first release from owner-only history; future 2.0 work
  inherits the clean branch without a second history migration.
- Team/LEADER room, TSP topology/ring view and the full TSP visual upgrade are
  deferred to 2.0 and must not be mixed into 1.6.0.
- The branch archive/old tags remain available for audit and for comparing
  upstream `v19.3.0`; release tooling still uses `main` and the three release
  lines.
- The owner's later clarification (“2.0 later”) prevents a forced 2.0 date;
  priority stays on MyGo completion and the 1.6.0 acceptance gate.

## Alternatives

- **Cut over the branch after 1.6.0** — rejected by the owner: 1.6.0 itself
  must ship from the clean default branch.
- **Keep 1.6.0 as cross-agent collaboration** — rejected: the 2.0 Team/TSP
  work is explicitly later and must not delay MyGo/1.6.0.
- **Launch the full pretty TSP in 1.6.0** — rejected: TSP acceptance remains
  evidence, while the full visual/feature upgrade belongs to 2.0.
- **Skip MyGo or postpone it to 2.0** — rejected: ADR-0160 makes native MyGo
  the December mainline and the 1.6.0 completion target.
- **No clean-history rebuild** — rejected by ADR-0161 and the owner's
  Contributors-display requirement.

## Links

- [ADR-0161](0161-owner-only-clean-release-history.md) — owner-only clean
  default branch and archive rules.
- [ADR-0160](0160-terminal-native-go-ui.md) — native MyGo Terminal scope.
- [Roadmap](../roadmap.md), [release process](../release.md),
  [TSP acceptance](../tsp-acceptance.md).
