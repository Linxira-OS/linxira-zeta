<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/hero.en.dark.svg">
  <img src="./assets/readme/hero.en.light.svg" width="960" alt="Zeta: a terminal-first agent workspace with zetacode, zetaide and Zeta Terminal">
</picture>
</p>

<p align="center">
  <a href="https://github.com/Linxira-OS/linxira-zeta/releases"><img src="https://img.shields.io/badge/zeta-1.5.38-8B5CF6?style=flat-square" alt="Zeta 1.5.27"></a>
  <a href="https://github.com/Linxira-OS/linxira-zeta/actions"><img src="https://img.shields.io/github/actions/workflow/status/Linxira-OS/linxira-zeta/ci.yml?style=flat-square" alt="CI"></a>
  <img src="https://img.shields.io/badge/runtime-Bun-black?style=flat-square&logo=bun&logoColor=white" alt="Runtime: Bun">
  <img src="https://img.shields.io/badge/language-TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="Language: TypeScript">
  <img src="https://img.shields.io/badge/native-Rust-dea584?style=flat-square&logo=rust&logoColor=white" alt="Native: Rust">
  <img src="https://img.shields.io/badge/Terminal-Apache--2.0-8B5CF6?style=flat-square" alt="Zeta Terminal: Apache-2.0">
  <a href="https://discord.gg/Tt4jpEb2xF"><img src="https://img.shields.io/badge/Discord-join-5865F2?style=flat-square&logo=discord&logoColor=white" alt="Community Discord"></a>
  <a href="https://github.com/Linxira-OS/linxira-zeta/discussions"><img src="https://img.shields.io/badge/GitHub-Discussions-181717?style=flat-square&logo=github" alt="GitHub Discussions"></a>
</p>

<p align="center">
  <strong>English</strong> · <a href="./README.zh-CN.md">简体中文</a> · <a href="https://discord.gg/Tt4jpEb2xF">Community Discord</a> · <a href="https://github.com/Linxira-OS/linxira-zeta/discussions">GitHub Discussions</a>
</p>

Zeta is a **terminal-first** agent workspace. The coding agent
([`zetacode`](./packages/coding-agent)), the terminal IDE
([`zetaide`](./termide)) and **Zeta Terminal** ([`terminal/`](./terminal)) are
the product. The agent has two first-class forms: **`zeta` standalone** (one
process containing the session, tools and Team; no host, IM listener or 2FA
ports) and **`zetacode`** (CLI/TUI that can run local, attach to a long-lived
host, or start one). `zetacode serve` is the **optional** machine-level Host for
shared/resident sessions, IM ingress, 2FA and a small set of high-interaction
fallback pages (Team, Rooms, IM); it is not required for a single local agent
([ADR-0139](./document/adr/0139-standalone-first-serve-optional.md)).

The older Work Studio and the shell under `desktop/` are **RETIRED** from
release ([ADR-0100](./document/adr/0100-terminal-product-line-work-studio-retirement.md)).

It is an **agent development environment (ADE)**, not an IDE with a chat pane:
the session is the unit of work, and every panel is a surface the agent can use.
Linux is the primary platform; Windows x64 is supported; macOS is not built.
There is no Rust desktop UI.

## Product status at a glance

| Status | Surfaces |
| --- | --- |
| **OFFICIAL/IMPLEMENTED** | `zeta` (single-process local agent), `zetacode` (CLI/TUI, one-shot, ACP, optional `serve` Host), `zetaide`, Zeta Terminal (Linux/Windows; MyGo host since 1.5.25), Vibe mode (`/vibe`) |
| **OFFICIAL/PARTIAL** | Team mode (`/team`), Personal Harness, native TSP surface (opt-in; TUI remains default) |
| **PLANNED** | 1.6.0 TSP polish; TIM adapter. WeCom and QQ are owner-paused, not shipped |
| **RETIRED** | Work Studio, the Electron desktop shell, the Rust desktop/workbench (`@linxiraos/main` is not an install target) |

**OFFICIAL/PARTIAL still means an official product surface, not a prototype.**
**PLANNED** means not shipped; **RETIRED** means archived by decision and not a
product. The current install line is **1.5.x**; 1.6.0 is owner-gated. Team Hub is the TUI
`/team hub` plus a headless text projection, not the retired Work Studio Team
page. The TSP SDK is **repo-only** (no npm/crates.io/PyPI/Go proxy release);
its **upstream feature sync is PAUSED** until the owner reopens it after the
1.6.0 TSP quality pass.
Canonical table, missing pieces and ADR links:
[Product and platform](./rep-docs/product.md#product-status).

### Agent process forms

These are the canonical forms. They are not release stages; all are valid
products. Team always runs in the agent process, including when that process is
hosted by `serve`.

| Form | Process | Session / Team | IM and 2FA |
| --- | --- | --- | --- |
| **`zeta` standalone** | one `zeta` process | local / local | none; never binds IM or 2FA |
| **`zetacode` local** | one `zetacode` process | local / local | none; never binds IM or 2FA |
| **`zetacode` attach** | TUI client + `serve` host | host-owned / agent runtime in host | owned by `serve` |
| **`zetacode serve`** | one machine-level host | host sessions / agent runtime in host | owned by `serve` |

**IM is a singleton per external account.** Only `serve` loads channel
adapters. A standalone `zeta`/`zetacode` process never opens an IM listener;
several local agents that need the same account must register as explicit
targets with the one `serve`. **2FA is host state**, not local state. A single
local agent starts no host implicitly; start `serve` only when you need shared
sessions, IM or 2FA ([ADR-0139](./document/adr/0139-standalone-first-serve-optional.md)).
Until the local registration endpoint ships, the only safe multi-agent IM shape
is one `serve` owner; standalone agents remain IM-free.

### Current releases

The three product lines release independently. A Zeta Code patch does not bump
the IDE or Terminal line, and a component release does not bump Zeta Code.

| Product | Current line |
| --- | --- |
| **Zeta Code** | [![Zeta Code](https://img.shields.io/npm/v/@linxiraos/zeta?label=Zeta%20Code&color=8B5CF6)](https://www.npmjs.com/package/@linxiraos/zeta) |
| **IDE** | [![IDE](https://img.shields.io/npm/v/@linxiraos/ide?label=IDE&color=8B5CF6)](https://www.npmjs.com/package/@linxiraos/ide) |
| **Zeta Terminal** | [![Terminal](https://img.shields.io/github/v/release/Linxira-OS/linxira-zeta?label=Terminal&filter=zeta-terminal-v*&color=8B5CF6)](https://github.com/Linxira-OS/linxira-zeta/releases?q=zeta-terminal-v) |

Terminal archive sizes are shown on its release assets; they are not duplicated
in this README.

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

## What you get

| Surface | What it is | Start with |
| --- | --- | --- |
| **`zeta`** | Single-process local agent: session, tools and Team; no `serve`, IM or 2FA ports. | `npm i -g @linxiraos/zeta` |
| **`zetacode`** | Agent CLI and TUI, one-shot runs, ACP; local or attached to an optional Host (`serve`). | `npm i -g @linxiraos/zeta` |
| **`zetaide`** | Rust terminal IDE (vendored TermIDE): files, search, git diff, editor, panels. | `npm i -g @linxiraos/ide` |
| **Zeta Terminal** | The terminal product line: panes, PTYs, the MyGo host, managed browser windows, and the open TSP presentation host. | [Terminal releases](https://github.com/Linxira-OS/linxira-zeta/releases) |

`zeta` opens a complete standalone Agent; `zetacode` opens the Agent in local or
attached mode, and `zetaide` opens the IDE directly. The planned IDE sidebar
connects to Zeta Code over ACP. Cross-entry page access uses the same workspace
context ([ADR-0117](./document/adr/0117-agent-and-ide-entry-points.md)).

## Status, honestly

Canonical product labels are in [Product status](#product-status-at-a-glance)
and [Product and platform](./rep-docs/product.md#product-status).

The **1.5.x line is the current install**. **1.6.0 is in preparation** and is
owner-gated: it ships when the TSP pass is signed off, not because a date was
reached. No release is created from this branch by a merge alone.

**TSP is usable, and still being polished.** Zeta Terminal therefore launches
`zetacode` in its **TUI by default**. The native TSP surface is an explicit
opt-in: set `agent:renderer` to `tsp` (Settings → Terminal, or the config file)
and open new panes. Existing panes keep the renderer they started with. Four
real users use it daily; their edge cases define the 1.6.0 pass.

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/status.en.dark.svg">
  <img src="./assets/readme/status.en.light.svg" width="960" alt="TSP status matrix: transcript, pickers, settings, Git/slash/dialogs, theme and window controls are usable; TUI is the default.">
</picture>
</p>

In short: TSP now covers the transcript and grouped tool work, the
model/session/resume pickers, Settings and Runtime (including IM and Two-Factor),
Git, slash commands and dialogs, the TSP palette, and drag/close controls. What
is left is polish — narrow and split layouts, some focus and native-only
accelerator paths, and edge cases found in daily use. The TUI remains the safe
default.

## TSP SDK

The protocol is implemented by our own SDK:
[**Linxira-OS/TSP-sdk**](https://github.com/Linxira-OS/TSP-sdk/blob/main/README.md) — MIT, with
Rust (`tsp-sdk`), Python (`tsp-sdk`), Go (`github.com/Linxira-OS/TSP-sdk/go/tsp`)
and TypeScript (`@linxiraos/tsp`) libraries. Zeta Terminal is its first host.
The SDK is **repo-only**: it is not published to npm, crates.io, PyPI or the Go
module proxy. Consume it from Git; those package names are local identifiers,
not registry promises.

The SDK is wire-compatible with the open **Terminal Surface Protocol**. Upstream
([`stencil-hq/tern-sdk`](https://github.com/stencil-hq/tern-sdk)) is the
specification and conformance oracle, not the code we ship as the UI. Zeta
targets **Zeta Terminal** as the product host; matching the upstream
closed-source Tern app's private rendering, layout or extensions is explicitly
not a requirement ([ADR-0116](./document/adr/0116-tsp-zeta-host-not-tern-parity.md);
[ADR-0109](./document/adr/0109-tsp-editor-sdk-boundary.md)).
The fork is based on `@stencil-hq/tern` 0.2.0. **Upstream feature sync is
PAUSED** until the owner reopens it after the 1.6.0 TSP quality pass; no
`inline`/`inPlace` port now. Only security, data-loss or protocol-correctness
fixes may be considered case-by-case with approval. Zeta's own TSP polish is
separate and continues in the same repository. A program describes its UI once;
a TSP host draws it natively, and the same program falls back to plain text
elsewhere.

## Why this shape

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/architecture.en.dark.svg">
  <img src="./assets/readme/architecture.en.light.svg" width="960" alt="Zeta architecture: standalone zeta/zetacode, an optional serve Host, Zeta Terminal and zetaide">
</picture>
</p>

Five choices are deliberate:

| Choice | What it means in the product |
| --- | --- |
| **TSP is the presentation layer** | The agent describes a typed surface tree; Zeta Terminal hosts it and draws it natively. Outside a TSP terminal the same program falls back to plain text. There is no web renderer in the default path. |
| **Standalone first, Host optional** | `zeta` is a complete one-process agent. `zetacode serve` is an optional machine-wide Host for shared/resident sessions and machine services; Team still runs in the agent process, and standalone processes never open IM adapters ([ADR-0139](./document/adr/0139-standalone-first-serve-optional.md), [ADR-0125](./document/adr/0125-zetacode-host-owns-sessions.md), [ADR-0126](./document/adr/0126-acp-is-a-host-client.md)). |
| **The terminal is the workspace** | Zeta Terminal combines PTYs, panes, a TSP page and managed browser windows on the MyGo host. Since 1.5.25 there is no bundled Chromium; browser automation stays on external Chromium over CDP ([ADR-0124](./document/adr/0124-terminal-1-5-25-mygo-host.md)). |
| **Direct Agent and IDE entry points** | `zetacode` opens the primary Agent surface and `zetaide` opens IDE. The roadmap adds IDE editing and document viewing to Agent, and a Zeta Code ACP sidebar with access to Git and Agent Hub in IDE. [ADR-0117](./document/adr/0117-agent-and-ide-entry-points.md) |
| **TUI first while TSP matures** | The native surface is opt-in until it is as boring as the TUI. This is a product quality decision, not an admission that TSP is the wrong direction. |

The runtime is forked at OMP **v19.3.0**
([ADR-0108](./document/adr/0108-omp-19-3-product-fork.md)). Zeta owns the
presentation layer and TSP host.

## Collaboration and planning

Zeta's collaboration model is deliberately not a second task scheduler. The
agent loop and `task`/`workpool` own execution; rooms own conversation order and
recipients; IM owns the binding from an external chat to one session.

### Ultra plan

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/plan.en.dark.svg">
  <img src="./assets/readme/plan.en.light.svg" width="960" alt="Ultra plan flow: /plan or /plan-ultra, fan-out scouts, incremental plan writes, review, then goal mode.">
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
  <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/collaboration.en.dark.svg">
  <img src="./assets/readme/collaboration.en.light.svg" width="960" alt="Collaboration: one user, Super/Repo/Main rooms, peer main agents, Team workers and rooms, and IM bindings.">
</picture>
</p>

- **Rooms** are durable, ordered logs. The host assigns `seq` and `sentAt`;
  messages do not auto-forward between rooms. Super rooms federate main agents
  across repositories, repo rooms stay inside one repository, and main rooms
  hold one main agent plus explicitly promoted residents.
- **Team** is **OFFICIAL/PARTIAL**: a project main session plus direct Vibe
  workers, with durable `team`/`mains` rooms and no PM/Leader reporting line
  ([ADR-0112](./document/adr/0112-peer-main-sessions-no-pm-leader.md)). Worker
  roles are durable module roles ([ADR-0127](./document/adr/0127-vibe-roles-are-durable.md),
  [ADR-0128](./document/adr/0128-team-projects-modules-and-role-catalog.md)).
  The Team Hub is the TUI `/team hub` plus a headless text projection; the
  Work Studio Team page is **RETIRED**
  ([ADR-0100](./document/adr/0100-terminal-product-line-work-studio-retirement.md)).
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
[`docs/rooms.md`](./docs/rooms.md), [`docs/team.md`](./docs/team.md) and
[`docs/im-runtime-ui.md`](./docs/im-runtime-ui.md).

## Install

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
asset from [`terminal/`](./terminal), not as an npm bin.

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

## Run the Host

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

## The suite

| Command | Package | What it is |
| --- | --- | --- |
| `zeta` | `@linxiraos/zeta` | Single-process local agent; no implicit Host |
| `zetacode` | `@linxiraos/zeta` | Coding agent CLI/TUI; local or attach; `serve` is the optional Host |
| `zetaide` | `@linxiraos/ide` | Terminal IDE (TermIDE, vendored Rust) |
| Zeta Terminal | `terminal/` | Terminal product line (Wave fork, MyGo host, TSP) |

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
Linux and Windows builds, and the open SDK/wire check. See [TSP acceptance](./document/tsp-acceptance.md).

It does **not** bring back a browser-first renderer, a Rust desktop UI, or a
Work Studio release. Those surfaces are archived by decision, not waiting for a
polish pass.

## Develop

From a source checkout:

```sh
bun install
bun run build:native
bun run dev
```

The terminal has its own toolchain and is not a root Bun workspace member:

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

Useful checks:

```sh
bun check          # repository checks (use this, not tsc)
bun run test:rs    # Rust tests (nextest + doctest)
```

## Documentation and coverage

- [Product and platform](./rep-docs/product.md) — suite, Zeta Terminal, the
  coding agent, ADE model, capabilities and platform support.
- [Repository and development](./rep-docs/development.md) — layers, repository
  map, documentation trees, build/test commands and coverage policy.
- [Ownership and attribution](./rep-docs/ownership.md) — maintenance roles,
  issue routing, upstream policy, lineage and licensing.
- [`docs/`](./docs/) — **runtime documentation** packaged with the product and
  served at `zeta://docs`.
- [`document/`](./document/) — **internal engineering documentation**, never
  packaged: architecture, ADRs, roadmap, sync ledger and release procedure.

Coverage is measured and reviewed, not gated by a threshold. The baseline
(2026-11-03), loaded-file caveat and per-package metrics are in
[Repository and development](./rep-docs/development.md#coverage); maintainer
policy is in [`.github/MAINTAINERS.md`](./.github/MAINTAINERS.md).

## Contributing and security

Contribution rules, PR requirements and AI-assisted contribution policy are in
[`CONTRIBUTING.md`](./CONTRIBUTING.md) ([简体中文](./CONTRIBUTING.zh-CN.md)).
Report vulnerabilities through the private advisory described in
[`.github/SECURITY.md`](./.github/SECURITY.md)
([简体中文](./.github/SECURITY.zh-CN.md)), never a public issue or pull request.
The advisory form is
<https://github.com/Linxira-OS/linxira-zeta/security/advisories/new>.

For questions, ideas and general community discussion, use
[GitHub Discussions](https://github.com/Linxira-OS/linxira-zeta/discussions).
Maintainer replies in Discussions may be slower than on Issues; report bugs and
regressions through [Issues](https://github.com/Linxira-OS/linxira-zeta/issues).

## Upstream fork point

Zeta's product line forks at **OMP v19.3.0**. That release is the last complete
upstream tree Zeta integrates; v19.4 and later are not sync targets. The reason
is architectural: upstream's newer prompt engine, task-recursion policy and
Tern/Studio presentation surface would either replace or permanently sit in
front of the TSP host and TUI that Zeta maintains. Zeta keeps those layers and
does not promise API compatibility with later OMP releases.

For security, data-loss and provider/session compatibility fixes, Zeta reads
the upstream behavior as a reference and implements it in Zeta-owned files
with Zeta tests. See [ADR-0115](./document/adr/0115-upstream-reference-manual-implementation.md)
and the [implementation ledger](./document/upstream-manual-implementations.md).

## Built on

Four projects make Zeta possible, and we thank their authors and contributors.

| Project | Integrated source | What Zeta takes from it |
| --- | --- | --- |
| [OMP](https://github.com/can1357/oh-my-pi) (Zeta), MIT | `v19.3.0`, integrated as `a6548c0891` | the runtime tree: agent, tools, TUI, model catalog, wire protocol |
| [Wave Terminal](https://github.com/wavetermdev/waveterm), Apache-2.0 | snapshot `9f1c9670` (upstream `0.14.5`), policy in [`terminal/ZETA-FORK.md`](./terminal/ZETA-FORK.md) | **Zeta Terminal**: the terminal host, panes and the TSP surface renderer |
| [TermIDE](https://github.com/termide/termide), MIT | [`0.51.0` source snapshot](./termide/VENDOR.md) | `zetaide` and the built-in editor pane |
| [Tern SDK](https://github.com/stencil-hq/tern-sdk) | `@stencil-hq/tern` `0.2.0` | TSP protocol definitions and the conformance/interop oracle; not a UI or host-compatibility target |

Further upstreams shaped earlier work and stay credited:
[Pi](https://github.com/earendil-works/pi) / [Pi Web](https://github.com/agegr/pi-web)
as semantic port sources, [OMP Web](https://github.com/17380936778/omp-web) as
the origin of the frozen `retired/web-ui/` snapshot, and
[OMP Studio](https://github.com/the-snowpear/omp-studio) `v0.2.4` as the origin
of the archived `web-app/` renderer. These are lineage and licence references;
they are not current product inputs. Per-tree ledgers and the full fork
declaration are in [`THIRD-PARTY-NOTICES.txt`](./THIRD-PARTY-NOTICES.txt).

## License

Zeta carries two licences, split by path:

- `retired/zetawork/` — the historical Rust workbench — is **AGPL-3.0-only**
  ([text](./retired/zetawork/LICENSE)).
- Everything outside `retired/zetawork/` is **MIT**, including `packages/`,
  `crates/`, `sdk/`, `retired/web-app/`, `desktop/`, `docs/`, `document/`,
  `scripts/` and `rep-docs/`. `termide/` and `editor/` — vendored TermIDE — are
  **MIT** ([text](./termide/LICENSE)).

The root [`LICENSE`](./LICENSE) states the split and reproduces the MIT text
that governs everything outside `retired/zetawork/`. Derived and vendored
projects keep their own licences and are listed in
[`THIRD-PARTY-NOTICES.txt`](./THIRD-PARTY-NOTICES.txt). Zeta's copyright lines
mark Zeta's modifications and additions only; upstream notices and licence
texts remain in force for the upstream portions. The licence text is not
translated.

**English** · [简体中文](./README.zh-CN.md)
