# `zetacode serve` Command

CLI commands for the Stats Dashboard, the headless backend, and the scoped
fallback pages.

> **Status (2026-11-26).** Work Studio is retired (ADR-0100). `zetacode serve`
> is now a headless backend/API for sessions and remote clients; it does not
> build or serve `retired/web-app/dist`; the scoped Team/Rooms/IM/Models/Board
> pages are the only browser surface. Zeta Terminal is the next terminal/TSP product
> line under `terminal/`.
>
> Ports stay the Zeta block, not OMP's: gateway `43143`
> (`--gateway-port`/`ZETA_WEB_GATEWAY_PORT`), stats `43147`
> (`--stats-port`/`NEXT_PUBLIC_STATS_URL`). The old UI port `43141` is not a
> product surface.

## Scoped Team/Rooms/IM/Models/Board pages (ADR-0101)

The scoped external page bundle is served from `ZETA_PAGES_DIR` (or the packaged
`dist/zeta-pages` build) at both the stable ADR paths and the short entries:

| Route | Client surface |
|---|---|
| `/pages/home/`, `/home`, `/` | Team Home (chat-app layout; separate from the TUI Team Hub) |
| `/pages/team/`, `/team` | Team graph workspace |
| `/pages/rooms/`, `/rooms` | Rooms |
| `/pages/im/`, `/im` | IM runtime |
| `/pages/models/`, `/models` | Read-only model control (providers, roles, fallbacks, typed models, Blueprint) |
| `/pages/board/`, `/board` | User project board (`.zeta/board/`, drag/drop, keyboard moves, project root selector) |
| `/pages/plugins/`, `/plugins` | Full plugin management (installed npm/git/link/marketplace plugins: list, enable/disable, install, update, uninstall) |

Open a page from the terminal after starting `zetacode serve`:

- for local page development, run `bun run dev:isolated:demo` (or
  `bun run dev:isolated:serve` + `bun run dev:isolated:pages`) to use the
  isolated checkout profile and Vite dev server without touching an installed
  Zeta; see [Development Isolation](dev-isolation.md);
- interactive TUI: `/pages <home|team|rooms|im|models|board|plugins>`; bare `/pages`
  opens `home`;
- CLI: `zetacode pages open <home|team|rooms|im|models|board|plugins>` (`--print` prints
  the URL instead of opening a browser);
- or open `http://127.0.0.1:43141/pages/team/` (short entry `/team`) directly
  in a paired browser.

Both commands discover the registered local `zetacode serve` and report an
actionable error when no serve is running. `/team home` and `/team hub` are TUI
workspace/Hub views in `zetacode`, not the HTML Team page. The Team page
defaults to the **Lanes** layout; select **Hex** for the read-only honeycomb
view.

`/zeta-pages/*` remains the mounted alias the page bundle uses for in-app
navigation. `GET /api/server/identity` advertises the ADR-0101 URLs as
`pages: {home, team, rooms, im, models, board, plugins}` **only when the bundle actually resolves**
(`resolvePagesDir()` finds `index.html`); without a build the `pages` field is
omitted so clients are not sent to a placeholder. `/api/board*` backs the board
page, and `/api/models/control` backs the model page and never returns
credentials. The pages use the normal `/api/*` cookies, CSRF and event socket;
they are not the retired Work Studio renderer.

## Fallback pages bundle and host (same origin)

`zetacode serve` serves the scoped Team/Rooms/IM/Models/Board bundle from
`ZETA_PAGES_DIR` (or the packaged `dist/zeta-pages` build) on the same origin.
It does not serve the retired Work Studio renderer (`retired/web-app/`), and
there is no Next/Electron child process.

- `/` serves Team Home when the bundle is present. `/zeta-pages/*` is the
  mounted bundle path; `/pages/*` and the short `/home`, `/team`, `/rooms`,
  `/im`, `/models`, `/board`, `/plugins` entries are stable aliases.
  Hashed assets are cached immutably; `index.html` is never cached; a missing
  asset is a 404, not an HTML fallback.
- without a build, page routes answer a small placeholder naming the terminal,
  Gateway and Stats surfaces; `/api/*` keeps working.
- static assets may ship `.br`/`.gz` sidecars; the server negotiates
  `Accept-Encoding` (honouring q-values; `br` wins ties), sets
  `Vary: Accept-Encoding`, and falls back to identity bytes.

The bundle speaks the pages host contract on the same origin:

| Route | Auth | Purpose |
|---|---|---|
| `GET /health` | none | `{ok:true, protocolVersion:1}` — "is this the pages host" |
| `POST /api/v1/pair` | pairing code (no token needed on this route) | Sets the `pages_session` cookie, returns `{csrf, expiresAt, device: {id, …}}`; `device.token` only when the client asked for a native token (`device.issueToken: true`) |
| `POST /api/v1/session/revoke` | remote-access gate + cookie + `X-Pages-CSRF` | Drops the session |
| `GET /api/v1/bootstrap` | remote-access gate + cookie | Identity, runtime status, surfaces, capability manifest |
| `POST /api/v1/query` | remote-access gate + cookie | `ClientQueryRequest` → `ClientQueryResponse` |
| `POST /api/v1/command` | remote-access gate + cookie + `X-Pages-CSRF` | `ClientCommandRequest` → 202 `ClientCommandAccepted` |
| `WS /api/v1/events` | remote-access gate + cookie | Event subscription (`ClientEvent`) |

During the rename window the server also accepts the old `studio_session`
cookie and `X-Studio-CSRF`/`X-Studio-Context` headers so an already paired
browser is not logged out; new cookies and headers use the pages names.

Both same-origin listeners that accept the upgrade — the main `serve` listener
and the Web Gateway — register the socket with the pages host on open and
detach it on close. Command outcomes (`command.receipt`, or `state.changed` when
there is no result payload) are emitted to the session's registered sockets
before the `202` acknowledgement returns. A socket whose upgrade succeeds but is
never registered opens normally and then receives no events.

Per-device credentials live on the gateway surface (see
[Remote access](./remote-workspaces.md#device-tokens-per-device-revocation)):

| Route | Auth | Purpose |
|---|---|---|
| `GET /api/remote/devices` | remote-access gate | `{devices, currentDeviceId, legacyTokenActive}` — never a token or hash |
| `DELETE /api/remote/devices/:id` | gate + `write` scope | Revoke one device (idempotent; 404 for an unknown id) |
| `POST /api/remote/devices/revoke-all` | gate + `write` scope | `{keepCurrent?: boolean}` — revoke every device, optionally sparing the caller |

Two-factor (TOTP) guards remote device access (never IM credentials). Once
enrollment exists and `required` is true, **every gateway write route** is
covered by the 12-hour write window, with the stricter 10-minute step-up kept
for device/token lifecycle and `/api/remote/pairing`; verify, pairing and other
credential-self routes are exempt because they obtain the grant, and a
genuinely local caller is never challenged. Pages `/api/v1/command` (plus
artifact/memory writes) keeps the same write gate.

| Route | Auth | Purpose |
|---|---|---|
| `GET /api/auth/2fa` | remote-access gate | `{enrolled, required, verified, verifiedUntil, recoveryCodesRemaining, enrolledAt}` — never the secret |
| `POST /api/auth/2fa/enroll` | genuine-local or 10-min step-up | `{secret, otpauthUrl, qrSvg, recoveryCodes, expiresAt}` — shown once |
| `POST /api/auth/2fa/confirm` | same | `{code}` activates the pending secret |
| `POST /api/auth/2fa/verify` | gate | `{code}` or `{recoveryCode}` → `{verifiedUntil, method, recoveryCodesRemaining}` |
| `POST /api/auth/2fa/disable` | genuine-local, or step-up + code | erase secret, recovery codes and policy |
| `POST /api/auth/2fa/recovery/regenerate` | step-up + code | new one-time codes; the old set dies |
| `PUT /api/auth/2fa/policy` | genuine-local or step-up | `{required}`; `true` before enrollment → `400 not_enrolled` |

State lives in `<agentDir>/auth/totp.json` (`0600`, atomic). Verification
grants are in memory (12 h for writes, 10 min for sensitive device actions);
a serve restart forgets them. Confirmation of a replacement factor, disabling
2FA or changing its required policy invalidates old grants. There is no OS
keychain here: the base32 secret is protected by file permissions only, so 2FA
defends against a stolen token, not a compromised local account. Only a missing
file means "2FA off". A damaged, inconsistent or unreadable store returns
`503 two_factor_unavailable` and blocks remote mutations; it is never silently
disabled. The local settings pane offers an explicit reset before re-enrollment.
Failed replay-counter or recovery-code commits also return this unavailable
error without creating a verification grant. Atomic replacement retains the
previous file until the new state commits.

The global verification prompt and Settings accept both authenticator codes
and one-time recovery codes. Concurrent challenged requests share verification,
then each request replays at most once. Cancel or closing the prompt sends no
verification or replay.

In the terminal, `/settings` → **Runtime** → **Identity & devices**, or `/2fa`,
opens nested enrollment, temporary QR, code/recovery verification, policy and
device controls through the registered local `zetacode serve` of the same version.
Mouse actions and configured selection/confirm/cancel keys share the same pages;
Back, close and expiry clear temporary QR, secret and recovery-code content.
Only `zetacode` (and an attached client) may auto-start a missing host; standalone
`zeta` or `zetacode --standalone` shows the missing-serve error and never binds
host/IM ports (ADR-0139). When the standalone `zeta` launcher opens an existing
session file whose ownership lease is held, it probes running same-version hosts
on `GET /api/sessions/live` and attaches when exactly one owns that session
(matched by conversation id, segment id, or normalized file path); ambiguity or a
held lease without a live owner fails closed instead of writing/forking. `/2fa status` and `zetacode 2fa status` retain
secret-free status output read from local state; the CLI also accepts `--json`.
Neither claims a remote device's in-memory verification grant. See [IM runtime
and TUI settings](./im-runtime-ui.md) for navigation and validation limits.
External-device push confirmation is not implemented. SSH port forwarding
retains the existing local-trust boundary.

### Team Home layout and blueprint target

Team Home (`/home`) is the browser chat-app face of a live Team: contacts on
the left (Team rooms, mains and direct first-level workers), the selected
conversation and composer in the centre, and live agent status plus selected
facts on the right. It reads the same `team.graph.get` projection as the Team
graph and keeps identity colours aligned with the TUI Team Hub.

The Team page defaults to the **Lanes** layout and offers a read-only **Hex**
view over the same graph: a deterministic honeycomb/blueprint canvas of agents
and rooms, curved message-flow arcs derived from bounded sanitized room-event
targets, focusable/selectable nodes, and a bounded list fallback for truncated
or malformed graphs. It has no mutation or control actions; zoom is bounded
(`0.6–1.8`), event tails and arcs are capped, and message bodies are never sent
as graph arcs. This implements the read-only portion of the blueprint target;
an infinite pan canvas and management actions remain out of scope (ADR-0175).

For local UI review, `/team?demo=1` (or the **示例演示 / Demo data** toggle)
loads a built-in Agent Hive sample graph with owner/worker/nested nodes, rooms,
message arcs, and clearly labelled local-only simulation controls (pause /
resume / stop / send sample message / spawn demo worker). Demo mode never calls
`team.graph.get`, room commands, or any model, and never persists mutations.

`zetacode serve` prints the single-use pairing code (60 s TTL) and Settings
shows the same code beside its QR (`#zeta-pair=<code>`); set
`ZETA_STUDIO_PAIRING_CODE` to pin it for scripted runs.
`GET /api/remote/pairing` returns `{url, code, expiresAt, payload, svg}` and
never the machine token. Bodies are capped at
1 MiB, one session may hold eight commands in flight, and a genuinely local
peer must send a loopback `Origin` (a peer that already presented a token or
device token proved possession of a secret, so the loopback-only Origin
allowlist — a CSRF guard for ambient cookie authority — does not apply to it).

Every `/api/v1` route sits behind the same remote-access gate as `/api/*`:
a request passes without a token only when the socket peer is loopback **and**
no proxy forwarding header (`forwarded`, `x-forwarded-*`, `x-real-ip`,
`cf-connecting-ip`, …) is present. A reverse proxy or tunnel makes every remote
client look like `127.0.0.1`, so forwarded requests need `remote.token` (and
share the failed-attempt limiter). Implicit (loopback) pairing on
`/api/v1/bootstrap` is only for a plain local install; once `remote.token` or
`remote.publicUrl` is configured, even a local peer pairs with the code.
Failed pairing codes are rate-limited like token failures (`429` with
`Retry-After`).

The capability manifest is built from the operations this host implements, so
a surface Zeta cannot serve is not advertised and the renderer hides it. An
unimplemented operation answers `{ok:false, queryName, error:{code:"unsupported", message}}`
for a query and `400` with the same envelope for a command.

During renderer development, `vite dev` keeps its proxy: `/api` and `/health`
are forwarded to the gateway port (`--gateway-port`, default `43143`), so the
same host contract serves the dev page.

## `zetacode serve`

Start both the Stats Dashboard and Web UI simultaneously.

```bash
zetacode serve
```

### Flags

| Flag | Short | Default | Description |
|---|---|---|---|
| `--stats-port` | `-s` | `43147` | Port for the Stats Dashboard |
| `--web-port` | `-w` | `43141` | Port for the Web UI |
| `--no-browser` | — | `false` | Don't open browser automatically |
| `--stats-only` | — | `false` | Start only Stats Dashboard (no HTTP front door/pages; publishes no discovery record) |
| `--web-only` | — | `false` | Start only the HTTP front door (no Stats Dashboard; `/api/stats*` answers `503 {"error":"stats_disabled"}`) |

### Examples

```bash
# Default: both services on standard ports
zetacode serve

# Custom ports
zetacode serve --stats-port 9000 --web-port 8080

# Stats only
zetacode serve --stats-only

# Don't open browser
zetacode serve --no-browser
```

## Programmatic Equivalent

```typescript
import { startZetaServer } from "@linxiraos/zeta/server/zeta-server";

// Equivalent to: zetacode serve
await startZetaServer();

// Equivalent to: zetacode serve --stats-only
await startZetaServer({ statsOnly: true });
```

## Architecture

`zetacode serve` uses `ZetaServer` under the hood. The server:

1. Starts the Stats Dashboard on port 43147
2. Starts the Web UI (Next.js) on a random internal port
3. Starts a `Bun.serve` proxy on port 43141 that routes:
   - `/api/stats/*` → Stats Dashboard
   - Everything else → Web UI
4. Optionally opens the browser to the unified URL

See [zeta-server.md](./zeta-server.md) for the full server architecture.

## Instance discovery and reuse (multi-surface coexistence)

A machine can host the same backend from several surfaces (the desktop shell, a
terminal `zetacode serve`, `zeta-d`). They must not fight over `43141`/`43143`,
so a starting instance **discovers** a healthy one before it binds:

- **Registration file** — a running `zetacode serve` publishes itself to
  `<config root>/serve.json` (`~/.zeta/serve.json`; `ZETA_SERVE_REGISTRY`
  overrides the path). It holds `{ pid, webUrl, statsUrl, gatewayUrl, version,
  startedAt, cwd }` and is written owner-only (`0600`) after the port is bound,
  replaced atomically, and removed on a clean shutdown. A registration whose
  `pid` is gone is stale: the next start deletes it (and says so) instead of
  trusting it. A stats-only instance (`--stats-only`) publishes nothing, because
  it serves no identity endpoint and could never be confirmed.
- **Identity probe** — `GET /api/server/identity` reports
  `{ app: "zeta", version, pid, startedAt, webUrl, statsUrl, gatewayUrl }` from
  the serving process, so a newcomer can tell *whose* port it is and *which
  version* answers there. It rides the existing gateway access gate: a
  non-loopback caller still needs `remote.token`.
- **Same version + healthy** — the newcomer does not start a second listener.
  `zetacode serve` prints the running instance's URLs and exits `0` (force a
  separate instance with explicit ports, e.g. `--web-port 30241
  --gateway-port 30242`); the desktop shell points its window at the running
  instance and spawns nothing. The desktop also survives a broken launcher
  resolution in that case, because discovery needs no binary.
- **Different version** — the port is *not* taken over silently. `zetacode
  serve` prints the running and expected versions with the options (stop the old
  instance, or start on other ports) and exits `1`; the desktop shell shows the
  same choice instead of failing later with a bind error.
- **Another port** — an instance that answers somewhere else is reported and the
  requested listener still starts (`zetacode serve` never second-guesses an
  explicit `--web-port`). The desktop shell reuses such an instance too: it
  reads the runtime URLs from discovery and points its window, stats window and
  gateway calls at them.

## Desktop entry: `zeta-d` and `--desktop`

Command resolution contract — the two installs never collide on PATH:

| Command | Owner | Behavior |
|---|---|---|
| `zetacode` | npm/source install | Always the CLI/TUI; never the desktop bundle. |
| `zeta-d` | Desktop install only | No args → the bundled CLI/TUI. |
| `zeta-d -d [cwd]` | Desktop install only | Opens the desktop GUI at `cwd` (default: current directory). |
| `zetacode --desktop [cwd]` | npm/source install | Probes for a desktop install and opens its GUI; exits 1 listing probed paths when none is found. |

Mechanics:

- The desktop package ships a two-line shim (`resources/bin/zeta-d`, `.cmd` on Windows) that sets `ZETA_DESKTOP_ENTRY=1` and re-enters the bundled zetacode binary. The NSIS installer adds `resources\bin` to the user PATH (`build/installer.nsh` + `add-to-path.ps1`); the Linux installer symlinks `~/.local/bin/zeta-d`.
- Dispatch lives in `src/cli/desktop-entry.ts` (`dispatchDesktopEntry`), runs before profile bootstrap in `runCli`. In entry mode it resolves the GUI relative to the running binary (`<install>/resources/zeta` → `<install>` root; the staging folder keeps its literal `zeta` name — desktop-entry.ts treats that basename as the bundled-runtime marker); otherwise it probes `%LOCALAPPDATA%\Programs\Zeta`, `/opt/zeta-desktop`, `~/.local/lib/zeta-desktop`, and the macOS app locations. The GUI receives `--cwd=<dir>` and starts its service in that workspace.
- The bundled binary refuses standalone self-updates (`isDesktopBundledRuntime()` guard in `update-cli.ts`) — desktop installs update through the desktop updater, which replaces the whole bundle atomically.

## Native directory picker

Inside the desktop shell the embedded Web UI exposes `window.zetaStudioChrome.selectDirectory(startPath?)` (preload bridge in `desktop/src/preload.ts`, IPC handler `pi:select-directory`). The directory pickers show a **Browse…** button that opens the OS dialog when this bridge exists; in a plain browser they fall back to manual path entry (and the File System Access API where available). `GET /api/desktop/info` reports `{ desktop: boolean }` so renderer code can distinguish the embedded shell from remote browsers.