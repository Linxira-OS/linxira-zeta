# 0110. Address Zeta Terminal input to the TSP surface

- **Status:** Accepted
- **Date:** 2026-12-02
- **Deciders:** Zeta maintainers
- **Links:** [TSP SDK boundary](0109-tsp-editor-sdk-boundary.md), [TSP host](../../terminal/frontend/app/view/term/tsp/host.ts), [Terminal UI](../../docs/tui.md)

## Context

Zeta Terminal draws TSP controls over a PTY viewport. Moving focus back to the hidden terminal after a click takes input away from the control. On Windows, stock ConPTY can drop OSC replies even inside bracketed paste. An empty bracketed paste in a plain terminal can mean that the guest should read its system clipboard. Zeta Terminal already has the real paste payload at the focused control.

## Decision

Both peers advertise `zeta-input` before using two v1 terminal-to-program events. `key` carries one normalized keyboard sequence in `seq` and addresses a surface by `sf`. `paste` addresses a field by `sf` and `id` and carries explicit, nonempty `text` and optional UTF-16 selection offsets (`cursor` and `anchor`). Clipboard images use the existing local attachment-file transfer. The renderer leaves native editing, selection, and composition with the focused DOM control.

For a local Windows PTY, the host writes the escape bytes of each OSC 877 reply as Win32 Unicode input records. The guest receives the same OSC 877 message in VT input mode. ASCII JSON escapes preserve supplementary characters if the console is in Win32 input mode. Linux and remote PTYs keep standard framing. A transport-only or empty paste on Zeta Terminal never requests the guest's clipboard.

## Consequences

The same input routing applies to conversation surfaces and detached pages. Peers without the feature still speak v1 and receive the compatible terminal key and paste stream. The plain terminal's explicit clipboard shortcut and its legacy image-only paste cue remain available.

## Alternatives

Routing through the hidden terminal's focus couples DOM controls to a second focus owner. A separate socket would change how the program is launched and still need to address the same rendered surfaces.

## Links

- [TSP wire types](../../packages/wire/src/tsp.ts)
- [TSP SDK fork](https://github.com/Linxira-OS/TSP-sdk)
