# Remote Workspaces & IM Relay

When IM channels are enabled in `zetacode serve` (`--channels` or an enabled instance in `web.yml`), the
**coordinator** session of the default workspace receives every inbound chat
message. From an ordinary IM chat (WeChat / Feishu / Telegram — plain text
only) you drive Zeta with the `!` command grammar below.

The mode and routing vocabulary used here — Personal Harness, workspace, main
agent, external binding, session origin, relay — is defined in
[agent-modes.md](./agent-modes.md).

## Status

| Behavior | Status | Detail |
| -------- | ------ | ------ |
| Project-bound bot sessions | **IMPLEMENTED** (PR #259) | A bot session created/flipped with `project:<alias>` runs in that repo's `cwd`, keeps its transcript under that repo's session directory, and routes the chat by that project. |
| No default-workspace fallback | **IMPLEMENTED** (PR #259) | A binding that cannot be opened replies with an explicit error; the relay/default workspace never answers for another repository. |
| `!session new <name> project:<alias>` / `!session project` | **IMPLEMENTED** | The alias must already be a registered workspace; `project` defaults to `main` (the default workspace). |
| Cross-project denial | **IMPLEMENTED** | A project-bound bot session's `workspace_run` may only reach its own project; arbitrary paths and other projects are refused. The relay coordinator keeps its documented cross-repo role. |
| `channel_send` allowlist | **IMPLEMENTED** | Outbound targets are checked against `channels.allowedPeers`; an agent cannot message a peer the operator never authorized. |
| Channel+chat → one agent | **IMPLEMENTED** (runtime) | `!agent use` binds a chat to one agent target for the life of the process; the override is in-memory and clears on restart. |
| Confirm-gated workspace switch | **IMPLEMENTED** | `!workspace use/bind/relay/unbind` previews and writes nothing; `confirm` applies the target and resuming session in one atomic binding update. Pending state is scoped by instance+chat+thread+sender, replaces on a newer request, expires after 10 minutes, and survives a restart through the persisted `im_control` handshake. |
| Stable session selectors | **IMPLEMENTED** | `!session list` and the Web IM page share one typed candidate snapshot (`01-00001`). Workspace bases and per-workspace numbers never renumber or get reused when the 3-day window changes; a session that leaves the window keeps its number. |
| Persisted channel+chat → `agentId` | **PLANNED** | Persisting the agent binding and hosting several main agents in the default workspace is design-only; today bindings persist as workspace/bot-session rows. |
| Local IM session hiding | **IMPLEMENTED** | IM/bot/relay transcripts carry `SessionHeader.origin` (`kind: "im"` with channel/chat/bot/workspace fields). The TUI/Web pages, the resume picker, and `history.list` hide them by default; the Web pages has an explicit **IM / Bot** (`includeIm`) view, and IM rows show an alias or `IM · <channel>` instead of an absolute cwd. The old `relay`/`bot`/`draft` tags remain the fallback for pre-origin transcripts. See [session origin](./session.md#header-sessionheader). |
| RPC attachment identity + revocation | **IMPLEMENTED** (ADR-0203 D2) | Every WebSocket attach mints an opaque `attachmentId` in `ready`; handoff/takeover/wrapper disposal closes the old attachments with application close code `4009` (`attachment revoked: session moved`) without disposing the session, and the client reattaches once. See [RPC WebSocket transport](./rpc.md#websocket-transport). |

Tool contracts: [`workspace_run`](./tools/workspace_run.md),
[`channel_send`](./tools/channel_send.md), [`im_control`](./tools/im-control.md).
Channel hosting and credentials: [IM channels](./channels.md).

## Roles

- **Coordinator / Relay** (alias `main`, session name "Zeta Bot (Relay)") — the
  default workspace's agent. It is the shared relay: unbound messages land
  here, it may delegate subtasks to other workspaces with the `workspace_run`
  tool, and it can push to you via `channel_send`. Its conversation is a
  **persistent session** (`~/.zeta/agent/sessions/<cwd>/zeta-bot.jsonl`) that
  shows up in the web session list and survives restarts. It is registered in
  `web.yml` as the `relay` bot session and can never be deleted.
- **Bot sessions** — additional sessions (tags `bot` / `draft`) created with
  `!session new`. Each has its own transcript and context. A session created
  with `project:<alias>` is **bound to that repository**: it runs with that
  repo's cwd, its transcript lives under that repo's session directory, and the
  chat pointed at it (`!session use`) routes by that project — a workspace-bound
  main for one repo, not the global default workspace. The relay session is shared
  by every unbound chat; a bot session is what one chat uses while it is
  pointed at it.
- **Workspaces** — other repositories registered with an alias. Each runs its
  own agent session in its own directory. They never message you directly;
  their replies return to the coordinator (unless the chat is bound direct).

## Routing

Every inbound message resolves to a target:

1. `!agent use` (a runtime agent override for this chat),
2. a confirmed workspace target for this chat (`!workspace use/bind` →
   `!workspace confirm`) or its active bot session (`!session use`),
3. a persisted per-chat binding from an earlier confirmed switch,
4. a channel default workspace (`channels.<id>.workspaceRoot` in `web.yml`),
5. otherwise the relay coordinator (`main`, the default workspace).

A workspace change is a **two-step handshake**: the first command prints a
preview and writes nothing; `!workspace confirm` applies the target, `cancel` discards it. The pending handshake is keyed by
instance + chat + thread + sender, so another sender or thread can neither see
nor confirm it; a newer request replaces the older one. Confirm writes the
target and its resuming session id in one atomic binding update. A preview
stays confirmable for 10 minutes, including across a restart (the handshake is
persisted as an `im_control` transcript entry, never as an LLM prompt).

A bound chat is **direct mode**: messages go straight to the bound workspace
and its reply returns to you. A chat pointed at a project-bound bot session
talks to that session in its repo. Everything else is **relay mode**: the
coordinator decides (reply directly or delegate via `workspace_run`). A
binding that cannot be opened answers with an explicit error — it never falls
back to the default workspace, which would answer for a repository it does not
own.

Reply correlation keeps ordinary answers plain: the answer text is exactly
the agent's text, with no `[workspace:…]` prefix. If the chat's target changes
while a bot answer is in flight, that late answer is preceded by a separate
notice naming its origin (`原目标回复：<old target>`), so the user can tell it
came from the previous target.

## Command reference

Both `@workspace` (legacy alias, still recognized) and the recommended `!workspace` prefix work. **On Feishu use `!workspace`**
— `@` is reserved for user mentions there. Full-width punctuation from Chinese
input methods (`！`/`＠`/`＊`/full-width space) is auto-normalized, so grammar
is IME-independent.

### System commands (no tokens)

```
!hello / !helo              — verify binding: replies with the platform name
!help                       — full categorized reference
!status                     — channels, current routing, workspaces, language, model
!lang <zh|en>               — set this chat's reply language
!session list               — last-3-day sessions, each with a stable 01-00001 selector
!session new <name> [project:<alias>] — create a session; project defaults to main
!session use 01-00001        — switch this chat to a session (its project wins)
!session project <alias|main> — rebind the active session to a repo / back to main
!session rename 01-00001 <name>
!session delete 01-00001    — delete a session (the relay session is protected)
!model                      — list available models by number ({p-m})
!model {p-m}                — switch this chat's model (e.g. !model {1-1})
!workspace list             — workspaces + their sessions, numbered ({n} [alias], {n-m} [session])
```

### Workspace management

```
!workspace help (or !workspace)   — usage
!workspace list                   — workspaces + this chat's binding + each workspace's sessions
!workspace open <path> [alias]    — register a directory (alias = folder name by default)
!workspace create <path> [alias]  — mkdir -p + register
!workspace close <alias>          — unregister + stop the session
!workspace rename <old> <new>     — rename an alias
!workspace use <alias>            — preview direct mode; apply with !workspace confirm
!workspace relay                  — preview a switch back to the relay coordinator
!workspace bind <alias>           — preview a persisted chat → workspace binding
!workspace unbind                 — preview removal of this chat's binding
!workspace confirm                — apply the pending preview (10-minute window)
!workspace cancel                 — discard the pending preview
!workspace bindings               — list bindings for this platform
*<alias>                          — shorthand for !workspace use <alias>
*relay / *back / *main            — shorthand for !workspace relay
```

Preview, confirm and cancel are scoped to the same instance + chat + thread +
sender. `confirm` is required: `!workspace use` alone writes nothing.

### AI commands

```
!work workspace:<alias> <task>   — run a task directly in that workspace
!work <task>                     — run a task in the current bound workspace (or relay)
!plan <task>                     — produce a plan; reply 1-4 to approve
!draft <task>                    — run a one-off task in a fresh draft session
```

Workspace/model listings use `{n}` numbers and `[name]` labels; bot sessions
use the stable `NN-00001` selector from `!session list`. Pass them back verbatim
(e.g. `!session use 01-00002`, `!model {1-1}`, `!workspace use {2}`).
`!session use`, `!model`, `!status` and `im_control` `use_session` all resolve
with the command's full instance/chat/thread/sender scope, so sibling threads
of one chat stay isolated. `!session use` changes only the command's
instance/chat/thread/sender; a conversation explicitly shared by other
entrances keeps those siblings intact. The success reply names the session and
its short selector, never its raw id.

## Natural-language control

The coordinator (and each bot session) exposes the `im_control` tool: when you
ask — in any language — to manage workspaces / sessions / language / model
(e.g. "把语言改成英文", "用 web 仓库干活", "新建一个会话叫 test", "列出所有模型",
"切到会话 01-00002"), the agent calls it and relays the result. It reuses the
same `{n}`/`[name]` listings, the same `NN-00001` session selectors, and the
same operations as the `!` commands; no special syntax needed, and ordinary
task messages are never treated as control intents.

## Models (`!model`)

`!model` prints available models grouped by provider with stable numbering
(`{p-m}`); `!model {1-1}` switches this chat/thread/sender's target session
(bot session, or the relay) to that model. Provider and model ids render as
`[provider]` / `[model]`. Numbering is alphabetical and can shift after the
model registry refreshes — always check the latest `!model` output.

## Default-space sessions

`!session` manages conversations beyond the shared relay. Each session has
its own `.jsonl` transcript under
`~/.zeta/agent/sessions/<cwd>/<name>-<id>.jsonl`; `cwd` is the session's
project. `!session new work project:web` binds the new session to the `web`
repository (the alias must already be registered with `!workspace open`);
`!session project web` rebinds an existing session. `!session use 01-00001`
points this chat at it — and clears any stale direct workspace binding, so the
session's project is authoritative. The `relay` session is the coordinator's
transcript in the default workspace and **cannot be deleted or rebound**.

### Selector numbering

`!session list` shows the last **3 days** of bot sessions, each with a selector
of the form `NN-00001`:

- `NN` is a **stable workspace base**: `01` is the default workspace (`main`)
  and registered workspaces follow their `web.yml` order (`02`, `03`, …).
- `00001` is a **stable per-workspace creation-order number**. It is assigned
  before the display window is applied, so a session that slides out of the 3
  days keeps its number; a new session takes the next number and numbers are
  never reused. Older conversations stay visible in TUI/Web history.
- `!session list`, the Web IM page and the gateway consume **one typed
  candidate snapshot** (`selector`, `canonicalSessionId`, `label`, `status`,
  `taskSummary`); there is no second numbering algorithm.

Labels come from the transcript title or registry name, never from the raw
first message or the session id. `status`/`taskSummary` are the deterministic
latest-task projection: a completed turn gives intent + result, an open turn
gives intent only (`incomplete`), and a window without a reliable task gives
`unknown` with no summary. Nothing here is an LLM-generated summary.

Session files carry a `SessionHeader.origin` (`kind: "im"` with channel, chat,
bot-session, workspace and optional agent/binding fields) while the older
`relay` / `bot` / `draft` registry tags remain the fallback for transcripts
written before that stamp. Personal lists hide IM/bot/relay conversations by
default: the Web pages and the session sidebar, the TUI resume picker,
`history.list`/`recentThreads`, and the resume directory.
the Web pages has an explicit **IM / Bot** (`includeIm`) view; IM rows
show the workspace alias or `IM · <channel>` instead of an absolute cwd. The
frozen `web-ui` sidebar still uses the legacy `remote.showBotSessions` toggle.
See [session origin](./session.md#header-sessionheader).

## Language (`!lang`)

`!lang zh|en` sets a per-chat reply language. For a bot session the directive
is appended to that session's system prompt; for the shared relay session it
is injected as a `[Language: zh-CN]` / `[Language: en]` prefix on the message.

## Relay delegation (coordinator tools)

- `workspace_run { workspace: "<alias>", task: "…" }` — the coordinator
  injects the task into the target workspace's session (same IRC path as an
  inbound IM message), waits for that session's final reply, and returns it
  prefixed with `[<alias>]`. Delegation is **sequential**: one `workspace_run`
  at a time, so the coordinator can delegate to A, then B, then C and
  summarize — it never fans out concurrently. Targets must be **registered**
  workspaces (an arbitrary absolute path is rejected); a project-bound bot
  session may only delegate within its own project — cross-project access is
  refused, while the relay coordinator keeps its documented cross-repo role.
- `channel_send { text, to?, instance?, channel? }` — the coordinator pushes a
  message to you; `instance`/`to`/`channel` default to the current turn's
  origin and can target another bot/platform explicitly. Outbound targets must
  be bound to the instance (`remote.imBindings`) or allowed by the instance
  allowlist (`allow.peers`, or `allow.mode: "all"`). The gateway
  `POST /api/channels/send` route enforces the same bound/allowed policy and
  requires a write-scoped credential plus the central 2FA write gate; an
  operator/loopback caller gets no arbitrary-peer bypass.

## Plan approval (`!plan`)

`!plan <task>` starts plan mode on the chat's target session (a bot session if
one is active, else the relay coordinator). The finished plan is delivered as
an image (text fallback) with instructions `回复 1 执行 / 2 压缩后执行 / 3 新会话
执行 / 4 取消`. A 1-4 reply is accepted only from the exact
instance+chat+thread+sender that received the plan; a reply from another
sender or sibling thread is ignored as an approval and routed as a normal
message. Approval applies to **the session that produced the plan**, expires
after 30 minutes, and is dropped by a cancel (4), a binding/route change, or a
runtime restart. Any attached surface (the deferred Web UI once it ships, or a
companion client) can show the same plan; approving there uses the same
`plan_approve` path.

## Persistence

`web.yml` stores registered workspaces (`remote.workspaces: [{alias, path}]`),
per-chat bindings (`remote.imBindings: [{instanceId, chatId, threadId?,
userId?, target, sessionId, …}]`), the bot-session registry
(`remote.botSessions: [{id, name, tag, sessionFile, cwd, workspaceAlias, …}]`),
and the legacy web-ui sidebar toggle (`remote.showBotSessions`), so all of it
survives restarts. A workspace change persists only after `confirm`, which
writes the target and the target-scoped resuming `sessionId` in one atomic
binding update; the staged handshake itself is an `im_control` transcript
entry, so a pending preview can still be confirmed after a restart (10-minute
window). `!session` operations persist their registry rows.

## Remote access

Phone-first access is served by the same `zetacode serve` process. Nothing
leaves your machine except the requests your phone makes to the endpoint you
choose — bring your own port mapping, tunnel (frp, Tailscale, Cloudflare
Tunnel), or reverse proxy.

**SSH port forwarding is local trust.** A request that arrives through
`ssh -L` looks like loopback with no forwarding headers, so Zeta treats it like
the desktop itself: it passes the access gate and is never challenged for TOTP.
The SSH layer authenticated the person who opened the tunnel. 2FA covers phone
and reverse-proxy access, not an SSH tunnel; do not expose a forwarded port to
anyone you would not trust with an unlocked terminal.

### Remote SSH hosts

Remote SSH makes that same boundary a product surface. The remote
`zetacode serve` owns the session, transcript, tools, model calls, memory,
MCP, and execution; the local client only opens a managed loopback tunnel and
attaches the full TUI (`--attach --backend-url <tunnel>`). A remote host never
falls back to a local fork.

Configure an existing SSH account as a Remote SSH host:

```bash
# existing account: promote it and use the remote serve gateway port (default
# 43143, loopback 127.0.0.1:43143 on the remote machine)
zetacode ssh add prod --host prod.example --user lin
zetacode remote add prod --remote-port 43143

# or create the account + Remote SSH record together
zetacode remote add lab --host 192.0.2.10 --user lin --key ~/.ssh/id_ed25519

zetacode remote list [--json]
zetacode remote attach prod              # tunnel + full TUI attach
zetacode remote attach prod --new        # new session on the remote host
zetacode remote attach prod --session <id>
zetacode remote tunnel prod              # tunnel only, prints its loopback URL
zetacode remote remove prod
```

The tunnel is `ssh -N -n -T` with `BatchMode=yes`,
`ExitOnForwardFailure=yes`, `StrictHostKeyChecking=accept-new`,
`RequestTTY=no`, `PermitLocalCommand=no`, server keepalives, and a single
`-L 127.0.0.1:<ephemeral>:127.0.0.1:<remotePort>` argument. Hosts and usernames
that look like options are rejected; ports and arguments are validated and
passed without a local shell. Readiness requires the loopback URL to answer
`/api/server/identity` as Zeta; exit, timeout, cancellation, and close all
terminate the SSH child. The local side is loopback-only and the port is
released with the tunnel.

#### Endpoint kinds (ADR-0201 S1)

The registry stores two endpoint kinds in the same `ssh.json` host store — there
is no second registry. Discovery is explicit registration only: no mDNS/LAN
scanning.

- **SSH** (default; `--kind ssh` or no kind at all) — the account described
  above. `remote list --json` keeps the ADR-0195 shape: no `kind` field, no
  fingerprint.
- **serve** (`--kind serve`) — a direct HTTPS `zetacode serve` endpoint. Such an
  entry has `host`, `remotePort` (the HTTPS endpoint port, default 43141), an
  optional `remoteCwd`/description, and the required TLS SPKI SHA-256
  `fingerprint`. It never carries `username`, `port`, or `keyPath`, so an SSH
  account cannot be converted to a serve endpoint (or back) in place; remove
  and re-add instead.

Fingerprints accept `sha256:<64 hex>` (any case), `SHA256:<base64>`, or
`sha256/<base64>`; the canonical stored and displayed form is
`sha256:<64 lowercase hex>`. Anything else is rejected. `remote list`, `remote
list --json`, and the pages `remote.hosts.list` read model carry
`kind: "serve"` and `fingerprint` only for serve entries; plain SSH rows are
unchanged and never expose a fingerprint (this slice records no SSH host-key
pin).

S1 ships no direct-HTTPS transport: `zetacode remote tunnel <name>` and
`zetacode remote attach <name>` on a serve entry fail closed with an explicit
message instead of opening a tunnel or falling back to SSH. Every SSH-only
surface (`/ssh list`, `zetacode ssh list`, `ssh_exec`, SSH discovery and
`ssh://`) skips serve entries, so a serve endpoint is never attempted as an
SSH account.

```bash
zetacode remote add edge --kind serve --host edge.example --remote-port 443 \
  --fingerprint 'SHA256:<base64>' --desc "LAN serve"
```

SSH authentication is the default access boundary for a Remote SSH endpoint:
**SSH endpoints do not require an extra Zeta TOTP**. Existing direct LAN,
public, and reverse-proxy serve access rules (token/TLS/TOTP) are unchanged.
ADR-0201 S2 ships the token-based pairing base with the serve endpoint's TLS
SPKI pin in the pairing display/record and the per-device `inherit | required`
2FA policy described below; a phone-generated public key and SSH host-key
pinning remain later hardening steps, not prerequisites for today's pairing.
The phone key is a device key, not an IP allowlist: a future binding must
authorize a device public key, never transfer a reusable private key through a
QR code.

In Zeta Terminal (MyGo), open **Remote SSH** from the command palette, the
menu, or the add panel; it lists `zetacode remote list --json` and opens a
terminal block that runs the bundled CLI's `remote attach <host>` through its
managed tunnel. Native remote TSP/agent blocks and host-grouped Resume are not
part of this first slice.

The same dialog is the host inventory editor. **Add host** records a name,
address, user, SSH port, identity key path and remote cwd by running the
bundled `zetacode remote add` with an argv (never a shell string); **Edit**
updates the same entry through `remote add` — the name is fixed, and a field
left empty keeps its stored value, so a key path the list never carries is
preserved; **Remove** asks for confirmation and runs
`zetacode remote remove <name> --scope <scope>`. MyGo validates names with the
CLI's `validateHostName` rules, rejects option-looking hosts and users, and
bounds ports to 1–65535. The key field is a path only: MyGo never opens,
copies or prints key file contents, and the listed rows come from
`remote list --json`, which omits `keyPath`.

A paired phone (or any pages client) reads the same inventory without SSH:
`zetacode serve` answers the Pages query `remote.hosts.list`, exposed as the
read-only **Remote hosts** page at `/remote` (also reachable from the Android
overflow menu). The read model carries name, address, endpoint kind, ports,
remote cwd, description and `ssh.json` scope; a serve row adds its TLS
fingerprint and has no username or SSH port, and an SSH row keeps its existing
shape. Key paths and credentials never leave the serve host, and the phone
never opens an SSH connection or edits the registry; attaching and host
management stay in Zeta Terminal on the machine that owns the registry.

```bash
# loopback only (default): open http://127.0.0.1:43141
zetacode serve

# LAN/WAN bind — requires a remote token, and TLS unless you opt out:
zetacode serve --host 0.0.0.0 --tls-cert ./cert.pem --tls-key ./key.pem

# behind a TLS reverse proxy (proxy terminates TLS, zeta stays plaintext on
# a private interface — the proxy recipe below is the secure path):
zetacode serve --host 127.0.0.1
```

### Bind source order

`--host` → `remote.host` (`web.yml`) → `ZETA_SERVE_HOSTNAME` → `127.0.0.1`.
The same value is printed in the startup banner and recorded in
`~/.zeta/serve.json`; discovery/reuse compares that URL, so a plaintext and a
TLS instance of the same port are distinct.

### TLS

`--tls-cert` / `--tls-key` (or `remote.tls.cert` / `remote.tls.key` in
`web.yml`, or `ZETA_SERVE_TLS_CERT` / `ZETA_SERVE_TLS_KEY`) turn the main
listener into `Bun.serve({ tls })`. Both files must exist or serve refuses to
start. `--tls` / `remote.tls.enabled` force TLS and refuse to start without a
certificate/key pair — useful to catch a missing mount in a service unit.

A non-loopback bind is **refused** when it would be plaintext, unless you pass
`--allow-plain-http` (or set `remote.allowPlainHttp: true`). That is the "never
silent plain HTTP beyond the LAN" rule: the token travels in a header, so
plaintext exposure is a deliberate own-network choice. The startup banner
warns when it is used.

`remote.publicUrl` (e.g. `https://zeta.example.com`) names the URL phones
should use when you are behind a proxy or tunnel; the pairing QR uses it.
It is never used for binding.

### Pairing a phone

Settings → 身份与设备 → **配对** prints a **one-time pairing code** (60 s,
single-use) and a QR that carries it: `https://<reachable host>:<port>/#zeta-pair=<code>`.
When the listener terminates TLS itself, the QR and the response also carry the
serve endpoint's certificate SPKI pin:
`#zeta-pair=<code>&zeta-fingerprint=sha256:<64 hex>`. The response exposes
`endpointFingerprint` and `endpointFingerprintReason`; a plaintext listener
answers `no_tls`, a forwarded (proxy/tunnel-terminated) request answers
`proxy_unverified`, and an unreadable certificate answers
`certificate_unreadable`. Only the certificate is read: the private key never
leaves its configured path, never appears in a token/payload, and pairing works
without a pin.
The QR is rendered with the dependency-free encoder. The machine token never
appears in a URL, a QR, or a response. Scanning it opens a browser surface for the
gateway; while the Web UI's development is deferred, the web port answers the
placeholder page, and the token flow applies once a Web UI build is present.
The token is stored in `localStorage` and removed from the address bar before
the first API call.
The QR is only shown to a genuinely local caller, or to a `write` credential
with a verification from the last ten minutes; the response is `no-store`.
A client may return the pin it saw with `POST /api/v1/pair` as
`device.endpointFingerprint` (or a top-level `endpointFingerprint`). The server
compares it with the live listener **before** spending the code: a mismatch
answers `409 endpoint_fingerprint_mismatch`, and a supplied pin on an endpoint
with no TLS identity answers `409 endpoint_fingerprint_unavailable`.
The pin is attached only when the advertised pairing origin is the listener's
own origin and the request carries no forwarding header; a proxy, `publicUrl`
elsewhere, or `?url=` override answers `proxy_unverified` and carries no pin.
The listener snapshots its certificate at startup, so rotating the file in
place does not change the displayed pin. This is display/record metadata in
S2: a changed fingerprint is **not** checked again on reconnect; that
enforcement is a later hardening step.

- **Rotate token** mints a new 32-byte token, writes it to `web.yml`, and
  records the old one's SHA-256 in `remote.revokedTokens`. The old token is
  rejected immediately (401) — every paired device must scan the new code.
- **Revoke token** disables remote access: it adds the hash to
  `remote.revokedTokens` and clears `remote.token`, so non-loopback callers
  get 401 until a new token is configured.

Token checks are hash-compared against the revoked list as well as the active
token, so a config file that still shows an old value cannot re-enable it.

### Sessions, scopes and pairing

Pairing exchanges the code for a **device-bound `pages_session` cookie**
(`HttpOnly; SameSite=Strict; Path=/`, plus `Secure` over HTTPS). The cookie is
the browser's credential: a phone never holds the machine token in page JS, and
the WebSocket event stream can authenticate with the same cookie (browsers
cannot attach headers to a WebSocket). Sessions live in
`<agentDir>/auth/sessions.json`, store only `sha256(sessionId)`, slide on
activity, and expire after one hour idle — persistence exists so a restart does
not force every device to re-pair, not to lengthen the credential.

The event and RPC WebSockets are server-owned. If a client stops draining and
its queued bytes reach 64 KiB, that connection is closed; the serve session and
other clients stay alive instead of the process buffering without bound.

An RPC attachment is one WebSocket attach and receives an opaque
`attachmentId` in its `ready` frame; several surfaces may attach to the same
session. When a handoff, a Team/remote takeover or disposal of the owning
wrapper moves the session, the backend closes the old attachments with
application close code `4009` and reason `attachment revoked: session moved`,
leaving the session and its transcript alive. The client maps that code to one
reattach attempt instead of a network retry loop. The wire contract is in
[rpc.md](./rpc.md#websocket-transport).

A credential is a session cookie, a device token (`zdt_…`), or the machine
token. Scope is enforced per operation, not per verb:

- `read` — bootstrap, `query`, the event stream, 2FA status/verify, the device list.
- `write` — commands, terminal creation/tickets, file/git/workspace writes,
  channel writes, and every device/token/2FA mutation.

Scopes are **explicit grants**, exactly as the registry stores them: a device is
issued `["read", "write"]` unless an operator narrows it, `write` does not imply
`read`, and an empty set reaches nothing (not even its own identity routes).
A terminal WebSocket is a write-grade surface even though the upgrade is a GET.

A device may also carry a **binding** (`sessionId` and/or `workspaceId`, the
Host's canonical workspace identity). A bound device reaches only that
conversation/workspace. The target is resolved from the resource a route really
operates on — a session id in the path, a live terminal's actual cwd, or the
project `x-zeta-cwd` a file/git/board request carries — and mapped to a
canonical workspace id through the Host registry; a caller-declared
`?workspaceId=` is never accepted as authority. Requests that cannot be
attributed (global lists, blobs, artifacts) are refused with
`403 binding_scope` rather than silently filtered. A session's binding may only
narrow the device's; contradictory or malformed bindings invalidate the
credential.

### Device tokens (per-device revocation)

`remote.token` is one machine-wide secret: rotating it logs out every client.
Pairing therefore also mints a **device token** — `zdt_` plus 32 random bytes —
which identifies one phone, browser or app and is revoked on its own.

- **Issued once** by `POST /api/v1/pair` (`{code, device?: {label?, platform?,
  machineId?, endpointFingerprint?}}` → `{csrf, expiresAt, device: {id, token?,
  label, platform, scopes, twoFactor, endpointFingerprint?}}`). The plaintext
  token appears in that response only; the file keeps its SHA-256.
- **Storage**: `<agentDir>/auth/devices.json`, mode `0600`, written atomically
  under the config file lock. Missing file = no devices (an upgrade changes
  nothing); a corrupt file fails closed for device tokens while loopback and the
  machine token keep working, so the operator can always re-pair.
  `twoFactor` and `endpointFingerprint` are optional fields; `inherit` and an
  absent pin are omitted from the JSON, so old files and new readers agree.
- **Accepted** wherever `remote.token` is: `Authorization: Bearer zdt_…` or
  `X-Zeta-Token: zdt_…`. Loopback callers still need no credential at all.
- **Listed**: `GET /api/remote/devices` →
  `{devices: [{id, label, platform, scopes, twoFactor, endpointFingerprint?,
  createdAt, lastSeenAt, revokedAt}], currentDeviceId, legacyTokenActive}`.
  No token or hash is ever returned; `currentDeviceId` is the caller's own row
  (`null` for loopback / machine token). `endpointFingerprint` is the canonical
  `sha256:<64 hex>` recorded at pairing when the endpoint terminated TLS itself.
- **Revoked**: `DELETE /api/remote/devices/:id` (idempotent; unknown id = 404;
  self-revocation allowed) and `POST /api/remote/devices/revoke-all`
  (`{keepCurrent?: boolean}`, default `false`). Revocation rejects that token
  immediately and drops its live pages sessions and event sockets in the
  serving process.
- **Scope**: `read` (bootstrap/query/events) and `write` (commands + device
  management). Issued with both; a read-only device gets `403 insufficient_scope`
  on revocation.
- **Rotation is separate**: rotating `remote.token` does not revoke devices. The
  rotate response reports `devicesStillActive` so a settings panel can say
  "旋转不会让已配对设备下线".

#### Per-device two-factor policy

Each device carries `twoFactor: "inherit" | "required"` (default `inherit`;
there is deliberately no `off`). `inherit` uses the machine-wide policy;
`required` demands a TOTP grant for this device even when the global policy is
off, so a phone or an admin browser can tighten its own gate without turning
2FA on for every paired client.

- **Read**: the policy is part of the `GET /api/remote/devices` projection and
  the terminal settings client (`RuntimeSettingsClient.devices()`), together
  with the recorded `endpointFingerprint`.
- **Write**: `PUT /api/remote/devices/:id/two-factor`, body `{policy:
  "inherit" | "required"}`, answers `{ok, updated, device}`. It needs `write`
  scope **and** the machine itself or a fresh ten-minute TOTP step-up; a remote
  caller with no enrolled secret gets `403 local_required`, because there is no
  factor to approve with. Changing the policy in either direction uses the same
  approval.
- **Gate**: every write route that already consults the global gate
  (`twoFactorWriteDenial`/`twoFactorStepUpDenial`, including
  `/api/v1/command`, device/token lifecycle and pairing) resolves the calling
  device first. `inherit` keeps today's behavior exactly; `required` adds the
  grant requirement even when the global `required` flag is false. Legacy
  `remote.token`, an unbound device and a genuinely local caller keep their
  existing behavior.
- **Fail closed**: if a device is `required` but the account has no enrolled
  secret, its writes are refused with `403 {error: "two_factor_required",
  reason: "not_enrolled", retryable: false}` instead of silently passing. The
  local operator can enroll a secret or set the device back to `inherit`.
- **Storage**: the optional field lives in `devices.json`; `inherit` is omitted,
  so the file stays backward-compatible and no migration runs.

#### Two-factor (TOTP)

2FA protects **device and account access**, never IM channel credentials
(WeChat QR, Feishu `appId`+`appSecret`+`domain`, Telegram `botToken`, and future
Discord/QQ adapters stay platform-native). It is added *in front of* the device
token, not instead of it:

- **Algorithm**: RFC 6238, HMAC-SHA1, 6 digits, 30-second step, ±1 step of
  clock tolerance, 20-byte base32 secret. The accepted step is persisted; a
  code at or below it is rejected as a replay even inside the window.
- **Endpoints** (all behind the existing remote-access gate):
  `GET /api/auth/2fa`, `POST /api/auth/2fa/enroll|confirm|verify|disable`,
  `POST /api/auth/2fa/recovery/regenerate`, `PUT /api/auth/2fa/policy`.
  Enroll/confirm return the secret, `otpauth://` URL, QR SVG and ten
  `XXXXX-XXXXX` recovery codes exactly once; recovery codes are stored only as
  SHA-256 and consumed one at a time.
- **Storage**: `<agentDir>/auth/totp.json`, mode `0600`. There is no OS keychain
  in this codebase, so the base32 secret is protected by filesystem permissions
  alone; 2FA defends against a stolen device/machine token, not against a
  compromised local account.
- **Gates**: when `required` is true, remote `write` requests need a verify from
  the last 12 hours; revoking a device, rotating/revoking `remote.token`, adding
  a device (pairing), disabling 2FA and regenerating recovery codes need a
  verify from the last 10 minutes. A device whose own policy is `required` gets
  the same grant requirement even while the global flag is off (see
  [Per-device two-factor policy](#per-device-two-factor-policy)). A genuinely
  local caller (loopback, no proxy forwarding headers) is never challenged, so
  losing a phone cannot lock the operator out of the machine. Reads stay open so
  the UI can ask for a code.
- **Enrollment is local-only (or from a recently verified write device)**: a
  stolen remote token must not install an attacker-controlled second factor.
- **Migration**: optional. Existing device tokens keep working until the policy
  is enabled; `PUT policy {required:true}` without enrollment answers
  `400 not_enrolled` rather than showing a fake toggle. A corrupt or missing
  store reads as "2FA off"; the local operator can enroll again.

### Access gate and rate limiting

The gate keys on the **socket peer address**, never the client-supplied `Host`
header:

| Caller                                                       | Result                               |
| ------------------------------------------------------------ | ------------------------------------ |
| loopback (`127.0.0.1`, `::1`, `localhost`)                   | passes, local UI/desktop             |
| non-loopback + valid, non-revoked token                      | passes                               |
| non-loopback + missing/wrong/revoked token                   | **401** + `WWW-Authenticate: Bearer` |
| cross-site `Origin` from an unauthenticated loopback browser | **403** (CSRF guard)                 |
| peer with ≥10 failed attempts in 60 s                        | **429** + `Retry-After: 60`          |

The limiter is per-peer, in-memory (a serve restart clears it), and blocks
even a correct token while active — brute-forcing cannot use the rate limit
as an oracle. A successful authentication clears that peer's history.

### Reverse-proxy recipes

Caddy (automatic certificates, WebSocket/SSE pass through):

```caddyfile
zeta.example.com {
	reverse_proxy 127.0.0.1:43141
}
```

nginx:

```nginx
server {
	listen 443 ssl http2;
	server_name zeta.example.com;

	ssl_certificate     /etc/letsencrypt/live/zeta.example.com/fullchain.pem;
	ssl_certificate_key /etc/letsencrypt/live/zeta.example.com/privkey.pem;

	location / {
		proxy_pass http://127.0.0.1:43141;
		proxy_http_version 1.1;
		proxy_set_header Host $host;
		proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
		proxy_buffering off;        # SSE: /api/agent/:id/events
		proxy_read_timeout 1h;
	}
}
```

SSE (`/api/agent/:id/events`, `/api/tracking/events`) requires buffering off
and a long read timeout; do not enable gzip on `text/event-stream`. Leave
`remote.token` configured even behind a proxy: the proxy adds TLS, not
authentication.

### Mobile behavior

- History loads send `?deferMedia`, so screenshots arrive as
  `/api/blobs/<sha256>` URLs and are fetched per image only when they scroll
  near the viewport (through authenticated `fetch`, then rendered from an
  object URL). The SSE stream stays text-first; images the agent generates
  during a turn render as they arrive.
- A Web UI build (deferred; not shipped today) carries a manifest + service
  worker: installable to the home screen with an offline shell page. `/api/*`
  is never cached. Registration only happens in a production build over HTTPS
  (or localhost).
- Voice input uses the phone's own IME; no extra permission is requested.
