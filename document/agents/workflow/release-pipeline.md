# Release pipeline (2026-12-01)

Operational map of the current release chain. `document/release.md` remains the
policy source; this page is the order and the failure fingerprints.

## Order

1. `release-v2` bumps the version, commits, tags `v<version>`, and pushes the
   branch + tag atomically.
2. `release_metadata` detects the tag at HEAD. A release run skips the ordinary
   test fan-out; `check` still runs every guard, and `bazel_lock`,
   `native_addons`, `native_addons_cross`, and `install_methods` still run.
3. `release_gate` aggregates those release prerequisites. The optional
   WebKit/relay browser bucket is not part of this gate; it runs nightly or with
   `browser_tests=true`.
4. In parallel: `release_binary`, `release_product_binaries`,
   `release_native_leaves`.
5. `release_npm` publishes the workspace packages after native leaves exist.
6. `release_github` uploads CLI, zetaide, relay, plugin and root assets.
7. `release_terminal` calls `.github/workflows/terminal-release.yml` with the
   release tag, packages Linux and Windows, and uploads the Terminal zips.

## Why Terminal is a job, not a `release: published` trigger

A GitHub Release created with the workflow `GITHUB_TOKEN` does not start another
workflow. `terminal-release.yml` therefore cannot rely on its `release`
trigger for a CI-created release. `release_terminal` in `ci.yml` calls the same
workflow through `workflow_call`; the standalone `release` and
`workflow_dispatch` triggers remain for manual recovery.

## Load-bearing details

- Terminal's Go backend uses `zig cc` for CGO; the release job must install
  Zig before `task build:backend` (Linux and Windows).
- Terminal packaging checks out the requested tag, not the dispatch branch, so
  assets match the release.
- npm propagation can lag a successful publish job; verify versions with
  `npm view <pkg>@<version>` and `dist-tags`, not a cached `latest` alone.
- The browser bucket depends on the optional WebKit engine and a live Chrome
  relay; a browser red is not a publishing blocker, but must be triaged
  separately.
- A green CI run means every publish job finished. A partly-published release
  still needs the GitHub Release asset list and `npm dist-tags` checked.

## TSP Terminal release checklist

1. `bun run ci:test:coding-agent:browser` for the TSP host/relay paths.
2. `bun run check:ts`, brand, owned-surface, test-identity, local-ci parity.
3. Confirm Terminal packages both `linux-x64` and `win-x64` and that the zips
   contain `resources/app` plus the embedded Chromium.
4. Confirm the release asset list includes `linxira-zeta-terminal-*`.
5. Confirm `@linxiraos/zeta` and `@linxiraos/ide` `latest` both equal the tag.
