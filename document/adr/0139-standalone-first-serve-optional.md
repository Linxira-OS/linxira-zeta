# 0139. Standalone is the baseline; serve is an optional host for shared services

- **Status:** Accepted
- **Date:** 2026-12-13
- **Deciders:** Zeta owner
- **Links:** [0125](0125-zetacode-host-owns-sessions.md), [0134](0134-zeta-standalone-bin.md), [0137](0137-backend-tools-never-create-local-pty.md)

## Context

Zeta has two real usage forms:

1. one local agent process, where the session, tools, and Team all live in that
   process; and
2. a shared machine backend, where several clients attach to one long-lived
   runtime and one `serve` process owns machine-level services.

ADR-0125 made the host own sessions whenever `backend.enabled` was on, and
described that as the default for every interactive launch. That solved session
ownership for attached clients, but it also made the optional host look like a
prerequisite for the product. It conflated two independent roles:

- **service host:** IM ingress, 2FA/device auth, remote HTTP/RPC, fallback pages;
- **session host:** a long-lived agent runtime that clients attach to.

The conflation has three concrete costs:

- A standalone `zeta` cannot use the shared IM/2FA services without also giving
  up ownership of its session.
- Several standalone `zeta` processes have no safe way to share one external IM
  account; giving each process its own adapter duplicates listeners and
  messages.
- TUI attach defects become release-blocking for the whole product, including
  the standalone baseline that works without a host.

Team is not a service-host feature. Team workers, roles, rooms, and their agent
loop belong to the agent runtime, whether that runtime is a standalone `zeta`
or a `serve`-hosted session.

## Decision

1. **Standalone is complete.** A bare `zeta` launch is one process containing
   the agent loop, session, tools, and Team. It starts no `serve`, binds no
   gateway/IM ports, and has no 2FA surface. It does not depend on a host.
2. **`zetacode` is multi-mode.** It is the CLI/TUI agent that can run local,
   attach to an existing host, or start/own a host. Attach mode is an explicit
   enhancement, never the only complete form.
3. **`serve` is optional.** It provides machine-level services and may also host
   sessions for attached clients. Team runs inside the agent runtime in either
   case; `serve` does not become a second Team controller.
4. **IM has one owner per external account.** Only `serve` loads channel
   adapters. A standalone `zeta` never opens an IM listener. When several
   standalone agents need the same IM account, they register as explicit
   session targets with the one `serve`; messages are delivered to a named
   target or queued, never broadcast to every process.
5. **2FA belongs to `serve`.** It owns TOTP state, devices, step-up grants, and
   remote-write authorization. A standalone `zeta` exposes no 2FA pages;
   attached clients proxy to the host.
6. **Session ownership is explicit.** A local session is owned by its local
   process. A hosted session is owned by its host. No process opens a second
   writer for the same session, and attaching to a host does not silently move
   or fork a local session.
7. **No implicit host from `zeta`.** A bare `zeta` does not start or discover a
   host in the background. Shared services are started explicitly or by the
   operator's service manager.

## Consequences

- The standalone TUI is the baseline acceptance surface. Attach/TSP display
  defects are fixed against it, not used to redefine it.
- `zetacode serve` is split conceptually into services and session hosting;
  either can exist without making the other mandatory.
- Multiple standalone agents sharing IM require an explicit local registration
  and delivery protocol plus a per-account machine-wide lease. Until that is
  implemented, the safe behavior is one `serve` IM owner and no adapters in
  standalone processes.
- IM credentials and dedupe state follow the account lease; they are not copied
  per profile or per agent directory.
- Host tools must gate PTY/custom-view creation on a real advertised surface,
  not on `hasUI` alone ([ADR-0137](0137-backend-tools-never-create-local-pty.md)).
- Documentation and the repository description must describe both forms. The
  old “one Host, many clients” phrasing is no longer a product invariant.

## Alternatives

- **Always host every launch** — rejected: a single local agent would depend on
  a daemon, and host/TUI attach defects would block the baseline.
- **Make `serve` services-only and never host sessions** — rejected: it removes
  the long-lived resident-session and multi-client mode that attaches need.
- **Let each `zeta` start its own IM adapter** — rejected: duplicate listeners,
  duplicate messages, conflicting account sessions, and no single owner.
- **Move Team into `serve`** — rejected: Team is agent runtime, not a machine
  service; a serve-hosted Team must still execute in an agent session.

## Links

- [OpenCode server/client architecture](https://github.com/anomalyco/opencode/blob/dev/packages/cli-rs/docs/architecture.md) (shared server by default, private standalone server as an explicit mode)
- [Codex app-server client](https://github.com/openai/codex/blob/main/codex-rs/app-server-client/README.md) (CLI runs an in-process app-server)
- [Codex app-server daemon](https://github.com/openai/codex/blob/main/codex-rs/app-server-daemon/README.md) (desktop/remote clients share one daemon)
- [ADR-0125](0125-zetacode-host-owns-sessions.md) — retained for `serve --host` session ownership
- [ADR-0134](0134-zeta-standalone-bin.md) — bare `zeta` stays standalone
