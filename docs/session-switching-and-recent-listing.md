# Session switching and recent session listing

This document describes how coding-agent discovers recent sessions, resolves `--resume` targets, presents session pickers, and switches the active runtime session.

It focuses on current implementation behavior, including fallback paths and caveats.

## Implementation files

- [`../src/session/session-manager.ts`](../packages/coding-agent/src/session/session-manager.ts)
- [`../src/session/session-listing.ts`](../packages/coding-agent/src/session/session-listing.ts)
- [`../src/session/session-paths.ts`](../packages/coding-agent/src/session/session-paths.ts)
- [`../src/session/agent-session.ts`](../packages/coding-agent/src/session/agent-session.ts)
- [`packages/coding-agent/src/cli/session-picker.tsx`](../packages/coding-agent/src/cli/session-picker.tsx)
- [`packages/coding-agent/src/ui/overlays/pickers/session-selector.tsx`](../packages/coding-agent/src/ui/overlays/pickers/session-selector.tsx)
- [`../src/modes/controllers/selector-controller.ts`](../packages/coding-agent/src/modes/controllers/selector-controller.ts)
- [`../src/main.ts`](../packages/coding-agent/src/main.ts)
- [`../src/sdk.ts`](../packages/coding-agent/src/sdk.ts)
- [`../src/modes/interactive-mode.ts`](../packages/coding-agent/src/modes/interactive-mode.ts)
- [`../src/modes/utils/ui-helpers.ts`](../packages/coding-agent/src/modes/utils/ui-helpers.ts)

## Recent-session discovery

### Directory scope

`SessionManager` stores file sessions under a canonical-cwd bucket by default:

- `~/.zeta/agent/sessions/<encoded-cwd>/*.jsonl`

`<encoded-cwd>` is the path-encoded canonical cwd (`-<relative>` under home, `-tmp-<relative>` under the temp root, `--<encoded-absolute>--` otherwise; see [session.md](session.md#on-disk-layout)). Buckets from the reverted 17.2.5-17.2.8 hashed scheme are migrated best-effort. `SessionManager.list(cwd, sessionDir?)` reads only the resolved bucket unless an explicit `sessionDir` is provided.

### Two listing paths with different payloads

There are two different listing pipelines:

1. `getRecentSessions(sessionDir, limit = 4)` (welcome/summary view)
   - Lists files and sorts by `mtime` descending.
   - Uses the `history.db` session-title index to avoid reading indexed files.
   - For files without an indexed title, uses the same prefix/tail scan and assistant-detection fallback as full listings, skips untitled empty stubs, and backfills discovered titles into the index.
   - Understands current fixed-width title-slot files and legacy header-first files.
   - Returns lightweight `RecentSessionInfo` (`path`, `name`, `timeAgo`).

2. `SessionManager.list(...)` / `SessionManager.listAll()` (resume pickers and ID matching)
   - Normally reads a 4 KiB prefix plus a bounded 32 KiB tail per file. If neither window finds an assistant turn, a storage-provided fallback may scan body lines until it finds one, avoiding false empty-session classification.
   - Builds `SessionInfo` (`path`, `id`, `cwd`, title/parent metadata, dates, size, message previews/count, lifecycle status, and the newest assistant reply's `provider/model`).
   - Uses prefix parsing plus marker counting for list text, and tail parsing for final-message lifecycle status and model; later messages beyond the prefix may not be present in `allMessagesText`.
   - Status is `complete`, `interrupted`, `aborted`, `error`, `pending`, or `unknown`.
   - The underlying scans sort by `modified` descending; manager APIs put pinned sessions first. Stat-keyed scan results are cached; large listings use bounded parallel workers.

Picker callers use `listForPicker(...)` / `listAllForPicker()`, which also drop untitled empty stubs unless pinned. Titles or discoverable first prompts preserve zero-turn sessions; tail lifecycle status prevents an answered session from being mistaken for an empty stub. Explicit ID resolution keeps the unfiltered scan.

`PickerListingOptions` hides non-personal conversations by default: IM/bot/relay rows need `includeIm`. Both filters apply to the indexed fast path too, and that path always reads the 4 KB header prefix for the recorded `cwd` (plus the origin when it can be excluded): a row without its own cwd would otherwise be grouped under the directory the picker was opened from. A pin never re-introduces a hidden row. The current-folder and all-projects scopes therefore show personal sessions only. `--resume <id>` and `/resume <id>` resolve through `list`/`listAllSessions`, so an explicit id bypasses the default filter. `buildResumeDirectory` takes the same `includeIm` opt-in for its project → workspace → conversation model.

Normal per-directory scans repair the newest orphaned `.bak` created by the EPERM atomic-rewrite fallback when its primary JSONL is absent. `listSessionsReadOnly` is the non-mutating variant.

### Metadata fallback behavior

For recent summaries (`RecentSessionInfo`):

- display name preference (`sessionDisplayName`): `title` -> first user message -> an `Untitled · <time>` label (the raw `id` is intentionally never used)
- the welcome screen truncates the rendered name to the available column width (no fixed length)
- only the first line is kept and control characters are stripped from title/message-derived names (`sanitizeSessionName`)

For `SessionInfo` list entries:

- `title` is the fixed title-slot value when present, otherwise `header.title`, otherwise the last compaction `shortSummary` seen in the prefix
- `firstMessage` is first user message text discoverable from the prefix or `"(no messages)"`
- the picker also shows modified time, file size, the newest assistant reply's `provider/model`, a `current` marker on the live session, lifecycle status (except `unknown`), fork marker, and cwd in all-projects scope

### Running agents in `/resume`

The in-session picker has a separate **Running Agents** section sourced from the
process agent registry. Each row shows its name, current activity and creation
date/time. These rows are live agents, not saved main conversations; search
filters both sections, while ordinary stored subagent transcripts remain outside
the main-session resume list.

Enter on an agent opens its existing observer. Returning from that observer
restores the same picker, query and selection. It never loads the worker's JSONL
as the main conversation. Rows refresh on registry changes and once per second
for activity changes; refresh stops while hidden and all subscriptions/timers
are released when the picker closes. A completed or replaced registry generation
is checked again before focus, so stale rows cannot open a different worker.


## `--continue` resolution and terminal breadcrumb preference

`SessionManager.continueRecent(cwd, sessionDir?, storage?, { onSessionContinuation? })` resolves the target in this order:

1. Read terminal-scoped breadcrumb (`~/.zeta/agent/terminal-sessions/<terminal-id>`)
2. Validate the breadcrumb. A materialized target is usable; a missing target is usable only when its optional third line is `fresh`, denoting a lazily-unmaterialized `/new` boundary.
3. A missing fresh target starts a new session instead of falling back and resurrecting the prior transcript.
4. Resolve stale pre-fix subagent breadcrumbs to their interactive parent session.
5. If the breadcrumb's cwd differs, no longer exists, and no genuine current-cwd session takes precedence, re-root only when its recorded device/inode matches the current directory (`open` + `moveTo`). A deleted, unmounted, or cross-filesystem-moved project is not positive evidence of a rename.
6. Otherwise use a breadcrumb whose cwd matches current cwd (and is within an explicit `sessionDir`, when supplied); for a cwd mismatch use the newest non-empty current-bucket session.
7. Without a usable breadcrumb, choose the newest non-empty session by mtime; if none exists, create a new session.
8. When the chosen session (including one re-rooted in step 5) went on in another file of its directory (a sibling whose header names it in `continuationOf`), open that copy instead and report it to `onSessionContinuation`. The session a breadcrumb names keeps the `--resume` rule (`findSessionContinuation`); a pick by mtime uses `findRecentSessionContinuation`, which looks at the linked copies in both directions.

Terminal ID derivation prefers TTY path and falls back to env-based identifiers (`ZELLIJ_PANE_ID`, `TMUX_PANE`, `CMUX_SURFACE_ID`, `KITTY_WINDOW_ID`, `WEZTERM_PANE`, `TERM_SESSION_ID`, `WT_SESSION`). Zellij IDs also include `ZELLIJ_SESSION_NAME` when present, with path separators normalized.

Breadcrumb writes are best-effort and non-fatal.

`-c <value>` is normalized to an explicit resume target when the sole positional value matches the session-id shape; other positional text remains the initial prompt for `--continue`.

## Startup-time resume target resolution (`main.ts`)

### `--resume <value>`

`createSessionManager(...)` handles string-valued `--resume` in two modes:

1. Path-like value (contains `/`, `\\`, or ends with `.jsonl`)
   - `findSessionContinuation(sessionArg)` first; then `SessionManager.open(<continuation or sessionArg>, parsed.sessionDir, undefined, { throwIfMissing: true })`; a missing path fails with `Session "<path>" not found.` instead of creating a session there

2. Resume key value
   - `resolveResumableSession(...)` searches local sessions first, then all sessions unless a custom `sessionDir` disables global fallback
   - matching is case-insensitive and accepts `id` prefix, full JSONL filename prefix, or session-id suffix after the timestamp
   - first match in modified-descending order is used (no ambiguity prompt)
   - with no match, the resolver (`resolveResumeTarget`) looks in the same scopes for a `<timestamp>_<id>.jsonl` file whose name matches but which no longer reads as a session (the listing skips it)

Both modes follow the session's continuations: when its conversation went on in a sibling file whose header names it in `continuationOf`, the copy with the newest turn opens instead (unless the named file has turns that copy lacks) and a notice names both files. A file that no longer holds the session its generated name records was replaced under that session; it is followed by that name's id when it no longer parses, or, for a resume key that matched only the file name, when it holds another session.

Before the interactive session opens, startup runs the same session-lease preflight as the in-session picker. If another live process owns the transcript and a reachable host can attach, the launch joins that owner instead of opening a second writer; otherwise it refuses with an owner-aware message and does not rotate to an `open-elsewhere` sibling. An implicit attach fallback never silently continues in-process for a foreign-owned resume.

If a matched session's recorded cwd no longer exists, CLI prompts `Move (re-root) it into the current directory? [Y/n]`. Acceptance opens it and `moveTo(cwd)` relocates it; decline exits cleanly. A non-TTY cannot answer and raises `SessionResolutionError`. Under `--mode rpc`, `--mode rpc-ui` and `--mode acp` no question is asked, with or without a TTY: the session opens where it is stored, with the launch directory as its working directory. A session recorded in a since-removed worktree of the launch checkout's repository is moved into the launch directory without a question, in every mode.

Otherwise the session is opened in its recorded project, including global matches; startup switches process cwd, reloads project-scoped settings/plugins, and re-resolves enabled models before constructing the agent. It does **not** fork merely because the match is cross-project.

No match, and no unlisted replaced file with a continuation, throws `Session "..." not found.`.

### `--resume` (no value)

Handled after initial session-manager construction:

1. list current-folder sessions with `SessionManager.listForPicker(cwd, parsed.sessionDir)`
2. if empty, probe `SessionManager.listAllForPicker()` only to distinguish globally empty state and preload the Tab scope; the picker itself never auto-switches into all-projects scope
3. if both lists are empty, print `No sessions found` and exit
4. open the fullscreen TUI picker (`selectSession`)
5. if canceled, print `No session selected` and exit
6. on selection, `SessionManager.open(selected.path)`, then switch process/project-scoped state to the session's cwd (`switchToResumedProject`: `setProjectDir`, plugin-cache resets, settings reload) and re-resolve scoped models

### `--continue`

Uses `SessionManager.continueRecent(...)` directly (breadcrumb-first behavior above).

## Picker-based selection internals

## CLI picker (`packages/coding-agent/src/cli/session-picker.tsx`)

`selectSession(sessions, options)` creates a fullscreen alternate-screen TUI with `SessionSelectorComponent` and resolves exactly once:

- selection -> resolves selected `SessionInfo`
- cancel (Esc) -> resolves `null`
- hard exit (Ctrl+C path) -> stops TUI and exits
- Tab toggles current-folder / all-projects scope; the all-projects list is loaded lazily or supplied preloaded
- search combines session metadata/prefix text with prompt-history matches from `history.db` after a short debounce
- mouse wheel changes selection and left click selects in the fullscreen picker
- `app.session.delete` (Backspace or Delete by default) opens confirmation and deletes the JSONL plus session artifacts; a bound key that also deletes backward edits a typed search first

## Interactive in-session picker (`SelectorController.showSessionSelector`)

Flow:

1. fetch current-folder sessions via `SessionManager.listForPicker(currentCwd, currentSessionDir)`; the all-projects list remains lazy even when folder scope is empty
2. present `SessionSelectorComponent` as a fullscreen alternate-screen overlay via `ctx.ui.showOverlay` (anchored top-left at full size; the transcript underneath is untouched), wired with lazy all-project loading (`loadAllSessions`), a `history.db` prompt matcher, deletion, pinned-session markers, and a current-session marker
3. callbacks:
   - select -> lock picker input and call `handleResumeSession(sessionPath, { followContinuation: true })`; on success hide the overlay and restore editor focus, a recoverable pre-switch failure unlocks the picker and keeps it open
   - cancel -> hide overlay, restore editor focus, rerender
   - exit -> hide overlay, then `ctx.shutdown()`

`/resume <id-prefix>` resolves local then global matches with `resolveResumeTarget`, the same resolver the CLI's `--resume <id>` uses, and switches to the copy it picks. `/resume @claude` and `/resume @codex` instead open read-only-source import pickers: the selected foreign transcript is persisted as a Zeta session, then switched to; deletion, history augmentation, and all-project scope are not offered in those pickers.

### All projects

In `/resume` or `zetacode --resume`, press Tab or choose **All projects**. Each working directory has a heading with its path and conversation count. Project groups are ordered by normalized project path, independent of live activity (the default project stays first, then pinned projects, then unpinned projects alphabetically), so agent activity in one repository never swaps group positions. Conversations within each path are sorted by their last update, and the picker starts on the first visible conversation. Saved pins still appear on their rows.

Every conversation is two lines, in both scopes: a title line (selection cursor, pin, title, age, size) and a dim detail line (Normal/Vibe/Team and Plan/Goal, the newest assistant `provider/model`, current/status/fork badges, and the folder). All-projects headers keep their path and conversation count. Either line selects the conversation.

Each path initially shows `resume.recentCount` conversations (default **3**). Click **Show more** or select it and press Enter to reveal the rest of that path. Search can match conversations beyond the initial window without expanding the group first.

In current-project scope the picker shows a compact project usage strip below the session list with real stats-database data: total tokens, cache hit rate, estimated cost, and the top three models by total tokens with each model's token share as a progress bar and its cache hit rate. The strip uses `cacheRead / (input + cacheRead)` for cache hit rate and marks unpriced/unknown cost as unavailable rather than showing `$0.00`. All-projects scope does not aggregate usage; when the stats index is not ready the strip shows an indexing/unavailable state without blocking the picker.

### Attached to `zetacode serve`

Resume lists the backend's conversations. Selecting one switches the view
to that session. Work in the previous session continues and writes its updates
and results there. `/cd <path>` changes the working directory for new work in
the current backend session, including paths quoted with double quotes. Local
attachments can use `/cd` without a path to open a directory picker. Running
background jobs keep the directory they started in.

### Connected-mode session tabs (`zeta code`)

In connected mode (`zetacode` attached to a running host), `serve` owns one global session tab list across projects. Each tab is labeled with its repository/project name and path; switching tabs uses the active attach link and leaves the previous backend session running in the background. Closing a tab (`×`) removes only the view/tab entry, not the conversation or the backend session. Reconnecting restores all previously opened tabs and the active conversation; tabs whose session is not currently running are resumed from their session file when available.

The tab strip keeps a `+` action visible even when the backend reports no tabs; until a backend tab exists it also shows the current conversation as a default tab. `+` opens the all-projects resume picker (`initialScope: "all"`), so a session can be opened from any project into the shared tab bar. Key shortcuts in the strip: `Ctrl+Tab` / `Alt+]` next tab, `Ctrl+Shift+Tab` / `Alt+[` previous tab, `Alt+T` open the resume picker, `Alt+W` close the active tab. When `tui.screen` is not explicitly set, both connected-mode and standalone launches default to `fullscreen` so the transcript scrolls inside the TUI while the composer stays pinned at the bottom; set `tui.screen: inline` to keep the transcript in terminal scrollback.

## Resume tree (three-level picker)

When the host supplies a resume source, the ANSI picker renders a project → workspace → conversation tree instead of the flat list. Every row is exactly one rendered line, and nothing wraps at any width:

- **Project** — a section header bar: fold/pin, project name, path tag, right-aligned conversation/workspace counts and age, followed by a full-width rule. Disambiguation appends the parent folder to every project sharing a name (`zeta (work)`).
- **Workspace** — an indented sub-header with a coloured name, a `[branch]` chip only when it differs from the current workspace (or is the current one), and right-aligned counts.
- **Conversation** — a plain row, one step further, with a fixed-width status cell (colour + word), a truncated title, and `turns · age · flags` right-aligned in stable columns computed once per frame. Narrow widths drop flags, then turns, then age; the status and a readable title always survive.

Indentation stops at two visible steps, so subagent nesting can never push rows off the right edge.

### Full paths

`Ctrl+F` toggles absolute paths in project and all-project scopes: the project header path tag, workspace paths and each conversation's cwd switch from parent/name tails to the platform's own spelling (`D:\CODE\proj`, `\\server\share\proj`, `/home/user/proj`, `/mnt/c/CODE/proj`). The separator and root are chosen from the path's shape, not the host, and long paths truncate from the left with a middle ellipsis so the tail stays readable. Unmodified printable keys always type into the search field, so the toggle has no bare-letter binding. In workspace scope the path is redundant, so the key shows a one-line hint instead of changing the setting; the footer lists it only in project/all scopes. The choice persists across opens.

### Main-agent sessions only

A conversation is a subagent when its session header carries `parentSession` **and** its `session_init` record carries `agent` (`scout`, `task`, `sonic`, …); a user fork has the parent but no agent marker and stays a `fork`. The classification stays in the model, but the picker directory filters subagents out before grouping, so they never appear in the tree and a project whose only sessions are subagents counts zero conversations.

### Row menus and rename

`m` on a workspace or conversation row opens a small action menu; the row also exposes a clickable `⋯` at its right edge. Workspace actions are rename, collapse/expand, open in the file manager, and pin. Conversation actions are rename, pin, and delete. `Ctrl+R` renames the selected row directly: a conversation or workspace opens the rename box, while a project header is inert. Rename is disabled for a session file the process cannot write.

The rename box is its own sub-input, not the search field: the search text stays untouched while it is open, every key goes to the box (including `/`, `m`, `p`, `f`, `r` and Tab), Enter commits, Esc cancels, and `Ctrl+C` still exits the picker. Clickable `Confirm`/`Cancel` buttons mirror Enter/Esc; clicking elsewhere leaves the box open. Empty or whitespace-only names are rejected without closing the box. Workspace rename stores an alias in `resume-projects.json` (keyed by the workspace's canonical path; the directory name never changes). Conversation rename goes through the same session-title path as `/rename` (`SessionManager.setSessionNameAtPath`, which delegates to `setSessionName` with a user source); the live session uses its own manager. After either rename the picker re-reads the listing and verifies the row shows the stored name, surfacing a one-line notice if it does not.

### Delete safety

Plain Enter only resumes a conversation or folds a header; it never deletes. Deletion requires `Ctrl+Enter` or the Delete key on a selected conversation, or the row menu's delete item, and always opens a modal confirmation. The modal states whether the entry goes to the trash (in-session picker) or is deleted permanently (`--resume`) and offers clickable `Confirm`/`Cancel` buttons; only `y` or Enter while that modal is focused confirms, and Esc or `n` cancels. A plain mouse click never deletes. The modal owns every key while open.

### Mouse and persistence

The picker accepts SGR mouse reports while it owns the alternate screen: a single click selects a conversation, a double click resumes it, clicking a project/workspace header collapses or expands it, clicking `⋯` opens the row menu, the wheel scrolls three rows, and clicking a scope segment switches scope. Every keyboard binding keeps working; the footer lists keys on the left and mouse hints on the right.

Scope, local expansion and the full-path toggle live in `resume-picker-state.v2.json` under the agent directory (`{ version: 2, scope, collapsedProjects, expandedProjects, collapsedWorkspaces, fullPaths }`; `fullPaths` absent means false). The older `resume-picker-state.json` shape is ignored, never read or migrated; the v2 file is written on the next change and the legacy file is left untouched. A missing, corrupt, or wrong-version file falls back to workspace scope with everything collapsed.

## Session selector component behavior

`SessionList` supports:

- Up/Down and Page Up/Page Down navigation (clamped, not wrapped)
- Enter to select
- liveness and activity are separate from historical outcome: `●` means a live writer/agent, `○` a known-ended transcript, and `·` an unknown probe; live rows additionally show `running` (animated), `waiting`, or no busy marker for idle. The picker refreshes liveness while open and exposes `L` / `● N live` to open the read-only cross-host roster of live agents and sessions (local leases, hosted wrappers, and mesh peers; unreachable sources stay unknown).
- backend conversations can be stopped with the row action or `S`; sessions leased by another standalone Zeta process refuse cross-process stop, and a hosted turn with multiple attached clients asks for confirmation before stopping.
- startup `--resume`/`--continue` and in-session `/resume` share the ownership preflight; foreign-owned transcripts never silently fork.
- `app.session.delete` (Backspace or Delete by default; Backspace edits a typed search first) to delete after confirmation
- Esc to cancel; Ctrl+C to exit
- Tab to toggle current-folder / all-projects scope
- mouse wheel/click in the fullscreen picker
- multi-token search across id/title/cwd/first message/prefix message text/path: literal matches lead by recency, then sufficiently strong fuzzy matches; prompt-history matches from `history.db` may be promoted after typing pauses
- the live session (when `currentSessionPath` is supplied) is labeled `current` on its metadata line and focused on open and after a Tab scope toggle

Empty-list render behavior:

- current-folder scope renders `No sessions in current folder. Press Tab to view all.`; all-projects scope renders `No sessions found`
- Enter/Delete/Backspace on empty do nothing
- Esc/Ctrl+C still work

## Runtime switch execution (`AgentSession.switchSession`)

`switchSession(sessionPath)` is the core in-process switch path.

Lifecycle/state transition:

1. capture the previous file and emit cancellable `session_before_switch` (`reason: "resume"`, target file)
2. disconnect agent listeners, abort active work, run the pre-switch reconciler, and flush pending bash/session writes
3. snapshot rollback state (manager, queues, messages, model/thinking/tier, tools/prompts, provider-cache identity, and checkpoint/rewind state), then clear message queues
4. for a different session, drain/detach advisor recorders
5. `sessionManager.setSessionFile(sessionPath)`: update breadcrumb, load/migrate/blob-resolve/index entries, and adopt an existing recorded cwd when permitted by cwd policy
6. sync session id, memory key, inherited provider-cache key, and display context; resolve the recorded model (see below); rehydrate checkpoint/rewind state
7. emit `session_switch`, replace messages, reset advisor session state, and sync todos
8. close provider sessions for a different session, or for a same-session reload whose replay changed
9. apply the resolved model, or the caller's explicit `model`
10.   if the loaded branch ended with an interrupted tool flow, append a synthetic abort message and rebuild display context
11.   restore configured thinking (`auto` survives as auto) and per-family service tiers, falling back to current settings when no corresponding entry exists
12.   reset memory/tool session state as required, reconnect listeners, run mode reconciliation, and refresh the workspace-aware base system prompt
13.   restore advisor cost for a different session, finish the bash transition, notify session-change callbacks, and return `true` on success
      `switchSession()` returns `false` when a before-switch hook cancels or cwd policy rejects the transition. A cross-project switch without a cwd-change callback is rejected rather than silently adopting the target cwd; callback rejection is also cancellation.

Failures after the snapshot restore the previous manager and runtime state, reconnect/reconcile it, and mark the bash transition failed. Cwd-policy rejection returns `false`; other failures rethrow. Mode-reconciliation and base-prompt-refresh failures on the success path are logged without rolling back the switch.

The recorded model resolves as in startup resume: the first role/default candidate that is registered, enabled, and has credentials configured, retried once after a provider-scoped discovery refresh. When none resolves for a different session, the switch keeps the current model or the first credentialed catalog model, records it on the target, and reports `Could not restore model <provider/id>. Using <provider/id>` through `onModelFallback` or a `notice` event. A same-file reload keeps the current model. Callers that choose the model pass `model` (RPC `open_session`/`switch_session` with `provider`/`modelId`).

## UI state rebuild after interactive switch

`SelectorController.handleResumeSession` invokes `switchSession` first (on the copy a continuation names, found here with `followContinuation` or handed in by the caller). If it returns `false`, the selector stops before applying any new-session UI updates and leaves the existing session/UI unchanged. After a successful switch, it:

- stop loading animation
- clear status container
- clear pending-message UI and pending tool map
- reset streaming component/message references
- if the resumed session's cwd differs from the previous one, re-point the process and cwd-derived caches at it (`applyCwdChange`)
- clear chat container and rerender from session context (`renderInitialMessages`)
- reload todos from new session artifacts
- show `Resumed session` (or `Resumed session in <dir>` for a cross-project resume), then the model fallback warning, if any

So visible conversation/todo state is rebuilt from the new session file.

## Startup resume vs in-session switch

### Startup resume (`--continue`, `--resume`, direct open)

- Session file is chosen before `createAgentSession(...)`.
- `sdk.ts` builds the existing session context during creation.
- Agent messages and replay state are restored once during construction.
- Model/thinking/service tier use persisted state with current configuration fallbacks.
- Interactive mode then reconciles persisted mode state.

### In-session switch (`/resume`-style selector path)

- Uses `AgentSession.switchSession(...)` on an already-running session.
- Messages/model/thinking/tier and session-scoped runtime state are rebuilt in place.
- `session_before_switch`/`session_switch` hooks are emitted.
- UI chat/todos are refreshed.
- Interactive mode reconciliation runs through the registered session-switch reconciler.

## Failure and edge-case behavior

### Cancellation paths

- CLI picker cancel -> returns `null`, caller prints `No session selected`, process exits.
- Interactive picker cancel -> closes the overlay with no session change.
- Core hook or cwd-policy cancellation -> `switchSession()` returns `false`; the interactive selector stops before its UI refresh/status path, preserving the old session and UI. Callback-free cross-project switches are rejected rather than silently adopting the target cwd.
- Unrestorable saved model -> `switchSession()` resumes on the current or first credentialed model and records it; the picker and `/resume <id>` show the fallback warning instead of closing.

### Empty list paths

- CLI `--resume` (no value): only an empty current-folder **and** global list prints `No sessions found` and exits; otherwise the empty folder-scope picker invites Tab.
- Interactive selector: empty folder scope renders the Tab hint and remains cancellable.

### Missing/invalid target session file

When opening/switching to a specific path (`setSessionFile`):

- Missing or empty explicit paths passed to `setSessionFile` initialize and persist a fresh session at that path.
- A missing/malformed header in a non-empty file throws `Cannot resume session "...": the session header is missing or malformed. The file was not modified.`
- Strict open/resume paths may reject files with no entries instead of creating them.
- Malformed body records after a valid header are recovered leniently and mark the loaded file for rewrite.

Invalid-header recovery never overwrites the original file.

### Hard failures

Switch/open can still throw on true I/O failures (permission errors, rewrite failures, etc.), which propagate to callers.

### ID prefix matching caveats

- Matching uses `startsWith` on the lowercased session id, lowercased JSONL filename, and lowercased id suffix after the filename timestamp.
- First match in modified-descending order wins; there is no ambiguity UI if multiple sessions share a prefix.
- Prefix-listing metadata is intentionally lightweight, so search text may not include messages outside the first 4KB of the session file.
