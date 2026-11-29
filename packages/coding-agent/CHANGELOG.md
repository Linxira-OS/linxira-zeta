## [Unreleased]

### Fixed

## [19.2.1] - 2026-11-25

### Breaking Changes

- Removed several internal utility exports from the coding-agent package. Import `errorMessage` from `@oh-my-pi/pi-utils/type-guards`, `flattenLine` from `@oh-my-pi/pi-tui/text/sanitize`, and `fuzzyHits` from `@oh-my-pi/pi-coding-agent/utils/fuzzy`; import `stripInlineMarkdown` from `plan-mode/plan-toc`.

### Added

- Background processes started by the bash tool are now detected when the agent stops, allowing them to be registered as services or terminated; background jobs using `&` are cleaned up when the session ends. Configure this behavior with `bash.reapBackground` (RPC mode does not reap processes).
- Added the `o2ctl services` shell commands for adopting an existing process as a named service, listing services, and stopping services.
- Agents can change their own model or a live child agent's model through the `agent://<id>/model` interface, including permitted user-tagged models, and adjust reasoning effort through `agent://<id>/effort` or a model suffix.
- In Tern, pasted-image attachments can be opened in the image annotator; completing annotation replaces the attachment with the edited image.
- Added `archive.transcript(id, { detail, budget, turns })` for rendering compacted, budget-limited views of previous evaluation sessions, with controls for transcript detail and turn ranges.

### Changed

- Session identifiers and session-file paths are now available to all commands run within a session, including evaluation shell commands, `!` commands, `/loop` conditions, and autoresearch runs.
- Isolated subagent and `/wt` ovnfs checkouts now record the session that created or moved into them, and `ovnfs ls` displays that session after the supporting daemon is restarted.
- `/fast` and `/fast ultra` automatically select an eligible account or stored API key, fall back to other accounts at standard speed when limits are reached, and resume using the fast account when it recovers. Refused fast-mode requests no longer disable `/fast` when another eligible credential remains available.
- `history://<id>` now uses the enhanced transcript view with numbered turns, grouped consecutive reads and searches, and `budget`, `detail`, and `turns` query parameters.
- Tern's agent tray now shows running and queued agents before completed agents, with each group ordered by spawn time.

### Fixed

- A queued or steered message keeps its queue pill until it appears in the transcript, instead of vanishing while its request is still being prepared.
- Fixed LSP diagnostics failing to load when imported before the LSP tool.
- Model lookups now reflect catalog changes from an extension provider’s OAuth login, including in mirrored registries.
- Tern browser actions now report the last observed reason a target was not actionable and discard target coordinates received after the deadline.
- Fixed checkout and workspace detection for paths inside directories whose names begin with `..`, so scoped settings, plugin roots, and folder restrictions apply correctly.
- Fixed broadcasts arriving while a subagent is finishing so they no longer replace the subagent's final report.
- On Linux, bash `time -l` and `time -v` now report the measured program's peak memory usage rather than the agent process's usage.
- Fixed zsh scripts rendered in the pseudo shell so shell syntax is displayed correctly instead of replacement characters.
- Fixed ACP session loading and resuming for saved Copilot 1M models during background model-catalog refreshes.
- Fixed Tern browser actions that ran out of time mid-wait reporting a transport timeout instead of why the element was not actionable (disabled, covered, moving).
- Fixed extension OAuth catalog modifiers (`oauth.modifyModels`) not rerunning on a model-catalog refresh when `models.yml` is unchanged or missing, so a login no longer leaves other providers' models unmodified until restart.
- Fixed `tui.colorfulMarkdown: false` and `tui.renderMermaid: false` so they apply consistently to assistant replies, thinking, user prompts, extension messages, summaries, and tool output.
- Fixed rules supplied by extensions in configuration overlays from disappearing when the system prompt is rebuilt.
- Fixed idle follow-ups becoming stuck after extension messages or compaction summaries.
- Fixed resuming goals whose token budget is exhausted so they remain budget-limited, and prevented incomplete-goal reminders from asking the agent to continue while budget-limited.
- Assistant replies show SVG fences and HTML image and page embeds inline again on terminals that support graphics ([#20508](https://github.com/can1357/oh-my-pi/issues/20508)).

## [19.2.0] - 2026-11-25

- `zetacode update` backs up a retired workbench `zeta` launcher before npm takes the bin, so upgrading from 1.5.x no longer fails with `EEXIST`; foreign launchers still fail closed.

## [1.5.18] - 2026-11-29

### Added

- `/team` opens the full Team workspace and `/team hub` opens the dedicated Hub with rooms, events, composer, roster and task actions.
- `/cd` completion and the directory picker cover POSIX `/`, refreshed mounts, pins and roots; directory caching is bounded and invalidatable.
- The sidebar includes cached Git status and an unread BTW entry; third-party widgets stay opt-in.

### Changed

- `zeta` is now the local-first coding-agent binary; `zetacode` remains the shared-Host TUI.
- The archived `web` command is retired. `serve` is the only headless backend.
- Settings page titles/leads, sidebar/Team/BTW chrome and runtime host errors follow the active language.
- `/2fa` and `/im` reuse or start the matching local serve host instead of dead-ending when none is running.

## [1.5.17] - 2026-11-28

### Added

- The right sidebar is back (`tui.sidebar`, now on by default, and `/sidebar`): the native TSP surface gets a side rail with the context gauge, todo/plan, detached agents and MCP health, while plain terminals keep those HUDs in the dock.
- `/btw queue` (also `/btw list`) opens a side-question drawer: unread and recent questions with answer previews, Enter opens one in BTW history, `i` adds a bounded context pack to the draft, `x` dismisses, and `/btw open <id>` / `/btw dismiss <id>` work by id. The unread count is published as `btwQueueUnread` for a status-line or side-region BTW entry.

## [1.5.16] - 2026-11-28

### Added

- Binary file previews render a bounded read-only hex window, and local previews can open the file in `zetaide` without replacing the in-app editor.
- `serve` mounts the Team/Rooms/IM pages at `/pages/{team,rooms,im}`, the model control page at `/pages/models`, and advertises `identity.pages`.
- The TUI restores Settings → Runtime → Identity & devices / IM runtime; `/2fa`, `/channels` and `/im` open them directly, including in attached sessions.
- The model control page projects provider visibility, roles, normalized fallback chains, per-agent/Team/Vibe targets and typed model kinds from one secret-free snapshot, with a Blueprint view.
- The ACP panel gains session list/switch, model and effort controls, and a visible prompt queue.
- `/ambient` adds an opt-in TSP-only ASCII fish tank; it is off by default, never paints on plain ANSI hosts, and honors reduce-motion.
- `modelAgents` and scoped `fallbackScopes` give each subagent and Vibe/Team role its own model, effort and fallback chain without migrating existing `modelRoles`.

### Changed

- Resuming a session whose saved model disappeared now keeps the current or first credentialed model, records it on the session, and warns instead of refusing to resume.

### Fixed

- Fullscreen TUI menus (settings, model hub, dashboards) restore the pre-pi-tui mouse tracking level, so click, hover and wheel work in plain terminals again.
- Team/Rooms/IM pages recover room membership, IM state and auth-loss cases instead of showing another room/chat's stale data.

## [1.5.15] - 2026-11-27

### Fixed

- Restored backend attach for the TUI: bare `/resume` opens the host session picker, cwd/settings follow the backend workspace, and `zeta update` restarts live backends. Read pagination, approval policy keys, shell worker child reaping, and the 19.2 native contracts are restored.

## [1.5.13] - 2026-11-21

### Changed

- Z Work Studio advances to the Studio v0.2.4 renderer/shared packages through the Zeta Host adapter, without downgrading the OMP 18.22 runtime.
- Plan mode is no longer armed from guessed wording. It requires a visible Ask confirmation (`plan_mode=yes`, any language) or the user's `/plan` / `/ultra plan` command; timeouts and simple proposal/方案 requests do not count. Writing `local://<slug>-plan.md` outside active plan mode is rejected.
- Backend mode is on by default. A TUI connects to a reachable machine-wide backend without starting one, and falls back to its own local process when none is running; explicit `--backend`/`--attach` still fails closed. The Desktop install owns the login item by default; npm keeps the bundled-only OS autostart gate.
- BTW answers can be sent back to the working main agent: `C` sends only the latest answer, the panel menu can send the full question/answer conversation or multiple space-selected topics, and the complete transcript can be copied. Escape stops only the current BTW lane; Backspace returns to the coding-agent page.
- Settings no longer adds a top-level Runtime page; identity and IM remain child pages of the existing Interaction settings.
- The composer's More Models flyout links to model visibility, where exact `provider/model` entries can be hidden without hiding an entire provider.
- The Windows desktop installer now repairs the Start Menu and desktop shortcut AppUserModelID, so the taskbar associates the running window with the Zeta icon.
- Sidebar project names are explicitly left-aligned instead of inheriting the button's centered text alignment.
- Release notes now start with a user-facing summary; technical traceability is folded at the end.

## [1.5.12] - 2026-11-20

### Added

- A bare `zetacode` launch now starts or reuses one shared Host instead of racing a second daemon; `zetacode web` serves `web-app` directly.
- Studio Team opens the full workspace: Team tabs, tasks, rooms, direct-message rooms, Board, Calendar, Mail and IM chat.
- Team Board reads the Team root's `.zeta/board` cards; Calendar reads `.zeta/calendar/events`; Mail reads `mail/*.eml` with a bounded text parser.
- Settings -> General adds an Emoji labels switch; team tabs fall back to text-only labels when it is off.

### Fixed

- Resuming a session keeps background jobs running and delivers their results to the transcript that owned them.

## [1.5.11] - 2026-11-20

### Fixed

- Fixed a 1.5.10 startup crash when `web.yml` contained IM instances created by the instance editor with an empty peer allowlist; empty peers remain deny-by-default but are valid config.
- Fixed a disassembler connection race where a reference closed just before disconnect could issue one request into the destroyed host and report its exit instead of `dsm.open`.

Older entries are archived in [packages/coding-agent/CHANGELOG.md@0d1952571415](https://github.com/Linxira-OS/linxira-zeta/blob/0d1952571415c72cca38cd02ff3728cbbd3d3584/packages/coding-agent/CHANGELOG.md).
