# @linxiraos/pi-channels

IM channel adapters for Zeta: WeChat (ClawBot / iLink), Feishu / Lark,
Telegram, Discord (official Bot API), and QQ over a user-supplied OneBot v11
bridge, plus the `ChannelHost` coordinator bridge, session router, workspace
router, IM control, plan-approval, and plan-image helpers.

The channel runtime is embedded in `zeta serve`; the CLI never imports this
package directly (no channel listeners exist outside a `ZetaServer`).

## Inbound guarantees

- `channels.allowedPeers` (when non-empty) plus the per-platform lists for
  Discord (`allowedChannels`/`allowedUsers`) and QQ
  (`allowedGroups`/`allowedUsers`) are checked before routing: an unauthorized
  peer is refused explicitly and never reaches the command router, a
  workspace/direct session, a bot session, or the relay. Discord and QQ are
  deny-by-default: an enabled channel with an empty list does not start.
- Messages are deduped per channel by platform message id. The seen ids live
  in `<agent dir>/run/channels-seen.json`, so a retried update after a restart
  or reconnect is dropped instead of answered twice. Platforms that expose no
  message id (some WeChat payloads) skip dedupe rather than guessing.
- Replies are correlated with the delivered message via the session's IRC
  wake-turn observer (`ReplyCorrelator`): a turn answers the chat whose
  message it was started for, and TUI/Web attach turns on the same session
  never consume an IM reply slot.

## Feishu / Lark inbound context and media

Text, rich `post` (including `content_v2`), image, file, audio, video, and
media events reach the same inbound session route. Media resources are fetched
with the bot's SDK client and streamed into the instance's
`channels-inbox/<instance>/<message-id>` directory. The shared attachment byte
cap is 100 MiB; a failed or oversized download reaches the agent as an
unavailable attachment, without a partial file or a fabricated download URL.
Missing resource keys and disabled storage are also explicit attachment
failures. Unsupported types keep a readable `[Feishu <type> message …]` marker
instead of being dropped silently. This does not add outbound file support or
change secret storage (ADR-0030). The additive authenticated-source API is
proposed in
[ADR-0065](../../document/adr/0065-feishu-bounded-inbound-resources.md).

Thread and reply ids (`thread_id`, `root_id`, `parent_id`), `create_time`,
`sender.sender_type`, and `mentions[]` are carried on `InboundMessage`
(`threadId`, `rootMessageId`, `replyToMessageId`, `senderType`, `mentions`,
`replyContext`). On a reply or thread message the adapter fetches the quoted
message (`im.message.get`) or bounded thread history (`im.message.list`, up to
20 messages, hard-capped at 50) and prepends it to the prompt; a failed fetch
becomes an explicit `[quoted message unavailable: …]` / `[thread context
unavailable: …]` marker. A thread reply is also bot-directed when the fetched
thread history contains the bot, even if the event only carries `thread_id`.
Outbound replies use `im.message.reply` with `reply_in_thread` for thread
replies and a `uuid` reused across retries; non-replies still use
`im.message.create`. Both share a 5 QPS token bucket and retry rate-limit
responses (`230020`, `99991400`, `99991401`, `11232`, HTTP 429) with
exponential backoff or the platform's `x-ogw-ratelimit-reset` value.

Group messages default to @bot-only (`options.groupMode: "mention"`). An
explicit `options.groupMode: "all"` answers every group message and requires
the app permission `im:message.group_msg` (or
`im:message.group_msg.include_bot:read` for messages from other bots); without
the matching receive scope Feishu never pushes unmentioned group messages.
Mention-only deployments need `im:message.group_at_msg:readonly`
(`im:message.group_at_msg.include_bot:readonly` for mentions from bots), and
private chats need `im:message.p2p_msg:readonly`. Messages authored by other
bots are ignored unless `options.respondToBots: true`.

Platform mentions are display metadata and a group receive gate only: they
never select an internal agent or worker. A message that @s another bot or
user still reaches only the session bound to that chat endpoint; only the
Team/TSP room UI can select a specific member.
