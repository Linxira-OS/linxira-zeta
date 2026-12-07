# 代码落点与路径归属

根 `AGENTS.md` 的「代码落点」是速查；本文只展开当前产品面的归属。归档目录不再承担
产品代码，不再展开其历史结构。

## 产品面

| 产品面 | 代码落点 | 规则 |
|---|---|---|
| **zetacode** | `packages/coding-agent/` | CLI/TUI、Team/IM、工具与会话；Bun + TS |
| **zetaide** | `termide/` | vendored TermIDE，Rust TUI；编辑器载荷在 `editor/`；未来 GUI 需独立 renderer/ADR |
| **Zeta Terminal** | `terminal/` | Wave fork，独立工具链；TSP host/renderer 在 `terminal/frontend/app/view/term/tsp/` |

## Headless host 与页面

| 写什么 | 放哪里 |
|---|---|
| Gateway REST handler | `packages/coding-agent/src/server/web-gateway/`；路由在 `web-gateway.ts` |
| 后端操作 / Studio host 契约 | `packages/coding-agent/src/server/studio-host/`；`ops/` 一家族一文件 |
| Team/Rooms/IM/Models/Board 页面源码 | `terminal/frontend/zeta-pages/`；React/Vite，构建到 `dist/zeta-pages` |
| 页面静态托管 | `packages/coding-agent/src/server/zeta-server.ts` 与 `studio-web-app.ts`；`/pages/*` 只服务构建产物 |
| 配置层 | `packages/coding-agent/src/config/web-config.ts` |
| 频道 / 机器人运行时 | `packages/coding-agent/src/channels/` |
| Stats | `packages/stats/`，独立服务 |

页面通过 `/api/*`、`/api/v1/*` 和 WS 访问后端，不 import `packages/coding-agent/**`
源码；宿主契约是唯一桥。

## 归档

`retired/zetawork/`、`desktop/`、`retired/web-app/`、`retired/web-ui/` 已放弃，
只作历史与恢复参考；它们不是 `zetacode`、`zetaide`、Zeta Terminal、MyGo、TSP
host/renderer 或 `zeta-pages`，不构建、不发布、不作为产品 import 源。不要在这些
目录里新增产品代码。原工作负载见 [`document/archived-surfaces.md`](../../archived-surfaces.md)。
