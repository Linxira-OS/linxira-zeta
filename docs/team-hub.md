# Team Hub and Team surfaces

> **Status: OFFICIAL/PARTIAL (Team mode).** Team is an official product mode,
> not a prototype. Missing: the entry-time tracking skeleton and canonical
> summary/revision/hash enforcement. Canonical status:
> [Product status](../rep-docs/product.md#product-status).

The current Team surface is `/team hub` in `zetacode`: a persistent TUI split
view plus a headless plain-text projection for ACP/IM. It is not only TUI, and
it is not Work Studio. The retired Work Studio `#!team` route is kept at the
end of this page as historical contract; it is not built, packaged, or shipped
([ADR-0100](../document/adr/0100-terminal-product-line-work-studio-retirement.md)).

`/team home` and `/team hub` are TUI views, not the HTML Team page. To open the
hosted HTML page, start `zetacode serve`, then run `/pages team` in `zetacode`
or `zetacode pages open team`; the Team page defaults to **Lanes**, and
selecting **Hex** shows the read-only honeycomb view.

The Hub shows the active `team`, `mains`, and, when 3–5 eligible Team-mode mains exist, `leader` rooms. A worker post in `team`
defaults to the room main; the main's own post does not fan out. A `mains` post
defaults to all main peers. An external IM binding defaults to the bound main;
`room` and `agent` delivery are explicit. See
[IM runtime UI](./im-runtime-ui.md).

## Current Team Hub (TUI and headless)

`/team hub` joins durable Team/mains room membership with source-scoped Vibe
worker views and actual main-agent registry facts. It reads only live room,
runtime, and registry facts; it does not infer agents, modes, ownership, or
activity from a workspace tree.

Each source conversation keeps its own Team boundary across `/resume`. Worker
cards show module role, generation, lifecycle, project/module, module lease
state, last turn summary, out-of-scope violation flags, model tier, current
status and activity. Selecting a room shows its durable ordered history. A
detached source owner is offline; a parked worker is parked. Main mode badges
are live facts (Team, Vibe, normal), and unavailable mode state stays unknown.

The headless projection uses the same read model for ACP and IM. It is a text
view, not a second Team backend and not a second transcript store.

## Catalog, status, and identity surfaces

The lead-only `team_config` tool and `/team project list|put <json>`,
`/team role list|put <json>`, `/team upgrade`, and `/team status` commands
manage and inspect `.zeta/team.json` schema v2 (projects with `git|dir|docs`
kinds and module globs, role catalog with lifecycle/scopes/write, policy). Writes
validate the whole marker and replace it atomically; retiring a role via
`role.put { id, retired: true }` keeps a tombstone so historical workers and
transcripts stay addressable. A v1 marker remains readable but spawns are
refused until `team.upgrade`.

A role id that matches a bundled capability preset slug (`release-manager`,
`external-liaison`, `engineer`, `architect`, …) runs that preset's task
contract, tool allowlist, spawn list, and TODO ownership; `role.list` shows the
binding as `preset=<slug>` plus the preset's declared `grants=…`. The catalog
still owns `write` and project/module scope, so a `write: false` role stays
read-only even when its preset lists `edit`/`write`. Declared grants are only a
declaration: the host must supply the concrete `release.*`/`external.*` grant,
and without it a `release-manager` cannot push/tag/publish and an
`external-liaison` stays listen-only. Roles without a matching preset keep the
generic worker tier. There is no built-in `coordinator` role: per-group
functional coordination waits on the ADR-0091/0112 TeamPlan confirmation flow.

`/team status` reports unbound workers, out-of-scope shell changes, stale
module leases, held leases, and resident-cap pressure (`residents/maxResidents`).
The same project/module/lease/lifecycle/generation/last-summary facts appear in
`vibe_list` and Worker Hub rows.

Team identity layers (ADR-0092) are assembled in order: global user
instructions, repository `AGENTS.md`, `.zeta/team-profile.md`, the role/persona
pack `.zeta/personas/<id>.json`, and the assignment/session scope. Main and
workers only receive their own scoped layers; the Team root has no `AGENTS.md`.
Applied layer ids/revisions are recorded with content-addressed snapshots for
replay, and older sessions without layer metadata remain readable.

## Creating workers, model/thinking controls, and teacher (ADR-0184)

Users and the main agent share one first-level worker spawn service:

- **TUI:** `/team spawn <role> [--lifecycle resident|ephemeral] [--persona id]
  [--model selector] [--thinking level] [--name name] [--prompt text]` creates a
  direct first-level worker under the active Team main (Team mode must be on).
  It reuses role catalog, project/module scope, write lease, persona binding and
  resident-cap validation. `/team teacher [--model selector] [--thinking level]`
  installs the bundled `teacher` role/persona template; `/team spawn teacher`
  starts it. The local owner Team Hub exposes the same controls inline: `n`
  spawns a worker, `t` prefills the read-only teacher template, and `c`
  configures the selected direct worker's model/thinking (attached mirrors stay
  read-only because the attach protocol carries no worker-control commands).
- **HTML:** Team Home has **New worker** and **Create teacher** controls backed
  by pages operation `team.worker.spawn`; selected direct workers expose model
  and thinking controls backed by `team.worker.configure`. Both validate the
  same owner/workspace/session scope as TUI/main spawns.
- **Model/thinking configuration:** role and persona records accept optional
  `model`/`thinking` fields; `vibe_spawn` accepts optional lead-only
  model/thinking overrides. Precedence is explicit spawn override > previous
  generation on `newGeneration` > persona > role > effective `modelAgents`
  target > bundled CLI default. Thinking is applied to the child task options,
  persisted in spawn lifecycle records and preserved across rehydrate/resume.
  The lead-only `vibe_configure` tool (and pages `team.worker.configure`) can
  switch model and/or thinking on an existing direct worker; the change applies
  to the live child session when possible and persists for rehydrate/next turn.
- **Roster freshness and badges:** `team.graph.get` versions include room
  membership and Vibe worker facts (state, model, thinking, persona, activity,
  summary, queue/current tool), so `sinceVersion` invalidates on the first spawn
  and on worker changes. TUI/HTML show model, thinking, persona, lifecycle and
  a teacher badge; newly created persistent agents appear in contacts, room
  members/group chat and the Team graph without waiting for unrelated activity.
- **Teacher:** a bundled `teacher` template is a resident, read-only
  (`write: false`) first-level peer with a knowledge-specialist prompt and
  configurable strong model/thinking. Main queries it with `vibe_send`;
  first-level siblings query it through the Team room (`@teacher`). A reply
  without explicit targets/mentions routes back to the triggering asker, and
  main-originated questions route to main. It has no hidden management
  hierarchy or spawn authority.

## TUI invocation and smoke

Start `zetacode` in a normal project, enter `/team`, then `/team hub`. The Hub
stays mounted while its source supplies live rows. `j/k` selects a room or worker,
`g` selects the Team room, `m` selects the mains room, `l` selects the Leader room
(a bounded 3–5-main peer room, not a rank — ADR-0143), `s` composes a room
message, and `/` filters workers while room navigation stays
visible. Worker details keep the room timeline visible below them. `Enter`
opens a live worker as a direct chat in a standalone session; an attached
replica keeps the Agent Hub observer path. Returning restores the same Hub
selection/search/draft.
`Esc` backs out of the focused pane/filter before closing the Hub. Pressing `a`
closes the Hub and opens Agent Hub; Team Hub has no subagent control.

For an acceptance smoke: spawn a resident worker through the active Team
tools, open `/team hub`, filter/select that worker and observe it; return and
confirm search/selection persist. Post a Team message, refresh, and confirm its
host sequence/history survive closing/reopening the Hub. These are invocation
instructions, not executed verification.

`team.graph.get` returns a `version` token over room sequences and registry
facts. A poll may echo it as `sinceVersion`; the Host then answers with an
`unchanged` stub instead of rebuilding or resending the graph. The TUI, the
headless projection, and the browser Team page read the same graph. The browser
Team page (`/pages/team/`, `/home`) keeps **Lanes** as the default layout and
adds a read-only **Hex** view: deterministic honeycomb/blueprint nodes for
agents and rooms, bounded message-flow arcs from explicit event `targets` (or
mentions when no target is present), focusable/selectable nodes, keyboard list
fallback, and bounded handling of truncated or malformed projections. It never
exposes message bodies on arcs, offers no mutate/control actions, and caps
events/arcs/nodes so a large Team cannot stall the page (ADR-0175).

## Team personas and scoped plugin packs (ADR-0094)

A Team main can define first-level personas as versioned data with the
lead-only `persona_manage` tool. Records live under
`<teamRoot>/.zeta/personas/<id>.json` with a durable audit journal at
`<teamRoot>/.zeta/personas/audit.jsonl`; each persona carries an identity pack
revision/hash and an optional content-addressed plugin pack:

```text
<teamRoot>/.zeta/personas/<id>.json
<teamRoot>/.zeta/personas/<id>/dev/<pack>/              # editable pack
<teamRoot>/.zeta/personas/<id>/packs/<sha256>/<pack>/   # immutable loaded snapshot
<teamRoot>/.zeta/personas/audit.jsonl
```

Creating a persona also registers its role in the Team catalog, so
`vibe_spawn`/`/team spawn <role>` can address it: a new role is `ephemeral` with
`write: false` and the catalog's policy-allowed read scopes (a persona gains
capability through its pack, never through repository write scope). A role the
catalog already defines keeps its own lifecycle/write/scopes; deleting a persona
retires only the write-less ephemeral role it registered, as a tombstone.

A first-level Team worker whose role slug matches an enabled persona receives
that persona's identity (frozen at session creation) and its content-addressed
pack loaded into that session only. Nested workers never bind a persona and are
refused for both `persona_manage` and `plugin_manager` dev actions. The user can
edit, disable, or delete a persona; disabled/deleted packs are not loaded for new
sessions while existing transcripts and the audit journal remain readable.
`plugin_manager` dev actions inside a first-level persona session manage only
that persona's dev root; installed-plugin mutations and promotion/export remain
Team-main/user CLI actions. Packs are statically rejected for path escapes,
symlinks, filesystem/process/network imports, credential/provider APIs,
self-promotion, external sends, and permission-grant manifests, and inherit the
Host's normal tool approval policy rather than adding a sandbox.

See [`plugins.md`](./plugins.md#team-personas-and-scoped-plugin-packs-adr-0094)
and [`tools/persona-manage.md`](./tools/persona-manage.md).

## Archived Work Studio route (ADR-0100)

The following contract belonged to the retired Work Studio `#!team` page. It is
preserved as history, not as a current release surface.

The default **Team** route (`#!team`, also File menu → Team and the command
palette) opened the active Team graph. The Host joined durable Team/mains room
membership with source-scoped Vibe worker views and actual main-agent registry
facts.

Each source conversation kept its own Team boundary across `/resume`. Worker
cards showed module role, generation, lifecycle, model tier, current status and
activity. Selecting a room showed its durable ordered history. A detached source
owner was offline; a parked worker was parked.

`team.graph.get` returned a `version` token over room sequences and registry
facts. A poll could echo it as `sinceVersion`; the Host then answered with an
`unchanged` stub instead of rebuilding or resending the graph. The page paused
polling while the tab was hidden.

### Archived message sources

IM input stayed a real user message on the right; agent replies stayed on the
left. Each user bubble carried only its own immutable entry attribution: IM
platform, instance and sender, or the actual Web/TUI/desktop client that
submitted it. Multiple interfaces bound to one main did not relabel earlier
bubbles. Older entries without provenance displayed unknown source. IM history
remained hidden by default.

### Archived IM chat

The IM chat tab read the IM backend selector's candidate rows while the tab was
open; that selector was the single authority for the stable `NN-NNNNN` number,
the display name, and the latest completed-task summary. The pane did not
re-derive a number from last activity, renumber after the three-day window
changed, scan transcripts per render, or show a raw session id.

Selecting a candidate read its canonical persisted transcript. Bubbles rendered
the IM ingress's immutable per-message route snapshot from `messageMetadata`
(workspace, agent, binding), so a reply that arrived after a `!workspace` switch
still named the repo/agent it was delivered to. No second transcript store
existed.
