# 0155. zetaide keeps a permanent TUI and hosts its HTML desktop IDE in Zeta Terminal

- **Status:** Accepted
- **Date:** 2026-12-17
- **Deciders:** Zeta owner (direction recorded 2026-12-17)
- **Links:** [ADR-0117](0117-agent-and-ide-entry-points.md), [ADR-0120](0120-agent-foreground-ide-handoff.md), [ADR-0124](0124-terminal-1-5-25-mygo-host.md), [ADR-0133](0133-capability-inventory-and-tui-parity.md), [roadmap](../roadmap.md), [TSP acceptance](../tsp-acceptance.md)

## Context

`zetaide` is currently a vendored TermIDE TUI (`termide/`, ratatui + crossterm)
with its own project layout, editor, LSP, Git and ACP Agent sidebar. It is also
the `$EDITOR` entry and the foreground IDE target of the Agent's `/ide` and
`/markdown` commands ([ADR-0117](0117-agent-and-ide-entry-points.md),
[ADR-0120](0120-agent-foreground-ide-handoff.md)). That TUI is the usable
editor on servers and over SSH, where a GPU/desktop renderer cannot run and it is
stronger than Vim for remote maintenance; it must remain.

The earlier draft of this ADR proposed converting the zetaide TUI panels into
TSP `tree` / `editor` / `doc` / `picker` nodes and adding live Markdown editing
to the TSP host. The owner changed that direction on 2026-12-17: **TSP does not
render the desktop IDE's interfaces.** A desktop IDE is an HTML application; TSP
is only the page container/transport and lifecycle owner inside Zeta Terminal.

The pieces already present are:

- TSP has a `web` kind in the wire and the Terminal host renders it as a
  sandboxed `<iframe>` (`http(s)`/`file:` URLs; passive until clicked; Escape
  leaves; an idle page can be replaced by a still). Its current sandbox is
  `allow-scripts allow-forms allow-popups`.
- Zeta Terminal's MyGo host has native WebView tabs/pages (WebView2 / WebKitGTK)
  for web blocks, which can mount a local HTML application without the inline
  TSP iframe sandbox.
- TSP has no PTY emulator; a terminal panel must remain a native Terminal
  pane/block.
- The external TSP-sdk fork has four SDK implementations (Go, Python, Rust,
  TypeScript). Its local `main` is at `8897481` (full merge `8a9fc07` of upstream
  reference `1744b93` plus de-branding). That upstream commit updates semantics
  unevenly; four-language parity for those upstream changes remains separate
  work.

## Decision

1. Keep `zetaide` TUI as a permanent, first-class surface and the default
   `zetaide` entry for SSH, servers, headless use, `$EDITOR`, and Agent
   foreground handoff. No desktop IDE work may gate or degrade the TUI build.
2. Build one shared Rust IDE core for workspace, buffers, LSP, Git, ACP/Agent,
   settings and sessions. The TUI and the desktop HTML renderer consume this
   core; business logic is not forked between renderers.
3. **Desktop IDE UI is HTML.** The HTML application owns its layout, file tree,
   editor, live Markdown rendering/editing (Obsidian-style inline rendering),
   pickers, dialogs and settings. TSP does not gain `editor`, `doc`, `tree` or
   live-Markdown display semantics for the IDE, and the TSP host is not required
   to render those interfaces.
4. TSP's role is container/transport only: mount the HTML page as a `web`
   surface or through Terminal's native WebView, and carry URL/title, focus,
   resize, close/reopen and fallback behavior. Any wire field needed for this
   container behavior must land in the TSP host and all four SDKs together;
   no single-language-only TSP semantics.
5. The HTML client talks to the shared Rust IDE core over a local loopback
   HTTP/WebSocket JSON-RPC boundary with an explicit session token. A trusted
   local application mode must not expose arbitrary remote web pages to that
   boundary. The TSP host/WebView owns the mount and focus lifecycle; the core
   owns file/LSP/Git/Agent operations and project claim/lease state so TUI and
   desktop renderers can attach to the same workspace without racing writes or
   duplicating LSP servers.
6. The IDE terminal panel is hosted as a Terminal native terminal pane/block,
   not as a TSP PTY emulator. TUI mode and desktop mode share workspace/session
   identity; Agent `/ide` and preview handoffs may open either renderer.
7. Keep Terminal on MyGo (`v1.0.0-beta.13` at this decision). Do not migrate
   Terminal to GPUI and do not move zetaide into Go. GPUI `0.3.0` / GPUI Kit
   `1.0.0` remain future candidates only; no benchmark measurement is required.

## Open implementation points

- Choose between the TSP `web` surface and Terminal's native WebView tab/pane
  after the host verification spike. The spike must measure local loopback
  access, focus/keyboard/clipboard, resize, close/reopen and reconnect;
  current inline `web` sandbox restrictions are the first risk to check.
- Define the trusted-local origin/token policy if the TSP iframe path is kept;
  untrusted remote pages must not acquire IDE bridge privileges.
- Define the Rust core RPC schema and the TUI/desktop project lease protocol.
- Preserve the existing TSP-sdk upstream `1744b93` four-language parity work;
  only actual wire additions needed by the HTML container join the IDE batch.
- Package a matching standalone `zetaide`/HTML asset path and verify it in
  packaged Linux and Windows Zeta Terminal builds.

## Consequences

- The desktop IDE becomes an HTML/WebView integration problem rather than a
  TSP renderer expansion. TSP host and SDK changes shrink to the container and
  lifecycle surface needed by HTML hosting.
- The vendored `termide/` TUI stays untouched; Zeta-owned desktop IDE code lives
  outside the upstream snapshot.
- TUI and desktop IDE share one Rust core and one project lease; one renderer
  cannot silently corrupt another renderer's buffers or LSP state.
- The existing TSP acceptance matrix (packaged Linux/Windows ANSI and TSP runs,
  open SDK/wire conformance) remains a separate release gate and is not replaced
  by the HTML host spike or hidden smoke tests.
- No benchmark matrix is required for this batch; validation is functional
  parity, host/renderer behavior and TUI regression.

## Alternatives

- **TSP-native IDE components with live Markdown/tree/editor/picker**: rejected
  by the owner's 2026-12-17 direction. It would duplicate HTML UI work in the
  TSP protocol and host, and expand four-language SDK semantics for display
  widgets the terminal does not own.
- **Standalone GPUI desktop IDE**: deferred; it does not satisfy IDE-in-Terminal
  and would add a pre-1.0 renderer and backend bridge before the HTML host
  boundary is validated.
- **Rewrite Terminal in GPUI or zetaide in Go/MyGo**: rejected; it discards
  the shipped MyGo P1 / 1.5.27 work or TermIDE's Rust core.
- **Do nothing**: leaves no desktop IDE surface inside Zeta Terminal.

## Links

- [TSP-sdk fork](https://github.com/Linxira-OS/TSP-sdk)
- [Terminal TSP host](../../terminal/frontend/app/view/term/tsp/)
- [TermIDE vendoring and provenance](../../termide/VENDOR.md)
- [TSP acceptance criteria](../tsp-acceptance.md)
- [GPUI standalone announcement](https://zed.dev/blog/gpui-own-repository)
- [GPUI repository](https://github.com/zed-industries/gpui)
- [GPUI Kit repository](https://github.com/longbridge/gpui-kit)
