<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/hero.en.dark.svg">
  <img src="./assets/readme/hero.en.light.svg" width="960" alt="Zeta: a terminal-first agent workspace with zetacode, zetaide and Zeta Terminal">
</picture>
</p>

<p align="center">
  <a href="https://github.com/Linxira-OS/linxira-zeta/releases"><img src="https://img.shields.io/badge/zeta-1.5.24-8B5CF6?style=flat-square" alt="Zeta 1.5.23"></a>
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

Zeta is a **terminal-first** agent workspace. The coding agent
([`zetacode`](./packages/coding-agent)), the terminal IDE
([`zetaide`](./termide)) and **Zeta Terminal** ([`terminal/`](./terminal)) are
the product. The older Work Studio and the shell under `desktop/` are retired from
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

`zetacode` opens Agent directly and `zetaide` opens the IDE directly. The
planned IDE sidebar connects to Zeta Code over ACP. Cross-entry page access
uses the same workspace context ([ADR-0117](./document/adr/0117-agent-and-ide-entry-points.md)).

## Status, honestly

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
[**Linxira-OS/TSP-sdk**](https://github.com/Linxira-OS/TSP-sdk) — MIT, with
Rust (`tsp-sdk`), Python (`tsp-sdk`), Go (`github.com/Linxira-OS/TSP-sdk/go/tsp`)
and TypeScript (`@linxiraos/tsp`) libraries. Zeta Terminal is its first host.

The SDK tracks the open **Tern Surface Protocol** wire format. Upstream
([`stencil-hq/tern-sdk`](https://github.com/stencil-hq/tern-sdk)) is the
specification and conformance oracle, not the code we ship as the UI. Zeta
targets **Zeta Terminal** as the product host; matching the upstream
closed-source Tern app's private rendering, layout or extensions is explicitly
not a requirement ([ADR-0116](./document/adr/0116-tsp-zeta-host-not-tern-parity.md)).
SDK updates are infrequent; we periodically sync selected upstream protocol and
feature changes and maintain Zeta's own additions in the same repository. A
program describes its UI once; a TSP host draws it natively, and the same
program falls back to plain text elsewhere.

## Why this shape

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/architecture.en.dark.svg">
  <img src="./assets/readme/architecture.en.light.svg" width="960" alt="Zeta architecture: Terminal, zetacode and zetaide share one headless Host">
</picture>
</p>

Five choices are deliberate:

| Choice | What it means in the product |
| --- | --- |
| **TSP is the presentation layer** | The agent describes a typed surface tree; Zeta Terminal hosts it and draws it natively. Outside a TSP terminal the same program falls back to plain text. There is no web renderer in the default path. |
| **One Host, many clients** | `zetacode serve` is a machine-wide backend. CLI, TUI, ACP clients and Zeta Terminal attach to the same session and tool runtime instead of starting separate agents. |
| **The terminal is the workspace** | Zeta Terminal combines PTYs, panes, a TSP page and an embedded Chromium. The agent browser defaults to that Chromium over loopback CDP, not a second browser process. |
| **Direct Agent and IDE entry points** | `zetacode` opens the primary Agent surface and `zetaide` opens IDE. The roadmap adds IDE editing and document viewing to Agent, and a Zeta Code ACP sidebar with access to Git and Agent Hub in IDE. [ADR-0117](./document/adr/0117-agent-and-ide-entry-points.md) |
| **TUI first while TSP matures** | The native surface is opt-in until it is as boring as the TUI. This is a product quality decision, not an admission that TSP is the wrong direction. |

The runtime is forked at OMP **v19.3.0**. Zeta owns the presentation layer and TSP host.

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
  <img src="./assets/readme/collaboration.en.light.svg" width="960" alt="Collaboration: one user, Super/Repo/Main rooms, main agents and residents, one-repo Team, and IM bindings.">
</picture>
</p>

- **Rooms** are durable, ordered logs. The host assigns `seq` and `sentAt`;
  messages do not auto-forward between rooms. Super rooms federate main agents
  across repositories, repo rooms stay inside one repository, and main rooms
  hold one main agent plus explicitly promoted residents.
- **Team** is the single-repository `Lead + direct teammates` shape; teammates
  are continuable subagents. The active Team hub reads the Team and mains room
  projections, showing workers, lifecycle and ordered history. Fan-out stays in
  `task`/`workpool`; a room only chooses recipients and order.
- **IM** binds a platform chat to a session through an Agent Profile and target.
  Bindings are `answer`, `mention` or `observe`; sharing a session across
  entries is explicit, and the conversation picker uses names, not internal IDs.
  Platform credentials are write-only. The TUI exposes Settings → Runtime → IM
  runtime and Identity & devices; the small HTML fallback pages are
  scope-controlled support surfaces, not a return of Work Studio.

Home-repository instructions and tracking always outrank room text. External
messages are evidence, not authority; one repository's tracking, taste or memory
is never injected into another. The full contracts are in
[`docs/rooms.md`](./docs/rooms.md), [`docs/team.md`](./docs/team.md) and
[`docs/im-runtime-ui.md`](./docs/im-runtime-ui.md).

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
