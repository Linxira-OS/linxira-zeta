# Decoupled product release lines — decision and migration plan

> Historical cutover proposal and pre-cutover audit. Use [the current release
> policy](./release.md#ci-and-release) and the active workflow files for release
> preparation and version checks.

**Status:** owner direction recorded 2026-12-02; the ADR draft remains Proposed
until its number and index row land. No product code, workflow, release
automation, build, tag, or publish was changed by this document. The owner
adopted the recommended defaults with the first cutover at `1.5.21` (`1.6.0` is
reserved for explicit manual owner confirmation) and deferred the suite. The
companion decision record is
[`document/adr/drafts/decoupled-release-lines.md`](adr/drafts/decoupled-release-lines.md).

This plan turns REQ-150 / ADR-0098 into a concrete line split while keeping
`zetacode` and its runtime npm packages in lockstep. It deliberately does not
re-open ADR-0107's embedded-browser defaults; only its Terminal release-asset
leg is superseded.

## 1. Target matrix at a glance

Every line currently sits at `1.5.20`. The owner-selected first cutover is
`1.5.21` for all three active lines; `1.6.0` is reserved for a separate explicit
manual owner confirmation and is not used by this plan's first cutover. After
that, each line increments from its own last tag, never from another line's
version.

| Line | Ships | Version source of truth | Current | First cutover | Tag | GitHub Release |
| --- | --- | --- | --- | --- | --- | --- |
| `zetacode` | CLI/TUI agent, runtime npm packages, native leaves, `pi-messenger` | `packages/coding-agent/package.json` + root catalog | `1.5.20` | `1.5.21` | `vX.Y.Z` (unchanged) | `vX.Y.Z` |
| `zetaide` | `zetaide` binary, `@linxiraos/ide*`, `@linxiraos/editor*` | `termide/npm/ide/package.json` | `1.5.20` | `1.5.21` | `zetaide-vX.Y.Z` | `zetaide-vX.Y.Z` |
| `Zeta Terminal` | Terminal Linux/Windows packages | `terminal/package.json` | `1.5.20` | `1.5.21` | `zeta-terminal-vX.Y.Z` | `zeta-terminal-vX.Y.Z` |
| `suite` (optional) | pins only, no rebuild | component release metadata | none | deferred (no tag) | `suite-vX.Y.Z` (future) | `suite-vX.Y.Z` (future) |

Version rules for the independent lines:

- Stable versions are `X.Y.Z` with numeric segments. The first cutover ships
  stable only; prereleases are deferred until an owner policy authorizes them
  and their npm dist-tag (`next`, never `latest`).
- Tags are immutable once pushed. A failed release publishes the next patch; it
  never force-moves a published tag.
- `1.6.0` is reserved for explicit manual owner confirmation. No component
  script may infer or auto-bump to it.
- The upstream TermIDE version (`termide/Cargo.toml` `0.49.0`) stays upstream
  for snapshot mergeability. It appears only in `zetaide --version` output as
  `zetaide 1.5.21 (termide 0.49.0)`.
- The product version is not the OMP baseline and is not the Wave/TermIDE
  upstream version.

## 2. Current-state audit

### 2.1 One version line is enforced in four places

| Surface | Current behavior | Consequence for this plan |
| --- | --- | --- |
| `scripts/release-v2.ts:39-72` | `ALL_PACKAGES` (14 runtime dirs) + `CATALOG_KEYS` (13 `@linxiraos/*` keys) define the lockstep set. | This is the `zetacode` group; keep it unchanged. |
| `scripts/release-v2.ts:172-247` | `assertConsistency()` requires runtime packages, `desktop/`, `terminal/`, the root catalog, `Cargo.toml`, natives symbols, and `NPM_DISTRIBUTIONS` (editor + termide) to equal the Zetacode version. | Remove `desktop/`, `terminal/`, editor and termide from this gate. |
| `scripts/release-v2.ts:610-631` | The Zetacode bump rewrites `desktop/package*.json` and `terminal/package*.json`. | Remove both; the Terminal line bumps its own manifests. |
| `scripts/set-version.ts:44-75, 227-269` | Mirrors the same package/catalog lists and bumps desktop + Terminal + editor/termide distributions. | Split by line; keep default `zetacode` behavior. |
| `scripts/check-version-consistency.ts:55-80, 193-230, 280-300` | Asserts one expected version across runtime packages, catalog, Cargo, desktop, Terminal, editor/termide npm dists and the README badge. | Make Zetacode-only; add per-line checks. |
| `scripts/npm-distributions.ts:68-85` | Registers `editor/npm/editor` and `termide/npm/ide` as “same line” distributions with exact leaf pins. | Add an explicit `line: "zetaide"`; keep the pin mechanics. |

### 2.2 CI publishes three products from one `v*` tag

`.github/workflows/ci.yml` currently does all of this on a Zetacode release:

- `release_metadata` (lines ~239-261) detects only `refs/tags/v[0-9]*` and
  derives `release-version` from `v<version>`. Component tags are not detected,
  which is correct; component workflows must own their tags.
- `release_product_binaries` (lines ~1401-1471) builds `zeta-ide-linux-x64` and
  `zeta-ide-win-x64.exe` from `termide/`.
- `release_github` (lines ~1550-1680) uploads `zeta-cli-*` and `zeta-ide-*`,
  checksums both, and creates the release.
- `release_editor_packages` (~2029) dispatches `editor-publish.yml`.
- `release_ide_packages` (~2087) dispatches `ide-publish.yml`.
- `release_terminal` (~1767) calls `terminal-release.yml` with the Zetacode tag.
- `verify_linux_upgrade` (~1690) assumes the `linxira-zeta-ide` package version
  matches the Zetacode release tag.

### 2.3 Terminal is explicitly documented both ways

- `document/adr/0100` (Accepted) says Terminal is released through its own
  component train (ADR-0098), not the root chain.
- `terminal/ZETA-FORK.md` says `terminal/` is an independent product unit with
  a separate `zeta-terminal-v*` namespace and is not part of the current
  release chain.
- `document/adr/0107` (Accepted later) says Terminal packages are attached to
  the Zeta GitHub Release, and `terminal-release.yml` implements that.
- Commit `3c6da7fa3e` (“fix(release): version Terminal with the product line”)
  then put `terminal/package.json` on the Zetacode line.

The tree therefore has four conflicting statements. This plan resolves them by
keeping ADR-0100 and `ZETA-FORK.md`'s independent train, retaining ADR-0107's
embedded-browser decisions (points 1, 2, 4), and superseding only its point 3
(the release-asset attachment).

### 2.4 Zetaide has no GitHub Release today

`@linxiraos/ide` and `@linxiraos/editor` are published as side effects of a
Zetacode release. There is no `zetaide-v*` tag, no zetaide release body, and no
zetaide release assets beyond the `zeta-ide-*` files uploaded to the Zetacode
release. A real independent line needs all four.

### 2.5 Release notes are Zetacode-only

`scripts/ci-release-notes.ts` walks `packages/*/CHANGELOG.md` (line 37), resolves
its floor from `vX.Y.Z` tags (line 239), and builds asset links for
`zeta-cli-*` + `zeta-ide-*` (lines 349-384). It has no source for
`termide/` or `terminal/` notes. `termide/CHANGELOG.md` exists but is never
published. `terminal/` has no changelog; `terminal/ZETA-FORK.md` is a
modification log, not release notes.

### 2.6 The committed zetaide payload is already version-stale

The committed leaves report:

- `termide/npm/ide-windows-x64/bin/termide.exe.stamp.json` → `1.5.12`
- `termide/npm/ide-linux-x64/bin/termide-linux-x64.stamp.json` → `1.5.12`

while all manifests say `1.5.20`. `ci-release-publish.ts --ide` publishes the
leaves as-authored and only `--editor` checks that a payload file exists; neither
checks the payload version. `release-v2.ts` bumps the manifests without
rebuilding the binaries. An independent zetaide release must therefore add a
payload-version gate and a rebuild step; otherwise a `zetaide-v1.5.21` release
can publish a launcher at 1.5.21 whose binary says 1.5.12.

## 3. Version/tag/release matrix

### 3.1 `zetacode` (unchanged tag, reduced surface)

- **First cutover:** `1.5.21` (`v1.5.21`). `1.6.0` remains reserved for an
  explicit manual owner confirmation.
- **Tag:** `vX.Y.Z`.
- **Release commit subject:** `chore: bump version to X.Y.Z` (the root CI
  concurrency group and `selectLatestZetaTag` depend on this exact prefix).
- **Version source:** `packages/coding-agent/package.json`; root catalog and
  `Cargo.toml` follow; `README.md` badge follows.
- **Lockstep members:** the 14 `ALL_PACKAGES` dirs, 13 catalog keys, root
  `Cargo.toml`/`Cargo.lock` workspace members, natives stamps, README badge.
- **GitHub Release:** `vX.Y.Z`, created by `release_github` in `ci.yml`.
- **Assets:** `zeta-cli-*`, browser relay extension, example-plugin zip,
  `packaging/package-linkage.json`, `LICENSE`, `THIRD-PARTY-NOTICES.txt`,
  `SHA256SUMS.txt`.
- **npm group:** see §4.1.
- **Release notes:** `scripts/ci-release-notes.ts` + `release-scope.json`.

### 3.2 Component release mechanics

Both component scripts follow the existing `release-v2.ts` atomic model: verify
the pre-bump source commit's push run is green, commit the line-only bump, then
push `refs/heads/main` and `refs/tags/<line>-v<version>` together. The bump
commit subject must not start with `chore: bump version to `, so the root
release detector stays off. A tag-only push is a manual recovery path only
after the bump commit is already on `main`.

### 3.3 `zetaide` (new independent line)

- **First cutover:** `1.5.21` (`zetaide-v1.5.21`); stable only.
- **Tag:** `zetaide-vX.Y.Z`.
- **Release commit subject:** `chore: bump zetaide version to X.Y.Z` (does not
  match the Zetacode bump prefix, so `selectLatestZetaTag` ignores it).
- **Version source:** `termide/npm/ide/package.json`.
- **Lockstep members:** `@linxiraos/ide`, `@linxiraos/ide-windows-x64`,
  `@linxiraos/ide-linux-x64`, `@linxiraos/editor`,
  `@linxiraos/editor-windows-x64`, `@linxiraos/editor-linux-x64`.
- **GitHub Release:** `zetaide-vX.Y.Z`, created by the new
  `.github/workflows/zetaide-release.yml`.
- **Assets:** `zeta-ide-linux-x64`, `zeta-ide-win-x64.exe`,
  `LICENSE`, `THIRD-PARTY-NOTICES.txt`, `SHA256SUMS.txt`.
- **npm group:** see §4.2.
- **Release notes:** `termide/CHANGELOG.md`, generated per §6.

### 3.4 `Zeta Terminal` (new independent line)

- **First cutover:** `1.5.21` (`zeta-terminal-v1.5.21`); stable only.
- **Tag:** `zeta-terminal-vX.Y.Z`.
- **Release commit subject:** `chore: bump terminal version to X.Y.Z`.
- **Version source:** `terminal/package.json`; `terminal/package-lock.json`
  follows. `terminal/version.cjs` already prints the package version.
- **GitHub Release:** `zeta-terminal-vX.Y.Z`, created by the rewritten
  `.github/workflows/terminal-release.yml`.
- **Assets:** `linxira-zeta-terminal-linux-x64-X.Y.Z.zip`,
  `linxira-zeta-terminal-linux-x64-X.Y.Z.AppImage`,
  `linxira-zeta-terminal-win-x64-X.Y.Z.zip`,
  `linxira-zeta-terminal-win-x64-X.Y.Z.exe` (NSIS installer),
  `linxira-zeta-terminal.desktop`, `linxira-zeta-terminal.png`, `LICENSE`,
  `THIRD-PARTY-NOTICES.txt`, `SHA256SUMS.txt`.
- **npm group:** none; `linxira-zeta-terminal` is private and not a root
  workspace member.
- **Release notes:** new `terminal/CHANGELOG.md`, generated per §6.

### 3.5 `suite` (deferred, pins only)

- **Status:** deferred by the owner on 2026-12-02; no `suite-v*` tag is created
  in the first cutover.
- **Future tag:** `suite-vX.Y.Z`.
- **Contents:** `zeta-suite-pins.json` with exact component versions, source
  SHAs, asset URLs and checksums. No source build, no npm publish, no re-tag.
- **Release notes:** generated from the pins and the component release links.
- Implement only after at least one independent release of each line exists and
  the owner reopens the suite line; until then a suite tag would have nothing
  meaningful to pin.

### 3.6 Frozen / retired surfaces

| Surface | Decision in this plan |
| --- | --- |
| `desktop/` (`zeta-desktop`) | Private and frozen at its last version. No release line, no version gate, no package-linkage bump. Archive separately when ADR-0100 cleanup lands. |
| `web-app/` / Work Studio | Retired from release by ADR-0100; not revived by this plan. |
| `@linxiraos/main*` | Paused; manual `publish_zetawork` only. |
| `@linxiraos/zeta-web` | Retired with Work Studio; no release line and no publish job. |

Do not create `desktop-v*`, `studio-v*`, `web-v*` or `editor-v*` tags.

If `@linxiraos/main` is ever revived, its launcher's exact companion pins
(`@linxiraos/zeta`, `@linxiraos/ide`) must become explicit compatible ranges or
suite pins. It cannot keep assuming that the runtime and zetaide versions are
equal.

## 4. npm package groups

### 4.1 Runtime group — lockstep with `zetacode`

Published by `release_npm`, `release_native_leaves`, and
`release_plugin_packages` in `ci.yml`; trusted publisher binds `ci.yml`.

| Package | Source |
| --- | --- |
| `@linxiraos/pi-utils` | `packages/utils` |
| `@linxiraos/pi-agent-core` | `packages/agent` |
| `@linxiraos/pi-catalog` | `packages/catalog` |
| `@linxiraos/pi-ai` | `packages/ai` |
| `@linxiraos/pi-tui` | `packages/tui` |
| `@linxiraos/pi-mnemopi` | `packages/mnemopi` |
| `@linxiraos/zeta-compact` | `packages/snapcompact` |
| `@linxiraos/pi-stats` | `packages/stats` |
| `@linxiraos/zeta` | `packages/coding-agent` |
| `@linxiraos/pi-channels` | `packages/channels` |
| `@linxiraos/pi-natives` | `packages/natives` |
| `@linxiraos/zeta-schema` | `packages/omptype` |
| `@linxiraos/pi-wire` | `packages/wire` |
| `@linxiraos/pi-natives-linux-x64` | generated leaf |
| `@linxiraos/pi-natives-win32-x64` | generated leaf |
| `@linxiraos/pi-messenger` | `plugins/official/pi-messenger` |

### 4.2 Zetaide group — independent lockstep

Published by `zetaide-release.yml`, dispatching `editor-publish.yml` and
`ide-publish.yml` so the existing npm trusted-publisher bindings remain valid
(npm binds the workflow file that executes `npm publish`).

| Package | Source |
| --- | --- |
| `@linxiraos/ide` | `termide/npm/ide` |
| `@linxiraos/ide-windows-x64` | `termide/npm/ide-windows-x64` |
| `@linxiraos/ide-linux-x64` | `termide/npm/ide-linux-x64` |
| `@linxiraos/editor` | `editor/npm/editor` |
| `@linxiraos/editor-windows-x64` | `editor/npm/editor-windows-x64` |
| `@linxiraos/editor-linux-x64` | `editor/npm/editor-linux-x64` |

`@linxiraos/editor` belongs here because its payload is the same TermIDE
`termide-editor` build. `plugins/official/pi-messenger/editor-binary.ts`
installs `@linxiraos/editor` by package name and resolves the leaf, so it does
not need a compile-time pin to the Zetacode version. If a pinned editor is ever
wanted, that is a separate product decision and an explicit dependency, not a
return to lockstep.

### 4.3 Dist-tags

- All stable publishes use `latest` on their own package name.
- A component prerelease publishes with `next`; it must never move `latest`.
- `zetacode update` and the npm distribution launchers resolve their own
  group's version. A zetaide version higher than the installed Zetacode version
  is normal and must not trigger a Zetacode update check.

## 5. Asset naming and release ownership

| Line | Asset | Naming rule | Produced by |
| --- | --- | --- | --- |
| `zetacode` | CLI binaries | `zeta-cli-<os>-<arch>[.exe]`; current shipped set: `zeta-cli-linux-x64`, `zeta-cli-linux-musl-x64`, `zeta-cli-windows-x64.exe` | `ci:release:build-binaries` |
| `zetacode` | Relay | `zeta-browser-relay-extension.zip` | `packages/browser-relay` |
| `zetacode` | Example plugin | `zeta-plugin-example-<plugin-package-version>.zip` | `build-example-plugin-zip.ts` |
| `zetacode` | Linkage | `package-linkage.json` (uploaded from `packaging/package-linkage.json`) | repo file |
| `zetacode` | Common | `LICENSE`, `THIRD-PARTY-NOTICES.txt`, `SHA256SUMS.txt` | release job |
| `zetaide` | Bare binaries | `zeta-ide-linux-x64`, `zeta-ide-win-x64.exe` | `ci:release:build-binaries` |
| `zetaide` | Common | `LICENSE`, `THIRD-PARTY-NOTICES.txt`, `SHA256SUMS.txt` | zetaide release job |
| `Zeta Terminal` | Linux zip | `linxira-zeta-terminal-linux-x64-<version>.zip` | electron-builder `--linux zip` |
| `Zeta Terminal` | Linux AppImage | `linxira-zeta-terminal-linux-x64-<version>.AppImage` | electron-builder `--linux AppImage` |
| `Zeta Terminal` | Desktop metadata | `linxira-zeta-terminal.desktop`, `linxira-zeta-terminal.png` | Terminal release job |
| `Zeta Terminal` | Windows zip | `linxira-zeta-terminal-win-x64-<version>.zip` | electron-builder `--win zip` |
| `Zeta Terminal` | Windows installer | `linxira-zeta-terminal-win-x64-<version>.exe` | electron-builder `--win nsis` |
| `Zeta Terminal` | Common | `LICENSE`, `THIRD-PARTY-NOTICES.txt`, `SHA256SUMS.txt` | Terminal release job |
| `suite` | Pins | `zeta-suite-pins.json` | suite release script |

Rules:

- Keep the existing `zeta-ide-*` basenames. Only the release URL changes from
  `releases/download/v<ver>/` to `releases/download/zetaide-v<ver>/`. This
  minimizes churn in the Linxira PKGBUILDs, which fetch the names verbatim.
- Terminal keeps the electron-builder `artifactName`
  (`${name}-${platform}-${arch}-${version}.${ext}`) and the stable package name
  `linxira-zeta-terminal`; do not rename the package to match the tag.
- Each release uploads its own `SHA256SUMS.txt` covering that release only.
  There is no cross-line checksum file.
- A release must not upload another line's assets. In particular, the Zetacode
  release must not contain `zeta-ide-*` or `linxira-zeta-terminal-*`.

## 6. Release-note ownership

| Line | Canonical source | Generator | Floor/tag filter | Traceability |
| --- | --- | --- | --- | --- |
| `zetacode` | `packages/*/CHANGELOG.md` + `UPDATE-LOG.md` | existing `ci-release-notes.ts` | `vX.Y.Z` only | `release-scope.json` entry for the version |
| `zetaide` | `termide/CHANGELOG.md` (Zeta `[Unreleased]` section) | new `ci-component-release-notes.ts --line zetaide` | `zetaide-vX.Y.Z` only | component scope entry |
| `Zeta Terminal` | new `terminal/CHANGELOG.md` (seeded from `ZETA-FORK.md`) | same component generator, `--line terminal` | `zeta-terminal-vX.Y.Z` only | component scope entry |
| `suite` | generated pins | suite script | `suite-vX.Y.Z` only | none |

Rules:

- Promote only the line's `## [Unreleased]` section in its own changelog. Never
  rewrite upstream TermIDE sections (`0.49.0`, `0.46.0`, …); they remain
  historical provenance.
- `termide/VENDOR.md` remains the deviation ledger; it is not release notes.
- `terminal/ZETA-FORK.md` remains the fork/modification provenance; the new
  `terminal/CHANGELOG.md` is the user-visible notes source.
- Each component release body includes its own traceability block (ADRs/REQs)
  when its scope declares one. A line with no declared scope must say so and
  must not borrow another line's scope.

## 7. Release-scope and policy changes

Keep `release-scope.json` backward compatible. Add a `componentReleases` map
rather than re-keying the existing `releases` map:

```json
{
  "releases": { "1.5.21": { "requirements": ["REQ-..."], "adrs": ["...."] } },
  "componentReleases": {
    "zetaide": { "1.5.21": { "requirements": ["REQ-..."], "adrs": ["...."] } },
    "zeta-terminal": { "1.5.21": { "requirements": ["REQ-..."], "adrs": ["...."] } }
  }
}
```

The `REQ-...`/`....` values are schema placeholders. A real entry must name
existing ledger rows and ADR IDs; an empty requirement list is a scope-gate
failure, not a shortcut.

`release-scope.ts` changes later:

- `readReleaseScope()` keeps returning `releases` for Zetacode.
- Add `readComponentReleaseScope(line)` and
  `isPublicRelease(version, line?)`.
- `evaluateScope()` accepts a `line` argument (`zetacode` default); the
  structural ADR-index pass stays global.
- CLI: `bun scripts/release-scope.ts check --line zetaide --version 1.5.21`.

`release-policy.ts` changes later:

- Keep `classifyReleaseVersion()` exactly as-is for `zetacode` (freeze line
  `1.5`, public from `1.5.10`, no prereleases).
- Add `classifyComponentVersion(line, version)`: stable semver is publishable
  and asset-allowed; prerelease is rejected until an explicit `--tag next`
  policy exists; no Zetacode freeze lookup.
- Strip the line's tag prefix (`zetaide-v`, `zeta-terminal-v`, `suite-v`)
  before validation. The current parser only strips `v`.

## 8. Migration plan

### Phase 0 — decide (this change)

- Owner reviews this plan and the ADR draft.
- No code, workflow, build, tag or publish changes.
- Acceptance of the ADR draft allocates its ADR number, moves it to
  `document/adr/NNNN-...md`, and adds the index row in the same change.

### Phase 1 — split version tooling (PR A)

Do not merge this phase alone and then cut a Zetacode release: it removes
editor/ide/Terminal from the Zetacode bump before the component workflows exist.
Land Phase 1 and Phase 2 in the same integration window.

Exact files:

| File | Change |
| --- | --- |
| `scripts/release-lines.ts` (new) | Line registry: `id`, `tagPrefix`, version manifests, runtime package dirs, npm distribution dirs, changelog source, scope key, asset family, release workflow. One source for all scripts. |
| `scripts/release-v2.ts` | Keep `ALL_PACKAGES`/`CATALOG_KEYS`; remove `desktop/*` and `terminal/*` from `assertConsistency` and Step 3; remove `NPM_DISTRIBUTIONS` bump/check; stop bumping `package-linkage.json` desktop row; keep tag `v${version}` and commit subject. |
| `scripts/set-version.ts` | Add `--line <zetacode|zetaide|terminal>`; default `zetacode`. Zetacode branch equals today minus desktop/Terminal/editor/ide. Zetaide branch bumps `termide/npm/ide*` and `editor/npm/editor*` with pins. Terminal branch bumps `terminal/package*.json`. |
| `scripts/check-version-consistency.ts` | Zetacode-only: remove desktop, Terminal, editor/ide distribution checks. Keep runtime packages, catalog, Cargo, stamps, README. |
| `scripts/check-component-versions.ts` (new) | `--line zetaide`: launcher + leaves + exact pins all equal the line version, and binary stamps report the line version. `--line terminal`: package + lock root version equal. `--line zetacode` delegates to the existing checker if useful. |
| `scripts/npm-distributions.ts` | Add `line: "zetaide"` to both distributions. Keep `paused` behavior and pin discovery unchanged. |
| `scripts/release-policy.ts` | Add component classifier/tag-prefix stripping; leave Zetacode classifier unchanged. |
| `scripts/release-scope.ts` | Add `componentReleases` read path and `line` argument; keep Zetacode behavior and existing tests. |
| `scripts/release.ts` | No behavior change expected; add a regression test proving `selectLatestZetaTag` ignores `zetaide-v*` and `zeta-terminal-v*`. |
| `scripts/ci-release-publish.ts` | Keep `--editor`/`--ide`; add a leaf payload version/stamp gate for both. Optionally add `--zetaide` that runs editor then ide with the same gate. |
| `scripts/ci-release-build-binaries.ts` | No source change required if both lines reuse the `zeta-ide-*` targets; expose the target set from the line registry so a workflow cannot drift. |
| `scripts/release-chain.test.ts`, `scripts/release-scope.test.ts`, `scripts/release-freeze.test.ts` | Update expectations; add component-tag and line-isolation cases. |
| `termide/build.rs` | Read `termide/npm/ide/package.json` instead of `packages/coding-agent/package.json` for `ZETA_DISPLAY_VERSION`; add the new path to `rerun-if-changed`. |
| `termide/VENDOR.md` | Change deviation 35's description to the zetaide version source. |
| `packaging/package-linkage.json` | Keep `zeta-desktop` frozen at its current version; add component pins only if the external contract needs them. Do not bump the desktop row from the Zetacode release. |

Validation for Phase 1 (no builds):

```bash
bun test scripts/release-chain.test.ts scripts/release-freeze.test.ts scripts/release-scope.test.ts
bun scripts/check-version-consistency.ts
bun scripts/set-version.ts 1.5.21 --line zetacode --dry-run
bun scripts/set-version.ts 1.5.21 --line zetaide --dry-run
bun scripts/set-version.ts 1.5.21 --line terminal --dry-run
bun scripts/check-component-versions.ts --line zetaide
bun scripts/check-component-versions.ts --line terminal
```

### Phase 2 — split CI and release workflows (PR B, same window)

Exact files:

| File | Change |
| --- | --- |
| `.github/workflows/zetaide-release.yml` (new) | Trigger `push.tags: ["zetaide-v*"]` + `workflow_dispatch` (`tag`, `dry_run`). Checkout the tag, verify the source commit's root CI is green, build `zeta-ide-*`, dispatch `editor-publish.yml` and `ide-publish.yml` with `--ref <tag>` and wait, generate notes from `termide/CHANGELOG.md`, create/update release `zetaide-vX.Y.Z`, upload binaries + common assets + `SHA256SUMS.txt`. |
| `.github/workflows/terminal-release.yml` | Replace `release: published` and `workflow_call` with `push.tags: ["zeta-terminal-v*"]` + `workflow_dispatch` (`tag`). Keep the existing Linux/Windows matrix and build commands. After packing, create release `zeta-terminal-vX.Y.Z` (or `--clobber` upload to an existing draft) with the zips + common assets + `SHA256SUMS.txt`. Checkout the requested tag. |
| `.github/workflows/ci.yml` | Delete `release_product_binaries`; delete `release_editor_packages`, `release_ide_packages`, `release_terminal`; remove `release_product_binaries` from `release_github.needs`; remove `zeta-ide-*` from preflight/checksums/`softprops` files; remove Terminal from release docs preflight. `release_metadata` still detects only `v[0-9]*`; leave it. |
| `scripts/ci-release-notes.ts` | Add `--line` (default `zetacode`); resolve floors per tag prefix; build asset sections per line. Zetacode section loses `zeta-ide-*`. |
| `scripts/ci-component-release-notes.ts` (new) | Generate zetaide/Terminal notes from their changelogs; same changelog-span logic, but only its line's tags. |
| `scripts/check-ci-surface.ts` + `scripts/brand/ci-surface-registry.ts` | Remove deleted job entries and the `release_github` edge to `release_product_binaries`; register the new workflow file and its `publish`/`release` jobs so an upstream merge cannot drop them. |
| `scripts/check-local-ci-parity.ts` | Remove the deleted `ci.yml` jobs from `EXCLUDED`; the new component workflows are separate files and are not mirrored locally. |
| `scripts/check-release-asset-names.ts` | No CLI change; add a component-asset guard (or extend this script) so each workflow's uploaded names match its declared line assets. |
| `scripts/check-release-docs.ts` | Keep Zetacode-only behavior; for component releases use the component notes check. |
| `.gitea/workflows/local-ci.yml` | Comment list only: drop `release_product_binaries`/`release_terminal`/`release_ide_packages` from the “cut” list and mention the separate component workflows. No local release job. |
| `document/agents/workflow/release-pipeline.md` | Rewrite the order: Zetacode no longer publishes zetaide/Terminal. Add the component workflow order and failure fingerprints. |
| `document/agents/workflow/release-publish.md` | Document the zetaide npm group and the unchanged trusted-publisher files. |
| `document/release.md` | Replace the Terminal-coupled paragraphs and the “direction note” with a link to this plan once accepted. |
| `terminal/ZETA-FORK.md` | Update the release-scope paragraph to say the independent train now exists (rather than “planned”). |
| `packaging/package-linkage.json` + `docs/package-repository-linkage.md` | Update the external mapping: Zetacode assets stay on `v*`; zetaide assets move to `zetaide-v*`; Terminal packages move to `zeta-terminal-v*`. |

Validation for Phase 2 (no builds):

```bash
bun test scripts/release-chain.test.ts scripts/release-freeze.test.ts scripts/release-scope.test.ts
bun scripts/check-ci-surface.ts
bun scripts/check-local-ci-parity.ts
bun scripts/check-release-asset-names.ts
bun scripts/check-adr-index.ts
```

#### Workflow command skeletons

Zetaide build (Linux runner; the Windows leg cross-compiles):

```bash
bun install --frozen-lockfile
# Windows leg only:
sudo apt-get update && sudo apt-get install -y --no-install-recommends mingw-w64 nasm
RELEASE_TARGETS=zeta-ide-linux-x64 bun run ci:release:build-binaries
RELEASE_TARGETS=zeta-ide-win-x64 bun run ci:release:build-binaries
bun scripts/ci-release-publish.ts --editor   # dispatched via editor-publish.yml
bun scripts/ci-release-publish.ts --ide      # dispatched via ide-publish.yml
bun run ci:release:checksums SHA256SUMS.txt \
  packages/coding-agent/binaries/zeta-ide-* \
  LICENSE THIRD-PARTY-NOTICES.txt
```

Terminal build (from `terminal/`; Linux and Windows matrix as today):

```bash
npm ci --no-audit --no-fund
npm run build:prod
task build:backend
task build:tsunamiscaffold
npm exec electron-builder -- -c electron-builder.config.cjs -p never --linux zip
npm exec electron-builder -- -c electron-builder.config.cjs -p never --win zip
```

The release job then uploads `terminal/make/*.zip` plus `LICENSE`,
`THIRD-PARTY-NOTICES.txt` and a generated `SHA256SUMS.txt` to
`zeta-terminal-vX.Y.Z`.

### Phase 3 — first independent releases

Zetaide (after Phase 1+2 are on `main`):

```bash
# 1. Bump only the zetaide line.
bun scripts/set-version.ts 1.5.21 --line zetaide
# 2. Rebuild and commit the two leaf payloads at 1.5.21 (termide/VENDOR.md recipe),
#    then run the new payload-version gate:
bun scripts/check-component-versions.ts --line zetaide
# 3. Release.
bun scripts/release-component.ts zetaide 1.5.21 --watch
```

The component release script must commit `chore: bump zetaide version to 1.5.21`,
wait for the source commit's push run to be green, tag `zetaide-v1.5.21`, and
push the tag. It must not force an existing tag or reuse a published version.

Terminal:

```bash
bun scripts/set-version.ts 1.5.21 --line terminal
bun scripts/release-component.ts terminal 1.5.21 --watch
```

Zetacode (unchanged command, reduced surface):

```bash
bun scripts/release-v2.ts 1.5.21 --watch
```

Suite: deferred by the owner. Do not create a `suite-v*` tag or run a suite
release in this cutover. The future pins-only command belongs to §3.5 and needs
a separate owner re-open.

Manual recovery (never re-tag):

```bash
gh workflow run zetaide-release.yml --ref zetaide-v1.5.21
gh workflow run terminal-release.yml --ref zeta-terminal-v1.5.21
gh workflow run editor-publish.yml --ref zetaide-v1.5.21
gh workflow run ide-publish.yml --ref zetaide-v1.5.21
```

Post-release verification:

```bash
gh release view zetaide-v1.5.21
gh release view zeta-terminal-v1.5.21
npm view @linxiraos/ide@1.5.21 version
npm view @linxiraos/editor@1.5.21 version
npm view @linxiraos/zeta@1.5.21 version
git tag --points-at HEAD
```

### Phase 4 — downstream cleanup

- Update Linxira-OS package repositories to fetch zetaide assets from
  `releases/download/zetaide-v<ver>/` and Terminal packages from
  `releases/download/zeta-terminal-v<ver>/`.
- Update `packaging/package-linkage.json` and its docs with the verified
  component versions after the first release.
- Archive the frozen `desktop/` path when the ADR-0100 cleanup is scheduled;
  keep it out of release gates until then.
- Remove any remaining comments that call Terminal “part of the Zetacode
  release” or editor/ide “same-line companions” of the runtime.

## 9. Exact later code changes, grouped by concern

### Version and scope

- New `scripts/release-lines.ts` line registry.
- `scripts/release-v2.ts`: Zetacode-only package/catalog/Cargo/README/changelog
  bump; remove terminal, desktop and npm-distribution work.
- `scripts/set-version.ts`: `--line`; three line-specific branches.
- `scripts/check-version-consistency.ts`: Zetacode-only.
- New `scripts/check-component-versions.ts`: zetaide and Terminal gates,
  including the leaf payload stamp check.
- `scripts/release-policy.ts`: component classifier and tag-prefix strip.
- `scripts/release-scope.ts`: `componentReleases`, `line` argument, per-line
  notes traceability.
- `scripts/release.ts`: regression test only; `selectLatestZetaTag` is already
  safe for prefixed tags.

### Release automation

- New `scripts/release-component.ts` (or `scripts/release-zetaide.ts` +
  `scripts/release-terminal.ts` if the shared registry makes that cleaner):
  explicit version validation, line-only bump, changelog promotion, source-CI
  wait, component tag, tag push, optional watch.
- `scripts/ci-release-publish.ts`: payload version/stamp gate; optional
  `--zetaide` orchestration.
- `scripts/setup-npm-trust.ts`: no workflow-file change if
  `editor-publish.yml`/`ide-publish.yml` remain the publishing files; add a
  test/assertion that every zetaide package maps to one of those two files.
- `scripts/ci-release-notes.ts` + new `scripts/ci-component-release-notes.ts`.

### CI

- New `.github/workflows/zetaide-release.yml`.
- Rewritten `.github/workflows/terminal-release.yml`.
- `.github/workflows/ci.yml`: remove the zetaide/Terminal build and publish
  jobs, asset families, checksums, preflight and needs edges.
- `scripts/brand/ci-surface-registry.ts`: job inventory and needs edges.
- `scripts/check-local-ci-parity.ts`: classification map.
- `scripts/check-release-asset-names.ts`: add component asset families or a
  separate component guard.
- `scripts/release-chain.test.ts`: remove zetaide from Zetacode asset
  expectations; add zetaide/Terminal workflow assertions.
- `.gitea/workflows/local-ci.yml`: comments only.

### Product/build version sources

- `termide/build.rs`: `zeta_version()` reads
  `termide/npm/ide/package.json`; add `rerun-if-changed` for it.
- `termide/src/main.rs` and `termide/src/editor_entry.rs`: no code change if
  they keep using `ZETA_DISPLAY_VERSION`; update help text only if it names a
  Zetacode version.
- `terminal/version.cjs` / `terminal/electron-builder.config.cjs`: no source
  change; the release script passes the independent version.
- `packaging/package-linkage.json`: freeze the desktop row; add component pins
  when the external contract is updated.

### Documentation

- `document/release.md` (release policy and product-line section).
- `document/agents/workflow/release-pipeline.md`.
- `document/agents/workflow/release-publish.md`.
- `document/adr/` (allocate the draft, add index row, mark ADR-0098 superseded
  and ADR-0107 decision 3 superseded only after owner acceptance).
- `terminal/ZETA-FORK.md`, `termide/VENDOR.md`.
- `docs/package-repository-linkage.md`.
- New `terminal/CHANGELOG.md`.

## 10. Owner decisions recorded (2026-12-02)

The owner adopted the recommended defaults with these binding adjustments:

1. **First cutover is `1.5.21`, not `1.6.0`.** `1.6.0` is reserved for explicit
   manual owner confirmation; no component script may select it automatically.
2. **Terminal gets its own GitHub Release** (`zeta-terminal-v*`) instead of
   remaining attached to the Zetacode release. This supersedes ADR-0107
   decision 3.
3. **`@linxiraos/editor*` rides the zetaide line**, not the Zetacode runtime
   lockstep group.
4. **Desktop is frozen** and removed from all version gates and release assets.
5. **The suite is deferred.** No `suite-v*` tag is created in the first cutover;
   a later explicit owner decision reopens it.
6. **Component releases are stable-only for now.** Prereleases require a later
   owner policy and npm dist-tag handling.
7. **Zetaide uses product semver** (minor for user-visible features, patch for
   fixes), with the upstream TermIDE version only in parentheses.

Remaining implementation dependency (not a product decision):

- Linxira-OS package repositories must switch from `v<ver>` to
  `zetaide-v<ver>` / `zeta-terminal-v<ver>` URLs when the component releases
  publish. The cutover is not complete until those consumers are updated.
- Each line still needs its own verified scope entry and changelog content
  before tagging; those are release-owner tasks under the existing gates.

## 11. Acceptance checklist for the implementation phase

- [ ] `bun test scripts/release-chain.test.ts scripts/release-freeze.test.ts scripts/release-scope.test.ts` passes.
- [ ] `bun scripts/check-version-consistency.ts` passes with only the Zetacode line.
- [ ] `bun scripts/check-component-versions.ts --line zetaide` and `--line terminal` pass.
- [ ] `bun scripts/check-ci-surface.ts`, `check-local-ci-parity.ts`, `check-release-asset-names.ts`, `check-adr-index.ts` pass.
- [ ] A Zetacode release contains no `zeta-ide-*` or `linxira-zeta-terminal-*` assets.
- [ ] A `zetaide-v*` release publishes both npm groups and both bare binaries; the leaf binaries report the tag version.
- [ ] A `zeta-terminal-v*` release contains both zips and no npm publish.
- [ ] `selectLatestZetaTag` ignores component tags and still finds the latest `v*`.
- [ ] The first cutover tags are `v1.5.21`, `zetaide-v1.5.21` and `zeta-terminal-v1.5.21`; no `1.6.0` tag exists without explicit owner confirmation.
- [ ] No `suite-v*` tag is created while the suite remains deferred.
- [ ] No published tag is moved, and no upstream changelog section is rewritten.
