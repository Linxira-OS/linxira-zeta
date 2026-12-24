<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/hero.en.dark.svg">
  <img src="./assets/readme/hero.en.light.svg" width="960" alt="Zeta: a terminal-first agent development environment where the session is the unit of work">
</picture>
</p>

<p align="center">
  <a href="https://github.com/Linxira-OS/linxira-zeta/releases"><img src="https://img.shields.io/badge/zeta-1.5.40-8B5CF6?style=flat-square" alt="Zeta 1.5.39"></a>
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

Zeta is a **terminal-first** agent development environment (ADE): the **session**,
not the open file, is the unit of work, and every panel is a surface the agent
can use. `zeta`/`zetacode` for the agent, `zetaide` for the terminal IDE,
**Zeta Terminal** for the workspace host. The runtime is forked at OMP **v19.3.0**
and maintained here ([ADR-0108](./document/adr/0108-omp-19-3-product-fork.md)).

## What makes it different

- **The session is the unit of work.** Context, tools, subagents and
  verification travel together; the editor, terminal panes and file manager are
  where the agent observes and changes the world.
- **One session, several surfaces.** With the optional host running,
  `zetacode` (TUI), Zeta Terminal and the scoped web pages can share the same
  session. A single local agent needs no host.
- **Several agents, one problem.** Team and Vibe give workers explicit task
  contracts and durable roles rather than a management hierarchy: the main
  session is the session root and integration point, not a hidden manager.

## Quick start

```sh
npm i -g @linxiraos/zeta   # zeta + zetacode
npm i -g @linxiraos/ide    # zetaide
```

- **`zeta`** — standalone agent: session, tools and Team in one process. It
  never starts a host, never opens an IM listener and never binds 2FA.
- **`zetacode`** — the agent CLI/TUI: run it locally, attach to a running host,
  or start one with `zetacode serve` for shared/resident sessions, IM and 2FA
  ([ADR-0139](./document/adr/0139-standalone-first-serve-optional.md)).

Zeta Terminal ships as a release asset from [`terminal/`](./terminal), not as an
npm bin. Linux is the primary platform; Windows x64 is supported; macOS is not
built.

**Full product matrix, status and platform support →
[`rep-docs/product.md`](./rep-docs/product.md).**

## Documentation

- [`docs/`](./docs/) — runtime documentation shipped with the product and served
  at `zeta://docs`.
- [`document/`](./document/) — internal engineering documentation, never
  packaged: architecture, ADRs, roadmap and release procedure.
- [`rep-docs/`](./rep-docs/) — [product and platform](./rep-docs/product.md),
  [repository and development](./rep-docs/development.md) and
  [ownership and attribution](./rep-docs/ownership.md).

## Coverage

Coverage is measured and reviewed, not gated by a threshold. The 2026-11-03
baseline, the loaded-file caveat, per-package metrics and the policy are in
[Repository and development](./rep-docs/development.md#coverage) and
[`.github/MAINTAINERS.md`](./.github/MAINTAINERS.md).

## Contributing and security

Contribution rules, PR requirements and AI-assisted contribution policy are in
[`CONTRIBUTING.md`](./CONTRIBUTING.md) ([简体中文](./CONTRIBUTING.zh-CN.md)).
Report vulnerabilities through the private advisory described in
[`.github/SECURITY.md`](./.github/SECURITY.md)
([简体中文](./.github/SECURITY.zh-CN.md)), never a public issue or pull request.
Questions and ideas belong in
[GitHub Discussions](https://github.com/Linxira-OS/linxira-zeta/discussions);
bugs and regressions in [Issues](https://github.com/Linxira-OS/linxira-zeta/issues).

## License

`retired/zetawork/` — the historical Rust workbench — is **AGPL-3.0-only**
([text](./retired/zetawork/LICENSE)). Everything outside it is **MIT**,
including `packages/`, `crates/`, `sdk/`, `docs/`, `document/`, `scripts/` and
`rep-docs/`; `termide/` and `editor/` are **MIT**
([text](./termide/LICENSE)). The root [`LICENSE`](./LICENSE) states the split;
derived and vendored projects keep their own licences, listed in
[`THIRD-PARTY-NOTICES.txt`](./THIRD-PARTY-NOTICES.txt). The licence text is not
translated.

**English** · [简体中文](./README.zh-CN.md)
