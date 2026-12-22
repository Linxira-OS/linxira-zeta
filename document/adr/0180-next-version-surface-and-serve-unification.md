# 0180. Next-version surface unification: one Serve ingress, shared design language, and reconciled web pages

- **Status:** Accepted (owner direction recorded 2026-12-20)
- **Date:** 2026-12-20
- **Deciders:** Zeta owner (recorded 2026-12-20)
- **Links:** [ADR-0125](0125-zetacode-host-owns-sessions.md), [ADR-0139](0139-standalone-first-serve-optional.md), [ADR-0162](0162-release-order-clean-main-mygo-team-tsp.md), [ADR-0163](0163-terminal-release-deferred-until-zeta-code-2-0.md), [ADR-0174](0174-liveness-safe-attach-and-cross-host-resume.md), [ADR-0175](0175-hexagonal-team-topology.md), [ADR-0177](0177-opencode-start-screen-resume-metrics-and-session-tabs.md), [ADR-0179](0179-bidirectional-session-handoff-and-mode-migration.md), [Serve web](../../docs/zeta-serve-web.md), [Zeta features](../../docs/zeta-features.md), [Zeta pages](../../terminal/frontend/zeta-pages/), [Serve server](../../packages/coding-agent/src/server/)

## Context

On 2026-12-20 the owner observed the local hosted page at
`127.0.0.1:44148/zeta-pages/home` showing `团队主页不可用 · Failed to fetch`.
Across Zeta surfaces the owner also observed inconsistent visuals and themes,
fragmentation in the States usage panel and configuration styling, and
potential contradictions and port conflicts between the Zeta Code TUI/backend
and Zeta web pages.

Current external pages live under [terminal/frontend/zeta-pages/](../../terminal/frontend/zeta-pages/)
and the Serve gateway/pages host lives under [packages/coding-agent/src/server/](../../packages/coding-agent/src/server/);
the documented behavior is in [Serve web](../../docs/zeta-serve-web.md) and
[Zeta features](../../docs/zeta-features.md). The owner's direction settles the
next-version target for how these surfaces and their Serve ownership fit
together.

## Decision

1. **Shared visual style and design language (deferred to the next version).**
   Zeta configuration, the States usage panel, and TUI/TSP/web/external pages
   adopt one visual style and design language. Full visual, theme, and States
   usage panel unification is deferred to the next version after 1.5.35. The
   owner wrote "1.3.6" as the target label; the final semver is to be decided
   at release planning. This unification is explicitly **not** part of 1.5.35.
2. **One navigation and page ownership model.** Existing external pages'
   locations and placement are unified under one navigation/page ownership
   model rather than remaining scattered per surface.
3. **`zetacode serve` is the unified integration ingress.** The unified
   integration surface for external pages and clients is `zetacode serve`
   (Serve).
4. **Serve coordinates Zeta Code and the web pages as the reverse-control
   authority.** Zeta Code and the corresponding Zeta web pages are controlled
   and coordinated through Serve as the reverse-control authority to prevent
   contradictory state. One machine runs a single Serve instance, with no
   duplicate ports or instances; external pages connect to that Serve, and
   Serve's role expands accordingly. ADR-0139's standalone-first rule is
   preserved: standalone `zeta`/`zetacode` remain complete single-process
   agents, Serve is required for browser, external-page, and shared-client
   integration rather than for basic standalone execution, and no second Serve
   may be spawned for those pages.

**Scope boundary.** 1.5.35 scope is unchanged and remains governed by
[ADR-0162](0162-release-order-clean-main-mygo-team-tsp.md) and
[ADR-0163](0163-terminal-release-deferred-until-zeta-code-2-0.md). This ADR
records the next-version direction only; it authorizes no implementation now.

## Implementation status (2026-12-21)

Next-version implementation started in the working tree (not part of 1.5.35):

- **Single Serve ingress / reverse-control coordination:** machine-profile ownership
  uses an exclusive `serve-owner.json` claim with per-pid discovery (including
  explicit-port instances), same-version reuse, version-mismatch refusal and the
  explicit `--own-instance` isolated exemption. Pages Host recovers stale/foreign
  loopback cookies with a fresh local session/CSRF pair while remote-access mode
  remains fail-closed. A canonical `PAGES_SURFACE_MANIFEST` aligns page identity,
  routes and aliases. An internal state-invalidation bus publishes successful
  settings/models/plugins/web-config/board mutations, fans out the existing
  `state.changed` frame to page sockets, and bumps live AgentSessionWrapper state
  versions for attached TUI refresh; no new public wire event/command was added.
- **Reconciled external pages:** `zeta-pages` consumes the Serve event stream
  through a host event gate (authority epoch, cursor gaps, reconnect and
  `resync.required` trigger one local resync; duplicate events coalesce), refreshes
  Models/Board/Plugins/Team/Rooms on invalidation, and mounts a native Team Home
  usage panel using the existing `usage.get`/`stats.dashboard`/`usage.openDashboard`
  read models with honest unavailable/empty states.
- **Shared design language foundation:** one documented semantic token/scale
  contract (`document/agents/surface/design-tokens.md`) aligns zeta-pages tokens,
  Stats semantic aliases and theme storage (`zeta.theme` with legacy fallback),
  TSP host CSS scales and MyGo numeric spacing/radius/type constants; terminal and
  chart palettes remain surface-specific/selectable. Page route/alias ownership is
  cross-checked between zeta-pages and the server manifest.

Tests/evidence: zeta-pages Vitest (25 files/135 tests), `bun run build:pages`,
focused coding-agent server suite (including `state-invalidation.test.ts`,
`pages-surface.test.ts`, `pages-host-auth.test.ts`, `serve-ownership.test.ts`),
Stats client-theme tests, MyGo theme Go tests and `bun run check:ts`.

Remaining/owner decisions: same-origin Stats proxy versus separate origin; web
Settings page; session/tab control surface and any new `tabs.*`/settings wire
commands (requires contract decision); machine-level versus per-surface theme
preference; full visual/theme/States unification beyond the shared foundation;
and TUI↔web mutation coordination beyond the invalidation bus.

**Completion update (2026-12-21):** the owner directed full ADR-0180
completion; the remaining decisions are recorded and implemented under
[ADR-0183](0183-adr-0180-serve-stats-settings-tabs-and-theme.md) — same-origin
Stats `/stats/`, web Settings `/settings`, backend-owned `tabs.list` /
`tabs.open` / `tabs.activate` / `tabs.close` pages operations, canonical
`zeta.theme` default `system`, and completed design-token/usage/Stats
alignment. ADR-0139 standalone-first remains unchanged; surface-specific
palettes remain selectable by design.

## Consequences

- 1.5.35 ships unchanged; the observed page failure, visual/theme
  inconsistency, and config styling fragmentation remain open until the
  next-version work is scheduled.
- The next version must define shared design tokens/themes across config,
  States usage panel, TUI/TSP/web/external pages, reconcile existing external
  page locations under one navigation/page ownership model, and specify single
  Serve ingress and reverse-control ownership with one instance per machine.
- Standalone-first remains intact per [ADR-0139](0139-standalone-first-serve-optional.md):
  standalone `zeta`/`zetacode` stay complete single-process agents, and pages
  must connect to the one Serve instead of spawning another.
- Port conflicts and contradictory state between the TUI/backend and web pages
  are only eliminated once single-Serve ownership and reverse control are
  implemented and verified.
- The target version label ("1.3.6" as written by the owner) is not settled by
  this ADR; release planning decides the final semver after 1.5.35.

## Alternatives

- **Keep per-surface styling and scattered page placement** — rejected: the
  owner's observed visual/theme inconsistency and config/States styling
  fragmentation remain.
- **Let each page or client spawn its own Serve or port** — rejected by the
  owner: duplicate instances/ports and contradictory state; one machine runs a
  single Serve.
- **Let Zeta Code and web pages coordinate state without Serve as the
  reverse-control authority** — rejected: the owner requires Serve to prevent
  contradictory state.
- **Require Serve for standalone `zeta`/`zetacode` execution** — rejected:
  violates ADR-0139 standalone-first; Serve is required only for browser,
  external-page, and shared-client integration.
- **Fold full unification into 1.5.35** — rejected: 1.5.35 scope is unchanged
  under ADR-0162/0163; unification is deferred to the next version.
- **Do nothing** — rejected by the owner's recorded direction.

## Links

- [ADR-0125](0125-zetacode-host-owns-sessions.md) — one Zeta host owns sessions; clients attach.
- [ADR-0139](0139-standalone-first-serve-optional.md) — standalone-first; Serve is optional for shared services.
- [ADR-0162](0162-release-order-clean-main-mygo-team-tsp.md) — release order and 1.6.0 scope.
- [ADR-0163](0163-terminal-release-deferred-until-zeta-code-2-0.md) — Terminal release chain dormancy.
- [ADR-0174](0174-liveness-safe-attach-and-cross-host-resume.md) — liveness-safe attach and cross-host resume.
- [ADR-0175](0175-hexagonal-team-topology.md) — Team Home page topology.
- [ADR-0177](0177-opencode-start-screen-resume-metrics-and-session-tabs.md) — TUI start screen and backend-owned tabs.
- [ADR-0179](0179-bidirectional-session-handoff-and-mode-migration.md) — standalone/connected mode migration.
- [Serve web](../../docs/zeta-serve-web.md)
- [Zeta features](../../docs/zeta-features.md)
- [Zeta pages](../../terminal/frontend/zeta-pages/)
- [Serve server](../../packages/coding-agent/src/server/)
