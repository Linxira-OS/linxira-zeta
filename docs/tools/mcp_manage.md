# mcp_manage

Manage Model Context Protocol (MCP) servers and admit on-demand MCP tools for the current session. Also exposes the small agent-callable switch for the workspace OpenDesign design bridge.

## Source

- Entry: `packages/coding-agent/src/tools/mcp-manage.ts`
- Model-facing prompt: `packages/coding-agent/src/prompts/tools/mcp-manage.md`
- Shared config/live logic: `packages/coding-agent/src/mcp/management.ts`
- Design bridge lifecycle/admin: `packages/coding-agent/src/design/lifecycle.ts`
- Built-in presets: `packages/coding-agent/src/mcp/presets.ts`
- Settings: `packages/coding-agent/src/mcp/settings.ts` (`mcp.presets.stylekit`, `mcp.presets.sculta`)
- Discovery provider: `packages/coding-agent/src/discovery/mcp-presets.ts`

## Registration / visibility

- Built-in name `mcp_manage`; registered in `BUILTIN_TOOLS` and available in every
  `tools.profile` tier (profile-exempt), but **discoverable**: under default
  `tools.commands`/`tools.xdev` it is mounted rather than shipped as a top-level
  schema, so the counted 4/5/12 built-in tiers are unchanged.
- Registered only for top-level sessions (`taskDepth === 0`, not a restricted
  subagent). `tools.disabled` removes it like every other tool, and live
  `tools.disabled` changes re-evaluate admission.
- The narrow `McpAdmin` and `DesignAdmin` callbacks are injected by the owning SDK
  session; subagents never receive the tool or either callback, and
  `MCPManagerApi` is not widened.
- Approval tier: `list`, `presets`, `servers`, `status`, `describe`, `design_status`
  are `read`; `install`, `enable`, `disable`, `remove`, `reload`, `request_tool`,
  `design_enable`, `design_disable` are `write`. No extra confirmation layer exists
  beyond normal tool approval/YOLO.

## Inputs

| Field | Type | Required | Description |
| --- | --- | ---: | --- |
| `action` | `"list" \| "presets" \| "servers" \| "status" \| "describe" \| "install" \| "enable" \| "disable" \| "remove" \| "reload" \| "request_tool" \| "design_status" \| "design_enable" \| "design_disable"` | Yes | Management operation. |
| `target` | `string` | Per action | Server name, preset id/server name, or exact `mcp__...` tool name. |
| `tool` | `string` | No | With `describe`: one tool name on the target server. Returns at most that one schema. |
| `preset` | `string` | No | Preset id for `install` (alias of `target` when no custom `url`/`command`). |
| `url` / `command` / `args` / `env` / `cwd` / `headers` / `transport` / `timeout` / `toolExposure` / `scope` | typed | No | Custom server definition for `install`; validated before any write. `url` must be http/https; `scope` defaults to `user`. |
| `oauth` | `{ clientId?, clientSecret?, authorizationUrl?, tokenUrl?, scope?, resource?, redirectUri?, callbackPort?, callbackPath?, prompt? }` | No | Explicit OAuth client/endpoint settings for an HTTP/SSE `install` (e.g. Slack hosted MCP). Both `authorizationUrl` and `tokenUrl` must be set together; URLs must be http/https. Never echoed in `describe`/tool output. |

## Actions

- `list` / `servers`: server names with status, transport, exposure, source,
  tool count, and admitted count only — **never tool schemas or tool lists**.
- `presets`: built-in presets (StyleKit, Sculta) with installed/shadowed/project-blocked
  state and tool counts. StyleKit tools stay on-demand; Sculta's four tools are exposed
  when the preset is enabled.
- `status`: compact preset/server/on-demand admission counts.
- `describe`: one server summary (tool names and summaries, no schemas) or one
  tool descriptor (with that tool's schema only). Exact `mcp__...` targets and
  `target`+`tool` select one tool; metadata from the preset is returned before
  the server connects.
- `install`: enable a built-in preset setting (user/global only; project
  provenance is refused), or install/update a custom stdio/http/sse server
  idempotently. Enabling `sculta` opts into the upstream `npx -y -p sculta-3d@0.4.7 sculta-mcp` GPL-3.0-or-later engine and may fetch it on first connect; Zeta does not bundle or distribute Sculta. Invalid configs fail before writing; a failed initial live
  connection rolls the config back, except an HTTP/SSE server with explicit
  `oauth` metadata whose connection fails with an OAuth challenge — its
  definition is kept and the result reports that `/mcp reauth <name>` is still
  required. For a hosted server that needs OAuth client metadata and browser
  authorization first — for example Slack (`https://mcp.slack.com/mcp`, no
  Dynamic Client Registration) — pass the `oauth` object with `clientId`/
  `clientSecret` and optional `authorizationUrl` (`https://slack.com/oauth/v2_user/authorize`),
  `tokenUrl` (`https://slack.com/api/oauth.v2.user.access`), `scope`, and
  `resource` (`https://mcp.slack.com`), then authorize with
  `/mcp reauth <name>` (or CLI print mode `zetacode -p '/mcp reauth <name>'`)
  and verify/reload. `mcp_manage` is not an inbound channel listener (Slack IM
  uses the separate `platform: slack` channel adapter; see
  [Channels](../channels.md#slack)).
- `enable` / `disable`: toggle a real user/project config entry when present;
  otherwise toggle the built-in preset setting (never shadow-writes `mcp.json`).
  Disabling a server disconnects it and clears its session admissions.
- `remove`: remove a custom config entry (or one scope), uninstall a preset, or
  refuse read-only discovered/foreign servers with guidance.
- `reload`: rediscover and reconnect the owned manager, or report no live manager.
- `request_tool`: admit exactly one on-demand MCP tool (`target` is the exact
  `mcp__...` name) for this session only. It requires that tool to be advertised
  with `toolExposure: "on-demand"`; admission survives manager refresh/reconnect,
  new `list_changed` tools stay unadmitted, and disabling the server clears it.
- `design_status`: report the workspace OpenDesign bridge switch
  (`.zeta/design.yml` path/config/validation error), the CLI/daemon/MCP status
  level, and whether `tools.disabled` currently blocks `design`. Returns counts and
  status only — never OpenDesign MCP schemas/tools.
- `design_enable`: enable the workspace bridge by writing `.zeta/design.yml`
  through the shared validated writer (canonical `od` defaults when absent,
  preserving existing custom command/args), reconcile the live `design` tool
  registration without restarting, and report status. Does not touch `mcp.json`
  or built-in MCP presets (StyleKit/Sculta) and never registers raw OpenDesign MCP tools.
- `design_disable`: disable the marker, close the cached OpenDesign MCP child for
  the workspace, and reconcile the live `design` tool out of the registry. This is
  the same behavior as `/design disable`.

## Output and errors

Read actions return JSON text for the agent; mutations return the human message
plus structured `details.result`. Errors are `ToolError`s with actionable text
(invalid URL/config, unknown target, project-layer refusal, connection failure
with rollback).
