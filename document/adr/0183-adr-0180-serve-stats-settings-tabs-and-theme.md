# 0183. ADR-0180 completion: same-origin Stats, web Settings, backend tabs operations, and canonical theme

- **Status:** Accepted (owner direction recorded 2026-12-21)
- **Date:** 2026-12-21
- **Deciders:** Zeta owner
- **Links:** [ADR-0180](0180-next-version-surface-and-serve-unification.md), [ADR-0139](0139-standalone-first-serve-optional.md), [ADR-0177](0177-opencode-start-screen-resume-metrics-and-session-tabs.md), [Design tokens](../agents/surface/design-tokens.md), [Serve web](../../docs/zeta-serve-web.md), [Zeta pages](../../terminal/frontend/zeta-pages/), [Stats](../../packages/stats/)

## Context

ADR-0180 established one Serve ingress, one navigation/page ownership model,
and a shared design language for next-version surfaces. Its first slices landed
single-Serve profile ownership, stale-cookie recovery, zeta-pages event
invalidation, the Team Home usage panel, an internal invalidation bus, and
token/theme parity.

The owner then directed on 2026-12-21 that ADR-0180 "最好全部都做完" (finish the
whole decision). Four remaining pieces needed explicit contracts before code:
same-origin Stats ingress, a web Settings page, backend-owned tabs operations
for external pages, and a canonical theme preference key/default.

## Decision

1. **Stats is served same-origin through Serve at `/stats/`.** The main Serve
   listener reverse-proxies `/stats` and `/stats/*` (assets, API requests and
   upgrades as required) to the configured Stats Dashboard origin
   (`identity.statsUrl`). The existing `/api/stats/*` gateway route and the
   standalone Stats port remain usable. The Stats client is base-path-aware so
   it loads correctly under `/stats/`; the pages CSP permits same-origin frames
   and the zeta-pages navigation exposes a Stats link. Stats keeps its chart/
   status-specific tokens but uses the shared semantic token vocabulary.
2. **A web Settings page is a first-class external page at `/settings`.** It is
   served by the same zeta-pages bundle with aliases `/pages/settings/`,
   `/zeta-pages/settings`, `/settings/` and uses the existing gateway/pages
   settings and runtime-settings contracts (no separate web config store).
   TUI, TSP and web Settings share keys, labels and order; the page is added to
   `PAGES_SURFACE_MANIFEST` and the client page-ownership manifest. Standalone
   `zeta`/`zetacode` do not require a web Settings page and remain complete
   single-process agents (ADR-0139).
3. **Backend-owned tabs get pages operations.** The pages contract adds:
   - query `tabs.list` returning `SessionTabsView`;
   - commands `tabs.open`, `tabs.activate`, and `tabs.close` mapped onto the
     existing backend `SessionTabsRegistry` (`web-gateway/tabs.ts`).
   The pages host does not maintain a second tab store. Opening/activating a
   tab updates the shared strip and Pages selection; closing a tab detaches the
   view without stopping the backend session. Operations validate owner,
   workspace and session scope, reuse the optimistic revision semantics, and
   trigger existing invalidation/`state.changed` frames. TUI/attach and web
   pages therefore read and mutate the same active-session authority.
4. **Canonical web theme key and default.** Same-origin zeta-pages and Stats use
   `zeta.theme` with values `system | light | dark`; default preference is
   `system` when no stored preference exists. Legacy keys (`zeta.pages.theme`,
   `zeta-stats-theme`) migrate once on read/write; storage failures never block
   rendering. Surface-specific palettes remain allowed where terminal or chart
   capabilities require them (TSP/MyGo/ANSI/chart series), but semantic roles,
   radius/space/type/motion scales and theme application (`data-theme`,
   `color-scheme`) share the contract in
   `document/agents/surface/design-tokens.md`. Pages UsagePanel and Stats usage
   views share labels/formats and token styling without duplicating the
   palette.
5. **Serve remains reverse-control authority, standalone-first intact.**
   Internal invalidation bus + existing `state.changed` remain the refresh
   channel; the new tabs operations and shared selection close the remaining
   active-session contradiction. No second Serve may be spawned for pages and
   standalone commands never auto-attach/auto-spawn (ADR-0139).

## Implementation status (2026-12-21)

Implemented in the working tree:

- Same-origin `/stats` + `/stats/*` proxy (`packages/coding-agent/src/server/stats-proxy.ts`, `zeta-server.ts`) with loopback/locality checks, path safety, SSE streaming, disabled/unavailable errors and base-path Stats client (`packages/stats/src/client/basePath.ts`, relative assets, server `x-zeta-stats-base` stamping); `/api/stats/*` and the standalone port remain.
- `settings` page in `PAGES_SURFACE_MANIFEST`/identity/`PAGE_NAMES` and `zeta-pages` route/ownership manifest; `SettingsPage.tsx` uses `settings.panel.get`/`settings.panel.set` with redacted read-only credentials, typed scalar/enum/text/multiselect editing and honest read-only fallbacks for complex rows.
- Backend tabs pages operations (`tabs.list`, `tabs.open`, `tabs.activate`, `tabs.close`) in `ops/tabs.ts` mapped to `web-gateway/tabs.ts` `SessionTabsRegistry` with revision conflicts, selection sync, view-only close and invalidation; `TabStrip.tsx` in `zeta-pages` lists/activates/closes tabs and opens new sessions through existing `projects.list`/`session.create`/`tabs.open`.
- Canonical `zeta.theme` default `system` in zeta-pages and Stats with legacy migration; shared tokens and usage/Stats views aligned; `/stats/` nav link added in `App.tsx`.

Verification: `packages/coding-agent` focused tests `stats-proxy`, `pages-surface`, `tabs-pages`, `settings-pages`, `pages-host-auth`, `serve-modes`, `state-invalidation` and related suites (260 pass across 34 files); `packages/stats` 315 pass; zeta-pages Vitest 29 files/185 tests pass; `bun run build:pages`, `bun run build` (stats), `bun run check:types` pass. Notes: complex settings rows (`submenu`/`providerLimits`/`modelRoles`/option-less) render read-only current values; Stats has SSE only (no WebSocket).

## Consequences

- Stats, settings, tabs and theme decisions are now owner-approved; no further
  contract ADR is needed for these surfaces.
- `/stats/` and `/settings/` become stable routes in the page-ownership manifest;
  route/alias/manifest tests must stay in lockstep.
- Browser tabs/session controls can no longer diverge from TUI tabs; closing a
  tab still never terminates a backend session.
- Theme migration must be safe across origins and storage failures; Stats and
  zeta-pages share `zeta.theme` only where same-origin Serve serves them.
- Full TUI/TSP visual unification is limited to shared semantic contract and
  tokens; TUI terminal capabilities and user-selectable themes remain.

## Alternatives

- **Keep Stats on its separate origin** — rejected by the owner's completion
  direction; same-origin is required for literal shared theme storage, embedding
  and one Serve ingress.
- **Let each page keep its own tab/session selection** — rejected: contradicts
  ADR-0180 and backend-owned tabs (ADR-0177).
- **Add a web-only config store** — rejected: duplicates TUI/TSP settings and
  violates single-source configuration.
- **Force one palette on TUI/TSP/MyGo** — rejected: terminal capabilities and
  user-selectable themes require surface-specific palettes; semantic tokens and
  scales remain shared.
- **Leave web Settings out of scope** — rejected by the owner's "全部做完"
  direction.

## Links

- [ADR-0180](0180-next-version-surface-and-serve-unification.md)
- [ADR-0139](0139-standalone-first-serve-optional.md)
- [ADR-0177](0177-opencode-start-screen-resume-metrics-and-session-tabs.md)
- [Design tokens](../agents/surface/design-tokens.md)
- [Serve web](../../docs/zeta-serve-web.md)
- [Zeta pages](../../terminal/frontend/zeta-pages/)
- [Stats](../../packages/stats/)
