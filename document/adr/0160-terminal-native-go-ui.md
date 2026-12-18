# 0160. Zeta Terminal's UI becomes native MyGo; system WebView is limited to web content

- **Status:** Accepted
- **Date:** 2026-12-18
- **Deciders:** Zeta owner (decision recorded 2026-12-18)
- **Links:** [ADR-0116](0116-tsp-zeta-host-not-tern-parity.md), [ADR-0119](0119-mygo-isolated-terminal-host.md), [ADR-0124](0124-terminal-1-5-25-mygo-host.md), [ADR-0155](0155-zetaide-tui-and-tsp-desktop-ide.md), [roadmap](../roadmap.md), [requirements ledger](../requirements-ledger.md)

## Context

Since 1.5.25 Zeta Terminal's MyGo host (P1) has loaded the existing React
application into one full-window system WebView. The React/TSP surface is
therefore still rendered by DOM and CSS inside WebView2 or WebKitGTK; the
native Go UI engine and native terminal seam (`plugins/terminal` + `Conn`)
exist but are not the product shell. The owner observed that keeping TSP in a
WebView prevents the terminal from giving TSP surfaces the same layout,
typography, controls and visual consistency as the native shell.

MyGo `v1.0.0-beta.13` supports `Window.NewWebView` and `ui.WebView` inside a
window showing native UI. The earlier ADR-0124 statement that an in-window
browser is impossible came from the beta.4 trial and no longer holds.

The browser automation boundary is platform-specific: on Windows, WebView2 can
expose CDP through `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`; Linux WebKitGTK has
no CDP. The agent's browser tool currently follows
`ZETA_BROWSER_CDP_URL`, which `TerminalEnvVars` exports unconditionally, and
Electron answers the `webtab*` / `webselector` WSH commands from its main
process. Those Electron-side behaviours must be re-homed when the React host is
retired.

## Decision

1. **Native shell.** Zeta Terminal's product UI is written in Go with MyGo
   native UI (`ui`/`style`): workspace shell, sidebar, tabs, panes, block
   frames, terminal blocks, settings, dialogs, panels and TSP surfaces. The
   React application, `bridge.go` proxy and `preload.js` are retired after the
   native path reaches parity; P1 remains available as a fallback until then.
2. **System WebView boundary.** System WebView (`ui.WebView`) is retained only
   for web content: embedded browser blocks/tabs, TSP `web` nodes, browser
   automation targets, and explicit external-document previews when a native
   renderer is unavailable. All surrounding chrome, layout, controls and
   non-web TSP kinds are native.
3. **TSP is native.** Portal P5 is promoted from conditional to required. The
   TSP v1 host (framing, hello/ack/credits, surface/frame ops, blobs,
   stylesheets, events) and renderer are implemented in Go and render natively.
   The open v1 wire contract and four-language TSP SDK parity remain unchanged;
   Zeta-specific presentation stays within TSP's semantic kinds and native
   tokens. Guest-provided arbitrary HTML/CSS is not a native-rendering promise.
4. **Browser automation.** On Windows, embedded WebView2 pages may be exposed
   through CDP for the agent browser tool; the native host must implement the
   `webtab*` / `webselector` operations that Electron main used to answer. On
   Linux, where WebKitGTK has no CDP, agent automation continues through the
   existing external Chromium/CDP or ABKit WebKit host until a separate native
   WebKit automation bridge is accepted. `ZETA_BROWSER_CDP_URL` is exported only
   when a reachable CDP endpoint actually exists.
5. **Migration shape.** Slice the rewrite into independent Go packages
   (`wavesrv`, `term`, `tsp`, `browser`, `shell`, `panels`) built alongside P1
   behind a native-host switch, then make native the default. The final cutover
   removes the React/TSP WebView shell while keeping workspace IDs, block IDs,
   PTY/PTY reconstruction and persisted data compatible with `wavesrv`.

## Consequences

- Terminal UI, terminal and TSP share one native layout/theme/input tree rather
  than a WebView inside a native window.
- The rewrite is a multi-slice frontend migration of roughly 42k–67k added or
  modified Go lines (plus tests); it is not a local patch.
- The UI host becomes responsible for workspace/WSH integration that previously
  lived in React/Electron main, including browser-tab automation RPCs.
- Linux browser automation does not gain CDP from system WebView; the existing
  external browser path remains until a separate decision.
- TSP guests that rely on arbitrary HTML/CSS styling may lose exact fidelity;
  Zeta owns its TSP output and standardises it on semantic kinds.
- P1 rollback remains until the native path is verified on Linux and Windows.

## Alternatives

- **Keep React/TSP in WebView** — rejected by the owner: TSP cannot match the
  native shell's visual language and leaves a DOM/WebView performance and
  consistency boundary.
- **Rewrite in GPUI or Rune** — rejected: discards the shipped MyGo host and
  existing Go backend/PTY work; remains a future option only if native MyGo
  proves insufficient.
- **Keep Electron for browser automation on every platform** — rejected for the
  native host; the automated browser block moves to the system WebView where
  the platform supports CDP, with an explicit Linux fallback.

## Links

- [MyGo host](../../terminal/mygo-trial)
- [TSP host and renderer](../../terminal/frontend/app/view/term/tsp/)
- [TSP acceptance](../tsp-acceptance.md)
- [MyGo upstream gaps](../mygo-upstream-gaps.md)
- [MyGo native WebView docs](https://mygo.run/docs/ui/web-view)
