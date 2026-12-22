# MyGo upstream gaps and contribution candidates

Status: internal working list. **Not submitted upstream** — no issue, PR, or
discussion is opened without an explicit owner decision.

Context: native Go UI rewrite of Zeta Terminal (ADR-0160). These are concrete
gaps hit while implementing the native shell, the TSP renderer, the terminal
connector and browser automation against pinned MyGo `v1.0.0-beta.13`.

## 1. WebView/Page exposes no automation identity (CDP target id / webContents id)

**Priority:** blocker for embedded-browser agent automation on Windows; partial
blocker on Linux.

What we need: for a `*mygo.WebView` / `*mygo.Page`, a stable public identifier
for the hosted page and, on engines that expose CDP (WebView2), its current CDP
target id (ideally with a configured CDP endpoint rather than a hard-coded
port).

What MyGo `v1.0.0-beta.13` exposes today (`mygo@v1.0.0-beta.13/webview.go`,
`window.go`):

- `WebView.Page()`, `Focus()`, `CapturePage()`, `Destroy()`,
  `SetBackgroundColor()`;
- `Page` controls such as `EvalContext`, `LoadURL`, `Reload`, `GoBack`,
  `OnDidNavigate`, `OnPageTitleUpdated`, `NativeHandle()`, `ProcessID()`;
- no `WebView` id, webContents id, CDP target id, or debugger-attach API.

Why Zeta needs it: the agent browser tool opens internal tabs through
`wsh web tab open --json`. The bridge consumer
(`packages/coding-agent/src/tools/browser/tab-supervisor.ts`,
`parseInternalBrowserTabInfo`) requires both a non-empty `targetid` and a
positive integer `webcontentsid` to attach over CDP and to close the tab
afterwards. `wsh web tab ...` routes to the `electron` WSH route; the native
host now answers `webtabopen/close/activate/list/persist` and `webselector`
itself.

Current workaround in `terminal/mygo-trial/native/browser/manager.go`:

- `webcontentsid`: deterministic FNV-1a handle from `blockid + tabid` (stable
  and positive, but not the engine's real id);
- `targetid`: on Windows, best-effort match against
  `http://127.0.0.1:43155/json/list` by tab URL when
  `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=43155` is set;
- Linux/WebKitGTK: no CDP endpoint, so `targetid` stays empty and embedded
  automation is unavailable; external Chromium/CDP fallback per ADR-0160.

Suggested upstream shape (one option):

- `func (v *WebView) ID() uint64` (or string) and
  `func (p *Page) AutomationTarget(ctx context.Context) (targetID string, webContentsID int, ok bool)`;
- or a first-class `Page.Debugger` helper exposing target info and optionally
  attaching CDP for WebView2;
- configurable CDP port/endpoint on `WebViewOptions` / `PageOptions`, or
  exposing the actual endpoint MyGo configured.

## 2. Linux WebKitGTK automation bridge

**Priority:** product decision / upstream discussion; not fully solvable by a
small patch on our side.

`webselector` can be answered through `Page.EvalContext` on both Windows and
Linux. The agent's CDP attachment (`targetid` → `CDP.connect`) cannot: WebKitGTK
does not expose CDP the way WebView2 does. ADR-0160 keeps the external
Chromium/CDP fallback on Linux until a native WebKit automation bridge is
accepted. If MyGo wants parity, it would need a documented automation surface
(CDP compatibility layer or a supported WebKit inspector/automation endpoint),
or upstream should explicitly document WebKitGTK as non-CDP for this use case.

## 3. API ergonomics encountered (not blockers)

- `ui.DynamicOn[K comparable]` rejects non-comparable values such as
  `tsp.HostSnapshot` (contains maps and slices). The native TSP host uses
  `ui.Dynamic` + a pointer-free injection of the snapshot instead; an upstream
  equality-key variant is not required for us.
- `ui.NewTester` catches elements created outside a view (e.g. our earlier
  `UnsupportedPreview` helper) with a clear panic, which is correct behavior.

## 4. Text composition is observe-only; no per-widget composition callbacks or preedit access

**Priority:** ergonomics / correctness gap for TSP IME composition; a local
workaround exists, but parity with the React renderer needs more upstream
surface.

What MyGo `v1.0.0-beta.13` exposes today:

- `ui.TextInputElement.Composing() bool` and `ui.TextAreaElement.Composing()
  bool` report whether an input method is composing, and are reactive;
- `ui.ObserveInput(fn func(ui.InputEvent))` on an element (or ancestor) delivers
  `ui.InputCompose` events with `InputEvent.Text` (preedit text) and
  `InputEvent.Caret` (rune caret inside the preedit) before the widget applies
  it, and `ui.InputText` for committed text;
- `ui/editor.State.Composing() bool` and
  `ui/editor.State.MarkedRange() (start, end int, ok bool)` (byte range in the
  editor buffer) follow composition, and `ui.Tester.Compose(s, caret)` can
  drive composition in tests.

What is missing:

- No `TextInputElement`/`TextAreaElement`/`editor.State` composition callbacks
  (`OnCompositionStart`/`Update`/`End`) carrying preedit text, preedit caret,
  replaced range, or an atomic commit/cancel. `editor.State.OnInput` explicitly
  excludes IME input: its doc says “Text typed at the carets comes as
  InputText; what an input method composes, commits or replaces, as the
  accents of press and hold, goes to the editor alone”, so observers must infer
  it from `ObserveInput` plus `Composing()`/`MarkedRange()` and the buffer
  version.
- For the editor widget there is no event exposing the preedit string or its
  caret: `MarkedRange()` is only a byte range in a buffer that already contains
  the preedit text, so reconstructing the pre-composition snapshot requires
  slicing the marked bytes out of the buffer and separately capturing the
  caret from `ObserveInput`.
- `ui.InputEvent` for `InputCompose` has no `Replace`/`From`/`To` fields (the
  underlying `platform.SurfaceEvent` does), so a composition replacing a
  selection looks the same as an insertion.
- A real `TextInputClient` commit via `ReplaceText` is observed as a separate
  `InputCompose` with empty `Text` followed by `InputText`, not one atomic end
  event; renderers must keep the pre-composition snapshot to emit one minimal
  `edit`/`change` from it.
- There is no public way to read the preedit insertion point or pre-edit
  selection before composition starts; the native renderer captures the
  widget's live selection in `ObserveInput` before the widget replaces it.

Local handling in `terminal/mygo-trial/native/tsp/`:

- `editormodel.go` ports the React TSP editor reducer (composition snapshots,
  pending host frames, sent history, stale echo rejection, `diffUTF16`) and
  `editormodel_test.go` covers it;
- `render_input.go` wires `ui.ObserveInput` composition events and
  `editor.State.Composing`/`MarkedRange` into the reducer for `input` and
  `editor` views, suppressing preedit emissions and deferring host frames;
- `render_input_model_test.go` has automated `ui.Tester` coverage for input
  and editor preedit suppression, single-edit commits/cancels, deferred host
  frames, stale/matching echoes, resync, and selection preservation. This is
  observation-based behavior, not upstream-provided composition callbacks.

## Evidence and verification

Local implementation and tests:

- `terminal/mygo-trial/native/browser/manager.go`,
  `native/browser/manager_test.go` — tab handles and CDP target matching;
- `terminal/mygo-trial/native/shell/automation.go`,
  `native/shell/shell_test.go` — Electron-era `webtab*`/`webselector` command
  handling;
- `terminal/mygo-trial/native/wavesrv/client.go`,
  `native/wavesrv/client_test.go` — incoming command dispatch and extra
  `electron` route announcement;
- `terminal/mygo-trial/native/tsp/` — native TSP host and renderer, including
  `editormodel.go`/`editormodel_test.go` and `render_input_model_test.go` for
  the editor model and IME/echo wiring.

Verification after the last edit: `GOPROXY=off go test ./...` and
`GOPROXY=off go build ./...` in `terminal/mygo-trial` (see final verification
log in the session/REQ-251). The TSP slice also runs
`GOPROXY=off go test ./native/tsp -count=1`.

## Contribution policy

- Do not open upstream issues, PRs, or discussions from this list automatically.
- Decide item by item whether to report upstream, send a patch, or keep a local
  workaround.
- Any upstream PR must be authored separately from Zeta-only brand/terminal
  code and must not include Zeta private context.

## 5. 1.6.0 native-shell contribution candidates (suggestions, not submitted)

These are upstream suggestions found while building the 1.6.0 shell. They are
separate from Zeta-only branding and product logic; no issue or PR is opened
without owner approval.

1. **Change callbacks for choice controls.** `ui.Select`, `ui.SelectNamed`,
   `ui.Segmented`, `ui.Radio` and `ui.ToggleGroup` bind a signal but expose no
   `OnChange` callback. The welcome language picker currently has to register a
   `ui.Watch` and manage its own persistence; a first-class callback (with old
   and new values) would remove duplicated plumbing and make controlled
   dropdowns easier for every MyGo app.
2. **Pane hover-banner primitive.** Competing terminal shells put a compact
   toolbar at the centre of a hovered pane (close/split/move/menu). MyGo makes
   that buildable with overlays, but an official hover affordance/placement
   pattern would keep hit-testing, focus, and accessibility consistent across
   apps.
3. **File-tree/list with counts and status badges.** Our Files widget and the
   Git dock each rebuilt directory rows, hidden-file toggles, status letters and
   count formatting. A reusable tree/list model with lazy directory expansion,
   per-row badges/counts, multi-select and keyboard navigation would benefit
   terminal, Git, and file-manager apps.
4. **Review/diff components.** A native diff surface (split/unified, word-level
   changes, sticky file cards, expandable hunks, line selection, comments) is a
   recurring pattern in MyGo apps. Even an example implementation plus exported
   helpers for line layout/syntax spans would reduce bespoke rendering code and
   improve accessibility.
5. **Command-palette helper.** A fuzzy command list with shortcut badges,
   sections, disabled/checked commands and focus return is repeated across
   terminal, diff and editor apps. A small `ui.CommandPalette` example/helper
   would let apps share the behaviour instead of each shipping a variant.
6. **Platform keycap/shortcut presentation.** `ui.Shortcut`/`ui.ShortcutText`
   cover text shortcuts well. A stable keycap image/symbol API (Command,
   Windows, Super, Ctrl, Alt, Shift) and a way to render shortcut badges in
   menu rows would make cross-platform menu parity easier; today apps either
   use text or ship private SVG sets.
7. **Document/Markdown surface conventions.** Native apps keep rebuilding
   Markdown/code/image views (our `panels.MarkdownView`, Git diff help, editor
   apps). Upstream examples for sanitized Markdown, code blocks, tables,
   links and image sizing would be useful; arbitrary HTML/JS must never be
   executed in the native surface.
8. **Official showcase entries.** The showcase accepts a PR adding
   `showcase.yaml` entries (`name`, `description`, `url`, `author`, `mode`,
   optional image). Zeta Terminal can apply once a clean screenshot and owner
   approval are available. This is a documentation/community contribution, not
   a code dependency.
