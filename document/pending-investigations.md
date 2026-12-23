# Pending investigations

Index of deferred or unresolved investigations tied to an ADR or a product
proposal. This page points at the owning ADR, proposal, roadmap, or requirements
ledger rather than duplicating their content. Update the status here when an
owner decides or new evidence lands, and close/remove the row once the
investigation is resolved.

| Item | Status | Source | What evidence or owner decision would settle it |
|---|---|---|---|
| IM persona/conversation/private-DM memory scopes and dreaming | Closed — ADR-0114 accepted by [ADR-0169](adr/0169-1-5-mainline-adr-queue.md) on 2026-12-19; implementation and tests tracked under REQ-252 | [ADR-0114](adr/0114-persona-memory-scopes.md) | Done: three-scope model, backend gate, explicit promotion/review surface, and default-off dreaming accepted; evidence recorded in ADR-0114 implementation status and memory scope tests. |
| PiBot adoption candidates | Open — candidate list only; no ADR or owner selection | [PiBot comparison and Zeta Code core adoption candidates](pibot-comparison.md) | Owner triages the ordered candidates and selects or rejects which merit an ADR/proposal; each selected candidate then needs its own acceptance criteria and implementation evidence. |
| Team Home honeycomb/blueprint view | Closed — ADR-0175 read-only Hex view shipped; bounded message arcs and live liveness projection land with focused tests; Lanes stay the default fallback | [`zetacode serve` — Team Home layout and blueprint target](../docs/zeta-serve-web.md#team-home-layout-and-blueprint-target) | Done: deterministic `teamHex` layout; sanitized `targets` in both graph contract copies; generation-keyed arcs from a bounded event window; host graph status projected from live roster facts; `teamHex`/`teamHexView`/`team-graph-projection` tests cover bounds, privacy, fallback and unknown-to-offline liveness. TSP topology/ring and the full 2.0 TSP redesign remain deferred by ADR-0162. |
| TSP dependency on native MyGo stability | Open — native MyGo P2–P6 parity/acceptance is the blocking dependency; full TSP upgrade is deferred to 2.0 | [ADR-0162](adr/0162-release-order-clean-main-mygo-team-tsp.md), [roadmap — Terminal MyGo native-frontend migration](roadmap.md), [TSP acceptance](tsp-acceptance.md) | Native MyGo P2–P6 reaches the roadmap and Linux/Windows acceptance evidence (including remaining IME/live TSP interaction/reconnect and P6 packaging) and the owner opens the 2.0 TSP scope; until then 1.6.0 keeps the existing TSP acceptance matrix only. |
| ADR-0168 verifier handoff follow-ups | Open — single-target handoff is implemented; multi-verifier fan-out, worker-side target selection, and handoff retry are not | [ADR-0168](adr/0168-vibe-worker-verifier-handoff.md), [Vibe mode — handoff contract](../docs/vibe-mode.md) | An explicit owner/design decision on whether to add multi-target fan-out, a worker-side handoff tool, or delivery retry; any accepted change needs an ADR update/new ADR plus focused regression tests for target selection, no-loop, and failure behavior. |
| Single Serve ingress and next-version surface unification | Closed — ADR-0180 completed 2026-12-21 under [ADR-0183](adr/0183-adr-0180-serve-stats-settings-tabs-and-theme.md): same-origin Stats `/stats/`, web Settings `/settings`, backend-owned tabs pages operations, canonical `zeta.theme` default `system`, event/invalidation reverse control and shared token/States foundations; release semver remains release planning | [ADR-0180](adr/0180-next-version-surface-and-unify-unify.md), [ADR-0183](adr/0183-adr-0180-serve-stats-settings-tabs-and-theme.md), [REQ-259](requirements-ledger.md), [REQ-267](requirements-ledger.md) | Close when release planning selects the final semver and packaged multi-client acceptance is recorded. |
| Stencil Cloud provider/catalog rows from OMP 19.8.7–19.8.9 | Open — [ADR-0190](adr/0190-omp-19-8-7-19-8-9-migration-for-1-5-37.md) excludes adopting upstream commercial/provider catalogs without a separate owner decision; Zeta has no Stencil Cloud provider surface | [ADR-0190](adr/0190-omp-19-8-7-19-8-9-migration-for-1-5-37.md), [manual implementation ledger](upstream-manual-implementations.md) | Owner decides whether to integrate a Stencil Cloud provider/models (Claude 5.6 pass rows, Grok Imagine 2.0, Gemini Decision 2); until then those rows stay out of Zeta catalog and are recorded as deferred. |

## Open owner decisions in plain language (2026-12-20)

The following decisions remain Proposed. Each line states the human-visible choice; open the linked ADR only when you want the full background.

- **Foreground IDE handoff** — when the agent hands its terminal to the IDE, should it take over the whole foreground and how should users return? [ADR-0120](adr/0120-agent-foreground-ide-handoff.md)
- **Agent Hub over ACP** — should an editor's ACP client be able to open the agent hub on the session that owns it? [ADR-0121](adr/0121-acp-session-agent-hub.md)
- **Vibe/Team setting scope** — Vibe and Team decisions stay session-scoped while model config stays global/project; should this boundary be accepted as-is? [ADR-0082](adr/0082-vibe-team-configuration-scopes.md)
- **Plan entry intent** — should entering Plan mode follow model-confirmed user intent instead of the current Ask gate? [ADR-0086](adr/0086-plan-entry-user-intent.md)
- **Line provenance trailers** — should agent commits carry an explicit provenance trailer and should line blame came from git? [ADR-0090](adr/0090-line-provenance-and-agent-trailers.md)
- **Component release trains** — should components get independent release tags with a pinned suite? [ADR-0098](adr/0098-component-release-trains.md)
- **Memory-pressure retention** — what memory data may be shed or retained under pressure? [ADR-0020](adr/0020-memory-pressure-shed-and-retention-bounds.md)
- **Dual Rust Pi upstreams** — should Zeta aggregate two Rust Pi reference upstreams without forking either? [ADR-0081](adr/0081-dual-rust-pi-upstreams.md)
- **Release preconditions** — should the release gate mechanically require scope, evidence, ADR status, and CI verdict as one contract? [ADR-0028](adr/0028-release-preconditions.md)
