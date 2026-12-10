# 0126. ACP is a host client, not a second agent loop

- **Status:** Accepted
- **Date:** 2026-12-10
- **Deciders:** Zeta owner
- **Links:** [Host ownership](0125-zetacode-host-owns-sessions.md), [TSP host](0116-tsp-zeta-host-not-tern-parity.md), [Terminal ACP client](../../terminal/pkg/acp/client.go)

## Context

Terminal launches `zetacode acp` as a child per TSP surface. That child runs
its own AgentSession, so a TSP conversation is owned by the terminal block and
dies with it; `/new`, `/resume` and web/TUI surfaces cannot see it. ADR-0125
makes the Zeta host the single owner. ACP must therefore stop being an agent
host when backend mode is on.

Terminal's ACP client declares empty `clientCapabilities` today (it supplies no
fs/terminal tools), so moving the loop to the host loses no client-side tool.

## Decision

`zetacode acp` becomes a **protocol adapter over the host gateway**, not an
agent host:

- `initialize` runs `ensureHost` and attaches the adapter to the same host the
  TUI/Web UI use; `--standalone` keeps the current local loop.
- `session/new`, `session/load`, `session/list` map to the gateway session API
  (`/api/agent/new`, `/api/sessions`, session detail); ACP session ids are the
  host session ids.
- `session/prompt` sends the gateway prompt command; the gateway event stream
  is translated to ACP `session/update` notifications (message chunks, tool
  calls, plans, modes, usage).
- `session/cancel` sends abort; `session/set_config_option` maps to the
  gateway's model/thinking/config commands.
- Gateway dialog events become ACP `session/request_permission` and
  elicitation requests; answers return over the gateway.
- No second transcript: the adapter never constructs an AgentSession or writes
  a session file.

The translation lives in one module (`src/modes/acp/host-bridge.ts`) with a
narrow interface: gateway client, event source, ACP connection. The existing
local ACP path stays behind `--standalone`.

## Consequences

- TSP, TUI and Web UI list, resume and steer the same sessions; sessions keep
  running after the terminal block closes.
- Permission and elicitation round-trips now cross the gateway; a missing
  answer must surface as a refused action, never a silent allow.
- ACP-only features that depend on the local agent process (client capabilities,
  in-process extensions) still work in `--standalone`; the host path starts
  with no client-supplied tools, which matches today's Terminal client.
- The adapter must not fall back to a local session when the host is absent;
  `ensureHost` either starts it or the launch fails with the host error.

## Alternatives

- **Run the local ACP agent and copy its session to the host** — rejected: two
  writers, and the TSP block still owns the turn.
- **Teach Terminal to speak the gateway protocol directly** — rejected for now:
  ACP is the stable surface contract; the adapter keeps Terminal unchanged.
- **Attach via `BackendAttachLink`** — rejected: it is bound to the TUI's
  `InteractiveModeContext`; a transport-neutral extraction is a larger refactor
  than the adapter.

## Links

- [ACP agent](../../packages/coding-agent/src/modes/acp/acp-agent.ts)
- [Gateway client](../../packages/coding-agent/src/backend/client.ts)
- [Terminal ACP client](../../terminal/pkg/acp/client.go)
