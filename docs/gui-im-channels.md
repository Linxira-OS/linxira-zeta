# IM channels in Work Studio

> **Archived surface (ADR-0100).** Work Studio and the Electron desktop are retired. This page documents archived code for reference only; it is not built, packaged, or shipped.


> **Status (2026-11-17).** Work Studio uses **Settings → IM 运行时**
> (`retired/web-app/src/studio/settings/ImRuntimePage.tsx`), served by `zetacode serve`.
> TUI uses **Settings → Runtime → IM runtime**, or `/channels`, with the same
> native gateway and config authority. See [IM runtime](./im-runtime-ui.md) for
> the nested TUI editor, temporary credentials and validation limits.
> The desktop tray's legacy **IM 渠道** item (`app.settings:channels`) is aliased to this group.
> `ImChannelsPane.tsx` remains only as a legacy component and is not mounted;
> QQ/Discord credentials are configured on the runtime instance, not through
> the removed legacy credential section. Neither the paused Rust GUI
> (`main/crates/zetawork-gui`) nor the frozen `web-ui/` snapshot is a channel
> settings surface.

> **Owner pause (2026-11-12).** QQ (OneBot v11) and WeCom (企业微信) are
> owner-paused ([ADR-0035](../document/adr/0035-pause-qq-wecom-channels.md)).
> The retained QQ adapter is still registered, so a QQ row can appear in this
> UI; that is **not** a support or release promise, no bridge is bundled, and
> there is no official QQ Bot API adapter or live validation. WeCom has no
> adapter. Feishu remains the existing enterprise channel. Existing UI code is
> retained unchanged.

The pane is a front-end over `/api/channels/instances` and `/api/im/*`. Device,
pairing, remote-token and TOTP actions live next door in **Settings → 身份与设备**
(`SecuritySettingsPane.tsx`); the surface matrix shared by both pages is
documented in [Work Studio surfaces](./work-studio-archive.md). It keeps no state store of its own: `~/.zeta/agent/web.yml` and
the live `serve` channel runtime remain the only truth, shared with the TUI
runtime settings and `zetacode channels …`. Opening the pane reads the gateway,
a write re-reads it, and nothing renders a value the gateway did not send.

## Routes used

| Surface            | Route                                                                                 | What the page does with it                                                                                   |
| ------------------ | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Runtime state      | `GET /api/channels/status`                                                            | `{id, running}` per instance; polled while the page is visible                                               |
| Instances          | `GET/PUT /api/channels/instances`                                                     | Per-platform instances, note, enabled, profile, model and masked credentials; writes preserve stored secrets |
| Instance lifecycle | `POST /api/channels/instances/<id>/enable`, `…/disable`, `…/validate`                 | Toggle one instance, validate its credential bag against the platform                                        |
| WeChat login       | `GET /api/channels/instances/<id>/wechat/qrcode`, `POST …/reconnect`, `POST …/unbind` | Per-instance QR + state, fresh login, logout                                                                 |
| Agent profiles     | `GET/PUT /api/im/agents`                                                              | Persona, model, location, tool allowlists and memory backend                                                 |
| Bindings           | `GET/PUT /api/im/bindings`                                                            | Instance + chat + profile + target + conversation key + answer/mention/observe                               |
| Conversations      | `GET /api/im/conversations`, `POST /api/im/conversations/attach`                      | Name-first chooser over bot sessions and existing Studio/TUI transcripts; attach reuses the file, no copy     |
| Bot commands       | `GET /api/im/commands`                                                                | Backend-resolved binding/session/model/role/voice/examples                                                   |
| One test message   | `POST /api/channels/send`                                                             | `{channelId, to, text}` through the running channel                                                          |

## Channels and runtime words

One row per adapter — 微信, 飞书 / Lark, Telegram, Discord, QQ (OneBot v11,
retained/owner-paused) — each with an enable switch and two chips. WeCom has no
adapter row because no adapter exists:

- **运行中** — the status list reports the channel running;
- **已停止** — the config disables it;
- **错误：运行时未启动** — the config enables it but the status list does not
  contain it. This is the honest "credentials missing, host refused to start,
  or another process holds the channel lock" state; it is never smoothed into
  either neighbour.

Rows follow the runtime's own channel registry, so a Discord or QQ binding is
never hidden from the table. `POST /api/channels/instances/<id>/enable|disable`
restarts the `serve` channel runtime, so the toggle takes effect immediately.
Disabling never deletes credentials. Discord is deny-by-default until
`channels.discord.allowedChannels` is non-empty and QQ needs
`allowedGroups`/`allowedUsers`; that is why an enabled row can still read
**错误：运行时未启动**. Discord and QQ credentials are edited on the runtime
instance through the shared credential fields and validated by
`POST /api/channels/instances/<id>/validate`; the removed legacy pane's
raw-config note is no longer a user-facing path.

## WeChat login

While WeChat is enabled the pane polls `GET /api/channels/wechat/qrcode` every
two seconds. The route answers `{pending, qrcodeUrl, status}` and, for a page
payload, an additive `svg`; **the gateway renders that symbol from the same
payload the terminal renders as block characters**, so the browser needs no QR
library and the login URL is never sent to an external QR image service. Image
payloads (`data:image/…`, an image URL) are shown as an `<img>` instead and the
route omits `svg`.

| Stage       | Source                                                            | Shown as                      |
| ----------- | ----------------------------------------------------------------- | ----------------------------- |
| `pending`   | `{pending:true,status:"wait"}`                                    | 请用微信扫码                  |
| `scanned`   | `status:"scaned"`                                                 | 已扫码，请在手机上确认        |
| `connected` | `status:"confirmed"`, or a stored bot token with no pending login | 已连接 / 已登录（凭据已保存） |
| `expired`   | `status:"expired"`                                                | 二维码已过期，请重新连接      |
| `unbound`   | `{pending:false}` and no stored token                             | 尚未登录                      |

重新连接 and 解绑 are disabled unless the channel is enabled and running (the
routes answer 404 otherwise); 解绑 asks for confirmation because it clears the
token and peer bindings on the live adapter.

## Credentials

- Feishu: `appId`, `appSecret`, `domain` (`feishu` / `lark`).
- Telegram: `botToken`.
- WeChat's bot token is written by the QR login itself.

Secret fields are write-only: `GET /api/web-config` masks every secret as
`••••`, the field starts empty, and an empty draft means "keep the stored
value" — the same rule `runCredentialLogin` applies. A save goes through
`POST /api/channels/credentials`, which validates against the platform first;
a rejected credential writes nothing and its error text is redacted server-side.
`channels.<id>.workspaceRoot` (the channel's default directory when a chat has no
binding) is editable with an absolute path; empty means the coordinator session.

## Chat bindings

The mounted Settings page binds conversations through `remote.imBindings`.
The conversation column shows a human name, never the raw `sessionId`: the
chooser reads `GET /api/im/conversations`, which joins the persisted bot-session
registry with the gateway's existing session listing. Selecting an existing
Studio/TUI/main transcript calls `POST /api/im/conversations/attach`; that route
only records the same file (`nativeSessionId`, `reusesExistingTranscript`) and
does not create, copy, rename or rewrite the transcript. IM origin is stamped
only when the conversation actually starts for an IM delivery. Attach refuses
an unregistered project cwd, an ambiguous native id, or a conversation still
owned by a live Studio/TUI/other-process writer; those rows stay unavailable
instead of being imported or forked.

Several entrances (different instances, chats, threads or senders) may choose
the same conversation. They then share one transcript, target, profile and model;
a conflicting target/profile/model override is rejected instead of silently
rebinding or forking. Choosing a different conversation — or not choosing one —
keeps histories separate even when profiles match. Unbinding/changing one row
leaves sibling entrances and the transcript alone. This is a deliberate trust
expansion: every entrance to a shared conversation can read the others' history.

### Legacy `remote.sessionMappings` component

`ImChannelsPane.tsx` is not mounted; it remains only as a reference for the old
`PUT /api/web-config` shape. It too renders the session *name* when the config's
`remote.botSessions` list knows it, instead of the raw id. Its rows are:

- platform (the five adapters the runtime registers), chat ID;
- workspace alias (only aliases registered under `remote.workspaces`) or a bot
  session (a read-only list from `remote.botSessions`, created by `!session …`
  in chat);
- individual main-agent binding (`agentId`) is **PLANNED**: the column says
  未实现 and the pane never writes that key.

A save rewrites the whole array — the `PUT /api/web-config` contract — with the
row object copied and only the edited fields patched. `userId`, `chatType`,
`connectionId`, `mode`, `lang` and unknown future keys are preserved; the table
shows a "N other field(s) kept" chip so that is visible. The gateway validates
the array with the router's own rules (non-empty chat ID, at least one target,
a registered alias shape), and the pane mirrors those rules to disable Save
before an avoidable 400.

## Devices and second factor

They are not on this page. **Settings → 身份与设备** holds the real paired-device
list (platform, scopes, last-seen, per-device 撤销 and 撤销所有设备), pairing QR,
remote-token rotation/revocation, and the TOTP second factor
(`/api/auth/2fa`; first enrollment is local-only, sensitive remote mutations
need a step-up). Moving them out of the IM pane is what makes 2FA discoverable;
see [Work Studio surfaces](./work-studio-archive.md) for the per-surface matrix.

## Old surfaces

- `web-ui/` is frozen (frozen OMP Web snapshot): not built, not published, and
  not linked from Work Studio. Its old Web/Bot settings page is not a second
  entry point. Retirement/redirect plan: `zetacode serve` already prefers the
  Work Studio build for every non-`/api/*` path; if the legacy page must stay
  reachable for a compatibility window, redirect `/settings` and
  `/?panel=settings` to Work Studio's settings route (only when the renderer
  build is absent), and treat the old channel page as read-only. No new feature
  lands there.
- `main/crates/zetawork-gui` is paused and ships nothing.
