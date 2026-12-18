# Zeta Terminal MyGo trial

Since 1.5.25 this host is the default: it reuses `wavesrv`, with no bundled
Chromium. Electron remains the rollback reference. Since ADR-0160 the default
UI is the native Go/MyGo shell in `native/` (workspace/tabs/panes, terminal,
TSP renderer, panels/settings, browser surfaces); pass `-legacy-webview` to run
the P1 React renderer in a system WebView. See
[ADR-0124](../../document/adr/0124-terminal-1-5-25-mygo-host.md) and
[ADR-0160](../../document/adr/0160-terminal-native-go-ui.md). MyGo upstream
gaps are tracked in [document/mygo-upstream-gaps.md](../../document/mygo-upstream-gaps.md).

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

Add `-smoke-test` to check startup and the `wavesrv` snapshot without showing
the window (native shell checks the workspace load; `-legacy-webview` checks
the React renderer). Add `-native-titlebar` to use MyGo's hidden title bar with
native window controls. `go test ./...` covers the bridge, profile boundary,
native slices, shell view and TSP renderer. Set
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

This is the product host. In native mode web blocks embed system WebViews in
the pane (with native chrome and `webtab*`/`webselector` automation RPCs);
`-legacy-webview` keeps the P1 managed/bridge behavior. Package updates stay
disabled. A launch smoke does not cover PTY input, TSP interaction, or
packaged-host acceptance; Linux WebKitGTK has no CDP so embedded-browser agent
automation keeps the external Chromium fallback.
