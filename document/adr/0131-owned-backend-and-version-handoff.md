# 0131. Owned backends, side-by-side versions, and idle handoff

- **Status:** Accepted
- **Date:** 2026-12-11
- **Deciders:** Zeta owner
- **Links:** [0125](0125-zetacode-host-owns-sessions.md), [REQ-221](../requirements-ledger.md), [backend own](../../packages/coding-agent/src/backend/own-host.ts), [handoff](../../packages/coding-agent/src/backend/handoff.ts)

## Context

A machine can have an older `zetacode serve` holding the default ports while a
new CLI starts. The old guard correctly refused to attach across versions, but
that left the new client with `BackendAttachError` and no usable endpoint. The
same problem exists on long-lived personal-agent servers: rebooting or killing
active work is not acceptable.

The backend is also a machine-wide integration point (IM, MCP, browser relay,
CDP, auth/state/cache). A second endpoint must not open a second bot session or
fight over global resources.

## Decision

1. **Explicit owned mode.** `--backend-own` starts a backend owned by that CLI
   invocation: no discovery, no reuse, no attach. It uses an instance root under
   `~/.zeta/instances/<id>/`, three free loopback ports, and a per-pid registry
   record; `serve.json` is not rewritten.
2. **Isolation by default.** Owned mode disables IM channels, shared MCP,
   browser relay/CDP and external bind/TLS. Global configuration is read-only;
   resource conflicts fail closed.
3. **Version coexistence.** A different-version backend is never attached
   implicitly. A new client starts a same-version side-by-side instance on free
   ports; explicit `--attach` to a wrong version remains an error.
4. **Idle handoff.** A new client may ask an older backend to hand off. The old
   backend returns BUSY unless no turn/job/subagent/queue/approval/IM/MCP/lease
   is active and transcripts flush. READY drains, releases ports, starts the
   replacement, and rolls back if the replacement does not become healthy.
5. **Idle retirement.** A superseded owned instance retires after a TTL when no
   client/work remains. Session files are retained.
6. **Explicit control.** `zetacode backend status/handoff/restart` expose version,
   PID, ports, root and active work. `restart` refuses busy work; `--force` is
   the explicit override and flushes before stopping only the selected instance.
7. **Long-lived servers** use the supervisor path (systemd/launchd/Windows
   service or `zetacode backend` daemon) rather than requiring a reboot.

## Consequences

- Old and new clients can coexist without cross-version attachment.
- IM/MCP/CDP ports and bot identities cannot collide silently.
- Handoff has a brief same-port listener gap; rollback keeps the old process
  serving when the replacement fails.
- Owned instances require their own credentials (environment keys or that
  instance's web login); they do not inherit the global `agent.db`.
- SIGKILL of the owning CLI can orphan the child; the next status/registry pass
  must treat a dead pid as stale and clean it.

## Alternatives

- **Force restart the old backend:** rejected; kills active work and breaks old
  clients.
- **Attach across versions:** rejected; the wire/session contract is not stable.
- **Always use one shared IM/MCP endpoint:** rejected; a second bot or port
  conflict is user-visible and unsafe.
- **Require reboot:** rejected; not viable for personal-agent servers.

## Links

- [One Zeta host owns sessions](0125-zetacode-host-owns-sessions.md)
- [Own backend](../../packages/coding-agent/src/backend/own-host.ts)
- [Handoff](../../packages/coding-agent/src/backend/handoff.ts)
- [Requirements](../requirements-ledger.md)
