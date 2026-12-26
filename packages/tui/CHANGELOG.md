## [Unreleased]

## [1.5.43] - 2026-12-26

- No user-visible changes.

## [19.3.0] - 2026-11-28

### Breaking Changes

- `MarkdownLook.linkUrls` is now required. Include it when calling `setMarkdownLook`.
- Replace `TermBackendOptions.tickInterval` and `TermBackend.setReduceMotion()` with the `spinnerInterval` and `reduceMotion` options on `TermBackendOptions` or `HostOptions`. Import `DEFAULT_SPINNER_INTERVAL_MS` instead of `SPINNER_INTERVAL_MS` from `term/paint`. Custom painters can use `spinnerIndex` with `PaintContext.spinnerInterval`; a value of `0` keeps spinners still ([#20844](https://github.com/can1357/oh-my-pi/issues/20844)).

### Added

- Terminal canvas views can handle mouse clicks, movement, and scroll wheel events with `onMouse` ([#20819](https://github.com/can1357/oh-my-pi/issues/20819)).
- Native picker hosts now receive the caret `anchor` alongside the `query` range.
- Use `MarkdownOptions.linkUrls` or `MarkdownLook.linkUrls` to control whether the URL appears after the label of a named OSC 8 hyperlink ([#13162](https://github.com/can1357/oh-my-pi/pull/13162) by [@pavel-kalmykov](https://github.com/pavel-kalmykov)).
- Set `HostOptions.clear` to clear the terminal display when the renderer draws its first frame.
- Change how scrollback is handled on resize without restarting the driver using `ProcessTerminalDriver.setResizeScrollback()` or `FrameWriter.setResizeScrollback()` ([#20845](https://github.com/can1357/oh-my-pi/issues/20845)).
- Added opt-in fullscreen terminal rendering with a scrollable transcript, a pinned dock, a draggable scrollbar, character, word, and line selection, and incremental search. On exit, choose whether to append the transcript or restore the original screen unchanged ([#2040](https://github.com/can1357/oh-my-pi/issues/2040), [#2103](https://github.com/can1357/oh-my-pi/pull/2103) by [@shoucandanghehe](https://github.com/shoucandanghehe), [#20766](https://github.com/can1357/oh-my-pi/pull/20766) by [@camjac251](https://github.com/camjac251)).
- `TextEdit.paste` identifies edits produced by a bracketed paste ([#20681](https://github.com/can1357/oh-my-pi/issues/20681)).
- Use `Host.requestFrame()` to schedule a terminal frame even when the display hasn't changed ([#20704](https://github.com/can1357/oh-my-pi/pull/20704) by [@JustasMasiulis](https://github.com/JustasMasiulis)).
- Use `Host.contentInHistory(node)` to check whether the terminal has acknowledged any of a main node’s own content in scrollback, rather than just the separator above it ([#20724](https://github.com/can1357/oh-my-pi/pull/20724) by [@JustasMasiulis](https://github.com/JustasMasiulis)).
- Added the `tool.gl` symbol for GitLab to the Unicode, Nerd Font, and ASCII presets ([#20396](https://github.com/can1357/oh-my-pi/pull/20396) by [@asuffield](https://github.com/asuffield)).
- Terminal painters can attach marks that are emitted once when a row enters scrollback, without repeating on redraw.

### Changed

- Updated the dark and light theme palettes for better readability and consistency.

### Fixed

- Bottom-aligned inline docks stay on the last row during transcript updates and resizes, while prompts in short sessions no longer jump to the bottom during a resize. An explicit display reset still starts a fresh viewport ([#20912](https://github.com/can1357/oh-my-pi/pull/20912) by [@thebtf](https://github.com/thebtf)).
- Navigating question options with the arrow keys in Tern no longer scrolls the chat back to the question on every keypress.
- Editing large documents and updating or closing views with many reactive values is faster.
- Resizing panes in Herdr no longer triggers repeated redraws.
- SIXEL and iTerm2 images no longer overflow their rows, scroll the terminal unexpectedly, lose their bottom row in terminals such as xterm.js, or overlap the transcript and dock as they scroll offscreen ([#20752](https://github.com/can1357/oh-my-pi/issues/20752), [#20915](https://github.com/can1357/oh-my-pi/pull/20915) by [@eggpeat](https://github.com/eggpeat)).
- Fast Vietnamese Telex typing on Windows no longer drops or duplicates characters.
- Streaming code blocks enter terminal scrollback as their lines move offscreen, without waiting for the block to finish.
- Reduced idle CPU usage on Windows after `/restart`.
- Tern recovers more reliably when a surface is lost or a TSP response is malformed.
- Tern keeps typing responsive while the agent streams and dismisses submitted forms immediately, even when the terminal is slow to acknowledge frames.
- Inverse video styling no longer spills into padding or borders at the end of wrapped lines.
- Fixed Windows input handling so raw key records no longer appear as composer text and Windows Terminal pastes preserve the original text, including CJK characters and line breaks ([#20718](https://github.com/can1357/oh-my-pi/issues/20718)).
- With `codeIndent: 0`, code fences align with the code at column zero, so copying the full block preserves its Markdown ([#20752](https://github.com/can1357/oh-my-pi/issues/20752)).
- Avoided redraw flashes during streaming by ignoring inherited synchronized-update hints inside tmux and screen panes ([#20091](https://github.com/can1357/oh-my-pi/issues/20091)).
- Rex now uses Kitty Unicode placeholders for inline images by default. In tmux, terminals without placeholder support use SIXEL when available or skip the image instead of drawing it at the cursor ([#19830](https://github.com/can1357/oh-my-pi/issues/19830), [#19396](https://github.com/can1357/oh-my-pi/issues/19396)).
- Catppuccin, Rosé Pine, GitHub Dark, and Celestial now use their own palette text color for the composer and messages ([#16374](https://github.com/can1357/oh-my-pi/issues/16374)).

## [19.2.1] - 2026-11-25

### Breaking Changes

- Removed the public `oneLine` export from `@oh-my-pi/pi-tui/term/painters/picker`; use `flattenLine` from `@oh-my-pi/pi-tui/text/sanitize` instead.

### Added

- Added the `change` UI event for annotated images, delivered to the node’s `onChange` handler without an associated item.

### Fixed

- Panes in a background Tern tab no longer log frame-acknowledgment stall warnings.

## [19.2.0] - 2026-11-25

### Added

- Added fuzzy match function for autocomplete suggestions

## [8.4.0] - 2026-01-25

### Fixed

- Terminal gracefully handles write failures by marking dead instead of exiting the process

## [8.2.0] - 2026-01-24

### Added

- Added mermaid diagram rendering engine (renderMermaidToPng) with mmdc CLI integration

### Fixed

- Fixed crash when terminal becomes unavailable (EIO errors) by exiting gracefully instead of throwing

## [6.8.3] - 2026-01-21

### Added

- Added undo support in the editor via `Ctrl+-`

### Changed

- Improved fuzzy matching to handle alphanumeric swaps

## [5.6.7] - 2026-01-18

### Changed

- Updated tab bar rendering to wrap text across multiple lines when content exceeds available width

### Fixed

- Fixed key detection for shifted symbol characters

## [5.1.0] - 2026-01-14

### Changed

- Changed `OverlayOptions` to use `SizeValue` type for `width`, `maxHeight`, `row`, and `col` properties

### Fixed

- Fixed numbered list items showing "1." for all items when code blocks break list continuity

## [4.6.0] - 2026-01-12

### Added

- Add fuzzy matching module (`fuzzyMatch`, `fuzzyFilter`) for command autocomplete

## [4.2.1] - 2026-01-11

### Fixed

- Fixed editor redraw glitch when canceling autocomplete suggestions

## [4.1.0] - 2026-01-10

### Added

- Added persistent prompt history storage support via `setHistoryStorage()` method, allowing history to be saved and restored across sessions

## [3.32.0] - 2026-01-08

### Fixed

- Fixed text wrapping allowing long whitespace tokens to exceed line width

## [3.20.0] - 2026-01-06

### Fixed

- Fixed Shift+Enter detection in legacy terminals that send ESC+CR sequence

## [1.500.0] - 2026-01-03

### Added

- Added `getText()` method to Text component for retrieving current text content

## [1.337.0] - 2026-01-02

Initial release under @linxiraos scope. See previous releases at [badlogic/pi-mono](https://github.com/badlogic/pi-mono).

## [1.5.43] - 2026-12-26

- No user-visible changes.

## [1.5.42] - 2026-12-26

- No user-visible changes.

## [1.5.41] - 2026-12-25

### Added

- `Host.hostCommand` forwards a host query (`q` with `host`/`rail.toggle`) to a native Terminal host; the plain terminal renderer returns false. Hosted chat shells can suppress the TUI header when the host advertises `host-chrome`.

## [1.5.40] - 2026-12-24

### Added

- `Hit.drag` and pointer-capture dragging in `TermBackend`: a left-button press on a drag hit raises its action with the pointer's screen column on motion and release (the sidebar divider resize).

### Fixed

- Bracketed paste consumes SGR/X10 mouse reports and focus in/out reports instead of pasting them into the draft, and the field, composer and editor strip control bytes before a draft or cell sees them.

## [1.5.39] - 2026-12-24

### Added

- Term backend paints a fixed right rail beside the main column and keeps overlays across the full terminal width.
- Transcript right-click copies the active selection (and does not start a drag or clear the selection).

### Fixed

- Ctrl+mouse-wheel zoom works in Windows Terminal while fullscreen mouse reporting and the internal scrollbar are active; bare Ctrl press/release temporarily yields VT mouse reporting to the terminal zoom shortcut.

## [1.5.38] - 2026-12-23

- Repository metadata now names the canonical `Linxira/linxira-zeta` GitHub repository so npm trusted publishing and provenance checks match GitHub Actions.

## [1.5.37] - 2026-12-22

- Version follows the Zeta 1.5.37 release; no package-specific user-facing change.

## [1.5.36] - 2026-12-22

- Version follows the Zeta 1.5.36 release; no package-specific user-facing change.

## [1.5.35] - 2026-12-20

### Added

- Surfaces support an optional fixed `header` region (used for connected session tabs) rendered above the scrolling main transcript and dock in both native TSP and ANSI backends; hidden panels and header updates reconcile without losing focus.
- Editor terminal looks accept `placeholderAlign: "left"` for the centered start-screen composer, and multiline composer gutters keep the top-left corner aligned with the vertical guide.

### Fixed

- Native and TSP page tab strips can stay pinned at the top of scrolling content, and hidden tab panels retain their layout/focus contract.

## [1.5.34] - 2026-12-20

### Added

- Rich Markdown replies degrade to readable Markdown in TUI/terminal views (callouts, details, tabs, columns, cards, timeline, stats, diff highlights, sanitized SVG fallback, and image/media attachment links).

### Fixed

- Table cells close bold, italic, underline, inverse, strike, foreground and background ANSI styles at cell boundaries.
- Transcript search accounts for wide/CJK widths and localizes its find label and hints.
- Desktop notification, tmux and mux helper commands spawn hidden on Windows.

## [1.5.33] - 2026-12-17

### Added

- Terminal identity detection now recognizes `TERM_PROGRAM=zetaterm` for Zeta Terminal while keeping legacy `tern` and `waveterm` compatibility.

## [1.5.32] - 2026-12-17

### Fixed

- Terminal painters now honor theme symbol overrides for tree, list, scrollbar, and preference chrome, while table rules keep sharp horizontal glyphs.

## [1.5.31] - 2026-12-15

- Version follows the Zeta 1.5.31 release; no package-specific user-facing change.

## [1.5.30] - 2026-12-14

- Version follows the Zeta 1.5.30 release; no package-specific user-facing change.

## [1.5.29] - 2026-12-14

### Fixed

- Released with Zeta 1.5.29; no package-specific API change.

## [1.5.28] - 2026-12-13

### Fixed

- Released with Zeta 1.5.28; no package-specific API change.

## [1.5.27] - 2026-12-12

### Fixed

- Shell completion and attention notifications use the report action by default; they no longer steal focus from the active pane.

## [1.5.26] - 2026-12-11

### Changed

- Released with Zeta 1.5.26; no package-specific API change.

## [1.5.25] - 2026-12-10

### Changed

- Released with the 1.5.25 line; no user-visible change in this package.

## [1.5.24] - 2026-12-09

### Fixed

- A live block taller than the viewport freezes the rows it cannot show into terminal history instead of dropping them; settling it writes the full transcript once, in order.

## [1.5.23] - 2026-12-06

### Changed

- Filled rows retain contrasting foreground ink after nested SGR resets.

## [1.5.22] - 2026-12-05

### Fixed

- Empty pickers no longer consume navigation keys, and a focused page wrapper stays on its key path.

## [1.5.21] - 2026-12-03

### Fixed

- TSP guest output stays APC in real Tern on Windows. Tern bundles its own ConPTY (`conpty.dll`, `OpenConsole.exe`) and its spec defines OSC 877 only terminal to program; other ConPTY hosts and Zeta Terminal builds keep OSC 877. See `defaultTspFraming`.

## [1.5.20] - 2026-12-01

### Fixed

- Restored wait rows, live image budgets, resize-scrollback, and transcript rebuild ordering.

## [1.5.19] - 2026-11-30

### Fixed

- TSP guest output uses OSC 877 on ConPTY/Windows, where APC framing is dropped; native surfaces now receive the hello and frame stream instead of leaking control bytes into the terminal renderer.

## [1.5.18] - 2026-11-29

### Changed

- Version 1.5.18 lockstep release; no package-specific source change.

## [1.5.17] - 2026-11-28

### Changed

- Version 1.5.17 lockstep release; no package-specific source change.

## [1.5.16] - 2026-11-28

### Changed

- Version 1.5.16 lockstep release; no package-specific source change.

## [1.5.15] - 2026-11-27

### Added

- Added support for asynchronous `onSubmit` handlers by allowing the callback to return a `Promise<void>`

Older entries are archived in [packages/tui/CHANGELOG.md@a95c0a0773af](https://github.com/Linxira-OS/linxira-zeta/blob/a95c0a0773afdfdc7f1f40ef21e79af46c86c11e/packages/tui/CHANGELOG.md).
- Hosts now report when the terminal displays the checkout itself through `checkoutShown`.
- Theme files are polled for changes, keeping live reload working when editors replace files during save.
- Terminal animations now skip unchanged frames and share redraws with streaming content; shimmer motion runs at 20 fps.

### Fixed

- Fixed streaming Tern content being unnecessarily redrawn as newly inserted when content above it changes.
- Fixed keyboard events used to open a page from being delivered to the newly opened page as well.
- Fixed detection of LaTeX blocks beginning with `\begin`.
- Fixed Cmd+A selection in terminal-forwarded editors and inputs so typing, deletion, and paste replace the selected text.
- Fixed native overlays losing alignment with their anchored fields when the fields move or share local keys.
- Fixed native menu and tree interactions being delivered to the wrong control or branch, and prevented clicks behind modal sheets from moving focus outside the modal.
- Fixed terminal-row modal sheets allowing interaction with the content behind them, incorrect click and hover targets after scrolling, and mouse settings not being restored after closing fullscreen views.
- Fixed terminal replies leaking into the shell prompt after returning from a native session, including after fatal errors.
- Improved handling of large Tern transcript redraws when resuming sessions or returning from a subagent view.

## [1.5.14] - 2026-11-22

### Added

- `/team` opens a fullscreen Team workspace; room attachments render as Ctrl+click file links.

## [1.5.13] - 2026-11-21

### Changed

- Included in Zeta 1.5.13; no package-specific user-visible changes.

## [1.5.12] - 2026-11-20

### Changed

- The right rail now keeps todos and running agents visible and collapses before the main pane becomes unusable.
- Backspace returns to the previous page outside the composer without interfering with text editing.

## [1.5.11] - 2026-11-20

### Changed

- Released as part of Zeta 1.5.11; no package-specific user-visible changes.

## [1.5.10] - 2026-11-19

### Added

- Added `AGENT_KILL_LABEL`, `InterruptReason` and `isInterruptReason` so hosts can tell a parent agent's kill apart from a user interrupt ([#20012](https://github.com/Linxira-OS/linxira-zeta/pull/20012) by [@nick-maderight](https://github.com/nick-maderight))

### Fixed

- Fixed the `/usage` activity calendar replacing its painted history with "Usage history unavailable" when the refresh after it fails; the history stays, marked not synced ([#19896](https://github.com/Linxira-OS/linxira-zeta/pull/19896) by [@Xytronix](https://github.com/Xytronix))

## [1.5.2] - 2026-11-13

### Changed

- Released as part of Zeta 1.5.2 asset review; no package-specific user-visible changes.

### Added

- The Spotlight sheet of a `;`/`,` path `read` shows each part as its own section, numbered from its file's lines with its own ranking ([#18713](https://github.com/Linxira-OS/linxira-zeta/pull/18713) by [@eggpeat](https://github.com/eggpeat))

### Fixed

- Fixed `grep` tool results in ANSI and native Tern views to show a `binary matches` warning on both zero-match and matching searches ([#18988](https://github.com/Linxira-OS/linxira-zeta/pull/18988) by [@alphastorm](https://github.com/alphastorm))
- The `/resume` picker deletes sessions through the `app.session.delete` action (default Backspace or Delete) and shows its keys in the hints, so `keybindings.yml` can replace the shortcut, for example with Ctrl+D, or disable it with `[]`; a bound key that also deletes backward, such as Backspace or Ctrl+W, still edits a typed search query ([#17938](https://github.com/Linxira-OS/linxira-zeta/issues/17938), [#18961](https://github.com/Linxira-OS/linxira-zeta/pull/18961) by [@wolfiesch](https://github.com/wolfiesch))
- Typing `/job` lists the `jobs` command first again instead of jumping whole-hyphen-segment skill matches like `skill:…-job-…` above it: inner-segment skill hits now tie (rather than outrank) command-prefix matches, so the tie keeps the popup command-first ([#18891](https://github.com/Linxira-OS/linxira-zeta/issues/18891), [#18916](https://github.com/Linxira-OS/linxira-zeta/pull/18916) by [@yuzu-octopus](https://github.com/yuzu-octopus))

## [1.5.1] - 2026-11-10

### Added

- `/channels` opens the IM operator surface in the TUI: list configured channels and their live health (`state`, `detail`, `lastError`, `since`, `lastInboundAt`), run `login`/`status`/`logout`/`unbind`, and take a per-channel pairing lock so two processes cannot pair the same account at once. The command is refused on a backend-attached client, where the owning process owns pairing.

### Changed

- Large transcript replays on resume now hydrate a bounded window instead of the whole session, so a multi-thousand-entry transcript no longer freezes the TUI before the first frame; scrolling past the window pages the rest in on demand.
- Starting in the home directory keeps the `~/tmp` (or OS temp) workspace and reports the switch in a startup notice instead of failing silently.

### Fixed

- A `task` batch coalesces spawn progress into at most one cumulative snapshot per 100 ms (matching the subagent HUD cadence), so a wide fan-out no longer rebuilds and deep-sanitizes the transcript card once per spawn report on the TUI thread; terminal spawn snapshots still publish immediately.

## [1.5.0] - 2026-11-09

### Added

- Added the Team Hub overlay: a database-backed roster of rooms, PMs and engineers with room events, real-member posting, filtering and keyboard navigation.

### Changed

- Changed Editor component to use proper box borders with vertical side borders instead of horizontal-only borders

### Fixed

- Decode Kitty CSI-u printable sequences in the editor so shifted symbol keys (e.g., `@`, `?`) work in terminals that enable Kitty keyboard protocol ([#779](https://github.com/badlogic/pi-mono/pull/779) by [@iamd3vil](https://github.com/iamd3vil))
- Keyboard shortcuts (Ctrl+C, Ctrl+D, etc.) now work on non-Latin keyboard layouts (Russian, Ukrainian, Bulgarian, etc.) in terminals supporting Kitty keyboard protocol with alternate key reporting ([#718](https://github.com/badlogic/pi-mono/pull/718) by [@dannote](https://github.com/dannote))

## [1.4.13] - 2026-11-08

- Released as part of Zeta 1.4.13.

## [1.4.12] - 2026-11-08

- Synced with upstream OMP v18.18.0.
- Released as part of Zeta 1.4.12; no package-specific user-visible changes.

### Added

- Added configurable editor padding via `editorPaddingX` theme option
- Added `inputCursor` symbol for customizing the text input cursor character

### Changed

- Settings list descriptions now wrap to the available width instead of truncating

### Fixed

- TUI now filters out key release events by default, preventing double-processing of keys in editors and other components

## [1.4.11] - 2026-11-06

- Released as part of Zeta 1.4.11; no package-specific user-visible changes.

## [1.4.10] - 2026-11-05

- Released as part of Zeta 1.4.10; no package-specific user-visible changes.

## [1.4.9] - 2026-11-03

- Synced with upstream OMP v18.18.0.

## [1.4.7] - 2026-10-30

- Synced with upstream OMP v18.18.0.

## [1.4.5] - 2026-10-28

- Synced with upstream OMP v18.18.0.

## [1.4.4] - 2026-10-26

- Released as part of Zeta 1.4.4; no package-specific user-visible changes.

## [1.4.3] - 2026-10-25

- Released as part of Zeta 1.4.3; no package-specific user-visible changes.

## [1.4.2] - 2026-10-24

- Version alignment with the 1.4.2 release line (no behavioral changes).

## [1.4.1] - 2026-10-23

- An attached TUI renders the backend's builtin-command output (`command_output`) in its status line and keeps client-only commands, pickers and mirrored switches local

## [1.4.0] - 2026-10-21

- Added a `zetawork` terminal id that resolves to the Kitty image protocol from the environment alone, so images render in the desktop app's own terminal

## [1.3.2] - 2026-10-19

- Version line moves to 1.3.2 with the rest of the suite; no user-visible change in this package.

## [1.3.1] - 2026-10-19

### Added

- Added `ComposerPreferences.completeScrollback` (default `false`): rows a growing HUD or dialog pushes off screen go straight to scrollback instead of being held back until it shrinks ([#15692](https://github.com/Linxira-OS/linxira-zeta/pull/15692) by [@Ilm-Alan](https://github.com/Ilm-Alan))

### Fixed

- Fixed table charts picking the wrong label and measure columns when numbers group thousands with spaces (`1 988`, `17 083`); they now read like `1,988` ([#16175](https://github.com/Linxira-OS/linxira-zeta/issues/16175))
- Fixed terminal capability replies relayed through win32-input-mode appearing as typed input in WSL terminals ([#16137](https://github.com/Linxira-OS/linxira-zeta/issues/16137))
- Fixed the status-bar activity spinner and turn timer freezing until the next keypress when the working-row loader is stopped mid-turn; an open turn window now repaints the status line on its own timer ([#16109](https://github.com/Linxira-OS/linxira-zeta/pull/16109) by [@tommymorgan](https://github.com/tommymorgan)).
- Fixed pasting sometimes inserting a block of base64 text instead of the pasted text in terminals that deliver pastes through the Kitty clipboard protocol (OSC 5522), most often with dictation apps that paste for you; a slow paste now arrives whole, and keys typed while a paste never finishes are given back instead of lost ([#16170](https://github.com/Linxira-OS/linxira-zeta/pull/16170) by [@H4vC](https://github.com/H4vC))
- Fixed a streaming table bouncing everything below it up and down while its last cell was still being written ([#16116](https://github.com/Linxira-OS/linxira-zeta/pull/16116) by [@galtamam-cmyk](https://github.com/galtamam-cmyk))
- Fixed inline images in iTerm2 being sized for the wrong cell shape, which left charts smeared or offset ([#16118](https://github.com/Linxira-OS/linxira-zeta/pull/16118) by [@galtamam-cmyk](https://github.com/galtamam-cmyk))

## [1.3.0] - 2026-10-18

### Breaking Changes

- `numberedCode`, `readContentCode` and `nativeDiff` take the file's path (`path`) instead of a language, and `describeGroupedOutput` drops its `lang` option: Tern picks the grammar of file contents from their path
- Removed `RuntimeChildrenOptions.transient` and `Component.retireDisplacedTranscript`: the composer now bills all chrome below the transcript at the smallest height it has rendered, so no root opts in or out ([#15405](https://github.com/Linxira-OS/linxira-zeta/pull/15405) by [@H4vC](https://github.com/H4vC))
- `FindStats.errors` is replaced by `failed` (judge requests that failed) and `unanswered` (unusable answers), and `FindToolDetails` requires a `coverage` status; the find renderer shows `N/M requests failed` ([#15744](https://github.com/Linxira-OS/linxira-zeta/issues/15744))

### Changed

- Advisor notes in Tern read as a callout tinted by their worst severity: its icon and a tally (`Concern`, `1 blocker · 2 concerns`) head the card with the advisor's name at the end, and several notes each lead with their own severity icon
- The `OMP_TUI_DEBUG` control socket now uses the native IPC transport: it is owner-only and no longer replaces a socket another live process is serving.
- Transcript rows pushed aside by an open dialog, report or HUD now reach scrollback when it closes or newer output pushes them out, instead of while it is open ([#15405](https://github.com/Linxira-OS/linxira-zeta/pull/15405) by [@H4vC](https://github.com/H4vC))
- A transcript block straddling the top of the screen now sends only its off-screen rows to scrollback; the rest stays live ([#15405](https://github.com/Linxira-OS/linxira-zeta/pull/15405) by [@H4vC](https://github.com/H4vC))
- Native model pickers (/model, the quick switch and the advisor's) mark providers with their logo (`mark.icon: "provider:<id>"`, initials where the terminal has none), and every model row leads with its provider's mark
- Updated model picker to offer manual effort selection for unverified models instead of automatic mode
- Improved nested tool status line rendering: moved preview content into a dedicated collapsible code block when expanded and limited field widths on the one-line summary
- Suppressed typo highlighting for the word currently being typed to avoid distracting inline markers while composing
- `ApprovalDialogComponent` shows a choice list (Approve, an optional `session` row, Deny): the arrow keys move between them and Enter (armed after `APPROVE_ARM_MS`) takes the highlighted one; while a composer draft holds Enter the highlight sits on Deny, relabeled "Deny and send message"; Tern clicks on a choice take it; Page Up/Down scroll the details

### Fixed

- Fixed images rendering blank inside tmux on Kitty-capable terminals when tmux's `allow-passthrough` is off (the default); omp now falls back to SIXEL or the text placeholder instead of sending Kitty graphics tmux drops
- Fixed Tern drawing tool cards' file contents (write, read, edit, grep, find, ast-grep, ast-edit) plain or in the wrong language when omp did not know the file's extension (`.ptx`) or mapped it to a neighbor (`.cu` as C++); omp now sends the file's path and Tern picks the grammar
- `CountdownTimer`'s native `elapsed` no longer sends `stopped: 0`, which froze every native countdown (extension input, selector and editor prompts) at zero from the start
- The native backend's focus now reaches a field inside an `overlay`/`picker` sheet hoisted into the layer from a dock component (the MCP add wizard, login), so that field shows the live caret and focus ring
- `MCPAddWizard` keeps a refused name or URL in its field, clears a stale refusal on Back, ignores a connection test that settles after the user stepped back, and Edit OAuth settings after a failed sign-in opens the settings again instead of doing nothing
- Fixed blank rows opening under the editor after an ask or other inline dialog, command report or todo/loader HUD closed in a session that had filled the screen; the screen now refills with the transcript ([#15405](https://github.com/Linxira-OS/linxira-zeta/pull/15405) by [@H4vC](https://github.com/H4vC))
- Fixed the editor rising above blank rows when a live tool preview collapses under scrolled-off output; it now stays on the bottom row ([#15405](https://github.com/Linxira-OS/linxira-zeta/pull/15405) by [@H4vC](https://github.com/H4vC))
- Fixed blank rows opening inside a streamed answer when the working loader went away at the end of a turn ([#15405](https://github.com/Linxira-OS/linxira-zeta/pull/15405) by [@H4vC](https://github.com/H4vC))
- Fixed a split transcript block dropping punctuation-only rows it reveals after the split (such as a tool pane's rule line on expand); the seam now stops before them instead of treating them as already committed ([#15420](https://github.com/Linxira-OS/linxira-zeta/pull/15420) by [@H4vC](https://github.com/H4vC))
- Fixed a split transcript block fingerprinting measured rows instead of the bytes committed to scrollback, which could duplicate a SIXEL image prefix once its pending encode landed ([#15420](https://github.com/Linxira-OS/linxira-zeta/pull/15420) by [@H4vC](https://github.com/H4vC))
- Fixed a transcript block straddling the top of the screen losing its off-screen rows when the inline-image limit demoted its images to text in the same frame; those rows now reach scrollback as text
- Fixed the `snapcompact.shape` settings preview labelling variants `5x8-sent` and repeating the first variant's sample when the frame edge differs from the variant table (Claude and GPT on Cursor; `auto` on high-resolution Claude) ([#15448](https://github.com/Linxira-OS/linxira-zeta/pull/15448) by [@will-bogusz](https://github.com/will-bogusz))
- The model browser shows the price a model is billed at now, not the one current when its row was loaded: DeepSeek V4 Pro shows its $0.30 / $1.20 card in effect since 2026-09-14 instead of $1.32 / $3.96, and Gemini 4 Argon switches to $4 / $20 on 2026-12-01 ([#15620](https://github.com/Linxira-OS/linxira-zeta/pull/15620) by [@eggpeat](https://github.com/eggpeat))
- Clicking Copy answer in the `/btw` history (and Copy raw in the raw SSE viewer) on native terminals copies the answer instead of the button's label ([#15547](https://github.com/Linxira-OS/linxira-zeta/pull/15547) by [@H4vC](https://github.com/H4vC))
- Fixed image previews inside tmux showing as `SIXEL IMAGE (WxH)` placeholder text when the outer terminal lacks SIXEL; SIXEL is now enabled from tmux's DA1 reply only when tmux's terminal description for the attached client has `Sxl` ([#15513](https://github.com/Linxira-OS/linxira-zeta/issues/15513))
- Fixed transcript images not opening their file: image placeholders and native image nodes now link to the source file or a stored copy ([#15872](https://github.com/Linxira-OS/linxira-zeta/pull/15872) by [@H4vC](https://github.com/H4vC))
- A collapsing live block no longer leaves its slack as a band of blank rows between the retired history and the live rows: the slack falls below the transcript, so a streamed reply stays contiguous and the input keeps the bottom row ([#15499](https://github.com/Linxira-OS/linxira-zeta/pull/15499) by [@iacore](https://github.com/iacore))
- Fixed width-aware text on native (TSP) terminals truncating content two columns early ([#15806](https://github.com/Linxira-OS/linxira-zeta/pull/15806) by [@yuzu-octopus](https://github.com/yuzu-octopus))
- Fixed Tab/right-arrow completion silently dismissing a selected `@"quoted path"` file suggestion when the path contains spaces ([#15698](https://github.com/Linxira-OS/linxira-zeta/pull/15698) by [@drawde-nadroj](https://github.com/drawde-nadroj))
- Bracketed pastes are now capped by their UTF-8 size, so a large multibyte paste no longer buffers past the byte limit ([#15803](https://github.com/Linxira-OS/linxira-zeta/pull/15803) by [@yuzu-octopus](https://github.com/yuzu-octopus))
- Fixed OSC 66 text-sized spans bypassing truncation when their UTF-16 length was short enough to fit the fast-path guard ([#15802](https://github.com/Linxira-OS/linxira-zeta/pull/15802) by [@yuzu-octopus](https://github.com/yuzu-octopus))
- Updated the `ast_grep` result view's truncated-match note to suggest `skip` pagination instead of the schema's nonexistent `increase limit` flag ([#15532](https://github.com/Linxira-OS/linxira-zeta/issues/15532), [#15543](https://github.com/Linxira-OS/linxira-zeta/pull/15543) by [@peda-cos](https://github.com/peda-cos)).
- Fixed a streaming Edit preview with long wrapped lines growing past its row cap, because its tail was budgeted without the diff gutter its continuation rows hang under ([#15679](https://github.com/Linxira-OS/linxira-zeta/pull/15679))
- Fixed malformed base64 padding being accepted for chat image attachments before native image decoding ([#15765](https://github.com/Linxira-OS/linxira-zeta/pull/15765) by [@anatoli-tsinovoy](https://github.com/anatoli-tsinovoy)).
- Fixed Shift+Enter submitting and Ctrl+Enter inserting a newline in Windows Terminal 1.25–1.27 after closing any fullscreen view such as `/settings`; the terminal dropped omp's keyboard mode on leaving the alternate screen ([microsoft/terminal#20763](https://github.com/microsoft/terminal/issues/20763)), so omp now re-applies it ([#15868](https://github.com/Linxira-OS/linxira-zeta/pull/15868) by [@H4vC](https://github.com/H4vC)).
- Long lines in native (Tern) `read`, `write`, and code-cell source now wrap instead of scrolling each block sideways ([#15823](https://github.com/Linxira-OS/linxira-zeta/issues/15823)).
- Fixed long text pastes taking seconds to land in terminals that deliver a paste one key at a time, such as JetBrains' terminal on Windows; omp no longer writes to the terminal for every pasted key ([#15757](https://github.com/Linxira-OS/linxira-zeta/issues/15757))
- Fixed Shift+Enter submitting the prompt and Ctrl+Enter inserting a newline in WSL under Windows Terminal 1.24 and earlier, conhost, and other ConPTY hosts without kitty keyboard support; Shift+Enter now inserts a newline and Ctrl+Enter sends a follow-up, as on native Windows.
- Fixed streamed Markdown tables jumping around as each row arrives: the terminal UI fills the row being written in under the existing column widths, and native (TSP) terminals receive each row once its line is complete ([#15856](https://github.com/Linxira-OS/linxira-zeta/pull/15856) by [@H4vC](https://github.com/H4vC)).
- Fixed streamed links and inline math showing raw `[text](url` or LaTeX and then rewrapping the paragraph when they close, in the terminal UI and native (TSP) terminals: they now render in their closed form while they stream ([#15864](https://github.com/Linxira-OS/linxira-zeta/pull/15864) by [@H4vC](https://github.com/H4vC)).
- Paint-only overlays no longer swallow typing intended for the focused input beneath them ([#15793](https://github.com/Linxira-OS/linxira-zeta/issues/15793)).
- SVG fences in CRLF or CR-only assistant Markdown now render as figures instead of source code ([#15663](https://github.com/Linxira-OS/linxira-zeta/issues/15663)).
- Fixed clipboard-image and image-path pastes being dropped while the composer draft is edited beneath an ask or approval dialog ([#15642](https://github.com/Linxira-OS/linxira-zeta/pull/15642) by [@H4vC](https://github.com/H4vC))
- Fixed inline images inside tmux assuming Kitty graphics from the pane's `TERM`; the attached client is identified from tmux's terminal-type reply or its `TERM` (e.g. `xterm-kitty`), and unrecognized clients go to the SIXEL probe ([#15524](https://github.com/Linxira-OS/linxira-zeta/issues/15524)).
- Fixed ```svg fences rendering as their source code instead of a drawing when no theme was installed yet, e.g. in an extension rendering a message that opens with the fence ([#15660](https://github.com/Linxira-OS/linxira-zeta/issues/15660))
- Fixed pastes inside tmux 3.5a and older submitting line by line after another program turned bracketed paste off on the pane; omp now re-enables it on the next render or keypress ([#15596](https://github.com/Linxira-OS/linxira-zeta/issues/15596))
- Fixed assistant replies containing a table (on image-capable terminals with table charts on) publishing still-streaming rows to native scrollback, which froze the block's append-only retirement and could leave overwritten reply rows in scrollback ([#15693](https://github.com/Linxira-OS/linxira-zeta/issues/15693))
- Fixed streamed thinking publishing a line to native scrollback just before a code fence or `<!-- -->` sentinel split across deltas rewrote it with the prose-fold ellipsis ([#15693](https://github.com/Linxira-OS/linxira-zeta/issues/15693))
- Fixed streamed assistant text or thinking containing a tab stopping all later rows of the reply from retiring into native scrollback until the turn ended ([#15693](https://github.com/Linxira-OS/linxira-zeta/issues/15693))
- Fixed wrapped lines in Write, Read, Edit, Todo, Ask and LSP tool cards losing their alignment under line numbers, tree connectors, and option or code rails ([#15677](https://github.com/Linxira-OS/linxira-zeta/issues/15677))
- Fixed SIXEL images leaving their previous raster on screen, drawn again over itself, when the transcript moves them within the viewport ([#15657](https://github.com/Linxira-OS/linxira-zeta/issues/15657))
- Fixed double-clicking an extension switched off in `/extensions` in Tern not switching it back on
- Fixed the queued-messages badge in Tern showing a bare count that read as the first message's number; it now reads `N queued`
- Fixed table charts on TSP terminals to use SVG fences and respect terminal palette
- Fixed table charts in Tern's native view drawing in the other appearance's colors (light labels on a light page) when omp's light/dark detection disagreed with Tern; Tern now colors them in the theme it shows, like the prose around them
- Fixed the /btw history answer being stuck at the bottom while a follow-up is being written: Up/Down and Page Up/Down now scroll the answer without leaving the draft ([#15902](https://github.com/Linxira-OS/linxira-zeta/pull/15902) by [@H4vC](https://github.com/H4vC))
- Fixed macOS editor spelling assistance hanging silently when the spelling service stops responding; it now reports and disables itself instead ([#12084](https://github.com/Linxira-OS/linxira-zeta/issues/12084), [#14341](https://github.com/Linxira-OS/linxira-zeta/pull/14341) by [@F0Rextasy](https://github.com/F0Rextasy))
- Fixed a chip toggled in a multi-select setting's open submenu leaving its row and its tab's changed badge showing the old selection until the submenu was closed ([#14444](https://github.com/Linxira-OS/linxira-zeta/pull/14444) by [@F0Rextasy](https://github.com/F0Rextasy))
- Fixed `@` file autocomplete freezing when the project contains a symlink into a very large directory tree; the fuzzy walk now stops after 1.5 s and the popup falls back to the immediate-directory listing ([#12317](https://github.com/Linxira-OS/linxira-zeta/issues/12317), [#14330](https://github.com/Linxira-OS/linxira-zeta/pull/14330) by [@F0Rextasy](https://github.com/F0Rextasy))
- Fixed omp in a Tern pane showing the classic CLI when a shell rc, dev shell or `.env` set `TERM` to a `screen*`/`tmux*` value with no multiplexer running; only a real tmux/screen/zellij/herdr/cmux/wmux session now keeps Tern's native view off
- omp inside devenv 2.x's reloading `devenv shell` now starts on the classic renderer instead of opening Tern's native view and abandoning it: devenv's terminal layer drops Tern's protocol, so the native view needs `devenv shell --no-reload`. The debug log now records why a Tern pane stays on the classic renderer
- Fixed large terminal paints on Windows being split mid-row, which let other output land inside a row; writes are now cut at row boundaries ([#14187](https://github.com/Linxira-OS/linxira-zeta/pull/14187) by [@mateusant13](https://github.com/mateusant13))
- Fixed `TUI.addStartListener()` hooks added after `start()` never running until the next stop/start cycle; a hook added to a running TUI now runs at once ([#15369](https://github.com/Linxira-OS/linxira-zeta/pull/15369) by [@LoneExile](https://github.com/LoneExile))
- Fixed the git viewer advertising stage, discard, select and commit keys while showing a clean tree's HEAD commit, where none of them do anything; the footer and sidebar now describe the commit view ([#14347](https://github.com/Linxira-OS/linxira-zeta/issues/14347), [#14480](https://github.com/Linxira-OS/linxira-zeta/pull/14480) by [@F0Rextasy](https://github.com/F0Rextasy))
- Fixed the status line `pr` segment keeping the previous branch's PR after switching to the default branch, a detached HEAD, or a branch without a PR ([#15455](https://github.com/Linxira-OS/linxira-zeta/pull/15455) by [@ravshansbox](https://github.com/ravshansbox))
- Fixed the status-line footer total leaving out task subagent spend; it now reads the session's cumulative usage, the same source the interactive status line uses ([#14393](https://github.com/Linxira-OS/linxira-zeta/pull/14393) by [@F0Rextasy](https://github.com/F0Rextasy))
- Fixed transcript rows disappearing from scrollback or reappearing out of order when bottom chrome stays taller after a turn, self-clearing HUDs close, or the composer shape changes ([#15820](https://github.com/Linxira-OS/linxira-zeta/pull/15820) by [@emmahyde](https://github.com/emmahyde))
- Fixed a streamed Markdown list keeping every item out of native scrollback until the turn ended, so rows that scrolled off screen were unreachable mid-stream; items in front of the newest one now retire as soon as it begins ([#13676](https://github.com/Linxira-OS/linxira-zeta/issues/13676), [#15993](https://github.com/Linxira-OS/linxira-zeta/pull/15993) by [@shgew](https://github.com/shgew))
- Fixed SIXEL charts and SVG figures being resampled before display, which softened their text, on terminals whose cell height is not a multiple of 6 such as Windows Terminal ([#16007](https://github.com/Linxira-OS/linxira-zeta/issues/16007))
- Fixed sessions run inside tmux silently falling back to the terminal's true-color profile when the client terminal-type probe answered slowly on a loaded machine ([#16020](https://github.com/Linxira-OS/linxira-zeta/pull/16020) by [@CharleoYang](https://github.com/CharleoYang))
- Fixed the `read` result notice printing the absolute resolved path, so a file under the home directory reads `Resolved path: ~/notes.txt` instead of `/home/you/notes.txt` ([#16055](https://github.com/Linxira-OS/linxira-zeta/pull/16055) by [@adi-IL](https://github.com/adi-IL)).
- Fixed grep/read previews and other tool cards passing raw escape sequences from file contents to the terminal, which could switch it to the alternate screen with mouse reporting on, live and again on every resume ([#15963](https://github.com/Linxira-OS/linxira-zeta/issues/15963))
- Fixed a final status-line render after shutdown scheduling another usage refresh ([#15845](https://github.com/Linxira-OS/linxira-zeta/issues/15845)).
- Fixed Ctrl+O on LSP status and other plain LSP responses still clipping every row at 80 columns; expanded rows now wrap to show the full text ([#15824](https://github.com/Linxira-OS/linxira-zeta/issues/15824))
- Fixed Ctrl+O leaving long rows clipped in expanded LSP, debug, MCP, web search fallback, yield, task and custom-tool results; expanded rows now wrap to show the full text, expanded LSP references list every location, and the LSP expand hint no longer appears when nothing is hidden ([#15824](https://github.com/Linxira-OS/linxira-zeta/issues/15824))
- Fixed jagged text and disappearing translucent details in SIXEL images, including re-encoding when the terminal reports a changed background color ([#15891](https://github.com/Linxira-OS/linxira-zeta/pull/15891) by [@Bouska](https://github.com/Bouska)).
- Fixed stale SIXEL backgrounds after terminal restarts, native appearance changes, and failed TSP handshakes, including background changes during the handshake, fixed themes, missing or invalid startup themes, or identical light/dark mappings ([#15891](https://github.com/Linxira-OS/linxira-zeta/pull/15891) by [@Bouska](https://github.com/Bouska)).

### Added

- Added the `app.ask.hide` keybinding (default `Alt+H`) and Hide/Show actions on `AskDialogComponent`, which collapse the dialog to a single line while its question stays pending ([#15400](https://github.com/Linxira-OS/linxira-zeta/pull/15400) by [@H4vC](https://github.com/H4vC))
- Added opt-in `/tree` branch navigation across visible branches and nested fork depths; bind `app.tree.previousBranch` / `app.tree.nextBranch` (e.g. to `Shift+Left` / `Shift+Right`) in `keybindings.yml` ([#12623](https://github.com/Linxira-OS/linxira-zeta/pull/12623) by [@azain47](https://github.com/azain47)).
- Added `ApprovalDialogComponent` and the `app.approval.approve` keybinding (default `Ctrl+Enter`, `Ctrl+Q`) ([#15548](https://github.com/Linxira-OS/linxira-zeta/pull/15548) by [@H4vC](https://github.com/H4vC))
- Plan review overlay can take a remote answer: it shows the remotely chosen execution tier and locks further input like a terminal approval ([#15552](https://github.com/Linxira-OS/linxira-zeta/pull/15552) by [@Shadorain](https://github.com/Shadorain))
- Added a tree layout to the background jobs sheet: subagents' jobs nest under the task job that runs them, busiest branches first, and Cancel appears only on the viewing agent's own jobs ([#15854](https://github.com/Linxira-OS/linxira-zeta/pull/15854) by [@H4vC](https://github.com/H4vC))
- Added native composer microphone controls with visible starting, recording and transcription states; a start still loading its model can be cancelled, and Enter and Send wait while dictation is recording or transcribing into the draft ([#15759](https://github.com/Linxira-OS/linxira-zeta/pull/15759) by [@daaximus](https://github.com/daaximus)).
- `ApprovalDialogComponent` takes a `draft` option that routes typing to the composer beneath it, so a message can be written while a tool call waits ([#15642](https://github.com/Linxira-OS/linxira-zeta/pull/15642) by [@H4vC](https://github.com/H4vC))
- `ApprovalDialogComponent` takes a `fullPrompt` option that the expand key (`app.tools.expand`) or a Details button swaps in for the summarized prompt; it replaces `wrapDetails` ([#15642](https://github.com/Linxira-OS/linxira-zeta/pull/15642) by [@H4vC](https://github.com/H4vC))
- Added selection-only session and model picker actions for `/seance`, so choosing a source or model leaves the active session and model unchanged ([#15036](https://github.com/Linxira-OS/linxira-zeta/pull/15036) by [@anatoli-tsinovoy](https://github.com/anatoli-tsinovoy))
- Added `pi.showProfile` to `StatusLineSegmentOptions`: `false` keeps the `pi` segment's bare glyph under a named profile, in the rendered bar and in `describe` ([#16063](https://github.com/Linxira-OS/linxira-zeta/pull/16063) by [@shgew](https://github.com/shgew))

### Removed

- Removed `Composer.pinInputToBottom()`; the composer keeps the input on the bottom row by itself ([#15405](https://github.com/Linxira-OS/linxira-zeta/pull/15405) by [@H4vC](https://github.com/H4vC))
- Removed the unused `app.tree.foldOrUp` / `app.tree.unfoldOrDown` keybinding ids, which no longer did anything.
- Added `parksAsBackground(toolName, details)`, `asyncJobState(details)`, `isSettledJobFrame(details)` and `settleWithJobFrame(component, frame, toolCallId)` (`chat/tool-execution`): whether a returned call's card stays live for its background job's frames (`task` always; `bash` and `eval` under native rendering), the job state a frame reports, and settling the card with the job's last frame (a cancelled job keeps its output and seals as cancelled)
- `BashToolDetails.async.state` and `EvalToolDetails.async.state` gain `cancelled` for a job killed before it finished
- Removed `tools/eval-format/code-mode-declarations` (`generateCodeModeDeclarations`), which only served Codex Code Mode.

## [1.2.1] - 2026-10-13

- The welcome box now resolves its labels, the `Tip:` label, the `[NEW]` tag, and every tip body through the host `tuiText` catalogue (`welcome*` and `tipN` keys, where `tipN` maps to `tips.txt` line N). The inline English stays as the permanent fallback, so rendering without a registered source is unchanged; a registered source localises the box and re-renders on a live language switch.
- Welcome banner restored to the upstream logo lockup: the ζ block mark sits beside a half-block `Zeta` wordmark with the version under it and the session tip below, replacing the two-column card. Model/provider labels, LSP servers and recent sessions are no longer rendered (the same removal upstream shipped in `1fb10d29bc1`), and the setup splash now reuses a cached water field, cell grid and per-frame gradient escapes with a skip hint that follows the live symbol preset.

## [1.2.0] - 2026-10-12

- Added cache-release hooks for TUI components and tool cards, allowing extensions to discard derived render data without rebuilding content ([#13632](https://github.com/Linxira-OS/linxira-zeta/pull/13632) by [@iliaal](https://github.com/iliaal)).

## [1.1.26] - 2026-10-03

- 版本线推进至 1.1.26；本版无独立用户可见变化。

## [1.1.25] - 2026-10-03

- Hyperlinks (OSC 8) are now emitted when running inside Zetawork workbench panes: the `ZETA_WORKBENCH=1` probe unlocks `fileHyperlink` output, so file links stay clickable and titles update live in the workbench's embedded terminals.

## [1.1.24] - 2026-10-03

- 语义角色清扫补全（omp._→zeta._，106 文件）；agent-hub 空态提示还原 `omp-dev`；notifications OSC 99 对齐 zeta app id。

## [1.1.19] - 2026-09-22

- 版本线推进;本版无独立用户可见变化。

## [1.1.18] - 2026-09-22

- 新增宿主可注入文本层:`setTuiTextSource` / `tuiText` / `tuiTextFmt`——内联英文为永久 fallback,宿主(coding-agent)注入活翻译代理,面板文本随 `/language` 即时切换;pi-tui 独立使用零依赖。

## [1.1.16] - 2026-09-19

- 上游 v18.2.5 同步:每击键/每帧渲染浪费削减、billing 摘要重构、stream 状态分段、paint-listener 通知管线。
- 主题、覆盖层、chat、工具渲染器与 apps 组件自 coding-agent 迁入本包(模块迁移)。

## [0.45.6] - 2026-01-13

### Added

- `OverlayOptions` API for overlay positioning and sizing with CSS-like values: `width`, `maxHeight`, `row`, `col` accept numbers (absolute) or percentage strings (e.g., `"50%"`). Also supports `minWidth`, `anchor`, `offsetX`, `offsetY`, `margin`. ([#667](https://github.com/badlogic/pi-mono/pull/667) by [@nicobailon](https://github.com/nicobailon))

### Fixed

- Overlay compositing crash when rendered lines exceed terminal width due to complex ANSI/OSC sequences (e.g., hyperlinks in subagent output) ([#667](https://github.com/badlogic/pi-mono/pull/667) by [@nicobailon](https://github.com/nicobailon))

## [0.31.1] - 2026-01-02

Older entries are archived in [packages/tui/CHANGELOG.md@fa14205f838f](https://github.com/Linxira-OS/linxira-zeta/blob/fa14205f838f282fcea048c64fca74026789a492/packages/tui/CHANGELOG.md).

- Added `@linxiraos/pi-tui`, a terminal UI with a unified Terminal Surface Protocol node tree, native and terminal rendering, reactive signals, compiler-free JSX, role-based painters and widgets, terminal input and capability support, multiplexer and image handling, resize policies, notifications, Markdown and text utilities, themes, and terminal testing utilities.
- Added checkout event support to TSP connections and hosts.
- Added `label` to editor terminal decoration ranges: replacement text drawn in place of a range on rows where it fits and the caret is outside it.

Older entries are archived in [packages/tui/CHANGELOG.md@89ad0a77d575](https://github.com/Linxira-OS/linxira-zeta/blob/89ad0a77d575f01398d3c0a57bc3a22111bef36a/packages/tui/CHANGELOG.md).

- Fixed ED3-risk unknown-viewport renders repainting offscreen structural edits over stale native scrollback, which could duplicate or shift rows when async blocks collapsed or middle rows were deleted.
- Fixed ED3-risk foreground streams committing mutable live-region rows into native scrollback, which could leave a stale `pending` tool box above the `running` box after the preview re-rendered.
- Fixed TUI shutdown leaving paint-time terminal state and Kitty image data behind by restoring synchronized-output/autowrap modes and purging all transmitted Kitty image ids on stop.
- Fixed stdin buffering splitting surrogate-pair text into UTF-16 halves and reduced timing sensitivity for incomplete escape sequences.
- Fixed terminal content not reflowing after a resize on terminals using DEC 2048 in-band resize (kitty/Ghostty/iTerm2/WezTerm). `ProcessTerminal.columns`/`rows` returned the last cached in-band report even after the OS already knew the new size, so a SIGWINCH whose in-band report was dropped or malformed (split past the stdin flush window, `:`-subparameter fields) re-rendered the whole transcript at the stale width. OS resize events now reconcile cached in-band geometry against the live `process.stdout` dimensions, dropping a stale cached value so the next render uses the true size; a valid in-band report still re-seeds pixel sizing.
- Fixed focus-changing in-place menus leaving stale Working/menu rows and parking the hardware cursor in the old menu viewport on terminals without a scroll-position oracle.
- Fixed redundant terminal cursor updates so repeated renders that do not change the cursor row, column, or visibility no longer emit ANSI move/hide sequences
- Fixed repeated cursor updates during no-op re-renders by reusing the last known cursor state, preventing unnecessary cursor position changes and hide/show sequences
- Fixed the kitty keyboard progressive-enhancement probe to honor the `CSI ? <flags> u` reply even when the terminal answers the DA1 sentinel first. Previously the kitty reply was discarded once the DA1-driven `modifyOtherKeys` fallback engaged, so terminals like Superset/xterm-on-Electron stayed on the fallback and delivered Shift+Enter as a bare `\r` ([#2042](https://github.com/Linxira-OS/linxira-zeta/issues/2042)).
- Bounded TUI line fitting for oversized raw rows so ANSI-heavy subagent output and zero-width-heavy text cannot grow render buffers independently of the viewport or hide visible suffix text ([#2045](https://github.com/Linxira-OS/linxira-zeta/issues/2045)).
- Fixed tmux offscreen-shrink frames to skip repainting when the visible tail is unchanged, avoiding intermittent blank/refresh flashes in pane terminals ([#2046](https://github.com/Linxira-OS/linxira-zeta/issues/2046)).
- Fixed Windows ConPTY hosts (Windows Terminal, Tabby, Hyper, VS Code) parking the viewport at the top of a full paint after a `/resume` or any long-session repaint. `ProcessTerminal#safeWrite` now splits oversized writes into ≤ 8 KiB pieces at line boundaries on `win32` and inside WSL (where stdout still crosses ConPTY at the `wslhost` boundary) so each underlying `WriteFile` stays below the ~32 KiB threshold where ConPTY stops tracking the cursor; the data was always delivered, but the host UI's scroll position would not follow until any focus event forced a re-query. ([#2034](https://github.com/Linxira-OS/linxira-zeta/issues/2034))

Older entries are archived in [packages/tui/CHANGELOG.md@bdbb5c920f69](https://github.com/Linxira-OS/linxira-zeta/blob/bdbb5c920f693caff287c50996c116e42e37992b/packages/tui/CHANGELOG.md).

### Fixed

- Fixed TUI renders repeatedly clearing terminal scrollback after content filled the viewport. Unknown viewport probes no longer let foreground-streaming offscreen growth take the destructive `historyRebuild` path on every frame; newly appended tail rows stay reachable while stale history waits for a safe checkpoint. ([#2154](https://github.com/Linxira-OS/linxira-zeta/issues/2154))

Older entries are archived in [packages/tui/CHANGELOG.md@7049d1b1afeb](https://github.com/Linxira-OS/linxira-zeta/blob/7049d1b1afeb8e421e7f9fba5c1dcebd7c382232/packages/tui/CHANGELOG.md).
