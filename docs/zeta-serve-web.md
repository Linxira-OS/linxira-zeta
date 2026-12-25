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
| `/pages/resume/`, `/resume` | Session resume/history (active/archived list, search, show-hidden, read-only transcript, confirmed storage cleanup) |
| `/pages/team/`, `/team` | Team graph workspace |
| `/pages/rooms/`, `/rooms` | Rooms |
| `/pages/im/`, `/im` | IM runtime |
| `/pages/models/`, `/models` | Read-only model control (providers, roles, fallbacks, typed models, Blueprint) |
| `/pages/board/`, `/board` | User project board (`.zeta/board/`, drag/drop, keyboard moves, project root selector) |
| `/pages/plugins/`, `/plugins` | Full plugin management (installed npm/git/link/marketplace plugins: list, enable/disable, install, update, uninstall) |
| `/pages/settings/`, `/settings` | Settings (runtime, remote access/2FA, channels, models, plugins; existing gateway/pages settings contracts) |

Open a page from the terminal after starting `zetacode serve`:

- for local page development, run `bun run dev:isolated:demo` (or
  `bun run dev:isolated:serve` + `bun run dev:isolated:pages`) to use the
  isolated checkout profile and Vite dev server without touching an installed
  Zeta; see [Development Isolation](dev-isolation.md);
- interactive TUI: `/pages <home|resume|team|rooms|im|models|board|plugins|settings>`; bare `/pages`
  opens `home`;
- CLI: `zetacode pages open <home|resume|team|rooms|im|models|board|plugins|settings>` (`--print` prints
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
`pages: {home, resume, team, rooms, im, models, board, plugins, settings}` **only when the bundle actually resolves**
(`resolvePagesDir()` finds `index.html`); without a build the `pages` field is
omitted so clients are not sent to a placeholder. `/api/board*` backs the board
page, and `/api/models/control` backs the model page and never returns
credentials. The pages use the normal `/api/*` cookies, CSRF and event socket;
they are not the retired Work Studio renderer.

### Embeddable conversation rail (`?embed=rail`)

`/pages/resume?embed=rail` (and `/resume?embed=rail`) renders the Resume session
list alone for an embedding shell's left-rail **Conversations** section or a
mobile drawer: search, active/archived, show-hidden, count, refresh and rows. It
does not render the page header or the transcript panel, and never calls
`conversation.open`, so an embed cannot resume, steer or delete a session.

- `hostOrigin`: the embedding shell's absolute `http(s)` origin. Without it (or
  with an invalid value) the rail posts to its own origin; pass
  `hostOrigin=*` only when the shell explicitly accepts any parent.
- A row click posts `{ type: "zeta.pages.agent-open", sessionId, historyId }`
  to `hostOrigin`; the shell opens or focuses that agent. The message carries
  ids only.
- Opening the embed URL directly falls back to the full `/resume` page.
- Contract: ADR-0200 as amended by ADR-0205. The Terminal-owned left rail
  embeds this list in every layout (Tiled when opened, always open in Sidebar
  and Studio); Terminal tabs move between the top strip and the rail so one tab
  never has two chromes; the right Agents dock is retired. The agent keeps
  width authority (`display.chatStyle`), and the shell only supplies the
  available width.

### Resume storage cleanup

The full `/resume` page lists old, large or long **active** sessions above the
history rows (largest first, then oldest): at least seven days since last use,
and either 30 days old, a transcript of 8 MiB or more, or 200+ messages. Pinned,
IM and archived sessions are never suggested. Every row shows its age, transcript
size and message count, using the same `history.list` read model (the Host
derives size from the existing gateway session listing; there is no second
store).

- **Delete content** confirms with “删除内容，保留历史用量” and calls
  `session.delete` without `purgeUsage`: the transcript and its artifacts are
  removed, while the token usage facts in `stats.db` stay. This is the safe
  default for both the TUI `/delete yes` and this page.
- **Erase usage** is a separate, explicitly labelled advanced action. It calls
  `session.delete` with `purgeUsage: true`, which also erases the retained
  `messages` rows and the session rollup. A remote (non-loopback) caller needs
  a fresh ten-minute 2FA step-up for this variant; an ordinary remote write only
  needs the twelve-hour write window. Local callers are never challenged.
- The embeddable rail never shows the cleanup review and never deletes.

This feature is session cleanup, not context compaction: no copy or control for
it uses “压缩” / “compact”.

## Fallback pages bundle and host (same origin)

`zetacode serve` serves the scoped Team/Rooms/IM/Models/Board bundle from
`ZETA_PAGES_DIR` (or the packaged `dist/zeta-pages` build) on the same origin.
It does not serve the retired Work Studio renderer (`retired/web-app/`), and
there is no Next/Electron child process.

- `/` serves Team Home when the bundle is present. `/zeta-pages/*` is the
  mounted bundle path; `/pages/*` and the short `/home`, `/team`, `/rooms`,
  `/im`, `/models`, `/board`, `/plugins`, `/settings` entries are stable aliases.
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

Loopback cookies are shared across every port on `127.0.0.1`, so a
`pages_session` minted by another local Serve/profile can arrive stale. On a
plain local install (remote access off), such a cookie on a genuine local
socket gets the same implicit local authority as a cookie-less request:
bootstrap replaces it with a fresh local session cookie and CSRF token instead
of answering `401` and bouncing the page to pairing. Once remote access is
configured, a stale or revoked cookie still fails closed (`401`); an invalid
cookie never falls back to a machine or device token.

Both same-origin listeners that accept the upgrade — the main `serve` listener
and the Web Gateway — register the socket with the pages host on open and
detach it on close. Command outcomes (`command.receipt`, or `state.changed` when
there is no result payload) are emitted to the session's registered sockets
before the `202` acknowledgement returns. A socket whose upgrade succeeds but is
never registered opens normally and then receives no events.

Successful gateway writes to settings, models, plugins, `web-config` and board
data publish an internal state-invalidation event (process-local, no new wire
event kind). Open page sockets receive the existing `state.changed` frame for
invalidation, and live attached sessions bump their state version so TUI/SSE
clients re-read the same state; external CLI writes that bypass the gateway
remain visible after the next reload/refresh. The `zeta-pages` client tracks the
host event `authorityEpoch` and event cursor: duplicate frames coalesce, and an
epoch change, cursor gap, event-socket reconnect or server `resync.required`
triggers one local bootstrap/read-model resync rather than silently missing a
mutation. Models, Board, Plugins, Team Home and Rooms refresh on invalidation;
Team Home also renders a native usage panel from `usage.get` (daily totals,
model breakdown, today's hourly series, honest unavailable states) and opens the
Stats dashboard through `stats.dashboard` / `usage.openDashboard`.

**Backend tabs and Settings operations (ADR-0183).** The pages contract exposes
`tabs.list` and commands `tabs.open`, `tabs.activate`, `tabs.close` mapped to
the backend-owned `SessionTabsRegistry` (`tabs.json`) rather than a second web
tab store. Activating/opening updates the shared active session and pages
selection; closing only detaches the view and never stops the backend session;
stale revisions return `STATE_VERSION_CONFLICT` and mutations emit existing
invalidation/`state.changed`. The `/settings` page uses `settings.panel.get`
(schema labels/groups/types/values with credential rows always redacted and
read-only) and `settings.panel.set` (validated gateway writer) to edit the same
settings as TUI/TSP without a web-only config store; unknown/credential paths
are rejected and complex rows fall back safely. Same-origin zeta-pages and
Stats use canonical `zeta.theme` (`system | light | dark`, default `system`)
with one-time legacy-key migration.

Per-device credentials live on the gateway surface (see
[Remote access](./remote-workspaces.md#device-tokens-per-device-revocation)):

| Route | Auth | Purpose |
|---|---|---|
| `GET /api/remote/devices` | remote-access gate | `{devices, currentDeviceId, legacyTokenActive}` — never a token or hash; rows carry `twoFactor` and an optional `endpointFingerprint` |
| `DELETE /api/remote/devices/:id` | gate + `write` scope | Revoke one device (idempotent; 404 for an unknown id) |
| `POST /api/remote/devices/revoke-all` | gate + `write` scope | `{keepCurrent?: boolean}` — revoke every device, optionally sparing the caller |
| `PUT /api/remote/devices/:id/two-factor` | gate + `write` scope + local/10-min step-up | `{policy: "inherit" or "required"}` — per-device 2FA opt-in; no `off` |

Two-factor (TOTP) guards remote device access (never IM credentials). Once
enrollment exists and `required` is true, **every gateway write route** is
covered by the 12-hour write window, with the stricter 10-minute step-up kept
for device/token lifecycle and `/api/remote/pairing`; verify, pairing and other
credential-self routes are exempt because they obtain the grant, and a
genuinely local caller is never challenged. A device whose own policy is
`required` gets the same gate even while the global `required` flag is off; a
required device with no enrolled secret answers
`403 {error: "two_factor_required", reason: "not_enrolled"}` instead of passing.
Pages `/api/v1/command` (plus artifact/memory writes) keeps the same write gate.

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
`GET /api/remote/pairing` returns
`{url, code, expiresAt, payload, svg, endpointFingerprint, endpointFingerprintReason}`
and never the machine token. When the listener terminates TLS itself and the advertised origin is that
listener (no forwarding header, no proxy/`publicUrl`/`?url=` elsewhere), the
payload fragment also carries `zeta-fingerprint=sha256:<64 hex>` (the
certificate SPKI, snapshotted at listener start). Plain HTTP answers `no_tls`,
a proxy/foreign origin or forwarded request answers `proxy_unverified`, and an
unreadable certificate answers `certificate_unreadable`. Only the certificate
is read — the private key is never parsed or returned — and a phone may send
the pin back as `device.endpointFingerprint` on `POST /api/v1/pair`; a
mismatch is a `409` before the pairing code is spent. The pin is displayed and
recorded at pairing; S2 does not enforce it again on reconnect. Bodies are capped at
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

During renderer development, `vite dev` resolves its proxy target at startup
instead of trusting one static port: it probes `ZETA_PAGES_PROXY_TARGET`, then
the live `webUrl` recorded in `ZETA_SERVE_REGISTRY`, then
`ZETA_WEB_GATEWAY_PORT` (falling back to the default gateway port `43143`), and
uses the first candidate whose `/api/server/identity` answers as Zeta (falling
back to the first configured target when none answers). `/api` and `/health`
are forwarded there, so a dev serve started on an explicit or isolated port
still serves the same host contract to the dev page. The pages resolve
`/api/v1/*` against the document origin, share that Serve base for gateway REST
helpers, retry one network-rejected read, and report an unreachable Serve
origin with the page origin instead of a bare "Failed to fetch".

## Same-origin Stats Dashboard (`/stats/`)

The main `serve` listener reverse-proxies `/stats` and `/stats/*` to the local
Stats Dashboard origin (`identity.statsUrl`). `/stats` and `/stats/` open the
dashboard shell; `/stats/api/*` reaches the dashboard API and the SSE stream
(`/stats/api/events`) on the same origin, so the pages CSP's `frame-src 'self'`
and `connect-src 'self'` permit embedding/navigation without opening the
standalone stats port. The proxy preserves method, query, headers (dropping
hop-by-hop headers and the browser `Origin`), and request body, forces the
upstream `Host` to the loopback dashboard (its DNS-rebinding guard never sees a
public host), and forwards response MIME types. Bun's transparent fetch
decompression is normalized by removing stale `Content-Encoding`/`Content-Length`
headers; SSE streams pass through without buffering.

The dashboard client is base-path-aware: the proxy stamps
`x-zeta-stats-base: /stats` onto the upstream request, the dashboard shell adds
`<base href="/stats/">` and `window.__ZETA_STATS_BASE__="/stats"`, and the built
HTML references relative assets (`./index.js`, `./index.css`, `./favicon.ico`;
no CDN). The client's API and event stream therefore use `/stats/api/*` under
the proxy and `/api/*` on the standalone port. Because the dashboard is
same-origin under Serve, it shares the canonical `zeta.theme` preference and
legacy migration. The existing `/api/stats/*` (plus `/api/sync` and
`/api/request/*`) ingress and the standalone Stats port (`--stats-port`) remain
usable; both routes share the same remote-access gate (loopback or a live
credential; forwarded requests need a credential).

With `--web-only` (no dashboard) `/stats` and `/api/stats*` answer
`503 {"error":"stats_disabled"}`. When the configured dashboard is unreachable
the proxy answers `502 {"error":"stats_unavailable"}` with `Cache-Control:
no-store` instead of a fake page. Unsafe paths (encoded traversal, backslashes,
NUL/control bytes, protocol-relative targets) are rejected before dialing.

## `zetacode serve`

Start the Stats Dashboard, Web Gateway, and the scoped pages front door
together (or only one side with `--stats-only` / `--web-only`).

```bash
zetacode serve
```

### Flags

| Flag | Short | Default | Description |
|---|---|---|---|
| `--stats-port` | `-s` | `43147` | Port for the Stats Dashboard |
| `--web-port` | `-w` | `43141` | HTTP front-door port (pages, Pages host, API) |
| `--gateway-port` | `-g` | `43143` | Port for the loopback Web Gateway listener |
| `--no-browser` | — | `true` | Don't open the browser automatically (the default) |
| `--stats-only` | — | `false` | Start only Stats Dashboard (no HTTP front door/pages; publishes no discovery record) |
| `--web-only` | — | `false` | Start only the HTTP front door (no Stats Dashboard; `/api/stats*` answers `503 {"error":"stats_disabled"}`) |
| `--own-instance` | — | — | Isolated own-instance runtime root (per-pid registration, own ports, exempt from the single-profile lock) |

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

`zetacode serve` uses `ZetaServer` under the hood. A normal instance:

1. Claims the single-Serve ownership record (`serve-owner.json`) before any
   listener binds.
2. Starts the Stats Dashboard on `--stats-port` (unless `--web-only`).
3. Starts the loopback Web Gateway listener on `--gateway-port` (unless
   `--stats-only`).
4. Starts the main `Bun.serve` front door on `--web-port`, serving the scoped
   pages bundle and dispatching `/health` and `/api/v1/*` to the Pages host,
   `/api/*` to the gateway, and `/api/stats/*` plus same-origin `/stats` /
   `/stats/*` to the Stats Dashboard.
5. Publishes its identity and registration once the listener is bound, so a
   probe can never find an instance that does not answer yet.

`--stats-only` runs only the Stats Dashboard and publishes no discovery record;
`--web-only` answers `/stats` and `/api/stats*` with `503 {"error":"stats_disabled"}`. See
[zeta-server.md](./zeta-server.md) for the full server architecture.

## Single Serve ownership and instance discovery (ADR-0180)

One machine profile (the config root, or the directory of `ZETA_SERVE_REGISTRY`
for tests/portable installs) runs **one** ordinary `zetacode serve`. It is the
browser/pages ingress and the reverse-control authority that keeps Zeta Code and
the web pages on the same state. Standalone `zeta`/`zetacode` remain complete
single-process agents and never auto-spawn or attach a Serve (ADR-0139);
browser and external-page integration requires the one Serve.

- **Ownership record** — a non-isolated `ZetaServer` claims
  `<registry dir>/serve-owner.json` exclusively (`wx`, `0600`) before binding
  any listener. It holds `{ pid, version, startedAt, webUrl, statsUrl,
  gatewayUrl, cwd }`. A live owner is never evicted; a dead pid or unreadable
  torn record is stale and may be replaced. Ownership is released only after
  listeners stop. Isolated `--own-instance <dir>` runtimes (used by CLI-owned
  `--backend-own` runs) are exempt and keep their own ports/runtime root; they
  are not a second browser/pages Serve.
- **Registration files** — a running ordinary `zetacode serve` publishes the
  compatibility `serve.json` (`<config root>/serve.json`; `ZETA_SERVE_REGISTRY`
  overrides the path) with `{ pid, webUrl, statsUrl, gatewayUrl, version,
  startedAt, cwd }`, and every live instance (including isolated own backends)
  publishes a per-pid file under `<config root>/serve/<pid>.json`
  (`ZETA_SERVE_INSTANCE_DIR` overrides). Files are written atomically and
  owner-only (`0600`) after the port is bound, and removed on a clean shutdown.
  A registration whose `pid` is gone is stale: the next start deletes it (and
  says so) instead of trusting it, while unparsable records are left alone
  because they may belong to another build. Own (`own: true`) records stay
  private to their owning pid and are never visible to unrelated discovery.
  `--stats-only` publishes no discovery record (it serves no identity endpoint
  to confirm) but still participates in the ownership claim so two Serve
  processes cannot race one profile.
- **Identity probe** — `GET /api/server/identity` reports
  `{ app: "zeta", version, pid, startedAt, webUrl, statsUrl, gatewayUrl, pages }`
  from the serving process, so a newcomer can tell *whose* port it is and *which
  version* answers there. It rides the existing gateway access gate: a
  non-loopback caller still needs `remote.token`.
- **Discovery** — before binding, `zetacode serve` probes the URL it is about to
  bind and every live visible registration in this profile, including explicit
  port and per-pid records. Probing the registered URLs (not only the
  compatibility `serve.json`) is what enforces the single owner even after an
  explicit-port launch.
- **Same version + healthy** — the newcomer does not start a second listener.
  `zetacode serve` prints the running instance's URLs and exits `0`; the desktop
  shell points its window at the running instance and spawns nothing. The
  desktop also survives a broken launcher resolution in that case, because
  discovery needs no binary.
- **Different version** — the profile is *not* taken over silently. `zetacode
  serve` prints the running and expected versions with the options (stop the old
  instance, or use an isolated own-instance backend) and exits `1`; the desktop
  shell shows the same choice instead of failing later with a bind error.
- **Explicit ports** — an ordinary launch with `--web-port`/`--gateway-port`
  does not bypass ownership: a live owner still means reuse or version refusal.
  The only way to run a second listener is an explicit isolated
  `--own-instance <empty-dir>` runtime on fresh ports, intended for a
  CLI-owned backend rather than for serving pages/control plane: external pages
  always connect to the one ordinary Serve.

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