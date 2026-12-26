# Zeta Terminal MyGo trial

Since 1.5.25 this host is the default: it reuses `wavesrv`, with no bundled
Chromium. Electron remains the rollback reference. Since ADR-0160 the default
UI is the native Go/MyGo shell in `native/` (workspace/tabs/panes, terminal,
TSP renderer, panels/settings, browser surfaces); pass `-legacy-webview` to run
the P1 React renderer in a system WebView. See
[ADR-0124](../../document/adr/0124-terminal-1-5-25-mygo-host.md) and
[ADR-0160](../../document/adr/0160-terminal-native-go-ui.md). MyGo upstream
gaps are tracked in [document/mygo-upstream-gaps.md](../../document/mygo-upstream-gaps.md).

Current MyGo upstream pin: `v1.0.0-beta.16` (Go module
`github.com/egoist/mygo` in `go.mod`/`go.sum`). Before a
`zeta-terminal-vX.Y.Z` tag, run `bun scripts/check-mygo-pin.ts --online` from
the repository root (REQ-245): for a newer compatible release, bump
`go.mod`/`go.sum` and this pin record and pass Terminal CI plus host smoke; for
an incompatible release, record `pinned`, `newer`, and `reason` in
`terminal/mygo-trial/mygo-pin-hold.json`. ADR-0163 keeps the Terminal release
workflow dormant until Zeta Code 2.0; this preflight never publishes a release.

The pinned `github.com/Linxira-OS/TSP-sdk/go/tsp v0.1.0` module tag was re-cut
on 2026-12-24 to add the missing `LICENSE`; the module code is otherwise
byte-identical, and `go.sum` pins the re-cut hash
(`h1:EZCppXpM88Cyk0QXseZ5hz0uXLL9pWh2dHvfwQEH3cE=`). Published Go module
versions must never be re-tagged again: any further content change needs a new
`go/tsp/vX.Y.Z` version before `go.mod` moves.

Use Go 1.27.3 and a matching Zeta Terminal `dist` containing `frontend/index.html`
and `bin/wavesrv.*`. Linux requires GTK 4 and WebKitGTK 6.0; Windows requires
WebView2. From `terminal/mygo-trial`:

```sh
go build -o ../../temp/zeta-mygo-trial .
../../temp/zeta-mygo-trial -dist ../dist -profile ../../temp/mg-trial
```

On Windows, use `.exe` on the executable name in both commands. The profile
must be empty or already initialized by the trial, and its absolute socket
path must fit the platform's pathname socket limit. Keep its name short.
Only use trusted, locally built assets. The Terminal profile is isolated, but
the coding agent shares the real `~/.zeta/agent` store (providers, sessions)
with the npm `zetacode` CLI by default; pass `-agent-dir` to isolate it. The
normal onboarding is still interactive. Do not point the trial at a live
Terminal profile.

Add `-smoke-test` to check startup and the `wavesrv` snapshot without showing
the window (native shell checks the workspace load; `-legacy-webview` checks
the React renderer). The native UI always uses Zeta Terminal's own title bar
and window controls (`-native-titlebar` is kept only for CLI compatibility).
`go test ./...` covers the bridge, profile boundary, native slices, shell view,
settings, tray/window preferences, workspace move APIs and TSP renderer. Set
`ZETA_MYGO_TEST_DIST` to the build and `ZETA_MYGO_TEST_TMPDIR` to a short scratch
path to also check that `wavesrv` restores the same client, window, and tab and
that moving a tab or pane tab to a new window updates the backend workspace
layout.

The native host owns a single-instance lock, a system-tray icon with its own
logo, Close-to-tray (default on) and Start-at-login (default off) preferences
in `<profile>/state/native-host.json`, multiple windows bound to backend
windows, and tear-out for big tabs and pane tabs. The first-run welcome flag
lives in `<profile>/state/shell-ui.json`; the window layout comes from
`window:layout` in `settings.json`. The in-window Settings dialog groups
Terminal and Zeta Code options with human labels, exposes Start at login,
Close to tray and the window layout, and loads the Zeta Code model catalog
through the `agent.ListModels` backend service. The live performance block uses
the native `sysmon` package on Windows and Linux and never fabricates
unavailable metrics. Full packages place a matching `zetacode`/`zetacode.exe`
beside the host; when the host finds it, it sets `ZETACODE_PATH` for the
backend, so model discovery prefers the bundled CLI over a system
installation. Pure packages do not bundle it and use a separately installed CLI
(for example a system package). In development, `-cli <path>` (or an exported
`ZETACODE_PATH`) pins the CLI every agent pane launches; without either,
`acp.BundledZetcode()` stays ahead of PATH for packaged builds.

Terminal layouts follow `window:layout`: **Tiled** (default) keeps terminal tabs
in the top strip and opens the left rail only for workspaces and conversations;
**Sidebar** hides the top strip and moves terminal tabs into the left rail;
**Studio** adds a wider rail and a labelled terminal stage, with its right agent
dock deferred. One terminal tab has exactly one chrome, and closing the rail in
Sidebar or Studio returns to Tiled. `floating` and `dock` are accepted reserved
values that render as Tiled. The right Agents dock is retired; the right widget
rail and Git dock remain (ADR-0205).

Set `ZETA_MYGO_TEST_SHELL` to an absolute path to PowerShell 7 (`pwsh.exe`)
on Windows or `sh` on Linux to also test a real PTY round trip through the
bridge. This runs without a visible window.

To run `TestNativeConnPTY`, also set `MYGO_GHOSTTY_VT` to the absolute path
of the native VT library verified against the pinned MyGo terminal plugin
manifest. Two native terminal instances attach in sequence to the same block.
The test captures TSP `hello` before VT rendering (APC on Linux, OSC 877 on
Windows), then checks text paste, guest-reported PTY dimensions after resize,
and continued input. The Linux fixture uses `stty`. No window or second shell
is opened.

For a rollback check, close the trial first. In an isolated Electron test
instance, set `ZETA_TERMINAL_CONFIG_HOME` to `<profile>/config` and
`ZETA_TERMINAL_DATA_HOME` to `<profile>/data`. Do not run both hosts against the
same data directory. The standard Electron entry point needs no changes.

This is the product host. In native mode web blocks embed system WebViews in
the pane (with native chrome and `webtab*`/`webselector` automation RPCs);
`-legacy-webview` keeps the P1 managed/bridge behavior. Package updates stay
disabled. A launch smoke does not cover PTY input, TSP interaction, or
packaged-host acceptance; Linux WebKitGTK has no CDP so embedded-browser agent
automation keeps the external Chromium fallback.

On Windows the host starts WebView2 with a verified loopback CDP port
(`--remote-debugging-port`). `ZETA_TERMINAL_CDP_PORT` selects the preferred port
(1-65535; `0` keeps an ephemeral port unadvertised); explicit
`--remote-debugging-port` arguments in `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`
are preserved. A busy or unverifiable port is never advertised in
`ZETA_TERMINAL_CDP_URL`; the default and configured ports fall back to a free
loopback port when the preferred one is taken. Embedded-browser automation
polls CDP targets briefly after tab creation, keeps target IDs stable across
duplicate URLs and blocks, and ignores foreign, non-page, or already-claimed
targets. On Linux, WebKitGTK has no CDP endpoint, so tabs keep an empty
`targetid` and sessions use the external Chromium/CDP fallback.

`scripts/package-terminal-mygo.ts` supports `--variant full|pure` (default
`full`). Windows and Linux full packages are family bundles: the MyGo host plus
the matching `zetacode` CLI and `zetaide` binary staged beside it as
`zetacode[.exe]`/`zetaide[.exe]`. Full Windows produces zip + NSIS; full Linux
produces zip + tar.zst. Pure Terminal-only packages stage neither `zetacode`
nor `zetaide`, need no CLI/IDE/NSIS inputs, and produce zip + tar.zst on Linux
or zip-only on Windows. Full output names keep
`linxira-zeta-terminal-<platform>-<version>` (`linxira-zeta-terminal-<platform>-<version>.exe`
for the Windows installer); pure adds `-pure` before the extension.

Validation happens before staging: `dist/frontend/index.html` must be the Zeta
Terminal build, the target platform's `dist/bin/wavesrv` and versioned
`wsh-<version>-<os>.<arch>` binaries (when wsh payloads are present) must
report that `--version` in their linked `main.WaveVersion`, and the Terminal
manifest must agree with `--version`. Full packages additionally require a
matching `zetacode` CLI and a `zetaide` binary; Terminal/Zetacode manifests
must agree, the CLI must report the root Zetacode package version, and both
binaries must have standalone native executable shape for the target platform
(`zetaide` is validated without executing cross-platform binaries). The
copied `dist/` payload is platform-filtered: only the target platform's
`wavesrv` and `wsh` binaries are kept, so Windows packages exclude Linux
binaries and vice versa; Electron-only `dist/main` and `dist/preload` are not
packaged. The package copies both user guides plus
`docs/runtime-prerequisites.md`, which describes the full/pure variant and the
Arch/system-package choice (full duplicate-carry bundle or pure plus system
dependencies); the Windows NSIS installer installs `zetacode.exe` and
`zetaide.exe` and carries matching WebView2 and Nushell/PowerShell 7+
prerequisite guidance.

For full packages, the CLI must be a standalone compiled binary, not a
`node_modules/.bin` or Bun shim/wrapper (a Bun `.exe` shim works in the
repository but fails once packaged with `could not find bin metadata file`).
The packager rejects package-manager shims, `node_modules/.bin` entries and
script wrappers, probes the CLI from an isolated temporary copy to confirm it
runs outside the checkout, then probes the staged `zetacode` again before
writing the zip (on non-Windows the staged copy is made executable first). On
Windows, normal full packaging still requires `makensis` and fails if it is
missing. Pass `--skip-installer` to stage and write only the zip for a
non-publishing packaged smoke on a host without NSIS; no installer is produced
and no installer is claimed. Pure packages never invoke NSIS.

Packages bundle the pinned MyGo `v1.0.0-beta.16` `libghostty-vt` native library
beside the host executable (`ghostty-vt.dll` on Windows, `libghostty-vt.so` on
Linux; x64 and arm64) so terminal blocks load it locally and never download it
at runtime. The mapping and SHA-256 hashes come from MyGo's
`plugins/terminal/mygo-plugin.json`. Pass `--ghostty-vt <file>` to supply a
pre-downloaded library after the packager verifies its pinned SHA-256;
otherwise it downloads the pinned GitHub release asset into
`temp/mygo-natives/<sha256>/<name>` (override the cache root with
`ZETA_MYGO_NATIVE_CACHE`), verifies the SHA-256, and fails rather than
packaging without a verified library. On non-Windows the library is marked
executable alongside the host, bundled tools (full packages) and `dist/bin/`
binaries.
