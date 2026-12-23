Proactive push to the remote IM channel (WeChat/Feishu/Telegram/Discord/QQ/Slack) that the user talks to through `zetacode serve`.

Call this when the remote user asked for a progress update, a task finished and
needs their attention, or something requires manual confirmation. Decide what is
worth pushing — NOT every tool output is forwarded. Working-tool output
(read/write/bash/…) is never sent automatically; only what you explicitly send
with this tool reaches the user.

- `text` is the message body. Keep it concise and self-contained.
- `to` defaults to the current turn's origin chat (the user who sent the last message).
- `instance` names one bot credential; use it when several bots run on the same
  platform. Defaults to the current turn's origin instance.
- `channel` selects a platform. Defaults to the current turn's origin platform;
  only set it when you must reach a user on a platform other than the one they
  messaged through. When a turn has several origins, name `instance`/`to`
  explicitly instead of relying on a default.
- Only available in a session hosted by `zetacode serve` with a live channel
  runtime. Standalone `zeta`/`zetacode` sessions never host IM adapters and
  reject this tool; guard calls with the result's `isError` flag.
