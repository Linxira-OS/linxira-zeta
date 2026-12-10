# 0124. Terminal 1.5.25 ships MyGo as the host

- **Status:** Accepted
- **Date:** 2026-12-10
- **Deciders:** Zeta owner
- **Links:** [MyGo trial](0119-mygo-isolated-terminal-host.md), [Terminal product line](0100-terminal-product-line-work-studio-retirement.md), [REQ-204](../requirements-ledger.md)

## Context

The Electron host makes the Windows Terminal payload 868 MB unpacked
(586 MB zip) because it carries Chromium. The MyGo trial (ADR-0119) proved the
existing React/TSP renderer and `wavesrv` bridge on a system WebView: an 18 MB
Go binary, WebView2 on Windows, GTK4 + WebKitGTK 6.0 on Linux, with the
workspace mounting and the WebSocket connecting.

The owner requires 1.5.25 to ship MyGo. The trial deliberately excluded
embedded Chromium browser blocks, streamed file previews, and packaging; the
owner accepts dropping the first two from this release rather than porting them
first.

## Decision

1. **Host.** The MyGo host (`terminal/mygo-trial`, promoted) is the default and
   the only packaged Terminal host in 1.5.25. Electron remains in-tree as the
   rollback reference but is not built, packaged, or published.
2. **Embedded browser.** MyGo cannot place a web view inside a window that
   already shows a page (`NewWebView` requires `WindowOptions.Content`), so
   in-tab browser blocks are not possible without rewriting the shell as native
   UI. 1.5.25 keeps the capability as **managed browser windows**: a web block
   opens a MyGo window owned by Terminal (not the user's browser), and the host
   tracks, focuses and closes it with the block. True in-tab embedding is
   deferred to a native-UI shell.
3. **Browser automation.** Automation stays on external Chromium over CDP
   (`chromium`, `own`, relay, or a CDP endpoint); fingerprint/emulation
   (`emulation.ts`) stays there. WebView2 CDP attach on Windows can return
   later; WebKitGTK has no CDP.
4. **Previews.** Text and Markdown open in zetaide; PDF, Office files and images
   open in the system browser. The in-app rich-preview surface is deferred.
5. **Packaging.** Windows ships NSIS `.exe` plus zip, never MSI. Linux ships a
   zip/tar payload for the pacman package; AppImage is not a 1.5.25 target for
   Linxira. System dependencies: WebView2 (Windows), GTK4 + WebKitGTK 6.0
   (Linux).
6. **Renderer.** The existing React/TSP renderer and the trial's private
   loopback bridge are reused unchanged; no second PTY and no data migration.

## Consequences

- The Windows payload drops from an ~868 MB Electron tree to an ~18 MB host
  plus the frontend, `wavesrv` and the bundled CLI.
- Browser blocks move from an in-tab Chromium view to a managed app window;
  rich previews are an explicit regression in 1.5.25. Automation and
  fingerprinting are unaffected.
- Terminal depends on the OS WebView (evergreen WebView2, WebKitGTK 6.0); a
  missing runtime must fail with an actionable message.
- MyGo is beta software; the Electron tree stays for rollback until a later
  release removes it.
- The updater stays disabled (`ZETA_UPDATER_DISABLED`), as in Electron.

## Alternatives

- **Keep Electron** — rejected by the owner: keeps Chromium in the bundle.
- **Port browser blocks and previews before the cutover** — deferred: it is the
  largest block of work and not required for 1.5.25.
- **Bundle a Chromium sidecar for in-app browsing** — rejected: defeats the
  payload reduction and the system-WebView decision.

## Links

- [MyGo beta.4](https://github.com/egoist/mygo/releases/tag/v1.0.0-beta.4)
- [Trial host](../../terminal/mygo-trial)
- [ADR-0119](0119-mygo-isolated-terminal-host.md)
