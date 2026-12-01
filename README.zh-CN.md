<p align="center">
  <img src="./assets/zeta-mark.svg" width="360" alt="Zeta">
</p>

<p align="center">
  <a href="https://github.com/Linxira-OS/linxira-zeta/releases"><img src="https://img.shields.io/badge/zeta-1.5.19-8B5CF6?style=flat-square" alt="Zeta 版本"></a>
  <img src="https://img.shields.io/badge/runtime-Bun-black?style=flat-square&logo=bun&logoColor=white" alt="运行时：Bun">
  <img src="https://img.shields.io/badge/language-TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="语言：TypeScript">
  <img src="https://img.shields.io/badge/native-Rust-dea584?style=flat-square&logo=rust&logoColor=white" alt="原生：Rust">
  <a href="https://github.com/Linxira-OS/linxira-zeta/actions"><img src="https://img.shields.io/github/actions/workflow/status/Linxira-OS/linxira-zeta/ci.yml?style=flat-square" alt="CI"></a>
  <a href="https://discord.gg/Tt4jpEb2xF"><img src="https://img.shields.io/badge/Discord-join-5865F2?style=flat-square&logo=discord&logoColor=white" alt="社区 Discord"></a>
</p>

[English](README.md) · **简体中文** · [社区 Discord](https://discord.gg/Tt4jpEb2xF)

Zeta 是**终端优先**的 agent 工作区：编码 Agent（`zetacode`）、终端 IDE
（`zetaide`）和 **Zeta Terminal**（`terminal/` 中的 Wave 分支）就是产品。
Work Studio 和 Electron 桌面壳已退出发布；`zetacode serve` 保留为面向会话、
远程客户端、Terminal 集成和少量高交互兜底页面（Team、Rooms、IM）的 headless 后端。

它是 **agent 开发环境（ADE）**，不是带聊天侧栏的 IDE：会话是工作单元，每个面板
都是 agent 可以使用的 surface。Linux 是首要平台，支持 Windows x64，不构建 macOS。
不存在 Rust 桌面 UI。

## 为什么是 Zeta

<p align="center">
  <img src="./assets/zeta-architecture.svg" alt="Zeta 架构：Terminal、zetacode 与 zetaide 共享一个 headless Host" width="920">
</p>

Zeta 与浏览器优先的 agent 工作区有四个刻意不同的选择：

| 选择 | 产品中的含义 |
| --- | --- |
| **TSP 是呈现层** | Agent 描述一棵带类型的 surface 树；Zeta Terminal 托管并原生绘制，离开 TSP 终端时回退纯文本。默认路径里没有 Web 渲染器。 |
| **一个 Host，多客户端** | `zetacode serve` 是机器级后端。CLI、TUI、ACP 客户端和 Zeta Terminal 连接同一会话与工具运行时，不再各自启动 agent。 |
| **终端就是工作区** | Zeta Terminal 组合 PTY、pane、TSP 页面和内嵌 Chromium。Agent 浏览器默认走该 Chromium 的 loopback CDP，而不是再开第二个浏览器进程。 |
| **IDE 与 Agent 是平级** | `zetaide` 是 Rust 终端 IDE，`zetacode` 是 Agent；两者都能独立使用，通过 Host 会合，而不是把 Agent 塞进 IDE 的聊天侧栏。 |

这些是产品边界，不是路线图承诺。运行时在 OMP `v19.3.0` 分叉；呈现层和 TSP host
归 Zeta 所有。

## 安装

### 应用

```sh
# 编码 Agent：zetacode，以及 local-first 的 `zeta` 别名
npm i -g @linxiraos/zeta

# 终端 IDE：zetaide
npm i -g @linxiraos/ide

# 验证
zetacode --version
zetaide --version
```

Bun 同样可用：

```sh
bun add -g @linxiraos/zeta @linxiraos/ide
```

`@linxiraos/editor` 是内置编辑器载荷，不是独立命令，由 `zetaide` 解析。Zeta
Terminal 从 `terminal/` 单独发布为 release 资产，不是 npm bin。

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

协议是由 Stencil 的 Tern SDK 定义的 **Tern Surface Protocol**：
[`stencil-hq/tern-sdk`](https://github.com/stencil-hq/tern-sdk)，npm 包名
[`@stencil-hq/tern`](https://www.npmjs.com/package/@stencil-hq/tern)。Zeta
Terminal 是独立的开源 TSP host 和 renderer；SDK 只作为互操作与一致性 oracle，
不是终端 UI。

## 运行

`zetacode serve` 是 headless Host：它拥有面向 CLI 客户端和 Zeta Terminal 的机器级
会话服务，不服务浏览器渲染器。后端模式**默认开启**：裸 `zetacode` 会连接可达的
Host，只有没有 Host 时才回退到本地进程；显式 `--backend` / `--attach` 仍然
fail closed。

Zeta Terminal 在 `terminal/` 用自己的工具链构建；发布资产是 Linux
AppImage/zip 和 Windows zip/exe；NixOS 只支持源码构建。Terminal 不是根 Bun
workspace 成员。

从源码 checkout：

```sh
bun install
bun run build:native
bun run dev
```

## 套件

| 命令 | 包 | 是什么 |
| --- | --- | --- |
| `zetacode` | `@linxiraos/zeta` | 编码 Agent CLI；`serve` 是 headless Host |
| `zeta` | `@linxiraos/zeta` | local-first 别名；裸启动保持 standalone |
| `zetaide` | `@linxiraos/ide` | 终端 IDE（TermIDE，vendored Rust） |
| Zeta Terminal | `terminal/` | 终端产品线（Wave 分支，TSP） |

每条命令都能独立启动并带自己的 `--help`。Zeta Terminal 是 TSP 呈现面；
headless Host 共享 CLI 的运行时和设置，把编码/编辑交给 `zetacode` 和 `zetaide`。

<details>
<summary><strong>npm 包地图</strong></summary>

| 包 | 作用 |
| --- | --- |
| `@linxiraos/zeta` | 编码 Agent；bin `zetacode`、`zeta` |
| `@linxiraos/ide` | `zetaide`；bin `zetaide` |
| `@linxiraos/editor` | 内置编辑器二进制载荷；无独立 bin |
| `@linxiraos/pi-agent-core` | Agent 循环、任务与会话编排 |
| `@linxiraos/pi-ai` | Provider 客户端与模型流 |
| `@linxiraos/pi-catalog` | 模型 catalog 与 provider 元数据 |
| `@linxiraos/pi-channels` | 频道与消息运行时 |
| `@linxiraos/pi-mnemopi` | 记忆服务；bin `mnemopi` |
| `@linxiraos/pi-natives` | Rust 原生 addon |
| `@linxiraos/zeta-schema` | 配置与工具 schema |
| `@linxiraos/zeta-compact` | 上下文压缩 |
| `@linxiraos/pi-stats` | 用量统计；bin `zeta-stats` |
| `@linxiraos/pi-tui` | 终端 UI 原语与渲染器 |
| `@linxiraos/pi-utils` | 路径、日志等共享工具 |
| `@linxiraos/pi-wire` | Wire 协议与 TSP 类型 |

公开包以上面的 workspace 版本线为准。`@linxiraos/main` 是暂停的工作台 launcher，
当前不是产品安装目标。

</details>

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

## 上游分叉点

Zeta 的产品线在 **OMP v19.3.0** 分叉。这个版本是 Zeta 集成的最后一棵完整上游树；
v19.4 及以后不是同步目标。原因是架构性的：上游后来的 prompt engine、任务递归策略
和 Tern/Studio 呈现面，会替换 Zeta 自有的 TSP host 与 TUI，或者永久挡在它们前面。
Zeta 保留这些层，不承诺与后续 OMP 版本 API 兼容。

安全、数据丢失和 provider/session 兼容性修复仍可以按单个 PR 回移，并带上上游测试，
记录在 [`document/upstream-backports.md`](./document/upstream-backports.md)。这不等于
重新开启整树同步。决策记录见
[ADR-0108](./document/adr/0108-omp-19-3-product-fork.md)。

## 构建于

四个项目让 Zeta 成为可能，感谢它们的作者和贡献者。

| 项目 | 集成来源 | Zeta 取用的部分 |
| --- | --- | --- |
| [OMP](https://github.com/can1357/oh-my-pi)（Zeta），MIT | `v19.3.0`，集成为 `a6548c0891` | 运行时树：agent、工具、TUI、模型 catalog、wire 协议 |
| [Wave Terminal](https://github.com/wavetermdev/waveterm)，Apache-2.0 | 快照 `9f1c9670`（上游 `0.14.5`），策略见 [`terminal/ZETA-FORK.md`](./terminal/ZETA-FORK.md) | **Zeta Terminal**：终端宿主、pane 与 TSP surface renderer |
| [TermIDE](https://github.com/termide/termide)，MIT | `0.49.0` | `zetaide` 和内置编辑器 pane |
| [Tern SDK](https://github.com/stencil-hq/tern-sdk) | `@stencil-hq/tern` `0.2.0` | TSP 协议定义与一致性/互操作 oracle；不是 UI 上游 |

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
