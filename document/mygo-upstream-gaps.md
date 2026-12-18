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
- `terminal/mygo-trial/native/tsp/` — native TSP host and renderer.

Verification after the last edit: `GOPROXY=off go test ./...` and
`GOPROXY=off go build ./...` in `terminal/mygo-trial` (see final verification
log in the session/REQ-251).

## Contribution policy

- Do not open upstream issues, PRs, or discussions from this list automatically.
- Decide item by item whether to report upstream, send a patch, or keep a local
  workaround.
- Any upstream PR must be authored separately from Zeta-only brand/terminal
  code and must not include Zeta private context.
