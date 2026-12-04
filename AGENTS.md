# Zeta Development Rules

我们的主力平台一等公民是 linux，我们自己的 linxira 发行版，基于 arch linux。win 的开发是二等公民，macos 滚一边去。（用户批注）

> **本文件只放每次会话都要生效的规则。** 操作细节在 `document/agents/` 与 `document/`，
> 遇到对应问题时按 §11 索引去读，不要在这里展开。

## 1. 方向与上游

Zeta 的运行时是 OMP 下游发行版；终端呈现层是 Wave Terminal 下游，并以
Zeta Terminal 作为 TSP 的开源实现。运行时树、包布局、Bun 工作流、内部
`@linxiraos/*` 包名刻意跟随 OMP，保证上游更新可合并。上游角色固定：

| 上游 | 角色 |
|---|---|
| OMP（`omp-upstream`） | 运行时树；**只按官方 release tag 集成**（§6）；19.3.0 分叉后冻结（最后一棵完整上游树）见 ADR-0108 |
| Wave Terminal（`wavetermdev/waveterm`） | **Zeta Terminal**：`terminal/` 的 Apache-2.0 快照；按 `terminal/ZETA-FORK.md` 的 named snapshot 导入，不复用其 Git 历史 |
| TermIDE（`termide/termide`） | `zetaide` 与内置编辑器的 vendored 上游；按自己的 release tag 独立同步（`termide/VENDOR.md`） |
| Pi（`pi-upstream`） | 语义移植来源；永不直接 merge（`port/pi/<scope>` 分支） |
| Pi Web（`pi-web-upstream`） | Web 特性的语义移植来源（`port/pi-web/<scope>` 分支） |
| OMP Web（`omp-web-upstream`） | **冻结**：`retired/web-ui/` 只作快照（2026-11-05 起非产品面），不再同步 |
| OMP Studio（`the-snowpear/omp-studio`） | **已退出产品面**：只作为 `retired/web-app/` 归档渲染器的来源与 MIT 归属保留（`v0.2.4`）；不再同步，不再作为上游输入 |

分支：`main` = 产品分支；`sync/omp` = 上游未改镜像（只快进，永不并入 `main`）；
`retired/web-ui/` 是独立快照（自己的包管理器与 `AGENTS.md`，不是根 workspace 包，
不得有自己的 GitHub workflow——根 `.github/workflows/ci.yml` 覆盖它）；**2026-11-05
起冻结**（构建门禁 `web_ui_build` 同日退役），不再作为产品 UI。`retired/web-app/` 与
`desktop/` 也于 2026-11-26 退出发布面（ADR-0100），只作归档参考；`zetacode serve`
保留为 headless backend，不再服务 `retired/web-app/dist`。呈现层的新实现是
`terminal/frontend/app/view/term/tsp/`（开源 TSP host），不是 Studio fork。

`temp/` = 仓库内 scratch（gitignore，永不提交）：外部参考克隆 + 自己的 worktree
（`temp/<topic>`）。**必须在仓库路径内**，绝不用系统临时目录（重启即清空）。

## 2. 产品不变量（有门禁的部分自动拦，其余靠自觉）

- **YOLO 是默认。** `tools.approvalMode` 默认 `yolo`
  （`packages/coding-agent/src/tools/settings.ts`；`tools/approval.ts` 未设置时也回退
  `yolo`）。**不要再加审批层**——不为路径、不为内容类别、不为"看起来危险"。产品能
  判断的取保守标准值并说明，别把判断推给用户；只有用户才能定的产品选择才问。
- **提权不持久化。** sudo/UAC 只走两条用户同意的路径（`pty: true` 的交互覆盖层，或弹出的提权终端），先试非提权；提权前说出确切命令，永不持久化提权或凭据。
- **不弹黑框。** GUI 父进程 spawn 的控制台程序一律隐藏：Windows `windowsHide: true`
  （Node/Bun）或 `CREATE_NO_WINDOW`（`std::process::Command`）。产品自启的 helper
  （serve、daemon、git 探测、LSP/MCP、eval、更新器）全静默，日志进
  `~/.zeta/run/daemon.log`。只有测试可以开可见终端。
- **产品面（2026-11-26 裁决，ADR-0100）。** `zetacode` = CLI/TUI agent；
  `zetaide` = **终端 IDE**（Rust termide / ratatui）；**Zeta Terminal** = `terminal/`
  Wave fork 的终端产品线，以 TSP 为呈现协议。**Work Studio / `retired/web-app/` / Electron
  `desktop/` 已退出发布面**，源码归档，不再构建或发布。`zetacode serve` 是
  headless backend/API，并托管 Team/Rooms/IM 的**范围受控外部 HTML 保底页面**
  （ADR-0101；不是第四个完整产品面）。**不存在 Rust UI**：`zetawork-gui` 不是产品面。
  详细边界见 `document/agents/surface/surfaces.md`。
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
| React 组件 / pages / hooks（归档） | `retired/web-app/src/studio/`（2026-11-26 起非产品面；不再构建/发布，只作 Team/TSP 迁移参考） |
| Studio 宿主 `/api/v1/*`（pair / CSRF / query / command / events） | `packages/coding-agent/src/server/studio-host/`（`ops/` 一家族一文件；`zeta-server.ts` 只做路由分派） |
| 旧渲染器静态服务（归档） | `packages/coding-agent/src/server/studio-web-app.ts`（不再随 release 构建；仅保留 API host 时不得启用） |
| Gateway REST handler | `packages/coding-agent/src/server/web-gateway/`（路由在 `web-gateway.ts`） |
| 高交互保底页面（Team/Rooms/IM） | `pages/`（精简 HTML/ESM；由 `zetacode serve` 托管；ADR-0101，不是 Work Studio） |
| 频道 / 机器人运行时 | `packages/coding-agent/src/channels/` |
| 配置层（web.yml） | `packages/coding-agent/src/config/web-config.ts` |
| zetawork（TUI / GUI，**已退役**） | `retired/zetawork/crates/zeta-main/`、`retired/zetawork/crates/zetawork-gui/`（不构建、不发布、不被产品 import） |
| zetaide / vendored TermIDE | `termide/`（**不要**在 retired/zetawork 里重写 vendored 面板库） |
| **Zeta Terminal**（Wave Apache-2.0 fork，产品线） | `terminal/`；独立工具链，不入根 workspace；走自己的 CI/发布线（ADR-0098/0100）；先读 `terminal/AGENTS.md` |
| `@linxiraos/editor` npm 面 | `editor/` |
| Work Studio 桌面壳（Electron，归档） | `desktop/`；2026-11-26 起不构建、不发布 |

依赖方向不可倒：`retired/web-app/`/`desktop/` 已归档，只作参考；`retired/web-ui/` 是冻结快照；
它们都不得成为产品构建入口或 import `packages/*` 源码。

Catalog 值（models、identity、descriptors、cache）从 `@linxiraos/pi-catalog/<module>` 引；
`@linxiraos/pi-ai` 只导出它自己签名用到的类型，别经它拿 catalog 值。

插件代码与登记一律放 `plugins/`（`official/` 放源码，`community/` 只放指针），
不放 `packages/`。体系见 `document/plugin-system.md`。

展开版（含 `retired/web-app/` 与 `studio-host/` 归属、退役前的 desktop/web-ui 内嵌架构）：
`document/agents/surface/code-locations.md`。

## 5. 文档边界

- `docs/` = 随产品打包的运行时文档（`zeta://docs`）。**新特性必须写进 `docs/`**——
  子命令、标志、扩展 API、工具、内部 URL 面，不能只留 CHANGELOG 或代码注释。
  文档落点（扩已有页面 vs 新建文件/路径）按 `document/dev-conventions.md`
  §Runtime Docs Placement 判定；新顶层页面必须登记进 `docs/zeta-features.md`。
- `document/` = 内部开发 / 流程 / 架构文档，永不打包。只放四类：① 当前执行计划
  （新计划生效即删旧，一律不并存）；② `roadmap.md` 的未开发规划；③ 架构设计文档；
  ④ `document/agents/`（从本文件移出的操作知识，见 §10）。
- 移动 `docs/` ↔ `document/` 要清理所有交叉引用；已发布 CHANGELOG 条目不可变。

**计划纪律**：计划是执行规格，不是设计文档
（产品侧教义：`packages/coding-agent/src/prompts/system/plan-mode-active.md`）。
决策完整 > 简短——留下实现者要自己再选一遍的计划等于失败；Non-Goals / Alternatives /
Risks 之类填充是噪声。计划文件写进会话 artifacts（`local://` → `~/.zeta` 下），
**不进仓库工作树**；开启 Tracking 时由 tracking 层镜像到 `<project>/.zeta/tracking/`
（唯一项目内副本）。落地后删除，结论沉淀进本文件或 `roadmap.md`。

## 6. 上游同步（硬约束）

只在需要具体修复 / 特性时同步，**没有定期同步**。用户必须点名确切 tag
（如 `v17.2.11`）；不得推断"最新"，不得用 `omp-upstream/main`。

> **2026-12-01 用户裁决（ADR-0108）：产品线在 OMP 19.3.0 分叉。**
> 19.3.0 是最后一棵完整上游树；`omp-upstream/main` 和 v19.4+ 永不是合并源，不再做
> 整树同步。只接受**显式 PR 级回移**（安全、数据丢失、provider/协议、会话兼容），
> 且必须带上游测试；commit 级、文件级、部分 diff 一律不支持。呈现层（`packages/tui`、
> `packages/wire/src/tsp.ts`、`coding-agent` 的 `src/ui/**` 与 `src/modes/**` 呈现控制器、
> `terminal` TSP host/renderer）归 Zeta 自有，只做 Zeta 自己的实现，不接上游补丁。
> 回移台账：`document/upstream-backports.md`。用户目录（`C:\Users`/`~/.zeta`/凭据/会话）永不被读写。

- 合并前与开始合并时各查一次远端：`git ls-remote --tags omp-upstream refs/tags/<tag>`。
  tag 被重切是正常的——以远端为准，`git fetch --force omp-upstream --no-filter tag <tag>`
  对齐，old→new SHA 记进台账。只有"已开始合并之后才移动"才停下报告，绝不悄悄合完。
- 从 `main` 开短命 `sync/omp-release/<release>`（最好在独立 worktree），对已验证的
  tag 做**真 merge（禁 squash）**；完成后 `git merge-base --is-ancestor <tag-commit> HEAD`
  必须成立。
- 除 ADR-0103 的 PR 级回移外，禁止：上游原始 commit、任意 SHA、单文件、部分 diff、
  cherry-pick、rebase、squash；禁止为省事跳过 incoming 文件。PR 级回移仍须保留
  `cherry-pick -x`/`am -3` 的提交来源并登记台账。
- 测试按**契约**合并：上游同时改实现与测试的，整对接受；不要保留 Zeta 旧断言配新行为。
- **外部来源门禁是 Zeta-owned 覆盖层**：合并不得把「外来项目级配置默认加载」「外来
  `SYSTEM.md` 自动替换提示」带回。上游若改了 capability 默认值，按损伤类处理并在
  `document/external-sources-and-tool-exposure.md` 记录。
- 产品前门（README、logo、名称、主页、安装文档）是 Zeta 的：完整合并后单独做
  branding-overlay commit。
- 每轮同步更新 `document/upstream-sync.md` 台账（baseline、source tag/SHA、Zeta 起点、
  冲突决策、门禁、最终 merge commit）。同步自动化必须要求显式 `--tag <tag>`，拒绝分支名
  与裸 SHA。

**动手前必读**：`document/merge-playbook.md`（逐阶段操作）、
`document/merge-review.md`（合并前 checklist、决策记录模板、守卫矩阵）。
同步细节：`document/agents/merge/sync-procedure.md`；
合并后损伤排查：`document/agents/merge/damage-classes.md`。

## 7. 分支、工作树与推送

- **2026-11-17 用户裁决：后续开发集中在 `main`。** 根 checkout 保持在 `main`，由主代理
  统一编辑、验证、提交与整合；开工先查 `git rev-parse --abbrev-ref HEAD` +
  `git status --porcelain`，保留已有未提交改动，不再默认创建长期 feature/integration 分支。
- 子代理需要独立写代码时仍自建短命 worktree：
  `git worktree add temp/<topic> -b <branch> refs/heads/main`；**不推、不合并 `main`、
  不打 tag、不改根 checkout**。主代理回收独有增量与证据后安全清理。
- 历史分支保留作恢复引用；`dev/*` 只能用户开，永不自动并入 `main`。已有 PR 的合并仍由
  用户操作；开 PR 的标题和正文仍须事先批准。
- **源码整合与验收分开记录。** 本轮用户明确要求无论 CI 结果均整合近期独有改动；失败、
  skipped、cancelled 与未执行项如实登记，不因此冒充验收成功。发布仍遵守 §8 的完整 CI 门禁。
- 上游同步仍必须走 §6 的确切 release tag、真 merge 与台账，不因主线开发改变来源约束。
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
  Studio 设计与渲染性能）、`workflow/`（分支、发布、GitHub）。索引见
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
| Studio 渲染器 / 宿主 `/api/v1/*` / 渲染性能 | `document/agents/surface/code-locations.md`、`packages/coding-agent/src/server/studio-host/index.ts`、`document/agents/surface/web-app-performance.md` |
| 分支 / 推送 / 整合批次 / worktree | `document/agents/workflow/branches.md` |
| 发布链、tag、更新日志、版本线 | `document/release.md`、`document/agents/workflow/release-publish.md` |
| 上游 issue→PR→发布哨兵自动化 | `document/agents/workflow/robomp.md` |
| 日常编码约定（格式、日志、生成物、测试） | `document/dev-conventions.md` |
| 新增用户可见文案 / 本地化 / 生成式标题与摘要 | `document/agents/i18n.md` |
| 本地 CI 镜像与 job map | `document/local-ci.md` |
| 插件体系 | `document/plugin-system.md` |
| 架构（分层、natives、gateway、TUI） | `document/architecture-layers.md`、`document/web-gateway.md` |
| 架构/契约决策为什么这样定（ADR） | `document/adr/README.md` |
| 需求台账：哪些还没做、证据到哪、谁负责 | `document/requirements-ledger.md` |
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
