# 0205. Terminal layouts: Tiled, Sidebar, Studio

- **Status:** Accepted
- **Date:** 2026-12-25
- **Deciders:** Zeta owner (approved the layout specification on 2026-12-25: "开始")
- **Links:** [0186](0186-terminal-1-6-shell-ia-cwd-and-packaging.md), [0196](0196-terminal-owns-session-selector-and-tsp-page-layer.md), [0200](0200-terminal-rail-agent-section.md), [Native shell](../../terminal/mygo-trial/native/shell), [wconfig](../../terminal/pkg/wconfig)

## Context

The native MyGo shell shows terminal tabs only in the top strip and has no
Terminal-owned left rail; the right Agents dock
(`terminal/mygo-trial/native/shell/view.go`) was a stopgap that hosted the
Resume page (`terminal/frontend/zeta-pages/ResumePage.tsx`) on the right edge.
ADR-0200 reserved one left rail with `Terminal` and `Agents` sections and kept
tabs horizontal, but the owner has since clarified that the rail is
layout-dependent and that terminal tabs move between the top strip and the
rail. The TUI's hosted header and session strip are agent chrome, not Terminal
chrome, and must not be duplicated by the shell.

Four different objects exist and must not be conflated:

1. a **workspace** (saved tab set, wavesrv `WorkspaceEntry`);
2. a **terminal tab** (one page in a workspace, wavesrv `TabEntry`);
3. a **Zeta Code agent session** (a conversation read through the Resume read
   model, `zeta.session`);
4. the **host tab/page chrome** (how a terminal tab is represented, not a
   second store).

## Decision

1. **One terminal tab, one chrome at a time.** Tiled represents terminal tabs
   in the top strip; Sidebar and Studio represent them in the left rail. The
   shell never paints both. The Zeta session strip is agent chrome and renders
   only standalone, never hosted.
2. **`window:layout` is the layout setting.** Values are `tiled` (default),
   `sidebar`, `studio`, `floating` (reserved) and `dock` (reserved). Unknown
   values and reserved values normalize to Tiled; reserved modes have no code
   path. The key ships in wconfig (`terminal/pkg/wconfig/settingsconfig.go`,
   `metaconsts.go`, `defaultconfig/settings.json`) and in the native settings
   sheet's General section, where Floating and Dock stay visible-disabled.
3. **Layout matrix.**
   - Tiled: top strip visible, terminal tabs in it, left rail closed by
     default; if opened it shows Workspace and Conversations only.
   - Sidebar: top strip hidden, rail open and structural with Workspace,
     Terminal tabs and Conversations; the active terminal fills the canvas.
   - Studio: top strip hidden, rail open with the same three sections, and the
     active terminal sits on a labelled stage.
   - Floating/Dock: enum only; the effective layout is Tiled.
4. **Left-rail defaults and fallback.** The rail starts closed in the default
   Tiled layout. Switching to Sidebar or Studio opens it; switching back to
   Tiled closes it. Closing the rail in Sidebar or Studio falls back to the
   Tiled chrome so the workspace never loses its terminal tabs. There is no
   splitter or persisted rail width in this slice: 280 px in Tiled/Sidebar,
   320 px in Studio.
5. **Tiled is the existing canvas.** Tiled keeps the current tiled canvas,
   four-way splits and pane tabs. The top strip entries are terminal tab pages
   with no static "Terminal" label; `+` creates a terminal tab.
6. **Sidebar is the terminal sidebar.** Opening Sidebar shows the terminal:
   rail rows activate a tab, each row closes its tab, and the section `+`
   creates a tab. One terminal therefore still has exactly one chrome.
7. **Studio is provisional.** The first slice is structurally distinct:
   left rail (320 px), a larger single-terminal stage with a compact
   "Studio" stage header, no top strip. The right agent dock described in the
   target shape is **deferred** until its host block/page contract is decided;
   it is not faked with a placeholder panel.
8. **The left rail owns conversations.** The Resume `?embed=rail` WebView and
   its discovery (`zetacode pages open resume --print --json`) moved from the
   retired right Agents dock into the rail's Conversations section. The
   loopback-only embed URL and the pages-origin navigation guard are
   unchanged. The right **Agents** dock and its `agentsPaneOpen` state are
   retired; the right widget rail and the Git dock remain.
9. **Host chrome seam.** `nativeTSPFeatures` advertises `host-rail` and
   `host-chrome`. A hosted guest may send
   `q {"q":"host","cmd":"rail.toggle","side":"left"}`, optionally with `open`;
   `tsp.HostOptions.OnHostQuery` delivers it outside the host lock and the
   shell toggles the left rail. Host commands are fire-and-forget: the host
   sends no reply, and unknown commands are ignored. Older hosts that do not
   advertise `host-rail` remain compatible because they ignore the query.
10. **TSP boundary is unchanged.** TSP renders agent content only: transcript,
    composer, status line, agent right panel (`side`), dialogs and agent-owned
    pages. Workspaces, Terminal rails, top tabs and host docks are native.
    There is no left TSP `side` region, and pages cover only the agent surface.

## Consequences

- The layout setting persists through wavesrv like every other setting and
  changes the shell live; a config refresh that keeps the same layout leaves
  the user's rail state alone.
- Profiles that already carry `floating` or `dock` keep their stored value but
  render Tiled; selecting a reserved mode in the UI is not possible.
- The rail is a fixed-width native surface in this slice; drag-to-resize and
  persisted width remain follow-ups, as does the Studio right agent dock.
- The TUI gains a host-owned rail command and a header suppression gate in a
  separate slice; this ADR fixes the native side of that contract.
- One conversation list exists (left rail); the retired right dock does not
  return, so there is no nested-rail problem.
- ADR-0200's "Terminal tabs stay horizontal" and "one rail, two sections"
  decisions are superseded by the matrix above.

## Alternatives

- **Two rails (Terminal nav plus agent sessions).** Rejected: duplicate
  conversation lists and a nested-rail problem.
- **Vertical terminal tabs in both Tiled and Sidebar.** Rejected: Tiled's
  top strip is the established workspace page chrome and the tiled canvas has
  no room cost.
- **Keep the right Agents dock beside the left rail.** Rejected: two
  conversation lists visible at once and the right edge is already the widget
  rail plus Git dock.
- **Implement the Studio right agent dock now.** Deferred: its content
  contract (TSP surface vs Resume page), width and persistence are unresolved;
  a fake panel would be a stub.
- **Reuse `sidebar.toggle` for the Terminal rail.** Rejected: that action
  belongs to the agent's right panel and never targets host chrome.
- **A second layout enum in Electron.** Rejected: Electron later derives
  `app:tabbar` from the same `window:layout` value; floating/dock stay
  disabled.

## Links

- [ADR-0186: Terminal 1.6 shell IA](0186-terminal-1-6-shell-ia-cwd-and-packaging.md)
- [ADR-0196: Terminal owns the session selector and TSP page layer](0196-terminal-owns-session-selector-and-tsp-page-layer.md)
- [ADR-0200: Terminal rail](0200-terminal-rail-agent-section.md)
- [Left rail](../../terminal/mygo-trial/native/shell/left_rail.go)
- [Layout state](../../terminal/mygo-trial/native/shell/layout.go)
- [TSP host query](../../terminal/mygo-trial/native/tsp/host.go)
- [Layout tests](../../terminal/mygo-trial/native/shell/left_rail_test.go)
- [Terminal serve web pages](../../docs/zeta-serve-web.md)
- [MyGo trial README](../../terminal/mygo-trial/README.md)
