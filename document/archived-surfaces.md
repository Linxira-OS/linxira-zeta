# 已归档产物

这四个目录已经放弃，只保留历史、恢复与来源追溯价值。它们不是产品面，不是当前终端，
不是 IDE，不是 MyGo，不是 `zetacode`，也不是 TSP 的 host/renderer。

规则：

- 不构建、不测试、不打包、不发布。
- 不被任何产品包 import。
- 不进入产品 CI、发布资产或版本线。
- 不在此目录新增产品代码；恢复需要新的 ADR 和正常的前向实现。

本文件只记录它们原本承担的工作负载，不讨论放弃原因。

## `retired/zetawork/`

原始工作负载：Rust 本地工作台。

- `zetawork`：嵌套终端工作台，含顶层标签、分块 PTY 终端、内嵌编辑器、普通 shell
  分块、内置视图栏、布局切换、帮助、图片粘贴、鼠标改名和括号粘贴。
- `zetawork-gui`：该工作台的 egui 原生桌面界面，包含设置、会话/项目导航、历史、
  tracking、worktree、命令面板、更新器等桌面功能。
- `zeta-main`：同一工作台的 ratatui TUI。
- `@linxiraos/main` 及 `main-linux-x64` / `main-windows-x64`：旧 npm 分发与平台二进制。

## `desktop/`

原始工作负载：Electron 桌面客户端。

- `zeta-desktop`：Electron 外壳，嵌入 Work Studio 与 Stats。
- 启动本地 Zeta kernel，不打开系统浏览器。
- 支持 SSH 执行目标、终端录制/回放、诊断采样和 Windows/Linux 打包。
- 发行资产曾包括 Windows 目录/zip/NSIS 和 Linux 目录/tar.gz/AppImage/deb。

## `retired/web-app/`

原始工作负载：Work Studio 浏览器工作台。

- `@linxiraos/zeta-web-app`：Work Studio 渲染器。
- 项目/工作区/会话导航、对话工作区、Team/Rooms/IM/Models/Board 页面、工作台标签、
  面板、预览和 artifact 交互。
- 作为 `zetacode serve` / Studio host 的浏览器渲染端使用。

## `retired/web-ui/`

原始工作负载：独立浏览器界面。

- `@linxiraos/zeta-web`：基于 OMP Web / Pi Web 历史的 Next.js 浏览器界面。
- 会话浏览、实时对话、配置兼容、文件预览、主题与中文界面。
- 由本地 Next.js 服务提供，支持 `zeta-web` CLI 与 npm 分发。

## 明确边界

| 名称 | 是否上述归档 | 实际归属 |
|---|---|---|
| `zetacode` | 否 | `packages/coding-agent/` |
| `zetaide` | 否 | `termide/` |
| Zeta Terminal | 否 | `terminal/` |
| MyGo | 否 | 外部 Go 桌面/WebView 框架；未来 Terminal 前端替换目标 |
| TSP host/renderer | 否 | `terminal/frontend/app/view/term/tsp/` |
| `zeta-pages` | 否 | `terminal/frontend/zeta-pages/` |

归档产物没有可误认的当前职责；任何构建、发布、import 或产品说明都不应再指向它们。
