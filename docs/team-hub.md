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

## TUI invocation and smoke

Start `zetacode` in a normal project, enter `/team`, then `/team hub`. The Hub
stays mounted while its source supplies live rows. `j/k` selects a room or worker,
`g` selects the Team room, `m` selects the mains room, `l` selects the Leader room,
`s` composes a room message, and `/` filters workers while room navigation stays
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
