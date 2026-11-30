<p align="center">
  <img src="./assets/zeta-mark.svg" width="360" alt="Zeta">
</p>

<p align="center">
  <a href="https://github.com/Linxira-OS/linxira-zeta/releases"><img src="https://img.shields.io/badge/zeta-1.5.19-8B5CF6?style=flat-square" alt="Zeta 版本"></a>
  <img src="https://img.shields.io/badge/runtime-Bun-black?style=flat-square&logo=bun&logoColor=white" alt="运行时：Bun">
  <img src="https://img.shields.io/badge/language-TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="语言：TypeScript">
  <img src="https://img.shields.io/badge/native-Rust-dea584?style=flat-square&logo=rust&logoColor=white" alt="原生：Rust">
  <a href="https://github.com/Linxira-OS/linxira-zeta/actions"><img src="https://img.shields.io/github/actions/workflow/status/Linxira-OS/linxira-zeta/ci.yml?style=flat-square" alt="CI"></a>
</p>

[English](README.md) · **简体中文**

Zeta 是**终端优先**的 agent 工作区：编码 Agent（`zetacode`）、终端 IDE
（`zetaide`）和 **Zeta Terminal**（`terminal/` 中的 Wave 分支）就是产品。
Work Studio 和 Electron 桌面壳已退出发布；`zetacode serve` 保留为面向会话、
远程客户端、Terminal 集成和少量高交互兜底页面（Team、Rooms、IM）的 headless 后端。

它是 **agent 开发环境（ADE）**，不是带聊天侧栏的 IDE：会话是工作单元，每个面板
都是 agent 可以使用的 surface。Linux 是首要平台，支持 Windows x64，不构建 macOS。
不存在 Rust 桌面 UI。

Zeta 运行时是 OMP **v19.3.0**（MIT）的下游分支。`zetaide` vendored
[TermIDE](https://github.com/termide/termide) **0.49.0**。Zeta Terminal 是 Wave
Terminal 的 Apache-2.0 分支，也是 Zeta 对 TSP 呈现协议的**开源实现**；上游闭源
Tern/Studio 面是协议参考，不是代码上游。分支策略见
[`terminal/ZETA-FORK.md`](./terminal/ZETA-FORK.md)。上游版权声明和许可证文本保留在
[`LICENSE`](./LICENSE) 与 [`NOTICE`](./NOTICE)；逐树修改记录在
[`THIRD-PARTY-NOTICES.txt`](./THIRD-PARTY-NOTICES.txt)。

## TSP 是呈现层

> 一个 TSP 协议已经能够在很多情况下做出非常完美的显示。现有很多 WebUI 的显示
> 其实都没有使用 TSP 协议来得更轻巧快捷，会显得比较笨重。我们第一次使用 WebUI、
> 后面又转了其他家的 WebApp 之后，严肃地发现，还是 TSP 协议能够发挥得更好。

这是记录在案的产品规则：浏览器 UI 不是默认答案，新增浏览器 UI 本身不是进步。
TSP 保持轻量呈现层；`zetacode serve` 保持 headless 后端。

## 快速开始

推荐终端路径（Node 18+ 或 Bun）：

```sh
npm i -g @linxiraos/zeta      # 或：bun add -g @linxiraos/zeta
zetacode                      # 交互式终端 agent
```

`zetacode serve` 是 headless 后端：它拥有面向 CLI 客户端和 Zeta Terminal 的
机器级会话服务，不服务浏览器渲染器。后端模式**默认开启**：裸 `zetacode` 会连接
可达的后端，只有没有后端时才回退到本地进程；显式 `--backend` / `--attach`
仍然 fail closed。终端 IDE 单独安装：

```sh
npm i -g @linxiraos/ide       # zetaide — 终端 IDE
```

编辑器是工作台面板，不是独立工具：`@linxiraos/editor` 是保留包名，目前不发布
载荷。Zeta Terminal 在 `terminal/` 用自己的工具链构建和发布；NixOS 只支持源码
构建（flake 尽力而为，不属于发布门禁）；Linux 发布 AppImage/deb/rpm/pacman。
它不是根 Bun workspace 成员。

从源码 checkout：

```sh
bun install
bun run build:native
bun run dev
```

## 套件

| 命令 | 包 | 是什么 |
| --- | --- | --- |
| `zetacode` | `@linxiraos/zeta` | 编码 Agent CLI；`serve` 是 headless 后端 |
| `zeta` | `@linxiraos/zeta` | local-first 别名；裸启动保持 standalone |
| `zetaide` | `@linxiraos/ide` | 终端 IDE（TermIDE，vendored Rust） |
| Zeta Terminal | `terminal/` | 终端产品线（Wave 分支，TSP） |

每条命令都能独立启动并带自己的 `--help`。Zeta Terminal 是 TSP 呈现面；
headless 后端共享 CLI 的运行时和设置，把编码/编辑交给 `zetacode` 和 `zetaide`，
不重新实现它们。暂停的 `zetawork` bin 仍在 `@linxiraos/main` 中；不随它发布
Rust GUI。`zeta` 是 local-first 编码 Agent 别名，不是旧工作台。

## 覆盖

覆盖率会被测量和审查，但不设阈值门禁。基线（2026-11-03）、loaded-file
注意事项和逐包指标见
[仓库与开发](rep-docs/development.zh-CN.md#coverage)；维护者政策见
[`.github/MAINTAINERS.md`](./.github/MAINTAINERS.md)。

## 文档

- [产品与平台](./rep-docs/product.zh-CN.md) — 套件、Zeta Terminal、编码 Agent、
  ADE 模型、能力与平台支持。
- [仓库与开发](./rep-docs/development.zh-CN.md) — 分层、仓库地图、文档树、
  构建/测试命令与覆盖率政策。
- [归属与署名](./rep-docs/ownership.zh-CN.md) — 维护角色、issue 路由、上游政策、
  逐组件谱系、商业面与许可。
- [`docs/`](./docs/) — **随产品打包的运行时文档**，通过 `zeta://docs` 提供给用户、
  运维和扩展作者。
- [`document/`](./document/) — **内部工程文档**，永不打包：架构、ADR、路线图、
  同步台账和发布流程。

## 贡献与安全

贡献规则、PR 要求和 AI 辅助贡献政策见
[`CONTRIBUTING.md`](./CONTRIBUTING.md)（[简体中文](./CONTRIBUTING.zh-CN.md)）。
漏洞请通过 [`.github/SECURITY.md`](./.github/SECURITY.md)
（[简体中文](./.github/SECURITY.zh-CN.md)）描述的私有 advisory 报告，绝不使用
公开 issue 或 pull request。advisory 表单：
<https://github.com/Linxira-OS/linxira-zeta/security/advisories/new>。

## 构建于

三个项目让 Zeta 成为可能，感谢它们的作者和贡献者。

| 项目 | 集成来源 | Zeta 取用的部分 |
| --- | --- | --- |
| [OMP](https://github.com/can1357/oh-my-pi)（Zeta），MIT | `v19.3.0` | 运行时树：agent、工具、TUI、模型 catalog、wire 协议 |
| [Wave Terminal](https://github.com/wavetermdev/waveterm)，Apache-2.0 | 快照 `9f1c9670`（上游 `0.14.5`），策略见 [`terminal/ZETA-FORK.md`](./terminal/ZETA-FORK.md) | **Zeta Terminal**：终端宿主、pane 与 TSP surface renderer |
| [TermIDE](https://github.com/termide/termide)，MIT | `0.49.0` | `zetaide` 和内置编辑器 pane |

更多上游影响了早期工作并继续署名：
[Pi](https://github.com/earendil-works/pi) / [Pi Web](https://github.com/agegr/pi-web)
作为语义移植来源，[OMP Web](https://github.com/17380936778/omp-web) 是冻结
`retired/web-ui/` 快照的来源，[OMP Studio](https://github.com/the-snowpear/omp-studio)
`v0.2.4` 是归档 `web-app/` 渲染器的来源。这些是谱系和许可证参考，不是当前产品输入。
逐树台账和完整 fork 声明在 [`THIRD-PARTY-NOTICES.txt`](./THIRD-PARTY-NOTICES.txt)。

## 许可证

Zeta 按路径分成两种许可证：

- `retired/zetawork/` — 历史 Rust 工作台 — 是 **AGPL-3.0-only**
  （[全文](./retired/zetawork/LICENSE)）。
- `retired/zetawork/` 之外全部是 **MIT**，包括 `packages/`、`crates/`、`sdk/`、
  `retired/web-app/`、`desktop/`、`docs/`、`document/`、`scripts/` 和 `rep-docs/`。
  `termide/` 和 `editor/` — vendored TermIDE — 是 **MIT**
  （[全文](./termide/LICENSE)）。

根 [`LICENSE`](./LICENSE) 说明许可分界，并复述管辖 `retired/zetawork/` 之外全部
代码的 MIT 文本。派生和 vendored 项目保留自己的许可证，列在
[`THIRD-PARTY-NOTICES.txt`](./THIRD-PARTY-NOTICES.txt)。Zeta 的版权行只标注
Zeta 的修改和新增；上游声明和许可证文本对上游部分继续有效。许可证文本不作翻译。

**简体中文** · [English](README.md)
