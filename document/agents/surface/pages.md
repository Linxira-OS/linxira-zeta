# 高交互页面依赖与依附位置（ADR-0101）

TSP 是主路径；Team / Rooms / IM 保留精简 HTML 页面壳作为复杂交互与可访问性保底。
本文件记录当前依赖，以及迁移时必须切断的 Work Studio 外壳耦合。

## 当前依附链

```text
terminal/frontend/zeta-pages
  route "resume" / "team" / "rooms" / "im" / "models" / "board"
        |
        +-- PagesWebClient / BrowserWebClientTransport (/api/v1/*)
        +-- useI18n / Icon / AppSelect / CSS tokens
        +-- usePreviewMode (TeamPage)
        +-- useAppSettings (TeamWorkspacePage)
        +-- GatewayFetch from settings/gatewayRequest (IM)

host:
  pages-host/ops/team.ts?     (team.* query/command)
  pages-host/ops/rooms.ts     (rooms.*)
  server/web-gateway           (/api/im/*, /api/sessions/*)
```

实际 host ops 由 `pages-host/ops/index.ts` 注册；页面只能通过
`PagesWebClient`/HTTP 调用，不直接 import coding-agent。

## 必须切断的耦合

| 当前依赖 | 问题 | 迁移后 |
|---|---|---|
| `AppShell` 路由 | 页面只能经 Work Studio 打开 | `serve` 的 `/pages/<name>/` 路由 |
| `usePreviewMode` | Work Studio 预览态不属于独立页面 | 页面 host 可选参数；默认关闭 |
| `useAppSettings` | 依赖 Work Studio settings provider | 页面 host 提供只读设置快照，或读 host API |
| `settings/gatewayRequest` 的 `GatewayFetch` | 绑在 Work Studio settings 上 | 页面 kit 的 `PageFetch`，base 由 host 注入 |
| `retired/web-app` 的全局 CSS / 主题 | 页面带走完整 app 样式 | 页面 kit 的精简 token + 页面局部 CSS |
| `@linxiraos/pages-contract` 类型 | 页面本地契约子集，不是 shell | 保留为共享类型依赖 |

## 当前结构

```text
terminal/frontend/zeta-pages/
  App.tsx / pageRoutes.ts     # route selection and shared chrome
  ResumePage.tsx / resumeGateway.ts  # session history + read-only transcript
  TeamPage.tsx / TeamImChatPane.tsx
  RoomsPage.tsx / ImPage.tsx / ModelsPage.tsx / BoardPage.tsx
  client.ts / browser-transport.ts  # /api/v1 query/command/events
  contract/                   # local type subset (@linxiraos/pages-contract)
  styles/                     # page tokens and component CSS
```

- 构建产物是 `terminal/dist/zeta-pages/`（Vite，base `/zeta-pages/`），
  `serve` 在 `/pages/*`、`/zeta-pages/*`、`/team` 等稳定入口托管。
- 页面不依赖 `retired/web-app`、`workbench/` 或 `desktop/`，也不加载
  Work Studio shell。
- `packages/stats` 保持独立，不进 `zeta-pages/`。
- TSP 仍是主入口；HTML 页面是复杂交互和可访问性保底，界面按 Zeta 主题美化。

## Migration note

The page move out of `retired/web-app` is complete. The old renderer is
reference-only; no new page work imports it. Further migration is limited to
individual page data logic, and each page keeps the local contract subset.

## 验收

- `pages` 构建不依赖 `retired/web-app/src/studio/App*`、`workbench/`、`desktop/`。
- `/pages/team/` 在无 `retired/web-app/dist`、无 Work Studio 的情况下加载并完成
  team graph/tasks/rooms 基本读写。
- `/pages/rooms/`、`/pages/im/` 同样可用；IM 走 `/api/im/*`。
- TSP 仍是主入口；页面仅由 CLI/Wave/浏览器显式打开。
