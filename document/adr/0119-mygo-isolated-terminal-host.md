# 0119. Trial MyGo with the existing Terminal backend and renderer

- **Status:** Accepted
- **Date:** 2026-12-08
- **Deciders:** Zeta development agent (owner delegated reversible local implementation decisions)
- **Links:** [REQ-204](../requirements-ledger.md), [TSP host](0116-tsp-zeta-host-not-tern-parity.md)

## Context

Zeta Terminal owns workspace state, block IDs, terminal byte streams and PTYs in `wavesrv`. Electron injects the `X-AuthKey` header into renderer HTTP and WebSocket requests. A system WebView's ordinary WebSocket API does not have that header-injection facility. The React renderer already consumes TSP from the raw terminal stream, before xterm interprets it.

MyGo's Chinese homepage and development docs do not all describe the same release. The trial uses the official GitHub tag `v1.0.0-beta.4` (`12323e4996822ab48ca39cf56a5913c7936841aa`) and Go 1.27.3 from that revision's `go.mod`. The 1.0 backend targets GTK 4 and WebKitGTK 6.0 on Linux, and WebView2 on Windows. Terminal's existing Go module does not need to change versions for the trial.

## Decision

Keep Electron as the default. An opt-in MyGo process loads the existing React/TSP build and connects to the existing `wavesrv` interfaces. Start with an explicitly isolated profile; do not run two backends on one database or migrate user data. Neither MyGo nor the React view creates a second PTY to display an existing block.

For the trial, put the built frontend and backend routes under one private loopback origin. The bridge exposes only exact renderer HTTP routes and the WebSocket route. The backend key stays in Go, is injected only into requests to the pinned loopback backend endpoints, and is never copied into page data. Require a random per-launch capability and the bridge's own host and origin for backend access. Keep streamed or user-supplied files off the privileged frontend origin. No permission or navigation grant for arbitrary sites.

## Consequences

The trial can initially reuse the tabs, xterm and TSP renderer rather than replace them. Test the existing handoff with the same workspace and saved session IDs; close MyGo before opening Electron with the same isolated data directory. Removing the trial launcher leaves the current Electron build and data format unchanged. A native MyGo terminal can later attach through `Conn`; TSP frames must still be separated from raw output before any VT `Mirror` projection. No AppImage change, default cutover, or release is authorized by this decision.

## Alternatives

A second PTY loses identity and cannot prove reconnect. Giving the backend key to all WebView content widens the trust boundary. Replacing the workspace UI and TSP renderer together prevents isolating host regressions. Use the existing renderer first.

## Links

- [MyGo beta.4](https://github.com/egoist/mygo/releases/tag/v1.0.0-beta.4)
- [MyGo frontend and trust](https://mygo.run/docs/frontend)
- [MyGo terminal `Conn`](https://mygo.run/docs/plugins/terminal)
- [Current frontend preload](../../terminal/emain/preload.ts)
- [Current TSP acceptance](../tsp-acceptance.md)
