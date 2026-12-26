# Zeta Development Rules

我们的主力平台一等公民是 linux，我们自己的 linxira 发行版，基于 arch linux。win 的开发是二等公民，macos 滚一边去。（用户批注）

> **本文件只放每次会话都要生效的规则。** 操作细节在 `document/agents/` 与 `document/`，
> 遇到对应问题时按 §11 索引去读，不要在这里展开。

## 0. 用户术语约定

- 用户说 **“ZETA”**：指**非连接模式**（standalone 单进程本地 agent）。
- 用户说 **“zeta code” / “Zeta Code”**：指**连接模式**（TUI/前端 attach 到运行中的
  `zetacode serve`/host，多标签页与运行状态共享后端）。
- 这是用户口语的固定指代，不改变 §2 的产品名与架构定义；遇到这两个说法按上述模式理解。

## 0.1 运行模式（两条轴）

- **会话执行模式**（`ModeId`）：默认 Coding（无 mode）/ **Plan**（`/plan`；`/plan-ultra` 是 Ultra Plan）/ **Goal**（计划批准后自动进入，或 `/goal`）/ **Vibe**（`/vibe`，director）/ **Team**（`/team`，项目 main + Vibe workers）。
- **工作区角色**（不是 `ModeId`）：Coding Agent（项目 cwd）/ **Personal Harness**（`~/.zeta/workspace`，`AGENTS.md` + `PERSONA.md` + memory，IM/chat box/role-play 表面）/ Team（项目 main）。
- Plan 批准后进入 Goal；Ultra Plan 是 Plan 的深度工作流，不是独立模式。
- Personal Harness 的 chat/role-play/IM 都是该工作区的表面，不新增模式、不新增存储。
- 细节：`docs/agent-modes.md`、`docs/plan-approval.md`、`docs/vibe-mode.md`。

## 1. 方向与上游

Zeta 的运行时源自 OMP 的 19.3.0 分叉；终端呈现层是 Wave Terminal 下游，并以
Zeta Terminal 作为 TSP 的开源实现。运行时树、包布局、Bun 工作流、内部
`@linxiraos/*` 包名刻意跟随 OMP，便于阅读、对照和手工移植，不承诺上游更新可以合并。
上游角色固定：

| 上游 | 角色 |
|---|---|
| OMP（`omp-upstream`） | 运行时只读参考树；19.3.0 是最后一棵完整上游树，之后不再把上游提交、测试或整树变更并入 Zeta，见 ADR-0108 |
| Wave Terminal（`wavetermdev/waveterm`） | **Zeta Terminal**：`terminal/` 的 Apache-2.0 快照；按 `terminal/ZETA-FORK.md` 的 named snapshot 导入，不复用其 Git 历史 |
| TermIDE（`termide/termide`） | `zetaide` 与内置编辑器的 vendored 上游；按自己的 release tag 独立同步（`termide/VENDOR.md`） |
| Pi（`pi-upstream`） | 语义移植来源；永不直接 merge（`port/pi/<scope>` 分支） |
| Pi Web（`pi-web-upstream`） | Web 特性的语义移植来源（`port/pi-web/<scope>` 分支） |
| OMP Web（`omp-web-upstream`） | **冻结**：`retired/web-ui/` 只作快照（2026-11-05 起非产品面），不再同步 |
| OMP Studio（`the-snowpear/omp-studio`） | 已退出产品面；归档，不再同步或作为上游输入 |

分支：`main` = 产品分支；`sync/omp` = 上游未改镜像（只快进，永不并入 `main`）。
`retired/zetawork/`、`desktop/`、`retired/web-app/`、`retired/web-ui/` 已放弃：它们不是
`zetacode`、`zetaide`、Zeta Terminal、MyGo、TSP host/renderer 或 `zeta-pages`，不构建、
不发布、不被 import、不进入 CI；原工作负载见 `document/archived-surfaces.md`。只使用这四个
路径名，不使用统称。`zetacode serve` 是 headless backend；呈现层是
`terminal/frontend/app/view/term/tsp/`（开源 TSP host）。

`temp/` = 仓库内 scratch（gitignore，永不提交）：外部参考克隆 + 自己的 worktree
（`temp/<topic>`）。**必须在仓库路径内**，绝不用系统临时目录（重启即清空）。

## 2. 产品不变量（有门禁的部分自动拦，其余靠自觉）

- **新增前先查已有；能改造就不新增。** 用户要求新增功能、工具、设置、页面、命令或配置项时，
  必须先检索仓库里的同类概念与现有落点，优先复用或扩展现有 surface。发现概念相似时，
  先向用户解释现有能力并反驳重复新增；只有现有 surface 无法安全扩展时才新建，并在计划/提交
  里列出检索过的路径与复用决定。禁止静默加第二套。
- **Agent 自主性是默认组织原则。** Zeta 不把三省六部、企业部门或项目管理层级
  映射成运行时制度。main 或 root agent 是会话根、生命周期锚点和结果整合点，不是
  隐藏管理者。worker、persona、role 都表示任务契约与能力范围，不表示职位。Agent
  在自己的 workspace、scope、lease 和预算内可以直接发现、拆解、执行、通信，并创建
  会话级脚手架或插件。系统只强制安全、隔离、资源、可恢复性、不可逆外部副作用和
  结果验收。不得新增第二调度器、隐藏管理层或仅因层级而拥有的权限。依 ADR-0112，
  每个 group/round 可有一个明确、临时的功能协调者，负责当前轮次的路由和计划；它不
  拥有其他会话，也不取得额外权限，计划仍按该 ADR 由用户确认。
  任何 `main-only` 或按嵌套深度限制的规则，都必须指出具体的安全、数据、生命周期或
  外部副作用原因，并优先表达为能力、scope、lease 或预算约束。

- **YOLO 是默认。** `tools.approvalMode` 默认 `yolo`
  （`packages/coding-agent/src/tools/settings.ts`；`tools/approval.ts` 未设置时也回退
  `yolo`）。**不要再加审批层**——不为路径、不为内容类别、不为"看起来危险"。产品能
  判断的取保守标准值并说明，别把判断推给用户；只有用户才能定的产品选择才问。
- **提权不持久化。** sudo/UAC 只走两条用户同意的路径（`pty: true` 的交互覆盖层，或弹出的提权终端），先试非提权；提权前说出确切命令，永不持久化提权或凭据。
- **不弹黑框。** GUI 父进程 spawn 的控制台程序一律隐藏：Windows `windowsHide: true`
  （Node/Bun）或 `CREATE_NO_WINDOW`（`std::process::Command`）。产品自启的 helper
  （serve、daemon、git 探测、LSP/MCP、eval、更新器）全静默，日志进
  `~/.zeta/run/daemon.log`。只有测试可以开可见终端。
- **产品面。** `zeta` = 完整单进程本地 agent（session、工具、Team 都在本进程）；
  `zetacode` = CLI/TUI agent（含 Team/IM 模式，可本地、attach 或启动 host）；
  `zetaide` = Rust 终端 IDE（当前 TUI，未来 GUI 需独立 renderer/ADR）；
  **Zeta Terminal** = `terminal/` 的 TSP 终端产品线，其前端替换目标是 MyGo，
  MyGo 不是归档产物。`zetacode serve` 是**可选**的 headless backend/API，负责
  共享/常驻会话、IM 入口、2FA，并托管范围受控的 Resume/Team/Rooms/IM/Models/Board
  页面；这些页面是保底，不是第四个产品面。`retired/zetawork/`、`desktop/`、
  `retired/web-app/`、`retired/web-ui/` 已放弃，不构建、不发布、不被 import；
  详细边界见 `document/agents/surface/surfaces.md` 和
  `document/archived-surfaces.md`。
- **Agent 进程形态（ADR-0139）。** 单进程 `zeta`/`zetacode` 是完整形态；`serve`
  可选。Team 永远在 agent runtime 内（由 serve 托管会话时也一样），不是 serve
  控制面功能。IM 每个外部账号只能有一个机器级 owner，只有 serve 加载 channel
  adapter；standalone 进程绝不监听 IM。2FA 状态只在 serve。`zeta` 裸启动不隐式
  启动或发现 host。standalone TUI 是验收基线，attach/TSP 的显示缺陷不能反过来
  改变单进程语义。详见 `document/adr/0139-standalone-first-serve-optional.md`。
- **品牌面不许被上游改回。** `.zeta` / `~/.zeta`；**已发布 bin 名**保留
  `zetawork` / `zetacode` / `zetaide`（`zetawork` 是 `@linxiraos/main` 的暂停面，
  不代表产品形态）；内部文档协议 `zeta://`；npm scope `@linxiraos/*`；release 资产名
  `zeta-cli-*`（**不跟 bin 名**）；OTLP `service.name` = `zeta`；遥测导出硬关闭
  （`TELEMETRY_EXPORT_ENABLED = false`，没有开关）。启动字符画 `ZETA_LOGO` /
  `ZETA_WORDMARK` / `ZETA_SUBLINE` **永久冻结**，判据是
  `bun scripts/brand/brand-check.ts`（手改一个字符即红）。
- **冻结的是"对方契约"，不是我们的记号**（2026-11-02 裁定，此前一条笼统"保留"正是
  误扫与文档打架的根源）：
  - **绝对冻结**（改了对面就认不出）：Stencil OIDC 的 `client-id "omp"` 与 issuer/scope、
    `catalog.stencil.so`、`docs.stencil.so/tern/protocol/`、judgment 上行 payload 的
    `__omp_judgment_images`。`my.omp.sh` 的 `DEFAULT_RELAY_URL` 随协作功能于 2026-11-07
    完全退役，不再随包发布。
    `icon.pi`、latex π 是 pi-provider 图标，非品牌。
  - **内部标识一律 `__zeta*`**：eval 沙箱全局、注入用户页面的 global、TUI/native 握手、
    legacy 垫片标记。此前只扫了一半（`__omp_with_call_site__`、`__omp_tool_bridge__`、
    `__ompLegacy*` 等仍在上游名下），扫齐清单见 `document/agents/brand/registry.md`
    §「待扫清单」；代价是每次同步多解冲突，接受。
  - **用户可见配置只走 Zeta 名**：`ZETA_AUTH_BROKER_*`、`ZETA_AUTORESEARCH_DB_DIR`、
    `ZETA_CONVERSATION_PARSER_REUSE`、`ZETA_HARMONY_DEBUG`、`ZETA_NO_WEBP`、
    `ZETA_PROFILE`（以及 `ZETA_WORKTREE_DIR`）没有旧名回退；`.omp-plugin` 清单目录与
    `zeta-plugins` provider 别名已删除，只认 `zeta-plugins` 与 Zeta 扩展包。上游状态目录
    （`~/.omp` 的 models/credentials/dotenv）**一律不读**，没有 `ZETA_OMP_COMPAT`
    之类的开关；迁移只能由用户显式复制文件完成。
  - **共享端点归台账管**：`my.omp.sh` 的协作中继常量随 live-session 协作于 2026-11-07
    完全退役，产品不再发布任何中继端点；分享上传面已于 2026-11-02 退役（`/share` 只把
    脱敏后的转录稿交给 agent 走 GitHub 发布，不再上传）。`check-shared-infra` 只钉落点、
    **不设期限**——"有门禁"不等于"会删除"。
- **原生与外来配置分界**（2026-11-02 裁定）：`.zeta/**`、`AGENTS.md`、内置 system
  prompt 是 Zeta 的原生标准；`.claude/**`、`CLAUDE.md`、`.codex/**`、`.gemini/**`、
  `.cursor/**` 等是外来配置。外来**项目级**来源默认不加载，必须有显式用户同意；
  外来 `.claude/SYSTEM.md` / `SYSTEM_TEMPLATE.md` **永不自动替换**基础提示（只能
  预览后复制到 `.zeta`）。详见 `document/external-sources-and-tool-exposure.md`。
- **工具暴露有档位**：超级简（4）/ 极简（5）/ 标准（12，引导页默认）/ 完整。
  未启用工具不注册、不列 `xd://` 目录；agent 只能走审批请求开启，不能静默改自己的
  工具集。统一关闭机制是 `tools.disabled`，不要再为每个工具加一个开关。

行级注册表与合并后恢复清单：`document/agents/brand/registry.md`。

## 3. 默认上下文

未特别说明时，"agent" 指 `packages/coding-agent/` 的实现；工作对象默认是这个包。
（它是 CLI 工具，不是当前会话的助手。）

## 4. 代码落点

| 写什么 | 放哪里 |
|---|---|
| 外部页面（Resume/Team/Rooms/IM/Models/Board） | `terminal/frontend/zeta-pages/`；React/Vite；构建到 `dist/zeta-pages`，由 `zetacode serve` 的 `/pages/*` 托管 |
| 后端操作 / 兜底页面 host 契约 | `packages/coding-agent/src/server/pages-host/`（`ops/` 一家族一文件；`zeta-server.ts` 只做路由分派） |
| 页面静态服务 | `packages/coding-agent/src/server/pages-web-app.ts`（只服务构建产物；不是产品渲染壳） |
| Gateway REST handler | `packages/coding-agent/src/server/web-gateway/`（路由在 `web-gateway.ts`） |
| 频道 / 机器人运行时 | `packages/coding-agent/src/channels/` |
| 配置层（web.yml） | `packages/coding-agent/src/config/web-config.ts` |
| zetaide / vendored TermIDE | `termide/`；面板库只在这里维护 |
| **Zeta Terminal**（Wave Apache-2.0 fork，产品线） | `terminal/`；独立工具链，不入根 workspace；走自己的 CI/发布线（ADR-0098/0100）；先读 `terminal/AGENTS.md` |
| `@linxiraos/editor` npm 面 | `editor/` |

归档 GUI/桌面目录只作参考，不得成为产品构建入口或 import `packages/*` 源码。

Catalog 值（models、identity、descriptors、cache）从 `@linxiraos/pi-catalog/<module>` 引；
`@linxiraos/pi-ai` 只导出它自己签名用到的类型，别经它拿 catalog 值。

插件代码与登记一律放 `plugins/`（`official/` 放源码，`community/` 只放指针），
不放 `packages/`。体系见 `document/plugin-system.md`。

展开版：`document/agents/surface/code-locations.md`、`document/agents/surface/surfaces.md`。

## 5. 文档边界

- `docs/` = 随产品打包的运行时文档（`zeta://docs`）。**新特性必须写进 `docs/`**——
  子命令、标志、扩展 API、工具、内部 URL 面，不能只留 CHANGELOG 或代码注释。
  文档落点（扩已有页面 vs 新建文件/路径）按 `document/dev-conventions.md`
  §Runtime Docs Placement 判定；新顶层页面必须登记进 `docs/zeta-features.md`。
- `document/` = 内部开发 / 流程 / 架构文档，永不打包。只放四类：① 当前执行计划
  （新计划生效即删旧，一律不并存）；② `roadmap.md` 的未开发规划；③ 架构设计文档；
  ④ `document/agents/`（从本文件移出的操作知识，见 §10）。
- 移动 `docs/` ↔ `document/` 要清理所有交叉引用；已发布 CHANGELOG 条目不可变。
- **待定调查台账**：任何挂起/未决、且关联 ADR 或产品提案的调查，必须登记在
  `document/pending-investigations.md`（状态、ADR/提案链接、什么证据或 owner
  裁决可结案）；解决后及时更新状态或关闭。该文件只做索引，不复制需求台账或
  `roadmap.md`。

**计划纪律**：计划是执行规格，不是设计文档
（产品侧教义：`packages/coding-agent/src/prompts/system/plan-mode-active.md`）。
决策完整 > 简短——留下实现者要自己再选一遍的计划等于失败；Non-Goals / Alternatives /
Risks 之类填充是噪声。计划文件写进会话 artifacts（`local://` → `~/.zeta` 下），
**不进仓库工作树**；开启 Tracking 时由 tracking 层镜像到 `<project>/.zeta/tracking/`
（唯一项目内副本）。落地后删除，结论沉淀进本文件或 `roadmap.md`。

## 6. 上游源码参考（硬约束）

上游是**只读参考**，不是同步源、不是合并源、不是 PR 来源。没有定期同步。
用户必须点名确切 tag/行为；不得推断“最新”，不得把上游 `main` 当输入。

> **2026-12-01 用户裁决（ADR-0108）：产品线在 OMP 19.3.0 分叉。**
> 19.3.0 是最后一棵完整上游树；`omp-upstream/main` 和 v19.4+ 永远不进入 Zeta。
> 上游 PR、commit、文件、diff、测试都不进入 Zeta 的 Git 历史。
> 我们只读上游源码/发布说明，然后在 Zeta 自己的文件里**手工实现行为**，用 Zeta 自己
> 的测试证明；即使照着上游代码抄写，也不执行任何上游代码迁移。
> 呈现层（`packages/tui`、`packages/wire/src/tsp.ts`、`coding-agent` 的 `src/ui/**` 与
> `src/modes/**` 呈现控制器、`terminal` TSP host/renderer）归 Zeta 自有，只做 Zeta
> 自己的实现。

- **禁止**：`git fetch`/`clone`/`checkout` 上游到本仓库；`refs/pull/*`；`cherry-pick`、
  `rebase`、`git am`、`apply`、`merge`、整树同步；上游 commit/SHA/文件/diff/测试作为
  代码输入。上游 tag、PR、issue 只作文档 locator，不作为 Git 来源。
- **允许**：阅读上游源码、发布说明、测试意图；在 Zeta 分支上从头实现同样的可观察
  行为，并写 Zeta 测试。只做安全、数据丢失、provider/协议、会话兼容这类自包含修复；
  不搬产品功能、目录数据、提示引擎或展示层。
- **落点**：从 `main` 开短命 `fix/<topic>` 分支或 worktree；只改 Zeta 自有文件；
  先跑该切片测试，再跑 `bun check`；主代理审查后合并回 `main`。
- **“合并”只指 Zeta 分支**：Zeta 分支正常合入本地 `main`；上游代码从不参与这个合并，
  也不产生上游祖先。推送 `main` 用普通 push，不改写历史。
- **台账**：`document/upstream-manual-implementations.md` 只记录“读到什么、Zeta 手工实现了什么、
  哪些 Zeta 测试证明”；不代表回移/合并流程。
- **外部来源门禁是 Zeta-owned 覆盖层**：实现不得把「外来项目级配置默认加载」「外来
  `SYSTEM.md` 自动替换提示」带回。上游若改了 capability 默认值，按损伤类处理并在
  `document/external-sources-and-tool-exposure.md` 记录。
- 用户目录（`C:\Users`/`~/.zeta`/凭据/会话）永不被读写。

**动手前必读**：`document/upstream-manual-implementations.md`（只读参考、手工实现台账与测试证据）。
归档产物边界：`document/archived-surfaces.md`。

## 7. 分支、工作树与推送

- **2026-11-17 用户裁决：后续开发集中在 `main`。** 根 checkout 保持在 `main`，由主代理
  统一编辑、验证、提交与整合；开工先查 `git rev-parse --abbrev-ref HEAD` +
  `git status --porcelain`，保留已有未提交改动，不再默认创建长期 feature/integration 分支。
- **整合所有权不等于运行时管理层级。** 根 checkout 的主会话只负责 `main` 工作树的
  写入和最终验证。子代理在自己的 worktree 或明确的写入 scope 内自主推进，不需要等待
  主会话批准日常判断或逐步汇报。只有跨 scope、凭据、外部发送、发布和不可逆契约才
  需要升级到用户或明确的 Host 边界。
- 子代理需要独立写代码时仍自建短命 worktree：
  `git worktree add temp/<topic> -b <branch> refs/heads/main`；**不推、不合并 `main`、
  不打 tag、不改根 checkout**。主代理回收独有增量与证据后安全清理。
- 历史分支保留作恢复引用；`dev/*` 只能用户开，永不自动并入 `main`。已有 PR 的合并仍由
  用户操作；开 PR 的标题和正文仍须事先批准。
- **源码整合与验收分开记录。** 本轮用户明确要求无论 CI 结果均整合近期独有改动；失败、
  skipped、cancelled 与未执行项如实登记，不因此冒充验收成功。发布仍遵守 §8 的完整 CI 门禁。
- 上游行为实现遵守 §6：只读参考、Zeta 手工实现、Zeta 测试；不拉取上游、不做上游 merge。
- **一轮落地 ≤1 次 push**；在途 run 不推同一分支（先看 `gh run list --branch <b>`）；
  `cancelled` 不是失败也不是通过——**它没有信号**，不得当绿。
- **分支登记**：每条本地分支都要登记在
  `document/agents/workflow/branch-registry.md`（用途 / 负责人 / 何时删）；删之前
  把 SHA 记进退役表。本地门禁 `bun scripts/check-branch-registry.ts`
  （`merge-gate` 的 `branch registry`）会校验。
- 清理：`git worktree remove --force`；有未提交内容先保留登记。**禁止对含
  `node_modules` 的目录 `rm -rf`**（Windows junction 会穿透，等于删源码）——
  用 `bun scripts/safe-remove-tree.ts`。证据 / 产物归档到
  `~/.zeta/parked-evidence/<date>/`，不留在 `temp/`。

展开版（并行代理流程、整合批次、worktree 细节与立规缘由）：
`document/agents/workflow/branches.md`。

## 8. 命令与提交

- 不主动 commit / push / 打 tag / 开 PR，除非用户要求。
- 用 `bun check`，**不要** `tsc` / `npx tsc`。
- Rust 测试用 `bun run test:rs`（nextest + doctest 两段），**不要**直接 `cargo test`。
- scratch 一律进 `temp/`（已 gitignore）；一次性产物永不提交，仓库根只放产品文件。
- 合并 PR 的 commit message：`Merge PR #<number>: <conventional PR subject> (@<author>)`。
- npm 发布面**不存在 token**：一律 GitHub OIDC trusted publishing（无 `NPM_TOKEN`）。
  细节：`document/agents/workflow/release-publish.md`。
- **契约决策先写 ADR。** 改架构分层、公共 API/工具/CLI/wire 契约、数据模型、
  安全边界、依赖/许可承诺、不可逆迁移或发布范围的决策，必须先写 ADR
  （`document/adr/README.md`）并在同一改动补索引行；发布说明引用 ADR ID，
  tag 前核对 ADR → PR → 测试/资产。需求、状态与证据进
  `document/requirements-ledger.md`；intake/WIP/brief/verify/release 规则见
  `document/agents/workflow/execution-contract.md`。
- **发布源提交**：代码提交必须有一次完整 CI 绿；其后若只改文档/CHANGELOG 等
  元数据，可复用该绿提交并用 `release-v2 --no-ci-wait` 直接打 tag 发布，规则与
  允许路径见 `document/release.md` §Release source commits。任何代码/测试/配置/
  生成物变化都必须重跑；取消或跳过不算绿，阈值永不因此降低。

## 9. GitHub 权限

发评论 / 开 issue / 改 PR 描述前，必须把目标和拟发文本给用户看并获批（用户已给出
目标 + 文本即算确认）。"处理 PR 反馈"只授权改代码和起草回复，不授权直接发。授权
resolve 时，回复必须说明改动与验证，经批准后在原 thread 发，**发成功才许 resolve**。
改 PR 不等于授权发无关评论或开 issue。

**开 PR 也是 GitHub 写操作**：标题 + 正文先给用户过目，批准后再 `gh pr create`。
PR 只承担评审与 CI，**合并由用户点**——agent 不自行 merge 自己的 PR。

细节（PR 模板、贡献者原话、changelog 归属）：`document/agents/workflow/github.md`。

## 10. `document/` 目录结构

- `document/agents/` — 从本文件移出的操作知识，**按问题分目录**：`merge/`（同步细节、
  损伤类别、文件所有权）、`brand/`（品牌注册表）、`surface/`（代码落点、包清单、
  终端/页面性能）、`workflow/`（分支、发布、GitHub）。索引见
  `document/agents/README.md`。
- 其余 `document/*.md` — 架构与流程正本（`architecture-layers.md`、
  `merge-playbook.md`、`release.md`、`dev-conventions.md`、`local-ci.md`、
  `upstream-sync.md` 台账等）。

## 11. 索引：遇到什么读哪里

| 遇到 | 读 |
|---|---|
| 上游同步冲突 / 合并后 CI 红 / 损伤排查 | `document/agents/merge/damage-classes.md`、`document/merge-playbook.md` |
| 脚本注释里的 "damage class N" | 同上——编号指 `document/agents/merge/damage-classes.md`（原在根文件） |
| 同步流程、六阶段、合并前核对 | `document/agents/merge/sync-procedure.md`、`document/merge-review.md` |
| 品牌残留、包名 / bin / 资产名 | `document/agents/brand/registry.md`、`document/brand-surface-rules.md` |
| 代码该放哪个目录、包与插件布局 | `document/agents/surface/code-locations.md`、`document/agents/surface/packages.md` |
| 外部页面 / 宿主 `/api/v1/*` / 渲染性能 | `document/agents/surface/code-locations.md`、`packages/coding-agent/src/server/pages-host/index.ts`、`document/agents/surface/web-app-performance.md` |
| 共享视觉 token / 主题存储（TUI/TSP/Web/Stats/MyGo） | `document/agents/surface/design-tokens.md` |
| 标签层级（Terminal tab / 会话标签条 / 页面导航）或要改标签渲染 | `document/agents/surface/tab-layers.md` |
| 分支 / 推送 / 整合批次 / worktree | `document/agents/workflow/branches.md` |
| 发布链、tag、更新日志、版本线 | `document/release.md`、`document/agents/workflow/release-publish.md` |
| 上游 issue→PR→发布哨兵自动化 | `document/agents/workflow/robzeta.md` |
| 日常编码约定（格式、日志、生成物、测试） | `document/dev-conventions.md` |
| 新增用户可见文案 / 本地化 / 生成式标题与摘要 | `document/agents/i18n.md` |
| 本地 CI 镜像与 job map | `document/local-ci.md` |
| 插件体系 | `document/plugin-system.md` |
| 架构（分层、natives、gateway、TUI） | `document/architecture-layers.md`、`document/web-gateway.md` |
| 架构/契约决策为什么这样定（ADR） | `document/adr/README.md` |
| 需求台账：哪些还没做、证据到哪、谁负责 | `document/requirements-ledger.md` |
| 挂起/未决调查：关联 ADR 或产品提案、待 owner 裁决 | `document/pending-investigations.md` |
| 主代理 / worker 执行纪律（intake、WIP、brief、验证、发布门） | `document/agents/workflow/execution-contract.md` |
| 上游移植指南 | `document/porting-from-pi-mono.md` |
| 同步台账 / 历史决策 | `document/upstream-sync.md` |
| CI 问题台账（只记录、批量修） | `document/ci-issue-log.md` |
| GitHub CI 分层 / 哪个 job 该跑或该跳 | `document/ci-tiers.md` |
| 外来配置/工具暴露/提示词归属 | `document/external-sources-and-tool-exposure.md` |
| agent 自创插件 / 页面宿主协议 | `document/agent-authored-plugins.md` |
| super agent / Room / 联系人式群聊 / resident agent | `document/super-agent-rooms.md` |
| 滑动窗口压缩 / memory / taste / tracking 频率与窗口批处理 | `document/context-learning-modes.md` |
| 外部 agent 实现（jcode）评估结论 / 候选工程实践（全部 Deferred） | `document/jcode-evaluation.md` |
