# 0137. Backend-hosted tools never create a local PTY for a missing UI

- **Status:** Accepted
- **Date:** 2026-12-12
- **Deciders:** Zeta owner
- **Links:** [0125](0125-zetacode-host-owns-sessions.md), [0131](0131-owned-backend-and-version-handoff.md), [bash-pty-selection.ts](../../packages/coding-agent/src/tools/bash-pty-selection.ts), [agents.ts](../../packages/coding-agent/src/server/web-gateway/agents.ts)

## Context

Upstream OMP runs in the user's terminal process: a `pty` bash call has a real
custom-view surface and a console to inherit. Backend mode moves the agent loop
to a detached, console-less `serve` process. The gateway UI context still
declared `hasUI: true` so UI-gated tools (AskTool) register, and
`canUseInteractiveBashPty` treated any `ui` object as PTY-capable. The gateway's
`custom()` throws, and the backend then created a ConPTY (`OpenConsole` /
`conhost`) with no surface to draw into; on Windows those console hosts can
flash a Windows Terminal window and steal focus.

The same detached process also spawned replacement `serve` processes during
restart/handoff without `windowsHide`, which can allocate a visible console for
the console program.

## Decision

1. `ExtensionUIContext` carries `supportsCustomView?: boolean`. The web gateway
   sets it to `false`; terminal-backed UIs leave it unset (treated as capable).
2. `canUseInteractiveBashPty` refuses a `pty: true` call when the host declares
   `supportsCustomView: false`, so the bash tool runs in its embedded shell and
   reports `[pty unavailable; ran without]` instead of creating a PTY the host
   cannot show.
3. Every backend-originated console spawn is hidden: the `serve` restart and
   handoff replacements and the gateway's editor/IDE launcher pass
   `windowsHide: true`; gateway `execFile` helpers (git/npm), media probes
   (ffmpeg/ffprobe), vault CLI, and blob uploaders do the same. GUI windows the
   launcher intentionally opens still appear; only the console host is
   suppressed.
4. A named bash service (`bash name=...`) defaults to a PTY only when the
   caller explicitly asks for one or the host can draw a custom view. A
   backend-hosted service therefore runs on pipes instead of a ConPTY with no
   surface, which is the service-path counterpart of the bash `pty` gate.

## 2026-12-14 amendment: hosted embedded-shell externals

The first implementation reused `Sessions::Inherit` for a hosted shell's
embedded bash. That is the upstream standalone-process layout: it expects a
visible terminal. On a detach-spawned Windows backend it let Git, `cmd.exe`,
and Git Bash children attach to a hidden/console-less host; Windows could then
allocate a visible console host for those console programs. PowerShell happened
not to reproduce it, which made the failure look executable-specific.

Backend embedded shells now use the Zeta-owned `Sessions::InheritHidden`
layout (Windows `CREATE_NO_WINDOW` per external, same session layout on Unix).
A real process shell (`Sessions::Inherit`) keeps the visible terminal and PTY
behavior. This is intentionally a Zeta extension over upstream, whose
`Sessions::Inherit` remains the standalone case only.

## Consequences

- Backend `bash pty: true` degrades to the embedded shell; the attached TUI
  shows the unavailable notice instead of a console flash. Backend services
  run on pipes unless they explicitly request a PTY with a local surface.
- Interactive terminal features remain available in the in-process TUI, where a
  real custom view exists.
- The gateway no longer risks creating a PTY whose only output path is an
  unsupported `custom()` call.
- A future gateway that renders custom views can set `supportsCustomView: true`
  and regain PTY support without changing the tool.

## Alternatives

- **Route `custom()` over the gateway wire:** larger contract change; the
  attached TUI and web UI would each need a live PTY renderer and input path.
- **Give the backend a hidden console via native `CreateProcessW`:** would
  require a new `spawnBreakaway` console mode and native tests; the PTY still
  has no UI to draw into.
- **Leave `hasUI` false for the gateway:** rejected; AskTool and select dialogs
  would stop registering.

## Links

- [PTY selection](../../packages/coding-agent/src/tools/bash-pty-selection.ts)
- [Gateway UI context](../../packages/coding-agent/src/server/web-gateway/agents.ts)
- [Serve restart/handoff](../../packages/coding-agent/src/commands/serve.ts)
- [Gateway open launcher](../../packages/coding-agent/src/server/web-gateway/open.ts)
