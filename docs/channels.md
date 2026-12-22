# IM channels from the CLI (`zetacode channels`)

`zetacode channels` manages the WeChat / Feishu / Telegram / Discord / QQ / Slack
bot runtime without a browser and without a running web server. It reads and
writes the same `web.yml` (`~/.zeta/agent/web.yml`) used by `zetacode serve`,
the desktop shell, and the GUI settings page. There is one config source and one
runtime — these are all front-ends onto it.

This page is the CLI/hosting surface. Binding and routing vocabulary is
defined in [agent-modes.md](./agent-modes.md); the chat command grammar is in
[remote-workspaces.md](./remote-workspaces.md).

## Adapter contract

Every platform implementation is a `ChannelAdapter` registered under one
`ChannelPlatform` in `@linxiraos/pi-channels`. One adapter instance maps to
exactly one bot credential, one `channels.instances[]` entry, and one
`agentProfile`. An instance never routes to a second agent: groups, DMs,
channels, and threads are entrances of that one instance, and a conversation id
is an outbound target rather than an agent selector.

Adapters declare a capability matrix (`dm`, `group`, `thread`, `mentions`,
`replyTo`, `history`, `discovery`, `membershipEvents`). Omitted capabilities
default to `false`, so plugin adapters must opt in explicitly; the runtime and
settings surfaces must not assume a platform feature the adapter did not
declare. Built-in descriptors register through the same registry as plugin
descriptors, and a second registration for one platform is rejected.

The package entry point registers one built-in descriptor for each shipped
platform before any adapter is constructed:

| Platform | Implementation | dm | group | thread | mentions | replyTo | history | discovery | membershipEvents |
| --- | --- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| `feishu` | Feishu / Lark | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `slack` | Slack Socket Mode | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `discord` | Discord Bot API | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | |
| `telegram` | Telegram Bot API | ✓ | ✓ | | | ✓ | | | |
| `qq` | OneBot v11 | ✓ | ✓ | | | ✓ | | | |
| `wechat` | WeChat iLink | ✓ | | | | | | | |

`startChannels` no longer owns a per-platform construction switch: it resolves
`getChannelAdapter(instance.platform)` and calls the descriptor's `create` with
the instance, inbound handler, attachment inbox, and optional QR/membership
callbacks. Credential validation, Feishu domain/group policy, and OneBot
forward/reverse requirements live in those built-in factories. The
`createAdapter` option on `startChannels` remains a host/test seam and wins over
the registry.

A platform has exactly one registered implementation. Registering a second
descriptor for the same platform, including a plugin that targets a built-in
platform, throws and names the existing descriptor; plugins cannot replace a
built-in silently. `listChannelAdapters()` returns the registered descriptors
in registration order for status and settings surfaces that already need the
list; ordinary runtime construction pays only for one registry lookup.

Feishu, Slack, and Discord are the reference adapters. Feishu exposes bot
identity (`/bot/v3/info`), groups from `GET /im/v1/chats`, group metadata, and
bot join/leave events. Slack exposes bot identity (`auth.test`), channels from
`conversations.list`, DMs/group DMs from `users.conversations`, and bot
join/leave membership events (`member_joined_channel` /
`member_left_channel`). Discord exposes bot identity (`/users/@me`), cached
guild channels and threads, and distinguishes a 1:1 DM from a group DM. Feishu
p2p chats are not in its group-list endpoint; they are discovered from the
first inbound event. The platform controls whether a bot may be added to a
group or contacted by an external user; Zeta only records what arrived and
applies its own `allow.mode` (`allowlist`, the default, or `all`).

DM classification is explicit: only Feishu `p2p` (or `private`), Telegram
`private`, and Discord channel type 1 are treated as `dm` and resolve the
private-DM memory scope. A missing/unknown chat type, a Discord type-3 group
DM, or a failed Discord channel lookup is non-private: it follows the group
mention/reply policy and never resolves a private-DM scope. Discord caches
`READY.private_channels` (including type-3 group DMs) so classification does
not depend on a REST lookup.

`GET /api/channels/instances/<id>/conversations` reads the live adapter's
identity and discovered entrances when the instance is running. A stopped
instance returns `409`; an adapter without discovery returns an empty list with
`supported: false`. Discovery reads the adapter that the hosting process
already runs:

```json
{
	"instanceId": "fs-main",
	"supported": true,
	"identity": { "id": "ou-bot", "idType": "open_id", "isBot": true, "name": "Zeta" },
	"conversations": [
		{ "id": "oc-group-1", "kind": "group", "title": "Engineering", "external": false }
	]
}
```

There is intentionally no `zetacode channels discover` CLI action: a separate
CLI process has no live adapter, and starting one there would open a second
platform connection. Use the HTTP route against the running `serve`/desktop
host, or the settings UI that already displays discovered entrances.

Inbound messages carry the cached conversation name as `chatName` (and
`chatExternal` when the platform reports an external/guest chat). Feishu fills
these from `listConversations()` and bot-added events; Discord reuses the
channel or thread name it already cached. An absent name only means the raw
chat id stays the display label: adapters never add a per-message network call
just to name a chat. The model sees `chat "Engineering" (oc-group-1)` in its IM
envelope, and the same `chatName`/`chatExternal` fields are stored on the
durable transcript entry.

## Local configuration and credentials

Each account is a separate `channels.instances` entry with its own note,
credentials, allowlist and reconnect tokens. Instance and chat-binding patches
read the latest file while holding the configuration lock; concurrent writers
patching different accounts or fields preserve each other's changes. Whole-array
replacements remain replacements. Masked form saves resolve unchanged secrets
against the latest stored values under that same lock.

Two enabled instances in one `web.yml` cannot name the same external bot
account: validation rejects duplicate enabled credentials by platform account
identity (Telegram/Discord bot token, Slack bot token, Feishu app id, WeChat bot
token, QQ endpoint/self id). A disabled row with the same credential is allowed
as a staged replacement. Across separate config files, profiles, or config roots,
ownership is enforced at runtime by one machine-wide lease per credential
fingerprint under the machine run directory (`<config root>/run/channel-accounts`,
or the XDG state dir equivalent); a second process/instance refuses to start
that account and its status names the live holder. The per-config-root
`channels.lock` remains the runtime status/lifecycle record and does not by
itself prevent cross-config-root double-polling.

IM credentials and reconnect tokens are **plaintext on disk** in `web.yml`.
Atomic writes and legacy-migration backups use POSIX mode `0600`. On Windows,
protection depends on inherited directory ACLs; this does not establish an
exclusive per-file ACL or encryption. API configuration/status reads mask
credential values and reconnect tokens, but anyone able to read the file or
its backups can read the secrets. Protect the agent directory and backups with
OS access controls, and rotate platform credentials after suspected disclosure.
There is no automatic migration into the provider credential vault.

## Explicit shared conversations

`remote.imBindings` is the chat → conversation registry. One channel instance
is one bot credential and must use that instance's `agentProfile`; several chat
bindings of one bot are entrances of the same agent, never different agents.
The first inbound message on an unbound chat is an auto-entrance: it creates
that chat's binding from the instance's `agentProfile` and target, then
materializes one conversation for the entrance. Repeating from the same
chat/thread/sender reuses the same binding and conversation. A different group,
channel, or thread is a new entrance of the same profile with its own
conversation; it never becomes a second agent identity or inherits another
entrance's transcript. The instance profile is the only agent identity in that
path.
Several instances of one platform may belong to one agent. Several bindings may
name the same `sessionId` only when they also name the same typed target,
`agentProfileId` and explicit model override; that is an explicit shared Agent
conversation with one transcript. The validator rejects a conflicting
target/profile/model instead of rebinding or forking it. Distinct session ids
never merge because their profiles match.

Conversations may be attached from an existing TUI/Web/main transcript:
`POST /api/im/conversations/attach` records the same file and its canonical
header id, without copying or rewriting the transcript. IM origin is stamped
only when the conversation starts for an IM delivery. A live non-IM writer (or
another process holding the session writer lease) is refused until it closes.

Inbound messages remain `role: user` with immutable per-message platform,
instance, chat/thread/sender and route metadata. Replies correlate to the
message that woke the turn, so a delayed answer goes back to its originating
entrance even when another entrance queued a message later. The outbound sink
receives the originating platform message id (`replyToMessageId`) and thread id
(`threadId`) when known; adapters that support reply refs/topics use them, and
adapters without thread support keep the chat target rather than inventing one.
Unbinding or editing one entrance leaves sibling entrances and the transcript
intact.

Sharing is a trust expansion: every entrance to one conversation can read the
others' history. Use different conversations when isolation is required. See
[ADR-0061](../document/adr/0061-explicit-shared-im-conversation.md) and the
[IM runtime UI](./im-runtime-ui.md).

## Status

| Area                                 | Status                        | Where it stands                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------ | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| WeChat / Feishu / Telegram adapters  | **IMPLEMENTED**               | Real server adapters in `packages/channels/src/{wechat,feishu,telegram}.ts`, hosted by the CLI/TUI session and `zetacode serve` from one runtime. The desktop shell and GUI settings page read/write the same `web.yml`.                                                                                                                                                 |
| Slack adapter                        | **IMPLEMENTED**               | Official Slack Web API + Socket Mode in `packages/channels/src/slack.ts`: DM/group/channel/thread, mention/reply gate, thread context + bounded channel history, attachments, discovery, bot membership, file upload, dedupe/own-bot filtering and reconnect; plus the OAuth v2 installed-app browser login (`channels login <id> --oauth`). See [Slack](#slack).                                         |
| Slack hosted MCP binding             | **IMPLEMENTED (CONFIG + OAUTH)** | Hosted `https://mcp.slack.com/mcp` OAuth user-token configuration through the existing MCP config/`/mcp reauth`/`mcp_manage`/CLI surfaces, including explicit Slack endpoints and refresh. Agent tool surface only; it is not an inbound channel listener or IM entrance. See [Slack hosted MCP binding](#hosted-slack-mcp-binding-agent-assisted-not-a-channel-listener). |
| Discord adapter                      | **IMPLEMENTED**               | Official Bot API (Gateway v10 + REST) in `packages/channels/src/discord.ts`: guild channels, threads and DMs, @mention/reply or plain `!` command trigger, bounded one-time history backfill, channel/thread labels, slash `/help` + `/status`, attachments, split at 2 000 chars, 429 handling, resume/reconnect.                                                                                                                                               |
| QQ adapter (OneBot v11)              | **IMPLEMENTED CODE / OWNER-PAUSED (2026-11-12)** | Generic OneBot v11 client in `packages/channels/src/onebot.ts` is retained unchanged: forward or reverse WebSocket, Bearer token, group/private, images, `echo` correlation, reconnect and `get_status` health. **No bridge is bundled or auto-installed; there is no official QQ Bot API adapter and no live validation.** Not recommended or supported, and not a release asset; see [ADR-0035](../document/adr/0035-pause-qq-wecom-channels.md). |
| WeCom / 企业微信 adapter             | **NOT IMPLEMENTED / OWNER-PAUSED (2026-11-12)** | No WeCom adapter, callback, long connection, or webhook/group-robot support exists in the tree. Both WeCom interface families require IP/enterprise/developer/user-admission allowlists; Feishu is the existing enterprise channel. See [ADR-0035](../document/adr/0035-pause-qq-wecom-channels.md). |
| TIM adapter                          | **PLANNED** — not implemented | No TIM/Tencent-IM adapter exists in the tree; the WeChat/Feishu/Telegram/Discord/QQ adapters are compiled in, but TIM has no code. |
| Channel + chat → agent target        | **IMPLEMENTED**               | In `serve`, each channel+chat resolves to exactly one target: `!agent use` override, active bot session/project, persisted workspace binding, channel-default workspace, else the relay coordinator (the default-workspace bot). See [Remote Workspaces & IM Relay](./remote-workspaces.md).                                                                             |
| Relay answers only unbound chats     | **IMPLEMENTED**               | The relay coordinator is the fallback; a chat with any project/workspace/agent binding is not answered by the default workspace, and an unopenable binding returns an error instead of falling back.                                                                                                                                                                     |
| Allowlist, dedupe, reply correlation | **IMPLEMENTED**               | `channels.allowedPeers` gate (`packages/channels/src/auth.ts`), durable per-channel message-id dedupe (`seen-store.ts`), and per-message reply correlation (`reply-correlator.ts`) are wired into every host.                                                                                                                                                            |
| Local IM session visibility          | **IMPLEMENTED**               | IM/bot/relay transcripts are stamped with `SessionHeader.origin`. The TUI/Web pages, the resume picker, and `history.list` hide IM conversations by default; the Web pages exposes an explicit **IM / Bot** (`includeIm`) view, and IM rows show the workspace alias or `IM · <channel>` instead of an absolute cwd. See [session origin](./session.md#header-sessionheader). |

The CLI surface (`zetacode channels …`) only inspects, pairs, and configures;
it never hosts the runtime. GUI parity is documented in
[GUI IM channels](./gui-im-channels.md).

```sh
zetacode channels status [--json]
zetacode channels login wechat [--json] [--timeout <seconds>]
zetacode channels login feishu [--app-id <id>] [--app-secret <secret>] [--domain feishu|lark] [--json]
zetacode channels login telegram [--token <bot-token>] [--json]
zetacode channels login discord [--token <bot-token>] [--json]
zetacode channels login qq [--endpoint <ws-url>] [--token <access-token>] [--mode forward|reverse] [--port <n>] [--json]
zetacode channels login slack [--token <xoxb-bot-token>] [--app-token <xapp-app-token>] [--json]
zetacode channels login slack --oauth [--client-id <id>] [--client-secret <secret>] [--redirect-uri <url>] [--scopes <scopes>] [--pkce] [--app-token <xapp-app-token>] [--json]
zetacode channels logout <channel> [--json]
zetacode channels enable <channel> [--json]
zetacode channels disable <channel> [--json]
```

`<channel>` is `wechat`, `feishu`, `telegram`, `discord`, `qq`, or `slack`.

## `status`

Reports, per channel:

| Field            | Meaning                                                                          |
| ---------------- | -------------------------------------------------------------------------------- |
| `enabled`        | `channels.<id>.enabled` in `web.yml`; the next host starts the channel.          |
| `running`        | The channel is live in a hosting process (CLI/TUI session or `serve`).           |
| `configured`     | Required credentials exist (Slack needs both `botToken` and `appToken`). WeChat can still pair by QR when this is false. |
| `boundPeers`     | Distinct chats bound through `remote.sessionMappings` (plus WeChat peer tokens). |
| `workspaceRoute` | The channel's `workspaceRoot` and its registered alias, or `session default`.    |
| `login`          | `qr` for WeChat, `credentials` for Feishu/Telegram.                              |
| `accountHolder`  | Machine-wide owner of this instance's bot credential (`pid`, `host`, `channelInstanceId`, `startedAt`, `sessionId?`, `alive`, `stale`), when a lease exists. |

The human form prints one line per channel. `--json` returns:

```json
{
	"configPath": "/home/me/.zeta/agent/web.yml",
	"runtime": {
		"hosting": true,
		"pid": 4812,
		"host": "cli",
		"startedAt": "2026-10-20T09:12:00.000Z",
		"sessionId": "session-...",
		"channels": ["wechat"],
		"stale": false
	},
	"channels": [
		{
			"id": "wechat",
			"enabled": true,
			"configured": true,
			"running": true,
			"boundPeers": 2,
			"workspaceRoute": { "workspaceRoot": null, "alias": null, "source": "default" },
			"login": "qr"
		}
	]
}
```

`runtime` is read from `<agent dir>/run/channels.lock`, written by whichever
process currently hosts the runtime. A lock whose pid is gone is reported as
`stale` and does not block a new host. Per-instance `accountHolder` comes from
the machine-wide credential lease, so two config roots observe the same owner
even though each has its own `channels.lock`.

## `login wechat` (terminal QR, no browser)

```sh
zetacode channels login wechat
```

The command runs the same `WeChatChannel` login flow used by `serve`:

1. Fetch a QR code from the iLink API.
2. Render it in the terminal as UTF-8 upper/lower-half block characters
   (the workspace's own zero-dependency QR encoder — no image fetch).
3. Poll until scanned and confirmed.
4. Persist `channels.wechat.botToken`, `ilinkBotId`, `ilinkUserId`, and
   `baseUrl` through `WebConfig`, exactly like the serve/QR path.

Payload handling:

- A login URL is encoded directly.
- A QR-image URL that carries the content in `?data=` is encoded from that
  parameter, without fetching the image.
- A `data:image/...` payload (or an image URL with no extractable data) cannot
  be decoded locally, so the raw payload is printed instead as a fallback line.
- If the terminal is narrower than the symbol, the raw payload is printed too.
- An expiry fetches a fresh QR and prints it again.

`--timeout <seconds>` bounds the wait (default 180). The state sequence is
`pending → scanned → connected` or `timeout`; `--json` emits one final object:

```json
{
	"channel": "wechat",
	"state": "connected",
	"qrcode": "https://liteapp.weixin.qq.com/q/...",
	"timeoutSeconds": 180,
	"credentialsPersisted": true
}
```

Feishu and Telegram authenticate a bot with a pasted credential, not a QR
code; see the next section.

## `login feishu` / `login telegram` / `login slack` (validated bot credentials and Slack OAuth)

```sh
zetacode channels login feishu [--app-id <id>] [--app-secret <secret>] [--domain feishu|lark] [--json]
zetacode channels login telegram [--token <bot-token>] [--json]
zetacode channels login discord [--token <bot-token>] [--json]
zetacode channels login qq [--endpoint <ws-url>] [--token <access-token>] [--mode forward|reverse] [--port <n>] [--json]
zetacode channels login slack [--token <xoxb-bot-token>] [--app-token <xapp-app-token>] [--json]
```

Missing flags are prompted for on a TTY (the secret is not echoed). With
`--json`, or when stdin is not a TTY, a missing credential is a usage error
instead of a prompt.

Both commands validate the credential against the platform **before writing
anything**:

- Feishu: `POST /open-apis/auth/v3/tenant_access_token/internal` on
  `open.feishu.cn` (or `open.larksuite.com` with `--domain lark`), then
  `GET /open-apis/bot/v3/info` with that token. The reported identity is the
  app name and `open_id`.
- Telegram: `GET /bot<token>/getMe`. The reported identity is the bot's first
  name, `@username` when present, and its bot id.
- Slack: `POST /api/auth.test` with the bot token (`xoxb-…`), then
  `POST /api/apps.connections.open` with the app-level token (`xapp-…`). The
  socket URL returned by the latter is discarded; it only proves the app token
  can open Socket Mode. The reported identity is the bot `user_id` and
  username.

Slack also has a browser OAuth v2 install mode:

```sh
zetacode channels login <instance-id> --oauth [--client-id <id>] [--client-secret <secret>] \
  [--redirect-uri <url>] [--scopes <scopes>] [--pkce] [--app-token <xapp-app-token>] [--json]
```

`--oauth` prefers `--client-id`/`--client-secret`/`--redirect-uri`/`--scopes`,
then `channels.instances[].options.slackOAuth` in `web.yml`, and prompts on a
TTY for a missing Client ID/Secret. The flow:

1. Starts a loopback callback on `127.0.0.1` with an ephemeral port (or the
   exact `--redirect-uri`, optionally with `callbackPort` when a tunnel/HTTPS
   terminator forwards to this host), validates `state` in constant time, and
   enforces `--timeout` seconds (default 180).
2. Opens Slack's `oauth/v2/authorize` URL in the system browser through the
   safe `openPath` helper and prints the URL fallback; nothing is spawned in a
   visible console.
3. Exchanges the code at `oauth/v2.access` (`client_secret`, plus PKCE
   `code_challenge`/`code_verifier` when `--pkce`/`options.slackOAuth.pkce` is
   enabled), accepts only a `xoxb-…` bot token (rotating `xoxe.xoxb-…` tokens
   are refused with guidance because the channel store has no refresh path),
   and validates it with `auth.test` before writing. A user token returned
   under `authed_user` is not stored as the channel credential.
4. Writes only `credentials.botToken` (and the app-level token when available)
   plus the non-running `options.slackOAuth` client settings; all error output
   is redacted of the client secret and tokens.

Slack OAuth cannot mint an app-level token (`xapp-…`) for Socket Mode. Supply
it with `--app-token`, answer the follow-up TTY prompt, or keep an existing
stored `appToken`; otherwise the bot token is saved and the result reports
`appTokenRequired: true` with the exact follow-up command. Create the token in
the Slack app settings (**Basic Information → App-Level Tokens**,
`connections:write`). The Slack app's **OAuth & Permissions → Redirect URLs**
must accept the redirect URI used; the default ephemeral
`http://127.0.0.1:<port>/callback` changes per run, so pass a registered
`--redirect-uri` (and `callbackPort` when it is an HTTPS tunnel) for a fixed
Slack app configuration. PKCE requires enabling PKCE on the Slack app; note
that Slack treats localhost redirects as desktop redirects once PKCE is
enabled and disallows requesting bot scopes there, so keep PKCE off for the
bot-channel flow unless the Slack app setup supports it.

`--json` adds `botTokenStored`, `appTokenRequired`, `appTokenStored`, and
`nextStep` alongside the shared `state`/`identity`/`credentialsPersisted`
fields. `TUI /channels login <instance-id> [--oauth]` runs the same browser
flow using `options.slackOAuth`; gateway `POST /api/channels/credentials` and
`POST /api/channels/instances/<id>/validate` accept `{ "oauth": true, ... }`
for a Slack instance and open the browser on the gateway host.

A blank or absent flag field falls back to the value already stored in
`web.yml`, so re-running the command validates the saved credential. Only after
the platform accepts it are `channels.feishu.appId`, `appSecret`, and `domain`,
or `channels.telegram.botToken`, written. A rejected or timed-out credential
writes nothing.

`--json` emits one object with the same state words as the WeChat login (no
`scanned`):

```json
{
	"channel": "telegram",
	"state": "connected",
	"identity": { "id": "123456789", "name": "build-bot", "username": "build_bot" },
	"credentialsPersisted": true
}
```

`state` is `connected`, `error`, or `timeout`; failures also carry `error`.
Platform error text is redacted (any submitted or stored secret is replaced by
`••••`) — secrets are never echoed. `GET /api/web-config` masks both secrets as
`••••` like every other stored credential.

The GUI equivalent is **Settings → IM 渠道 → 凭据**: a **Validate and save**
button per channel, disabled while a check runs, showing 未验证 while empty,
验证中… while validating, then 已验证：<bot> or 验证失败：<reason>. It posts
`{ channel, appId?, appSecret?, domain?, botToken? }` to
`/api/channels/credentials`; the gateway validates against the platform, saves,
and asks a running `serve` to restart its channels. A blank secret re-validates
the stored one.

## Feishu / Lark context and group policy

The adapter consumes the v2 `im.message.receive_v1` event over the WebSocket
long connection. It preserves `thread_id`, `root_id`, `parent_id`,
`create_time`, `chat_type`, `sender.sender_type`, and `mentions[]` on the
inbound message (`threadId`, `rootMessageId`, `replyToMessageId`, `senderType`,
`chatType`, `mentions`) and, for a reply or thread message, fills
`replyContext` with the quoted message (`im.message.get`) or up to 20 thread
messages (`im.message.list`, hard-capped at 50) before the agent sees the
prompt. A failed lookup is kept as `[quoted message unavailable: …]` or
`[thread context unavailable: …]`, so the agent knows context was lost instead
of silently answering the wrong message. A thread reply also counts as
bot-directed when the fetched thread history contains the bot, even if the
event itself carries only `thread_id`.

Outbound answers reply to the originating message with `im.message.reply`
(`reply_in_thread: true` when the inbound belongs to a thread) and a `uuid`
that is reused across retries; ordinary sends use `im.message.create` with its
own dedupe `uuid`. All text/image message sends share a 5 QPS token bucket and
retry rate-limit responses (`230020`, `99991400`, `99991401`, `11232`, HTTP
429) with exponential backoff or the platform's `x-ogw-ratelimit-reset` value.

### Application scopes

Configure only the receive scopes needed by the deployment:

| Event | Required scope |
| --- | --- |
| Private messages to the bot | `im:message.p2p_msg:readonly` (legacy `im:message.p2p_msg`) |
| Group messages that @ the bot (users only) | `im:message.group_at_msg:readonly` (legacy `im:message.group_at_msg`) |
| Group @ mentions from users and other bots | `im:message.group_at_msg.include_bot:readonly` |
| All group messages (users only; `groupMode: all`) | `im:message.group_msg` (sensitive) |
| All group messages including other bots (`groupMode: all` + `respondToBots: true`) | `im:message.group_msg.include_bot:read` |
| Quoted/thread context | `im:message:readonly` or `im:message.history:readonly`; group history also needs `im:message.group_msg` |

`im.message.create`/`im.message.reply` need one of `im:message`,
`im:message:send_as_bot`, or `im:message:send`; image upload needs
`im:resource` or `im:resource:upload`. Subscribe the **Receive messages**
event under **Messenger**; without the matching subscription Feishu never
pushes those messages. The bot's own `open_id` is resolved via
`/open-apis/bot/v3/info`; `FeishuChannelOptions.botOpenId` can pin it and the
configured app id (`cli_…`) is used to recognize the bot's `app_id`-keyed
messages in fetched history.

### Group policy and mention semantics

Group messages are **@bot-only by default**. A group message is delivered only
when its `mentions[]` contains the bound bot's `open_id`, or when it replies to
a message authored by the bound bot. An explicit `all` policy is available in
`web.yml`:

```yaml
channels:
  instances:
    - id: feishu-main
      platform: feishu
      # ... credentials, allow, agentProfile ...
      options:
        groupMode: all # omit or "mention" for @bot-only
        respondToBots: false
```

Messages authored by other bots are ignored unless `respondToBots: true`
(which needs an `include_bot` receive scope). `groupMode: all` without
`im:message.group_msg` simply never receives unmentioned group messages.

Platform mentions never select an internal agent or worker. `mentions[]` is
preserved as display metadata and only the bound bot's own mention affects the
group receive gate. A message that @s another bot, another user, or a name
that looks like an internal worker still routes to the session bound to that
chat endpoint — the mention can only reach the endpoint it was sent to. Only
the Team / TSP room UI can select a specific member; the Feishu adapter has no
mention-to-agent routing path.

Rich `post` content (including `content_v2` markdown, `at`, `img`, and `media`
tags) is flattened to readable text. Images/files/audio/video are stored in the
instance inbox; a rich-post video also stores its cover image. Unsupported
message types keep a readable `[Feishu <type> message …]` marker with their
useful fields (name, summary, topic, template, options, …) rather than being
dropped.

## Slack

Slack has **two separate binding forms** (ADR-0182). They use different Slack
apps/scopes and different Zeta subsystems; enabling one does not enable the
other.

### Traditional Slack channel adapter (Socket Mode)

`platform: slack` is a full IM channel adapter over the official Slack Web API
and **Socket Mode** long connection. It needs no public URL, no inbound HTTP
listener, and no signing secret; `zetacode serve` dials
`apps.connections.open` with the app-level token and acknowledges `events_api`
envelopes by `envelope_id`.

#### Slack app setup

1. Create an app at <https://api.slack.com/apps> (internal app is enough; a
   Marketplace app is only required for the hosted MCP binding).
2. **Socket Mode → Enable Socket Mode**, then create an app-level token with
   `connections:write` (`xapp-…`).
3. **OAuth & Permissions → Bot Token Scopes** (least privilege; add only what
   you use):

   | Capability | Bot scopes |
   | --- | --- |
   | Send text / thread replies | `chat:write` |
   | Upload images/files | `files:write` |
   | Download inbound files (`files:read`) | `files:read` |
   | Receive/read channel messages and history | `channels:history`, `groups:history` |
   | Receive/read DMs and group DMs | `im:history`, `mpim:history` |
   | Discover conversations (`conversations.list`, `users.conversations`, `conversations.info`) | `channels:read`, `groups:read`, `im:read`, `mpim:read` |

4. **Event Subscriptions → Subscribe to bot events**:
   `message.channels`, `message.groups`, `message.im`, `message.mpim`,
   `app_mention`, and (for self membership events)
   `member_joined_channel` / `member_left_channel`.
5. Install the app to the workspace, copy the bot token (`xoxb-…`), and invite
   the bot to each channel it should serve (`/invite @bot`). A Slack user token
   (`xoxp-…`) is never accepted in place of the bot token. Alternatively let
   Zeta install the app through the OAuth v2 browser flow (step 6).
6. Validate and save both tokens **before** enabling the instance:

   ```sh
   zetacode channels login slack-main --token xoxb-… --app-token xapp-…
   ```

   Both token prefixes are checked locally (`xoxb-` / `xapp-`), then
   `auth.test` and `apps.connections.open` must accept them before
   `web.yml` changes. Wrong prefixes are rejected by config validation and by
   login; secrets are redacted from errors.

   Or install through Slack's OAuth v2 browser flow (`oauth.v2.access`), which
   mints the bot token and saves it after `auth.test`:

   ```sh
   zetacode channels login slack-main --oauth \
     --client-id 123.456 --client-secret <client-secret> \
     --redirect-uri https://your-host/callback --app-token xapp-…
   ```

   Configure reusable app client settings under the instance (accepted by CLI
   flags and gateway OAuth requests, and reused by the TUI login action):

   ```yaml
   options:
     slackOAuth:
       clientId: "123.456"
       clientSecret: "…"
       redirectUri: "https://your-host/callback" # optional; default loopback
       callbackPort: 43123 # optional; local callback port for a tunnel
       scopes: "app_mentions:read,channels:history,channels:read,chat:write,files:read,files:write,groups:history,groups:read,im:history,im:read,mpim:history,mpim:read"
       pkce: false # optional
   ```

   Slack OAuth cannot create the Socket Mode app-level token; pass
   `--app-token`, answer the TTY prompt, or follow the printed next step after
   the bot token is saved. The callback defaults to a `127.0.0.1` ephemeral
   port; a configured `redirectUri` must be registered in the Slack app
   (**OAuth & Permissions → Redirect URLs**). Use `--scopes` to request a
   narrower bot scope set than the default above. The TUI exposes the same
   flow as `/channels login <instance-id> [--oauth]`.

7. Configure the instance and allowlist:

   ```yaml
   channels:
     instances:
       - id: slack-main
         platform: slack
         label: Slack
         enabled: true
         agentProfile: default
         allow:
           peers: ["C0123456789", "D0123456789"] # channel/DM ids; team:<team_id> also matches
           # users: ["U0123456789"]              # optional sender restriction
           # mode: all                           # explicit allow-all (default is allowlist)
         credentials:
           botToken: "xoxb-…"
           appToken: "xapp-…"
         options:
           groupMode: mention # default; "all" answers every channel/group message
           respondToBots: false
   ```

   The instance is deny-by-default: an enabled Slack row with empty
   `allow.peers` refuses to start. Duplicate enabled instances sharing the same
   bot token are rejected; the machine-wide lease fingerprints `botToken` (the
   app-level token may rotate independently), so two config roots cannot run
   the same bot at once.

#### Inbound and outbound behavior

- **Surfaces.** Only an explicit `im` channel type (or a `D…` channel id) is a
  `dm`; `mpim` is a `group`; public/private channels are `channel`. Threads
  keep the channel id as `peer` and carry the thread root `ts` in `threadId`,
  `rootMessageId`, and `replyToMessageId`.
- **Mention policy.** DMs always pass. Channels and group DMs default to
  `groupMode: "mention"`: the bot must be mentioned (`<@U…>` targeting the bot
  or an `app_mention` event) or the message must reply in a thread that already
  contains the bot (`parent_user_id` naming the bot also counts). `groupMode:
  all` answers every delivered channel/group message and requires the matching
  history scopes. Other bots are ignored unless `respondToBots: true`; messages
  authored by the bound bot itself are always ignored.
- **Threads and history.** A thread reply gets bounded `conversations.replies`
  context (20 messages, hard cap 50) in `replyContext`; a failed fetch stays as
  `[thread context unavailable: …]`. The first delivered message of a non-DM
  channel backfills bounded `conversations.history` once per adapter start
  (20 messages / 4 000 chars by default; DMs skipped unless `historyInDms`).
- **Mentions and mrkdwn.** `<@U…>` mentions are parsed into `mentions[]`, user
  mentions render as `@name`/`@id`, the bot's own mention is removed, channel
  links become `#name`, links become `label (url)` or the raw URL, `<!here>` /
  `<!channel>` render as `@here` / `@channel`, and Slack HTML entities are
  decoded.
- **Attachments.** Inbound files are downloaded into the instance inbox with
  the bot token **only** for `https://files.slack.com` URLs; redirects are
  followed hop-by-hop with the header re-evaluated and remote/external files
  never receive the token. Failures (missing `files:read`, size cap, no storage)
  stay as explicit attachment errors/URLs instead of dropping the message.
  Outbound images/files use `files.getUploadURLExternal` → raw byte POST →
  `files.completeUploadExternal` (the three calls `files.uploadV2` wraps).
- **Outbound text.** `chat.postMessage` splits at 40 000 characters; a known
  thread/reply target sets `thread_ts` (`threadId` first, else
  `replyToMessageId`). HTTP 429 responses retry with `Retry-After`.
- **Identity, discovery, membership.** `auth.test` supplies the bot identity
  (`user_id`, `bot_id`, team, username). `conversations.list` (channels) and
  `users.conversations` (DMs/group DMs) are merged for `listConversations()`
  and `conversations.info` backs `getConversation()`. Bot
  `member_joined_channel` / `member_left_channel` events are reported as
  self membership changes.
- **Reconnect.** Socket Mode `disconnect` frames or socket closes trigger a
  jittered reconnect with a fresh `apps.connections.open` URL; invalid auth or
  token/scopes stop reconnecting and report `auth-failed`.

### Hosted Slack MCP binding (agent-assisted; not a channel listener)

The second binding form gives the **agent** Slack tools through Slack's hosted
MCP server. It is configured through the existing MCP config/`/mcp`/`mcp_manage`
surfaces and is **not** an inbound channel: it does not open Socket Mode,
receive Slack events, create `channels.instances[]` rows, enforce channel
allowlists/leases, or start agent turns from Slack messages.

- Endpoint: `https://mcp.slack.com/mcp` — JSON-RPC 2.0 over Streamable HTTP
  (`type: "http"`), no SSE.
- Authentication: confidential OAuth **user token**; Slack does not support
  Dynamic Client Registration. Register a Slack app (internal or Marketplace)
  and use its `clientId`/`clientSecret`:
  authorization `https://slack.com/oauth/v2_user/authorize`, token
  `https://slack.com/api/oauth.v2.user.access`.
- Config (`~/.zeta/agent/mcp.json` or `.zeta/mcp.json`):

  ```json
  {
    "mcpServers": {
      "slack": {
        "type": "http",
        "url": "https://mcp.slack.com/mcp",
        "oauth": {
          "clientId": "YOUR_SLACK_CLIENT_ID",
          "clientSecret": "YOUR_SLACK_CLIENT_SECRET",
          "authorizationUrl": "https://slack.com/oauth/v2_user/authorize",
          "tokenUrl": "https://slack.com/api/oauth.v2.user.access",
          "scope": "search:read.public,search:read.private,channels:history,chat:write",
          "resource": "https://mcp.slack.com"
        },
        "auth": {
          "type": "oauth",
          "tokenUrl": "https://slack.com/api/oauth.v2.user.access",
          "clientId": "YOUR_SLACK_CLIENT_ID",
          "clientSecret": "YOUR_SLACK_CLIENT_SECRET"
        }
      }
    }
  }
  ```

  Explicit `oauth.authorizationUrl`/`oauth.tokenUrl` let `/mcp reauth slack`
  start the browser flow without probing `mcp.slack.com` metadata first;
  `oauth.scope` and `oauth.resource` are optional overrides. Slack's token
  responses use HTTP 200 `{ "ok": false, "error": … }`; both login and refresh
  reject that envelope instead of storing an empty token. Refresh requires
  token rotation enabled for the Slack app (otherwise the response has no
  `refresh_token`).

- Agent-assisted flow:
  1. Ask the agent to inspect existing servers (`mcp_manage action: "servers"`
     or `"list"`).
  2. Add the Slack definition through the existing MCP surfaces: write/merge
     the `slack` entry above, use `mcp_manage action: "install"` with
     `target: "slack"`, `url: "https://mcp.slack.com/mcp"`, and the `oauth`
     client/endpoint object (the OAuth client block is required because Slack
     has no dynamic registration), or `zetacode mcp install slack --url
     https://mcp.slack.com/mcp --oauth-client-id … --oauth-client-secret …
     --oauth-authorization-url https://slack.com/oauth/v2_user/authorize
     --oauth-token-url https://slack.com/api/oauth.v2.user.access`. When a
     live connection fails with an OAuth challenge, the definition is kept and
     the install reports that authorization is still required instead of
     rolling back.
  3. Complete the user authorization with `/mcp reauth slack` (opens the
     browser; the token is stored per profile keyed by the server URL; CLI
     print mode can run `zetacode -p '/mcp reauth slack'`).
  4. Verify with `mcp_manage action: "describe"` / `"status"` and admit
     on-demand tools with `request_tool` if the server is configured that way.

See [MCP configuration](./mcp-config.md#slack-hosted-server-via-oauth) and
[mcp_manage](./tools/mcp_manage.md). Both binding forms may coexist; the
channel adapter is the IM entrance, while MCP is user-authorized Slack tooling
for the agent.

## Discord and QQ

Both channels are **deny-by-default**: a token/endpoint alone is not enough,
because a public guild or a QQ group is reachable by strangers who could open
workspaces and start turns. The adapter refuses to start until the allowlist
is non-empty, and `/api/channels/status` reports the reason.

### Discord

#### Developer Portal setup

1. In the [Discord Developer Portal](https://discord.com/developers/applications),
   create an application, open **Bot**, and reset/copy the bot token. The token
   is stored plaintext in `web.yml`; protect that file and rotate the token if
   it leaks.
2. Open **Bot → Privileged Gateway Intents** and enable **Message Content**.
   Without it Discord sends `MESSAGE_CREATE` frames without text and closes the
   gateway with 4013/4014 during IDENTIFY; the adapter reports `auth-failed`
   with a `MESSAGE_CONTENT intent is not enabled` detail and stops reconnecting
   instead of hammering the gateway.
3. Invite the bot with the `bot` and `applications.commands` scopes
   (**OAuth2 → URL Generator**). Grant at least **View Channels**, **Send
   Messages**, **Read Message History**, **Attach Files**, and **Send Messages
   in Threads** in the channels it should serve. `Read Message History` is what
   lets the first-turn context backfill work; without it the fetch is skipped
   and the message still reaches the agent.
4. Validate and save the token:

   ```sh
   zetacode channels login discord --token <bot-token>
   ```

5. Set the allowlist in `web.yml` and enable the channel:

   ```yaml
   channels:
      discord:
         enabled: true
         botToken: "…"
         allowedChannels: ["123456789012345678", "987654321098765432", "guild:555555555555555555"]
         allowedUsers: [] # optional sender restriction
   ```

`allowedChannels` holds guild channel ids, thread channel ids, and
`guild:<id>` entries that allow every channel in one guild. A thread message is
also checked against its parent channel id, so allowlisting a parent channel
covers its threads. `allowedUsers` optionally restricts senders to those user
ids. Discord is deny-by-default: an enabled instance with no entries does not
start. DMs are just another channel id for allowlisting; add the DM channel id
to accept one.

#### Inbound behavior

- **Threads.** Discord reports a thread as its own `channel_id`. The adapter
  resolves the channel/thread type from `GUILD_CREATE`/`THREAD_CREATE` (and one
  best-effort `GET /channels/:id` for a channel it has not seen), classifies
  the message as `chatType: "thread"`, sets `threadId`, and keeps `peer` equal
  to `channel_id` (the thread channel id) so bindings and sends target the
  exact conversation. Parent ids are used for allowlist matching and context
  labels.
- **History backfill.** On the first delivered message of each channel/thread in
  an adapter start, the adapter fetches at most 50 recent messages
  (`GET /channels/:id/messages?limit=50`), excludes the triggering message, and
  injects one bounded context block (4 000 characters by default) into that
  message. Later messages are not backfilled again, so the session transcript
  is not replayed on every turn. The fetch is best-effort: a missing permission,
  a deleted channel, or a rate limit leaves the body unchanged. DMs are skipped
  by default (no DM history in context).
- **Labels.** Channel and thread names learned from the gateway are shown in
  the history block with their ids (for example `#general (channel 123)`);
  when a name is unavailable the id is shown directly.
- **Triggers.** In guild channels, normal prose requires an @mention or a reply
  to one of the bot's messages. Plain control commands — `!workspace`,
  `!session`, `!model`, `!status`, plus `!help`/`!hello` and the other router
  commands — are served without a mention; command matching is whole-token, so
  prose such as `!planning` still needs a mention. DMs skip the mention gate
  (the instance allowlist still applies). The command router, not the AI,
  answers control commands.
- **Slash commands.** `/help` and `/status` answer ephemerally and never start a
  turn.

### QQ over OneBot v11 (bring your own bridge; owner-paused)

> **Owner pause (2026-11-12).** The OneBot v11 client is retained in the tree
> but is **not supported or recommended for production**. Zeta does not bundle,
> download, or auto-install a bridge, does not provide an official QQ Bot API
> (QQ Open Platform) adapter, and has no live bridge validation. Third-party
> bridge availability is not guaranteed and any account risk stays with the
> user. QQ is not a release asset; see
> [ADR-0035](../document/adr/0035-pause-qq-wecom-channels.md). The material
> below documents the retained code, not a support commitment.

Zeta implements the MIT-licensed [OneBot v11](https://github.com/botuniverse/onebot-11)
protocol only. It does **not** bundle, download, or auto-install a bridge, and
it never handles QQ login/QR or reads local QQ data. Run a bridge yourself:

| Bridge                                                         | Mode                          | License                                                                    | Notes                                                                           |
| -------------------------------------------------------------- | ----------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| [NapCat](https://github.com/NapNeko/NapCatQQ)                  | headless NTQQ protocol side   | Limited Redistribution License (non-commercial, no public modified builds) | most common; WebUI QR login; typical OneBot HTTP/WS ports 3000/3001, WebUI 6099 |
| [LLBot (LLOneBot)](https://github.com/LLOneBot/LuckyLilliaBot) | standalone                    | GPL-2.0                                                                    | OneBot 11 + Satori + Milky                                                      |
| SnowLuma (community mirror: [TomyJan/SnowLuma](https://github.com/TomyJan/SnowLuma))               | injects the desktop QQ client | source-available non-commercial EULA + proprietary native binaries         | newest and least stable; the official repository is currently unreachable, so do not rely on it for production                       |

In the retained code, forward mode (Zeta dials the bridge's OneBot WebSocket) is the default transport:

```sh
zetacode channels login qq --endpoint ws://127.0.0.1:3001 --token <access-token>
```

Reverse mode (the bridge dials a loopback server Zeta owns; token required):

```sh
zetacode channels login qq --mode reverse --port 8082 --token <access-token>
```

```yaml
channels:
   qq:
      enabled: true
      mode: forward # or reverse
      endpoint: ws://127.0.0.1:3001
      token: "…"
      port: 8082 # reverse mode only
      selfId: "10001" # optional; read from get_login_info otherwise
      allowedGroups: ["42"] # bare group numbers
      allowedUsers: ["900"] # bare QQ numbers for private chat
```

Group messages only start a turn when the bot is @mentioned; private chats are
accepted from every allowlisted user. Peers are namespaced `group:<id>` /
`user:<id>` so a group and a user with the same number never collide.

### WeCom / 企业微信 (not implemented; owner-paused)

There is **no WeCom adapter** in the tree: no encrypted callback listener, no
long connection, and no group-robot/webhook support. Both WeCom interface
families require IP, enterprise, developer, and user-admission allowlists,
which makes practical availability worse than Feishu. **Feishu / Lark is the
existing enterprise channel.** The pause is recorded in
[ADR-0035](../document/adr/0035-pause-qq-wecom-channels.md); no WeCom
implementation should be inferred from the QQ/OneBot surface.

## `logout`, `enable`, `disable`

`logout wechat` calls the adapter's `unbind`: it asks the server to reset the
channel, then clears the bot token, iLink ids, and peer tokens. It still clears
local credentials when the reset request cannot reach the network.
`logout feishu` clears `channels.feishu.appId` and `appSecret` (the `domain`
stays); `logout telegram` clears `channels.telegram.botToken`; `logout slack`
clears `botToken` and `appToken`. A process already hosting
that channel keeps its in-memory connection until it stops (the GUI's
in-process unbind is immediate); restart the host to apply the logout.

`enable` / `disable` persist `channels.<id>.enabled`. Enabling means the next
`zetacode serve` start (or live config re-apply from the serve IM page) starts
this channel; a running serve keeps its current set until it restarts or
re-applies the config. Disabling never touches credentials.

## Hosting is serve-only

`zetacode serve` is the only process that loads IM channel adapters. A local
interactive or print session (`zeta`, `zetacode`, `zetacode --standalone`) is a
complete agent process but never opens an IM listener and never starts a host
in the background (ADR-0139). `serve --channels` (or any instance enabled in
`web.yml`) hosts every enabled channel in the serve process, together with the
coordinator/workspace router; `channel_send` is available in that hosted
runtime (see the [`channel_send` tool](./tools/channel_send.md)). There is no
CLI-session host and no standalone `--channels` launch flag.

Lifecycle:

- The runtime starts with the serve process after the coordinator session is
  prepared; the coordinator/workspace router owns inbound delivery.
- One host per bot: a second `serve` on the same config root is refused with a
  message naming the live pid (`<agent dir>/run/channels.lock`); the losing
  process keeps serving without listeners. A second config root/process with
  the same external bot credential is refused per-account by the machine-wide
  credential lease, and `channels status` exposes the holder.
- Channels that are enabled but missing credentials are skipped by the adapter
  with a warning. WeChat without a token is skipped until paired through the
  instance login control or `zetacode channels login <instance-id>`.

## `/channels` in the TUI

`/channels` opens **Settings → Runtime → IM runtime**. The same page is
discoverable in the command palette and supports mouse selection, configured
confirm/cancel keys and a visible Back action. It uses the registered local
`zetacode serve` of the same version and the existing `web.yml` authority.

The nested page lists bot instances, Agent Profiles, explicit bindings to
existing native conversations, and the runtime conversation registry. It can
save existing instances, Profiles and bindings. Creating them, instance login,
credential entry, WeChat QR/reconnect/unbind, Profile target/tool/memory editors
and bot test messages remain in the serve gateway/API for now. Secrets never
enter the transcript. For navigation, sharing rules and validation limits, see
[IM runtime](./im-runtime-ui.md). A standalone `zeta` (or `zetacode
--standalone`) session does not auto-start a serve for this page; it shows the
missing-serve error until one is running.

Explicit administrative commands remain available:

```text
/channels status
/channels instances
/channels login <instance-id> [--oauth]   (Slack browser OAuth; uses options.slackOAuth)
/channels enable-instance <instance-id>
/channels disable-instance <instance-id>
```

Status output stays redacted. Instance switches preserve saved credentials and
write `web.yml`; apply them in the running serve (IM runtime page or restart
serve). Slack browser OAuth is available from the TUI as `/channels login
<instance-id> [--oauth]` (using `options.slackOAuth` in `web.yml`); other
credential/QR login remains `zetacode channels login <instance-id>`. The
nested editor does not start another channel runtime. QQ/WeCom development is
paused.

Lock behavior: a serve process that has only an unpaired WeChat enabled starts
no host for it and takes **no** `channels.lock`, so `zetacode channels login
wechat` from another terminal still works. If serve hosts another channel, its
lock names that channel; a WeChat login is allowed because the host does not
own WeChat. A host that already owns WeChat refuses the second login instead of
racing its connection. `channels.pairing.lock` serializes QR logins
independently of `channels.lock`.

## Relationship to `serve` and the GUI

| Surface                     | What it does                                                                                                                   |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `zetacode serve --channels` | Hosts the runtime in the web server process with the coordinator/workspace router (the only host).                             |
| `zeta` / `zetacode` local   | Never hosts IM adapters or starts a serve; `channel_send` is unavailable (ADR-0139).                                           |
| `zetacode channels …`       | Inspects/pairs/configures the shared `web.yml`; never hosts.                                                                   |
| `/channels` (TUI)           | Runtime overview over the registered local serve: lists instances, Profiles, bindings and conversations and saves existing items; `/channels login <id>` runs Slack browser OAuth, while creation/credential/QR login remain in serve/CLI. No second host; standalone `zeta` does not auto-start serve. |

The gateway routes (`/api/channels/instances`, `/api/im/*`, and the per-instance
WeChat login controls) read the in-process serve runtime. They are one more
front-end, not a second state store.

## Examples

```sh
# What is enabled, and is a bot live right now?
zetacode channels status

# Pair WeChat with no browser
zetacode channels login wechat --timeout 120

# Validate a Feishu app credential, then save it
zetacode channels login feishu --app-id cli_xxx --app-secret xxx

# Validate a Telegram bot token with getMe, then save it
zetacode channels login telegram --token 123456:ABC-DEF

# Host the enabled bots in serve, even if web.yml enables nothing
zetacode serve --channels

# Validate a Discord bot token, then save it
zetacode channels login discord --token MTIz…

# Validate Slack bot + app-level tokens (Socket Mode), then save them
zetacode channels login slack-main --token xoxb-… --app-token xapp-…

# Install the Slack app through OAuth v2 in the browser (bot token), then add the app token
zetacode channels login slack-main --oauth --client-id … --client-secret … --app-token xapp-…

# Validate a retained, unsupported OneBot bridge endpoint (owner-paused)
zetacode channels login qq --endpoint ws://127.0.0.1:3001 --token abc

# Forget the WeChat pairing
zetacode channels logout wechat
```
