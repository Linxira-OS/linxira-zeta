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
  handshake: `app=zetacode`, negotiated version, kinds and features. For other
  guests, a valid `hello` is sufficient; `app` is metadata, not an allowlist.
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

## Shell-independent transport: normative cases

These are standard cases, not shell-specific exceptions. They implement
[ADR-0130](adr/0130-tsp-transport-shell-independent.md). TSP is carried by the
guest PTY; the pane shell is a launcher, not a relay. An Agent/TSP block must
launch the guest directly under the PTY with the TSP environment and cwd; it
must not be wrapped as `<shell> -c <guest>`. Shells remain supported for command
blocks, and their startup files must preserve the terminal environment contract.

Nushell is the default shell for our Linxira Linux distribution because it
provides the shell-level visual and functional experience we want there. That is
a distro/default-UX choice, not a TSP dependency and not evidence that other
shells are unsupported. Zeta Terminal may select Nushell on Windows when it is
present, and PowerShell 7 otherwise; neither selection defines TSP.

Each case records: shell path, launch mode (direct spawn or explicit shell),
renderer, `tspFrames`, hello reply, first surface, input round-trip, and first
failing step. A shell-wrapper failure is a launcher/PTY bug, not an unsupported
shell.

| Case | Shell / guest | Required result |
|---|---|---|
| S1 | Nushell + `zetacode` TSP guest | hello, surface, input round-trip; this is the distro default, not a protocol prerequisite |
| S2 | PowerShell 7 + `zetacode` TSP guest | same result; native child output must survive the pane shell |
| S3 | Git Bash + `zetacode` TSP guest | same result |
| S4 | fish or zsh on Linux + `zetacode` TSP guest | same result |
| S5 | Generic TSP fixture with a valid `hello` and a different `app` | host answers hello; `app` is metadata, not an allowlist |
| S6 | Guest that never emits TSP (for example OMP 18.0.3) | ANSI fallback, explicitly not counted as TSP recognition |

2026-12-11 evidence:

- Git Bash + `zetacode` 1.5.23: `tspFrames=true`, hello/surface/input passed.
- Nushell + `zetacode`, direct spawn (`cmd:shell=false`), rebuilt wavesrv:
  `tspFrames=true`, hello/surface/input round-trip passed (`nu 0.116.1`).
- PowerShell 7 + `zetacode`, direct spawn (`cmd:shell=false`), rebuilt wavesrv:
  `tspFrames=true`, hello/surface/input round-trip passed. The earlier failure was
  the `<shell> -c` wrapper path, not the TSP host or PowerShell itself.
- OMP 18.0.3: no TSP hello/strings; S6 is fallback, not recognition.
- The existing dist wavesrv must be rebuilt to carry the direct-spawn path; a
  stale binary still shows the old pwsh failure.

2026-12-17 Windows progress (source tree, not packaged desktop matrix):

- `terminal` frontend typecheck (`npx tsc --noEmit`) passed.
- Full Terminal frontend unit suite with `TSP_SDK_DIR` pointing at the TSP-sdk
  `typescript/` directory: 55 files / 500 tests passed. The local run used
  `ELECTRON_OVERRIDE_DIST_PATH` because the local Electron binary is absent;
  CI installs Electron normally.
- TSP SDK <-> TspHost contract: 6/6 cases passed at SDK revision
  `88974810ce6ce40945db0a70fe9f0576cd68348e` (hello/kinds, surface/frame/
  stylesheet, addressed Windows input, blob store/query, window/range with
  chunk split, oversized blob drop).
- MyGo host hidden smoke (`mygo-trial.exe -smoke-test -dist terminal/dist`)
  passed: React workspace mounted and `wavesrv` WebSocket connected. The
  existing local `terminal/dist` embeds `wavesrv` 1.5.26 (build 202612161330).
- MyGo Go tests passed with `ZETA_MYGO_TEST_DIST`, `ZETA_MYGO_TEST_SHELL`
  (PowerShell 7) and `MYGO_GHOSTTY_VT`: `TestTSPBeforeNativeVT`,
  `TestOversizedTSPDoesNotReachNativeVT`, `TestBridgePTY`, and
  `TestNativeConnPTY` (TSP hello before VT, resize/paste/input round-trip and
  same-block reattach).
- Still pending: rebuild the current packaged dist/host and run the four
  packaged desktop matrix runs (Linux ANSI/TSP, Windows ANSI/TSP), including
  visible handshake, slash picker/focus, resize/reconnect, and S4 fish/zsh on a
  Linux Zeta Terminal host. These unit, Go and hidden-smoke checks do not
  replace the packaged matrix.

## Open SDK and wire conformance

Run this check separately from the product matrix. Both are required for 1.6.0.

The independent TypeScript contract passed six cases at SDK revision
`88974810ce6ce40945db0a70fe9f0576cd68348e` (2026-12-17; previous recorded
revision was `f678615e2af2a1cf874b18c6ee96894740381d1a`).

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
