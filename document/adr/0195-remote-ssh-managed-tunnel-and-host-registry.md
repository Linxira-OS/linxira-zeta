# 0195. Remote SSH hosts use managed loopback tunnels and SSH-trust endpoint policy

- **Status:** Accepted
- **Date:** 2026-12-23
- **Deciders:** Zeta owner (implementation defaults delegated in the 1.5.39 Remote SSH request; 2FA/device-policy choices recorded here for follow-up confirmation)
- **Links:** [ADR-0125](0125-zetacode-host-owns-sessions.md), [ADR-0139](0139-standalone-first-serve-optional.md), [ADR-0174](0174-liveness-safe-attach-and-cross-host-resume.md), [remote-host design](../remote-host-design.md), [Remote workspaces](../../docs/remote-workspaces.md), [Remote SSH registry](../../packages/coding-agent/src/remote/registry.ts), [Remote SSH tunnel](../../packages/coding-agent/src/remote/tunnel.ts), [Remote CLI](../../packages/coding-agent/src/commands/remote.ts), [MyGo Remote SSH](../../terminal/mygo-trial/native/shell/remote_ssh.go)

## Context

Phones and other clients should be able to use a remote machine's Zeta
sessions without copying a session to the local machine. The remote
`zetacode serve` process must own transcripts, tools, model calls, memory,
MCP, and execution; the local client is a renderer/attach surface. This is
the first remote-host phase from [remote-host-design.md](../remote-host-design.md)
and [REQ-224](../requirements-ledger.md).

SSH already provides an authenticated encrypted channel. A local forward
(`ssh -L`) makes the remote serve gateway appear on the client's loopback,
and `docs/remote-workspaces.md` already states that SSH port forwarding is
local trust: loopback requests pass the access gate and are not challenged
for Zeta TOTP. Requiring a second TOTP for every SSH tunnel would duplicate
the SSH authentication layer and break non-interactive attach/reconnect.

An owner-supplied Tern 0.9.36 Android APK inspection showed a related phone
pairing direction: pairing codes name a computer/key, host keys are pinned
before trust, and remote login keys must be authorized on the host (with a
host-side access allow rule). Zeta adopts the host-key pinning and
device-key boundary as follow-up work, but does not copy private keys over
a QR code.

## Decision

1. **Host registry on the existing SSH account store.** A Remote SSH host is
   an `ssh.json` host entry with `remotePort` (default `43143`, the remote
   serve gateway loopback port) and a stable `id` derived from the account
   identity. `zetacode remote add|list|remove` manages it; `add` can also
   promote an existing SSH account when `--host` is omitted. Project scope
   overrides user scope, matching `ssh_exec`. `remote list --json` exposes
   account metadata (`id`, `name`, `host`, optional user/port, `remotePort`,
   optional cwd, scope) and never private-key material. QR/device pairing is
   an explicit follow-up, not hidden in this registry.

2. **Managed loopback tunnel.** `zetacode remote tunnel|attach` starts
   `ssh -N -n -T` with `BatchMode=yes`, `ExitOnForwardFailure=yes`,
   `StrictHostKeyChecking=accept-new`, server keepalives, `RequestTTY=no`,
   `PermitLocalCommand=no`, and a single
   `-L 127.0.0.1:<ephemeral>:127.0.0.1:<remotePort>` argument. Host and user
   values that begin with `-` are rejected by `buildSshTarget`; ports are
   validated integers; arguments are passed as an array, never through a
   local shell. The tunnel is ready only after the loopback endpoint answers
   `/api/server/identity` as Zeta. Any spawn/exit/timeout/abort/cancel path
   kills the SSH child before rejecting. The local forwarding port is
   loopback-only and released with the tunnel.

3. **Remote ownership, no local fork.** `remote attach` launches the full
   TUI with `--attach --backend-url <tunnel-url>` (optional `--attach-session`
   or `--attach-new`), so the remote serve owns sessions and execution.
   Offline/refused attach fails closed; it never creates or resumes a local
   copy of the remote session. The CLI only keeps the tunnel and child
   process lifecycle for the attached UI.

4. **Endpoint authentication policy.** SSH transport is the authentication
   boundary; SSH endpoints default to SSH trust with no Zeta TOTP. An
   optional per-host `requireApp2fa` policy can be added later for sensitive
   actions, but is not implemented here. Direct LAN/public HTTP uses the
   existing serve access rules (tokens, TLS, TOTP where currently required);
   this ADR must not silently lower those gates. Device identity must bind
   to a device key/id, not an IP address, because phone IPs change between
   networks. Device pairing and endpoint-policy UI are deferred to a
   follow-up ADR/slice.

5. **MyGo surface.** MyGo's `Remote SSH` menu/add-panel/command-palette entry
   lists `zetacode remote list --json` and opens a terminal block running the
   bundled CLI's `remote attach <host>`. MyGo does not store a second host
   registry, SSH key, or tunnel; embedded-backend tray controls continue to
   target the local host. Native TSP agent blocks that talk to a remote
   backend require a separate attached ACP/host contract and are not claimed
   by this slice.

6. **Security boundaries.** No remote shell command is passed to SSH beyond
   the forward. `StrictHostKeyChecking=accept-new` pins first contact via
   OpenSSH's `known_hosts`; a changed key fails. Tunnel stderr is bounded and
   only surfaced in attach errors. Credentials/model keys stay on the remote
   host; the local client never copies `remote.token` to an unrelated host.
   Phone pairing, per-device revocation, and optional app-level step-up are
   follow-ups and must use public-key discovery/one-time pairing tokens, not
   private-key QR transfer.

## Consequences

- Remote SSH works today for users with an SSH account/key configured via
  `zetacode ssh add` + `zetacode remote add`; the remote host must run
  `zetacode serve` and expose its loopback gateway port (default 43143).
- A phone/another client can attach through an SSH tunnel and see the same
  remote session; closing the local client detaches without stopping the
  remote host.
- The first slice does not provide QR pairing, multiple endpoint profiles,
  per-device TOTP overrides, resume grouping by host, or native remote TSP
  agent blocks. Those stay tracked as follow-ups rather than silently
  implied by the CLI/MyGo menu.
- Existing public/LAN access gates remain in force; SSH tunnel loopback trust
  is documented and tested as the tunnel's intended boundary.

## Alternatives

- **Force Zeta TOTP on every SSH tunnel:** rejected; duplicates SSH
  authentication, breaks unattended reconnects, and conflicts with the
  existing loopback-trust contract.
- **Put the desktop's private key into a QR code and import it on the phone:**
  rejected as the default; QR is observable and a reusable private key expands
  blast radius. Prefer phone-generated device keys paired with a one-time
  token and host-key fingerprint; an existing SSH key may still be selected
  explicitly through normal SSH config.
- **Store remote sessions locally when offline:** rejected; it creates a
  second writer/fork and violates remote-host ownership.
- **Expose remote serve on a public port instead of SSH forwarding:** rejected;
  SSH forwarding keeps the gateway loopback-only and avoids a second internet
  listener.
- **Build remote TSP/ACP blocks in the same change:** rejected for this slice;
  it needs a separate attach protocol and focused tests.

## Links

- [remote host design](../remote-host-design.md), [requirements ledger](../requirements-ledger.md), [Remote workspaces](../../docs/remote-workspaces.md)
- [Remote SSH registry](../../packages/coding-agent/src/remote/registry.ts), [tunnel](../../packages/coding-agent/src/remote/tunnel.ts), [attach args](../../packages/coding-agent/src/remote/attach.ts), [CLI](../../packages/coding-agent/src/commands/remote.ts)
- [MyGo Remote SSH UI](../../terminal/mygo-trial/native/shell/remote_ssh.go), [MyGo guide](../../terminal/mygo-trial/guide/user-guide.md)
- Tests: [Remote SSH tests](../../packages/coding-agent/test/remote/remote-ssh.test.ts), [MyGo Remote SSH tests](../../terminal/mygo-trial/native/shell/remote_ssh_test.go)
