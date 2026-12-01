<p align="center">
  <img src="./assets/zeta-mark.svg" width="360" alt="Zeta">
</p>

<p align="center">
  <a href="https://github.com/Linxira-OS/linxira-zeta/releases"><img src="https://img.shields.io/badge/zeta-1.5.20-8B5CF6?style=flat-square" alt="Zeta version"></a>
  <img src="https://img.shields.io/badge/runtime-Bun-black?style=flat-square&logo=bun&logoColor=white" alt="Runtime: Bun">
  <img src="https://img.shields.io/badge/language-TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="Language: TypeScript">
  <img src="https://img.shields.io/badge/native-Rust-dea584?style=flat-square&logo=rust&logoColor=white" alt="Native: Rust">
  <a href="https://github.com/Linxira-OS/linxira-zeta/actions"><img src="https://img.shields.io/github/actions/workflow/status/Linxira-OS/linxira-zeta/ci.yml?style=flat-square" alt="CI"></a>
  <a href="https://discord.gg/Tt4jpEb2xF"><img src="https://img.shields.io/badge/Discord-join-5865F2?style=flat-square&logo=discord&logoColor=white" alt="Community Discord"></a>
</p>

**English** · [简体中文](./README.zh-CN.md) · [Community Discord](https://discord.gg/Tt4jpEb2xF)

Zeta is a **terminal-first** agent workspace: the coding agent (`zetacode`),
the terminal IDE (`zetaide`), and **Zeta Terminal** (the Wave fork in
`terminal/`) are the product. Work Studio and the Electron desktop shell are
retired from release; `zetacode serve` remains a headless backend for sessions,
remote clients, Terminal integration, and a slim set of high-interaction
fallback pages (Team, Rooms, IM).

It is an **agent development environment (ADE)**, not an IDE with a chat pane:
the session is the unit of work, and every panel is a surface the agent can
use. Linux is the primary platform; Windows x64 is supported; macOS is not
built. There is no Rust desktop UI.

## Why Zeta

<p align="center">
  <img src="./assets/zeta-architecture.svg" alt="Zeta architecture: Terminal, zetacode and zetaide share one headless Host" width="920">
</p>

Zeta is built around four choices that are deliberately different from a
browser-first agent workspace:

| Choice | What it means in the product |
| --- | --- |
| **TSP is the presentation layer** | The agent describes a typed surface tree; Zeta Terminal hosts it, draws it natively, and falls back to plain text outside a TSP terminal. There is no web renderer in the default path. |
| **One Host, many clients** | `zetacode serve` is a machine-wide backend. CLI, TUI, ACP clients and Zeta Terminal attach to the same session and tool runtime instead of starting separate agents. |
| **The terminal is the workspace** | Zeta Terminal combines PTYs, panes, a TSP page and an embedded Chromium. The agent browser defaults to that Chromium over loopback CDP, not a second browser process. |
| **The IDE and the agent are peers** | `zetaide` is a Rust terminal IDE; `zetacode` is the agent. Both stay usable on their own and meet through the Host instead of one being a chat pane inside the other. |

These are product boundaries, not roadmap claims. The runtime is forked at OMP
`v19.3.0`; the presentation layer and the TSP host are Zeta-owned.

## Install

### Applications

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
command and is resolved by `zetaide`. Zeta Terminal ships as a separate
release asset from `terminal/`, not as an npm bin.

Zeta's runtime is a downstream fork of OMP **v19.3.0** (MIT), the integrated baseline.
`zetaide` vendors [TermIDE](https://github.com/termide/termide) **0.49.0**.
Zeta Terminal is an Apache-2.0 fork of Wave Terminal and Zeta's **open-source
implementation of the TSP presentation host**; the upstream closed-source
Tern/Studio surface is a protocol reference, not a code upstream. Its fork
policy is in [`terminal/ZETA-FORK.md`](./terminal/ZETA-FORK.md).
Upstream copyright notices and licence texts remain in [`LICENSE`](./LICENSE)
and [`NOTICE`](./NOTICE); per-tree modification records are in
[`THIRD-PARTY-NOTICES.txt`](./THIRD-PARTY-NOTICES.txt).

The next product line is Zeta Terminal, built on the TSP surface. The browser
Work Studio and its desktop editions are archived and no longer built or
released (ADR-0100).

## TSP is the presentation surface

> 一个TSP协议已经能够在很多情况下做出非常完美的显示了。现有的很多webui的显示其实都没有使用TSP协议来得更轻巧快捷，会显得比较笨重在我们第一次使用webui，后面又转了其他家的webapp之后，我们严肃地发现，还是TSP协议能够发挥的事情更好

This is a standing product rule, recorded verbatim: a browser UI is not the
default answer, and adding one is not progress by itself. TSP stays the
lightweight presentation surface; `zetacode serve` stays the headless backend.

The protocol is the **Tern Surface Protocol** defined by Stencil's Tern SDK:
[`stencil-hq/tern-sdk`](https://github.com/stencil-hq/tern-sdk), published as
[`@stencil-hq/tern`](https://www.npmjs.com/package/@stencil-hq/tern). Zeta
Terminal is an independent open-source TSP host and renderer; the SDK is used
as the interoperability and conformance oracle, not as the terminal UI.

## Run

`zetacode serve` is the headless Host. It owns the machine-wide session
service for CLI clients and Zeta Terminal and does not serve a browser
renderer. Backend mode is **on by default**: a bare `zetacode` attaches to a
reachable Host and falls back to its own local process only when none is
running; explicit `--backend` / `--attach` fails closed.

Zeta Terminal is built from `terminal/` with its own toolchain. Release assets
are Linux AppImage/zip and Windows zip/exe; NixOS is source-build only. Terminal
is not a root Bun workspace member.

From a source checkout:

```sh
bun install
bun run build:native
bun run dev
```

## The suite

| Command         | Package           | What it is                                      |
| --------------- | ----------------- | ----------------------------------------------- |
| `zetacode`      | `@linxiraos/zeta` | Coding agent CLI; `serve` is the headless Host  |
| `zeta`          | `@linxiraos/zeta` | Local-first alias; bare launch stays standalone |
| `zetaide`       | `@linxiraos/ide`  | Terminal IDE (TermIDE, vendored Rust)           |
| Zeta Terminal   | `terminal/`       | Terminal product line (Wave fork, TSP)          |

Every command launches standalone with its own `--help`. Zeta Terminal is the
TSP presentation surface; the headless Host shares the CLI's runtime and
settings and hands coding/editing off to `zetacode` and `zetaide` instead of
re-implementing them.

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

## Coverage

Coverage is measured and reviewed, not gated by a threshold. The baseline
(2026-11-03), loaded-file caveat, and per-package metrics are in
[Repository and development](rep-docs/development.md#coverage); maintainer
policy is in [`.github/MAINTAINERS.md`](./.github/MAINTAINERS.md).

## Documentation

- [Product and platform](./rep-docs/product.md) — the suite, Zeta Terminal, the
  coding agent, ADE model, capabilities, and platform support.
- [Repository and development](./rep-docs/development.md) — layers, repository
  map, documentation trees, build/test commands, and coverage policy.
- [Ownership and attribution](./rep-docs/ownership.md) — maintenance roles,
  issue routing, upstream policy, per-component lineage, commercial surfaces,
  and licensing.
- [`docs/`](./docs/) — **runtime documentation** packaged with the product and
  served at `zeta://docs` for users, operators, and extension authors.
- [`document/`](./document/) — **internal engineering documentation**, never
  packaged: architecture, ADRs, roadmap, sync ledger, and release procedure.

## Contributing and security

Contribution rules, PR requirements, and AI-assisted contribution policy are in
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
Tern/Studio presentation surface would either replace or sit permanently in
front of the TSP host and TUI that Zeta maintains. Zeta keeps those layers and
does not promise API compatibility with later OMP releases.

Security, data-loss and provider/session compatibility fixes may still be
backported one PR at a time, with their tests, as recorded in
[`document/upstream-backports.md`](./document/upstream-backports.md). That is
not a reopening of whole-tree sync. The decision record is
[ADR-0108](./document/adr/0108-omp-19-3-product-fork.md).

## Built on

Three projects make Zeta possible, and we thank their authors and contributors.

| Project | Integrated source | What Zeta takes from it |
| --- | --- | --- |
| [OMP](https://github.com/can1357/oh-my-pi) (Zeta), MIT | `v19.3.0`, integrated as `a6548c0891` | the runtime tree: agent, tools, TUI, model catalog, wire protocol |
| [Wave Terminal](https://github.com/wavetermdev/waveterm), Apache-2.0 | snapshot `9f1c9670` (upstream `0.14.5`), policy in [`terminal/ZETA-FORK.md`](./terminal/ZETA-FORK.md) | **Zeta Terminal**: the terminal host, panes, and the TSP surface renderer |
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
  `crates/`, `sdk/`, `web-app/`, `desktop/`, `docs/`, `document/`, `scripts/`,
  and `rep-docs/`. `termide/` and `editor/` — vendored TermIDE — are **MIT**
  ([text](./termide/LICENSE)).

The root [`LICENSE`](./LICENSE) states the split and reproduces the MIT text
that governs everything outside `retired/zetawork/`. Derived and vendored
projects keep their own licences and are listed in
[`THIRD-PARTY-NOTICES.txt`](./THIRD-PARTY-NOTICES.txt). Zeta's copyright lines
mark Zeta's modifications and additions only; upstream notices and licence
texts remain in force for the upstream portions. The licence text is not
translated.

**English** · [简体中文](./README.zh-CN.md)
