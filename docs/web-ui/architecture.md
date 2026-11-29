# Web UI architecture

> **Frozen snapshot note (2026-11-06).** This describes the retired `web-ui/`
> snapshot and its gateway. The shipped renderer is **Work Studio**
> (`retired/web-app/`); its host contract is `/api/v1/*` (see
> [`../zeta-serve-web.md`](../zeta-serve-web.md)). The gateway endpoints below are
> still served by `zetacode serve`.


Zeta's web interface is a standalone Next.js app (`web-ui/`) that talks to a
local runtime over HTTP. `zetacode serve` starts one Bun process that hosts three
backends and proxies them behind a single port, so the browser only ever sees
one origin.

## Process layout

```
Browser ── :43141 (Bun.serve, ZetaServer)
            ├─ /api/stats/*   → Stats Dashboard (:43147, @linxiraos/pi-stats)
            ├─ /api/*         → Web Gateway (in-process Bun handlers)
            └─ 其他           → Web UI Next.js (random internal port)
```

`ZetaServer` (`packages/coding-agent/src/server/zeta-server.ts`) is the single
entry point. Its `classifyRequest()` decides where each request goes:

| Route type  | Condition                                            | Target                       |
|-------------|------------------------------------------------------|------------------------------|
| `stats`     | `/api/stats*`, `/api/sync`, `/api/request/*`         | Stats Dashboard              |
| `gateway`   | `/api/*` not owned by Next (see below)               | Web Gateway (`webGatewayFetch`) |
| `webui`     | anything else (and Next-owned `/api/*`)              | Web UI Next.js child         |
| `unavailable` | no Web UI backend running                          | 503                          |

A few `/api/*` prefixes stay inside Next.js because they are pure Node code
with no runtime dependency (`/api/fs/`, `/api/files/`, `/api/cwd/`,
`/api/git/` — `status`/`diff` run locally and `branches`/`checkout`/`branch`
proxy to the gateway per request, `/api/home`, `/api/default-cwd`,
`/api/worktrees`, `/api/file-index`). Every other `/api/*` request is handed to
the Web Gateway.

The Web Gateway also exposes a standalone `127.0.0.1` listener
(`ZETA_WEB_GATEWAY_PORT`, default 43143) for `next dev`/`next start` access;
the main proxy dispatches in-process, so a busy gateway port only disables the
dev-mode listener, never the gateway itself. `zeta serve` starts that listener
on `--gateway-port` and injects the resulting origin (`ZETA_WEB_GATEWAY_URL`)
into the web-ui child, which is what Next-side rewrites and the request-time
gateway proxies (`/api/git/branches|checkout|branch`) resolve their target
from. Tracking is dispatched in-process by the listener (`classifyRequest`), so
its SSE stream is never bridged through Next.

## Web Gateway dispatch

`webGatewayFetch(req)` in `packages/coding-agent/src/server/web-gateway.ts`
routes by pathname regex. The full route table lives in that file as `*_RE`
constants:

- **Sessions** — `GET/PATCH/DELETE /api/sessions/:id`,
  `GET /api/sessions/:id/context`, `GET /api/sessions/:id/state`,
  `GET /api/sessions/:id/entries/:id/thinking`, `GET /api/sessions/:id/export`
- **Agents** — `POST /api/agent/new`, `GET /api/agent/:id`,
  `POST /api/agent/:id` (command RPC), `GET /api/agent/:id/events` (SSE),
  `GET /api/agent/running/events` (SSE)
- **Auth** — `GET /api/auth/all-providers`, `GET /api/auth/providers`,
  `GET/POST/DELETE /api/auth/api-key/:provider`,
  `GET/POST /api/auth/login/:provider`, `POST /api/auth/logout/:provider`
- **Models** — `GET /api/models`, `POST /api/models/import`,
  `PUT /api/models/default`, `GET/PUT /api/models-config`,
  `POST /api/models-config/test`
- **Skills** — `GET/PATCH /api/skills`, `POST /api/skills/install`,
  `POST /api/skills/search`, `POST /api/skills/check`,
  `POST /api/skills/update`
- **Open / Update / Plugins** — `GET /api/open/options`, `POST /api/open`,
  `GET /api/update/check`, `GET /api/update/download`,
  `GET /api/update/install`, `GET/POST /api/plugins`
- **Settings / Web config** — `GET/PUT /api/settings`,
  `POST /api/settings/reload`, `GET/PUT /api/web-config`
- **Docs** — `GET /api/docs/<path>` (packaged Markdown corpus; see
  `docs/web-ui/api.md`)
- **Channels** — `GET /api/channels/wechat/qrcode`,
  `POST /api/channels/wechat/reconnect`
- **Stats bridge** — `GET /api/agent/running/events` and the running-session
  registry keep the sidebar's live state in sync.

Unknown `/api/*` paths return 404 `{ "error": "Not implemented" }`.

## Live agent sessions

The gateway owns a module-level registry of live `AgentSessionWrapper`
instances (`web-gateway/agents.ts`), keyed by the persistent session id. A
wrapper translates between the runtime `AgentSession` API and the web-ui RPC
protocol:

- **Commands** — `POST /api/agent/:id` with a JSON body; every command is
  dispatched through `AgentSessionWrapper.send()` and wrapped in
  `{ success: true, data: <result> }` (or `{ error }` on failure). Command
  types include `prompt`, `steer`, `follow_up`, `abort`, `get_state`,
  `set_model`, `fork`, `navigate_tree`, `set_thinking_level`, `compact`,
  `set_session_name`, `get_session_stats`, `get_last_assistant_text`,
  `set_auto_compaction`, `clear_queue`, `get_tools`, `get_commands`,
  `set_tools`, `reload`, `abort_compaction`, `set_auto_retry`, `bash`,
  `abort_bash`, and `plan_approve`.
- **State** — `get_state` returns a snapshot including `planModeEnabled` /
  `planFilePath` / `planContent`, so the web UI can render the
  `PlanApproval` card for remote plan reviews.
- **Goal mode** — the wrapper owns a goal controller
  (`goals/continuation-controller.ts`) for its session: `plan_approve` arms goal
  mode under the plan's objective, and with `goal.continuationModes` containing
  `"web"` (the default for these hosts) each terminal `agent_end` may start a
  hidden `goal-continuation` turn, so an approved plan keeps executing without
  another operator prompt. `abort` stops that continuation, and
  `fork`/`navigate_tree`/`reload` run through the controller's session-change
  quiesce/reattach. See [`docs/plan-approval.md`](/docs/plan-approval.md).
- **Events** — `GET /api/agent/:id/events` is a Server-Sent Events stream
  (`text/event-stream`). The wrapper subscribes to the runtime session's
  `AgentSessionEvent`s and forwards each one as a `data: <json>` frame, plus a
  synthetic `connected` frame and a 30s comment heartbeat. The client
  (`web-ui/hooks/useAgentSession.ts`) uses these for live streaming, running
  state, queue updates, and extension UI.

`POST /api/agent/new` starts a session; `GET /api/agent/running/events`
streams the set of currently-running session ids to every connected client.

## Stats dashboard entry

The stats dashboard (`@linxiraos/pi-stats`, default
`http://127.0.0.1:<statsPort>`, started by `zetacode stats` or by
`zetacode serve`) is **not** a dock panel. It answers cross-session questions —
costs, models, providers, tools, frustration judge, gain, timeseries, session
traces — while the dock's context ring reports one live session, so the shell
keeps the dashboard as an action entry instead of a second "statistics" pane:

- the command palette's "Open stats dashboard" action, and
- the sidebar's "Today" usage line (whose numbers come from the dashboard's
  `/api/stats/overview?range=today`).

Both call `openStandaloneStats()` (`web-ui/lib/standalone-stats.ts`), which
resolves the origin through `GET /api/webui/stats-url` (the route reads
`NEXT_PUBLIC_STATS_URL`, injected at spawn time by `spawnWebUi(port, statsUrl)`
in `packages/coding-agent/src/commands/web-ui-launcher.ts`, and falls back to
the documented default), probes it, and opens it in its own tab. When nothing
answers, the shell's transient notice names the address and the command to
start it instead of leaving a dead tab.

## Settings client bridge

`web-ui/lib/settings-client.ts` is the browser-side client for the gateway's
`/api/settings` and `/api/web-config` endpoints. `fetchSettings(lang)` returns
the full settings catalog (tabs, groups, per-setting rows) with values and
localized labels — all label/description localization happens on the gateway
side, the client never builds its own translation table. `updateSetting(path,
value)` persists one setting by dot path; `fetchWebConfig()` /
`updateWebConfig(path, value)` do the same for the independent web-layer
config (`~/.zeta/agent/web.yml`, secrets masked on GET).
