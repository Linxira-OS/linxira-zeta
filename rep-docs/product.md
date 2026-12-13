# Product and platform

**English** · [简体中文](product.zh-CN.md)

> **Product reset (2026-11-26, ADR-0100; upstream reset 2026-11-28, ADR-0105;
> process-form correction 2026-12-13, ADR-0139).**
> Work Studio, its OMP Studio renderer lineage, and the Electron desktop shell
> are archived and no longer built or released. The current product is
> `zeta`/`zetacode`, `zetaide`, and **Zeta Terminal** (the Wave fork in
> `terminal/`). `zeta` standalone is a complete one-process agent;
> `zetacode serve` is an optional machine-level Host for shared sessions, IM and 2FA.
> Team always runs in the agent process. The current presentation surface is
> Zeta Terminal's open-source TSP host. Work Studio references below are
> archived history, not shipped surfaces.

This page describes the public product surfaces and supported platforms. For
install commands, see the [README](../README.md). For repository structure,
build/test commands, and coverage, see
[Repository and development](development.md).

## Product status

This is the canonical status table for the repository. Presence of code, a
branch, a parked package or an internal document does **not** make a surface a
product. **OFFICIAL/PARTIAL is still an official product surface**, not a
prototype: it ships, and the missing pieces are named. **PLANNED** means no
shipped behavior yet. **RETIRED** means archived by decision and not built,
packaged or shipped.

| Surface | Status | What ships now |
| --- | --- | --- |
| `zeta` standalone | **OFFICIAL/IMPLEMENTED** | One process: agent loop, session, tools, Team; no host, IM listener or 2FA ports |
| `zetacode` CLI/TUI, one-shot, ACP and optional `serve` Host | **OFFICIAL/IMPLEMENTED** | Coding agent; local or attached; `serve` for shared sessions, IM, 2FA and remote clients |
| `zetaide` | **OFFICIAL/IMPLEMENTED** | Terminal IDE (TermIDE, vendored Rust) |
| Zeta Terminal (`terminal/`) | **OFFICIAL/IMPLEMENTED** | Linux/Windows; MyGo host since 1.5.25; managed browser windows; native TSP surface opt-in |
| Vibe mode (`/vibe`) | **OFFICIAL/IMPLEMENTED** | Hard director over persistent worker sessions |
| Team mode (`/team`) | **OFFICIAL/PARTIAL** | Main plus direct Vibe workers, Team/mains rooms, TUI Team Hub plus headless text projection, explicit IM forwarding; entry tracking skeleton and canonical summary/revision/hash incomplete |
| Personal Harness | **OFFICIAL/PARTIAL** | Default workspace, persona/memory, relay and bot sessions; multiple personal main agents and persisted chat → agent binding incomplete |
| Native TSP surface | **OFFICIAL/PARTIAL** | Opt-in in Zeta Terminal; TUI remains the default; 1.6.0 polish |
| TSP SDK (`Linxira-OS/TSP-sdk`) | **OFFICIAL/IMPLEMENTED, repo-only** | Rust, Python, Go and TypeScript libraries; consumed from Git, not registries; based on `@stencil-hq/tern` 0.2.0; upstream feature sync **PAUSED** |
| Agent Hub, mesh, Rooms, IM bindings | **OFFICIAL/IMPLEMENTED** | TUI roster, one-machine mesh, durable room logs, chat bindings |
| WeCom, QQ, TIM adapters | **PLANNED / not shipped** | WeCom and QQ are owner-paused (ADR-0035); TIM has no code |
| Work Studio, Electron desktop, Rust desktop/workbench | **RETIRED** | Archived by ADR-0100; source is reference-only under `retired/` and `desktop/` |

Architecture boundaries for this table: [ADR-0100](../document/adr/0100-terminal-product-line-work-studio-retirement.md)
(product surfaces and retirement), [ADR-0108](../document/adr/0108-omp-19-3-product-fork.md)
(OMP fork point), [ADR-0112](../document/adr/0112-peer-main-sessions-no-pm-leader.md)
(peer mains, no PM/Leader ranks), [ADR-0117](../document/adr/0117-agent-and-ide-entry-points.md)
(Agent/IDE entries), [ADR-0124](../document/adr/0124-terminal-1-5-25-mygo-host.md)
(MyGo host), [ADR-0125](../document/adr/0125-zetacode-host-owns-sessions.md)
(host-owned sessions, for `--host` mode), [ADR-0126](../document/adr/0126-acp-is-a-host-client.md)
(ACP as a client), [ADR-0127](../document/adr/0127-vibe-roles-are-durable.md) and
[ADR-0128](../document/adr/0128-team-projects-modules-and-role-catalog.md)
(durable worker roles and Team projects), and
[ADR-0139](../document/adr/0139-standalone-first-serve-optional.md)
(standalone-first process forms).

### Agent process forms

| Form | Process | Session / Team | IM and 2FA |
| --- | --- | --- | --- |
| `zeta` standalone | one `zeta` process | local / local | none; never binds IM or 2FA |
| `zetacode` local | one `zetacode` process | local / local | none; never binds IM or 2FA |
| `zetacode` attach | TUI client + `serve` host | host-owned / agent runtime in host | `serve` |
| `zetacode serve` | one machine-level host | host sessions / agent runtime in host | `serve` |

IM is a singleton per external account. Only `serve` loads channel adapters;
standalone processes never open IM listeners. Several local agents that need the
same account register explicit session targets with the one `serve`; messages
are delivered to a named target or queued, never broadcast. Team is always part
of the agent runtime, not a `serve` control-plane feature.

## What Zeta is

Zeta is a **terminal-first** agent workspace: the coding agent (`zeta`
standalone or `zetacode` local/attached), the terminal IDE (`zetaide`), and
**Zeta Terminal** (the Wave fork in `terminal/`, and Zeta's open-source TSP
presentation host). It is an **agent development environment (ADE)**, not an IDE
with a chat pane: the session is the unit of work, and every panel is a surface
the agent can use. A single `zeta` process is complete; `zetacode serve` is
optional and owns IM ingress and 2FA when used.

The runtime is a downstream distribution of
[OMP](https://github.com/can1357/oh-my-pi) (`v19.3.0`), the terminal is an
Apache-2.0 fork of [Wave Terminal](https://github.com/wavetermdev/waveterm),
and `zetaide` vendors [TermIDE](https://github.com/termide/termide) (`0.51.0`).
OMP Studio is retained only as the MIT lineage of the archived `retired/web-app/`
renderer; it is not a current upstream. Attribution, integrated tags, and
per-component differences are recorded in
[Ownership and attribution](ownership.md) and [`NOTICE`](../NOTICE).

## The suite

| Command    | Package           | What it is                                                |
| ---------- | ----------------- | --------------------------------------------------------- |
| `zeta` | `@linxiraos/zeta` | Complete single-process agent; no implicit Host |
| `zetacode` | `@linxiraos/zeta` | Coding agent CLI/TUI; local or attach; `zetacode serve` is the optional Host |
| `zetaide`  | `@linxiraos/ide`  | Terminal IDE (TermIDE, vendored Rust)                     |
| Zeta Terminal | `terminal/`    | Terminal product line (Wave fork, MyGo host, open-source TSP host) |

Each product command launches on its own and has its own `--help`. `zeta` is the
complete single-process form shipped by `@linxiraos/zeta`, not the old
workbench; `zetacode` is the local-or-attach CLI/TUI. The
retired/paused `@linxiraos/main` package still carries a legacy `zetawork` bin and a
legacy `zeta` bin under `retired/zetawork/`; that package is not a product
install target, and no Rust GUI ships under it. `@linxiraos/editor` is a
reserved package name whose payload is not published today: the editor is a
workbench pane, not a standalone command.

## TSP SDK

The TSP implementation is Zeta's SDK fork,
[`Linxira-OS/TSP-sdk`](https://github.com/Linxira-OS/TSP-sdk/blob/main/README.md): MIT, with Rust,
Python, Go and TypeScript libraries. It is **repo-only**: there is no npm,
crates.io, PyPI or Go module proxy release. Consume it from Git; the package
names are local identifiers, not registry promises. Zeta Terminal is its first
product host, and the wire format stays compatible with the open Tern Surface
Protocol. Upstream `stencil-hq/tern-sdk` is the specification/conformance
oracle, not the UI we ship; OMP's later TSP direction is not followed
([ADR-0108](../document/adr/0108-omp-19-3-product-fork.md),
[ADR-0109](../document/adr/0109-tsp-editor-sdk-boundary.md),
[ADR-0116](../document/adr/0116-tsp-zeta-host-not-tern-parity.md)).

The fork is based on `@stencil-hq/tern` 0.2.0. **Upstream feature sync is
PAUSED** until the owner reopens it after the 1.6.0 TSP quality pass; do not
port upstream `inline` or `inPlace` now. Only security, data-loss or
protocol-correctness fixes may be considered case-by-case with approval.
Zeta's own TSP work (host, renderer, TUI and Team surfaces) is a separate line
and continues without upstream feature sync.

## Archived surfaces

Work Studio and the Electron desktop shell are **archived and retired from
release** (ADR-0100). The browser renderer is not built, packaged, or served by
`zetacode serve`; the renderer source remains under `retired/web-app/`, and the
Electron shell source remains under `desktop/`, for reference only. The
historical renderer's host code now lives under `pages-host` and survives
only for the scoped Team/Rooms/IM/Models/Board fallback pages described in
ADR-0101. There are no
desktop editions, and no Rust desktop UI.

## The coding agent

`zetacode` is the coding CLI, built on the OMP runtime:

- a terminal coding workspace with file reading, search, patching, shell, git,
  task delegation, and structured tool output;
- multi-provider model access, local configuration, OAuth flows, model
  discovery, session recovery, and controllable retry behavior;
- a headless backend (`zetacode serve`) for shared/resident sessions, Terminal,
  remote clients, IM ingress and 2FA; it is optional, and a single `zeta` process
  remains the complete local form. Team stays in the agent runtime even when
  `serve` hosts the session;
- native text, image, terminal, browser, and desktop-capable tooling where the
  host platform supports it.

## Team, Vibe and Personal Harness

These are product modes, not separate engines. The status labels are canonical
in [Product status](#product-status); the runtime contracts are in
[`docs/agent-modes.md`](../docs/agent-modes.md),
[`docs/vibe-mode.md`](../docs/vibe-mode.md),
[`docs/team-hub.md`](../docs/team-hub.md) and
[`docs/agent-hub.md`](../docs/agent-hub.md).

- **Vibe** (`/vibe`) is **OFFICIAL/IMPLEMENTED**: the top-level session becomes
  a hard director over persistent worker sessions.
- **Team** (`/team`) is **OFFICIAL/PARTIAL**: a project main session owns
  direct Vibe workers and durable `team`/`mains` rooms. There is no PM/Leader
  reporting line and no simulated management layer; main sessions in `mains`
  are peers ([ADR-0112](../document/adr/0112-peer-main-sessions-no-pm-leader.md)).
  Worker roles are durable module roles, not task names
  ([ADR-0127](../document/adr/0127-vibe-roles-are-durable.md),
  [ADR-0128](../document/adr/0128-team-projects-modules-and-role-catalog.md)).
  Missing: entry-time tracking skeleton and canonical summary/revision/hash
  enforcement.
- **Team Hub** is the `/team hub` TUI split view **plus a headless plain-text
  projection** for ACP/IM; it is not only TUI. The Work Studio `#!team` page is
  **RETIRED** ([ADR-0100](../document/adr/0100-terminal-product-line-work-studio-retirement.md)).
- **Personal Harness** is **OFFICIAL/PARTIAL**: the kept default workspace,
  persona/memory, relay and bot sessions ship; multiple first-class personal
  main agents and persisted chat → individual agent bindings are incomplete.
  Do not describe it as owning a repository unless explicitly bound.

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
- **Zeta Terminal host** — since 1.5.25 the product host is MyGo: one Go binary
  on the system web view (WebView2 on Windows, GTK4 + WebKitGTK 6.0 on Linux),
  with no bundled Chromium. Web blocks open managed Terminal windows; text and
  Markdown previews open in `zetaide`; PDF, Office files and images open in the
  system browser. MyGo remains beta, Electron stays as the rollback
  reference, and the updater stays disabled (`ZETA_UPDATER_DISABLED`). See
  [ADR-0124](../document/adr/0124-terminal-1-5-25-mygo-host.md)
  and [`terminal/README.md`](../terminal/README.md).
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
- **Channel runtime** — WeChat/Feishu/Telegram/Discord bridges embedded in
  `zetacode serve`, with plan-image routing and workspace-scoped execution
  tools. WeCom and QQ are **owner-paused and not shipped**; TIM is **PLANNED**
  with no code. See [`docs/channels.md`](../docs/channels.md) and
  [ADR-0035](../document/adr/0035-pause-qq-wecom-channels.md).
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
