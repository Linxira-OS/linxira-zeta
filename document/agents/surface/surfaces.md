# 产品面

Zeta 有三个产品面：agent（`zeta` / `zetacode`）、`zetaide`、Zeta Terminal。
`zetacode serve` 是**可选**的机器级 Host，不是第四个产品。单进程 `zeta` 是完整
形态；`zetacode` 可本地、attach 或启动 host。

Agent 进程形态（ADR-0139）：

| 形态 | 进程 | 会话 / Team | IM 与 2FA |
|---|---|---|---|
| `zeta` standalone | 单个 `zeta` | 本地 / 本地 | 无；绝不监听 IM |
| `zetacode` 本地 | 单个 `zetacode` | 本地 / 本地 | 无；绝不监听 IM |
| `zetacode` attach | TUI + `serve` | host / host 内 agent runtime | `serve` |
| `zetacode serve` | 单个 host | host / host 内 agent runtime | `serve` |

Team 永远在 agent runtime 内；IM 每个外部账号只有一个 owner，只有 `serve`
加载 channel adapter；2FA 状态只在 `serve`。

| 产品面 | 入口 | 形态 | 技术 | 代码落点 | 发布 |
|---|---|---|---|---|---|
| **agent (`zeta` / `zetacode`)** | `zeta`, `zetacode` | 单进程本地 agent，或 attach 到可选 host；含 Team、Rooms、IM 模式 | Bun + TS | `packages/coding-agent/` | `@linxiraos/zeta` |
| **zetaide** | `zetaide` | 终端 IDE；当前为 TUI，未来 Rust GUI 需要独立 renderer 与 ADR | Rust `termide/`（ratatui + crossterm）+ `@linxiraos/editor` | `termide/crates/*` | `ide-publish.yml` → `@linxiraos/ide` |
| **Zeta Terminal** | `terminal/` | 终端产品线；TSP 是呈现协议 | 独立 Electron/Vite/Go 工具链 | `terminal/` | 独立 Terminal 发布线 |

## 可选 `zetacode serve` 与外部页面

`zetacode serve` 是可选的 headless backend / API host。它可负责共享/常驻会话、
IM 入口、2FA、远程客户端、Terminal 集成和范围受控的外部页面；它不是单进程
`zeta` 的前置条件，也不接管 Team 逻辑。外部页面是复杂交互的保底，不是另一个
产品面：

| 页面 | 路由 | 数据 |
|---|---|---|
| Team | `/pages/team/` | `team.*` host ops / gateway |
| Rooms | `/pages/rooms/` | `rooms.*` / IRC |
| IM | `/pages/im/` | channels 后端 |
| Models | `/pages/models/` | 模型控制快照 |
| Board | `/pages/board/` | `/api/board*` |
| Stats | 独立 `packages/stats` | 自有 `/api/*` |

- 源码在 `terminal/frontend/zeta-pages/`，是 React/Vite 页面应用；构建到
  `dist/zeta-pages`，由 `zetacode serve` 在 `/pages/*` 同源托管。
- 复用 serve 的 auth/CSRF/WS；`identity.pages` 发布 URL；`zetacode pages open` 打开。
- 不 import Work Studio shell；不恢复 Electron/desktop 页面壳。
- 新页面需要单独裁决；这些页面不是 TSP 的替代，也不构成第四个产品。

## 边界

- `terminal/` 是独立工具链，不入根 workspace、根 lockfile 或根 CI。
- `packages/stats` 保持独立。
- `retired/zetawork/`、`desktop/`、`retired/web-app/`、`retired/web-ui/` 已放弃：
  它们不是 `zetacode`、`zetaide`、Zeta Terminal、MyGo、TSP host/renderer 或
  `zeta-pages`，不构建、不发布、不被产品 import、不进入 CI。原工作负载见
  [`document/archived-surfaces.md`](../../archived-surfaces.md)；只使用这四个路径名。
- Zeta Terminal 的前端替换目标是 MyGo；MyGo 不属于上述归档产物，也不替代 `zetaide`。
- `zetacode serve` 里的 `pages-host` 是后端 API 基建；不是产品面。
