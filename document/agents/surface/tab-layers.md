# 标签层级与归属（tab layers）

本文只定义**名称**和**每一层归谁**。视觉样式见 `design-tokens.md`，页面路由见
`code-locations.md`。

## 三层，不要混用

| 层 | 固定名称 | 代码实体 | 所有者 | 出现位置 |
|---|---|---|---|---|
| L1 | **Terminal tab**（一级 / big tab） | `TabEntry` + `native/shell/renderTabs`（顶部栏）或左侧栏终端行 | Zeta Terminal（wavesrv `Tab`） | Tiled：终端窗口最上方；Sidebar/Studio：左侧栏 |
| L2 | **Session tab strip**（二级 / 会话标签条） | 后端 `SessionTabsRegistry`；TUI 侧 `SessionTabs`（`packages/coding-agent/src/ui/components/session-tabs.tsx`），浏览器侧 `SessionTabStrip`（`terminal/frontend/zeta-pages/TabStrip.tsx`） | `zetacode serve` 的 tabs 注册表（`tabs.list/activate/close/open`） | 连接模式的 agent 壳层；页面 App 头部 |
| L3 | **Page nav**（页面导航） | `zeta-pages/App.tsx` 顶部的 page 链接 | zeta-pages | 仅页面内 |

- L1 与 L2 **不是同一种东西**：L1 是终端自己的工作区标签，L2 是 agent 会话标签。
- L3 不是标签层，只是页面内导航，不参与任何“打通”。

## 渲染规则（单一所有者）

1. **每个宿主只渲染一次 L2**。TUI attach 到 host 时由 TUI 壳层渲染；页面
   （浏览器/手机）由 `SessionTabStrip` 渲染；同一屏不允许出现两条 L2。
2. **Zeta Code 在 TSP 宿主内不渲染 L2**。终端已经有 L1/L2 外壳时，agent 的
   `SessionTabs` 必须不挂载（`setBackendTabs(undefined)`），否则会与终端标签重复。
   是否把 L2 会话映射进终端自己的面板标签（pane tab），是 Terminal 的可选增强，
   但**永不映射进 L1**。
3. **L1 永不显示 agent 会话**。agent/页面不得创建、关闭或重排 L1。
4. **页面内不出现 L2 之外的第二条会话条**；页面 chrome 与宿主 chrome 二选一。
5. **L1 每个标签只出现一次**：Tiled 顶部栏和 Sidebar/Studio 左侧栏互斥
   （ADR-0205）。左侧栏在 Tiled 只放工作区与会话，永不重复 L1。

## 点击与命令的归属

- L1 点击：终端切换工作区标签，与 agent 无关。
- L2 点击：`tabs.activate`（同一 host 的会话切换）；关闭只关视图，不杀会话。
- 路径/工作目录点击：见 `document/adr/0198-mode-aware-cwd-and-tab-ownership.md`
  —— standalone 改真实工作路径，attached 改前端连接的会话。
