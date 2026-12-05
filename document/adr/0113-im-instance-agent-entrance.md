# 0113. One channel instance belongs to one agent; chats are discovered entrances

- **Status:** Accepted
- **Date:** 2026-12-05
- **Deciders:** Zeta owner
- **Links:** [Channels](../../docs/channels.md), [IM config](../../packages/coding-agent/src/channels/im-config.ts), [IM router](../../packages/coding-agent/src/channels/session-router.ts), [Feishu adapter](../../packages/channels/src/feishu.ts), [Discord adapter](../../packages/channels/src/discord.ts), [ADR-0061](0061-explicit-shared-im-conversation.md)

## Context

An IM bot account is a platform-side identity, not a chat. A Feishu
application bot is identified by one `app_id` and `app_secret`; it can be added
to many groups and can receive private messages from many users. Discord has
the same shape at a coarser level: one bot token joins many guilds, and may
receive direct messages subject to mutual-guild and user privacy rules.

The current configuration lets each `ImBinding` name its own
`agentProfileId`, `sessionId`, and target. That is useful for an explicit
shared conversation, but it also allows one channel instance to route
different chats to different agents. It also requires an operator to create a
binding for every group before the bot can answer there, which contradicts how
Feishu and Discord bots are actually deployed.

The runtime also treats `lastInbound` as the default `channel_send` target.
When several chats share one session, a turn's progress message can therefore
land in the most recently active chat rather than the chat that started the
turn.

Feishu and Discord are the reference platforms because their APIs expose
enough identity and membership data to model this precisely. WeChat's current
iLink bot is direct-message only; QQ's official bot requires a trusted IP that
ordinary dynamic-IP deployments cannot provide. The channel layer must expose
capabilities rather than pretending every platform has the same surface.

## Decision

1. **One channel instance is one bot credential.** A Feishu instance is one
   `app_id` + `app_secret` pair (optionally `domain: feishu | lark`). A Discord
   instance is one bot token. An instance is bound to exactly one agent profile
   and one target. `app_id` is not a platform-wide singleton: multiple Feishu
   applications, and therefore multiple instances, may belong to one agent.
2. **One agent may own many instances.** Main, Team room, and worker roles use
   separate bot instances. An instance never routes different chats to
   different agents.
3. **Chats are entrances, not agent bindings.** A group, private chat, channel,
   or thread is a discovered entrance under its instance. Entrances carry
   platform, instance, chat, thread, sender, message id, sender type, mentions,
   and timestamp. An entrance selects a conversation/transcript, never a
   different agent or target. Optional allowlists decide admission after the
   platform has delivered the event.
4. **The platform owns membership.** Feishu controls whether a bot can be
   added to a group, whether external groups or external private messages are
   allowed, and which users are in the app's availability scope. Discord
   controls guild membership and direct-message privacy. Zeta only records
   what arrived and applies its own admission policy; it does not claim it can
   prevent a group owner from adding a bot.
5. **Discovery is a capability, not an assumption.** Adapters expose an
   identity, bounded conversation discovery when the platform supports it, and
   membership events when available. Feishu's group-list endpoint excludes
   p2p chats; private entrances are discovered from the first inbound event.
   Discord guild channels/threads are discoverable, while group DMs are not a
   stable bot surface. Adapters that cannot discover (WeChat direct messages)
   declare that capability false.
6. **Outbound is turn-scoped.** The final automatic reply goes only to the
   entrance that woke the turn. `channel_send` defaults to the active turn's
   entrance, requires an explicit target when a turn has multiple distinct
   entrances, and must not fall back to a global last-inbound chat. Only a
   final assistant message with no tool-call blocks is eligible for automatic
   delivery; progress or tool-associated prose is never forwarded implicitly.
7. **Shared transcripts stay explicit.** Multiple entrances may still name the
   same conversation only through the existing explicit-shared-conversation
   contract (ADR-0061), with the same profile and target. It is a trust
   expansion, not the default for a bot that joins many groups.

## Consequences

Easier: a bot can be installed in many groups without per-group agent
configuration; main/room/worker separation maps to separate bot instances;
Feishu and Discord share one adapter contract; outbound replies cannot drift to
another chat; WeChat and future plugin adapters can declare partial
capabilities instead of emulating Feishu.

Harder: existing configurations that bind one instance to multiple agent
profiles must be rejected or migrated; discovery and membership events need
platform permissions; channel adapters must expose identity and capabilities;
the old `lastInbound` convenience cannot be used as an implicit target.

The platform does not guarantee that a bot remains in a group or that a user
can receive a direct message. Discovery is therefore a best-effort read model,
never an authorization source.

## Alternatives

- **Keep per-chat agent bindings.** Rejected: it makes one bot instance a
  router for unrelated agents, complicates memory and tool policy, and has no
  precedent in the platforms' own bot model.
- **One platform account for all agents.** Rejected: the platform gives one
  bot identity; sharing it across agents makes sender identity, replies, and
  memory inseparable.
- **Treat every group as a new bot binding.** Rejected: Feishu and Discord
  manage installation themselves; requiring an operator to pre-create a row
  for every group breaks the normal bot deployment flow.
- **Require full platform capability.** Rejected: WeChat is direct-message
  only and QQ official is paused; the contract must support partial
  capabilities.

## Links

- [Channels](../../docs/channels.md)
- [IM runtime UI](../../docs/im-runtime-ui.md)
- [ADR-0061](0061-explicit-shared-im-conversation.md)
- [Feishu receive event](https://open.feishu.cn/document/server-docs/im-v1/message/events/receive)
- [Feishu group list](https://open.feishu.cn/document/server-docs/group/chat/list)
- [Feishu bot added event](https://open.feishu.cn/document/server-docs/group/chat-member/event/added-2)
- [Discord channel resource](https://docs.discord.com/developers/resources/channel)
