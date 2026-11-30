# Product and platform

**English** · [简体中文](product.zh-CN.md)

> **Product reset (2026-11-26, ADR-0100; upstream reset 2026-11-28, ADR-0105).**
> Work Studio, its OMP Studio renderer lineage, and the Electron desktop shell
> are archived and no longer built or released. The current product is
> `zetacode`, `zetaide`, and **Zeta Terminal** (the Wave fork in `terminal/`).
> The current presentation surface is Zeta Terminal's open-source TSP host.
> Work Studio references below are archived history, not shipped surfaces.

This page describes the public product surfaces and supported platforms. For
install commands, see the [README](../README.md). For repository structure,
build/test commands, and coverage, see
[Repository and development](development.md).

## What Zeta is

Zeta is a **terminal-first** agent workspace: the coding agent (`zetacode`),
the terminal IDE (`zetaide`), and **Zeta Terminal** (the Wave fork in
`terminal/`, and Zeta's open-source TSP presentation host). It is an **agent
development environment (ADE)**, not an IDE with a chat pane: the session is
the unit of work, and every panel is a surface the agent can use.

The runtime is a downstream distribution of
[OMP](https://github.com/can1357/oh-my-pi) (`v19.3.0`), the terminal is an
Apache-2.0 fork of [Wave Terminal](https://github.com/wavetermdev/waveterm),
and `zetaide` vendors [TermIDE](https://github.com/termide/termide) (`0.49.0`).
OMP Studio is retained only as the MIT lineage of the archived `retired/web-app/`
renderer; it is not a current upstream. Attribution, integrated tags, and
per-component differences are recorded in
[Ownership and attribution](ownership.md) and [`NOTICE`](../NOTICE).

## The suite

| Command    | Package           | What it is                                                |
| ---------- | ----------------- | --------------------------------------------------------- |
| `zetacode` | `@linxiraos/zeta` | Coding agent CLI; `zetacode serve` is the headless backend |
| `zetaide`  | `@linxiraos/ide`  | Terminal IDE (TermIDE, vendored Rust)                     |
| Zeta Terminal | `terminal/`    | Terminal product line (Wave fork, open-source TSP host)   |

Every command launches standalone with its own `--help`. The `zetawork` /
`zeta` bins still exist in the paused `@linxiraos/main` package; the name is
reserved for the main/super-agent surface, and no Rust GUI ships under it.
`@linxiraos/editor` is a reserved package name whose payload is not published
today: the editor is a workbench pane, not a standalone command.

## Archived surfaces

Work Studio and the Electron desktop shell are **archived and retired from
release** (ADR-0100). The browser renderer is not built, packaged, or served by
`zetacode serve`; its source remains under `retired/web-app/` for reference
only. The historical renderer's host code under `studio-host` survives only for
the scoped Team/Rooms/IM fallback pages described in ADR-0101. There are no
desktop editions, and no Rust desktop UI.

## The coding agent

`zetacode` is the coding CLI, built on the OMP runtime:

- a terminal coding workspace with file reading, search, patching, shell, git,
  task delegation, and structured tool output;
- multi-provider model access, local configuration, OAuth flows, model
  discovery, session recovery, and controllable retry behavior;
- a headless backend (`zetacode serve`) for Terminal and remote clients, sharing
  one session tree, one settings model, and the scoped Team/Rooms/IM fallback
  pages;
- native text, image, terminal, browser, and desktop-capable tooling where the
  host platform supports it.

## An agent development environment (ADE)

The suite is not an IDE with a chatbot bolted on. It is an **ADE — an Agent
Development Environment**, the way an IDE is an Integrated Development
Environment: the same structure, with the first word changed from *Integrated*
to *Agent*.

| | IDE | ADE (this suite) |
| --- | --- | --- |
| Center of gravity | the open file | the agent session |
| Who drives the tools | the editor drives LSP, builds, the debugger | the agent drives tools; editors and terminals are its work surfaces |
| Unit of work | a buffer | a session: context, tools, subagents, verification |
| Where the loop lives | type → build → debug | plan → execute → verify, with the human steering |

Zeta keeps the IDE's shape — panes, tabs, real PTYs, LSP, an editor pane, a
terminal IDE (`zetaide`) — because an agent needs somewhere to work. What moves
is the center: `zetacode` sessions, subagent orchestration, the mesh
(`agent://`), extensions and skills are first-class; the editor, terminals and
file manager are the environment the agent operates in. A human can still drive
any pane directly; the suite simply assumes the agent is the primary worker and
the panes are how it observes and changes the world.

## Zeta-originated capabilities

Beyond the OMP runtime lineage, Zeta ships its own capabilities. Each linked
page is the runtime documentation for that surface:

- **Scoped fallback pages** — Team, Rooms, and IM HTML surfaces served by
  `zetacode serve` (ADR-0101), not a general browser workbench.
- **Web gateway** — the `/api/*` REST surface, one handler module per resource,
  consumed by remote clients and the scoped fallback pages.
- **Project tracking** — an opt-in cross-session record in `.zeta/tracking/`
  (progress, decisions, actions, plans) written through `tracking_update`; see
  [`docs/zeta-tracking.md`](../docs/zeta-tracking.md).
- **Taste layer** — per-prompt preference candidates with calibrated judgment
  and a capped system-prompt injection; see
  [`docs/memory.md`](../docs/memory.md#taste-layer).
- **Ultra plan mode** — `/plan-ultra` adds fan-out scouting and incremental
  plan writes to plan mode; see
  [`docs/plan-approval.md`](../docs/plan-approval.md).
- **Channel runtime** — WeChat/Feishu/Telegram bridges embedded in
  `zetacode serve`, with plan-image routing and workspace-scoped execution
  tools; see [`docs/channels.md`](../docs/channels.md).
- **Usage and statistics extensions** — `/api/usage/daily` and the `usage.*`
  host operations; the stats database and `zetacode stats` dashboard remain the base.
- **Inherited upstream capabilities** (not Zeta-originated): the `autoresearch`
  experiment loop, custom tools and TypeScript commands, the slash-command
  marketplace, and ACP support ship here with brand adaptations — see
  [`docs/custom-tools.md`](../docs/custom-tools.md),
  [`docs/marketplace.md`](../docs/marketplace.md), and
  [`docs/slash-command-internals.md`](../docs/slash-command-internals.md).

## Platform support

Linux is the primary platform (Linxira OS, Arch-based); Windows x64 is a
supported development and target platform; macOS is not built.

| Surface | Linux | Windows | macOS |
| --- | --- | --- | --- |
| `zetacode` CLI | x64, arm64 | x64 | — |
| `zetaide` (`@linxiraos/ide`) | x64 | x64 | — |
| Zeta Terminal (`terminal/`) | x64 | x64 | — |

Native text/grep and image capabilities require the platform C/C++ toolchain
when built from source; released binaries bundle the prebuilt native modules.

## Interface language

The CLI ships Simplified Chinese and English catalogues. The active language
resolves in this order:

1. `language` in the settings file (`~/.zeta/settings.json`) — the explicit
   choice, written by `/language`.
2. `ZETA_LANG` / `LC_ALL` / `LC_MESSAGES` / `LANG` — the shell locale.
3. The OS UI language (`Intl`) — so a Chinese Windows box gets Chinese with no
   configuration at all.
4. English when nothing matches.

`/language` switches live: slash-command descriptions, the composer, and every
localized panel re-resolve on the next render without a restart. Both
catalogues are complete, so the choice is per-install rather than per-build;
plugins can register their own text through the same source.

## Related repositories

- [Linxira Knowledge Base (`lkb`)](https://github.com/Linxira-OS/linxira-knowledge-base)
  — the sibling self-hosted, layered knowledge base. It exposes an MCP server
  and an OpenAPI 3.1 surface, so a Zeta agent can query it as an external tool.
  It is a separate product with its own release line: not bundled with Zeta and
  not a build dependency. The client boundary — delegated identity, retrieval,
  maintenance scopes, audit attribution, and write approval — is recorded in
  [`document/lkb-integration.md`](../document/lkb-integration.md).

**English** · [简体中文](product.zh-CN.md)
