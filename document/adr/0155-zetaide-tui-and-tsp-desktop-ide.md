# 0155. zetaide keeps a permanent TUI and converts its desktop surface to TSP

- **Status:** Proposed
- **Date:** 2026-12-17
- **Deciders:** Zeta owner (direction recorded 2026-12-17; implementation route to settle with the TSP conversion evidence)
- **Links:** [ADR-0117](0117-agent-and-ide-entry-points.md), [ADR-0120](0120-agent-foreground-ide-handoff.md), [ADR-0133](0133-capability-inventory-and-tui-parity.md), [ADR-0124](0124-terminal-1-5-25-mygo-host.md), [roadmap](../roadmap.md)

## Context

`zetaide` is currently a vendored TermIDE TUI (`termide/`, ratatui + crossterm)
with its own project layout, editor, LSP, Git and ACP Agent sidebar. It is also
the `$EDITOR` entry and the foreground IDE target of the Agent's `/ide` and
`/markdown` commands ([ADR-0117](0117-agent-and-ide-entry-points.md),
[ADR-0120](0120-agent-foreground-ide-handoff.md)). That TUI is the usable
editor on servers and over SSH, where a GPU/desktop renderer cannot run and is
stronger than Vim for remote maintenance; it must remain.

The owner wants the next batch to convert the zetaide TUI UI to TSP so the
desktop IDE can be rendered inside Zeta Terminal, with Obsidian-style live
Markdown editing (markup rendered in place while typing, not a source/preview
split). TSP is a protocol plus a host renderer; it does not currently have a
live Markdown editor. Current host `doc` renders Markdown and edits raw source
in a textarea on double-click; `editor` is a controlled text/code editor; `tree`
leaves are not selectable; and the host has no terminal emulator.

Zeta Terminal stays on the MyGo Go host ([ADR-0124](0124-terminal-1-5-25-mygo-host.md)).
The external SDK fork `/c/Users/ETPau/Documents/GITHUB/TSP-sdk` has four SDK
implementations (Go, Python, Rust, TypeScript). Its local `main` is at
`8897481` (full merge `8a9fc07` of upstream SDK reference `1744b93` on
2026-12-17 plus de-branding, including upstream `plugins/`). The sync retains
fork names and Zeta transport changes. That upstream commit updates semantics unevenly:
Go gets picker anchor/search/modal, `AtCaretQuery`, `AnchorComposer` and image
children; all four languages get `diff.stream`; TypeScript gets `tool.expired`;
four-language parity for the partial semantics remains to complete.

Candidate future renderer GPUI `0.3.0` / GPUI Kit `1.0.0` is recorded, but it
is not the next batch. The owner has dropped vendor benchmark measurement as
a gate; this batch is judged by semantic parity and working TSP conversion.

## Decision

1. Keep `zetaide` TUI as a permanent, first-class surface and the default
   `zetaide` entry for SSH, servers, headless use, `$EDITOR`, and Agent
   foreground handoff. No TSP conversion may gate or degrade the TUI build.
2. Build one shared Rust IDE core for workspace, buffers, LSP, Git,
   ACP/Agent, settings and sessions. TUI and desktop renderers consume this
   core; business logic is not forked between renderers.
3. **Next batch:** convert the zetaide TUI UI into TSP surfaces rendered in Zeta
   Terminal. The TSP host and the four-language TSP SDK fork must carry the
   required semantics together; a semantic change is only done when Go,
   Python, Rust and TypeScript SDKs expose the same wire semantics and tests.
4. Make **Obsidian-style live Markdown editing** a first-class TSP/IDE
   requirement: inline markup renders while editing, with source mode still
   available, instead of a source/preview split.
5. Keep Terminal on MyGo. Do not migrate Terminal to GPUI and do not move
   zetaide into Go. Pin MyGo at `v1.0.0-beta.13`; every `zeta-terminal` release
   checks for a newer compatible MyGo upstream release before tagging.
6. Record GPUI `0.3.0` and GPUI Kit `1.0.0` only as a future/optional candidate.
   No GPUI dependency or GPUI-WASM path is required by this batch; no MyGo
   benchmark measurement is a gate.
7. Naming: the product protocol is **Terminal Surface Protocol (TSP)**, not
   upstream vendor/product naming. TSP-sdk docs, code, tests, plugins and Zeta
   TSP-facing docs use TSP/Terminal naming; upstream organization and product
   names stay only where legally required (`LICENSE` copyright notice) or
   frozen external contract strings require them.

**Open points (settle before promotion):**

- Complete the upstream semantics in all four languages where upstream only
  changed one; the full `1744b93` merge is done in TSP-sdk `main`
  (`8a9fc07`, README `dba626e`), preserving fork names and
  `zeta-input`/ConPTY/chunking/range semantics.
- Define the TSP live Markdown contract (document editing mode, caret/selection,
  change/editing events, source toggle, comments/jump/streaming) and implement
  it in the host, wire types and all four SDKs together.
- Add selectable tree leaves/open events, and align host-supported `editor`,
  `code`, `diff`, `doc` props/events across all four SDKs and the host.
- Decide how the IDE terminal panel is hosted (native terminal block/pane or a
  separate surface; TSP currently has no PTY emulator).
- Define project claim/lease sharing between TUI and TSP renderers.

## Consequences

- The next batch is a TUI→TSP conversion plus SDK/host contract work; TUI stays
  intact as the server and fallback path.
- TSP-sdk sync and new protocol semantics require four-language changes and
  tests; single-language partial implementations are not accepted.
- No benchmark matrix is required for this batch; validation is functional
  parity, host/renderer behavior and TUI regression.
- GPUI work is deferred; the pinned versions remain recorded only as a future
  option if the TSP surface cannot meet an IDE requirement.
- Vendored `termide/` stays a clean upstream snapshot; Zeta-owned TSP/desktop
  code lives outside it.

## Alternatives

- **GPUI-WASM / native GPUI first**: deferred. It adds a pre-1.0 renderer and
  backend bridge before the TSP semantics/live Markdown contract exists, and
  does not match the owner's current TSP conversion priority.
- **TSP-native components only (no GPUI)**: selected for this batch; revisit
  GPUI only if native/TSP surface gaps require it.
- **Standalone GPUI desktop IDE only**: does not satisfy TSP-in-Terminal and
  leaves browser users on another UI; deferred.
- **Rewrite Terminal in GPUI or zetaide in Go/MyGo**: rejected; discards
  shipped MyGo P1 / 1.5.27 work or TermIDE's Rust core.
- **Do nothing**: keeps TUI only, with no desktop IDE or live Markdown surface.

## Links

- [TSP-sdk fork](https://github.com/Linxira-OS/TSP-sdk)
- [Terminal TSP host](../../terminal/frontend/app/view/term/tsp/)
- [TermIDE vendoring and provenance](../../termide/VENDOR.md)
- [GPUI standalone announcement](https://zed.dev/blog/gpui-own-repository)
- [GPUI repository](https://github.com/zed-industries/gpui)
- [GPUI Kit repository](https://github.com/longbridge/gpui-kit)
