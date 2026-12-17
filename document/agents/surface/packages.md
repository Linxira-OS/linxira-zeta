<!-- 从根 AGENTS.md 原文移出（2026-10-25 精简，未改写）。包清单与插件目录约定。 -->

# 包清单与插件目录

### Package Structure

| Package                 | Description                                                                             |
| ----------------------- | --------------------------------------------------------------------------------------- |
| `packages/ai`           | Multi-provider LLM client with streaming support                                        |
| `packages/catalog`      | Model catalog: bundled models.json, provider descriptors, model identity/classification |
| `packages/agent`        | Agent runtime with tool calling and state management                                    |
| `packages/coding-agent` | Main CLI application (primary focus)                                                    |
| `packages/tui`          | Terminal UI library with differential rendering                                         |
| `packages/natives`      | Bindings for native text/image/grep operations                                          |
| `packages/stats`        | Local observability dashboard (`stats` 子命令；`zeta-c` 连字符 bin 已删除)              |
| `packages/omptype`      | `@linxiraos/zeta-schema`：ArkType-compatible schema validation with a lazy JIT runtime (2026-11-05 由 `pi-omptype` 改名) |
| `packages/snapcompact`  | `@linxiraos/zeta-compact`：Bitmap-frame context compression for vision-capable LLMs (2026-11-05 由 `pi-snapcompact` 改名) |
| `packages/utils`        | Shared utilities (logger, streams, temp files)                                          |
| `crates/pi-natives`     | Rust crate for performance-critical text/grep ops                                       |
| `packages/channels`     | IM channel adapters (WeChat/Feishu/Telegram) + ChannelHost coordinator, embedded in `zeta serve` |
| `packages/wire`         | RPC/event wire protocol between clients (sdk) and the agent runtime                    |
| `packages/mnemopi`      | Memory/recall subsystem consumed by the agent runtime                                   |
| `packages/metaharness`  | Eval harness plumbing (internal; rides the version line, rarely user-visible)          |
| `packages/browser-relay`| Browser relay companion package for the web extension                                   |
| `packages/export-web`   | Standalone HTML export viewer assets (tool cards + traces)                              |
| `packages/typescript-edit-benchmark` | Internal TS edit-path benchmark (dev only)                                   |

---

`retired/web-app/`（旧 Work Studio 渲染器）与 `retired/web-ui/`（冻结快照）都只作历史参考，
不构建、不发布、不被产品 import。当前兜底页面在 `terminal/frontend/zeta-pages/`，
是 Terminal 独立工具链的一部分，不属于根 Bun workspace。落点规则见 `code-locations.md`。

所有 upstream 的固定 tag/commit 与状态见 `document/upstream-baselines.md`；
`termide/`、OMP 与冻结的 `retired/web-*` 各有一行。

### `plugins/` — 插件目录（两层）

插件代码/登记一律放 `plugins/`，不放 `packages/`（`packages/` 是随产品一起
构建发布的运行时包；插件是可独立安装的扩展单元）。完整体系见
`document/plugin-system.md`。

- **`plugins/examples/example-panel/`** — 唯一内置自进化示例：`plugin.json` 声明
  `"distribution": "bundled"`，由 `scripts/builtin-plugins.ts` 复制/嵌入到 npm 包与
  Terminal 携带的 `zetacode` 二进制，运行期以 `example-panel@builtin` 安装为 disabled。
  它用于展示工具、斜杠指令、声明式面板与 web 页，便于 agent 适配用户工况自我扩展。
- **`plugins/community/`** — 社区插件层：只放机器可读的指针文件
  （`<plugin-id>.json`/`.toml`：source/publish/install/compat/category），
  不放代码。
- **惯例**：插件目录自带 `plugin.json`（清单）、`README.md`、`test/`；内置目录由清单
  `"distribution": "bundled"` 派生，不维护人工 `INDEX.md`。不存在官方插件目录或官方
  插件发布腿；社区插件只登记指针文件。

