## [Unreleased]

## [1.5.43] - 2026-12-26

- No user-visible changes.

## [1.5.43] - 2026-12-26

- No user-visible changes.

## [1.5.42] - 2026-12-26

- No user-visible changes.

## [1.5.41] - 2026-12-25

- No user-visible changes in this release.

## [1.5.40] - 2026-12-24

- No user-visible changes in this release.

## [1.5.39] - 2026-12-24

- No user-visible changes in this release.

## [1.5.38] - 2026-12-23

- Repository metadata now names the canonical `Linxira/linxira-zeta` GitHub repository so npm trusted publishing and provenance checks match GitHub Actions.

## [1.5.37] - 2026-12-22

- Version follows the Zeta 1.5.37 release; no package-specific user-facing change.

## [1.5.36] - 2026-12-22

- Version follows the Zeta 1.5.36 release; no package-specific user-facing change.

## [1.5.35] - 2026-12-20

- Version follows the Zeta 1.5.35 release; no package-specific user-facing change.

## [1.5.34] - 2026-12-20

### Added

- Machine-wide channel account leases prevent two processes or duplicate configs from owning the same external bot credentials.

### Fixed

- Discord, Feishu and Telegram chat-type classification keeps group DMs and unknown invitation types on the non-private group policy path; inbound thread/context metadata is preserved for host routing.

## [1.5.33] - 2026-12-17

- Version follows the Zeta 1.5.33 release; no package-specific user-facing change.

## [1.5.32] - 2026-12-17

- Version follows the Zeta 1.5.32 release; no package-specific user-facing change.

## [1.5.31] - 2026-12-15

- Version follows the Zeta 1.5.31 release; no package-specific user-facing change.

## [1.5.30] - 2026-12-14

- Version follows the Zeta 1.5.30 release; no package-specific user-facing change.

## [1.5.29] - 2026-12-14

### Fixed

- Released with Zeta 1.5.29; no package-specific API change.

## [1.5.28] - 2026-12-13

### Fixed

- Released with Zeta 1.5.28; no package-specific API change.

## [1.5.27] - 2026-12-12

### Changed

- Released with Zeta 1.5.27; no package-specific API change.

## [1.5.26] - 2026-12-11

### Changed

- Released with Zeta 1.5.26; no package-specific API change.

## [1.5.25] - 2026-12-10

### Changed

- Released with the 1.5.25 line; no user-visible change in this package.

## [1.5.24] - 2026-12-09

### Changed

- Released with the 1.5.24 line; no user-visible change in this package.

## [1.5.23] - 2026-12-06

### Changed

- Kept channel runtime contracts aligned with the Zetacode 1.5.23 release.

## [1.5.22] - 2026-12-05

### Changed

- Discord: thread-aware inbound context (thread id, parent channel, labels), one-time bounded channel/thread history backfill, and plain `!workspace`/`!session`/`!model`/`!status` control commands without a mention. Normal guild prose still requires an @mention or reply, and DMs skip history by default.

## [1.5.21] - 2026-12-03

### Changed

- Maintained channel runtime contracts for the 1.5.21 release.

## [1.5.20] - 2026-12-01

### Fixed

- Restored channel runtime contracts for the 1.5.20 release.

## [1.5.19] - 2026-11-30

### Changed

- Kept channel and bot wiring on the Zeta configuration and session contracts.

## [1.5.18] - 2026-11-29

### Changed

- Version 1.5.18 lockstep release; no package-specific source change.

## [1.5.17] - 2026-11-28

### Changed

- Version 1.5.17 lockstep release; no package-specific source change.

## [1.5.16] - 2026-11-28

### Changed

- IM runtime pages, attach routing, and PM session candidates ship in the 1.5.16 line.

## [1.5.15] - 2026-11-27

### Changed

- Aligned with the OMP 19.2 runtime merge and the Zeta 1.5.15 version line.

## [1.5.14] - 2026-11-22

### Changed

- Included in Zeta 1.5.14; no package-specific user-visible changes.

## [1.5.13] - 2026-11-21

### Changed

- Included in Zeta 1.5.13; no package-specific user-visible changes.

## [1.5.12] - 2026-11-20

### Changed

- IM channels are hosted by the shared Host, so a normal launch and `zetacode web` share one channel runtime.

## [1.5.11] - 2026-11-20

### Fixed

- QQ direct messages listed in `allowedUsers` are now authorized even when the instance's peer list contains only groups; a users-only QQ allowlist starts instead of being rejected.

## [1.5.10] - 2026-11-19

### Changed

- Public npm consumers pick up bounded Feishu/Lark image and file downloads, including attribution for attachment-only messages and unavailable downloads.

## [1.5.2] - 2026-11-13

### Changed

- Released as part of Zeta 1.5.2 asset review; no package-specific user-visible changes.
- Feishu/Lark image and file events now stream authenticated resources to the instance inbox with the shared byte cap. Media-only messages and unavailable downloads reach the agent with their sender/message attribution; unsupported message types are explicitly rejected.

## [1.5.1] - 2026-11-10

- Added the Discord channel (official Bot API): Gateway v10 with the
  `MESSAGE_CONTENT` intent, guild-channel/DM routing, @mention and reply
  triggers, ephemeral `/help` + `/status`, attachment download with a size cap,
  2 000-character splitting, 429 handling, resume/reconnect, and health states
- Added the QQ channel as a generic OneBot v11 client (forward or reverse
  WebSocket, Bearer token, `echo` correlation, group/private peers, images,
  reconnect, `get_status` probing). Bridges are bring-your-own: nothing is
  bundled, downloaded or installed. NapCat and LLOneBot are documented as
  user-supplied processes; SnowLuma is experimental and documented at its
  community mirror. Bridge licences and account risk stay with the user
- Added per-platform deny-by-default allowlists (`channels.discord.allowedChannels`,
  `channels.qq.allowedGroups`) and extended `ChannelStatus` with the adapter
  health (`state`, `detail`, `lastError`, `since`, `lastInboundAt`)
- Inbound adapters now report a structured message (sender, chat type, reply
  target, attachments) instead of `(peer, body, messageId)`; the runtime folds
  downloaded attachment paths into the body the agent reads

## [1.5.0] - 2026-11-09

- Released as part of Zeta 1.5.0; no package-specific user-visible changes.

## [1.4.13] - 2026-11-08

- `channels.allowedPeers` is now the first inbound check, ahead of command routing and the workspace/direct/bot/relay dispatch: an unauthorized sender gets an explicit refusal and can never open an arbitrary workspace path or start a turn
- Inbound messages are deduped by platform message id with durable per-channel state (`<agent dir>/run/channels-seen.json`), so a restart or reconnect replay is never answered twice; the WeChat adapter no longer reports the bot id as a message id
- Replies are correlated with the delivered message/thread through the session's IRC wake-turn observer instead of a global turn FIFO: two chats sharing one session never swap answers, a Studio/attach turn consumes no IM reply slot, and a `workspace_run` delegation is resolved only by its own turn

## [1.4.12] - 2026-11-08

- Released as part of Zeta 1.4.12; no package-specific user-visible changes.

## [1.4.11] - 2026-11-06

- Released as part of Zeta 1.4.11; no package-specific user-visible changes.

## [1.4.10] - 2026-11-05

- Released as part of Zeta 1.4.10; no package-specific user-visible changes.

## [1.4.9] - 2026-11-03

- Synced with upstream OMP v18.18.0.

## [1.4.7] - 2026-10-30

- Released as part of Zeta 1.4.7; no package-specific user-visible changes.

## [1.4.6] - 2026-10-28

- Released as part of Zeta 1.4.6; no package-specific user-visible changes.

## [1.4.5] - 2026-10-28

- Synced with upstream OMP v18.18.0.

## [1.4.4] - 2026-10-26

- Released as part of Zeta 1.4.4; no package-specific user-visible changes.

## [1.4.3] - 2026-10-25

- Released as part of Zeta 1.4.3; no package-specific user-visible changes.

## [1.4.2] - 2026-10-24

- Version alignment with the 1.4.2 release line (no behavioral changes).

## [1.4.1] - 2026-10-23

- Version alignment with the 1.4.1 release line (no behavioral changes).

## [1.4.0] - 2026-10-21

- Feishu and Telegram log in with credentials as well as the WeChat QR: credentials are validated before they are written (Feishu tenant token plus bot info, Telegram `getMe`), secrets are masked in errors, and unbinding clears exactly the fields that channel owns

- Channel config writes go through a read-modify-write under one file lock with a shared reader, and the runtime lock is published atomically (temp file + link), so concurrent `login`/`serve`/settings writers no longer drop keys
- `channels.reportPolicy` is read from settings instead of being inert, and a session-only route mapping is cleaned up when its session ends

## [1.3.2] - 2026-10-19

- Version line moves to 1.3.2 with the rest of the suite; no user-visible change in this package.

## [1.3.1] - 2026-10-19

- 版本线推进至 1.3.1；本版无独立用户可见变化。

## [1.3.0] - 2026-10-18

- 版本线推进至 1.3.0；本版无独立用户可见变化。

## [1.2.0] - 2026-10-12

- 版本线推进至 1.1.28；本版无独立用户可见变化。

## [1.1.27] - 2026-10-07

- 版本线推进至 1.1.27；本版无独立用户可见变化。

## [1.1.26] - 2026-10-03

- 版本线推进至 1.1.26；本版无独立用户可见变化。

## [1.1.25] - 2026-10-03

- 版本线推进至 1.1.25；本版无独立用户可见变化。

## [1.1.24] - 2026-10-03

- 上游 v18.4.11 集成；本轮无用户可见变更。

## [1.1.22] - 2026-09-30

- 随 1.1.22 版本线发布;无面向用户的行为变化。

## [1.1.20] - 2026-09-23

- 版本线推进;本版无独立用户可见变化。

## [1.1.19] - 2026-09-22

- 版本线推进;本版无独立用户可见变化。

## [1.1.18] - 2026-09-22

- 包元数据:author/maintainer 更新为 Linxira-OS,LICENSE 追加 Linxira-OS 版权行(发行面变更)。

## [1.1.16] - 2026-09-19

- 上游 v18.2.5 维护同步。

## [1.1.15] - 2026-09-16

- 随 1.1.15 版本线发布:上游 v18.1.17–v18.1.21 同步带过,无 API 变化。

## [1.1.14] - 2026-09-12

- 随 1.1.14 版本线发布:bazel 构建面(crates/*/BUILD.bazel)版本号纳入一致性检查,CI 原生构建与桌面冒烟守卫修复。

## [1.1.13] - 2026-09-10

- 上游 v18.1.16 同步,内部修复。

## [1.1.12] - 2026-09-10

- 品牌与合并工具链维护版本;无本包用户可见变更。

## [1.1.11] - 2026-09-08

- OMP v18.1.13 + v18.1.14 dual-tag sync baseline; no package-specific user-visible changes.

## [1.1.10] - 2026-09-07

- OMP v18.1.11 sync baseline (`e3106be68f`); no package-specific user-visible changes.

## [1.1.9] - 2026-09-05

- v18.1.10 sync baseline; channel tools remain top-level-session only.

## [1.1.8] - 2026-09-04

- OMP sync v18.1.2–v18.1.5: channel forwarding task-depth guard and channel tool surface alignment.

## [1.1.7] - 2026-09-01

- 版本线随 1.1.7 发布对齐（随本体 v18.0.11 同步与主题/网关更新），包内无独立变更。

## [1.1.6] - 2026-08-30

- 同步上游 OMP v18.0.9（`cc14e04f075d`）。

## [1.1.5] - 2026-08-26

- 随 1.1.5 版本线对齐发布：OMP v18.0.6 同步未触及本包，无独立功能变更。

## [1.1.4] - 2026-08-26

### Changed

- 同步 1.1.4 发布线（与 1.1.3 无功能差异）。

## [1.1.3] - 2026-08-25

### Fixed

- Republished as 1.1.3 to reset the latest tag after the broken 1.1.2 (no functional change over 1.1.1).

## [1.1.2] - 2026-08-25

### Fixed

- Republished as 1.1.2 to reset the `latest` tag after the broken 1.1.0 (no functional change over 1.1.1).

## [1.1.1] - 2026-08-25

### Fixed

- Published tarballs now carry real dependency versions instead of Bun's `catalog:` protocol (1.1.0 installs failed with "Unsupported URL Type catalog:").

## [1.1.0] - 2026-08-25

### Changed

- 同步上游 OMP v18.0.3 / v18.0.4（内部运行时与构建改进，无独立用户可见变更）。

## [1.0.11] - 2026-08-22

### Added

- IM channel adapters extracted from @linxiraos/zeta: WeChat (ClawBot / iLink), Feishu / Lark, and Telegram channels plus the `ChannelHost` coordinator bridge, session router, workspace router, IM control, plan approval, and plan image helpers. The channel runtime now lives in its own publishable package.
