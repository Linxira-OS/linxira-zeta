# 产品与平台

[English](product.md) · **简体中文**

> **产品复位（2026-11-26，ADR-0100；上游复位 2026-11-28，ADR-0105）。**
> Work Studio、它的 OMP Studio 渲染器谱系和 Electron 桌面壳已归档，不再构建或发布。
> 当前产品是 `zetacode`、`zetaide` 和 **Zeta Terminal**（`terminal/` 的 Wave 分支）。
> 当前呈现面是 Zeta Terminal 的开源 TSP host。

本页描述公开产品面和受支持平台。安装命令见 [README](../README.zh-CN.md)，仓库结构、
构建/测试命令和覆盖率见[仓库与开发](development.zh-CN.md)。

## Zeta 是什么

Zeta 是**终端优先**的 agent 工作区：编码 Agent（`zetacode`）、终端 IDE
（`zetaide`）和 **Zeta Terminal**（`terminal/` 的 Wave 分支，也是 Zeta 的开源
TSP 呈现 host）。它是 **agent 开发环境（ADE）**，不是带聊天侧栏的 IDE：会话是
工作单元，每个面板都是 agent 可以使用的 surface。

运行时是 [OMP](https://github.com/can1357/oh-my-pi)（`v19.3.0`）的下游发行版；
终端是 [Wave Terminal](https://github.com/wavetermdev/waveterm) 的 Apache-2.0 分支；
`zetaide` vendored [TermIDE](https://github.com/termide/termide)（`0.49.0`）。
OMP Studio 只作为归档 `retired/web-app/` 渲染器的 MIT 谱系保留，不是当前上游。
署名、集成 tag 和逐组件差异记录在[归属与署名](ownership.zh-CN.md)和
[`NOTICE`](../NOTICE)。

## 套件

| 命令 | 包 | 是什么 |
| --- | --- | --- |
| `zetacode` | `@linxiraos/zeta` | 编码 Agent CLI；`zetacode serve` 是 headless 后端 |
| `zeta` | `@linxiraos/zeta` | local-first 别名；裸启动保持 standalone |
| `zetaide` | `@linxiraos/ide` | 终端 IDE（TermIDE，vendored Rust） |
| Zeta Terminal | `terminal/` | 终端产品线（Wave 分支，开源 TSP host） |

每条命令都能独立启动并带自己的 `--help`。`zetawork` bin 仍在暂停的
`@linxiraos/main` 包中；`zeta` 是 local-first 编码 Agent 别名，不是旧工作台。
`@linxiraos/editor` 是保留包名，目前不发布载荷：编辑器是工作台面板，不是独立命令。

## 已归档的面

Work Studio 和 Electron 桌面壳已**归档并退出发布**（ADR-0100）。浏览器渲染器不再
构建、打包或由 `zetacode serve` 服务；源码留在 `retired/web-app/` 仅作参考。
历史渲染器的 `studio-host` host 代码只为 ADR-0101 定义的 Team/Rooms/IM 范围受控
兜底页面保留。不存在桌面版，也不存在 Rust 桌面 UI。

## 编码 Agent

`zetacode` 是构建在 OMP 运行时上的编码 CLI：

- 终端编码工作区：读文件、搜索、打补丁、shell、git、任务委派和结构化工具输出；
- 多 provider 模型访问、本地配置、OAuth、模型发现、会话恢复和可控重试；
- headless 后端（`zetacode serve`）供 Terminal 和远程客户端使用，共享同一会话树、
  同一设置模型和范围受控的 Team/Rooms/IM 兜底页面；
- 在宿主平台支持时提供原生文本、图片、终端、浏览器和桌面能力工具。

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
- **Web gateway** —— `/api/*` REST 面，每个资源一个 handler 模块，供远程客户端和
  兜底页面使用。
- **项目 tracking** —— `.zeta/tracking/` 中的可选跨会话记录，通过
  `tracking_update` 写入；见 [`docs/zeta-tracking.md`](../docs/zeta-tracking.md)。
- **Taste 层** —— 按 prompt 的偏好候选、校准判断和有上限的系统提示注入；见
  [`docs/memory.md`](../docs/memory.md#taste-layer)。
- **Ultra plan mode** —— `/plan-ultra` 在 plan mode 上增加并行 scouting 和增量
  计划写入；见 [`docs/plan-approval.md`](../docs/plan-approval.md)。
- **Channel 运行时** —— 嵌入 `zetacode serve` 的 WeChat/Feishu/Telegram 桥，
  支持 plan-image 路由和 workspace 范围执行工具；见
  [`docs/channels.md`](../docs/channels.md)。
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
