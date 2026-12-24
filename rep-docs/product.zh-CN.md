# 产品与平台

[English](product.md) · **简体中文**

> **产品复位（2026-11-26，ADR-0100；上游复位 2026-11-28，ADR-0105；
> 进程形态更正 2026-12-13，ADR-0139）。**
> Work Studio、它的 OMP Studio 渲染器谱系和 Electron 桌面壳已归档，不再构建或发布。
> 当前产品是 `zeta`/`zetacode`、`zetaide` 和 **Zeta Terminal**（`terminal/` 的
> Wave 分支）。`zeta` standalone 是完整的单进程 Agent；`zetacode serve` 是
> 可选的机器级 Host，负责共享会话、IM 与 2FA。Team 始终在 Agent 进程内运行。
> 当前呈现面是 Zeta Terminal 的开源 TSP host。

本页是产品矩阵：发布什么、以哪种进程形态、在哪些平台，以及这套产品为什么是这个
形状。一行安装命令见 [README](../README.zh-CN.md)；安装细节与发布线见
[下文](#安装与发布线)。仓库结构、构建/测试命令和覆盖率见
[仓库与开发](development.zh-CN.md)。

## 产品状态

这是仓库的**权威状态表**。代码、分支、暂停包或内部文档存在，**不**等于产品。
**OFFICIAL/PARTIAL 仍是官方产品面**，不是原型：它已经发布，缺失项会被列明。
**PLANNED** 表示尚无已发布行为。**RETIRED** 表示已按决策归档，不构建、不打包、
不发布。

一览：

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
TSP 质量过关后重新开启。

逐产品面的权威表：

| 产品面 | 状态 | 现在发布什么 |
| --- | --- | --- |
| `zeta` standalone | **OFFICIAL/IMPLEMENTED** | 单进程：Agent 循环、会话、工具、Team；不启动 Host，不监听 IM，也不开放 2FA 端口 |
| `zetacode` CLI/TUI、one-shot、ACP 与可选 `serve` Host | **OFFICIAL/IMPLEMENTED** | 编码 Agent；本地或 attach；`serve` 负责共享会话、IM、2FA 和远程客户端 |
| `zetaide` | **OFFICIAL/IMPLEMENTED** | 终端 IDE（TermIDE，vendored Rust） |
| Zeta Terminal（`terminal/`） | **OFFICIAL/IMPLEMENTED** | Linux/Windows；1.5.25 起 MyGo host；托管浏览器窗口；原生 TSP surface 可选 |
| Vibe 模式（`/vibe`） | **OFFICIAL/IMPLEMENTED** | 持久 worker 会话之上的硬导演 |
| Team 模式（`/team`） | **OFFICIAL/PARTIAL** | main + 直接 Vibe worker、Team/mains 房间、TUI Team Hub + headless 文本投影、显式 IM 转发；入口 tracking 骨架与 canonical summary/revision/hash 未完成 |
| Personal Harness | **OFFICIAL/PARTIAL** | 默认 workspace、persona/memory、relay/bot 会话；多个个人 main agent 与持久 chat → agent 绑定未完成 |
| 原生 TSP surface | **OFFICIAL/PARTIAL** | 在 Zeta Terminal 中可选；TUI 仍是默认；1.6.0 继续打磨 |
| TSP SDK（`Linxira-OS/TSP-sdk`） | **OFFICIAL/IMPLEMENTED，仅 Git 仓库** | Rust、Python、Go、TypeScript 库；从 Git 消费，不发 registry；基于 `@stencil-hq/tern` 0.2.0；上游功能同步 **PAUSED** |
| Agent Hub、mesh、Rooms、IM 绑定 | **OFFICIAL/IMPLEMENTED** | TUI 名册、单机 mesh、持久 room 日志、聊天绑定 |
| WeCom、QQ、TIM adapter | **PLANNED / 未发布** | WeCom 与 QQ 处于 owner-paused（ADR-0035）；TIM 无代码 |
| Work Studio、Electron 桌面壳、Rust 桌面/工作台 | **RETIRED** | 按 ADR-0100 归档；`retired/` 与 `desktop/` 仅作参考源码 |

本表的架构边界：[ADR-0100](../document/adr/0100-terminal-product-line-work-studio-retirement.md)
（产品面与退役）、[ADR-0108](../document/adr/0108-omp-19-3-product-fork.md)
（OMP 分叉点）、[ADR-0112](../document/adr/0112-peer-main-sessions-no-pm-leader.md)
（peer main，无 PM/Leader 等级）、[ADR-0117](../document/adr/0117-agent-and-ide-entry-points.md)
（Agent/IDE 入口）、[ADR-0124](../document/adr/0124-terminal-1-5-25-mygo-host.md)
（MyGo host）、[ADR-0125](../document/adr/0125-zetacode-host-owns-sessions.md)
（`--host` 模式的 host 持有会话）、[ADR-0126](../document/adr/0126-acp-is-a-host-client.md)
（ACP 是客户端）、[ADR-0127](../document/adr/0127-vibe-roles-are-durable.md) 与
[ADR-0128](../document/adr/0128-team-projects-modules-and-role-catalog.md)
（持久 worker role 与 Team 项目）、
[ADR-0139](../document/adr/0139-standalone-first-serve-optional.md)
（standalone 优先的进程形态）。

### Agent 进程形态

这些是权威形态，不是发布阶段；全部都是有效产品。Team 始终在 Agent 进程内运行，
即使该进程由 `serve` 托管。

| 形态 | 进程 | 会话 / Team | IM 与 2FA |
| --- | --- | --- | --- |
| `zeta` standalone | 单个 `zeta` 进程 | 本地 / 本地 | 无；绝不监听 IM 或开放 2FA |
| `zetacode` 本地 | 单个 `zetacode` 进程 | 本地 / 本地 | 无；绝不监听 IM 或开放 2FA |
| `zetacode` attach | TUI 客户端 + `serve` host | host 持有 / host 内的 Agent runtime | 由 `serve` 持有 |
| `zetacode serve` | 单个机器级 host | host 会话 / host 内的 Agent runtime | 由 `serve` 持有 |

每个外部 IM 账号只有一个 owner。只有 `serve` 加载 channel adapter；standalone
进程绝不打开 IM listener。多个本地 Agent 需要同一账号时，向唯一的 `serve` 注册
显式 session target；消息投递给命名目标或排队，绝不广播。**2FA 是 host 状态**，
不是本地状态。单个本地 Agent 不会隐式启动 Host；只有需要共享会话、IM 或 2FA 时
才启动 `serve`。Team 始终属于 Agent runtime，不是 `serve` 控制面功能。

在本地注册端点落地前，唯一安全的多 Agent IM 形态是一个 `serve` owner；
standalone Agent 保持不监听 IM。

### 运行 Host

`zetacode serve` 是**可选**的 headless Host。它可以提供机器级服务（IM 入口、
2FA、远程/兜底页面），并在被选中时提供面向 attach 的 CLI/Terminal 客户端的
会话服务；它不服务浏览器渲染器。对 `zetacode` 而言，后端模式默认开启：裸
`zetacode` 会连接可达的 Host，只有没有 Host 时才回退到本地进程；显式
`--backend` / `--attach` 仍然 fail closed。`zeta` 始终 standalone，绝不会隐式
启动这个 Host。

每个用户只有一个后端；重复启动是 no-op；客户端 attach 到同一会话。Autostart
只对打包版开放，由 `backend.autostart` 控制，延迟三分钟，安装包不会静默打开它。

## Zeta 是什么

Zeta 是**终端优先**的 agent 工作区：编码 Agent（`zeta` standalone 或
`zetacode` 本地/attach）、终端 IDE（`zetaide`）和 **Zeta Terminal**（`terminal/`
的 Wave 分支，也是 Zeta 的开源 TSP 呈现 host）。它是 **agent 开发环境（ADE）**，
不是带聊天侧栏的 IDE：会话是工作单元，每个面板都是 agent 可以使用的 surface。
单个 `zeta` 进程就是完整形态；`zetacode serve` 可选，使用它时才由 serve 持有
IM 入口与 2FA。

运行时是 [OMP](https://github.com/can1357/oh-my-pi)（`v19.3.0`）的下游发行版；
终端是 [Wave Terminal](https://github.com/wavetermdev/waveterm) 的 Apache-2.0 分支；
`zetaide` vendored [TermIDE](https://github.com/termide/termide)（`0.51.0`）。
OMP Studio 只作为归档 `retired/web-app/` 渲染器的 MIT 谱系保留，不是当前上游。
署名、集成 tag 和逐组件差异记录在[归属与署名](ownership.zh-CN.md)和
[`NOTICE`](../NOTICE)。

## 套件

| 命令 | 包 | 是什么 | 从哪开始 |
| --- | --- | --- | --- |
| `zeta` | `@linxiraos/zeta` | 完整单进程 Agent；不隐式启动 Host | `npm i -g @linxiraos/zeta` |
| `zetacode` | `@linxiraos/zeta` | 编码 Agent CLI/TUI；本地或 attach；`zetacode serve` 是可选 Host | `npm i -g @linxiraos/zeta` |
| `zetaide` | `@linxiraos/ide` | 终端 IDE（TermIDE，vendored Rust） | `npm i -g @linxiraos/ide` |
| Zeta Terminal | `terminal/` | 终端产品线（Wave 分支，MyGo host，开源 TSP host） | [Terminal 发布页](https://github.com/Linxira-OS/linxira-zeta/releases) |

`zeta` 启动完整的 standalone Agent；`zetacode` 以本地或 attach 模式启动 Agent，
`zetaide` 直达 IDE。

每个产品命令都能独立启动并带自己的 `--help`。`zeta` 是 `@linxiraos/zeta`
提供的完整单进程形态，不是旧工作台；`zetacode` 是本地/attach 的 CLI/TUI。
退役/暂停的 `@linxiraos/main` 包在
`retired/zetawork/` 下仍带旧 `zetawork` 与旧 `zeta` bin；它不是产品安装目标，
也不发布 Rust GUI。`@linxiraos/editor` 是保留包名，目前不发布载荷：编辑器是
工作台面板，不是独立命令。

计划中的 IDE 侧栏通过 ACP 连接 Zeta Code，跨入口打开页面时沿用同一工作区上下文
（[ADR-0117](../document/adr/0117-agent-and-ide-entry-points.md)）。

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

## 当前发布线

三个产品线独立发布。Zeta Code 的补丁不会 bump IDE 或 Terminal，组件发布也
不会 bump Zeta Code。

| 产品 | 当前版本 |
| --- | --- |
| **Zeta Code** | [![Zeta Code](https://img.shields.io/npm/v/@linxiraos/zeta?label=Zeta%20Code&color=8B5CF6)](https://www.npmjs.com/package/@linxiraos/zeta) |
| **IDE** | [![IDE](https://img.shields.io/npm/v/@linxiraos/ide?label=IDE&color=8B5CF6)](https://www.npmjs.com/package/@linxiraos/ide) |
| **Zeta Terminal** | [![Terminal](https://img.shields.io/github/v/release/Linxira-OS/linxira-zeta?label=Terminal&filter=zeta-terminal-v*&color=8B5CF6)](https://github.com/Linxira-OS/linxira-zeta/releases?q=zeta-terminal-v) |

Terminal 压缩包大小显示在对应 release 资产中，这里不重复维护。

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

## 安装与发布线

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
Terminal 从 [`terminal/`](../terminal) 单独发布为 release 资产，不是 npm bin。

### Zeta Terminal 与一体化包

从[发布页](https://github.com/Linxira-OS/linxira-zeta/releases)下载对应平台的
Terminal 资产。Windows 与 Linux 包内含一个**版本匹配的 `zetacode`**，放在应用
旁边（以及包内的 CLI 目录，供 shell 使用），所以 Terminal 不需要 npm，也不需要
改 PATH。`ZETACODE_PATH` 仍是显式覆盖。服务器、脚本和其他客户端仍可直接使用
独立的 `zetacode` 包。

发布线相互独立：`zetacode` 用 `v*`，IDE 用 `zetaide-v*`，Terminal 用
`zeta-terminal-v*`。Terminal 由自己的 workflow 构建和发布，不挂在 Agent 的
tag 上。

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

## TSP surface 状态

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/status.zh.dark.svg">
  <img src="../assets/readme/status.zh.light.svg" width="960" alt="TSP 状态矩阵：对话、选择器、设置、Git/slash/对话框、主题与窗口控件可用；默认仍是 TUI。">
</picture>
</p>

**TSP 已经可用，但仍在打磨。** 因此 Zeta Terminal 默认用 **TUI** 启动
`zetacode`；原生 TSP surface 需要显式开启：把 `agent:renderer` 设为 `tsp`
（Settings → Terminal，或配置文件），然后打开新 pane。已有 pane 保持启动时的
renderer。日常使用中发现的边界情况就是 1.6.0 的打磨清单。

TSP 已覆盖对话与分组工具工作、模型/会话/恢复选择器、设置与 Runtime（含 IM 与
Two-Factor）、Git、slash、对话框、TSP 调色板以及拖动/关闭控件。剩下的是打磨：
窄屏与分屏、部分焦点与 native-only 快捷键路径，以及日常使用中发现的边界情况。
TUI 仍是安全默认。

## TSP SDK

TSP 实现是 Zeta 的 SDK 分支
[`Linxira-OS/TSP-sdk`](https://github.com/Linxira-OS/TSP-sdk/blob/main/README.md)：
MIT，提供 Rust、Python、Go、TypeScript 库。它**只按 Git 仓库消费**：不发
npm、crates.io、PyPI 或 Go module proxy。包名是本地标识，不是 registry 承诺。
Zeta Terminal 是它的第一个产品 host，线格式与开放的 Terminal Surface Protocol 兼容。
上游 `stencil-hq/tern-sdk` 是规范/一致性 oracle，不是我们发布的 UI；OMP 后续的
TSP 方向不跟随（[ADR-0108](../document/adr/0108-omp-19-3-product-fork.md)、
[ADR-0109](../document/adr/0109-tsp-editor-sdk-boundary.md)、
[ADR-0116](../document/adr/0116-tsp-zeta-host-not-tern-parity.md)）。

该分支基于 `@stencil-hq/tern` 0.2.0。**上游功能同步已 PAUSED**，直到 owner 在
1.6.0 TSP 质量过关后重新开启；现在不移植上游 `inline` / `inPlace`。只有安全、
数据丢失或协议正确性修复可按个案申请并获批。Zeta 自己的 TSP 工作（host、
renderer、TUI 与 Team surface）是另一条线，不需要上游功能同步也会继续。
程序描述一次 UI，TSP 宿主负责原生绘制，普通终端显示文本界面。

## 为什么是这个形状

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/architecture.zh.dark.svg">
  <img src="../assets/readme/architecture.zh.light.svg" width="960" alt="Zeta 架构：standalone zeta/zetacode、可选 serve Host、Zeta Terminal 与 zetaide">
</picture>
</p>

五个刻意选择：

| 选择 | 产品中的含义 |
| --- | --- |
| **TSP 是呈现层** | Agent 描述一棵带类型的 surface 树；Zeta Terminal 托管并原生绘制。离开 TSP 终端时，同一个程序回退纯文本。默认路径里没有 Web 渲染器。 |
| **Standalone 优先，Host 可选** | `zeta` 是完整的单进程 Agent。`zetacode serve` 是可选的机器级 Host，用于共享/常驻会话和机器服务；Team 仍在 Agent 进程内运行，standalone 进程绝不打开 IM adapter（[ADR-0139](../document/adr/0139-standalone-first-serve-optional.md)、[ADR-0125](../document/adr/0125-zetacode-host-owns-sessions.md)、[ADR-0126](../document/adr/0126-acp-is-a-host-client.md)）。 |
| **终端就是工作区** | Zeta Terminal 组合 PTY、pane、TSP 页面和 MyGo host 上的托管浏览器窗口。1.5.25 起不再捆绑 Chromium；浏览器自动化走外部 Chromium 的 CDP（[ADR-0124](../document/adr/0124-terminal-1-5-25-mygo-host.md)）。 |
| **Agent 和 IDE 各有直达入口** | `zetacode` 直达主 Agent 界面，`zetaide` 直达 IDE。计划让 Agent 打开 IDE 和文档查看器，在 IDE 中用 ACP 侧栏使用 Zeta Code，并打开 Git 页和实时 Agent Hub。[ADR-0117](../document/adr/0117-agent-and-ide-entry-points.md) |
| **TSP 成熟前 TUI 优先** | 原生 surface 在像 TUI 一样稳定之前保持可选。这是质量决策，不是承认 TSP 方向错误。 |

运行时在 OMP `v19.3.0` 分叉（[ADR-0108](../document/adr/0108-omp-19-3-product-fork.md)）。
呈现层和 TSP 宿主由 Zeta 维护。

## 协作与计划

Zeta 的协作模型刻意不是第二个任务调度器：agent 循环和 `task`/`workpool` 负责
执行；Room 负责消息顺序和接收者；IM 负责把外部聊天绑定到一个会话。

### Ultra plan

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/plan.zh.dark.svg">
  <img src="../assets/readme/plan.zh.light.svg" width="960" alt="Ultra plan 流程：/plan 或 /plan-ultra，扇出 scout，增量写计划，审查，然后进入 goal 模式。">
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
  <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/collaboration.zh.dark.svg">
  <img src="../assets/readme/collaboration.zh.light.svg" width="960" alt="协作：一个用户，Super/Repo/Main 房间，peer 主代理，Team worker 与房间，以及 IM 绑定。">
</picture>
</p>

- **Room** 是持久、有序的日志。宿主分配 `seq` 与 `sentAt`；消息不会自动跨
  Room 传播。Super Room 跨仓库联邦主代理，Repo Room 限定单仓库，Main Room 是
  一个主代理加显式提升的常驻代理。
- **Team** 是 **OFFICIAL/PARTIAL**：项目 main 会话加直接 Vibe worker，拥有持久
  `team`/`mains` 房间，没有 PM/Leader 汇报线（[ADR-0112](../document/adr/0112-peer-main-sessions-no-pm-leader.md)）。
  worker role 是持久模块角色（[ADR-0127](../document/adr/0127-vibe-roles-are-durable.md)、
  [ADR-0128](../document/adr/0128-team-projects-modules-and-role-catalog.md)）。
  Team Hub 是 TUI `/team hub` 加 headless 文本投影；Work Studio Team 页已
  **RETIRED**（[ADR-0100](../document/adr/0100-terminal-product-line-work-studio-retirement.md)）。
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
[`docs/rooms.md`](../docs/rooms.md)、[`docs/team-hub.md`](../docs/team-hub.md)、
[`docs/agent-modes.md`](../docs/agent-modes.md) 与
[`docs/im-runtime-ui.md`](../docs/im-runtime-ui.md)。

## 编码 Agent

`zetacode` 是构建在 OMP 运行时上的编码 CLI：

- 终端编码工作区：读文件、搜索、打补丁、shell、git、任务委派和结构化工具输出；
- 多 provider 模型访问、本地配置、OAuth、模型发现、会话恢复和可控重试；
- headless 后端（`zetacode serve`）供共享/常驻会话、Terminal、远程客户端、IM 入口
  和 2FA 使用；它是可选的，单个 `zeta` 进程仍是完整的本地形态。即使由 `serve`
  托管会话，Team 仍在 Agent runtime 内运行；
- 在宿主平台支持时提供原生文本、图片、终端、浏览器和桌面能力工具。

## Team、Vibe 与 Personal Harness

这些是产品模式，不是独立引擎。状态以[产品状态](#产品状态)为准；运行时契约见
[`docs/agent-modes.md`](../docs/agent-modes.md)、
[`docs/vibe-mode.md`](../docs/vibe-mode.md)、
[`docs/team-hub.md`](../docs/team-hub.md) 与
[`docs/agent-hub.md`](../docs/agent-hub.md)。

- **Vibe**（`/vibe`）是 **OFFICIAL/IMPLEMENTED**：顶层会话成为持久 worker
  会话之上的硬导演。
- **Team**（`/team`）是 **OFFICIAL/PARTIAL**：项目 main 会话拥有直接的 Vibe
  worker 与持久 `team`/`mains` 房间。没有 PM/Leader 汇报线，也没有模拟管理层；
  `mains` 中的 main 会话是 peer（[ADR-0112](../document/adr/0112-peer-main-sessions-no-pm-leader.md)）。
  worker role 是持久模块角色，不是任务名（[ADR-0127](../document/adr/0127-vibe-roles-are-durable.md)、
  [ADR-0128](../document/adr/0128-team-projects-modules-and-role-catalog.md)）。
  缺失：入口 tracking 骨架与 canonical summary/revision/hash 执行。
- **Team Hub** 是 `/team hub` 的 TUI 分屏视图**加上 ACP/IM 的 headless 纯文本
  投影**，不只是 TUI。Work Studio 的 `#!team` 页已 **RETIRED**
  （[ADR-0100](../document/adr/0100-terminal-product-line-work-studio-retirement.md)）。
- **Personal Harness** 是 **OFFICIAL/PARTIAL**：保留的默认 workspace、
  persona/memory、relay/bot 会话已发布；多个一等 personal main agent 与持久
  chat → 单个 agent 绑定尚未完成。除非显式绑定，不要描述它拥有仓库。

## Agent 开发环境（ADE）

这套产品不是外挂聊天框的 IDE，而是 **ADE — Agent Development Environment**。
它保留 IDE 的形状——面板、tab、真实 PTY、LSP、编辑器和 `zetaide`——因为 agent
需要一个工作场所；移动的是重心：`zetacode` 会话、子 agent 编排、mesh
（`agent://`）、扩展和 skills 是一等公民，编辑器、终端和文件管理器是 agent
操作的环境。人类仍然可以直接操作任何面板，但默认 agent 是主要工作者。

## Zeta 自有能力

在 OMP 运行时谱系之外，Zeta 还发布自己的表面：

- **范围受控兜底页面** —— `zetacode serve` 托管的 Team、Rooms、IM HTML 面
  （ADR-0101），不是通用浏览器工作台。
- **Zeta Terminal host** —— 1.5.25 起产品 host 是 MyGo：一个 Go 二进制，跑在
  系统 WebView 上（Windows 用 WebView2，Linux 用 GTK4 + WebKitGTK 6.0），
  不捆绑 Chromium。Web block 打开托管 Terminal 窗口；文本与 Markdown 预览交给
  `zetaide`；PDF、Office 文件与图片交给系统浏览器。MyGo 仍是 beta，Electron
  保留为 rollback 参考，updater 保持禁用（`ZETA_UPDATER_DISABLED`）。见
  [ADR-0124](../document/adr/0124-terminal-1-5-25-mygo-host.md)
  与 [`terminal/README.md`](../terminal/README.md)。
- **Web gateway** —— `/api/*` REST 面，每个资源一个 handler 模块，供远程客户端和
  兜底页面使用。
- **项目 tracking** —— `.zeta/tracking/` 中的可选跨会话记录，通过
  `tracking_update` 写入；见 [`docs/zeta-tracking.md`](../docs/zeta-tracking.md)。
- **Taste 层** —— 按 prompt 的偏好候选、校准判断和有上限的系统提示注入；见
  [`docs/memory.md`](../docs/memory.md#taste-layer)。
- **Ultra plan mode** —— `/plan-ultra` 在 plan mode 上增加并行 scouting 和增量
  计划写入；见 [`docs/plan-approval.md`](../docs/plan-approval.md)。
- **Channel 运行时** —— 嵌入 `zetacode serve` 的 WeChat/Feishu/Telegram/Discord
  桥，支持 plan-image 路由和 workspace 范围执行工具。WeCom 与 QQ **owner-paused、
  未发布**；TIM 是 **PLANNED**，无代码。见 [`docs/channels.md`](../docs/channels.md)
  与 [ADR-0035](../document/adr/0035-pause-qq-wecom-channels.md)。
- **用量与统计扩展** —— `/api/usage/daily` 和 `usage.*` host 操作；统计数据库和
  `zetacode stats` dashboard 仍是基础。
- **继承的上游能力**（非 Zeta 原创）：`autoresearch` 实验循环、自定义工具、
  TypeScript 命令、slash-command marketplace 和 ACP 支持随这里发布，做了品牌适配；
  见 [`docs/custom-tools.md`](../docs/custom-tools.md)、
  [`docs/marketplace.md`](../docs/marketplace.md) 和
  [`docs/slash-command-internals.md`](../docs/slash-command-internals.md)。

## 平台支持

Linux 是首要平台（Linxira OS，Arch 系）；Windows x64 是受支持的开发和目标平台；
不构建 macOS。

| 表面 | Linux | Windows | macOS |
| --- | --- | --- | --- |
| `zetacode` CLI | x64, arm64 | x64 | — |
| `zetaide`（`@linxiraos/ide`） | x64 | x64 | — |
| Zeta Terminal（`terminal/`） | x64 | x64 | — |

从源码构建时，原生文本/grep 和图片能力需要平台 C/C++ 工具链；发布二进制自带
预构建原生模块。

## 界面语言

CLI 提供简体中文和英文 catalogue。活动语言按以下顺序解析：

1. 设置文件（`~/.zeta/settings.json`）中的 `language` —— 显式选择，由
   `/language` 写入。
2. `ZETA_LANG` / `LC_ALL` / `LC_MESSAGES` / `LANG` —— shell locale。
3. OS UI 语言（`Intl`）—— 中文 Windows 无需配置。
4. 都不匹配时用英文。

`/language` 实时切换：slash-command 描述、composer 和所有本地化面板在下一次渲染
重新解析，不需要重启。两个 catalogue 都完整，所以选择是按安装而不是按构建；
插件也可以通过同一来源注册自己的文本。

## 1.6.0 做什么

已公布的 1.6.0 门槛是 **TSP 质量过关**，不是第二条产品线。更广的 1.6.0 范围仍由
owner 决定，路线图中尚未收口；这个门槛内的工作包括：

- 把原生 surface 的交互细节（焦点、分屏/窄屏、关闭与拖动）打磨到不再需要特殊处理；
- 过渡期间保持 TUI 默认、TSP 可选；
- 让 Terminal 一体化包与其匹配的 `zetacode` 在 Linux 和 Windows 上成为无聊但
  可复现的路径；
- 保持双向实时本地化：slash 帮助、提示和 Runtime 页面。

发布需由 owner 确认，并通过当前 Linux 和 Windows 构建的宿主矩阵与开放 SDK/线协议检查。
见 [TSP 验收](../document/tsp-acceptance.md)。

它**不会**带回浏览器优先的渲染器、Rust 桌面 UI 或 Work Studio 发布。那些面已经
按决策归档，不是在等某次打磨。

当前发布线的更新记录见 [`UPDATE-LOG.md`](../UPDATE-LOG.md)。

## 已归档的面

Work Studio 和 Electron 桌面壳已**归档并退出发布**（ADR-0100）。浏览器渲染器不再
构建、打包或由 `zetacode serve` 服务；渲染器源码留在 `retired/web-app/`，
Electron 壳源码留在 `desktop/`，都仅作参考。历史渲染器的 host 代码现在位于
`pages-host`，只为 ADR-0101 定义的 Team/Rooms/IM/Models/Board 范围受控兜底页面
保留。不存在桌面版，
也不存在 Rust 桌面 UI。

## 上游分叉点

Zeta 的产品线在 **OMP v19.3.0** 分叉。这个版本是 Zeta 集成的最后一棵完整上游树；
v19.4 及以后不是同步目标。原因是架构性的：上游后来的 prompt engine、任务递归策略
和 Tern/Studio 呈现面，会替换 Zeta 自有的 TSP host 与 TUI，或者永久挡在它们前面。
Zeta 保留这些层，不承诺与后续 OMP 版本 API 兼容。

安全、数据丢失和 provider/session 兼容性修复以可观察的上游行为作参考，在 Zeta 自有文件中
手工实现，并用 Zeta 测试验收。见 [ADR-0115](../document/adr/0115-upstream-reference-manual-implementation.md)
及 [实现台账](../document/upstream-manual-implementations.md)。

## 构建于

四个项目让 Zeta 成为可能，感谢它们的作者和贡献者。

| 项目 | 集成来源 | Zeta 取用的部分 |
| --- | --- | --- |
| [OMP](https://github.com/can1357/oh-my-pi)（Zeta），MIT | `v19.3.0`，集成为 `a6548c0891` | 运行时树：agent、工具、TUI、模型 catalog、wire 协议 |
| [Wave Terminal](https://github.com/wavetermdev/waveterm)，Apache-2.0 | 快照 `9f1c9670`（上游 `0.14.5`），策略见 [`terminal/ZETA-FORK.md`](../terminal/ZETA-FORK.md) | **Zeta Terminal**：终端宿主、pane 与 TSP surface renderer |
| [TermIDE](https://github.com/termide/termide)，MIT | [`0.51.0` 源码快照](../termide/VENDOR.md) | `zetaide` 和内置编辑器 pane |
| [Tern SDK](https://github.com/stencil-hq/tern-sdk) | `@stencil-hq/tern` `0.2.0` | TSP 协议定义与一致性/互操作 oracle；不是 UI 上游 |

更多上游影响了早期工作并继续署名：
[Pi](https://github.com/earendil-works/pi) / [Pi Web](https://github.com/agegr/pi-web)
作为语义移植来源，[OMP Web](https://github.com/17380936778/omp-web) 是冻结
`retired/web-ui/` 快照的来源，[OMP Studio](https://github.com/the-snowpear/omp-studio)
`v0.2.4` 是归档 `web-app/` 渲染器的来源。这些是谱系和许可证参考，不是当前产品输入。
逐树台账和完整 fork 声明在 [`THIRD-PARTY-NOTICES.txt`](../THIRD-PARTY-NOTICES.txt)。

## 相关仓库

- [Linxira Knowledge Base（`lkb`）](https://github.com/Linxira-OS/linxira-knowledge-base)
  —— 兄弟项目，自托管分层知识库。它暴露 MCP server 和 OpenAPI 3.1 面，Zeta agent
  可以把它当外部工具查询。它是独立产品、独立发布线，不随 Zeta 打包，也不是构建
  依赖。客户端边界见 [`document/lkb-integration.md`](../document/lkb-integration.md)。

**简体中文** · [English](product.md)
