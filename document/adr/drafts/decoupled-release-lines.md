# NNNN. Decouple the Zetacode, zetaide and Zeta Terminal release lines

> **Local draft.** The number is allocated by execution-system; this file lives
> in `document/adr/drafts/` until that number arrives and the index row can be
> added in the same change. Not an indexed/accepted ADR yet; the owner direction
> was recorded on 2026-12-02. The detailed matrix and migration steps are in
> [`document/release-lines.md`](../../release-lines.md).

- **Status:** Proposed
- **Date:** 2026-12-02
- **Deciders:** Zeta owner
- **Links:** refines and would supersede [0098](../0098-component-release-trains.md); supersedes decision 3 (Terminal release assets) of [0107](../0107-terminal-release-and-embedded-browser.md); implements the release half of [0100](../0100-terminal-product-line-work-studio-retirement.md); [REQ-150](../../requirements-ledger.md); [release process](../../release.md); [Terminal fork notes](../../../terminal/ZETA-FORK.md)

## Context

ADR-0098 proposed independent component trains (`vX.Y.Z`, `zetaide-vX.Y.Z`,
`studio-vX.Y.Z`, `zeta-terminal-vX.Y.Z`, optional `suite-vX.Y.Z`) but was never
accepted. ADR-0100 then made Zeta Terminal the next product line and named its
own train. ADR-0107, accepted two days later, attached Terminal packages to the
Zeta GitHub Release instead of creating that train. The tree now implements the
ADR-0107 shape: `terminal/package.json` is bumped with the Zetacode line, CI job
`release_terminal` calls `terminal-release.yml`, and the zetaide npm packages
and bare binaries are published by every Zetacode release.

That coupling makes an unrelated zetaide or Terminal fix wait for a Zetacode
release, and makes a Zetacode release claim it shipped components that did not
change. It also puts three different toolchains (Bun/Rust native addons,
Rust/TermIDE, Electron/Go) behind one `v*` tag. REQ-150 asks for independent
tags while keeping one pinned suite.

The runtime packages must stay lockstep: `@linxiraos/zeta` and the packages it
loads at runtime (`pi-*`, `zeta-schema`, `zeta-compact`, the native leaves and
`pi-messenger`) share wire/API contracts and the `zeta update` install line. The
products built from other toolchains do not.

## Decision

1. **Three active release lines, one deferred suite.**
   - `zetacode`: the Bun/Rust runtime and its `@linxiraos/*` runtime package
     group, tag `vX.Y.Z`, lockstep 1.x.
   - `zetaide`: the vendored TermIDE product and its `@linxiraos/ide*` and
     `@linxiraos/editor*` npm group, tag `zetaide-vX.Y.Z`, independent semver.
   - `Zeta Terminal`: the Electron/Go fork, tag `zeta-terminal-vX.Y.Z`,
     independent semver. It has no npm package.
   - `suite` (deferred): `suite-vX.Y.Z`, a pins-only release that references
     exact component versions; it never rebuilds or re-tags a component. No
     suite tag is created in the first cutover; the owner reopens it later.
2. **No component tag carries `vX.Y.Z` except `zetacode`.** A `v*` tag continues
   to mean exactly the Zetacode release and remains the only tag the root
   `ci.yml` release detector and `zetacode update` understand.
3. **The zetaide npm group rides the zetaide line.** `@linxiraos/ide`,
   `@linxiraos/ide-windows-x64`, `@linxiraos/ide-linux-x64`,
   `@linxiraos/editor`, `@linxiraos/editor-windows-x64` and
   `@linxiraos/editor-linux-x64` bump and publish together, independently of
   Zetacode. `@linxiraos/editor` is part of this group because its payload is
   the same TermIDE build as zetaide; the pi-messenger editor bridge installs
   the package version resolved from npm and has no compile-time version pin.
4. **Release notes belong to the line that ships.** Zetacode uses the runtime
   package CHANGELOGs and `release-scope.json`; zetaide uses
   `termide/CHANGELOG.md`; Terminal uses a new `terminal/CHANGELOG.md` seeded
   from `terminal/ZETA-FORK.md`; the suite is generated from its pins.
5. **Each component tag still needs source-green CI and its own scope.** A
   component release does not inherit Zetacode's REQ/ADR scope and cannot tag a
   red or cancelled source commit.
6. **Desktop and Work Studio are frozen, not a fourth line.** `desktop/` stays
   private and out of every version gate and release asset. `web-app/` remains
   retired from release (ADR-0100). The paused `@linxiraos/main*` line stays
   manual-only.

The owner selected `1.5.21` as the first cutover for all three active lines on
2026-12-02. `1.6.0` is reserved for explicit manual owner confirmation and must
never be selected automatically by a release script. The first cutover ships
stable versions only.

## Consequences

- The first cutover is `1.5.21`; `1.6.0` remains behind the existing explicit
  owner gate, so the line split does not bypass it.
- A Terminal or zetaide fix ships without pretending `zetacode` changed, and a
  Zetacode release stops waiting on Electron/Go packaging.
- `release-v2.ts`, `set-version.ts`, `check-version-consistency.ts`,
  `release-scope.ts`, `release-policy.ts`, `npm-distributions.ts`, `ci.yml`,
  `terminal-release.yml`, release-note generation and CI-surface guards must be
  split by line. The exact file/command plan is in
  [`document/release-lines.md`](../../release-lines.md).
- Zetacode release assets lose `zeta-ide-*` and `linxira-zeta-terminal-*`. The
  consumers of those URLs (Linxira-OS package repositories) must switch to the
  component release tags; that coordination is an owner-visible migration item.
- `@linxiraos/editor` and `@linxiraos/ide` no longer share a version with
  `@linxiraos/zeta`. The pi-messenger editor bridge already installs the latest
  compatible package and needs no pin change; a future pinned editor version
  becomes an explicit product decision.
- A zetaide release must rebuild and commit the leaf binaries at the release
  version. The current committed leaves carry a `1.5.12` stamp while the
  manifests say `1.5.20`; independent releases cannot rely on a manifest-only
  bump.
- The suite stays deferred in the first cutover; until the owner reopens it,
  consumers pin the component versions directly.
- A future suite tag is metadata, so a later installer can pin a known-good set
  without making the installer a second source of versions.

## Alternatives

- **Keep one `v*` tag for everything.** Rejected: it couples unrelated
  toolchains and hides which product changed.
- **Independent tags without independent npm groups.** Rejected for zetaide:
  a `zetaide-v*` tag that still bumps `@linxiraos/ide` only on the Zetacode
  train would be a label, not a release line.
- **Attach Terminal assets to the Zetacode release** (the current ADR-0107
  shape). Rejected: a Terminal packaging failure becomes a Zetacode release
  failure, and the tag no longer describes what shipped.
- **Let the suite installer rebuild components.** Rejected: the installer would
  become a second release authority.
- **Select `1.6.0` automatically for the first cutover.** Rejected: `1.6.0` is
  reserved for explicit manual owner confirmation.

## Links

- [Detailed release-line plan](../../release-lines.md)
- [ADR-0098: Component release trains](../0098-component-release-trains.md)
- [ADR-0100: Terminal product line](../0100-terminal-product-line-work-studio-retirement.md)
- [ADR-0107: Terminal release assets](../0107-terminal-release-and-embedded-browser.md)
- [Release policy](../../release.md)
- [Requirements ledger REQ-150](../../requirements-ledger.md)
