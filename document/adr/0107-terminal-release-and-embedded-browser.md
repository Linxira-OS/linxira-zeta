# 0107. Ship Terminal with Zeta releases and default the agent browser to it

- **Status:** Accepted
- **Date:** 2026-11-30
- **Deciders:** Zeta owner
- **Links:** [Zeta Terminal](../../terminal/ZETA-FORK.md), [Terminal release workflow](../../.github/workflows/terminal-release.yml)

## Context

Zeta Terminal is a product surface, not an optional upstream snapshot. The agent browser previously defaulted to a separately launched Chromium, so an agent running inside Terminal could not use the terminal's own embedded Chromium and left independent browser processes alive. Terminal also had no release-asset leg attached to the Zeta GitHub Release.

## Decision

1. When `ZETA_BROWSER_CDP_URL` is present and callers do not name an `app`, the agent browser uses Terminal's embedded Chromium over its loopback CDP endpoint.
2. Tabs opened against that endpoint are marked internal and participate in the normal idle, per-owner cap, and turn-end recycling paths. `persist: true` remains the explicit opt-out.
3. Terminal packages Linux and Windows zip assets in a release workflow triggered by a published Zeta release and attaches them to that release.
4. Internal pages never resurrect the archived `web-app`; the embedded Chromium is the only default.

## Consequences

- Agents use one browser process inside Terminal instead of launching a second Chromium.
- Turn-end recycling bounds agent-created pages; users keep a page with `persist: true`.
- A failed Terminal packaging job blocks the "complete asset" check even after the npm/GitHub CLI assets publish.
- The tab strip and detached-surface model remain separate follow-up work; this ADR does not claim a multi-tab UI.

## Alternatives

- Keep launching a separate Chromium: rejected because it duplicates processes and ignores the product's embedded browser.
- Make Terminal packaging part of the npm release process: rejected because it needs an independent Electron/Go toolchain and runners.

## Links

- [Browser defaults](../../packages/coding-agent/src/tools/browser/select-kind.ts)
- [Tab lifecycle](../../packages/coding-agent/src/tools/browser/tab-supervisor.ts)
- [Terminal release workflow](../../.github/workflows/terminal-release.yml)
- [Terminal fork notes](../../terminal/ZETA-FORK.md)
