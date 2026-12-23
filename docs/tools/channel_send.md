# channel_send

> Push a message to the remote IM channel (WeChat / Feishu / Telegram / Discord / QQ / Slack) the user talks to through `zetacode serve`. The agent decides what is worth forwarding; working-tool output is never sent automatically.

## Source
- Entry: `packages/coding-agent/src/tools/channel-send.ts`
- Model-facing prompt: `packages/coding-agent/src/prompts/tools/channel-send.md`

## Registration / Visibility
- Web/desktop mode only: available when the session runs under `zetacode serve` with a channel runtime and `channels.enabled` is not `false`.
- Rejected in plain CLI sessions (`isToolAllowed` returns `false` when `ToolSession.channelSend` is undefined).

## Inputs

| Field | Type | Required | Description |
|---|---|---:|---|
| `text` | `string` | Yes | Message body to send. |
| `to` | `string` | No | Target peer identifier (WeChat user id / Feishu open_id / Telegram chat_id / Discord channel id / QQ group or user id / Slack channel or DM id). Defaults to the current turn's origin chat (the user who sent the message being answered). Explicit peers must be allowed by the instance allowlist (`allow.peers` or `allow.mode: "all"`) or bound in `remote.imBindings`. |
| `instance` | `string` | No | Exact channel instance id. Use it to choose one bot when several run on the same platform. Defaults to the current turn's origin instance. |
| `channel` | `"wechat" \| "feishu" \| "telegram" \| "discord" \| "qq" \| "slack"` | No | Platform selector. Defaults to the current turn's origin platform. |

For a Slack instance, configure the bot credential with `zetacode channels login <instance-id> --token xoxb-… --app-token xapp-…` or the browser install `zetacode channels login <instance-id> --oauth` (which also needs the manually minted app-level `xapp-…` token for Socket Mode). The Slack hosted MCP server is a separate agent tool surface, not a `channel_send` target.

## Outputs
- `content[0].type = "text"` — `"Sent."` on success.
- `isError: true` with an explanatory message when the channel runtime is unavailable, no peer is bound, or delivery throws.

## Side Effects
- Sends a user-visible message on the external IM platform. No local filesystem or process effects.

## Errors
- `channel_send is not available in this session (CLI mode or no channel runtime).`
- `No channel or peer bound to this session` — raised when no target can be resolved (no active turn origin and no inbound message yet).
- `channel_send: this turn has <n> IM origins …; pass instance=<id> …` — a turn fed by several instance/chat origins requires an explicit target instead of guessing.
- `channel_send: peer "<peer>" is not bound or allowed for instance "<id>"` — the target is neither in the instance allowlist nor a bound conversation; arbitrary platform ids are refused for every caller (including gateway operators). The gateway route `POST /api/channels/send` applies the same policy and additionally requires a write-scoped credential and the central 2FA write gate.
- `channel_send failed: <reason>` — the underlying channel delivery threw (e.g. WeChat missing `context_token` for the peer).
