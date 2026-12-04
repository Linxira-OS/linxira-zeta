# Team in Work Studio

> **Archived surface (ADR-0100).** Work Studio and the Electron desktop are retired. This page documents archived code for reference only; it is not built, packaged, or shipped.


The default **Team** route (`#!team`, also File menu → Team and the command palette)
opens the active Team graph. The Host joins durable Team/mains room membership
with source-scoped Vibe worker views and actual main-agent registry facts. It
reads only live room, runtime, and registry facts; it does not infer agents,
modes, ownership, or activity from a workspace tree.

Each source conversation keeps its own Team boundary across `/resume`. Worker
cards show module role, generation, lifecycle, model tier, current status and
activity. Selecting a room shows its durable ordered history. A detached source
owner is offline; a parked worker is parked. Main mode badges are live facts
(Team, Vibe, normal), and unavailable mode state stays unknown.

## TUI invocation and smoke

Start `zetacode` in a normal project, enter `/team`, then `/team hub`. The Hub
stays mounted while its source supplies live rows. `j/k` selects a room or worker,
`g` selects the Team room, `m` selects the mains room, `s` composes a room message,
and `/` filters workers while room navigation stays visible. Worker details keep
the room timeline visible below them. `Enter` observes an available worker;
returning from the observer restores the same Hub selection/search/draft.
`Esc` backs out of the focused pane/filter before closing the Hub.

For an actual acceptance smoke: spawn a resident worker through the active Team
tools, open `/team hub`, filter/select that worker and observe it; return and
confirm search/selection persist. Post a Team message, refresh, and confirm its
host sequence/history survive closing/reopening the Hub. In Studio, open
`#!team`, select that worker and room, then navigate the main session elsewhere:
The source Team must remain separate and must not borrow the new main's mode or
activity. These are invocation instructions, not executed verification.

`team.graph.get` returns a `version` token over room sequences and registry
facts. A poll may echo it as `sinceVersion`; the Host then answers with an
`unchanged` stub instead of rebuilding or resending the graph. The page pauses
polling while the tab is hidden.

## Message sources in ordinary conversations

IM input stays a real user message on the right; agent replies stay on the left.
Each user bubble carries only its own immutable entry attribution: IM platform,
instance and sender, or the actual Web/TUI/desktop client that submitted it.
Multiple interfaces bound to one main do not relabel earlier bubbles. Older
entries without provenance display unknown source. IM history remains hidden by
default; external group-chat-specific layouts are out of scope.

## IM chat

The IM chat tab reads the IM backend selector's candidate rows
(`GET /api/im/sessions`) while the tab is open; that selector is the single
authority for the stable `NN-NNNNN` number, the display name, and the latest
completed-task summary (so `!session list` and this tab cannot drift). The pane
does not re-derive a number from last activity, renumber after the three-day
window changes, scan transcripts per render, or show a raw session id. A
missing latest completed-task summary stays empty (an incomplete candidate
may say "in progress"); the first user message is never substituted.

The selector already limits the list to the last three days. An empty list
says so and points earlier chats to desktop or remote Studio history; there is
no in-pane paging into older sessions.

Selecting a candidate reads its canonical persisted transcript
(`GET /api/sessions/:id`). Bubbles render the IM ingress's immutable
per-message route snapshot from `messageMetadata` (workspace, agent, binding),
so a reply that arrives after a `!workspace` switch still names the repo/agent
it was delivered to; messages without metadata render without an origin label.
`controlEvents` render the `switch_request` / `switch_confirm` / `switch_cancel`
handshakes recorded in the transcript. No second transcript store exists.

Binding/source display and switch confirmation call the IM router directly. The
pane resolves the selected candidate's `bindingId` through
`GET /api/im/bindings`, reads the live pending handshake from
`GET /api/im/switch` (router memory or the persisted `im_control` restore path),
and sends `POST /api/im/switch/confirm` / `POST /api/im/switch/cancel` with the
same chat identity and the router's `requestId`. It keeps no pending store of
its own and never switches optimistically. IM targets are workspace/main
bindings only; there is no Team rank to bind a chat to.
