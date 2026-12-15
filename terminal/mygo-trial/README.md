# Zeta Terminal MyGo trial

Since 1.5.25 this host is the default: it reuses the built React renderer and
`wavesrv`, with no bundled Chromium. Electron remains the rollback reference.
See [ADR-0124](../../document/adr/0124-terminal-1-5-25-mygo-host.md).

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
Only use trusted, locally built assets and a test profile without credentials.
The normal onboarding is still interactive. Do not point the trial at a live
Terminal profile.

Add `-smoke-test` to check React startup and the `wavesrv` WebSocket without
showing the window. Add `-native-titlebar` to use MyGo's hidden title bar with
native window controls over the existing tab bar; the tab bar reserves the
`--mygo-titlebar-inset-*` area and keeps its drag region. `go test .` checks the bridge and profile boundary. Set
`ZETA_MYGO_TEST_DIST` to the build and `ZETA_MYGO_TEST_TMPDIR` to a short scratch
path to also check that `wavesrv` restores the same client, window, and tab.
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

This is the 1.5.25 product host. Web blocks open managed browser windows
(MyGo cannot nest a web view inside a page), text previews open in zetaide,
and PDF/Office/image previews open in a managed window; package updates stay
disabled. A launch
smoke does not cover PTY input, TSP interaction, or packaged-host acceptance.
