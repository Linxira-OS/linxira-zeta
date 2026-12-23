Manage Model Context Protocol (MCP) servers and admit on-demand MCP tools for this session, and manage the workspace OpenDesign design bridge.

Use `list`, `presets`, `servers`, `status`, and `describe` to inspect configuration and one server or one tool descriptor at a time. Lists report server names and counts only; `describe` returns at most one schema (`target` as an exact `mcp__...` tool name, or `target` server + `tool`), never every schema at once.

- `list` — configured/discovered servers with status and tool counts.
- `presets` — built-in presets (StyleKit, Sculta) and whether installed/shadowed. When a 3D modeling request needs Sculta and no local server is configured, you may enable the built-in `sculta` preset with `install` (normal approval/YOLO rules apply); StyleKit remains design/style reference only.
- `servers` — alias of `list`.
- `status` — compact counts of presets, servers, and on-demand admissions.
- `describe` — one server summary (tool names/summaries, no schemas) or one tool descriptor with schema.
- `install` — install a built-in preset (`target` as preset id/server name; StyleKit is hosted, Sculta opts into the upstream `npx -y -p sculta-3d@0.4.7 sculta-mcp` GPL engine and may fetch it on first connect), or a custom server from `target` (name) plus `url` (http/sse) or `command`/`args` (stdio), optional `env`, `headers`, `cwd`, `timeout`, `toolExposure`, `scope`. HTTP/SSE servers that require manual OAuth client metadata (for example Slack hosted MCP at `https://mcp.slack.com/mcp`) accept an `oauth` object (`clientId`, `clientSecret`, `authorizationUrl`, `tokenUrl`, `scope`, `resource`, `redirectUri`, `callbackPort`, `callbackPath`, `prompt`); if the initial connection fails with an OAuth challenge the definition stays installed and the user/agent completes authorization with `/mcp reauth <name>`.
- `enable` / `disable` — toggle a preset (user/global setting) or a configured server; a real user/project config entry shadows the same-named preset.
- `remove` — uninstall a preset or remove a custom server config entry (optional `scope`); read-only discovered servers are refused with guidance.
- `reload` — rediscover and reconnect owned MCP servers.
- `request_tool` — admit exactly one on-demand MCP tool (`target` = exact `mcp__...` name) for this session only. Sibling on-demand tools stay unregistered, and the admission is cleared when its server is disabled.
- `design_status` — report the workspace OpenDesign bridge switch (`.zeta/design.yml`), CLI/daemon/MCP status levels, and whether `design` is blocked by `tools.disabled`.
- `design_enable` / `design_disable` — toggle the workspace OpenDesign bridge by writing `.zeta/design.yml` (canonical `od` defaults, preserving any existing custom command/args), reconcile the live `design` tool registration, and on disable close the cached OpenDesign MCP child. The `design` tool stays discoverable and never dumps raw OpenDesign MCP tools; enabling does not register anything in `mcp.json` or enable built-in MCP presets (StyleKit/Sculta).

The user's normal approval rules apply (no extra confirmation layer). Built-in presets never write `mcp.json`, and StyleKit and Sculta are normal MCP servers, not the OpenDesign design bridge.
