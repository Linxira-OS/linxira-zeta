# 产品与平台

[English](product.md) · **简体中文**

> **产品复位（2026-11-26，ADR-0100；上游复位 2026-11-28，ADR-0105；
> 进程形态更正 2026-12-13，ADR-0139）。**
> Work Studio、它的 OMP Studio 渲染器谱系和 Electron 桌面壳已归档，不再构建或发布。
> 当前产品是 `zeta`/`zetacode`、`zetaide` 和 **Zeta Terminal**（`terminal/` 的
> Wave 分支）。`zeta` standalone 是完整的单进程 Agent；`zetacode serve` 是
> 可选的机器级 Host，负责共享会话、IM 与 2FA。Team 始终在 Agent 进程内运行。
> 当前呈现面是 Zeta Terminal 的开源 TSP host。

本页描述公开产品面和受支持平台。安装命令见 [README](../README.zh-CN.md)，仓库结构、
构建/测试命令和覆盖率见[仓库与开发](development.zh-CN.md)。

## 产品状态

这是仓库的**权威状态表**。代码、分支、暂停包或内部文档存在，**不**等于产品。
**OFFICIAL/PARTIAL 仍是官方产品面**，不是原型：它已经发布，缺失项会被列明。
**PLANNED** 表示尚无已发布行为。**RETIRED** 表示已按决策归档，不构建、不打包、
不发布。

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

| 形态 | 进程 | 会话 / Team | IM 与 2FA |
| --- | --- | --- | --- |
| `zeta` standalone | 单个 `zeta` 进程 | 本地 / 本地 | 无；绝不监听 IM 或开放 2FA |
| `zetacode` 本地 | 单个 `zetacode` 进程 | 本地 / 本地 | 无；绝不监听 IM 或开放 2FA |
| `zetacode` attach | TUI 客户端 + `serve` host | host 持有 / host 内的 Agent runtime | `serve` |
| `zetacode serve` | 单个机器级 host | host 会话 / host 内的 Agent runtime | `serve` |

每个外部 IM 账号只有一个 owner。只有 `serve` 加载 channel adapter；standalone
进程绝不打开 IM listener。多个本地 Agent 需要同一账号时，向唯一的 `serve` 注册
显式 session target；消息投递给命名目标或排队，绝不广播。Team 始终属于 Agent
runtime，不是 `serve` 控制面功能。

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

| 命令 | 包 | 是什么 |
| --- | --- | --- |
| `zeta` | `@linxiraos/zeta` | 完整单进程 Agent；不隐式启动 Host |
| `zetacode` | `@linxiraos/zeta` | 编码 Agent CLI/TUI；本地或 attach；`zetacode serve` 是可选 Host |
| `zetaide` | `@linxiraos/ide` | 终端 IDE（TermIDE，vendored Rust） |
| Zeta Terminal | `terminal/` | 终端产品线（Wave 分支，开源 TSP host） |

每个产品命令都能独立启动并带自己的 `--help`。`zeta` 是 `@linxiraos/zeta`
提供的完整单进程形态，不是旧工作台；`zetacode` 是本地/attach 的 CLI/TUI。
退役/暂停的 `@linxiraos/main` 包在
`retired/zetawork/` 下仍带旧 `zetawork` 与旧 `zeta` bin；它不是产品安装目标，
也不发布 Rust GUI。`@linxiraos/editor` 是保留包名，目前不发布载荷：编辑器是
工作台面板，不是独立命令。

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

## 已归档的面

Work Studio 和 Electron 桌面壳已**归档并退出发布**（ADR-0100）。浏览器渲染器不再
构建、打包或由 `zetacode serve` 服务；渲染器源码留在 `retired/web-app/`，
Electron 壳源码留在 `desktop/`，都仅作参考。历史渲染器的 host 代码现在位于
`pages-host`，只为 ADR-0101 定义的 Team/Rooms/IM/Models/Board 范围受控兜底页面
保留。不存在桌面版，
也不存在 Rust 桌面 UI。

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

## 相关仓库

- [Linxira Knowledge Base（`lkb`）](https://github.com/Linxira-OS/linxira-knowledge-base)
  —— 兄弟项目，自托管分层知识库。它暴露 MCP server 和 OpenAPI 3.1 面，Zeta agent
  可以把它当外部工具查询。它是独立产品、独立发布线，不随 Zeta 打包，也不是构建
  依赖。客户端边界见 [`document/lkb-integration.md`](../document/lkb-integration.md)。

**简体中文** · [English](product.md)
