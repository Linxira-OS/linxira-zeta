# 0138. `backend migrate` replaces only idle old hosts and imports replicas

- **Status:** Accepted
- **Date:** 2026-12-12
- **Deciders:** Zeta owner
- **Links:** [0131](0131-owned-backend-and-version-handoff.md), [0134](0134-zeta-standalone-bin.md), [0135](0135-launch-time-host-recovery.md), [control.ts](../../packages/coding-agent/src/backend/control.ts), [backend command](../../packages/coding-agent/src/commands/backend.ts), [migration tests](../../packages/coding-agent/test/backend-migrate.test.ts)

## Context

After a global reinstall an older `zetacode serve` may keep the default ports,
and `--backend-own` can leave a side-by-side host. Launch-time recovery replaces
an idle old host, but operators need one explicit command that sweeps every
registered live host, never kills active work, and makes attach replicas
resumable before old packages/bins are removed.

## Decision

1. `zetacode backend migrate` enumerates `liveBackendTargets()` (registry
   records plus the default gateway) and leaves same-version and isolated
   `--backend-own` hosts untouched.
2. A different-version host is asked for an idle handoff first. If the handoff
   route is missing or fails, a **non-forced** restart is attempted only after a
   second work-state read says `idle: true`. Busy hosts and hosts whose work
   state is unknown stay running.
3. After the sweep, attach replicas under `<config root>/backend` are imported
   into normal resume history with `recoverBackendReplicas()`. Originals remain;
   the command never deletes user transcripts.
4. The command does not uninstall packages or delete retired `omp`/`zetawork`
   bins. Those are user-owned global installs; removing them is a separate,
   explicit operator action after `zeta --version` and `backend status` verify
   the new install.
5. `--json` reports every target and the replica result; the process exits 1 if
   any host is busy or failed, so automation cannot report a partial migration
   as success.

## Consequences

- A machine can move idle hosts to the current version without a reboot and
  without split sessions.
- Active turns, dialogs, queued input, and subagents keep their old host; the
  operator can retry after work settles or use an isolated host meanwhile.
- Old package/bin cleanup remains deliberate and reversible (archive, then
  remove); installers and uninstallers are not changed by this ADR.
- Remote or custom-port hosts that predate the serve registry are not found by
  the sweep; they need an explicit `--gateway-url` handoff/restart.

## Alternatives

- **Force-restart every different-version host:** rejected; it kills active
  work and duplicates the launch-recovery failure.
- **Uninstall old packages inside `backend migrate`:** rejected; package
  managers own those files and npm/bun can remove a shared `zeta`/`zetacode`
  shim.
- **Do nothing and rely on the next launch:** rejected; it leaves an old host
  holding the ports indefinitely when the user does not relaunch.

## Links

- [Backend control](../../packages/coding-agent/src/backend/control.ts)
- [Backend command](../../packages/coding-agent/src/commands/backend.ts)
- [Replica recovery](../../packages/coding-agent/src/session/backend-replica-recovery.ts)
- [Migration tests](../../packages/coding-agent/test/backend-migrate.test.ts)
- [Daemon docs](../../docs/daemon.md)
