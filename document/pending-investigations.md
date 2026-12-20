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
| Team Home honeycomb/blueprint view | Open — later target; not implemented or scheduled | [`zetacode serve` — Team Home layout and blueprint target](../docs/zeta-serve-web.md#team-home-layout-and-blueprint-target) | Owner prioritizes the blueprint/honeycomb canvas and accepts its interaction/data contract (or explicitly defers it); the current chat layout is shipped, while the target design is not. |
| TSP dependency on native MyGo stability | Open — native MyGo P2–P6 parity/acceptance is the blocking dependency; full TSP upgrade is deferred to 2.0 | [ADR-0162](adr/0162-release-order-clean-main-mygo-team-tsp.md), [roadmap — Terminal MyGo native-frontend migration](roadmap.md), [TSP acceptance](tsp-acceptance.md) | Native MyGo P2–P6 reaches the roadmap and Linux/Windows acceptance evidence (including remaining IME/live TSP interaction/reconnect and P6 packaging) and the owner opens the 2.0 TSP scope; until then 1.6.0 keeps the existing TSP acceptance matrix only. |
| ADR-0168 verifier handoff follow-ups | Open — single-target handoff is implemented; multi-verifier fan-out, worker-side target selection, and handoff retry are not | [ADR-0168](adr/0168-vibe-worker-verifier-handoff.md), [Vibe mode — handoff contract](../docs/vibe-mode.md) | An explicit owner/design decision on whether to add multi-target fan-out, a worker-side handoff tool, or delivery retry; any accepted change needs an ADR update/new ADR plus focused regression tests for target selection, no-loop, and failure behavior. |
