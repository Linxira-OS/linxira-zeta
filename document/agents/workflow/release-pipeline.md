# Release pipeline (2026-12-02)

Operational map of the decoupled release lines. `document/release.md` remains
the policy source; `document/release-lines.md` is the migration plan. This page
is the order and the failure fingerprints.

## Lines

| Line | Tag | Workflow | Ships |
| --- | --- | --- | --- |
| `zetacode` | `vX.Y.Z` | `.github/workflows/ci.yml` | CLI/TUI runtime, runtime npm packages, native leaves, built-in `example-panel` (inside npm + binaries) |
| `zetaide` | `zetaide-vX.Y.Z` | `.github/workflows/zetaide-release.yml` | `@linxiraos/ide*`, `@linxiraos/editor*`, bare `zeta-ide-*` binaries |
| `Zeta Terminal` | `zeta-terminal-vX.Y.Z` | `.github/workflows/terminal-release.yml` | Terminal Linux zip + AppImage, Windows zip + NSIS installer, desktop metadata, matching zetacode binary with embedded built-in plugins |
| `suite` | `suite-vX.Y.Z` (deferred) | — | pins only, no build; no tag in the first cutover |

`desktop/` is frozen and appears on none of these lines. A `v*` tag means only
Zetacode; component tags never feed `release_metadata` or `zetacode update`.

## Zetacode order

1. `release-v2` bumps the runtime version, commits, tags `v<version>`, and
   pushes the branch + tag atomically. `1.6.0` requires
   `--owner-confirmed-1.6.0`; a script never selects it.
2. `release_metadata` detects only a `v[0-9]*` tag at HEAD. A release run skips
   the ordinary test fan-out; `check` still runs every guard, and `bazel_lock`,
   `native_addons`, `native_addons_cross`, and `install_methods` still run.
3. `release_gate` aggregates those release prerequisites.
4. In parallel: `release_binary`, `release_native_leaves`.
5. `release_npm` publishes the runtime workspace packages after native leaves
   exist.
6. `release_github` uploads CLI binaries, relay extension, example-plugin zip,
   `packaging/package-linkage.json`, `LICENSE`, `THIRD-PARTY-NOTICES.txt` and
   `SHA256SUMS.txt`. It never uploads `zeta-ide-*` or
   `linxira-zeta-terminal-*`.

## zetaide order

1. Prepare the line: `bun scripts/set-version.ts 1.5.21 --line zetaide`, rebuild
   and commit the four leaf payloads (termide/VENDOR.md recipe), then
   `bun scripts/check-component-versions.ts --line zetaide`.
2. `bun scripts/release-component.ts zetaide 1.5.21` promotes
   `termide/CHANGELOG.md`, commits `chore: bump zetaide version to 1.5.21`,
   waits for the source push run, and tags `zetaide-v1.5.21`.
3. `zetaide-release.yml` checks the payload gate again, builds
   `zeta-ide-linux-x64` / `zeta-ide-win-x64.exe`, dispatches
   `editor-publish.yml` and `ide-publish.yml`, then creates the
   `zetaide-v1.5.21` GitHub Release with only its binaries, common texts and
   checksums.
4. Manual recovery: `gh workflow run zetaide-release.yml --ref zetaide-v1.5.21`.
   Never force-move a published tag.

## Terminal order

1. `bun scripts/release-component.ts terminal 1.5.21` bumps
   `terminal/package*.json`, promotes `terminal/CHANGELOG.md` when present,
   commits `chore: bump terminal version to 1.5.21`, waits for source CI, and
   tags `zeta-terminal-v1.5.21`.
2. `terminal-release.yml` packages Linux zip + AppImage, the Windows zip +
   NSIS installer and the `.desktop`/PNG desktop metadata, verifies the tag
   version against the manifests, and creates the `zeta-terminal-v1.5.21`
   GitHub Release with those assets, `LICENSE`, `THIRD-PARTY-NOTICES.txt` and
   `SHA256SUMS.txt`.
3. `notify-packages` calls `Linxira-OS/packages/.github/workflows/notify-sync.yml`
   after the release exists (requires the org `PACKAGES_SYNC_TOKEN`). The
   packages `auto-bump` job runs
   `sync-upstream.py` (terminal/assets) and then `sync-zeta-suite.py`, which
   advances `linxira-zeta`'s version and dependency floors from the component
   PKGBUILDs; `zeta-stack` builds and validates the resulting artifacts.
4. Manual recovery: `gh workflow run terminal-release.yml --ref zeta-terminal-v1.5.21`.

## Why component releases do not use `ci.yml`

A GitHub Release created with the workflow `GITHUB_TOKEN` does not start another
workflow, and a Zetacode release must not wait on Electron/Go or the TermIDE
Rust build. Each component workflow triggers on its own tag (and a
`workflow_dispatch` for recovery), checks out that tag, and owns its assets.
npm trusted publishing still binds to `editor-publish.yml` / `ide-publish.yml`,
so `zetaide-release.yml` dispatches those files instead of publishing inline.

## Load-bearing details

- Terminal's Go backend uses `zig cc` for CGO; the release job must install
  Zig before `task build:backend` (Linux and Windows).
- Terminal packaging checks out the requested tag, not the dispatch branch, so
  assets match the release.
- The zetaide payload gate reads the committed binaries, not a build artifact:
  a manifest-only bump is not releasable. The committed leaves were stale when
  the split landed (1.5.12 stamps / 1.5.11 `--version` next to 1.5.20
  manifests); rebuild them before the first `zetaide-v1.5.21` tag.
- npm propagation can lag a successful publish job; verify versions with
  `npm view <pkg>@<version>` and `dist-tags`, not a cached `latest` alone.
- The browser bucket depends on the optional WebKit engine and a live Chrome
  relay; a browser red is not a publishing blocker, but must be triaged
  separately.
- A green CI run means every job in that line finished. A partly-published
  release still needs the GitHub Release asset list and `npm dist-tags` checked.

## Post-release checks

```bash
gh release view v1.5.21
gh release view zetaide-v1.5.21
gh release view zeta-terminal-v1.5.21
npm view @linxiraos/zeta@1.5.21 version
npm view @linxiraos/ide@1.5.21 version
npm view @linxiraos/editor@1.5.21 version
git tag --points-at HEAD
```
