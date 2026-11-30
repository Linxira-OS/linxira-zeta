# GUI settings

> **Archived surface (ADR-0100).** Work Studio and the Electron desktop are retired. This page documents archived code for reference only; it is not built, packaged, or shipped.


> **Status (2026-11-06).** This page documents the paused Rust GUI
> (`main/crates/zetawork-gui`), which does not ship. The desktop surface is
> **Work Studio** in the browser (`zetacode serve`); see
> [`desktop-app.md`](./desktop-app.md).

`zetawork` (the egui desktop shell in `main/crates/zetawork-gui`) has two
settings surfaces. This page says which one owns what, how a value travels to
disk, and how the UI language reaches both the static strings and the schema
labels. The user-facing counterpart is [Settings](./settings.md); the gateway
contract is the gateway API (the same one the deferred Web UI consumes; its
design notes live in [Web UI API](./web-ui/api.md)).

## Two surfaces, one complete one

| Surface                   | Source of truth                                                                                                                                                                         | What lives there                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 全部设置 (`Section::All`) | `GET /api/settings` on the running web gateway (`webUrl` in `~/.zeta/serve.json`; `statsUrl` is a different listener)                                                                   | The complete zetacode/desktop schema: 10 tabs, 64 groups, 356 rows on this tree, of which 319 are visible (37 are hidden by their schema conditions; 393 keys carry UI metadata, and the remaining 37 have no control shape — arrays and numbers without declared choices stay config-file-only, exactly as in the CLI). Bool, enum/submenu, number, string, path-like string, credential, multiselect, provider-limit and model-role controls. |
| The eight native sections | `~/.zeta/zetawork.toml` (`settings.rs`, 15 managed keys) and process state                                                                                                              | 常规 (close policy, autostart, notifications, update check, backend lifecycle, residency), 外观 (theme, density, motion), 编辑器 (font, size, wrap, gutter + the five `zetacode config set` rows), 终端 (shell, font size), 快捷键, 项目 (the shared registry), 管理 (providers, storage), 关于 (scope, fonts, version).                                                                                                                        |
| IM 运行时, 远程访问       | The gateway's `/api/channels/instances`, `/api/channels/status`, `/api/im/*` and `/api/remote/*`; the files are `~/.zeta/agent/web.yml` (plus the channel runtimes in `zetacode serve`) | The web desktop's per-instance channel surface (status, per-instance credentials/validation, WeChat QR login, bindings, profiles, bot commands, send test) and the remote-access surface (bind host, public URL, TLS files, plain-HTTP opt-in, token rotate/revoke, pairing QR). Neither writes `zetawork.toml`.                                                                                                                                |

The native sections stay because they control things the schema does not own:
the window lifecycle, egui's own theme and fonts, the shell to spawn when the
user opens a terminal, the project registry, and the desktop updater. The
schema section is the single place a zetacode setting can be found; a setting
that has UI metadata in `settings-schema.ts` is rendered here, so no setting is
reachable only from the web settings surface (currently the GUI; the Web UI is
deferred). One of those rows is `terminal.imageMode`, which
the terminal pane reads back from the cached catalog (see
[Terminal graphics](./gui-terminal-graphics.md#the-image-switch)).

Rows whose schema condition is false arrive with `visible: false` and are not
drawn. Rows without UI metadata (for example arrays with no declared choices)
are not in the payload at all — the gateway and the CLI agree on that set, and
the section reports the counts it actually received in its header line.

## Fonts

The terminal grid starts with the bundled **Maple Mono CN** face, and the
editor falls back to it after the user-selected mono face (`main/crates/zetawork-gui/assets/fonts/MapleMono-CN-Regular.ttf`,
SIL OFL 1.1). It covers Latin, CJK and the Braille Patterns block with a strict
1:2 advance ratio, so Braille/box art does not depend on host fonts. The host
CJK faces remain as fallbacks, and the editor's user-selected mono face stays
ahead of the bundled face for code. The license and attribution travel in
`THIRD-PARTY-NOTICES.txt` and `MapleMono-OFL.txt` in every desktop package;
关于 reports the active face. This does not apply to `zetawork`/`zetaide` when
they run inside an external terminal: that terminal owns its font.

## Backend lifecycle

`常规` also owns the background backend the window ensures on launch
([daemon](./daemon.md#the-desktop-app)):

- On launch the window reads `zetacode backend status --json`. If
  `backend.enabled` is **true** (the default), the window connects to the
  single backend or starts it through `backend on` in `backend.workspace`.
  If it is false, the window starts nothing and every `zetacode` tab is local.
  The backend serves print/protocol runs, Work Studio and the interactive
  TUI; a bare TUI reuses or starts it.
- **后台服务** shows the live state (off / starting / running with pid and
  `webUrl` / stopped / failed) and carries 启动, 重启 and 停止. 启动 executes
  `backend on`; 停止 executes `backend off` and drains active turns; 重启
  restarts the daemon in the configured workspace. Actions run on a worker
  thread, so the frame never waits.
- **退出后保留后台服务** is `backend.keep_on_quit` (default `false`). With it
  off, quitting asks `backend off` (detached) for a backend this window
  started, so the product switch is cleared and turns drain. A backend that was
  already live when the window opened is never stopped by the window.
- **Enable Backend Mode** (`backend.enabled`, default `true`) is the
  machine-wide switch: on means launches connect to the one hidden backend;
  off means every bare `zetacode` stays local. In the default on state a TUI
  reuses the running Host or starts it. **Backend Default Workspace** (`backend.workspace`) is the
  directory that backend starts in.
- **Start Backend at Login** (`backend.autostart`, default `false`) is the
  gateway-driven checkbox in 全部设置 → 交互 → 启动与更新. It writes the same
  global key `~/.zeta/agent/config.yml` through `PUT /api/settings`; the window
  holds no copy of the value. It is visible only in the bundled install form.
  Checking it records the decision, it does not install the OS component:
  `zetacode daemon install-autostart` does, and the installed unit/task
  consults this setting (see [Autostart](./daemon.md#autostart); three-minute
  delay; disable/force-stop from systemd or Task Scheduler).

A restart re-dials every attached terminal and `zetacode` tab against the
address the restarted daemon publishes; the conversation list keeps its last
snapshot while the backend is away. A backend that disappears after it was
ready surfaces as the state banner, not as a frozen pane.

## Reading and writing

```
GET /api/settings?lang=zh|en      → tabs[] · groups{tab: [heading]} · settings[]
PUT /api/settings {path, value}   → 200 {ok:true}
```

`Settings schema` section state lives in `settings_schema.rs`:

- `parse_catalog` turns the response into `Catalog { tabs, groups, entries }`.
  It is strict about the envelope and tolerant about one entry's optional
  fields: a missing label falls back to the path, a missing group is
  ungrouped, an unknown `type` falls back to a text field.
- `Catalog::tree(query)` builds tab → group → row. Ungrouped rows sort first,
  then groups in the gateway's declared order; a group the gateway emitted
  without listing is appended in first-seen order. Invisible rows never enter
  the tree.
- A write is `PUT` followed by a fresh `GET`. The controls redraw from the
  gateway's answer, never from an optimistic local edit. A failed write or
  read leaves the old catalog in place and shows the gateway's `error` text.
- A finished request is polled once per frame in `Shell::tick`. A failed
  language is remembered, so an unreachable gateway is not retried on every
  frame; the section's 重试 button forces a new attempt.

### Control mapping

| Gateway `type`                           | Control                                                   | Value written                 |
| ---------------------------------------- | --------------------------------------------------------- | ----------------------------- |
| `boolean`                                | switch                                                    | JSON boolean                  |
| `enum` / `submenu` with options          | combo box of localized labels                             | the option's raw `value`      |
| `enum` with `values` only                | combo box of raw values                                   | the value                     |
| `submenu` with no options (runtime list) | current value, read-only                                  | —                             |
| `number`                                 | text field, integer shape kept unless a fraction is typed | JSON number                   |
| `text`                                   | text field, committed on Enter/blur                       | JSON string                   |
| `text` + `secret: true`                  | masked value + empty password field + 保存                | the newly typed string only   |
| `multiselect`                            | one checkbox per option                                   | JSON array of selected values |
| `providerLimits`                         | monospace JSON object editor                              | parsed JSON object            |
| `modelRoles`                             | monospace JSON object editor                              | parsed JSON object            |

Strings are plain `text` rows (the gateway does not distinguish a path); a
`text` row whose current value is an object or array — the fallback-chain and
approval-rule settings — is edited as JSON so the value keeps its shape.
Paths render as a monospace field with the full value, not a truncated one.

### Search

The search box filters the whole tree before a tab is drawn. Lowercase
substring matching runs against the row label, description, dot path, group
heading, tab label and option labels. A tab-name match keeps all of that tab's
visible rows; a group-heading match keeps that group; otherwise only matching
rows survive and empty groups/tabs disappear. An empty result shows 没有匹配的设置,
not the full list.

### Secrets

The gateway masks credentials (`"••••"`, `secret: true`). `Entry::display_value`
is the only function that turns a value into display text, and for
`ControlKind::Secret` it returns the mask regardless of what arrived. The
password field starts empty and is seeded with nothing; the old value is never
read, so it cannot be revealed by the GUI. Typing a value and pressing 保存
sends only the new string.

## Language switching

Static text uses the content-keyed catalogue in `i18n.rs`: the Chinese literal
is the key, the English column is the translation, and `t!` is the identity in
Chinese. Schema content is localized by the **gateway**, so the GUI cannot
translate it locally:

1. `Lang` lives in `settings.lang` (persisted as `lang = zh|en` in
   `~/.zeta/zetawork.toml`).
2. `SchemaCache` records the language its catalog was fetched in.
3. `SchemaCache::ensure` runs while 全部设置 is open. When the language
   selected in the modal differs from `loaded_lang`, it fetches
   `GET /api/settings?lang=<new>` (and sends the matching `Accept-Language`
   header); tab names, group headings, labels, descriptions and option text
   all come back localized. The same exchange is what the web UI's settings
   window uses, so the two surfaces cannot disagree on a label.
4. Switching back is the same path in reverse; a stale response is never shown
   as the new language because the cache keeps the language each catalog was
   read in.

### The i18n guard

`i18n.rs::tests::every_cjk_t_key_has_an_english_row` walks every `.rs` file
under `src/`, extracts each `t!("…")` literal whose text contains a CJK
codepoint, and fails when the literal has no row in `EN`. The rules are
content-based, not an allowlist:

- `t` must not be the tail of an identifier, so `format!("…")`/`assert!("…")`
  are not mistaken for translation calls;
- only literals containing CJK are keys; ASCII literals are identifiers,
  paths or format fragments and are never looked up;
- escapes are decoded before the lookup, so the compared string is exactly
  what `tr` receives;
- the scan must find at least 100 keys, so a broken scan fails instead of
  reporting a green zero-key run.

On this tree the guard sees 513 distinct CJK keys against 518 rows, with zero
missing. Add a new `t!("…")` string and the test fails until the English row
exists.

## 远程访问

The pane is the GUI port of the gateway's remote-access surface; it has no
model or file of its own (`remote_access.rs` parses, `settings_remote.rs`
draws and schedules the jobs).

| Action                                                           | Route                                                                                                                             |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Read host, public URL, TLS files, plain-HTTP opt-in, token state | `GET /api/web-config`                                                                                                             |
| Write one field                                                  | `PUT /api/web-config {path, value}` — `remote.host`, `remote.publicUrl`, `remote.tls.{enabled,cert,key}`, `remote.allowPlainHttp` |
| Pairing code                                                     | `GET /api/remote/pairing` → `{url, token, payload, svg}`; the GUI encodes `payload` locally with `qrcodegen` and ignores `svg`    |
| Mint a token                                                     | `POST /api/remote/token/rotate`                                                                                                   |
| Drop every token                                                 | `POST /api/remote/token/revoke {all:true}`                                                                                        |

The config's token is masked by the gateway (`••••`); the pane keeps only
"The token" as a two-state word (已保存 / 未设置) and never reads the value.
The rotate answer is the one place a plaintext token exists in this process:
it is shown in a read-only field with 复制 and 知道了, and it is dropped on the
next read. The pairing payload embeds the token, so `Pairing`'s `Debug`
redacts it and no row renders it — it goes straight into the local encoder.
The QR is never fetched from a third party.

Reads happen when the pane opens and after every write; there is no poll.
Failures keep the previous view and show the gateway's `error` text, and a
write is never optimistic: the whole view is re-read and the drafts re-seeded
from the answer.

## Native settings file

`settings.rs` still owns `~/.zeta/zetawork.toml`, a header-less preamble of
`key = value` lines. The writer keeps every line it does not own, preserves a
managed key's line, position and inline comment, appends missing keys, and
falls back per key, so a half-edited file loses only what it lost. The 14
managed keys are listed in `MANAGED`; `lang` is one of them, which is why a
language change survives a restart and is applied before the first frame.

## Verifying

```bash
cd main
PATH="/c/Rust/msys64/ucrt64/bin:$PATH" cargo +1.97.1-x86_64-pc-windows-gnu test -p zetawork-gui
PATH="/c/Rust/msys64/ucrt64/bin:$PATH" cargo +1.97.1 fmt --all -- --check
```

The ignored screenshot cases render both languages:

```bash
ZETA_SHOTS_DIR=<outside-the-tree> cargo +1.97.1 test -p zetawork-gui --test shots -- --ignored settings_all_schema_screenshots
```

`settings_all_schema_screenshots` writes `16-settings-all-en.png` and
`17-settings-all-zh.png` from the committed gateway fixture
(`tests/fixtures/settings-catalog-{en,zh}.json`). It asserts ten tabs and more
than 300 rows before drawing, so the shots are evidence of the schema surface,
not of a hand-made mock.
