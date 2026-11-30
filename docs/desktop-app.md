# Work Studio desktop editions

> **Archived surface (ADR-0100).** Work Studio and the Electron desktop are retired. This page documents archived code for reference only; it is not built, packaged, or shipped.


Work Studio ships as a desktop app in two editions built from the same staged
runtime. Both carry Zeta's own kernel — the compiled `zeta` binary (the same
CLI as `zetacode`), the native addons, and the Work Studio renderer
(`retired/web-app/dist`). Neither needs Bun, Node, or a separately installed CLI.

| Edition             | What it bundles                                            | Download                                                                                              |
| ------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| **Full (Electron)** | Chromium, the kernel, the renderer, tray and window chrome | Windows NSIS installer / portable zip, Linux AppImage / deb / tar.gz                                  |
| **Browser**         | The kernel and the renderer only; no browser engine        | Windows zip, Linux tar.gz, with a launcher that starts `zetacode serve` and opens the default browser |

The Electron shell first discovers a healthy same-version `zetacode serve`
and reuses it; otherwise it starts the bundled service. It waits for service
readiness before opening its window. Closing the shell leaves an externally
owned service running. The browser edition's launcher starts the service and
opens its URL in the user's browser. Both editions use the same Work Studio
server and renderer as `zetacode serve` from a source checkout.

Existing projects and conversations come from the server's shared project
registry and session files (`projects.list` through `/api/projects`), also used
by the TUI resume picker. Project discovery must not require selecting a project
or starting a project-specific Runtime first. Execution still requires a healthy
server; this does not provide offline execution.

## Runtime layout

The packaged runtime directory (`resources/zeta` in Electron, `zeta/` in the
browser archive) is:

```
zeta[.exe]        compiled kernel (zetacode); embeds the target's native addon
retired/web-app/          Work Studio renderer build
```

The kernel carries the native addon as zstd frames inside the executable
(`packages/natives/scripts/embed-native.ts`) and extracts it into
`~/.zeta/natives/<natives version>/` on first run. Do not stage
`pi_natives.*.node` beside it: each variant is 100–180 MiB and the packaged
copy was never used while the embedded one loaded, so it only duplicated the
kernel (124 MiB of every 1.5.1 Windows install).

The shell sets `ZETA_WEB_APP_DIR` to its bundled `retired/web-app/`; the browser
launcher relies on the same environment being unnecessary because the renderer
sits beside the binary. Everything else (`ZETA_DESKTOP`, the open-bridge
secret) is desktop-only wiring.

## Size

Two payloads dominate the full edition: Chromium inside Electron (~275 MiB
installed) and the compiled kernel (~260 MiB, native addon included). 1.5.1
installed 744 MiB (~780 MB) from a 250 MiB installer; 124 MiB of that was a
second copy of the native addon staged beside the kernel and 42 MiB was
Electron's full locale set. With the addon staging removed and
`electronLanguages` narrowed to `en-US`/`zh-CN`, the same tree installs at
~579 MiB (~600 MB) from a ~195 MiB installer. `package-desktop.mjs` enforces
both invariants through `scripts/packaging-budget.mjs`, so a regression fails
packaging instead of silently bloating the download.

## Naming

- **Work Studio** is the product surface, in the browser and in both desktop
  editions.
- `retired/web-app/` is the renderer; `zetacode serve` is its host.
- `web-ui/` is an abandoned third-party snapshot and ships nothing.
- `zetawork` (Rust TUI/GUI) is paused; no desktop asset comes from it.

## Building locally

```sh
cd desktop
npm ci
ZETA_SERVICE_BINARY=/path/to/zetacode npm run dist   # Electron edition
bun scripts/package-workstudio-browser.ts \
  --version <version> --platform linux|win32 \
  --runtime temp/desktop/staging/zeta --out temp/desktop/release
```

`prepare-runtime.mjs` builds the renderer (`gen:web-app`) and stages the
runtime; `ZETA_SERVICE_BINARY` reuses an already-built CLI binary instead of
recompiling it. Release runs build both editions on their native runners.

Platform support follows the CLI: Windows x64 and Linux x64 (musl is CLI-only).

## Desktop shell contracts

The preload exposes `window.zetaStudioChrome` for window controls and Studio
chrome capabilities. The main Desktop window has minimize, maximize/restore
and close buttons at the top right, including while application dialogs are
open. A plain browser tab uses its own window chrome.

The tray menu keeps **Show Window**, **Home**, **Stats Dashboard** and **Open
Settings**, plus the existing IM, identity/device and notification actions.
Home and Settings reveal the existing Work Studio window and route within it;
Stats uses the existing statistics window. These actions reuse the same serve
backend and do not start another project Runtime.

Capabilities the shell owns (paths never cross into the renderer):

- window controls — `minimize`, `maximize` (toggle), `close`, `isMaximized`,
  `onWindowState`;
- project picker — `selectDirectory`, and `pickWorkspace` (native folder
  dialog + `PUT /api/projects` registration);
- host opens — `getOpenTargets`, `openTarget`, `spawnTool` (zetacode / zetaide);
- file shell actions — `openProjectInEditor`, `openProjectDirectory`,
  `openFile`, `openFileWith`, `revealFileInFileManager`,
  `resolveFileAbsolutePath`, `listFileOpeners`, `getPathForFile`,
  `resolveDroppedPaths`, `pickPlanSavePath`;

* app chrome — `getAppVersion`, `checkUpdates`, `openUrl`, `notify`,
  `openLogDir`, `exportLogs`, `sampleProcessMemory`, `onMenuCommand`;
* SSH execution targets — `window.zetaStudioRemote` (`list`/`save`/`connect`/
  `disconnect`/`query`/`command`/`events`/`browse`/`probe`/`prepare`). It uses
  the system OpenSSH client and an `ssh -L` tunnel to the remote loopback
  Studio host; profiles never persist a password, unknown host keys are not
  auto-accepted, and a disconnected generation rejects writes instead of
  falling back to the local service;
* terminal — `window.zetaStudioTerminal` owns the gateway socket, forwards PTY
  bytes, and records `.studiocast` files (`recordingStart`/`Stop`/`Status`/
  `Export`); playback is served by `zeta-artifact://`.
* session artifacts — `importArtifact`/`exportArtifact` use native dialogs and
  the Host's authenticated `/api/v1/artifacts` routes for the exact local or
  SSH target. Renderer previews use `zeta-artifact://library/<opaque id>` with
  the Host-issued context; the request is checked against the actual sending
  document, a disconnected remote never falls back to local, and plain
  `zeta-artifact://<recording>` URLs keep the terminal-recorder behaviour.

* draft dictation — `attachLiveAudio`, `appendLiveAudio`, `detachLiveAudio`,
  `requestMicrophoneAccess`, `openMicrophoneSettings`.

Draft dictation is desktop-only. Chromium captures the microphone through
`getUserMedia` + an AudioWorklet (ordered 16 kHz mono Float32 frames); the
preload hands each frame to Main, which serializes it per `audioId` and POSTs it
to the loopback-only `/api/dictation/audio*` route. The Studio Host binds that
`audioId` to the requesting session in `dictation.prepare`, rejects unattached,
out-of-order or wrong-session frames, flushes queued audio on `dictation.stop`,
and uses the existing `STTController`/model-role cache for transcription. The
renderer shows no dictation control in a browser tab, a remote target or a Host
that does not advertise `dictation.*`; there is no fallback capture path.

Workspace ids are opaque (`ws-*`). Every action resolves them through the
gateway's `GET /api/projects` inventory and re-checks containment with
`realpath`, so a renderer cannot point an open at a path outside its workspace.

The renderer terminal adapter forwards the preload's optional `profiles` and
`list` capabilities. Hosts without them keep those controls unavailable; the
adapter does not fabricate a catalog or terminal inventory.

Terminal tabs retain their execution target, workspace, session and conversation
identity across renderer restoration and shell changes. Each conversation keeps
its own active terminal selection, including when local and SSH targets coexist.

Window lifecycle: closing to the tray hides the window; a real close (or
`activate` with no window) recreates it from the persisted bounds instead of
leaving the process windowless. Tray **Open Settings** sends the Studio
`app.settings` menu command rather than reloading a query-only URL; tray
**IM Channels** sends `app.settings:channels`, which the renderer aliases to
**Settings → IM 运行时**, and **Identity & Devices** sends
`app.settings:security`; both open the same Work Studio settings groups as the
browser. There is no separate desktop channel or security UI.

The caption buttons are window chrome, not page content: in the desktop shell
they are portaled onto `<body>` as a fixed strip above in-app modal overlays
(`--z-window-controls`, above `--z-modal`), so minimize / maximize / close stay
clickable while a Studio dialog is open. The titlebar reserves that strip's
width so its own controls never sit underneath it. A browser tab renders no
caption buttons and keeps the usual modal dimming.

Launch integration: the shell registers the `zeta://` scheme, handles
`open-url`/`open-file`, and treats a second-instance `--cwd=<dir>` as a request
to register that folder in the project list. Login autostart passes `--hidden`
on Windows and writes the XDG autostart entry on Linux; Electron 44 removed the
macOS `openAsHidden` attribute, so macOS uses a plain login item.

Icons: Windows packages `icon.ico`; Linux and macOS use `icon.png` (an ICO is
not a valid GTK/AppKit icon), and the Linux installer's `.desktop` entry points
at that PNG. Both are rendered from `assets/icon.svg` (the concept-04 Cluster
mark) by `desktop/scripts/generate-icon.mjs`, the first step of `npm run build`
in `desktop/`; that step also refreshes the committed PNG/ICO exports and the
web favicons, so a changed mark is regenerated in one command.

Updates: `checkUpdates` maps the gateway's existing `GET /api/update/check`
answer (runtime artifact availability) into the Studio diagnostics shape. The
Electron bundle itself updates through the released installer asset
`zeta-desktop-<version>-win-x64.exe`; no in-app app-side download is advertised.

## Product names and saved preferences

The shell and renderer display **Z Work Studio**; the runtime identifies as
**Zeta**. Project names come from the registered folder and may contain any
user-chosen text. Browser preferences use `zeta.*`; startup migrates earlier
`zetacode.*` keys without overwriting an existing Zeta preference. Existing image
thumbnail/background databases and old recording files remain readable.

## Private browser and file views

The Electron edition discovers browser resources from the existing live Zeta
serve registration after verifying its PID. The conversation prepares its
managed browser before attaching; another window cannot adopt its owner lease.
Navigation, renderer crashes and session changes release the lease and park
native pages. Private endpoints and credentials remain outside the preload API.

File views use Host workspace inventory and version-pinned chunk reads through
owner-bound `zeta-file://viewer/` leases, including byte ranges for media. Closing
the view or losing its document aborts reads. X3D previews load the bundled viewer
through the separate sandboxed `zeta-graphics://viewer/` origin; only that document
allows WebAssembly compilation. The main renderer keeps JavaScript eval disabled.

Computer frame saving still needs its specific Host promotion operation;
the general artifact library does not provide that operation. Office
installation still needs a trusted signed-component provider.

## Hindsight credentials

Settings → Context & Memory reads the current project's runtime configuration
even before a conversation starts. Select Hindsight and set its service URL in
the runtime environment. Saving a URL does not check connectivity.

The Electron edition stores supplementary Hindsight tokens with the operating
system's encrypted storage, separated by execution target and exact service URL.
The browser edition does not offer this credential store. Linux requires a real
secret service; the `basic_text` backend is unavailable. Existing native
`hindsight.apiToken` settings and environment values take precedence.

Desktop delivers tokens to the existing authenticated Host through a private
cookie/CSRF-protected route. SSH delivery uses the selected target's existing
tunnel and connection generation; it never persists the token on that target.
Tokens are absent from runtime settings, receipts and replay. The Host drops
them on revocation, expiry or loss of the owner's last event connection. A
reconnected Desktop can deliver its encrypted local entry again. Removing a
token updates both the local store and the connected Host; a disconnected target
is updated when it reconnects.

Use **Check service** to distinguish a successful response, rejected
authentication, a missing bank/API and an unavailable service. Credential
configured/source metadata does not itself prove service connectivity.
