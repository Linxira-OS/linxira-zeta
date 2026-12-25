# 0200. Terminal rail: one rail, two sections, and an embeddable Agents list

- **Status:** Accepted
- **Date:** 2026-12-25
- **Deciders:** Zeta owner (approved the rail/mobile design on 2026-12-25: "可以，设计没问题")
- **Links:** [0119](0119-mygo-isolated-terminal-host.md), [0124](0124-terminal-1-5-25-mygo-host.md), [0162](0162-release-order-clean-main-mygo-team-tsp.md), [0163](0163-terminal-release-deferred-until-zeta-code-2-0.md), [0196](0196-terminal-owns-session-selector-and-tsp-page-layer.md), [serve web pages](../../docs/zeta-serve-web.md)

## Context

The terminal shell already has a left sidebar for workspace navigation, and a
separate hosted Resume page lists the same session history the TUI's `/resume`
picker shows (`terminal/frontend/zeta-pages/ResumePage.tsx`,
`packages/coding-agent/src/server/pages-host/`). Two candidate layouts were on
the table:

- a MyGo-style vertical rail per terminal tab;
- the existing Zeta Terminal sidebar, extended with the agent session list.

Neither may introduce a second session registry. The Resume page is already
the mobile face (360–430 px rows, full-width transcript) and reads only
`history.list` / `conversation.open`; a rail that reimplemented that list would
fork selection, archived state and live invalidation. Terminal tabs are also a
working set, not navigation: turning each tab into a rail item stops scaling
past a handful of tabs.

Embedding raises one contract question: the rail is read-only, so a row click
must reach the embedding shell (MyGo or a mobile drawer), which owns
opening/focusing the agent. That requires a small, explicit host message rather
than a second store.

## Decision

1. **One left rail, two sections.** The rail has a native `Terminal` section
   (files, Git, sessions, stats — whatever the shell already owns) and an
   `Agents` section. There is no nested second rail.
2. **Terminal tabs stay horizontal.** Tabs remain the working set in the tab
   bar; they are not rail entries.
3. **The Agents section is the Resume read model, not a copy.** It renders the
   existing session list through the `/resume` page in rail embed mode. The
   rail never selects a transcript, prompts, steers, resumes or deletes.
4. **Rail embed contract.** `GET /pages/resume?embed=rail` (same under
   `/zeta-pages` and the short `/resume` entry) renders the list-only Agents
   section: search, active/archived, show-hidden, count, refresh, rows. It does
   not render the `/resume` page header or the transcript panel and does not
   fetch `conversation.open`.
   - The embedder passes `hostOrigin` (an absolute `http(s)` origin). Without
     it, or with an invalid value, the page posts to its own origin; `*` must
     be requested explicitly.
   - Row activation posts
     `{ type: "zeta.pages.agent-open", sessionId, historyId }` to that origin;
     the shell opens or focuses the agent. The message carries ids only.
   - Opening the embed URL directly (no parent frame) falls back to the full
     `/resume` page; no session id is invented.
5. **Mobile and narrow screens use the same rail as a drawer.** The two
   sections switch inside one drawer; the Agents section is the same embed (or
   the full Resume page standalone); the chat column owns the screen and the
   composer stays bottom-docked. There is no second mobile UI.
6. **Width authority stays with the agent.** The shell supplies available
   width; `display.chatStyle` (TUI) and the TSP content choose the conversation
   column. The rail does not impose a column on the agent.

## Amendment 2 (2026-12-25, [ADR-0205](0205-terminal-layouts-tiled-sidebar-studio.md))

This amendment supersedes decision 1 ("one left rail, two sections") and the
"terminal tabs stay horizontal" clause of decision 2:

1. **The left rail is real and layout-dependent.** It is Terminal-owned, 280 px
   in Tiled/Sidebar and 320 px in Studio, and starts closed in Tiled. In Tiled
   it shows saved workspaces and the conversation list; in Sidebar and Studio it
   adds the workspace's terminal tabs and hides the top strip. Closing the rail
   in a structural layout falls back to Tiled.
2. **The right Agents dock is retired.** Conversations live in the left rail.
   The right widget rail and Git dock remain, and the agent's right panel
   (`tui.sidebar`) is TSP content inside the chat, not a Terminal rail.
3. **Top tabs are host terminal tabs.** Tiled renders them in the top strip;
   Sidebar and Studio render the same tabs as left-rail rows, so one terminal
   tab never has two chromes. Zeta Code session tabs are standalone-only and are
   suppressed when hosted.
4. **Mobile.** The pages drawer remains the mobile analogue of the left rail
   and hosts conversations only; there is no mobile Terminal rail.

The `?embed=rail` page contract, the read-only guarantee and the
`zeta.pages.agent-open` message are unchanged; the embed now lives in the left
rail's Conversations section.

## Consequences

- MyGo and the mobile drawer need a companion change to host the rail and
  handle `zeta.pages.agent-open`; this repository supplies the page contract.
- The Resume page gains a second render mode but keeps one data path, one
  read-only guarantee and one invalidation source. Adding a rail row cannot
  mutate a session.
- Cross-origin embedding is opt-in: a missing `hostOrigin` fails closed to the
  page's own origin, and `*` is an explicit host decision.
- The rail is not usable without an embedder; direct visits degrade to the full
  page instead of posting into the void.
- `display.chatStyle` remains the agent-side layout authority; the rail does
  not need to know the chat style.

## Alternatives

- **Two rails (Terminal nav + agent sessions).** Rejected: fixed width is spent
  twice, and the second rail encourages a second session store.
- **Vertical terminal tabs in the rail.** Rejected: tabs are a working set and
  lose scanability at 10+ entries; the tab bar already owns them.
- **Reimplement the session list in MyGo.** Rejected: forks archived/hidden
  state, invalidation and the read-only contract.
- **Make the rail a write surface (`/resume`, steer, delete).** Rejected: the
  Resume page is deliberately read-only; opening an agent belongs to the shell.

## Verification

- `terminal/frontend/zeta-pages/tests/resumePage.test.tsx`: rail rendering (no
  page header/transcript), the `zeta.pages.agent-open` payload, and the target
  origin fallback/`*` behavior.
- `bunx tsc --noEmit -p terminal/tsconfig.json`: passed after the change.
- Runtime surface documented in `docs/zeta-serve-web.md`.

## Links

- [ADR-0119: MyGo is an isolated Terminal host](0119-mygo-isolated-terminal-host.md)
- [ADR-0124: Terminal 1.5.25 MyGo host](0124-terminal-1-5-25-mygo-host.md)
- [ADR-0162: release order](0162-release-order-clean-main-mygo-team-tsp.md)
- [ADR-0163: Terminal release deferred to 2.0](0163-terminal-release-deferred-until-zeta-code-2-0.md)
- [ADR-0196: Terminal owns the session selector](0196-terminal-owns-session-selector-and-tsp-page-layer.md)
- [Serve web pages](../../docs/zeta-serve-web.md)
- [Resume page](../../terminal/frontend/zeta-pages/ResumePage.tsx)
