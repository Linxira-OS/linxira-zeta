# ACP server

`zetacode acp` exposes Zeta as an **Agent Client Protocol (ACP) server** over
stdio. Any ACP-capable editor/host can launch it as a normal child process and
drive a Zeta session without using the TUI.

ACP is the protocol boundary; it is not the in-process SDK. Use ACP when the
host is a separate process or language, and use the [SDK](./sdk.md) when you are
embedding Zeta in a Bun process.

## Quick start

```bash
# A host launches this as a stdio child; it prints no TUI.
zetacode acp --cwd /path/to/workspace
```

The host writes newline-delimited JSON-RPC to stdin and reads replies/events
from stdout. A minimal handshake is:

```json
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":1}}
{"jsonrpc":"2.0","id":2,"method":"session/new","params":{"cwd":"/path/to/workspace","mcpServers":[]}}
{"jsonrpc":"2.0","id":3,"method":"session/prompt","params":{"sessionId":"<id>","prompt":[{"type":"text","text":"Summarize this repository"}]}}
```

The exact ACP request/response schema is owned by the upstream
[Agent Client Protocol](https://agentclientprotocol.com/) specification. Zeta
implements the ACP surface in `packages/coding-agent/src/modes/acp/`; the
stdio entry point is `zetacode acp`.

## Host mode vs standalone lifecycle

`zetacode acp` has two session-lifecycle modes, chosen at startup:

- **Host mode (default when `backend.enabled` is on, which is the default).**
  `initialize` connects the ACP server to the machine-wide Zeta host through the
  web gateway (starting/reusing it like an interactive launch). `session/new`,
  `session/load`, prompts, cancel, fork, model/thinking changes and tool calls
  run on the host; the host owns the transcript and session lifetime. Closing
  the ACP server does not end host-owned sessions; a host that cannot be
  started/answered or is incompatible is a startup failure, never a silent
  local fallback. Host sessions created by the ACP adapter carry the explicit
  dev-plugins capability,
  so the Main-agent `plugin_manager` dev lifecycle works there as in the TUI.
- **Local ACP lifecycle (`--standalone`, or `backend.enabled: false`).**
  The ACP process owns its sessions locally: `session/new` constructs an
  in-process `AgentSession`, and closing the ACP process ends that lifecycle.
  Local ACP sessions also enable the dev-plugin lifecycle. `session/load` only
  works when this process's local store can supply the session reference.

RPC mode (`--mode rpc`/`rpc-ui`) is separate and intentionally local: explicit
`--backend`/`--attach*` flags are rejected rather than half-implemented, so use
ACP when a protocol host should share backend-owned sessions.

## What is supported

- `initialize` and protocol negotiation
- `session/new`, session ids, and `session/load`/resume where the ACP client
  supplies the session reference
- prompt turns, streaming updates, cancellation, and session teardown
- model and thinking-level selection
- tool-call updates and `session/request_permission` (approval cards)
- slash commands and extension UI requests exposed by Zeta's ACP bridge
- plan review and elicitation bridges where the client advertises support

ACP is headless: there is no TUI composer, no terminal key handling, and no
local approval dialog. The client owns the UI; Zeta asks for permission through
ACP.

## Loading a session

`session/load` replays the transcript to the client as `session/update`
notifications before it answers: user and assistant text, thinking, and tool
calls (`tool_call`, then `tool_call_update` with the result) in transcript
order. In host mode the replayed transcript is the same context window the web
conversation shows (`GET /api/sessions/:id`), so a host-owned session opens
with its history instead of an empty transcript. Internal and synthetic
messages (developer reminders, agent-attributed steers, hidden custom
notices) are never replayed.

Replay is bounded at 2,000 messages per load, newest kept, so a pathological
transcript cannot hold the load request open indefinitely. The omission is not
silent: the client first receives one `user_message_chunk` stating how many
earlier messages were left out. `session/new` never replays, and
`session/resume` reconnects without replaying history — ACP resume semantics
assume the client still holds it.

## Permissions

An ACP client receives `session/request_permission` for tool calls that need a
grant. `tools.approvalMode: yolo` skips ordinary Zeta prompts, but destructive
operations and explicit prompt policies can still require a client grant. See
[Approval mode](./approval-mode.md#acp-sessions).

The ACP session uses the normal settings resolver:

```text
global ~/.zeta/agent/config.yml
  -> project config for the ACP cwd
  -> --config overlays
  -> runtime flags
```

Per-session approval policy is not a standard ACP `session/new` field. If a
host needs a different policy, launch a separate `zetacode acp` process with
`--approval-mode`, `--yolo`, or a `--config` overlay.

## Choosing a transport

| Surface | Use it for | Process/transport |
|---|---|---|
| SDK | Embed Zeta in a Bun process; direct state/event/tool access | in-process |
| ACP | Editor or third-party host; standard agent-client protocol | child process + stdio JSON-RPC |
| RPC | Long-lived host/backend control; sessions and gateway | WebSocket / gateway |
| Print | One-shot automation, scripts, CI | stdout |

The SDK, ACP, and RPC paths share the session/agent loop; they differ in the
transport and UI hooks. An ACP host does not need to understand Zeta's TUI or
TSP.

## Resume and ownership

A session created through `zetacode acp` is owned by that ACP process's
session store. Closing the process ends the host-owned session lifecycle;
`session/load`/resume only works when the ACP client supplies a valid session
reference and the backing store is available. Do not infer that an external
host's conversation history is Zeta history: a host may keep its own ACP
journal separate from `~/.zeta/agent/sessions`.

## Host integration

To make an external product list Zeta as an agent, the product needs its own
agent descriptor/catalog entry that launches:

```text
zetacode acp
```

Zeta cannot register itself into a closed host catalog from inside the ACP
process. Host-side adapters are separate work; the ACP server contract is the
stable boundary.

## External ACP agents

The reverse direction: Zeta Terminal's AI panel is itself an ACP **client**, so
the agent behind it does not have to be Zeta.

Today the panel launches exactly one agent — a bundled `zetacode` (or
`ZETACODE_PATH`, or `zetacode` on `PATH`) started as `zetacode acp`. There is no
chooser yet, and no copy of Codex, Claude, or Pi is shipped inside the app:
those agents install themselves on the user's machine, and driving one is a
detection-and-consent step, never a bundled dependency.

The client side of the protocol is already in place: the panel performs
`initialize`, opens sessions with `session/new` or `session/load`, lists them
with `session/list`, sends prompts and cancellations, and switches
model/thinking through `session/set_config_option`. An ACP agent's model list,
config options, and session list therefore already have somewhere to land in the
panel; what an external agent still needs is a way to be selected and signed in
to, which is not built.

One piece is not visible yet: when an agent advertises its slash commands
(`available_commands_update`), the panel receives and stores the list but does
not render it. Nothing is lost or rejected — the commands are simply not in the
UI.

See [`../document/acp-external-agents.md`](../document/acp-external-agents.md)
for the internal inventory of what each side supports and the open decisions.

## Conformance checks

```bash
# ACP protocol/unit tests
bun test packages/coding-agent/test/acp-agent.test.ts

# Host smoke: initialize -> session/new -> prompt
printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":1}}' \
  | zetacode acp --no-session
```

For a full host test, keep the process open and send the JSON-RPC sequence
above. A process that exits before `initialize` is usually a missing model/auth
configuration or an argument error; check stderr.
