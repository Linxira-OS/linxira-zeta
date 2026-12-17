# Zeta 插件系统设计

> 内部设计文档，未打包。当前插件体系：用户/第三方插件（npm、git、本地 link、marketplace）+
> 一个随产品分发的内置自进化示例 `example-panel`。不存在官方插件类别或发布腿；
> `pi-messenger` 已退役（见 [ADR-0158](./adr/0158-builtin-example-plugin-and-self-evolution.md)）。
>
> Agent 创作/dev 插件、`plugin_manager` 工具和页面宿主协议见
> [`agent-authored-plugins.md`](./agent-authored-plugins.md) 与 [`docs/plugins.md`](../docs/plugins.md)。

## 目标

1. 用户可选插件可从 npm、git 或本地目录安装/链接；桌面/Web 与 CLI 共享同一插件根和 lockfile。
2. 插件清单与查询统一：同一份 `plugin.json`/`package.json` 被 CLI、会话加载器与宿主消费。
3. 内置插件只作为**自进化示例/模板**随产品分发，不是“官方插件”体系：
   - `plugins/examples/example-panel/` 是仓内源码；
   - `"distribution": "bundled"` 让它进入内置 `builtin` 目录；
   - `scripts/builtin-plugins.ts` 把源码树与清单快照复制到 npm 包 `dist/builtin-plugins/`；
     `bundle-dist.ts` 与 `compile-binary.ts` 同时把源码 payload 嵌入 npm bundle 与
     `zetacode` 二进制（Terminal 发布携带该二进制），因此离线即可物化；
   - Terminal payload 另有 `dist/builtin-plugins/` 旁路副本，运行期优先读嵌入/磁盘源。
4. Agent 可通过 `plugin_manager` 的 dev 生命周期在会话内 scaffold/validate/load_dev/reload/discard
   自己的插件（工具 + 斜杠指令 + hooks），适配用户实际工况改进 harness；prompt 见
   `skills/official/creator/SKILL.md` 和 `packages/coding-agent/src/prompts/tools/plugin-manager.md`。

## 仓库布局

```
plugins/
├── examples/
│   └── example-panel/            # 内置自进化示例（distribution: bundled）
│       ├── plugin.json            # 清单：id/name/description/source/category=example/distribution
│       ├── package.json           # @linxiraos/example-panel + zeta manifest
│       ├── index.ts               # tool + slash command
│       ├── data/ locales/ pages/  # 三层产物与 i18n
│       ├── README.md AGENTS.md
│       └── test/
└── community/                     # 社区插件指针文件，不放代码
```

- `plugins/community/` 只放机器可读指针（`<plugin-id>.json`/`.toml`：source/publish/install/compat/category）。
- 不再有 `plugins/official/`、官方插件目录或官方插件发布腿；`example-panel` 不是 npm 独立包，
  它随 `@linxiraos/zeta` npm 包和 Terminal 二进制分发。

## 清单字段

```jsonc
{
  "id": "example-panel",
  "name": "Example Panel",
  "description": "Built-in self-evolution example ...",
  "source": "https://github.com/linxira-os/zeta/tree/main/plugins/examples/example-panel",
  "distribution": "bundled",        // 进入内置 builtin 目录
  "compat": { "zeta": "^1.3.0" },
  "unuse": false,
  "category": "example"
}
```

- `distribution: "bundled"` 的插件由构建期 `scripts/builtin-plugins.ts` 读取；
  运行期首次 `plugin list` / `discover` / `enable` 从源码或嵌入 payload 离线复制到插件缓存，
  写入 `installed_plugins.json`（id `<id>@builtin`）且 `enabled: false`，启停始终显式。
- 一次性种子记录在 `<plugins>/.builtin-plugins-seeded.json`，用户卸载后不会被重新装回。
- `plugin.json` 的 `publish` 只在无源码时作为 npm fallback 提示；内置示例有源码/嵌入 payload，
  不依赖独立 npm 发布。

## 插件宿主 i18n（已实现）

实现位于 `packages/coding-agent/src/extensibility/plugins/locales.ts` 与
`extensibility/extensions/runner.ts`（按扩展注入 `ctx.t()`）。

- 清单 `locales?: { zh?: string; en?: string }` 值为相对插件根路径；缺省时回落
  `locales/{zh,en}.json`。
- loader 解析时校验路径/语言标签；JSON 损坏或值非字符串记 warning 并跳过该语言。
- `ctx.t(key, fallback?)` 注入该插件扩展的 event handler、tool `execute`、command、shortcut；
  查找顺序 当前宿主语言 → `en` → `fallback` → `key`，语言切换实时生效。

## 三层模型（2026-10-20）

插件产物固定为三层；判据是**插件产物是哪一类**，不是插件用什么语言写的。

```mermaid
graph LR
  P[插件目录<br/>plugin.json + TS 源码 + HTML] --> B[① 行为<br/>工具/命令/钩子]
  P --> D[② 声明式面板<br/>ui.panels: list/form/chart]
  P --> H[③ web 页<br/>pages/*.html]
  B --> CORE[会话进程内<br/>任何前端都消费]
  D --> NATIVE[Rust 宿主原生渲染<br/>zetawork GUI 右栏「插件」]
  H --> WEBUI[web-ui 插件宿主<br/>/plugins/view/&lt;plugin&gt;/&lt;page&gt;]
  WEBUI --> WV[GUI 插件栏 webview<br/>同一 URL]
```

| 层 | 产物 | 执行/渲染方 | 依赖 | 例子 |
|---|---|---|---|---|
| ① 行为 | 工具、命令、钩子、消息 | 会话进程内的 TS 扩展；GUI/TUI/CLI 都通过 Host 消费 | 无前端依赖 | `example_panel_data`、`/example-panel` |
| ② 声明式面板 | `plugin.json` 的 `ui.panels`（`list`/`form`/`chart`） | 有原生渲染器的宿主 | 不需要 `zetacode serve`、不需要 webview | 任务表、设置表单、状态柱状图 |
| ③ web 页 | 插件包内任意 `.html` | web-ui 插件宿主，GUI 插件栏用 webview 打开同一 URL | 需要 web-ui（由 `zetacode serve` 起） | `pages/index.html` |

### 选层决策表

| 你要做的事 | 选哪层 | 依据 |
|---|---|---|
| 模型/用户要触发的**动作**（读写文件、调 API、编排代理） | ① 行为（工具或命令） | 插件唯一能改变状态的地方；前端只消费 |
| 在窗口里看到结构化数据（表格/键值/图表） | ② 声明式面板 | 声明即可原生绘制；无 webview/第二 HTTP 服务 |
| 需要任意 HTML/JS/CSS 或已有网页 | ③ web 页 | 任意页面无法原生化 |
| 同时要原生面板和网页 | ①+②+③ 同时声明 | `example-panel` 就是 |

### ② 的清单契约

```jsonc
// plugin.json
{
  "ui": {
    "panels": [
      { "id": "tasks", "title": "Tasks", "kind": "list",
        "source": { "tool": "example_panel_data", "args": { "panel": "tasks" } },
        "columns": ["id", "title", "owner", "state"] },
      { "id": "settings", "title": "Settings", "kind": "form",
        "source": { "tool": "example_panel_data", "args": { "panel": "settings" } } },
      { "id": "throughput", "title": "Tasks by state", "kind": "chart",
        "source": { "tool": "example_panel_data", "args": { "panel": "throughput" } } },
      { "id": "guide", "title": "Guide", "kind": "html", "entry": "pages/index.html" }
    ]
  }
}
```

- `kind`: `list` | `form` | `chart` | `html`。
- `source: { tool, args? }` 是一次工具调用，不是 HTTP 路由；`html` 用 `entry` 指向
  `/plugins/view/<plugin>/<entry>`。
- `columns` 只对 `list` 有意义；`id` 匹配 `[a-z0-9][a-z0-9-]*` 且插件内唯一。
- 校验：TS 侧 `parsePluginUi`（`packages/coding-agent/src/extensibility/plugins/parser.ts`）；
  清单可在 `package.json#zeta.ui` 声明；非法块记 warning 并丢弃。
- 数据契约：`list → { rows }`，`form → { fields: [{key,label,value}] }`，
  `chart → { points: [{label,value}] }`；`form` 的 `label` 由插件用 `ctx.t()` 本地化。

## 依赖关系规则

- 插件直接持有 `@linxiraos/*` 依赖/import；不依赖发布时临时改写，不包含上游 `@earendil-works/*` peer。
- 插件版本不强制跟随 Zeta 发布版本；内置 `example-panel` 随产品构建嵌入，不存在独立发布腿。
- `scripts/publish-missing-packages.ts` 只用于核心 runtime 包缺口的本地补发；已退休的
  `@linxiraos/pi-messenger` 不再出现在发布线、构建、CI 或安装链路。

## 发布与查询

- 用户插件：npm trusted publishing 或源码/本地 link；marketplace 由用户自行添加。
- 内置插件：`@linxiraos/zeta` npm 包携带 `dist/builtin-plugins/` 与嵌入源；Terminal 发布的
  `zetacode` 二进制嵌入相同 payload，并在 payload `dist/builtin-plugins/` 携带副本；
  `zeta-plugin-example-<version>.zip` 仍随 Zetacode release 作为可解压示例环境。
- 内置目录 `builtin` 为保留名，不能由 `plugin marketplace add` 创建；`builtin` catalog 由清单派生，
  不人工维护 id 列表。

## 社区插件准入

1. 外部贡献者提交 PR（插件清单 + 依赖关系说明）。
2. 准入 CI 校验依赖指向 `@linxiraos/*`、peer 解析与加载冒烟。
3. 评审通过后只加入 `plugins/community/` 指针登记，不把第三方源码并入仓内第一方目录。

## 未决问题

- 插件商店 UI 交互细节与桌面签名/校验尚未定。
- 社区插件准入 CI 的最终形态待定。
- 内置示例是否需要在未来增加更多 agent 自举模板由产品决定；当前 `plugin_manager` dev 生命周期
  已提供会话内自扩展能力。
