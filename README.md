<p align="center">
  <img src="./assets/readme/hero.svg" width="960" alt="Zeta: a terminal-first agent workspace with zetacode, zetaide and Zeta Terminal">
</p>

<p align="center">
  <a href="https://github.com/Linxira-OS/linxira-zeta/releases"><img src="https://img.shields.io/badge/zeta-1.5.x-8B5CF6?style=flat-square" alt="Zeta 1.5.x"></a>
  <a href="https://github.com/Linxira-OS/linxira-zeta/actions"><img src="https://img.shields.io/github/actions/workflow/status/Linxira-OS/linxira-zeta/ci.yml?style=flat-square" alt="CI"></a>
  <img src="https://img.shields.io/badge/runtime-Bun-black?style=flat-square&logo=bun&logoColor=white" alt="Runtime: Bun">
  <img src="https://img.shields.io/badge/language-TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="Language: TypeScript">
  <img src="https://img.shields.io/badge/native-Rust-dea584?style=flat-square&logo=rust&logoColor=white" alt="Native: Rust">
  <img src="https://img.shields.io/badge/Terminal-Apache--2.0-8B5CF6?style=flat-square" alt="Zeta Terminal: Apache-2.0">
  <a href="https://discord.gg/Tt4jpEb2xF"><img src="https://img.shields.io/badge/Discord-join-5865F2?style=flat-square&logo=discord&logoColor=white" alt="Community Discord"></a>
</p>

<p align="center">
  <strong>English</strong> · <a href="./README.zh-CN.md">简体中文</a> · <a href="https://discord.gg/Tt4jpEb2xF">Community Discord</a>
</p>

**Zeta is a terminal-first agent workspace.** The coding agent
([`zetacode`](./packages/coding-agent)), the terminal IDE
([`zetaide`](./termide)) and **Zeta Terminal** ([`terminal/`](./terminal)) are
the product. Work Studio and the Electron desktop shell are retired from
release; `zetacode serve` remains the headless Host behind sessions, remote
clients, Terminal integration and a small set of high-interaction fallback
pages (Team, Rooms, IM).

It is an **agent development environment (ADE)**, not an IDE with a chat pane:
the session is the unit of work, and every panel is a surface the agent can use.
Linux is the primary platform; Windows x64 is supported; macOS is not built.
There is no Rust desktop UI.

## What you get

| Surface | What it is | Start with |
| --- | --- | --- |
| **`zetacode`** | Agent CLI and TUI, one-shot runs, ACP, and the machine-wide Host (`serve`). | `npm i -g @linxiraos/zeta` |
| **`zetaide`** | Rust terminal IDE (vendored TermIDE): files, search, git diff, editor, panels. | `npm i -g @linxiraos/ide` |
| **Zeta Terminal** | The terminal product line: panes, PTYs, an embedded Chromium, and the open TSP presentation host. | [Terminal releases](https://github.com/Linxira-OS/linxira-zeta/releases) |

Each command runs on its own and has its own `--help`. They meet through the
Host instead of one becoming a chat pane inside another.

## Status, honestly

The **1.5.x line is the current install**. **1.6.0 is in preparation** and is
owner-gated: it ships when the TSP pass is signed off, not because a date was
reached. No release is created from this branch by a merge alone.

**TSP is usable, and still being polished.** Zeta Terminal therefore launches
`zetacode` in its **TUI by default**. The native TSP surface is an explicit
opt-in: set `agent:renderer` to `tsp` (Settings → Terminal, or the config file)
and open new panes. Existing panes keep the renderer they started with.

| Surface | TUI (default) | TSP (opt-in) | Notes |
| --- | --- | --- | --- |
| Transcript and tool work | Built-in | **Usable** | Intermediate tools group with a live target and additions/deletions; the transcript follows the tail only while pinned. |
| Model, session and resume pickers | Built-in | **Usable** | Provider/model names are readable; rows are separated; pages close from the upper-right control. |
| Settings and Runtime | Built-in | **Usable** | English/中文 switch live. Runtime IM and Two-Factor pages are wired and localized. |
| Git, slash commands and dialogs | ANSI/TUI | **Usable** | Grouped keycap help, dialog buttons, focus ownership and `/cd` editing. Narrow and split layouts still get polish. |
| Theme and transparency | Built-in | **Usable** | The host exposes scoped `--tsp-theme-*` tokens so TSP matches the TUI palette. |
| Drag and window controls | Built-in | **Usable** | Pickers, settings and dialogs drag by their grip; double-click resets; close controls sit on every subpage. |

What is still rough is interaction polish, not a missing architecture: narrow
split layouts, some native-only close/accelerator paths, and edge cases that
four real users keep finding. Those are exactly the 1.6.0 work. Until they are
done, the TUI is the safe default and TSP remains selectable — never a hidden
Web UI fallback.

## TSP SDK

The protocol is implemented by our own SDK:
[**Linxira-OS/TSP-sdk**](https://github.com/Linxira-OS/TSP-sdk) — MIT, with
Rust (`tsp-sdk`), Python (`tsp-sdk`), Go (`github.com/Linxira-OS/TSP-sdk/go/tsp`)
and TypeScript (`@linxiraos/tsp`) libraries. Zeta Terminal is its first host.

The SDK tracks the open **Tern Surface Protocol** wire format. Upstream
([`stencil-hq/tern-sdk`](https://github.com/stencil-hq/tern-sdk)) is the
specification and conformance oracle, not the code we ship as the UI. SDK
updates are infrequent; we periodically sync selected upstream protocol and
feature changes and maintain Zeta's own additions in the same repository. A
program describes its UI once; a TSP host draws it natively, and the same
program falls back to plain text elsewhere.

## Why this shape

<p align="center">
  <img src="./assets/zeta-architecture.svg" alt="Zeta architecture: Terminal, zetacode and zetaide share one headless Host" width="920">
</p>

Five choices are deliberate:

| Choice | What it means in the product |
| --- | --- |
| **TSP is the presentation layer** | The agent describes a typed surface tree; Zeta Terminal hosts it and draws it natively. Outside a TSP terminal the same program falls back to plain text. There is no web renderer in the default path. |
| **One Host, many clients** | `zetacode serve` is a machine-wide backend. CLI, TUI, ACP clients and Zeta Terminal attach to the same session and tool runtime instead of starting separate agents. |
| **The terminal is the workspace** | Zeta Terminal combines PTYs, panes, a TSP page and an embedded Chromium. The agent browser defaults to that Chromium over loopback CDP, not a second browser process. |
| **The IDE and the agent are peers** | `zetaide` is a Rust terminal IDE; `zetacode` is the agent. Both stay usable alone and meet through the Host. |
| **TUI first while TSP matures** | The native surface is opt-in until it is as boring as the TUI. This is a product quality decision, not an admission that TSP is the wrong direction. |

These are product boundaries, not roadmap claims. The runtime is forked at OMP
`v19.3.0`; the presentation layer and the TSP host are Zeta-owned.

## Install

```sh
# coding agent: zetacode, plus the local-first `zeta` alias
npm i -g @linxiraos/zeta

# terminal IDE: zetaide
npm i -g @linxiraos/ide

# verify
zetacode --version
zetaide --version
```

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

`zetacode serve` is the headless Host. It owns the machine-wide session service
for CLI clients and Zeta Terminal and does not serve a browser renderer.
Backend mode is **on by default**: a bare `zetacode` attaches to a reachable
Host and falls back to its own local process only when none is running;
explicit `--backend` / `--attach` fails closed.

One backend per user; repeat starts are no-ops; clients attach to the same
session. Autostart is bundled-only, gated by `backend.autostart`, delayed by
three minutes, and never silently enabled by a package install.

## The suite

| Command | Package | What it is |
| --- | --- | --- |
| `zetacode` | `@linxiraos/zeta` | Coding agent CLI; `serve` is the headless Host |
| `zeta` | `@linxiraos/zeta` | Local-first alias; bare launch stays standalone |
| `zetaide` | `@linxiraos/ide` | Terminal IDE (TermIDE, vendored Rust) |
| Zeta Terminal | `terminal/` | Terminal product line (Wave fork, TSP) |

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
paused workbench launcher and is not a product install target today.

</details>

## What 1.6.0 is for

1.6.0 is the **TSP quality pass**, not a second product line. The work is:

- finish the native surface's interaction details (focus, split/narrow layout,
  close/drag affordances) until it no longer needs special handling;
- keep the TUI default and the TSP opt-in during the transition;
- make the all-in-one Terminal bundle and its matching `zetacode` the boring,
  reproducible path on Linux and Windows;
- keep localization live in both directions, including slash help, tips and the
  Runtime pages.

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

## Upstream fork point

Zeta's product line forks at **OMP v19.3.0**. That release is the last complete
upstream tree Zeta integrates; v19.4 and later are not sync targets. The reason
is architectural: upstream's newer prompt engine, task-recursion policy and
Tern/Studio presentation surface would either replace or permanently sit in
front of the TSP host and TUI that Zeta maintains. Zeta keeps those layers and
does not promise API compatibility with later OMP releases.

Security, data-loss and provider/session compatibility fixes may still be
backported one PR at a time, with their tests, as recorded in
[`document/upstream-backports.md`](./document/upstream-backports.md). That is
not a reopening of whole-tree sync. The decision record is
[ADR-0108](./document/adr/0108-omp-19-3-product-fork.md).

## Built on

Four projects make Zeta possible, and we thank their authors and contributors.

| Project | Integrated source | What Zeta takes from it |
| --- | --- | --- |
| [OMP](https://github.com/can1357/oh-my-pi) (Zeta), MIT | `v19.3.0`, integrated as `a6548c0891` | the runtime tree: agent, tools, TUI, model catalog, wire protocol |
| [Wave Terminal](https://github.com/wavetermdev/waveterm), Apache-2.0 | snapshot `9f1c9670` (upstream `0.14.5`), policy in [`terminal/ZETA-FORK.md`](./terminal/ZETA-FORK.md) | **Zeta Terminal**: the terminal host, panes and the TSP surface renderer |
| [TermIDE](https://github.com/termide/termide), MIT | `0.49.0` | `zetaide` and the built-in editor pane |
| [Tern SDK](https://github.com/stencil-hq/tern-sdk) | `@stencil-hq/tern` `0.2.0` | TSP protocol definitions and the conformance/interop oracle; not a UI upstream |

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
