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

This page is the product matrix: what ships, in which process form, on which
platform, and why the suite has this shape. The one-line install is in the
[README](../README.md); install details and release lines are
[below](#install-and-release-lines). For repository structure, build/test
commands, and coverage, see [Repository and development](development.md).

## Product status

This is the canonical status table for the repository. Presence of code, a
branch, a parked package or an internal document does **not** make a surface a
product. **OFFICIAL/PARTIAL is still an official product surface**, not a
prototype: it ships, and the missing pieces are named. **PLANNED** means no
shipped behavior yet. **RETIRED** means archived by decision and not built,
packaged or shipped.

At a glance:

| Status | Surfaces |
| --- | --- |
| **OFFICIAL/IMPLEMENTED** | `zeta` (single-process local agent), `zetacode` (CLI/TUI, one-shot, ACP, optional `serve` Host), `zetaide`, Zeta Terminal (Linux/Windows; MyGo host since 1.5.25), Vibe mode (`/vibe`) |
| **OFFICIAL/PARTIAL** | Team mode (`/team`), Personal Harness, native TSP surface (opt-in; TUI remains default) |
| **PLANNED** | 1.6.0 TSP polish; TIM adapter. WeCom and QQ are owner-paused, not shipped |
| **RETIRED** | Work Studio, the Electron desktop shell, the Rust desktop/workbench (`@linxiraos/main` is not an install target) |

**OFFICIAL/PARTIAL still means an official product surface, not a prototype.**
**PLANNED** means not shipped; **RETIRED** means archived by decision and not a
product. The current install line is **1.5.x**; 1.6.0 is owner-gated. Team Hub
is the TUI `/team hub` plus a headless text projection, not the retired Work
Studio Team page. The TSP SDK is **repo-only** (no npm/crates.io/PyPI/Go proxy
release); its **upstream feature sync is PAUSED** until the owner reopens it
after the 1.6.0 TSP quality pass.

The canonical per-surface table:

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

These are the canonical forms. They are not release stages; all are valid
products. Team always runs in the agent process, including when that process is
hosted by `serve`.

| Form | Process | Session / Team | IM and 2FA |
| --- | --- | --- | --- |
| `zeta` standalone | one `zeta` process | local / local | none; never binds IM or 2FA |
| `zetacode` local | one `zetacode` process | local / local | none; never binds IM or 2FA |
| `zetacode` attach | TUI client + `serve` host | host-owned / agent runtime in host | owned by `serve` |
| `zetacode serve` | one machine-level host | host sessions / agent runtime in host | owned by `serve` |

IM is a singleton per external account. Only `serve` loads channel adapters;
standalone processes never open IM listeners. Several local agents that need the
same account register explicit session targets with the one `serve`; messages
are delivered to a named target or queued, never broadcast. **2FA is host
state**, not local state. A single local agent starts no host implicitly; start
`serve` only when you need shared sessions, IM or 2FA. Team is always part of
the agent runtime, not a `serve` control-plane feature.

Until the local registration endpoint ships, the only safe multi-agent IM shape
is one `serve` owner; standalone agents remain IM-free.

### Run the Host

`zetacode serve` is the **optional** headless Host. It can own machine-level
services (IM ingress, 2FA, remote/fallback pages) and, when selected, a session
service for attached CLI/Terminal clients. It does not serve a browser renderer.
For `zetacode`, backend mode is on by default: a bare `zetacode` attaches to a
reachable Host and falls back to its own local process only when none is running;
explicit `--backend` / `--attach` fails closed. `zeta` is always standalone and
never starts this Host implicitly.

One backend per user; repeat starts are no-ops; clients attach to the same
session. Autostart is bundled-only, gated by `backend.autostart`, delayed by
three minutes, and never silently enabled by a package install.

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

| Command    | Package           | What it is                                                | Start with |
| ---------- | ----------------- | --------------------------------------------------------- | --- |
| `zeta` | `@linxiraos/zeta` | Complete single-process agent; no implicit Host | `npm i -g @linxiraos/zeta` |
| `zetacode` | `@linxiraos/zeta` | Coding agent CLI/TUI; local or attach; `zetacode serve` is the optional Host | `npm i -g @linxiraos/zeta` |
| `zetaide`  | `@linxiraos/ide`  | Terminal IDE (TermIDE, vendored Rust)                     | `npm i -g @linxiraos/ide` |
| Zeta Terminal | `terminal/`    | Terminal product line (Wave fork, MyGo host, open-source TSP host) | [Terminal releases](https://github.com/Linxira-OS/linxira-zeta/releases) |

`zeta` opens a complete standalone Agent; `zetacode` opens the Agent in local or
attached mode, and `zetaide` opens the IDE directly.

Each product command launches on its own and has its own `--help`. `zeta` is the
complete single-process form shipped by `@linxiraos/zeta`, not the old
workbench; `zetacode` is the local-or-attach CLI/TUI. The
retired/paused `@linxiraos/main` package still carries a legacy `zetawork` bin and a
legacy `zeta` bin under `retired/zetawork/`; that package is not a product
install target, and no Rust GUI ships under it. `@linxiraos/editor` is a
reserved package name whose payload is not published today: the editor is a
workbench pane, not a standalone command.

The planned IDE sidebar connects to Zeta Code over ACP. Cross-entry page access
uses the same workspace context
([ADR-0117](../document/adr/0117-agent-and-ide-entry-points.md)).

<details>
<summary><strong>npm package map</strong></summary>

| Package | Role |
| --- | --- |
| `@linxiraos/zeta` | Coding agent; bins `zetacode` and `zeta` |
| `@linxiraos/ide` | `zetaide`; bin `zetaide` |
| `@linxiraos/editor` | Built-in editor binary payload; no standalone bin |
| `@linxiraos/pi-agent-core` | Agent loop, tasks and session orchestration |
| `@linxiraos/pi-ai` | Provider clients and model streaming |
| `@linxiraos/pi-catalog` | Model catalog and provider metadata |
| `@linxiraos/pi-channels` | Channels and messaging runtimes |
| `@linxiraos/pi-mnemopi` | Memory service; bin `mnemopi` |
| `@linxiraos/pi-natives` | Rust native addon |
| `@linxiraos/zeta-schema` | Shared configuration and tool schemas |
| `@linxiraos/zeta-compact` | Context compaction |
| `@linxiraos/pi-stats` | Usage statistics; bin `zeta-stats` |
| `@linxiraos/pi-tui` | Terminal UI primitives and renderer |
| `@linxiraos/pi-utils` | Shared utilities, paths and logging |
| `@linxiraos/pi-wire` | Wire protocol and TSP types |

The public package set is the workspace line above. `@linxiraos/main` is the
**RETIRED/PAUSED** legacy workbench launcher and is not a product install
target.

</details>

## Current releases

The three product lines release independently. A Zeta Code patch does not bump
the IDE or Terminal line, and a component release does not bump Zeta Code.

| Product | Current line |
| --- | --- |
| **Zeta Code** | [![Zeta Code](https://img.shields.io/npm/v/@linxiraos/zeta?label=Zeta%20Code&color=8B5CF6)](https://www.npmjs.com/package/@linxiraos/zeta) |
| **IDE** | [![IDE](https://img.shields.io/npm/v/@linxiraos/ide?label=IDE&color=8B5CF6)](https://www.npmjs.com/package/@linxiraos/ide) |
| **Zeta Terminal** | [![Terminal](https://img.shields.io/github/v/release/Linxira-OS/linxira-zeta?label=Terminal&filter=zeta-terminal-v*&color=8B5CF6)](https://github.com/Linxira-OS/linxira-zeta/releases?q=zeta-terminal-v) |

Terminal archive sizes are shown on its release assets; they are not duplicated
here.

<details>
<summary><strong>Zeta Code runtime package versions</strong></summary>

These packages ship in lockstep with the Zeta Code line:

[`pi-agent-core`](https://www.npmjs.com/package/@linxiraos/pi-agent-core) [![pi-agent-core](https://img.shields.io/npm/v/@linxiraos/pi-agent-core?label=%20&color=6D28D9)](https://www.npmjs.com/package/@linxiraos/pi-agent-core) ·
[`pi-ai`](https://www.npmjs.com/package/@linxiraos/pi-ai) [![pi-ai](https://img.shields.io/npm/v/@linxiraos/pi-ai?label=%20&color=6D28D9)](https://www.npmjs.com/package/@linxiraos/pi-ai) ·
[`pi-catalog`](https://www.npmjs.com/package/@linxiraos/pi-catalog) [![pi-catalog](https://img.shields.io/npm/v/@linxiraos/pi-catalog?label=%20&color=6D28D9)](https://www.npmjs.com/package/@linxiraos/pi-catalog) ·
[`pi-channels`](https://www.npmjs.com/package/@linxiraos/pi-channels) [![pi-channels](https://img.shields.io/npm/v/@linxiraos/pi-channels?label=%20&color=6D28D9)](https://www.npmjs.com/package/@linxiraos/pi-channels) ·
[`pi-mnemopi`](https://www.npmjs.com/package/@linxiraos/pi-mnemopi) [![pi-mnemopi](https://img.shields.io/npm/v/@linxiraos/pi-mnemopi?label=%20&color=6D28D9)](https://www.npmjs.com/package/@linxiraos/pi-mnemopi) ·
[`pi-natives`](https://www.npmjs.com/package/@linxiraos/pi-natives) [![pi-natives](https://img.shields.io/npm/v/@linxiraos/pi-natives?label=%20&color=6D28D9)](https://www.npmjs.com/package/@linxiraos/pi-natives) ·
[`pi-stats`](https://www.npmjs.com/package/@linxiraos/pi-stats) [![pi-stats](https://img.shields.io/npm/v/@linxiraos/pi-stats?label=%20&color=6D28D9)](https://www.npmjs.com/package/@linxiraos/pi-stats) ·
[`pi-tui`](https://www.npmjs.com/package/@linxiraos/pi-tui) [![pi-tui](https://img.shields.io/npm/v/@linxiraos/pi-tui?label=%20&color=6D28D9)](https://www.npmjs.com/package/@linxiraos/pi-tui) ·
[`pi-utils`](https://www.npmjs.com/package/@linxiraos/pi-utils) [![pi-utils](https://img.shields.io/npm/v/@linxiraos/pi-utils?label=%20&color=6D28D9)](https://www.npmjs.com/package/@linxiraos/pi-utils) ·
[`pi-wire`](https://www.npmjs.com/package/@linxiraos/pi-wire) [![pi-wire](https://img.shields.io/npm/v/@linxiraos/pi-wire?label=%20&color=6D28D9)](https://www.npmjs.com/package/@linxiraos/pi-wire) ·
[`zeta-schema`](https://www.npmjs.com/package/@linxiraos/zeta-schema) [![zeta-schema](https://img.shields.io/npm/v/@linxiraos/zeta-schema?label=%20&color=6D28D9)](https://www.npmjs.com/package/@linxiraos/zeta-schema) ·
[`zeta-compact`](https://www.npmjs.com/package/@linxiraos/zeta-compact) [![zeta-compact](https://img.shields.io/npm/v/@linxiraos/zeta-compact?label=%20&color=6D28D9)](https://www.npmjs.com/package/@linxiraos/zeta-compact)

</details>

## Install and release lines

```sh
# coding agent: zetacode, plus the standalone `zeta`
npm i -g @linxiraos/zeta

# terminal IDE: zetaide
npm i -g @linxiraos/ide

# verify
zeta --version
zetacode --version
zetaide --version
```

`zeta` bare launch is one local process and does not start a host. Start
`zetacode serve` explicitly only when you want shared/resident sessions, IM or
2FA.

Bun works too:

```sh
bun add -g @linxiraos/zeta @linxiraos/ide
```

`@linxiraos/editor` is the built-in editor payload; it is not a standalone
command and is resolved by `zetaide`. Zeta Terminal ships as a separate release
asset from [`terminal/`](../terminal), not as an npm bin.

### Zeta Terminal and the all-in-one bundle

Download the Terminal asset for your platform from
[releases](https://github.com/Linxira-OS/linxira-zeta/releases). The Windows and
Linux bundles include a **matching `zetacode`** next to the app (and in the
bundle's CLI folder for shell use), so Terminal does not need npm or a PATH
edit. `ZETACODE_PATH` remains the explicit override. The standalone
`zetacode` package is still the right choice for servers, scripts and other
clients.

Release lines are independent: `v*` for `zetacode`, `zetaide-v*` for the IDE,
and `zeta-terminal-v*` for Terminal. Terminal is built and released by its own
workflow; it is not attached to the agent's tag.

Terminal has its own toolchain and is not a root Bun workspace member:

```sh
cd terminal
npm install
npm run build:prod
```

Assemble the portable all-in-one suite (packaged Terminal, matching `zetacode`,
`zetaide` and the editor payload) with a manifest and optional zip:

```sh
bun scripts/build-all-in-one.ts --terminal <packaged-zeta-terminal-dir> --zip
```

## TSP surface status

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/status.en.dark.svg">
  <img src="../assets/readme/status.en.light.svg" width="960" alt="TSP status matrix: transcript, pickers, settings, Git/slash/dialogs, theme and window controls are usable; TUI is the default.">
</picture>
</p>

**TSP is usable, and still being polished.** Zeta Terminal therefore launches
`zetacode` in its **TUI by default**. The native TSP surface is an explicit
opt-in: set `agent:renderer` to `tsp` (Settings → Terminal, or the config file)
and open new panes. Existing panes keep the renderer they started with. The edge
cases found in daily use define the 1.6.0 pass.

TSP now covers the transcript and grouped tool work, the model/session/resume
pickers, Settings and Runtime (including IM and Two-Factor), Git, slash commands
and dialogs, the TSP palette, and drag/close controls. What is left is polish —
narrow and split layouts, some focus and native-only accelerator paths, and edge
cases found in daily use. The TUI remains the safe default.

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
and continues without upstream feature sync. A program describes its UI once; a
TSP host draws it natively, and the same program falls back to plain text
elsewhere.

## Why this shape

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/architecture.en.dark.svg">
  <img src="../assets/readme/architecture.en.light.svg" width="960" alt="Zeta architecture: standalone zeta/zetacode, an optional serve Host, Zeta Terminal and zetaide">
</picture>
</p>

Five choices are deliberate:

| Choice | What it means in the product |
| --- | --- |
| **TSP is the presentation layer** | The agent describes a typed surface tree; Zeta Terminal hosts it and draws it natively. Outside a TSP terminal the same program falls back to plain text. There is no web renderer in the default path. |
| **Standalone first, Host optional** | `zeta` is a complete one-process agent. `zetacode serve` is an optional machine-wide Host for shared/resident sessions and machine services; Team still runs in the agent process, and standalone processes never open IM adapters ([ADR-0139](../document/adr/0139-standalone-first-serve-optional.md), [ADR-0125](../document/adr/0125-zetacode-host-owns-sessions.md), [ADR-0126](../document/adr/0126-acp-is-a-host-client.md)). |
| **The terminal is the workspace** | Zeta Terminal combines PTYs, panes, a TSP page and managed browser windows on the MyGo host. Since 1.5.25 there is no bundled Chromium; browser automation stays on external Chromium over CDP ([ADR-0124](../document/adr/0124-terminal-1-5-25-mygo-host.md)). |
| **Direct Agent and IDE entry points** | `zetacode` opens the primary Agent surface and `zetaide` opens IDE. The roadmap adds IDE editing and document viewing to Agent, and a Zeta Code ACP sidebar with access to Git and Agent Hub in IDE. [ADR-0117](../document/adr/0117-agent-and-ide-entry-points.md) |
| **TUI first while TSP matures** | The native surface is opt-in until it is as boring as the TUI. This is a product quality decision, not an admission that TSP is the wrong direction. |

The runtime is forked at OMP **v19.3.0**
([ADR-0108](../document/adr/0108-omp-19-3-product-fork.md)). Zeta owns the
presentation layer and TSP host.

## Collaboration and planning

Zeta's collaboration model is deliberately not a second task scheduler. The
agent loop and `task`/`workpool` own execution; rooms own conversation order and
recipients; IM owns the binding from an external chat to one session.

### Ultra plan

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/plan.en.dark.svg">
  <img src="../assets/readme/plan.en.light.svg" width="960" alt="Ultra plan flow: /plan or /plan-ultra, fan-out scouts, incremental plan writes, review, then goal mode.">
</picture>
</p>

`/plan` is the default parallel workflow. `/plan-ultra` fans out scouts (one per
distinct area), writes the plan file incrementally as findings land, and enforces
the deepest decision floor: every step names the verb, exact target and new
behavior. The plan is an artifact, not a worktree file; code stays read-only
until approval. Review can approve and keep context, approve and compact, or
approve and execute fresh; cancel leaves the plan and session untouched.
Approval arms goal mode, so the execution turn already carries the objective and
hidden continuation keeps it moving until the goal completes or stops making
progress.

### Rooms, Team and IM

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/collaboration.en.dark.svg">
  <img src="../assets/readme/collaboration.en.light.svg" width="960" alt="Collaboration: one user, Super/Repo/Main rooms, peer main agents, Team workers and rooms, and IM bindings.">
</picture>
</p>

- **Rooms** are durable, ordered logs. The host assigns `seq` and `sentAt`;
  messages do not auto-forward between rooms. Super rooms federate main agents
  across repositories, repo rooms stay inside one repository, and main rooms
  hold one main agent plus explicitly promoted residents.
- **Team** is **OFFICIAL/PARTIAL**: a project main session plus direct Vibe
  workers, with durable `team`/`mains` rooms and no PM/Leader reporting line
  ([ADR-0112](../document/adr/0112-peer-main-sessions-no-pm-leader.md)). Worker
  roles are durable module roles ([ADR-0127](../document/adr/0127-vibe-roles-are-durable.md),
  [ADR-0128](../document/adr/0128-team-projects-modules-and-role-catalog.md)).
  The Team Hub is the TUI `/team hub` plus a headless text projection; the
  Work Studio Team page is **RETIRED**
  ([ADR-0100](../document/adr/0100-terminal-product-line-work-studio-retirement.md)).
  Fan-out stays in `task`/`workpool`; a room only chooses recipients and order.
- **IM** binds a platform chat to a session through an Agent Profile and target.
  Bindings are `answer`, `mention` or `observe`; sharing a session across
  entries is explicit, and the conversation picker uses names, not internal IDs.
  Platform credentials are write-only. **Only `serve` loads IM adapters**, with
  one machine-wide lease per external account, so two agents cannot listen to
  the same platform account or deliver the same message twice. A standalone
  `zeta`/`zetacode` never opens an IM listener; several local agents share the
  one `serve` by registering explicit session targets. The TUI exposes Settings
  → Runtime → IM runtime and Identity & devices; the small HTML fallback pages
  are scope-controlled support surfaces, not a return of Work Studio.

Home-repository instructions and tracking always outrank room text. External
messages are evidence, not authority; one repository's tracking, taste or memory
is never injected into another. The full contracts are in
[`docs/rooms.md`](../docs/rooms.md), [`docs/team-hub.md`](../docs/team-hub.md),
[`docs/agent-modes.md`](../docs/agent-modes.md) and
[`docs/im-runtime-ui.md`](../docs/im-runtime-ui.md).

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

## What 1.6.0 is for

The published 1.6.0 gate is the **TSP quality pass**, not a second product
line. The broader 1.6.0 scope remains owner-gated and unresolved in the
roadmap; the work in this gate is:

- finish the native surface's interaction details (focus, split/narrow layout,
  close/drag affordances) until it no longer needs special handling;
- keep the TUI default and the TSP opt-in during the transition;
- make the all-in-one Terminal bundle and its matching `zetacode` the boring,
  reproducible path on Linux and Windows;
- keep localization live in both directions, including slash help, tips and the
  Runtime pages.

Release requires owner confirmation, the Zeta Terminal host matrix on current
Linux and Windows builds, and the open SDK/wire check. See
[TSP acceptance](../document/tsp-acceptance.md).

It does **not** bring back a browser-first renderer, a Rust desktop UI, or a
Work Studio release. Those surfaces are archived by decision, not waiting for a
polish pass.

Release notes for the current line are in [`UPDATE-LOG.md`](../UPDATE-LOG.md).

## Archived surfaces

Work Studio and the Electron desktop shell are **archived and retired from
release** (ADR-0100). The browser renderer is not built, packaged, or served by
`zetacode serve`; the renderer source remains under `retired/web-app/`, and the
Electron shell source remains under `desktop/`, for reference only. The
historical renderer's host code now lives under `pages-host` and survives
only for the scoped Team/Rooms/IM/Models/Board fallback pages described in
ADR-0101. There are no
desktop editions, and no Rust desktop UI.

## Upstream fork point

Zeta's product line forks at **OMP v19.3.0**. That release is the last complete
upstream tree Zeta integrates; v19.4 and later are not sync targets. The reason
is architectural: upstream's newer prompt engine, task-recursion policy and
Tern/Studio presentation surface would either replace or permanently sit in
front of the TSP host and TUI that Zeta maintains. Zeta keeps those layers and
does not promise API compatibility with later OMP releases.

For security, data-loss and provider/session compatibility fixes, Zeta reads
the upstream behavior as a reference and implements it in Zeta-owned files
with Zeta tests. See [ADR-0115](../document/adr/0115-upstream-reference-manual-implementation.md)
and the [implementation ledger](../document/upstream-manual-implementations.md).

## Built on

Four projects make Zeta possible, and we thank their authors and contributors.

| Project | Integrated source | What Zeta takes from it |
| --- | --- | --- |
| [OMP](https://github.com/can1357/oh-my-pi) (Zeta), MIT | `v19.3.0`, integrated as `a6548c0891` | the runtime tree: agent, tools, TUI, model catalog, wire protocol |
| [Wave Terminal](https://github.com/wavetermdev/waveterm), Apache-2.0 | snapshot `9f1c9670` (upstream `0.14.5`), policy in [`terminal/ZETA-FORK.md`](../terminal/ZETA-FORK.md) | **Zeta Terminal**: the terminal host, panes and the TSP surface renderer |
| [TermIDE](https://github.com/termide/termide), MIT | [`0.51.0` source snapshot](../termide/VENDOR.md) | `zetaide` and the built-in editor pane |
| [Tern SDK](https://github.com/stencil-hq/tern-sdk) | `@stencil-hq/tern` `0.2.0` | TSP protocol definitions and the conformance/interop oracle; not a UI or host-compatibility target |

Further upstreams shaped earlier work and stay credited:
[Pi](https://github.com/earendil-works/pi) / [Pi Web](https://github.com/agegr/pi-web)
as semantic port sources, [OMP Web](https://github.com/17380936778/omp-web) as
the origin of the frozen `retired/web-ui/` snapshot, and
[OMP Studio](https://github.com/the-snowpear/omp-studio) `v0.2.4` as the origin
of the archived `web-app/` renderer. These are lineage and licence references;
they are not current product inputs. Per-tree ledgers and the full fork
declaration are in [`THIRD-PARTY-NOTICES.txt`](../THIRD-PARTY-NOTICES.txt).

## Related repositories

- [Linxira Knowledge Base (`lkb`)](https://github.com/Linxira-OS/linxira-knowledge-base)
  — the sibling self-hosted, layered knowledge base. It exposes an MCP server
  and an OpenAPI 3.1 surface, so a Zeta agent can query it as an external tool.
  It is a separate product with its own release line: not bundled with Zeta and
  not a build dependency. The client boundary — delegated identity, retrieval,
  maintenance scopes, audit attribution, and write approval — is recorded in
  [`document/lkb-integration.md`](../document/lkb-integration.md).

**English** · [简体中文](product.zh-CN.md)
