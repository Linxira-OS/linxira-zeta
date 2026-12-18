# 0163. Keep the Zeta Terminal release chain dormant until Zeta Code 2.0

- **Status:** Accepted
- **Date:** 2026-12-18
- **Deciders:** Zeta owner (decision recorded 2026-12-18)
- **Links:** [ADR-0162](0162-release-order-clean-main-mygo-team-tsp.md), [ADR-0160](0160-terminal-native-go-ui.md), [ADR-0124](0124-terminal-1-5-25-mygo-host.md), [Terminal release workflow](../../.github/workflows/terminal-release.yml), [Terminal packager](../../scripts/package-terminal-mygo.ts), [release process](../release.md)

## Context

Zeta Terminal currently has an independent component release line:

- `terminal-release.yml` runs on `zeta-terminal-v*` tags or explicit
  `workflow_dispatch` and builds Linux/Windows packages containing the MyGo
  host, matching `zetacode` CLI, frontend `dist` and built-in plugins;
- `scripts/package-terminal-mygo.ts`, the NSIS installer and the release-line
  metadata in `scripts/release-lines.ts` implement that line;
- `terminal-release.yml` is separate from the Zetacode `v*` release and
  notifies `Linxira-OS/packages` after a Terminal GitHub Release is created.

ADR-0124 made the MyGo host the default and Terminal v1.5.27 is the latest
published Terminal release. ADR-0160 makes the native MyGo UI the December
mainline, and ADR-0162 sequences Zeta work as clean `main` before 1.6.0,
MyGo/Zeta feature hardening, then Team/TSP in 2.0.

The owner has clarified the current scope: the Terminal release chain is
recorded now, but Terminal will not officially publish a new release until
Zeta Code 2.0. The current mainline has only two priorities: owner-specified
Zeta Code feature strengthening (reference projects to be provided) and the
Terminal MyGo UI remaining-work track.

## Decision

1. **The Terminal release chain stays prepared and dormant.** Keep
   `terminal-release.yml`, the MyGo packager, installer assets, release-line
   metadata and Terminal CI in the repository. Do not delete or rewrite the
   chain for the current work; it is infrastructure for the later 2.0 release.
2. **No official Terminal publication before Zeta Code 2.0.** Until the owner
   makes the Zeta Code 2.0 release decision, do not create a
   `zeta-terminal-v*` tag, dispatch `terminal-release.yml` to publish, publish
   a Terminal GitHub Release or its assets, attach Terminal packages to the
   Zetacode 1.6.0 `v*` release, or invoke the Terminal `notify-packages`
   handoff. Existing published Terminal releases remain immutable. This
   supersedes the 1.6.0 Terminal publication/packaging-release clause of
   ADR-0162; P2–P6 implementation and non-publishing validation may continue.
3. **Activate with Zeta Code 2.0.** The Terminal release line is activated
   only together with the owner's Zeta Code 2.0 release decision, using the
   component-release machinery after its pins, Linux/Windows packaged-host
   acceptance, matching `zetacode` payload, checksums and `notify-packages`
   handoff are re-verified. This ADR does not promise a Terminal version number
   or a hard 2.0 date.
4. **Current mainline priorities.** Work now is limited to (a) owner-specified
   Zeta Code feature strengthening against reference projects the owner
   provides, and (b) assessing and completing the remaining Terminal MyGo UI
   work. Terminal release publication is not a current deliverable. ADR-0162's
   Team/TSP-in-2.0 sequencing is unchanged.

## Consequences

- 1.6.0 and regular Zeta Code releases do not wait on, or automatically
  trigger, a Terminal GitHub Release; `terminal-release.yml` remains dormant
  until 2.0 activation.
- MyGo UI and TSP work can continue without a release deadline, and the
  already-built packaging chain does not need to be recreated later.
- At 2.0 activation the owner must re-run packaged-host acceptance and check
  the MyGo pin and component release metadata; a dormant workflow is not a
  standing release guarantee.
- The two active mainline tracks are explicit and must not expand into a
  Terminal release campaign before 2.0.

## Alternatives

- **Publish Terminal alongside 1.6.0** — rejected by the owner: the official
  Terminal release waits for Zeta Code 2.0.
- **Delete or disable the Terminal release workflow until 2.0** — rejected:
  the prepared packager, workflow and release-line metadata are needed at
  2.0 and have independent value while dormant.
- **Move Terminal into the Zetacode `v*` release line** — rejected: Terminal
  remains an independent component line per ADR-0124 and the release-line
  metadata; it is deferred, not merged into Zetacode's release assets.
- **Stop MyGo UI work until 2.0** — rejected: MyGo UI completion is the second
  current mainline track; only official publication is deferred.

## Links

- [ADR-0162](0162-release-order-clean-main-mygo-team-tsp.md) — earlier release
  ordering; its 1.6.0 Terminal publication implication is superseded here.
- [ADR-0160](0160-terminal-native-go-ui.md) — native MyGo Terminal scope.
- [ADR-0124](0124-terminal-1-5-25-mygo-host.md) — MyGo host and independent
  Terminal release line.
- [Terminal release workflow](../../.github/workflows/terminal-release.yml),
  [Terminal packager](../../scripts/package-terminal-mygo.ts),
  [release process](../release.md), [Terminal fork notes](../../terminal/ZETA-FORK.md).
