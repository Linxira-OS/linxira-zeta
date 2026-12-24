# 0197. The 1.5 line carries the former 1.6.0 scope; Terminal stays dormant

- **Status:** Accepted
- **Date:** 2026-12-24
- **Deciders:** Zeta owner (decision recorded 2026-12-24)
- **Links:** [0161](0161-owner-only-clean-release-history.md), [0162](0162-release-order-clean-main-mygo-team-tsp.md), [0163](0163-terminal-release-deferred-until-zeta-code-2-0.md), [release](../release.md)

## Context

ADR-0162 reserved `1.6.0` for the MyGo native-frontend P2–P6 acceptance and
owner-specified Zeta hardening, and made the clean-history rebuild
(ADR-0161) its pre-release gate. The MyGo/TSP work has since landed on `main`
in the 1.5.x line, and the owner has decided how the remaining scope should
ship: continue with `1.5.39` and later 1.5.x patch releases rather than hold
the work for a separate 1.6.0 line. The Terminal release chain remains dormant
under ADR-0163.

## Decision

1. **No 1.6.0 release is cut for this scope.** The MyGo/TSP acceptance and Zeta
   hardening that ADR-0162 assigned to 1.6.0 ship in the next 1.5.x releases,
   starting with `1.5.39`. Release notes describe the behavior, never a 1.6.0
   version claim.
2. **The 1.5 line remains the public line** until the next major. Version bumps,
   release gates, and CI discipline in [release](../release.md) are unchanged.
3. **Terminal publication stays dormant.** ADR-0163 still forbids a
   `zeta-terminal-v*` tag, `terminal-release.yml` publication, or a Terminal
   asset attached to a Zetacode release before the 2.0 activation decision.
   Terminal CI and non-publishing validation continue.
4. **The clean-history rebuild is not cancelled.** ADR-0161's owner-only
   history requirement moves from the retired 1.6.0 gate to the gate before
   the next major (2.0); the requirement must be satisfied before any 2.0 tag.

## Consequences

- `1.5.39` and following 1.5.x patches carry the work previously planned for
  1.6.0; release planning must not reserve a 1.6.0 tag for it.
- ADR-0162's sequencing paragraph about a 1.6.0 release is superseded by this
  ADR for scope placement; its 2.0 sequencing and clean-history intent stand.
- Terminal users do not receive these PTY fixes through a new Terminal release
  until the 2.0 activation, unless a later owner decision amends ADR-0163.
- The clean-history CI gate checks tree/structure only until the rebuild is
  performed; owner-only identities and upstream-free ancestry are rebuild-time
  verification (`--verify-rebuilt-history`), not a ban on other contributors
  (see ADR-0161's 2026-12-24 clarification).

## Links

- [ADR-0161](0161-owner-only-clean-release-history.md) — clean-history rebuild, now a 2.0 gate.
- [ADR-0162](0162-release-order-clean-main-mygo-team-tsp.md) — the superseded 1.6.0 sequencing.
- [ADR-0163](0163-terminal-release-deferred-until-zeta-code-2-0.md) — Terminal publication stays dormant.
- [release](../release.md) — gates for every 1.5.x release.

## Alternatives

- **Hold the work for a separate 1.6.0 tag** — rejected by the owner: it delays
  fixes that are already on `main` and reserves a version line the owner no
  longer wants to cut.
- **Activate the Terminal release chain early** — rejected; ADR-0163 stays in
  force until the 2.0 activation decision.
