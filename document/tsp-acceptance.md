# TSP acceptance criteria

Zeta Terminal is the product host. Release acceptance combines its current-build
matrix with the independent open SDK/wire check. See [ADR-0116](adr/0116-tsp-zeta-host-not-tern-parity.md).

## Zeta Terminal is a TSP host

Use a current packaged Zeta Terminal build and its matching `zetacode` on Linux
and Windows. Set `agent:renderer` to `tsp` and open a new pane for the native run.
Open a separate pane with TUI selected for the ANSI control. The default is TUI
and a renderer change takes effect when opening a new pane.

Pass criteria:

- `zetacode` launched inside a Zeta Terminal pane performs the TSP `hello`
  handshake: `app=zetacode`, negotiated version, kinds and features.
- Transcript, model/status rows, tool cards, diff views, pickers, dialogs and
  the composer render from TSP nodes; no full-screen ANSI repaint path is used
  while the TSP surface is healthy.
- Input, edit/undo/send, key routing, resize, focus changes, credits/acks and
  image/blob frames round-trip without duplicated or lost updates.
- A normal working day — prompt, tool call, approval, plan review, resume,
  settings, session switch — completes inside the product terminal.
- Open the slash picker and click an entry once. Verify a single activation and
  correct focus on return. Check keyboard-only operation, IME and clipboard
  paste, split/narrow layouts and `/language zh` and `/language en`.
- Resize, reconnect and relaunch Terminal. The session identity and saved
  transcript survive, focus returns to the active surface, and the guest can
  continue sending and receiving input.
- A pane without a usable TSP handshake falls back to ANSI. In a healthy TSP
  pane, exercise an unadvertised kind or optional feature and verify that its
  fallback leaves supported controls and input working.

Implementation path: `terminal/frontend/app/view/term/tsp/` (host and renderer),
`packages/tui/src/native/` (guest), `packages/wire/src/tsp.ts` (wire authority).

The local Linux and Windows x64 directory candidates contain Electron
41.10.7, Terminal and `wavesrv` 1.5.20, `wsh`, and standalone `zetacode`
1.5.23. The backend build stamps are `202612080419` on Linux and
`202612080420` on Windows. Both packages were assembled from the current
working tree. The bundled CLI saved and read back a YAML option on both
platforms, preserving comments and Windows CRLF. In private Linux PTY and
Windows ConPTY sessions, both bundled Agents passed ANSI locale switching,
the Chinese slash alias, multiline paste, Todo reopen, session switch and
failed-resume recovery, six-repository Team Git, and interactive settings.
Both reopened historical images and continued the conversation with a local
model fixture. All four packaged desktop runs are pending: Linux ANSI, Linux
TSP, Windows ANSI, and Windows TSP. The Linux smoke probe passed offline
fixture preparation for both renderers using a SQLite copy with its WAL.
Its desktop steps cover startup, shortcut completion, focus return, and
one fixture turn.
Record the build, platform, renderer, observed result, and first failing step
for each matrix run.

In the isolated MyGo trial, hidden Linux WebKitGTK opened the Agent's shortcut
sheet and returned a multiline draft after reconnect, using source-built
`wavesrv` 1.5.20 (`202612072014`) and the 1.5.23 native addon. Hidden Windows
WebView2 exercised reconnect with a PTY fixture. Instrumented Electron opened
the saved terminal block from each stopped trial profile with the same IDs.
On Linux the original block also rendered the saved Agent reply from the
journal. The Windows rollback fixture kept the same block and layout IDs;
its command was the TSP protocol test guest and its profile held no Agent
journal. The native Linux pane took X11 focus and pasted Chinese through the
system clipboard. The Windows desktop run still needs saved Agent recovery
and a follow-up turn in the original journal, plus native pane focus, system
clipboard, IME, and reattachment to the same shell. See [REQ-204](requirements-ledger.md).

## Open SDK and wire conformance

Run this check separately from the product matrix. Both are required for 1.6.0.

The independent TypeScript contract passed six cases at SDK revision
`f678615e2af2a1cf874b18c6ee96894740381d1a`.

- Run `npm test -- --run frontend/app/view/term/tsp/sdk-contract.test.ts`
  from `terminal/` with `TSP_SDK_DIR` pointing to the Zeta SDK's `typescript/`
  directory. Record the SDK revision and the passing cases. Without the SDK
  sources the suite skips; a skip is not conformance evidence.
- Framing/chunking/ack/credits/limits are covered by the fake-host and host
  tests.
- The guest emits valid v1 frames and handles a host that stops acking without
  wedging the session.
- Zeta-specific additions go through the SDK fork first, then
  `packages/wire/src/tsp.ts`, then host/renderer; they are not claimed as Tern
  compatibility.

## Non-goals

- Matching the upstream closed-source Tern terminal's private TSP extensions,
  rendering, layout, styling or interaction tuning.
- Recording real-Tern acceptance evidence as a release requirement.
- Treating ANSI fallback inside Zeta Terminal as the host gate.
- Treating a synthetic host as a substitute for the Zeta Terminal matrix.

The previous “Gate B — zetacode under upstream Tern” is deleted by ADR-0116.
