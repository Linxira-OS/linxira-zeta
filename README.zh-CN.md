<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/hero.zh.dark.svg">
  <img src="./assets/readme/hero.zh.light.svg" width="960" alt="Zeta：终端优先的 agent 工作区，包含 zetacode、zetaide 与 Zeta Terminal">
</picture>
</p>

<p align="center">
  <a href="https://github.com/Linxira-OS/linxira-zeta/releases"><img src="https://img.shields.io/badge/zeta-1.5.x-8B5CF6?style=flat-square" alt="Zeta 1.5.x"></a>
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

Zeta 是**终端优先**的 agent 工作区。 编码 Agent
（[`zetacode`](./packages/coding-agent)）、终端 IDE（[`zetaide`](./termide)）和
**Zeta Terminal**（[`terminal/`](./terminal)）就是产品。Agent 有两种一等形态：
**`zeta` standalone**（单进程内包含 session、工具与 Team；不启动 Host，不监听
IM，也不开放 2FA 端口）和 **`zetacode`**（CLI/TUI，可本地运行、attach 到长期
Host，或启动 Host）。`zetacode serve` 是**可选**的机器级 Host，负责共享/常驻
会话、IM 入口、2FA 和少量高交互兜底页面（Team、Rooms、IM），不是单个本地
Agent 的前置条件（[ADR-0139](./document/adr/0139-standalone-first-serve-optional.md)）。

旧 Work Studio 和 `desktop/` 下的客户端已 **RETIRED**、退出发布
（[ADR-0100](./document/adr/0100-terminal-product-line-work-studio-retirement.md)）。

它是 **agent 开发环境（ADE）**，不是带聊天侧栏的 IDE：会话是工作单元，每个面板
都是 agent 可以使用的 surface。Linux 是首要平台；支持 Windows x64；不构建 macOS。
不存在 Rust 桌面 UI。

## 产品状态一览

| 状态 | 产品面 |
| --- | --- |
| **OFFICIAL/IMPLEMENTED** | `zeta`（单进程本地 Agent）、`zetacode`（CLI/TUI、one-shot、ACP、可选 `serve` Host）、`zetaide`、Zeta Terminal（Linux/Windows；1.5.25 起 MyGo host）、Vibe 模式（`/vibe`） |
| **OFFICIAL/PARTIAL** | Team 模式（`/team`）、Personal Harness、原生 TSP surface（可选；TUI 仍是默认） |
| **PLANNED** | 1.6.0 TSP 打磨；TIM adapter。WeCom 与 QQ 处于 owner-paused，未发布 |
| **RETIRED** | Work Studio、Electron 桌面壳、Rust 桌面/工作台（`@linxiraos/main` 不是安装目标） |

**OFFICIAL/PARTIAL 仍是官方产品面，不是原型。** **PLANNED** 表示尚未发布；
**RETIRED** 表示已按决策归档、不是产品。当前安装线是 **1.5.x**；1.6.0 由 owner
决定发布时机。Team Hub 是 TUI `/team hub` 加 headless 文本投影，不是已
退役的 Work Studio Team 页。TSP SDK **只按 Git 仓库消费**（不发
npm/crates.io/PyPI/Go proxy）；**上游功能同步已 PAUSED**，直到 owner 在 1.6.0
TSP 质量过关后重新开启。权威状态表、缺失项与 ADR 链接见
[产品与平台](./rep-docs/product.zh-CN.md#产品状态)。

### Agent 进程形态

这些是权威形态，不是发布阶段；全部都是有效产品。Team 始终在 Agent 进程内运行，
即使该进程由 `serve` 托管。

| 形态 | 进程 | 会话 / Team | IM 与 2FA |
| --- | --- | --- | --- |
| **`zeta` standalone** | 单个 `zeta` 进程 | 本地 / 本地 | 无；绝不监听 IM 或开放 2FA |
| **`zetacode` 本地** | 单个 `zetacode` 进程 | 本地 / 本地 | 无；绝不监听 IM 或开放 2FA |
| **`zetacode` attach** | TUI 客户端 + `serve` host | host 持有 / host 内的 Agent runtime | 由 `serve` 持有 |
| **`zetacode serve`** | 单个机器级 host | host 会话 / host 内的 Agent runtime | 由 `serve` 持有 |

**每个外部 IM 账号只有一个 owner。** 只有 `serve` 加载 channel adapter。单独的
`zeta`/`zetacode` 进程绝不打开 IM listener；多个本地 Agent 需要同一账号时，必须
向唯一的 `serve` 注册显式 session target。**2FA 是 host 状态**，不是本地状态。
单个本地 Agent 不会隐式启动 Host；只有需要共享会话、IM 或 2FA 时才启动
`serve`（[ADR-0139](./document/adr/0139-standalone-first-serve-optional.md)）。
在本地注册端点落地前，唯一安全的多 Agent IM 形态是一个 `serve` owner；
standalone Agent 保持不监听 IM。

### 当前发布线

三个产品线独立发布。Zeta Code 的补丁不会 bump IDE 或 Terminal，组件发布也
不会 bump Zeta Code。

| 产品 | 当前版本 |
| --- | --- |
| **Zeta Code** | [![Zeta Code](https://img.shields.io/npm/v/@linxiraos/zeta?label=Zeta%20Code&color=8B5CF6)](https://www.npmjs.com/package/@linxiraos/zeta) |
| **IDE** | [![IDE](https://img.shields.io/npm/v/@linxiraos/ide?label=IDE&color=8B5CF6)](https://www.npmjs.com/package/@linxiraos/ide) |
| **Zeta Terminal** | [![Terminal](https://img.shields.io/github/v/release/Linxira-OS/linxira-zeta?label=Terminal&filter=zeta-terminal-v*&color=8B5CF6)](https://github.com/Linxira-OS/linxira-zeta/releases?q=zeta-terminal-v) |

Terminal 压缩包大小显示在对应 release 资产中，不在 README 重复维护。

<details>
<summary><strong>Zeta Code 运行时包版本</strong></summary>

这些包与 Zeta Code 线同步发布：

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

## 你会得到什么

| Surface | 是什么 | 从哪开始 |
| --- | --- | --- |
| **`zeta`** | 单进程本地 Agent：session、工具与 Team；不启动 `serve`，不监听 IM、不开放 2FA。 | `npm i -g @linxiraos/zeta` |
| **`zetacode`** | Agent CLI 与 TUI、一次性运行、ACP；可本地运行，也可 attach 到可选 Host（`serve`）。 | `npm i -g @linxiraos/zeta` |
| **`zetaide`** | Rust 终端 IDE（vendored TermIDE）：文件、搜索、git diff、编辑器、面板。 | `npm i -g @linxiraos/ide` |
| **Zeta Terminal** | 终端产品线：pane、PTY、MyGo host、托管浏览器窗口，以及开源的 TSP 呈现 host。 | [Terminal 发布页](https://github.com/Linxira-OS/linxira-zeta/releases) |

`zeta` 启动完整的 standalone Agent；`zetacode` 以本地或 attach 模式启动 Agent，
`zetaide` 直达 IDE。计划中的 IDE 侧栏通过 ACP 连接 Zeta Code，跨入口打开页面时
沿用同一工作区上下文（[ADR-0117](./document/adr/0117-agent-and-ide-entry-points.md)）。

## 当前状态，如实说

权威产品标签见[产品状态一览](#产品状态一览)和
[产品与平台](./rep-docs/product.zh-CN.md#产品状态)。

**1.5.x 是当前可安装的产品线。1.6.0 正在准备中**，由 owner 决定发布时机：
TSP 这一轮打磨签字之后才发，不按日期发。仅合并代码不会自动产生 release。

**TSP 已经可用，但仍在打磨。** 因此 Zeta Terminal 默认用 **TUI** 启动
`zetacode`；原生 TSP surface 需要显式开启：把 `agent:renderer` 设为 `tsp`
（Settings → Terminal，或配置文件），然后打开新 pane。已有 pane 保持启动时的
renderer。四个真实用户每天都在用，他们发现的边界情况就是 1.6.0 的打磨清单。

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/status.zh.dark.svg">
  <img src="./assets/readme/status.zh.light.svg" width="960" alt="TSP 状态矩阵：对话、选择器、设置、Git/slash/对话框、主题与窗口控件可用；默认仍是 TUI。">
</picture>
</p>

简而言之：TSP 已覆盖对话与分组工具工作、模型/会话/恢复选择器、设置与
Runtime（含 IM 与 Two-Factor）、Git、slash、对话框、TSP 调色板以及拖动/关闭
控件。剩下的是打磨：窄屏与分屏、部分焦点与 native-only 快捷键路径，以及日常
使用中发现的边界情况。TUI 仍是安全默认。

## TSP SDK

协议由我们自己的 SDK 实现：
[**Linxira-OS/TSP-sdk**](https://github.com/Linxira-OS/TSP-sdk/blob/main/README.md) — MIT，提供 Rust
（`tsp-sdk`）、Python（`tsp-sdk`）、Go（`github.com/Linxira-OS/TSP-sdk/go/tsp`）
与 TypeScript（`@linxiraos/tsp`）库。Zeta Terminal 是它的第一个 host。
SDK **只按 Git 仓库消费**：不发 npm、crates.io、PyPI 或 Go module proxy；
这些包名是本地标识，不是 registry 承诺。

SDK 的线格式与开放的 **Terminal Surface Protocol** 兼容。上游
[`stencil-hq/tern-sdk`](https://github.com/stencil-hq/tern-sdk) 提供规范和一致性参考。
产品宿主是 Zeta Terminal，验收覆盖自有宿主及开放 SDK/线协议互操作。闭源 Tern 的私有
渲染、布局及扩展已退出验收范围，见 [ADR-0116](./document/adr/0116-tsp-zeta-host-not-tern-parity.md)
与 [ADR-0109](./document/adr/0109-tsp-editor-sdk-boundary.md)。
该分支基于 `@stencil-hq/tern` 0.2.0。**上游功能同步已 PAUSED**，直到 owner 在
1.6.0 TSP 质量过关后重新开启；现在不移植 `inline`/`inPlace`。只有安全、数据丢失
或协议正确性修复可按个案申请并获批。Zeta 自己的 TSP 打磨是另一条线，仍在同一
仓库继续。程序描述一次 UI，TSP 宿主负责呈现，普通终端显示文本界面。

## 为什么是这个形状

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/architecture.zh.dark.svg">
  <img src="./assets/readme/architecture.zh.light.svg" width="960" alt="Zeta 架构：standalone zeta/zetacode、可选 serve Host、Zeta Terminal 与 zetaide">
</picture>
</p>

五个刻意选择：

| 选择 | 产品中的含义 |
| --- | --- |
| **TSP 是呈现层** | Agent 描述一棵带类型的 surface 树；Zeta Terminal 托管并原生绘制。离开 TSP 终端时，同一个程序回退纯文本。默认路径里没有 Web 渲染器。 |
| **Standalone 优先，Host 可选** | `zeta` 是完整的单进程 Agent。`zetacode serve` 是可选的机器级 Host，用于共享/常驻会话和机器服务；Team 仍在 Agent 进程内运行，standalone 进程绝不打开 IM adapter（[ADR-0139](./document/adr/0139-standalone-first-serve-optional.md)、[ADR-0125](./document/adr/0125-zetacode-host-owns-sessions.md)、[ADR-0126](./document/adr/0126-acp-is-a-host-client.md)）。 |
| **终端就是工作区** | Zeta Terminal 组合 PTY、pane、TSP 页面和 MyGo host 上的托管浏览器窗口。1.5.25 起不再捆绑 Chromium；浏览器自动化走外部 Chromium 的 CDP（[ADR-0124](./document/adr/0124-terminal-1-5-25-mygo-host.md)）。 |
| **Agent 和 IDE 各有直达入口** | `zetacode` 直达主 Agent 界面，`zetaide` 直达 IDE。计划让 Agent 打开 IDE 和文档查看器，在 IDE 中用 ACP 侧栏使用 Zeta Code，并打开 Git 页和实时 Agent Hub。[ADR-0117](./document/adr/0117-agent-and-ide-entry-points.md) |
| **TSP 成熟前 TUI 优先** | 原生 surface 在像 TUI 一样稳定之前保持可选。这是质量决策，不是承认 TSP 方向错误。 |

运行时在 OMP `v19.3.0` 分叉（[ADR-0108](./document/adr/0108-omp-19-3-product-fork.md)）。
呈现层和 TSP 宿主由 Zeta 维护。

## 协作与计划

Zeta 的协作模型刻意不是第二个任务调度器：agent 循环和 `task`/`workpool` 负责
执行；Room 负责消息顺序和接收者；IM 负责把外部聊天绑定到一个会话。

### Ultra plan

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/plan.zh.dark.svg">
  <img src="./assets/readme/plan.zh.light.svg" width="960" alt="Ultra plan 流程：/plan 或 /plan-ultra，扇出 scout，增量写计划，审查，然后进入 goal 模式。">
</picture>
</p>

`/plan` 是默认的并行工作流。`/plan-ultra` 会按不同区域扇出 scout，边发现边增量
写计划文件，并执行最深决策底线：每一步都写清动作、精确目标和新行为。计划是
artifact，不是工作树文件；批准前代码保持只读。审查可以批准并保留上下文、批准并
压缩、或批准并以全新上下文执行；取消则计划与会话都不变。批准会进入 goal 模式，
执行轮已经携带目标，隐藏续跑会一直推进，直到目标完成或不再有进展。

### Room、Team 与 IM

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/collaboration.zh.dark.svg">
  <img src="./assets/readme/collaboration.zh.light.svg" width="960" alt="协作：一个用户，Super/Repo/Main 房间，peer 主代理，Team worker 与房间，以及 IM 绑定。">
</picture>
</p>

- **Room** 是持久、有序的日志。宿主分配 `seq` 与 `sentAt`；消息不会自动跨
  Room 传播。Super Room 跨仓库联邦主代理，Repo Room 限定单仓库，Main Room 是
  一个主代理加显式提升的常驻代理。
- **Team** 是 **OFFICIAL/PARTIAL**：项目 main 会话加直接 Vibe worker，拥有持久
  `team`/`mains` 房间，没有 PM/Leader 汇报线（[ADR-0112](./document/adr/0112-peer-main-sessions-no-pm-leader.md)）。
  worker role 是持久模块角色（[ADR-0127](./document/adr/0127-vibe-roles-are-durable.md)、
  [ADR-0128](./document/adr/0128-team-projects-modules-and-role-catalog.md)）。
  Team Hub 是 TUI `/team hub` 加 headless 文本投影；Work Studio Team 页已
  **RETIRED**（[ADR-0100](./document/adr/0100-terminal-product-line-work-studio-retirement.md)）。
  扇出仍归 `task`/`workpool`；Room 只决定接收者与顺序。
- **IM** 通过 Agent Profile 和目标把平台聊天绑定到会话。绑定有 `answer`、
  `mention`、`observe` 三种；跨入口共享会话必须显式选择，会话选择器按名称
  而不是内部 ID。平台凭据只写不读。**只有 `serve` 加载 IM adapter**，每个外部
  账号只有一把机器级 lease，因此两个 Agent 不能监听同一平台账号，也不能重复
  投递同一条消息。standalone `zeta`/`zetacode` 绝不打开 IM listener；多个本地
  Agent 通过向唯一 `serve` 注册显式 session target 来共享入口。TUI 在 Settings
  → Runtime → IM runtime 与 Identity & devices 中提供页面；少量 HTML 兜底页面
  是范围受控的支撑面，不是 Work Studio 回归。

Home 仓库的指令与 tracking 永远高于 Room 文本。外部消息是证据，不是权威；
一个仓库的 tracking、taste 或 memory 不会注入另一个仓库。完整契约见
[`docs/rooms.md`](./docs/rooms.md)、[`docs/team.md`](./docs/team.md) 与
[`docs/im-runtime-ui.md`](./docs/im-runtime-ui.md)。

## 安装

```sh
# 编码 Agent：zetacode，以及 standalone 的 `zeta`
npm i -g @linxiraos/zeta

# 终端 IDE：zetaide
npm i -g @linxiraos/ide

# 验证
zeta --version
zetacode --version
zetaide --version
```

`zeta` 裸启动是单个本地进程，不会启动 Host。只有需要共享/常驻会话、IM 或 2FA
时，才显式启动 `zetacode serve`。

Bun 同样可用：

```sh
bun add -g @linxiraos/zeta @linxiraos/ide
```

`@linxiraos/editor` 是内置编辑器载荷，不是独立命令，由 `zetaide` 解析。Zeta
Terminal 从 [`terminal/`](./terminal) 单独发布为 release 资产，不是 npm bin。

### Zeta Terminal 与一体化包

从[发布页](https://github.com/Linxira-OS/linxira-zeta/releases)下载对应平台的
Terminal 资产。Windows 与 Linux 包内含一个**版本匹配的 `zetacode`**，放在应用
旁边（以及包内的 CLI 目录，供 shell 使用），所以 Terminal 不需要 npm，也不需要
改 PATH。`ZETACODE_PATH` 仍是显式覆盖。服务器、脚本和其他客户端仍可直接使用
独立的 `zetacode` 包。

发布线相互独立：`zetacode` 用 `v*`，IDE 用 `zetaide-v*`，Terminal 用
`zeta-terminal-v*`。Terminal 由自己的 workflow 构建和发布，不挂在 Agent 的
tag 上。

## 运行 Host

`zetacode serve` 是**可选**的 headless Host。它可以提供机器级服务（IM 入口、
2FA、远程/兜底页面），并在被选中时提供面向 attach 的 CLI/Terminal 客户端的
会话服务；它不服务浏览器渲染器。对 `zetacode` 而言，后端模式默认开启：裸
`zetacode` 会连接可达的 Host，只有没有 Host 时才回退到本地进程；显式
`--backend` / `--attach` 仍然 fail closed。`zeta` 始终 standalone，绝不会隐式
启动这个 Host。

每个用户只有一个后端；重复启动是 no-op；客户端 attach 到同一会话。Autostart
只对打包版开放，由 `backend.autostart` 控制，延迟三分钟，安装包不会静默打开它。

## 套件

| 命令 | 包 | 是什么 |
| --- | --- | --- |
| `zeta` | `@linxiraos/zeta` | 单进程本地 Agent；不隐式启动 Host |
| `zetacode` | `@linxiraos/zeta` | 编码 Agent CLI/TUI；本地或 attach；`serve` 是可选 Host |
| `zetaide` | `@linxiraos/ide` | 终端 IDE（TermIDE，vendored Rust） |
| Zeta Terminal | `terminal/` | 终端产品线（Wave 分支，MyGo host，TSP） |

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

公开包以上面的 workspace 版本线为准。`@linxiraos/main` 是 **RETIRED/PAUSED**
的旧工作台 launcher，不是产品安装目标。

</details>

## 1.6.0 做什么

已公布的 1.6.0 门槛是 **TSP 质量过关**，不是第二条产品线。更广的 1.6.0 范围仍由
owner 决定，路线图中尚未收口；这个门槛内的工作包括：

- 把原生 surface 的交互细节（焦点、分屏/窄屏、关闭与拖动）打磨到不再需要特殊处理；
- 过渡期间保持 TUI 默认、TSP 可选；
- 让 Terminal 一体化包与其匹配的 `zetacode` 在 Linux 和 Windows 上成为无聊但
  可复现的路径；
- 保持双向实时本地化：slash 帮助、提示和 Runtime 页面。

发布需由 owner 确认，并通过当前 Linux 和 Windows 构建的宿主矩阵与开放 SDK/线协议检查。
见 [TSP 验收](./document/tsp-acceptance.md)。

它**不会**带回浏览器优先的渲染器、Rust 桌面 UI 或 Work Studio 发布。那些面已经
按决策归档，不是在等某次打磨。

## 开发

从源码 checkout：

```sh
bun install
bun run build:native
bun run dev
```

Terminal 有自己的工具链，不是根 Bun workspace 成员：

```sh
cd terminal
npm install
npm run build:prod
```

用一条命令组装便携全家桶（打包好的 Terminal、匹配的 `zetacode`、`zetaide` 与
编辑器载荷），生成 manifest，可选 zip：

```sh
bun scripts/build-all-in-one.ts --terminal <packaged-zeta-terminal-dir> --zip
```

常用检查：

```sh
bun check          # 仓库检查（用它，不要用 tsc）
bun run test:rs    # Rust 测试（nextest + doctest）
```

## 文档与覆盖率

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

覆盖率会被测量和审查，但不设阈值门禁。基线（2026-11-03）、loaded-file
注意事项和逐包指标见
[仓库与开发](./rep-docs/development.zh-CN.md#coverage)；维护者政策见
[`.github/MAINTAINERS.md`](./.github/MAINTAINERS.md)。

## 贡献与安全

贡献规则、PR 要求和 AI 辅助贡献政策见
[`CONTRIBUTING.md`](./CONTRIBUTING.md)（[简体中文](./CONTRIBUTING.zh-CN.md)）。
漏洞请通过 [`.github/SECURITY.md`](./.github/SECURITY.md)
（[简体中文](./.github/SECURITY.zh-CN.md)）描述的私有 advisory 报告，绝不使用
公开 issue 或 pull request。advisory 表单：
<https://github.com/Linxira-OS/linxira-zeta/security/advisories/new>。

问题、想法和一般社区讨论请使用
[GitHub Discussions](https://github.com/Linxira-OS/linxira-zeta/discussions)。
维护者在 Discussions 的回复可能比 Issues 慢；bug 和回归请走
[Issues](https://github.com/Linxira-OS/linxira-zeta/issues)。

## 上游分叉点

Zeta 的产品线在 **OMP v19.3.0** 分叉。这个版本是 Zeta 集成的最后一棵完整上游树；
v19.4 及以后不是同步目标。原因是架构性的：上游后来的 prompt engine、任务递归策略
和 Tern/Studio 呈现面，会替换 Zeta 自有的 TSP host 与 TUI，或者永久挡在它们前面。
Zeta 保留这些层，不承诺与后续 OMP 版本 API 兼容。

安全、数据丢失和 provider/session 兼容性修复以可观察的上游行为作参考，在 Zeta 自有文件中
手工实现，并用 Zeta 测试验收。见 [ADR-0115](./document/adr/0115-upstream-reference-manual-implementation.md)
及 [实现台账](./document/upstream-manual-implementations.md)。

## 构建于

四个项目让 Zeta 成为可能，感谢它们的作者和贡献者。

| 项目 | 集成来源 | Zeta 取用的部分 |
| --- | --- | --- |
| [OMP](https://github.com/can1357/oh-my-pi)（Zeta），MIT | `v19.3.0`，集成为 `a6548c0891` | 运行时树：agent、工具、TUI、模型 catalog、wire 协议 |
| [Wave Terminal](https://github.com/wavetermdev/waveterm)，Apache-2.0 | 快照 `9f1c9670`（上游 `0.14.5`），策略见 [`terminal/ZETA-FORK.md`](./terminal/ZETA-FORK.md) | **Zeta Terminal**：终端宿主、pane 与 TSP surface renderer |
| [TermIDE](https://github.com/termide/termide)，MIT | [`0.51.0` 源码快照](./termide/VENDOR.md) | `zetaide` 和内置编辑器 pane |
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

**简体中文** · [English](./README.md)
