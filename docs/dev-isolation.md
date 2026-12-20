# Development Isolation

A source checkout of Zeta must never read or write the state of an installed
Zeta: sessions, credentials, the serve registry, stats, tabs, the default
workspace, Electron `userData`, or the loopback service ports. This page defines
the dev mode that makes that separation explicit, reproducible, and verifiable.

The profile lives in two scripts:

- [`scripts/dev-isolation.ts`](../scripts/dev-isolation.ts) — the single source
  of truth (paths, ports, exported and cleared environment, audited gaps).
- [`scripts/dev-isolated.ts`](../scripts/dev-isolated.ts) — the launcher
  (`zeta`, `code`, `serve`, `pages`, `demo`, `stats`, `desktop`, `--print`,
  `--check`).

`bun run dev` and `bun run dev:timing` now run `code` through this launcher, so
plain development never attaches to or collides with the installed Zeta.

## Quick start

From the checkout root:

```sh
# Build the Team/Rooms/IM/Models/Board/Plugins pages bundle for `serve`.
bun run build:pages

# Inspect the resolved profile without launching anything.
bun run dev:isolated --print

# Standalone dev ZETA (local-first; never attaches to a host).
bun run dev:isolated:zeta

# Dev zeta code TUI in connected mode (aliases: cli/tui; dev:isolated default).
bun run dev:isolated:code

# Dev host + built HTML pages + stats dashboard + web gateway.
bun run dev:isolated:serve

# Live HTML pages dev server (Vite HMR, proxies API/health to the dev host).
bun run dev:isolated:pages

# Start dev serve if needed, then the pages Vite dev server.
bun run dev:isolated:demo

# Stats dashboard only (dev stats DB, dev stats port).
bun run dev:isolated:stats

# Desktop shell on dev Electron userData (requires a running dev serve).
bun run dev:isolated:desktop

# Guard: paths stay inside the dev root, ports stay off installed defaults.
bun run dev:isolated:check
```

Windows wrappers: `scripts\dev-isolated.cmd ...` or
`pwsh -File scripts\dev-isolated.ps1 ...`. POSIX wrapper:
`./scripts/dev-isolated.sh ...`. The wrappers only require `bun` on `PATH`.

Arguments after the mode are forwarded to the CLI/Vite, so ordinary flags work:

```sh
bun scripts/dev-isolated.ts serve --host 127.0.0.1
bun scripts/dev-isolated.ts zeta -p "explain this file"
bun scripts/dev-isolated.ts code --attach-new
bun scripts/dev-isolated.ts --check --json
```

## Development modes

| Mode | Entrypoint | What runs |
| --- | --- | --- |
| `zeta` | `packages/coding-agent/src/cli-standalone.ts` | Local-first ZETA TUI; never discovers, attaches to, or auto-starts a host. |
| `code` (aliases `cli`, `tui`, default) | `packages/coding-agent/src/cli.ts` | Connected-mode `zetacode` TUI using the dev host registry and dev ports. |
| `serve` | `zetacode serve` | Dev front door (`44141`), gateway (`44143`), stats (`44147`); serves built pages from this checkout. |
| `pages` | Vite | Live pages dev server on `44148`, proxying `/api` and `/health` to the dev front door. Requires a running dev `serve`. |
| `demo` | `serve` + Vite | Starts dev serve when needed, then the pages Vite dev server; Ctrl+C stops both. |
| `stats` | `zetacode stats` | Dev stats dashboard only on `44147`. |
| `desktop` | Electron shell | Dev `userData`; requires a running dev `serve`. |

`zeta` and `code` are the two entry shapes: `zeta` is the standalone local
agent, while `code` is the shared-host / connected TUI. Both run source from
this checkout against the isolated profile.

## Pages and HTML demo

`dev:isolated serve` serves the built bundle from
`terminal/dist/zeta-pages` (set through `ZETA_PAGES_DIR`) at `/`,
`/pages/*`, `/zeta-pages/*`, and the short entries `/home`, `/team`,
`/rooms`, `/im`, `/models`, `/board`, `/plugins`. Build it with:

```sh
bun run build:pages
```

For page development, `dev:isolated pages` starts Vite on
`http://127.0.0.1:44148/zeta-pages/` with HMR. Its `/api` and `/health` proxy
points at the dev front door (`http://127.0.0.1:44141`), never the installed
`43141/43143` services, so cookies, pairing, events, and the pages host stay on
the dev origin. Open a route such as:

- `http://127.0.0.1:44148/zeta-pages/home/`
- `http://127.0.0.1:44148/zeta-pages/team/`
- `http://127.0.0.1:44148/zeta-pages/rooms/`
- `http://127.0.0.1:44148/zeta-pages/im/`
- `http://127.0.0.1:44148/zeta-pages/models/`
- `http://127.0.0.1:44148/zeta-pages/board/`
- `http://127.0.0.1:44148/zeta-pages/plugins/`

On loopback, the pages host establishes a local session on the first
`/api/v1/bootstrap`, so the dev pages open without a pairing code unless
remote access is enabled in the dev config. In that case `serve` prints a fresh
pairing code; enter it on first open (or open `...#zeta-pair=<code>`).
`dev:isolated demo` is the one-command version: it starts dev serve if the dev
registry has no healthy instance, waits for `/api/server/identity`, launches
Vite, and stops both on Ctrl+C.

## What is isolated

| Variable | Dev value | Why |
| --- | --- | --- |
| `ZETA_CONFIG_DIR` | `.zeta-dev` | Moves the whole config root to `~/.zeta-dev`; a _relative_ dirname under home (absolute paths are rejected by the resolver). |
| `ZETA_PROFILE` | `dev` | Named profile under `~/.zeta-dev/profiles/dev`, so two dev profiles can coexist and the default profile is never entered. |
| `ZETA_CODING_AGENT_DIR` | `~/.zeta-dev/profiles/dev/agent` | Also read directly by the web gateway; the named profile itself ignores the override. |
| `ZETA_DEFAULT_WORKSPACE` | `~/.zeta-dev/workspace` | The coordinator workspace is otherwise hard-coded to `~/.zeta/workspace`. |
| `ZETA_SERVE_REGISTRY` | `~/.zeta-dev/serve.json` | Discovery (and the desktop shell) never adopts an installed serve instance. |
| `ZETA_SERVE_INSTANCE_DIR` | `~/.zeta-dev/serve` | Per-pid serve registrations stay in the dev root. |
| `ZETA_TRASH_DIR` | `~/.zeta-dev/trash/sessions` | Deleted-session trash stays inside the dev root. |
| `ZETA_WEB_PORT` | `44141` | Front-door default for `serve` and auto-started hosts. |
| `ZETA_STATS_PORT` | `44147` | Stats default for `serve`/`stats` and auto-started hosts. |
| `ZETA_WEB_GATEWAY_PORT` | `44143` | Gateway clients (`attach`, backend discovery) and auto-started hosts target the dev gateway. |
| `ZETA_GATEWAY_URL` | `http://127.0.0.1:44143` | Default `zetacode attach` target. |
| `ZETA_PAGES_DIR` | `<checkout>/terminal/dist/zeta-pages` | `serve` serves the bundle built from this checkout, not an installed copy. |
| `ZETA_PAGES_DEV_PORT` | `44148` | Vite dev-server port for `pages`/`demo`. |
| `ZETA_PAGES_PROXY_TARGET` | `http://127.0.0.1:44141` | Vite proxies `/api` and `/health` to the dev front door. |
| `ZETA_SERVE_COMMAND` | desktop mode only: this launcher's `serve` | If desktop discovery ever falls back to spawning, it spawns the dev launcher, never a production-port service. |

The port environment variables are also honored by `ensureHost`, `backend on`,
`daemon start`, `serve`, and `stats`, so a dev launch that auto-starts a host
binds `44141/44143/44147` rather than the installed defaults. Invalid values
fail loudly instead of silently falling back to installed ports.

On Linux/macOS the launcher also clears `XDG_DATA_HOME`, `XDG_STATE_HOME`, and
`XDG_CACHE_HOME` for the child. The resolver sends profile-independent roots
(daemon sockets, session-owner leases, plugin data) to `$XDG_*/zeta` when that
directory exists — which is the installed root. Clearing them pins those roots
to `~/.zeta-dev`.

It also clears inherited relocations that would point the child at production
state: `PI_PROFILE`, `PI_CONFIG_DIR`, `PI_CODING_AGENT_SESSION_DIR`,
`PI_NATIVES_DIR`, `ZETA_AUTORESEARCH_DB_DIR`, `ZETA_AUTH_BROKER_SNAPSHOT_CACHE`,
`ZETA_GITHUB_CACHE_DB`, `ZETA_COMMIT_CACHE_DB`, `ZETA_JUDGMENT_CACHE_DB`,
`ZETA_WORKTREE_DIR`, `ZETA_DAEMON_PROJECT_DIR`, `ZETA_DAEMON_RUNTIME_DIR`,
`ZETA_SESSION_TABS_FILE`, `ZETA_AGENT_PAGES_DIR`, `ZETA_ROOMS_DB`,
`ZETA_MESH_ROOT`, `ZETA_BACKEND_AUDIT_FILE`, `ZETA_BLOB_BROKER_CONFIG`,
`ZETA_BLOB_BROKER_SOCKET`, `ZETA_OWN_INSTANCE_BASE`, `ZETA_OWN_INSTANCE_ROOT`,
`ZETA_OWN_INSTANCE_ID`, `ZETA_BROWSER_CDP_URL`, `ZETA_STUDIO_PAIRING_CODE`,
`ZETA_SERVE_COMMAND`, `ZETA_SERVE_HOSTNAME`, `ZETA_SERVE_TLS_CERT`,
`ZETA_SERVE_TLS_KEY`. `ZETA_AUTH_BROKER_*` credentials are intentionally
inherited (a broker is not state under `~/.zeta`); its snapshot cache still
lands in the dev root.

### Dev paths

| State | Path |
| --- | --- |
| Config root | `~/.zeta-dev` |
| Profile root | `~/.zeta-dev/profiles/dev` |
| Agent dir | `~/.zeta-dev/profiles/dev/agent` |
| Stats DB | `~/.zeta-dev/profiles/dev/stats.db` (derived) |
| Serve registry | `~/.zeta-dev/serve.json` |
| Serve instance dir | `~/.zeta-dev/serve` |
| Session tabs | `~/.zeta-dev/profiles/dev/serve/state/tabs.json` |
| Session trash | `~/.zeta-dev/trash/sessions` |
| Default workspace | `~/.zeta-dev/workspace` |
| Desktop `userData` | `~/.zeta-dev/desktop-user-data` |
| Pages bundle (`serve`) | `<checkout>/terminal/dist/zeta-pages` |

## Ports

| Service | Installed Zeta | Dev profile | Notes |
| --- | --- | --- | --- |
| Web UI / API | `43141` | `44141` | Distinct origin: browser storage/cookies do not mix. |
| Web gateway | `43143` | `44143` | `ZETA_WEB_GATEWAY_PORT` + `ZETA_GATEWAY_URL`. |
| Stats dashboard | `43147` | `44147` | `serve --stats-port` / `stats --port`. |
| Pages dev server | — | `44148` | Vite HMR; proxies `/api` + `/health` to `44141`. |
| Browser relay | `43153` | `43153` | **Gap:** compile-time constant, no env override. |

The launcher passes the ports explicitly to `serve` (`--web-port`,
`--gateway-port`, `--stats-port`, `--no-browser`) and sets the port env
variables for auto-start paths. The dev origin `http://127.0.0.1:44141` is a
different browser origin from the installed `http://127.0.0.1:43141`, so local
storage, cookies, and service workers cannot leak between them.

## Desktop shell

The Electron shell is a standalone npm project (`desktop/`) and is not built
with the workspace. Its state is isolated two ways:

1. Launch with `--user-data-dir=~/.zeta-dev/desktop-user-data`, set by the
   launcher's `desktop` mode (Electron/Chromium switch that moves
   `app.getPath("userData")`).
2. Inherited `ZETA_SERVE_REGISTRY` points the shell's discovery at the dev
   registry, so it adopts the dev `serve` instance instead of the installed one.

The shell's own spawn fallback is pinned to production ports in
`desktop/src/main.ts`, so `desktop` mode requires a dev `serve` to be running:

```sh
# Terminal 1
bun run dev:isolated serve

# Terminal 2
npm ci --prefix desktop && npm run build --prefix desktop
bun run dev:isolated desktop
```

## Running production alongside it

- Installed CLI/TUI: run `zetacode` or `zeta` normally, without any `ZETA_*`
  overrides. The dev profile does not mutate `~/.zeta`, so installed sessions
  and credentials are unaffected.
- Dev standalone ZETA: `bun run dev:isolated:zeta` — never attaches to a host.
- Dev zeta code: `bun run dev:isolated:code` — discovers only the dev serve
  registry and uses `44141/44143/44147`; if no dev host runs it may auto-start
  one there instead of touching the installed ports.
- Installed desktop: launch the installed app; it uses its own `userData` and
  the default serve registry.
- Installed `serve`: `zetacode serve` keeps `43141/43143/43147`; the dev stack
  uses `44141/44143/44147` plus `44148` for Vite and its own registry, so both
  can run at once.
- Never run the dev launcher with `ZETA_CONFIG_DIR=.zeta`; the guard fails if a
  resolved path lands inside the production root.

## Reset dev data

```sh
# POSIX
rm -rf ~/.zeta-dev

# PowerShell
Remove-Item -Recurse -Force "$HOME\.zeta-dev"
```

Deleting `~/.zeta-dev` removes dev sessions, dev credentials, stats, tabs, the
dev workspace, and dev desktop settings. It never touches `~/.zeta`. To reset
only one store, delete that path from the table above (for example
`~/.zeta-dev/serve.json` after a stale registration).

## Authentication

Provider credentials are stored in the profile's `agent.db`, so the dev profile
starts unauthenticated. Run `/login` once in the dev profile (it writes only to
`~/.zeta-dev`). To reuse a remote auth broker, export the usual
`ZETA_AUTH_BROKER_URL` / `ZETA_AUTH_BROKER_TOKEN` before launching; they are
inherited, while the broker snapshot cache is relocated into the dev root. API
keys exported in the shell, project `.env`, `~/.zeta-dev/.env`, or `~/.env` are
read normally. Dev serve generates a fresh HTML-pages pairing code on each
start; inherited production pairing codes are cleared.

## Audited gaps

These are verified limits of the current code; the launcher does not fake a
variable that does not exist.

| Gap | Behavior | Workaround |
| --- | --- | --- |
| Stats DB override | No `ZETA_STATS_DB` exists. `getStatsDbPath()` is `<profile root>/stats.db`, so the dev root isolates it but a repo-local stats DB cannot be selected. | Keep the dev config root; do not invent `ZETA_STATS_DB`. |
| Browser relay port | `ZETA_BROWSER_RELAY_PORT` is the constant `43153`, not an env knob. | Run only one relay (installed or dev) at a time. |
| LSP shared config | `loadConfig()` reads `~/.zeta/lsp.json` unconditionally (read-only). | Put dev-only servers in the project's `.zeta/lsp.*`; project files win. |
| Browser state save | `tab.saveState()` without an explicit path writes `~/.zeta/browser-state/<tab>.json`. | Pass a path when saving from the dev profile. |
| Home dotenv | `$env` still reads `~/.env` for unset keys (read-only). | Prefer `~/.zeta-dev/.env` for dev overrides; shell exports win. |
| Provider auth | Credentials are per-profile (`agent.db`). | `/login` in the dev profile, or inherit `ZETA_AUTH_BROKER_*`. |

## Verification

```sh
bun run dev:isolated --print   # resolved matrix
bun run dev:isolated --check   # paths/ports guard
bun test scripts/dev-isolation.test.ts packages/coding-agent/test/backend-ports.test.ts
bun run build:pages            # verify the HTML pages bundle builds
```

`scripts/check-dev-isolation.ts` resolves the profile again through the real
`packages/utils/src/dirs.ts` resolver in a child process and fails when any
resolved path (config root, agent dir, stats DB, team DB, session tabs, daemon
runtime, session owners, plugins) leaves `~/.zeta-dev` or enters `~/.zeta`. CI
runs the guard and the unit test on every PR.

## Warnings

- `ZETA_CONFIG_DIR` is a relative path joined to home; the resolver rejects
  absolute paths. A relative path may climb with `..` (tests relocate the root
  under a temp directory that way).
- Do not run two dev `serve` stacks or two Vite page servers on the same ports.
  The dev stack is separate from production by construction; the shared browser
  relay port is the one exception.
- The dev profile's data is disposable. Never point `ZETA_CONFIG_DIR` at
  `.zeta`, and never copy `~/.zeta-dev` over `~/.zeta`.
- `serve` serves the built bundle from `terminal/dist/zeta-pages`; if it is
  missing, `serve` prints the build instruction and serves the placeholder
  page. Use `dev:isolated pages` or `dev:isolated demo` for live source edits.
