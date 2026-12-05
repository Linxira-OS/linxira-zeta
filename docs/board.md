# The user board (`.zeta/board/`)

The board is the **user's** long-lived task layer: three columns of cards,
one markdown file per card, under `<project>/.zeta/board/`. It is deliberately
separate from the agent's own todo list:

| Layer | Owner | Lifetime | Where |
| --- | --- | --- | --- |
| Agent todo | the agent | one session | the `todo` tool / session state |
| User board | the user; agents may edit it through the `board` tool | across sessions and workspaces | `<project>/.zeta/board/*.md` |

The two models are not merged. An agent may be handed a card's brief or edit a
card when the user asks, but the board is not the agent's task list and the
agent's todo is not written to disk by this feature.

## Agent tool

`board` is a built-in tool (`BUILTIN_TOOLS.board`), not a plugin. It is
project-scoped: the project root is the session root, and the tool has no
`cwd`/path parameter, so a model can never point it at another directory.

| Action | Behavior |
| --- | --- |
| `list` | cards, optionally filtered by `column`/`status`, `assignee`/`owner` and `tag`, plus skipped-file warnings |
| `get` | one card and its brief |
| `create` | new card; id = slug of the title (returned) |
| `update` | `title`, `description`/`body`, `tags`, `assignee`/`owner`, `due`; the id never changes |
| `move` | rewrite the card's `column` |
| `assign` | set `assignee` to `user` or `agent` |
| `delete` | remove the card file |

The tool is **Team mode's default**: entering Team mode registers and activates
`board`, and leaving restores the prior tool set. An ordinary session does not
receive it. Other callers can opt in explicitly:

- `--tools board` (also an agent profile's `tools: [board]`) builds it for that
  session without changing a setting;
- `write xd://enable board` registers and activates it at runtime;
- `board.enabled = true` in settings gives it to every session, like the other
  tool gates.

`loadMode = "discoverable"`, so with the default `tools.xdev` on it is an
`xd://board` device. A subagent receives it only when its profile or spawn
request names `board`; it is never inherited implicitly. The card fields are
the store's: `column` is the status, `body` is the description, `assignee` is
the owner; `description`, `status` and `owner` are accepted aliases. There is
no priority field in the store. See `docs/tools/board.md` for the full input
contract.

## Web page

`zetacode serve` hosts the board as a scoped, standalone page (ADR-0101), not a
TSP/Work Studio panel:

| Entry | URL |
| --- | --- |
| Stable page | `/pages/board/` |
| Short entry | `/board` |
| Mounted bundle alias | `/zeta-pages/board` |

Open it with `zetacode pages open board`, or from the page navigation bar. The
page reads and writes only the gateway's `/api/board*` routes, so the Markdown
files stay the single source of truth. It provides:

- three columns (`todo`, `doing`, `done`), card create/edit/delete, tags,
  assignee, due date, and skipped-file warnings;
- HTML5 drag and drop between columns, plus a keyboard fallback: focus a card
  and press Alt+Left/Right, or use its move buttons;
- a project-root selector populated from the Host's registered workspaces
  (`/api/projects`), with the gateway's resolved root shown above the columns;
- refresh and explicit error banners. The page toolbar and card text are
  localized in English and Chinese (`terminal/frontend/i18n`).

The page is served for the user even when the `board` tool is off in the
session: tool gating controls the agent's schema, not the user's UI.


## File format

Every card is one file named after its id (the file stem). The file is the only
source of truth: the built-in tool, the `/pages/board/` page and the web gateway
all read and write these files, so a card can always be edited in a text
editor.

```markdown
---
title: Fix the parser
column: doing
tags: [rust, parser]
assignee: agent
due: 2026-11-01
---

The brief an agent receives from `handoff`.
```

Rules:

- The file must open and close its front matter with a line containing only
  `---`.
- `title` is required (non-empty, folded onto one line).
- `column` is `todo`, `doing` or `done` (case-insensitive). Absent → `todo`.
- `assignee` is `user` or `agent`. Absent → `user`.
- `tags` is `[a, b]` or `a, b`; quoted items may contain spaces.
- `due` is `YYYY-MM-DD`; absent or empty → no due date.
- Unknown front-matter keys are preserved when a panel saves the card.
- Everything after the closing `---` is the body; it is what `handoff`
  returns as the brief.
- Files that do not parse (a `README.md`, a half-written file) are skipped and
  reported as warnings by the list API; they never hide the rest of the board.
- Ids are the file stems: ASCII letters, digits, `.`, `_`, `-`; they may not
  start with `.`, and they can never contain a path separator. Creating a card
  derives the id from the title (non-ASCII-only titles get a stable `card-…`
  hash) and de-duplicates with `-2`, `-3`, …
- Renaming a card's title does not rename its file: the id is stable, so links
  and history survive an edit.

## Gateway API

All routes take the project root as `?cwd=<path>` (or the `x-zeta-cwd` header,
or the process cwd). The board is `<cwd>/.zeta/board/`.

| Method | Path | Body / result |
| --- | --- | --- |
| `GET` | `/api/board` | `{ cwd, cards, warnings }` |
| `POST` | `/api/board` | `{ title, column?, tags?, assignee?, due?, body?, cwd? }` → 201 `{ cwd, card }` |
| `GET` | `/api/board/<id>` | `{ cwd, card }` |
| `PATCH` | `/api/board/<id>` | any subset of the create fields → `{ cwd, card }` |
| `POST` | `/api/board/<id>/move` | `{ column, cwd? }` → `{ cwd, card }`; rewrites the file |
| `POST` | `/api/board/<id>/handoff` | `{ assign?, cwd? }` → `{ cwd, card, brief }` |
| `DELETE` | `/api/board/<id>` | `{ ok: true, id }` |

`handoff` returns the card and the brief (title, tags, assignee, due and body)
that the caller starts an agent session from. **The handler starts no session
by itself**; session creation owns its own auth, workspace and history rules.
Passing `assign: true` records `assignee: agent` on the card.

Example:

```bash
curl -s -X POST http://127.0.0.1:43143/api/board \
  -H 'content-type: application/json' \
  -d '{"cwd":"/path/to/project","title":"Fix the parser","tags":["rust"],"due":"2026-11-01","body":"Reproduce, then fix."}'
```

```bash
curl -s -X POST http://127.0.0.1:43143/api/board/fix-the-parser/move \
  -H 'content-type: application/json' \
  -d '{"cwd":"/path/to/project","column":"doing"}'
```

Errors are the gateway's usual `{ error }` JSON: 400 for an invalid id, field
or date, 404 for a missing card, 422 `{ error: "not a card", reason }` when the
file exists but does not parse, and 500 for a filesystem failure.

## Panels

Two current surfaces edit the same files:

- the **TermIDE board panel** (`termide/crates/panel-ide/src/board.rs`).
  `Ctrl+T` shows it in the lower-left pane; `j`/`k` select, `h`/`l` (or space)
  move the selected card between columns, `Enter` opens the card file, and `r`
  re-reads. It writes through its own parser.
- the **standalone web page** at `/pages/board/` (above), which calls the
  gateway's `/api/board*` routes, including `POST /api/board/<id>/move`, for
  drag-and-drop and keyboard moves.

The retired prototypes are not part of the current product and are not built:
the GUI/TUI board pages in `retired/zetawork/` and the read-only board tab in
the retired web app (`retired/web-app/src/studio/TeamWorkspacePage.tsx`). They
must not be resurrected.

The TypeScript side lives in `packages/coding-agent/src/tools/board-store.ts`
and is used by the gateway routes
(`packages/coding-agent/src/server/web-gateway/board.ts`) and the built-in
`board` tool. TermIDE's Rust panel implements the same file format, so a card
written by either surface stays readable and editable in the other.
