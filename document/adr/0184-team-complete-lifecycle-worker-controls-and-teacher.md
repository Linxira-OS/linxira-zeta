# 0184. Team mode complete lifecycle, user/worker controls, model-thinking configuration, and teacher role

- **Status:** Accepted (owner direction recorded 2026-12-21)
- **Date:** 2026-12-21
- **Deciders:** Zeta owner
- **Links:** [ADR-0128](0128-team-projects-modules-and-role-catalog.md), [ADR-0092](0092-team-identity-layers.md), [ADR-0094](0094-team-persona-plugin-packs.md), [ADR-0147](0147-agent-presets-and-groups.md), [ADR-0175](0175-hexagonal-team-topology.md), [Team Hub](../../docs/team-hub.md), [Vibe runtime](../../packages/coding-agent/src/vibe/runtime.ts), [Team pages](../../terminal/frontend/zeta-pages/TeamHomePage.tsx)

## Context

Team mode has two persistent concepts: resident Vibe worker sessions
(`lifecycle: "resident"`) and versioned persona definitions
(`.zeta/personas/<id>.json`). Their current surfaces are uneven: local TUI Team
Hub updates immediately, attached TUI polls every second, and HTML Team Home
uses `team.graph.get` with a `sinceVersion` token that does not include worker
membership/state/persona, so newly spawned workers may not appear automatically.
There is no user-facing first-level worker creation in TUI or HTML. Worker
model control is limited to `persona.model` applied at first spawn;
`persona.thinking` is stored but unused, rehydration drops the persona model,
`vibe_spawn` has no model/thinking fields, and `modelAgents.worker/reviewer` is
only a read-only projection. A large-model "teacher" worker is possible only by
manual role/persona/room steps, with replies defaulting to the main rather than
the asker.

On 2026-12-21 the owner directed that Team mode be completed as fully as
possible, with complete lifecycle and rich feature surface.

## Decision

1. **Automatic persistent-agent projection and complete lifecycle.**
   `teamGraphVersion` includes team-room membership (ids, roles, generation,
   lifecycle) and Vibe worker facts (state, model, thinking, personaId,
   lastActivity/lastSummary/currentTool, queued); any change invalidates
   `team.graph.get` so HTML Team Home/Team graph update without unrelated room
   activity. Host event invalidation (`state.changed`) is reused; TUI local
   push/attached polling and HTML polling all converge on the same projection.
   `personaId`, `model`, `thinking`, lifecycle, role and generation are projected
   end-to-end through TUI Team Hub/Agent Hub, HTML Team Home/team graph, and
   pages contracts. Tombstone/retire/kill/resident-cap/expiry lifecycle changes
   remain durable and deterministic.
2. **User-initiated first-level workers in TUI and HTML.** Users may create
   first-level workers directly:
   - TUI: `/team spawn <role> [--lifecycle resident|ephemeral] [--persona id]
     [--model selector] [--thinking level] [--name name] [--prompt text]` (and
     an equivalent Team Hub action), refused when Team mode is off.
   - HTML: pages operation `team.worker.spawn` with an owner/workspace/session
     validated form in Team Home.
   Both reuse the same Team spawn service, role catalog, scope/lease validation
   and persona binding as main-agent `vibe_spawn`; spawns are always direct
   first-level children of the main (never nested/manager hierarchy). Lifecycle
   defaults to role/policy (`ephemeral` unless resident is indicated), and
   created workers appear in the roster/room immediately.
3. **Model and thinking configuration across lifecycle.**
   - `TeamRole` and `TeamPersonaIdentity` accept optional `model` and `thinking`
     with validation; `vibe_spawn` accepts optional lead-only `model`/`thinking`
     overrides. Precedence: explicit spawn args > persona > role > bundled CLI
     default (`fast`→sonic, `good`→task).
   - Persona/role thinking is actually applied to child task options; spawn
     lifecycle records persist persona/model/thinking so rehydration preserves
     the override after restart/resume instead of silently dropping it.
   - Main agent can change an existing first-level worker via a lead-only
     configure operation/tool (`vibe_configure`, plus pages operation
     `team.worker.configure`) for model and thinking; changes update the live
     worker/session, persist for the next generation/rehydrate, and appear in
     projections. TUI/HTML provide model/thinking/persona display and owner
     controls (standalone TUI Agent Hub keeps session-level `/model`/`/effort`).
   - Dead/half-wired `modelAgents`/`resolveTaskAgentIdentity` paths must either
     be wired consistently or removed; Models page must not advertise a
     read-only target that does not affect spawning.
4. **Teacher as a first-class peer worker.**
   A bundled `teacher` role/persona template is provided: resident, read-only
   (`write: false`), knowledge-specialist purpose, configurable strong
   model/thinking, no hidden manager authority. Main asks via `vibe_send`;
   first-level siblings ask via Team room `@teacher`; room reply routing and
   context make the teacher's reply target the triggering asker (`@asker`) and
   return to main when main asked. Teacher role/persona/model/thinking are
   visible in TUI/HTML with a teacher badge. No new hierarchy layer is created;
   all participants remain first-level peers under the main. If a dedicated
   async `team_ask` tool is added later it must build on this same room
   correlation contract rather than a parallel messaging path.
5. **Standalone-first and security boundaries stay intact.** Team remains in
   the agent runtime (not a Serve control-plane feature); worker/nested sessions
   cannot spawn sibling workers or edit presets/roles; owner/session/workspace
   scope, read-only role enforcement, resident caps, write leases and audit
   trails are enforced for both main-agent and user-initiated controls. No new
   credentials or external network permissions are implied.

## Implementation status (2026-12-21)

Implemented in the working tree:

- `team.graph.get` versions include team-room membership and Vibe worker facts (`state/model/thinking/personaId/activity/summary/queued/currentTool/turn/violations`) so `sinceVersion` invalidates on first spawn and worker changes; TUI Team Hub/Agent Hub and HTML Team Home/Team graph project `personaId`, `model`, `thinking`, lifecycle/role and teacher badges.
- Shared first-level spawn service (`team/worker-service.ts`) backs `vibe_spawn`, TUI `/team spawn` + Team Hub `n`/`t`/`c`, and pages `team.worker.spawn`; HTML Team Home exposes New worker/Create teacher and per-direct-worker model/thinking configure (`team.worker.configure`); TUI Team Hub has inline prompt actions for local owner sessions (attached mirrors remain read-only).
- `TeamRole`/`TeamPersonaIdentity` optional `model`/`thinking`; `vibe_spawn` lead-only overrides; precedence explicit > previous generation > persona > role > effective `modelAgents` target > CLI default; persona thinking applied and model/thinking persisted in lifecycle spawn/configure events for rehydrate; lead-only `vibe_configure` updates live session when possible and persists.
- Bundled `teacher` role/persona template (resident, write:false, read-only knowledge specialist, configurable model/thinking), `/team teacher`/template expansion and `/team spawn teacher`; Team room replies default to the triggering asker; main asks via `vibe_send`, siblings via room `@teacher`; no hidden hierarchy.
- Docs updated: `docs/team-hub.md`, `docs/vibe-mode.md`, `docs/zeta-features.md`, `docs/tools/persona-manage.md`.

Verification: Team backend/TUI focused tests 150 pass; Team Hub/commands suites 93 + 35 pass; zeta-pages Vitest 29 files/185 tests pass; coding-agent typecheck clean. Known boundary: attached Team Hub worker controls remain read-only because the attach protocol has no spawn/configure command; local owner Team Hub and HTML pages carry the controls.

## Consequences

- Persistent workers become visible immediately in TUI and HTML, including
  model/thinking/persona facts; new worker creation and model changes no longer
  require focusing a session in standalone Agent Hub.
- `.zeta/team.json` role records and `.zeta/personas/<id>.json` gain optional
  model/thinking fields; older v1/v2 files remain readable and upgrade
  compatibly.
- Lifecycle records must carry enough identity data to restore model/thinking
  overrides; tests must cover restart/resume/tombstone paths.
- Teacher becomes a documented supported pattern with tests, while still using
  the ordinary first-level worker/Team room primitives.

## Alternatives

- **Only let the main agent spawn workers** — rejected by the owner's request
  for direct user creation; retained as the service underneath UI operations.
- **Add a hidden teacher/manager hierarchy** — rejected: violates existing
  Team peer-room rules and ADR-0128/0175; teacher is a read-only peer service.
- **Keep model configuration as spawn-only persona metadata** — rejected:
  `persona.thinking` unused and rehydrate loss are correctness bugs, and the
  owner asked for live model/thinking switching.
- **Keep HTML polling with unchanged-version cache** — rejected: directly causes
  newly created persistent agents to disappear from the roster.
- **Store model/thinking only in HTML UI state** — rejected: breaks TUI/HTML
  reverse control and rehydration; authority stays in Team/Vibe session state.

## Links

- [ADR-0128](0128-team-projects-modules-and-role-catalog.md)
- [ADR-0092](0092-team-identity-layers.md)
- [ADR-0094](0094-team-persona-plugin-packs.md)
- [ADR-0147](0147-agent-presets-and-groups.md)
- [ADR-0175](0175-hexagonal-team-topology.md)
- [Team Hub](../../docs/team-hub.md)
- [Vibe runtime](../../packages/coding-agent/src/vibe/runtime.ts)
- [Team pages](../../terminal/frontend/zeta-pages/TeamHomePage.tsx)
