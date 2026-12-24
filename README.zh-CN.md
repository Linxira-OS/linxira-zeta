<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/hero.zh.dark.svg">
  <img src="./assets/readme/hero.zh.light.svg" width="960" alt="Zeta：终端优先的 agent 开发环境，会话是工作单元">
</picture>
</p>

<p align="center">
  <a href="https://github.com/Linxira-OS/linxira-zeta/releases"><img src="https://img.shields.io/badge/zeta-1.5.39-8B5CF6?style=flat-square" alt="Zeta 1.5.39"></a>
  <a href="https://github.com/Linxira-OS/linxira-zeta/actions"><img src="https://img.shields.io/github/actions/workflow/status/Linxira-OS/linxira-zeta/ci.yml?style=flat-square" alt="CI"></a>
  <img src="https://img.shields.io/badge/runtime-Bun-black?style=flat-square&logo=bun&logoColor=white" alt="运行时：Bun">
  <img src="https://img.shields.io/badge/language-TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="语言：TypeScript">
  <img src="https://img.shields.io/badge/native-Rust-dea584?style=flat-square&logo=rust&logoColor=white" alt="原生：Rust">
  <img src="https://img.shields.io/badge/Terminal-Apache--2.0-8B5CF6?style=flat-square" alt="Zeta Terminal：Apache-2.0">
  <a href="https://discord.gg/Tt4jpEb2xF"><img src="https://img.shields.io/badge/Discord-join-5865F2?style=flat-square&logo=discord&logoColor=white" alt="社区 Discord"></a>
  <a href="https://github.com/Linxira-OS/linxira-zeta/discussions"><img src="https://img.shields.io/badge/GitHub-Discussions-181717?style=flat-square&logo=github" alt="GitHub Discussions"></a>
</p>

<p align="center">
  <a href="./README.md">English</a> · <strong>简体中文</strong> · <a href="https://discord.gg/Tt4jpEb2xF">社区 Discord</a> · <a href="https://github.com/Linxira-OS/linxira-zeta/discussions">GitHub Discussions</a>
</p>

Zeta 是**终端优先**的 **agent 开发环境（ADE）**：工作单元是**会话**，不是打开的文件；
每个面板都是 agent 可以使用的 surface。`zeta`/`zetacode` 是 agent，`zetaide` 是
终端 IDE，**Zeta Terminal** 是工作区宿主。运行时 fork 自 OMP **v19.3.0**
（[ADR-0108](./document/adr/0108-omp-19-3-product-fork.md)）。

## 有什么不同

- **会话是工作单元。** 上下文、工具、子 agent 和验证一起走；编辑器、终端面板和
  文件管理器是 agent 观察并改变世界的地方。
- **一个会话，多个 surface。** 启动可选 Host 后，`zetacode`（TUI）、Zeta Terminal
  与范围受控的 Web 页面可以共享同一个会话。单个本地 agent 不需要 Host。
- **多个 agent，同一个问题。** Team 与 Vibe 给 worker 明确的任务契约和持久角色，
  而不是一套管理层级：main 会话是会话根、生命周期锚点和集成点，不是隐藏的管理者。

## 快速开始

```sh
npm i -g @linxiraos/zeta   # zeta + zetacode
npm i -g @linxiraos/ide    # zetaide
```

- **`zeta`** —— standalone agent：会话、工具与 Team 在同一个进程里。它绝不启动
  Host，绝不打开 IM listener，也不绑定 2FA。
- **`zetacode`** —— agent CLI/TUI：可本地运行，可 attach 到正在运行的 Host，也可
  用 `zetacode serve` 启动一个 Host，用于共享/常驻会话、IM 和 2FA
  （[ADR-0139](./document/adr/0139-standalone-first-serve-optional.md)）。

Zeta Terminal 从 [`terminal/`](./terminal) 以 release 资产发布，不是 npm bin。
Linux 是首要平台；支持 Windows x64；不构建 macOS。

**完整产品矩阵、状态与平台支持 →
[`rep-docs/product.zh-CN.md`](./rep-docs/product.zh-CN.md)。**

## 文档

- [`docs/`](./docs/) —— 随产品打包、通过 `zeta://docs` 提供的运行时文档。
- [`document/`](./document/) —— 内部工程文档，永不打包：架构、ADR、路线图和发布
  流程。
- [`rep-docs/`](./rep-docs/) —— [产品与平台](./rep-docs/product.zh-CN.md)、
  [仓库与开发](./rep-docs/development.zh-CN.md)与
  [归属与署名](./rep-docs/ownership.zh-CN.md)。

## 覆盖率

覆盖率会被测量和审查，但不设阈值门禁。2026-11-03 基线、loaded-file 注意事项、
逐包指标与政策见[仓库与开发](./rep-docs/development.zh-CN.md#覆盖率)和
[`.github/MAINTAINERS.md`](./.github/MAINTAINERS.md)。

## 贡献与安全

贡献规则、PR 要求和 AI 辅助贡献政策见
[`CONTRIBUTING.md`](./CONTRIBUTING.md)（[简体中文](./CONTRIBUTING.zh-CN.md)）。
漏洞请通过 [`.github/SECURITY.md`](./.github/SECURITY.md)
（[简体中文](./.github/SECURITY.zh-CN.md)）描述的私有 advisory 报告，绝不使用
公开 issue 或 pull request。问题与想法请走
[GitHub Discussions](https://github.com/Linxira-OS/linxira-zeta/discussions)；
bug 和回归请走 [Issues](https://github.com/Linxira-OS/linxira-zeta/issues)。

## 许可证

`retired/zetawork/` —— 历史 Rust 工作台 —— 是 **AGPL-3.0-only**
（[全文](./retired/zetawork/LICENSE)）。它之外全部是 **MIT**，包括 `packages/`、
`crates/`、`sdk/`、`docs/`、`document/`、`scripts/` 和 `rep-docs/`；`termide/`
与 `editor/` 是 **MIT**（[全文](./termide/LICENSE)）。根 [`LICENSE`](./LICENSE)
说明许可分界；派生和 vendored 项目保留自己的许可证，列在
[`THIRD-PARTY-NOTICES.txt`](./THIRD-PARTY-NOTICES.txt)。许可证文本不作翻译。

**简体中文** · [English](./README.md)
