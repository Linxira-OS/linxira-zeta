# Remote Host and SSH-owned sessions

Status: **design / not implemented** (2026-12-11). This is the long-term shape
behind the Orca BOT study; it is not a 1.5.27 release commitment.

## Why

A remote SSH server should be able to own the work, not merely provide a shell:

- agent process, tool execution, model calls, memory, MCP and IM live on the
  remote host;
- the local machine only renders the terminal/UI and keeps a bounded cache;
- session count, CPU, RAM and credentials are accounted on the remote host;
- closing the local client does not stop the remote session.

This matches Orca's proven model: a BOT is a durable identity on an execution
host; the client dials the host, and the host creates/resumes the BOT's sessions
locally. Zeta should adopt the ownership shape, not clone Orca's product surface.

## Target hierarchy

```text
Host (installation)
  local | ssh:<name> | paired-runtime:<environmentId>
└─ AgentIdentity (kind: bot | team)
   ├─ Conversation (home | chat | worker)
   └─ Room (team | mains)
      └─ RemoteMember (hostId, identityId, sessionId) — mail only
```

There is no organization/team level above Host. Host is an ownership and
resource boundary; AgentIdentity is the durable thing a user creates/resumes.

## Remote SSH host

A remote SSH target is a Host with:

- `hostId` / `installationId` / display name;
- `version`, capabilities, protocol floor;
- `status: live | connecting | offline`;
- an SSH transport (multiplexed connection) plus an authenticated gateway;
- a remote `zetacode serve` process and session store.

The client must not run the agent loop locally for a remote-owned session. It
may cache transcript tails and metadata for rendering, with bounded memory.

### Endpoint kinds (ADR-0201 S1)

The host registry is the existing `ssh.json` account store extended with an
endpoint `kind`; there is no second registry and no automatic mDNS/LAN
discovery. Registration is explicit (`zetacode remote add`).

- `ssh` (absent kind or `--kind ssh`) is the ADR-0195 shape: OpenSSH host key
  plus the user's SSH key/agent, a managed loopback tunnel and `remote attach`.
  The CLI/JSON/pages wire shape for these rows is unchanged.
- `serve` (`--kind serve`) is a direct HTTPS `zetacode serve` endpoint. Its
  identity is a recorded TLS SPKI SHA-256 fingerprint (`sha256:<64 hex>`
  canonical; `<hex>`, `SHA256:<base64>` and `sha256/<base64>` accepted at
  registration) that must match on reconnect. A serve record has `host`,
  `remotePort` (the HTTPS port), optional `remoteCwd`/description and the
  fingerprint; it carries no `username`, `port`, or `keyPath`, and an SSH
  account cannot be converted to/from it in place.
- S1 records and lists serve endpoints only. There is no direct-HTTPS
  transport yet: `remote tunnel`/`remote attach` fail closed for a serve entry
  rather than opening an SSH tunnel. SSH-only surfaces (`ssh_exec`, SSH
  discovery, `/ssh`, `zetacode ssh`, `ssh://`) skip serve entries entirely.
- Device pairing, per-device/endpoint 2FA, and the LAN listener remain S2+
  work (ADR-0201); this slice adds no network listener.

### Ownership rules

- The remote Host owns the session, transcript, tool processes, model calls,
  todos, and Team/room state.
- The local client may request create/list/resume/prompt/abort; it never copies
  a remote session into a local file and calls it resumed.
- Offline keeps last-known metadata marked stale; it never becomes a local fork.
- Closing the client detaches; it does not stop the remote Host.
- A remote Host restart follows the same handoff/health rules as a local Host.

### Resource rules

- Sessions, workers, MCP servers, IM adapters and browser relays run remotely.
- Model API keys/credentials live remotely unless the user explicitly configures
  a local proxy; no implicit forwarding.
- Local memory is UI-only: visible window, pending events, host list, bounded
  metadata cache. Full transcript stays remote.
- Concurrency limits and parked/idle policy are remote-host policy, not a local
  process count.

### Transport and security

- SSH is the bootstrap/auth boundary; the gateway can be reached through a
  loopback tunnel rather than a publicly exposed port.
- Prefer host identity + capability negotiation (Orca-like) over raw URL trust.
- Remote sessions have their own credentials; never pass local `remote.token` to
  an unrelated host.
- A remote Host cannot silently become local when offline; fail closed with a
  last-known/stale state.

## Resume UI

```text
Resume
├─ Local
│  └─ project → workspace → conversation
└─ Remote Hosts
   ├─ host status / version / capability
   └─ identity → conversation
```

- Local rows keep the current project/workspace/conversation tree.
- Remote rows are host-scoped and marked `remote`, `stale`, `offline`, or
  `version-mismatch`.
- Opening remote attaches to that Host and ensures the conversation there.
- A remote row never silently opens a local copy.
- Bots/Agents render as a flat list with a host badge; rooms render as rooms
  with remote members as mail cards, not local child sessions.

## Phases

1. **Remote host registry + SSH-owned session**
   - Host record, SSH tunnel, remote `serve`, session list/attach/resume.
   - Remote transcript stream with bounded local cache.
2. **Durable AgentIdentity / BOT**
   - Host-scoped bot identity + home folder + resume.
   - Local and remote identities in one flat list.
3. **Rooms and peer mail**
   - Room hosted on one Host; remote members addressed by mail.
   - `sending/sent/failed/unknown` states; no automatic resend.
4. **Long-lived operations**
   - remote idle handoff, capability/version gates, supervisor, resource
     accounting and lease limits.

## Non-goals

- Organization/team tree above Host.
- A shared session across hosts.
- Silent local fallback for a remote identity.
- Treating SSH without a running Zeta Host as a BOT host.

## Orca evidence

- `src/shared/bots/bot-record-schemas.ts`: bot record with `hostId`, `agent`,
  `folder`, `permissionMode`, `shares`.
- `src/main/bots/bot-home.ts`: durable home folder and agent instructions.
- `src/renderer/src/components/bots/NewBotDialog.tsx`: Host + Agent creation.
- `src/main/runtime/rpc/methods/bots.ts`: host RPC for create/list/chat/session.
- `src/main/bots/bot-group-remote.ts`: remote room members use peer mail.
- `src/renderer/src/components/bots/BotComputerPicker.tsx`: host
  `offline | no-bots | needs-server` states.
