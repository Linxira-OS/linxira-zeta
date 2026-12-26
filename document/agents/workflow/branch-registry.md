# 分支登记簿（branch registry）

> 目的：任何一条本地分支都能一眼答出「它是干什么的、谁负责、什么时候必须删」。
> 这是唯一的正本；`scripts/check-branch-registry.ts` 在本地门禁里校验它
> （不在 CI 跑：CI 没有本地分支）。新增分支却不登记，本地门禁直接红。

## 规则

1. **登记才算存在**：`git branch` 里有的分支必须在下面两张表之一出现，否则门禁失败。
2. **命名即生命周期**：

   | 前缀 | 用途 | 生命周期 |
   |---|---|---|
   | `feat/*`、`fix/*`、`chore/*` | 单个改动 | 合入 `main` 后删 |
   | `sync/omp-release/*` | 上游 tag 真 merge | 合入 `main` 后删（台账记 SHA） |
   | `port/*` | Pi / Pi Web 语义移植 | 移植完成并合入后删 |
   | `backup/*` | 冻结快照（保护点） | 事后确认可弃即删；删前把 SHA 记进下表 |
   | `dev/*` | **只能用户开**的实验 | 用户自己决定；agent 不删不并 |
   | `spike/*` | 可行性验证 | 结论落地后删；删前记 SHA |
   | `park/*` | 有意暂存的半成品 | 明确恢复或放弃前保留 |

3. **删除前先登记并归档**：优先用 `bun scripts/branch-cleanup.ts` 审计与退役。
   `--apply` 会先把选中分支相对 `main` 的唯一提交打包进
   `~/.zeta/parked-evidence/<date>/branch-cleanup/branches.bundle`，再把分支名、SHA、
   日期、原因写进「已退役」表并删除本地分支。手工恢复：
   `git fetch <bundle> refs/heads/<name>:refs/heads/<name>` 或 `git branch <name> <sha>`
   （gc 之前一直可用）。
4. **worktree 里的未提交内容不算分支内容**：worktree 脏着就删 = 直接丢数据。
   先 commit（或拷到 `~/.zeta/parked-evidence/<date>/`），再删 worktree。
   `branch-cleanup.ts` 拒绝退役仍被任何 worktree 签出的分支。
5. 一轮落地 ≤1 次 push（见根 `AGENTS.md` §7）；本表不改变那条规则。
6. **默认保留前缀**：`dev/*`、`park/*`、`archive/*` 默认受保护，任何方式退役都须显式
   传 `--include-protected`。超过 30 天的 `feat|fix|chore` 分支可由
   `bun scripts/branch-cleanup.ts --older-than 30` 列为候选；执行 `--apply` 前先 dry-run
   核对是否还有独有改动需要先合并。

2026-11-17 主线开发裁决：本轮已核账的历史分支保留为恢复引用，表内旧 `temp/<topic>`
路径是来源记录，不代表工作树仍存在；主代理收口后统一移除临时载体。旧“合入后删”行不
授权自动删除用户/dev/park分支；本轮不删除heads，后续活跃开发统一在main。

## 在册分支

2026-12-18：57 条本地历史分支已完成审计并全部退役（唯一提交归档于
`~/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle`，17 MB）；
`main` 是当前唯一本地分支。当前在册分支见下表（2026-12-19 并行任务批次，
worktree 位于 `temp/<topic>`；主代理统一回收，本轮不删除分支/worktree）。

| 分支 | 类别 | 内容 | 负责人 | 建立 | 何时删 |
|---|---|---|---|---|---|
| `fix/chat-column-ci` | fix | Chat column CI fix；worktree `temp/chat-column-fix` | parent | 2026-12-25 | 合入 main 后删 |
| `fix/ci-owner-1.5.43` | fix | 1.5.43 CI repairs for npm publish；worktree `temp/ci-owner` | parent | 2026-12-26 | 合入 main 后删 |
| `fix/history-segment-scans` | fix | Session/history segment scans；worktree `temp/history-segments-fix` | parent | 2026-12-25 | 合入 main 后删 |
| `fix/revert-chat-column` | fix | Chat column revert；无 worktree | parent | 2026-12-25 | 合入 main 后删 |



## 已退役（删除前登记）

| 分支 | SHA | 退役日期 | 原因 |
|---|---|---|---|
| `feat/tab-overflow` | `e7a1ee8ceee` | 2026-12-25 | 并入 main（Tab 溢出：L2 折叠+`…N`、L1 ScrollX 与固定 +；worktree 暂留证据） |
| `feat/update-chunks` | `2bc603f784c` | 2026-12-25 | 并入 main（dist chunk 引用校验、自更新安装后校验/回滚；worktree 暂留证据） |
| `feat/sidebar-scroll` | `379577f2d31` | 2026-12-25 | 并入 main（侧栏整体滚动、TODO 折叠、native 288px；worktree 暂留证据） |
| `feat/session-history` | `3d37edf277d` | 2026-12-25 | 并入 main（Session history 五 Tab 页、`/history`、tree/rewind 语义；worktree 暂留证据） |
| `feat/session-cleanup-ui` | `d2b40821cdc` | 2026-12-25 | 并入 main（删除保留用量、`purgeUsage`、Resume 建议与 step-up；worktree 暂留证据） |
| `fix/cwd-mode` | `4c2d05d943d` | 2026-12-24 | 并入 main（ADR-0198：attached `/cd` 与路径点击改为连接会话切换（reattach/新建），standalone 保持工作路径门…）；worktree 已删，本地分支已删 |
| `fix/ui-start-footer` | `4c2d05d943d` | 2026-12-24 | 并入 main（起始页隐藏滚动条/侧边栏；回答页脚单 copy 图标 + 右侧 branch Fork…）；worktree 已删，本地分支已删 |
| `fix/stats-unpriced` | `4c2d05d943d` | 2026-12-24 | 并入 main（缺失 catalog 价格时标记 unpriced，不再静默 $0…）；worktree 已删，本地分支已删 |
| `fix/paste-escape-injection` | `4c2d05d943d` | 2026-12-24 | 并入 main（括号粘贴期间吞掉鼠标/焦点上报，所有粘贴入口 stripControl（终端崩溃根因）…）；worktree 已删，本地分支已删 |
| `fix/acp-load-replay` | `4c2d05d943d` | 2026-12-24 | 并入 main（ACP host 模式 `session/load` 重放宿主 transcript（2000 条上限 + 显式省略提示）…）；worktree 已删，本地分支已删 |
| `fix/catalog-refresh` | `4c2d05d943d` | 2026-12-24 | 并入 main（刷新 catalog 快照：Claude Opus/Sonnet 5.6、Gemini Helium 可选…）；worktree 已删，本地分支已删 |
| `fix/vibe-batch` | `4c2d05d943d` | 2026-12-24 | 并入 main（`vibe_send`/`vibe_kill`/`vibe_broadcast` 批量目标 + 逐目标回执 + 渲染…）；worktree 已删，本地分支已删 |
| `fix/composer-force` | `4c2d05d943d` | 2026-12-24 | 并入 main（`app.message.force` 默认 Ctrl+Enter，作为 steering 发送…）；worktree 已删，本地分支已删 |
| `feat/sidebar-panels` | `4c2d05d943d` | 2026-12-24 | 并入 main（侧栏 TODO 改用 HUD tree（层级 + 可展开）、提交行打开 `/git` 定位到该 commit…）；worktree 已删，本地分支已删 |
| `feat/sidebar-shell` | `4c2d05d943d` | 2026-12-24 | 并入 main（侧栏 selectedBg 面板底、可拖拽分隔线（`Hit.drag`）、左上/右上开关（区分 attached/TSP）…）；worktree 已删，本地分支已删 |
| `refactor/robomp-to-robzeta` | `4c2d05d943d` | 2026-12-24 | 并入 main（robomp → robzeta 一刀切改名（包/脚本/容器/环境变量/契约守卫）…）；worktree 已删，本地分支已删 |
| `docs/readme-restructure` | `4c2d05d943d` | 2026-12-24 | 并入 main（README 首屏重写，产品矩阵迁入 `rep-docs/product.md`…）；worktree 已删，本地分支已删 |
| `chore/root-cleanup` | `4c2d05d943d` | 2026-12-24 | 并入 main（删除无引用的根 `conf.txt`，其余候选项逐条记录为 load-bearing…）；worktree 已删，本地分支已删 |
| `docs/acp-surface-gaps` | `4c2d05d943d` | 2026-12-24 | 并入 main（ACP 外部 agent 能力/缺口记录 + 待调查台账行 + `docs/acp.md` 小节…）；worktree 已删，本地分支已删 |
| `docs/fix-deleted-team-md-links` | `4c2d05d943d` | 2026-12-24 | 并入 main（15 处死链改指向真实文档；ADR-0038 转 Superseded（by 0112）；PM/Leader 层级纠偏…）；worktree 已删，本地分支已删 |
| `docs/adr-0199-bot-team-integration` | `4c2d05d943d` | 2026-12-24 | 并入 main（ADR-0199（Proposed，暂挂）：bot 的 Team 集成 = 一 issue 一 Team 会话…）；worktree 已删，本地分支已删 |
| `fix/settings-zh-option-labels` | `4c2d05d943d` | 2026-12-24 | 并入 main（设置项词汇一致性：enum 选项可翻译、当前值显示选项 label（在飞）…）；worktree 已删，本地分支已删 |
| `feat/im-registry-wire-20261205` | `72b254684f` | 2026-12-05 | 并入 `main`（merge/`8446de3cbe`），worktree `temp/im-registry` 已删；内置 adapter registry |
| `feat/im-discovery-surface-20261205` | `68f42c794f` | 2026-12-05 | 并入 `main`（merge/`0954406dc9`），worktree `temp/im-discovery` 已删；chatName/自动 entrance |
| `feat/im-persona-memory-20261205` | `c184a78556` | 2026-12-05 | 并入 `main`（merge/`3332087e64`），worktree `temp/im-memory-persona` 已删；ADR-0114 scope resolver |
| `feat/im-channel-contract-20261205` | `6b9d884781` | 2026-12-05 | 并入 `main`（contract/cfb16e1c94），worktree `temp/im-contract` 已删；ADR-0113 |
| `feat/im-feishu-complete-20261205` | `90186fd380` | 2026-12-05 | 并入 `main`（merge/5ea0db09d5），worktree `temp/im-feishu` 已删；飞书身份/群目录/进群事件 |
| `feat/im-discord-complete-20261205` | `3bd72c07ee` | 2026-12-05 | 并入 `main`（merge/430f27571a），worktree `temp/im-discord` 已删；Discord 身份/频道/DM 边界 |
| `feat/im-routing-turn-20261205` | `264d79c18d` | 2026-12-05 | 并入 `main`（merge/527a4f0dad），worktree `temp/im-routing` 已删；turn-origin 路由 |
| `sync/omp-release/19.1.1-trial` | `2451e90d1e5` | 2026-11-24 | 只做 19.1.1 真 merge 预演：133 个冲突、无自动提交；冲突清单和日志归档到 `~/.zeta/parked-evidence/2026-11-24/`；worktree 已强制移除、本地分支已删除，未推远端 |
| `sync/omp-release/v18.22.0` | `526f9a28e74` | 2026-11-19 | OMP `v18.22.0` 真 merge 已合入 `main`（merge `f0446a56f09`，PR #324）；main push CI 44486728118 全绿；远端与本地分支已删除；worktree 注册已移除，残留目录待清理 |
| `chore/electron-latest-stable` | `625e1d1538ddab34033227e7c87103ffd076c896` | 2026-11-11 | PR #318 已合并；cache-cleanup 确认 `temp/electron-latest` worktree/registration 与本地分支均已删除；不删除远端分支 |
| `feat/compat-cleanup` | `b2aa276c8962bd1bf44924f0cc161de688e6e467` | 2026-11-11 | 已在 `5a2ef25974a` 登记后由 cache-cleanup 删除 `temp/compat-cleanup` worktree 与本地分支；最终 links=0；`.zeta` 工具源码与 `serve.out.log` / `serve.err.log` 保存在 `~/.zeta/parked-evidence/2026-11-11/compat-cleanup/`；不删除远端分支 |
| `feat/release-114` | `07db32f217d783a43c6f2b988075014df0466398` | 2026-11-11 | 已在 `5a2ef25974a` 登记后由 cache-cleanup 删除 `temp/release-114` worktree 与本地分支；最终 links=0；`.zeta` 工具源码与 `prbody.md` 保存在 `~/.zeta/parked-evidence/2026-11-11/release-114/`；不删除远端分支 |
| `chore/retire-jcode-evaluation` | `408b5f91785` | 2026-11-11 | 已合并（`f0f99b296ee`，PR #314）：登记簿退役 `docs/jcode-evaluation` + 一处「未发现≠不存在」措辞收紧；PR CI `42972661696`、main CI `42973476613` 均绿；worktree `temp/jcode-retire` 已删除 |
| `docs/jcode-evaluation` | `b0a4f36fe80` | 2026-11-11 | 已合并（`006484a5818c038b1e50cec706387d36bec1f159`，PR #313）：`document/jcode-evaluation.md` + `roadmap.md` Deferred Queue 登记 + AGENTS §11 索引行；PR CI `42969576865`、main CI `42970403085` 均绿；worktree `temp/jcode-doc` 已删除 |
| `docs/lkb-linkage` | `b2aa267b8a6` | 2026-11-11 | 已合并（`b2aa267b8a68d684d9146611c4b31d4bf0322d43`，PR #309）：LKB 客户端边界 + README 相关仓库链接 + GitHub Packages 不启用结论；PR CI `42960381396`、main CI `42961524864` 均绿；worktree `temp/lkb-linkage` 已删除 |
| `feat/web-ui-studio-migration` | `b197d271a61` | 2026-11-05 | 已合并（`1d2fb36f731`，PR #233）：渲染器切到 `retired/web-app`、Studio 宿主 `/api/v1/*`、命名归一、四项性能成本；CI run `42062805101` 33 job 全绿 |
| `feat/ship-webapp` | `3885645f3ef` | 2026-11-06 | 已合并（`45dd66729e6`，PR #237）：渲染器随包出货、zetawork 资产退役、渲染器类型债清零、滚动布局读修复 |
| `feat/transcript-read` | `1b52e7afddc` | 2026-11-06 | 已合并（`bd0080d4432`，PR #238）：`GET /api/sessions/:id` 按 `(path, mtime, size)` 缓存 |
| `sync/omp-release/v18.16.0` | `88656c15a80`（远端 `2b083affafa`） | 2026-11-04 | OMP `v18.16.0` 真 merge 已合入 `main`；`main` CI `41662377662` 绿，Coverage `41662394241` 成功；worktree `temp/sync-v18.16.0` 已删除 |
| `feat/attach-parity-full` | `fe712038e2e` | 2026-11-01 | 内容已全部在 `main`（`backend/subagent-mirror.ts`、`slash-commands/cleanse.ts`、`loop/continuation-controller.ts` 均存在；24 处冲突逐个解析后与 `main` 的差异只剩文档，已手工迁入）。该分支还提交了 `.bun-cache/bun-linux-x64-baseline-v1.4.3`（88 MB，`.gitignore` 已列却仍被加入），**永不合入** |
| `backup/editor-ttt-1.6.0` | `2fa543c253b` | 2026-11-01 | 旧备份，内容早已并入 |
| `fix/gitea-flow-1` | `19a9f0a4074` | 2026-11-01 | 已合入 `main`（`239318e8581`）：Gitea 本地 CI 自包含 + Bazel 缓存 |
| `test/lock-1.4.7` | `6fa727a7104` | 2026-11-01 | `main` 已是 1.4.7，验证分支失效 |
| `spike/egui-shell` | `e915a2f71f7` | 2026-11-01 | egui 已定型并落地 `zetawork-gui` |
| `spike/gpui-shell` | `e04de51a468` | 2026-11-01 | 同上；gpui 未采用 |
| `backup/post-pr15-merge` | `98e6c438448` | 2026-11-01 | 旧备份（PR #15 时代，2026-09） |
| `backup/pre-sync-v18.1.16` | `36e3af58bbb` | 2026-11-01 | 旧备份（v18.1.16 同步前） |
| `backup/pr-197` | `e00c98f668f` | 2026-11-01 | 旧备份（2026-10-14） |
| `backup/main-2026-10-31` | `c9c13e37318` | 2026-11-01 | 快照，0 commits ahead |
| `sync-full-merge-backup` | `72d39366af6` | 2026-11-01 | 2026-09 v18.2.x 时代的整树备份 |
| `sync/omp-release/v18.2.1` | `509f6b45cb8` | 2026-11-01 | 旧同步分支（v18.2.x） |
| `sync/omp-release/v18.2.3-squash` | `f13753e6d81` | 2026-11-01 | 旧同步分支（被真 merge 策略废弃） |
| `sync/omp-release/18.13` | `e7fe9f1452f` | 2026-11-01 | 已并入 `main`（0 ahead） |
| `sync/omp-release/18.14` | `4d3e2c14c9c` | 2026-11-01 | 已并入 `main`（0 ahead） |
| `lab/merge-repro` | `88aad68d840` | 2026-11-01 | 合并复现实验（2026-09） |
| `build/1.4.7` | `8ebc361a222` | 2026-11-01 | 1.4.7 构建快照，0 ahead |
| `feat/plugin-dist` | `0c4b0698c66` | 2026-11-01 | 已合入 `main`（官方插件默认装、默认关 + 内置目录） |
| `feat/ide-links` | `7023ad9db67` | 2026-11-01 | 已合入 `main`（链接可点击：GUI Markdown/IDE 页 + TUI 对齐） |
| `fix/pi-messenger-upstream` | `8dc5fe099d6` | 2026-11-01 | 已合入 `main`（pi-messenger 上游 #41/#42） |
| `sync/omp-release/18.14.2` | `264ea62c460` | 2026-11-01 | 已合入 `main`（v18.14.2 真 merge） |
| `vendor/termide-0.46.0` | `1855260d837`(远端) | 2026-11-01 | 已合入 `main` |
| `ci/fix-41464951855` | `99748129aad` | 2026-11-03 | 内容已被 `5e99ac37dc8` 及其后续修复取代；worktree 干净，仅用于复现，退役 |
| `feat/plugin-dist`（远端同名） | — | — | 若远端仍存在，交由用户决定是否删除远端分支 |
| `port/studio-pages` | `a5cdafcdb77` | 2026-11-05 | 已并入 `feat/web-ui-studio-migration`（`a5cdafcdb77` 即该分支末端合并提交），worktree `temp/port-pages` 已删；内容随迁移分支走 |
| `port/studio-deck` | `f20aef45342` | 2026-11-05 | 已并入 `feat/web-ui-studio-migration`，worktree `temp/port-deck` 已删（`.git` 文件在中止的删除中被抹掉，`worktree prune` + `safe-remove-tree apply` 清理）；内容随迁移分支走 |
| `port/studio-shell` | `917c777a3c6` | 2026-11-05 | 已并入 `feat/web-ui-studio-migration`，worktree `temp/port-shell` 已删；内容随迁移分支走 |

| `fix/browser-relay-hello-race` | `c1f6c6c6a79789ed99e37c42b14f3648e00fe624` | 2026-11-12 | 已合入 `main@381acebe` 与 `feat/report-completion@d0ef54a5c694`（ancestor 验证）；worktree `temp/fix-browser-relay` 已删除（git worktree remove RC0；branch -d was c1f6c6c6a79；0 links）；no-follow logical 580,886,416 B；clean（无 tracked/untracked 改动） |
| `feat/ci-buckets` | `06671d0b78607b87e17aeb7df8c44d19448f47d8` | 2026-11-12 | 已合入 `main@381acebe` 与 `feat/report-completion@d0ef54a5c694`（ancestor 验证）；worktree `temp/ci-buckets` 已删除（safe-remove-tree 先删 18 links + 3435 dirs + 40017 files；worktree remove RC0；branch -d was 06671d0b786）；no-follow logical 2,663,773,956 B；仅 known-regenerable ignored（node_modules/export-assets/viewer/native node） |
| `feat/device-account-ux` | `509e4390233b06f3ae861feec39891fe7469fdc7` | 2026-11-12 | 已合入 `main@381acebe` 与 `feat/report-completion@d0ef54a5c694`（ancestor 验证）；worktree `temp/device-account-ux` 已删除（safe-remove-tree 先删 18 links + 2120 dirs + 29314 files；worktree remove RC0；branch -d was 509e4390233）；no-follow logical 1,871,833,836 B；仅 known-regenerable ignored |

| `docs/jcode-citation-fix` | `e5bfa5b8…` (last-known abbreviated original pointer) | 2026-11-12 | Original row cited public URL/commit and a cleanup/worktree removal; this metadata-only pass observed the branch absent from local refs and did not delete any branch/worktree. Row moved to retired without inventing a full SHA |
| `archive/web-ui-zetawork-gui-2026-11-12` | `e528e6c18deabbe798c51e83a1609fdf28d01f38` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `chore/remove-paused-zetawork` | `fdf14b6b66503cb3ea98dc4fd51d4474708ce4d1` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `chore/report-gov` | `ab04e8b9fb204c729008a0af36b8519a5d6db71f` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `dev/main-v1830-wip` | `b6b520dab90c6adbab4a2b3ed28a502ddd93114b` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `docs/roadmap-audit` | `faea369a06623566d9065797238e2a649302e22e` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `feat/cd-directory-picker` | `028d9891df2b4823c44bc70d79b9dc2cef901ef8` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `feat/cd-picker` | `f6328366d42bd770afa62c4e5ff93bc468a1090b` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `feat/dreaming-naming-20261205` | `acff7ebe11a476d7da12016fd4994b041d3f3d2c` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `feat/google-interactions` | `28ca2f2ad67f2682ad12abb42b0f9fa38cb09126` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `feat/im-adapters` | `3d0dd836fe29a96f1c063afba62bb13c54809c8e` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `feat/omp-cleanup` | `57c00f455c7c91e0f3665de4f695914a3b0879d5` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `feat/pet-packaging` | `1d8e070cc81992b43becc845501693f89ef2f85e` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档 |
| `feat/pet-rust` | `1d8e070cc81992b43becc845501693f89ef2f85e` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档 |
| `feat/report-agent-profiles` | `bd76b4263d9cf25ca24c704b55d3f7914396cab0` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `feat/report-android` | `e57deaf8f89a84239c8f36fcc720d4105d92b5a7` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `feat/report-commands` | `161334f38ee25ad55aba719df9888ea549ec9df1` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `feat/report-compaction` | `2232f5a8353bdb6d8f4836d856356319d813a0f6` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `feat/report-context-reload` | `7a1b66163acdb7a40c71a8ef96ead583a67b11b6` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `feat/report-desktop` | `764101de56eab55a2486e79622a96f51471c5b85` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `feat/report-ide` | `3420bd41a6fd972c0b147e57ed428c7c8bd9ab2c` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `feat/report-im` | `c6636190aede8df216bb952db52849fee97dbf24` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `feat/report-im-ui` | `2b743588d2fdfad61fc3185e946773e5798b7b5d` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `feat/report-learning` | `a218cd8dd5b0d710bc2b5e1f4ba7965ca041206a` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `feat/report-mcp` | `e1125036e01a41f85102a6ac20394155986378fd` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `feat/report-memory` | `2c283fe450341b1fe5d50be2426078e1b1fdbe62` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `feat/report-plugins` | `1afb79c65dfabfe2dbfa9e219f0ac7011c2f487e` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `feat/report-rooms` | `48836e0f17cedbe92faa079e2f7d867035ee0618` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `feat/report-team` | `13dae28276da9e8e10e059ae9097f625421eb6fa` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `feat/report-team-studio` | `a3c8b434d07e9dc39d5d3c31a4962544caa898d2` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `feat/report-tracking` | `f0bff6cef377b2aac42428cdf895d7b3bc75cb79` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `feat/report-voice` | `23349688c50c4716bf94b08d21446d348c2902ef` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `feat/settings-runtime` | `7c7b7e6b5e94741ca95465ad2a84c7da122ac339` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `feat/studio-terminal` | `c48459359538f8e1119c4344211542bf478b10e5` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `feat/tsp-guest` | `b17700e8a76e23ae5b791543d0c9df4fed8c17c9` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `feat/tsp-host-core` | `3928a3a084bd18eb43a6dfe7fcc92c99f704d0ba` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `feat/tsp-render` | `ddb50bddb6680bb0d1d2640b69122c579f194b18` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `fix/cli-plugin-fix` | `bcaf1695af645fb90c83752362bdd44fad56b201` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `fix/nix-ci` | `6d061a31511c8dbb0e83d1a881ccb55507fc6058` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `fix/protocol-singleton` | `b8b232af5c36935f6d71049d6518c6cc1a0587be` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `fix/report-automation` | `dd03423ce7008f031d8162d2ba9a0e56164645df` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `fix/report-im-config` | `34c2ede031c1a33f999e209f374c96da887d6355` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `fix/report-im-fixtures` | `a76fc5b9e42208e28596a63b37987d185467f1cd` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `fix/report-models` | `44f706e87ceaeca2595eaae4a9173c2ce3f70fc9` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `fix/report-remote` | `8cf3c38cd5818c770fd06140eb052737fa6024ea` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `fix/report-studio` | `291f2db889d724c0081883c9c1952028a18b6c86` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `fix/rpc-client-repair` | `8677187f0834ff797a2069e629b4e69b999b6e5d` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `fix/saved-build-fixes` | `9e0f70904c0284bd9bbbdf97a86ec97f4bfdfe0c` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `fix/session-lifecycle` | `5d0770c3c2cff1df6e393fada27f1563eb5f0c7f` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `fix/studio-desktop-night` | `89f2efe04461f61826f134da6547cb3b3f512e15` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `fix/win-uia-bounds-20261206` | `a74d5200dc8be0a7e5de8990b18d52401297f03c` | 2026-12-18 | 已合入 main（手工应用补丁，等价提交 `eb29c6705a`）；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `park/session-fork-diff` | `2e542337c1d7e918449a4251a62a0ebced7de7da` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `port/studio-conversation` | `d2ab1add16f393c26a7419e8eafd1b4c73c7b140` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `release/1.5.2-bump` | `5a0afc4adb1d6b018613dc09700a428e77df38da` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `rescue/root-20261110` | `4a49f961be54ed3f5c1cfe9e9f4e1a37bed5a8b2` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `sync/omp-release/v19.0.0` | `579992ddd2e2b711968ea7546f5a6de8bb7638e3` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `temp/release-dispatch` | `89963b49b81e918d053268b8d9c004b9187227f4` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `zeta/work/kitty-images` | `d7bf3c3dba26336a0e6fde4dfcca38bdd56e6f68` | 2026-12-18 | 2026-12-18 审计：内容已在 main、补丁等价或过时；唯一提交已 bundle 归档；branch bundle `C:/Users/ETPau/.zeta/parked-evidence/2026-12-18/branch-cleanup/branches.bundle` |
| `feat/attachment-revocation` | `d37e5d4d909dda0cf45c4798905cd4977f2df603` | 2026-12-25 | 已合入 main（ancestor 校验） |
| `feat/chat-styles` | `68c4f10b72b9faa3af9c2252807b33808472382c` | 2026-12-25 | 已合入 main（ancestor 校验） |
| `feat/editor-metrics` | `1d10721c436ed012060d8e1361334cd6ae755118` | 2026-12-25 | 已合入 main（ancestor 校验） |
| `feat/history-segments` | `1edb3bcda099b15c42f980a7ddd4189d6cfd24d7` | 2026-12-25 | 已合入 main（ancestor 校验） |
| `feat/mygo-agents` | `13a930b24cb308b1b044695c000b772f96327078` | 2026-12-25 | 已合入 main（ancestor 校验） |
| `feat/remote-auth-s2` | `d16ab90a3172908ea4d0f3c02b058612e514d355` | 2026-12-25 | 已合入 main（ancestor 校验） |
| `feat/remote-endpoints` | `a66196326ece2c463a1fd26cc5539ede4d570cba` | 2026-12-25 | 已合入 main（ancestor 校验） |
| `feat/terminal-layouts` | `31424c7a826d41f8b6c827b694a2282f14a48010` | 2026-12-25 | 已合入 main（ancestor 校验） |
| `feat/terminal-splits` | `9324cadfdc882ec75440c9a3dcdc20740d0043c6` | 2026-12-25 | 已合入 main（ancestor 校验） |
| `fix/team-exit-deterministic` | `91e66b07922eebee321c26357571179e9b62da85` | 2026-12-25 | 已合入 main（ancestor 校验） |
| `fix/telemetry-omp` | `ed1cb7609d22763a7b3e7bd89ade59fef6e21013` | 2026-12-26 | merged in 1.5.43 |
| `fix/fold-fix` | `f55b160a7fd9d7b37e7d8ca2c8a592997ecdaed0` | 2026-12-26 | merged in 1.5.43 |
| `feat/unified-components` | `38576633c7dd2828fc0d9d19426319fe9d1e3b65` | 2026-12-26 | merged in 1.5.43 |
| `fix/subpage-components` | `041de44a4ad7aebda24c99f7047eb00fa9bbfb83` | 2026-12-26 | merged in 1.5.43 |
| `fix/terminal-fix` | `cef345b2704ae2b91f2324d4e6f610aab4aa82d1` | 2026-12-26 | merged in 1.5.43 |
| `feat/1.5.43-feature-slices` | `6a07cfc445263e25b47953ca34b9c3b84e36b2f3` | 2026-12-26 | merged in 1.5.43 |
| `fix/cross-session-ask` | `8ba198da82ae4c6f792441df08c67b5eb82d7102` | 2026-12-26 | merged in 1.5.43 |
| `fix/omp-marketplace-sha` | `c1d6f4070289f8c9d088682879affbe6cde729a7` | 2026-12-26 | merged in 1.5.42 |
| `fix/omp-relay-origin` | `0fd45c14104c842451ab259eff2ec897f2f1a791` | 2026-12-26 | merged in 1.5.42 |
| `fix/omp-lsp-rename-stale` | `bab6ca3092ec0778ad05aaeb24424440f6285aae` | 2026-12-26 | merged in 1.5.42 |
| `fix/omp-models-config-partial` | `58a0fe4e2475c36897892c6570180c0aa142ae51` | 2026-12-26 | merged in 1.5.42 |
| `fix/omp-compaction-errorid` | `8db8c469c35da29c5b388139033770093dec4ac7` | 2026-12-26 | merged in 1.5.42 |
| `fix/deepseek-search-limit` | `ac36988b0f2492bc4eae95b5ce496d95de2144a8` | 2026-12-26 | merged in 1.5.42 |
| `fix/tui-sidebar-hosted` | `ace19ca3f811b9103b04d9ebc265a94b51dc41be` | 2026-12-26 | merged in 1.5.42 |

## 2026-11-21 审计快照

- 本地分支：125 已合入 `main`，59 未合入。
- 远端引用：127。
- 证据目录：`~/.zeta/parked-evidence/2026-11-21/branch-audit/`（`merged.txt`、`unmerged.txt`、`branch-vv.txt`、`remotes.txt`）。
- 本次**不删除任何分支**；删除前按上表登记 SHA，并先处理 dirty worktree / evidence。

### 2026-12-07 孤儿分支批量退役

| 分支 | SHA | 退役日期 | 原因 |
|---|---|---|---|
| `feat/cd-picker-complete` | `450b33751bd2438f4c095996ba2615959a746afc` | 2026-12-07 | 已合入 `main`（ancestor 校验），无 worktree |
| `feat/side-questions` | `8c2dd81fffc82f0f231cdfc281ffef1d8911e30c` | 2026-12-07 | 已合入 `main`（ancestor 校验），无 worktree |
| `feat/sidebar-integration` | `3ec6f04f566a00865256dcef002271b2cf2ccf75` | 2026-12-07 | 已合入 `main`（ancestor 校验），无 worktree |
| `feat/sidebar-mount` | `1a1c87618445bacad13d4230265d3faa0c26a7a3` | 2026-12-07 | 已合入 `main`（ancestor 校验），无 worktree |
| `feat/sidebar-surface` | `4962a250a8c97af65b4b3ef0d1f1b4bf243dc996` | 2026-12-07 | 已合入 `main`（ancestor 校验），无 worktree |
| `feat/team-hub-full` | `80e5ede66563dbf824666688fb198a8b9ee8c7b6` | 2026-12-07 | 已合入 `main`（ancestor 校验），无 worktree |
| `feat/team-tui-restore` | `d750be140b5584da5566d9d634f5145aaef13462` | 2026-12-07 | 已合入 `main`（ancestor 校验），无 worktree |
| `feat/terminal-remove-waveai` | `80469df46af0fc3fdca0c0608d485836e17de7ff` | 2026-12-07 | 已合入 `main`（ancestor 校验），无 worktree |
| `fix/compaction-mcp-fix` | `a8f111c86ae1695a13b6ef4f6688db9cdad358f5` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |
| `fix/composer-prediction` | `ac30d383f88fc91d0814e4fc023cfb3eead9fbf4` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |
| `fix/discovery-semantics` | `48a3149cd97c7aa6c6a71fa43f26ea823ff64735` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |
| `fix/export-html-fix` | `558f79d3936476fd5d8eedce1bc127a313b71486` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |
| `fix/hindsight-outbox-prefix` | `b8397591f1878c05dfeac138790a38ec22ce08b6` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |
| `fix/internal-urls` | `5c1a1653cac46517f9908229cd757ea0f185e1d3` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |
| `fix/mcp-model-settings-clusters` | `e080fa8fcf455caa8cfccef67e9732366d56e6f0` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |
| `fix/mention-plan-fix` | `4e71f3fc5ade6a51dcfc23ab628738eb4b732b70` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |
| `fix/misc-native` | `8710522d53f5b4a8261f2c7e24daaffc6b0d0b5b` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |
| `fix/model-selection` | `fee4e4a332d2a809d0459eb2dcacf081d8d1dbf3` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |
| `fix/native-singles` | `3a627f87879d54fae3da7d88f228c991a8541dca` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |
| `fix/release-upgrade-gate` | `99628572d1d1bbdd40d107581c0701d74610b54b` | 2026-12-07 | 已合入 `main`（ancestor 校验），无 worktree |
| `fix/runtime-cluster` | `4fbc905b07f53efe3ec517717ff5dc60fd773c30` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |
| `fix/startup-gate` | `14cb81acfe197ce03628dbfd8929d832f0cfcccf` | 2026-12-10 | 已合入 `main`（fast-forward），无 worktree |
| `fix/session-path-ci` | `543e77f28baf99500c57a29b6b542033e33d9c63` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |
| `fix/singleton-advisor` | `9a2d6bd61da737209ec3075292fec18ef31aa46f` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |
| `fix/singleton-bucket` | `e81d66ecaaf9df6a8e1288265981c8d6401ba9f7` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |
| `fix/workpool-schema` | `434e332ac61affe5256ae92f875d302dbc1cce23` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |
| `ui-cluster-fix` | `f26c9f733bb0e2942d0971a93a514a30c74fb338` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |
| `zeta/work/ambient-signal` | `cfcf40ecc48b01123a96435004c81cf7fc8aa8a6` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |
| `zeta/work/ambient-tank` | `935442988ea2622e73d7c9828cff90aff32d4a66` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |
| `zeta/work/browser-bridge` | `ddc2b01a96757df04ad5006f6ce655bcbf182f93` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |
| `zeta/work/browser-container` | `45e0bf74f9ff7bc10cb17fc9446d53077d363c83` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |
| `zeta/work/integration-1` | `7add6754508527c49c1f61e1b2017c94224bb31c` | 2026-12-07 | 已合入 `main`（ancestor 校验），无 worktree |
| `zeta/work/kitty-full` | `ffe38740ae8723717e0b8cef860491727f013279` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |
| `zeta/work/nushell` | `1b4a3d1b3679b03b65bfee5de24b5981d88df7d4` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |
| `zeta/work/release-cutover` | `69769718e986d3928aa1717ebb1ec946855acbfa` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |
| `zeta/work/release-lines` | `56fed081ed50a9de9c925d90ecf7ec6567d7f048` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |
| `zeta/work/theme-renderer` | `cfda1aa2de1ce5dbd240b3265e368727edcbb691` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |
| `zeta/work/tsp-annotation` | `e62ec953defe4d12ef43e91730ae5521f3bafc3e` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |
| `zeta/work/tsp-core` | `2a49bf08cc9a58729cec18d398c9e304e5ba0aaf` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |
| `zeta/work/tsp-editor` | `b5f4f0e28ad0848c6c677892b47ce189ac192adc` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |
| `zeta/work/tsp-markdown` | `c02bcf48f6b042259575c8c3414e1988aac0be14` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |
| `zeta/work/tsp-surface-ux` | `13d0a1b3d847995b6f0c40997b407a3b0f6fd4cb` | 2026-12-07 | 补丁等价内容已在 `main`（`git cherry` 全部 `-`），无 worktree |

### 2026-12-18 合并与补丁等价分支清理

本次只删本地 heads 与临时 worktree；远端分支未动。已合并分支均为 main 的 ancestor；补丁等价分支经 `git cherry main <branch>` 确认无 `+`。

| 分支 | SHA | 退役日期 | 原因 |
|---|---|---|---|
| `backup/pre-studio-ui-2026-11-05` | `c1f6c6c6a79789ed99e37c42b14f3648e00fe624` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `chore/registry-cleanup` | `101a70bdda805033dc12826a7fc19560396b0458` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `chore/release-freeze` | `5d47ee5697c6003e41c5eda0b41de5ce160064ae` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `chore/repo-path-governance` | `0a6c4b6f2a738e9b4a180707a49255fab076bee1` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `ci/macos-nonpublish-20261206` | `144b0ac8885260ab04629e7a7b4f3f84983ff861` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `docs/adr-records` | `bc914cb3d159e31951510d6114b79bdb50289eb8` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `docs/agent-modes` | `c8b5c0397dc644c397507f6fe604834e59b2d4d1` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `docs/agent-team-peer-messaging` | `1b3ec3b5e784661fd8bb74ab6eba6ec6e6a20805` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `docs/execution-system` | `e35dcf0a90447d070830588a6970391050f41e45` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `docs/maintenance` | `8e194bc9caf54f352c13af12c66e03196857d257` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `docs/public-docs-103` | `31f598f8a2e71f42c148d866eb530e596c056a32` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `docs/qq-wecom-pause` | `19cdfa8e3ffcf93498ec8a02a692d68dd7a7a01a` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `docs/team-lines-adr` | `e37c23c144d71556cf8d796abd6791dac3dafa74` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `docs/toolcall-deferred` | `e37c23c144d71556cf8d796abd6791dac3dafa74` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `docs/update-log-1.4.11` | `29e3854cb327861becdf2cc7cafa58836e82fa89` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/PluginRegistry` | `aec7c87aea4bc33127f082753d96ea5e1dbba1d9` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/StaticCompression` | `ab8b7b37afca6e6d3457a7f0a57521100ba900ec` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/UsageData` | `4eb68316245b548ca8f2151e12f640b6948ac350` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/active-surface-completion` | `ddb44711b5d05941801ca42b0d4ceed9704c24a4` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/adr-prd-skills` | `9880e8dbc4d852fb3b96fb6ef095baadfba068b0` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/android-cli-completion` | `a189d4385b6600fd8a7574059a3413ffb76cf2a5` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/backend-own` | `fdfa8ec2b77e73bf89908fd8f9b70c43fea19e51` | 2026-12-18 | 已合入 main（ancestor 校验）；worktree 已移除；脏工作树补丁/未跟踪文件已归档 ~/.zeta/parked-evidence/2026-12-18/branch-cleanup/ |
| `feat/chinese-generated-names` | `faad80d5ed4d947283e7ebc7cbc445aa1d3d39ec` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/design-bridge` | `cc7d39e0b8885d54b02f841ae70a9debe4c7f013` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/dev-isolation` | `1ee8d4c5328477e4cc4d8197345b8c48b1e78259` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/device-2fa` | `ff089ca901860dcd31b3308331fad51497e3b686` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/dreaming-core-20261205` | `793a5e39e1fb16da3ffd4b62bdceeaa17e88dbbf` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/dreaming-mnemopi-20261205` | `793a5e39e1fb16da3ffd4b62bdceeaa17e88dbbf` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/fleet-surface-20261205` | `f0316c81db636bdba2d917e5357239d1a92574ba` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/fleet-tape-address-20261205` | `0805f1127c79e632722bc2b53c020a99c65c78c6` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/im-onboarding-ui` | `70b60e725ee2c80c02f281a55fb48015bef937b6` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/im-three-form-1530` | `9aef372e769477344fbc0a491f2f5b95b0358155` | 2026-12-18 | 已合入 main（ancestor 校验）；worktree 已移除 |
| `feat/logo-04-cluster` | `b5a6019f04a26b14604ebf7f9e9f67d038c495af` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/mcp-elicitation-20261205` | `ecce4810c4b7d3c2afc7ee1d3c983562800867cd` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/model-visibility` | `8c77f1e778d93ce8f6dbc4d525bd6e3a5c1dadd5` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/original-gaps-finish` | `4c147ea4b0c85c5eac0f399d933ab6d99c530315` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/package-linkage` | `8317c78d586e1fc760abbc80af1d8d2648c44f11` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/pm-skill-control` | `165b6d981a99202d85e9a7a33acc17aa54b89b3d` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/report-completion` | `cc5337e8cec99def0e895f96c5b3dc20755c1cd2` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/resume-background-ownership` | `4c147ea4b0c85c5eac0f399d933ab6d99c530315` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/resume-visibility` | `7669881e170825b694bbfc227afd74c50906976a` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/retire-collab` | `29a331f3fb1e5a51e9f5ca9e54b0b85d17819e33` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/session-identity-v4` | `54208c38137d961713643a77c1121974280ae303` | 2026-12-18 | 已合入 main（ancestor 校验）；worktree 已移除 |
| `feat/session-window` | `a0a77fec6dd553a0e85afb88d491639af585b509` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/studio-capability-matrix` | `2d3569fe75fc5765d6eddf53efefbd9ed56e1aff` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/studio-im-settings` | `78f0d37ffbce6b4cbe06314f75d969254ce9db50` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/taste-layer` | `15183edda34b076eb4be4ddedacf583c818a513f` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/taste-memory` | `f6a7b9f75d930a46c04b0aae8825d4a42e853b8b` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/team-core` | `39dfeb67a1a9c2f8980396b6d3794c95272c3f67` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/team-git-form-1530` | `9aef372e769477344fbc0a491f2f5b95b0358155` | 2026-12-18 | 已合入 main（ancestor 校验）；worktree 已移除 |
| `feat/team-graph` | `8213593c24266b179e9bcf7d35dbae16683d0813` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/team-graph-producer` | `a8b5ca5831073945e21cda699fe13a5d7e94fb81` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/team-hub` | `9680df3c65afcf4bc289b18f99db05588d25ab2b` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/team-lead` | `7b7bc2a2ba3455768333030e02b9e2b9d2685d0d` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/team-lifecycle-finish` | `21785f155edc58da5b11347e6d5795e9971157cc` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/team-origin` | `176b39d69228bb4d6ffc7ca38a39d646ba05f7b6` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/team-rooms` | `0f681d332eac422a7735434f65eabb38857cc253` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/team-runtime` | `4c147ea4b0c85c5eac0f399d933ab6d99c530315` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/team-runtime-resume-agents` | `4c147ea4b0c85c5eac0f399d933ab6d99c530315` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/team-secretary` | `939518be2c515c93f45eed771a3854034934bfce` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/team-vibe-hardening` | `7f617760a1e96d06b26fe0a97e6b97b26dc742d0` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/tern-cleanup` | `916b982acc073826d516c1e338211510aaadcd87` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/tsp-read-gallery-host-20261205` | `456390013b9b7d35f4c977956d7f2ddafb7c04b7` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/tui-attachment-chips-20261205` | `1f5425f2ca84c87ce8d1300b0c9e0c191eb86d86` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/tui-compaction-20261205` | `703c77e53b7f9599b6895e1ce1ca056716c2d254` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/tui-read-gallery-20261205` | `9cb5f9631b2b040ec2e7fc0e7c32882c65d4fbac` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/tui-start-1530` | `b7731d6328fa4421b85eb299d2e5463659347649` | 2026-12-18 | 已合入 main（ancestor 校验）；worktree 已移除 |
| `feat/webui-model-config` | `44320ab644ceb706c537ce6dda1291ab0b6e03da` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/zetaide-phase3` | `b5a2ca059216916c080036ab8faa824c2ce6ddae` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `feat/zetaide-phase4` | `3dba6d8bb3a0c990a42f50d140b1b0804e93bec8` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/1.5.13-hotfix` | `82f054e11f13fa25630032ebd0df9cc440306299` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/acp-identity` | `a4886669274f831022bba87b925608a3167e21a6` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/b1-missing-session-image` | `d469af5193218a84f9dec1cb124b65174dc0b67a` | 2026-12-18 | 已合入 main（ancestor 校验）；worktree 已移除；脏工作树补丁/未跟踪文件已归档 ~/.zeta/parked-evidence/2026-12-18/branch-cleanup/ |
| `fix/b1-stop-settle` | `d469af5193218a84f9dec1cb124b65174dc0b67a` | 2026-12-18 | 已合入 main（ancestor 校验）；worktree 已移除；脏工作树补丁/未跟踪文件已归档 ~/.zeta/parked-evidence/2026-12-18/branch-cleanup/ |
| `fix/b1-yaml-comments` | `d469af5193218a84f9dec1cb124b65174dc0b67a` | 2026-12-18 | 已合入 main（ancestor 校验）；worktree 已移除；脏工作树补丁/未跟踪文件已归档 ~/.zeta/parked-evidence/2026-12-18/branch-cleanup/ |
| `fix/b1-yaml-roundtrip` | `d469af5193218a84f9dec1cb124b65174dc0b67a` | 2026-12-18 | 已合入 main（ancestor 校验）；worktree 已移除；脏工作树补丁/未跟踪文件已归档 ~/.zeta/parked-evidence/2026-12-18/branch-cleanup/ |
| `fix/board-tool` | `234e9fc7d5f0fe2c63e3ca236a8d24b76cd94ac6` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/channels-project-routing` | `b91d0bc3c30c0923ab6701878f1e0b18e45fe920` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/channels-security` | `bb3e73dcc52d362d119f45e972f3f3ae2bf164d3` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/cli-docs` | `08e1cbf1ce0e213db9108a2dbf654d024c96ff99` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/desktop-sharp` | `2e6d322f36f7f93c2857ae01c242bf8565bd6b82` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/desktop-shell` | `5b50c3ebd228f8a42fcfa3f5b0f0eef6b27dfdbb` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/desktop-size-audit` | `f148141eec18b4455e92ef3f9033c3660e4bdedb` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/desktop-titlebar` | `2e07b6ac14126b34726b0b4547ff35e17e4fa03c` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/desktop-window-controls` | `21c226de7587984fb65b0795fff61f57403c9b1a` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/export-viewer-metadata` | `5cf68d82c06fd95e67a9488b3d0e7e700126a81b` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/favicon-brand` | `fa54e4eab24a33e855607c0c6459c05296496c8f` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/im-session-origin` | `ff5f7603cfb22c90e7a2b1d64acb20f57b989d4f` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/omp-acp` | `ba2833b395060985c4865d777b534063e6da4f8e` | 2026-12-18 | 已合入 main（ancestor 校验）；worktree 已移除 |
| `fix/omp-agent-core` | `ba2833b395060985c4865d777b534063e6da4f8e` | 2026-12-18 | 已合入 main（ancestor 校验）；worktree 已移除 |
| `fix/omp-ai-auth` | `ba2833b395060985c4865d777b534063e6da4f8e` | 2026-12-18 | 已合入 main（ancestor 校验）；worktree 已移除；脏工作树补丁/未跟踪文件已归档 ~/.zeta/parked-evidence/2026-12-18/branch-cleanup/ |
| `fix/omp-ai-provider` | `ba2833b395060985c4865d777b534063e6da4f8e` | 2026-12-18 | 已合入 main（ancestor 校验）；worktree 已移除；脏工作树补丁/未跟踪文件已归档 ~/.zeta/parked-evidence/2026-12-18/branch-cleanup/ |
| `fix/omp-native-bazel-night` | `6a762ba05af5fd8b510cae84de41da7e17377906` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/omp-residue` | `8f2df8f93fbe19bd6dc0b2ce78592b60644c5e79` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/omp-session-history` | `ba2833b395060985c4865d777b534063e6da4f8e` | 2026-12-18 | 已合入 main（ancestor 校验）；worktree 已移除 |
| `fix/omp-tools-edit` | `ba2833b395060985c4865d777b534063e6da4f8e` | 2026-12-18 | 已合入 main（ancestor 校验）；worktree 已移除 |
| `fix/omp-tools-runtime` | `ba2833b395060985c4865d777b534063e6da4f8e` | 2026-12-18 | 已合入 main（ancestor 校验）；worktree 已移除 |
| `fix/omp-ui-residue` | `5744bec3a675061565fb2331f9152fabbc5c5bf9` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/omp-url-web` | `ba2833b395060985c4865d777b534063e6da4f8e` | 2026-12-18 | 已合入 main（ancestor 校验）；worktree 已移除 |
| `fix/package-linkage-151` | `2f53099d9902814fcde097ea3d71a7136af3d848` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/pi-messenger` | `ea6a387d603b7149f529870fcb06960cc2e3d5a6` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/release-1.4.13-leaves` | `c09e34571b964b4b1a6173304cf801e4c99045d5` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/release-notes-desktop-browser` | `c86f13901538aef278ace540c03900142fc18362` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/remote-probe-zeta-bins` | `95a3d697041e5e57a8cc9e57fbb46649ee26c2c0` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/resume-project-separator` | `236c42d52010eb01a9717e827f72bc87f139c874` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/room-wake-repair` | `1d7a35b8bed04d7278216b115af649e776552d52` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/runtime-diagnostics` | `8a591b8dae1b4cbfca39c82bf11061a7bdf2f403` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/server-auth` | `c6c5f56975eb93c4b8e325519e9b1ce71a6d6509` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/session-path-binding` | `ef3bcbd3708955e1411098a3ac125da9505e48bb` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/shared-im-conversation` | `faad80d5ed4d947283e7ebc7cbc445aa1d3d39ec` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/stats-i18n` | `cc7118fabe670dab4370da0ea81fb479648c8ef6` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/stats-spotlight` | `51c6a275b93e47ea395aedf682f223fbcf9a4641` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/studio-accounts-20261116` | `31f598f8a2e71f42c148d866eb530e596c056a32` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/studio-agent-surfaces-20261116` | `31f598f8a2e71f42c148d866eb530e596c056a32` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/studio-annotations-20261116` | `31f598f8a2e71f42c148d866eb530e596c056a32` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/studio-artifact-desktop-20261116` | `31f598f8a2e71f42c148d866eb530e596c056a32` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/studio-artifact-renderer-20261116` | `31f598f8a2e71f42c148d866eb530e596c056a32` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/studio-browser-closure-20261116` | `733d7dad02e9cd9a547ce56043d14d3888f1f543` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/studio-compaction-20261116` | `31f598f8a2e71f42c148d866eb530e596c056a32` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/studio-computer-producer` | `733d7dad02e9cd9a547ce56043d14d3888f1f543` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/studio-evaluation-producer` | `733d7dad02e9cd9a547ce56043d14d3888f1f543` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/studio-fake-surfaces` | `ea1f80e8a973c38656982cc2d479389a863deee3` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/studio-feature-settings-20261116` | `31f598f8a2e71f42c148d866eb530e596c056a32` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/studio-history-controls-20261116` | `31f598f8a2e71f42c148d866eb530e596c056a32` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/studio-host-ops` | `3d00203efd9264a80744d4c285a8df9543987529` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/studio-ida-20261116` | `31f598f8a2e71f42c148d866eb530e596c056a32` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/studio-media-20261116` | `31f598f8a2e71f42c148d866eb530e596c056a32` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/studio-native-extension-links-20261116` | `31f598f8a2e71f42c148d866eb530e596c056a32` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/studio-portability-fence-20261116` | `31f598f8a2e71f42c148d866eb530e596c056a32` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/studio-rpc` | `2e6d322f36f7f93c2857ae01c242bf8565bd6b82` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/studio-session-worktrees-20261116` | `31f598f8a2e71f42c148d866eb530e596c056a32` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/studio-surface-closure-20261116` | `733d7dad02e9cd9a547ce56043d14d3888f1f543` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/studio-two-factor-20261116` | `e60784b47add8925f9ae5e2b24f4b5d92ef699d6` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/studio-utilities-20261116` | `31f598f8a2e71f42c148d866eb530e596c056a32` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/studio-view-fence-20261116` | `31f598f8a2e71f42c148d866eb530e596c056a32` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/tui-async-outcome-20261205` | `945a5efccd2099ffabca2e28f6a1d0f4a6ab356f` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/tui-resume-timings-20261205` | `935ea9de919f3c9519f36fb9f22a01c0e18c1b64` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/tui-working-intent-20261205` | `4b86e4177a9af38393cfc29ec9e5627a9c2b8bbc` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/ui-audit-p0` | `a7132d9a821782e52d6159c56cd6adc60eb24287` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/ui-naming` | `a9bd8dab41b4815acf309733177afac02ebbcc11` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/zeta-theme-preview` | `7f31c566b4493175a343c330c970f2a88379733e` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `fix/zetaide-theme-flash` | `c3d153f659ccbf53455fde0f34a736d976d51f1c` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `perf/mermaid-lazy-chunk` | `b1f86971f8eaf9124f7767ef83540aa0a1a06380` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `perf/startup-latency` | `8520f292f3eee1d8b79ea9a5d9b00d048f03f64e` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `perf/tui-subagent-load` | `13f3edd1317ed16add5de51a4e043ffeec4bbce1` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `port/studio-sidebar` | `d5ef794bfd7bd01eefcde4da1408707cccb46590` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `recover/original-gaps-20261117` | `c25b45e854ba41d769fd564fe1126325310407c8` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `release/1.5.2-prep` | `bb069a2b7cd151a26f9f367287a48609406cab71` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `research/upstream-tui-20261205` | `793a5e39e1fb16da3ffd4b62bdceeaa17e88dbbf` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `sync/omp-19.3-final` | `164e78b593586c66be831c02f50c7e30464caa33` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `sync/omp-release/v18.15.0` | `e7d7f7f577685ef4f9f97fe73ae05824ff5fbb0b` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `sync/omp-release/v18.18.0` | `42cdcd6c6878ec772ad5247c506b31e022eba6c7` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `sync/omp-release/v18.18.1-2` | `e9eacee906eed2113530663b701a3283a68dce59` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `sync/omp-release/v18.18.3` | `bdcc8274717307ad9529610aeaa2493332e1143b` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `sync/omp-release/v18.19.0` | `151e433cf5e53d89184aad2aa9705432c044db84` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `sync/omp-release/v18.20.0` | `6a762ba05af5fd8b510cae84de41da7e17377906` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `sync/omp-release/v19.1.0` | `8a92b497ceaa53532bc2c73935dfc5b0a588e645` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `sync/omp-release/v19.2.0` | `729a8a3c946914cd20700cb0bb3fc5119eca987f` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `sync/studio-release/v0.2.0` | `faad80d5ed4d947283e7ebc7cbc445aa1d3d39ec` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `sync/studio-v0.2.4` | `03c247259d1bcc266225d550fda91e9dce6e80d7` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `sync/termide-0.51` | `bd0afca918d29588dfee3b0aaf5f0d00528f0a70` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `vendor/termide-0.49.0` | `9027ee09770915882dddfec865bb95bc1d01c072` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `verify/req099-eval-close` | `31f598f8a2e71f42c148d866eb530e596c056a32` | 2026-12-18 | 已合入 main（ancestor 校验） |
| `docs/channel-metadata` | `bd16f95a580d918d803077c1c2646139aeb4b44e` | 2026-12-18 | 补丁等价内容已在 main（git cherry 全部 -） |
| `docs/im-session-status` | `487f57b4ba7fb3dc6b968febd0759a2423db01fd` | 2026-12-18 | 补丁等价内容已在 main（git cherry 全部 -） |
| `feat/default-logo-avatar` | `4cd4ccc8c9701fc55c604ed9574001fb02433e11` | 2026-12-18 | 补丁等价内容已在 main（git cherry 全部 -） |
| `feat/official-html-report-skill` | `9855cfa104e0775a5fcad51a6012c7e9631a901c` | 2026-12-18 | 补丁等价内容已在 main（git cherry 全部 -） |
| `feat/report-provenance` | `2704ae8554ca24a39882a891fe79ac9b55f5bc17` | 2026-12-18 | 补丁等价内容已在 main（git cherry 全部 -） |
| `feat/team-rooms-finish` | `59fb13f0cd25ea810eaa2b631a891b014eb04038` | 2026-12-18 | 补丁等价内容已在 main（git cherry 全部 -） |
| `feat/team-surfaces-finish` | `52ac27efc8b1ae0e808e11f34a79f4cf8fc4d9b8` | 2026-12-18 | 补丁等价内容已在 main（git cherry 全部 -） |
| `fix/cli-help-inventory` | `5d0eb63bf1e3b712941e4f88eb2a13a1e4dc82a7` | 2026-12-18 | 补丁等价内容已在 main（git cherry 全部 -） |
| `fix/im-adapters-ci` | `a934c307d1f8a0b879e57f9b15899640542c2c1a` | 2026-12-18 | 补丁等价内容已在 main（git cherry 全部 -） |
| `fix/plugin-chain-naming` | `c2af6acae875ee6324fb0a51174b8c9ab1b571be` | 2026-12-18 | 补丁等价内容已在 main（git cherry 全部 -） |
| `fix/plugin-cutover-proof` | `6e0c853b7ac2f540144e00db109d4781094c0735` | 2026-12-18 | 补丁等价内容已在 main（git cherry 全部 -） |
| `fix/report-cd` | `962654e9337b73a40f3f275c7a537776e1122014` | 2026-12-18 | 补丁等价内容已在 main（git cherry 全部 -） |
| `fix/report-tui` | `da27494b1b0727e93041a8e58f74627758de570d` | 2026-12-18 | 补丁等价内容已在 main（git cherry 全部 -） |
| `perf/large-session-load` | `22819ef5d3852589d20952088966b5a683a85b52` | 2026-12-18 | 补丁等价内容已在 main（git cherry 全部 -） |
| `perf/plugin-roots-resolution-cache` | `35767d329aad18cf4dafd31730dee21a1a15dc1b` | 2026-12-18 | 补丁等价内容已在 main（git cherry 全部 -） |


### 2026-12-24 已合并分支与 worktree 清理

本轮删除 89 条已并入 `main` 的本地分支与 83 个 worktree 目录；远端分支与 `dev/*` 未动。
未提交改动已按 worktree 归档到 `temp/wt-evidence-2026-12-24/`（补丁 + status），删除前未丢数据。

| 分支 | SHA | 退役日期 | 原因 |
|---|---|---|---|
| `chore/zeta-delegation` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/zeta-delegation.patch` |
| `docs/adr-15-queue-governance` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/adr-15-queue-governance.patch` |
| `docs/next-governance` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/next-governance.patch` |
| `feat/agent-presets-roles-147` | `2e199326d0a` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/agent-presets-roles-147.patch` |
| `feat/android-pages-nav` | `70ec7feb9d7` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/android-pages-nav.patch` |
| `feat/backend-session-tabs` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/backend-session-tabs.patch` |
| `feat/hex-topology-20261220` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/hex-topology-20261220.patch` |
| `feat/im-memory-scopes-114` | `81add09534d` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/im-memory-scopes-114.patch` |
| `feat/mygo-parallel-native-20261220` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/mygo-parallel-native-20261220.patch` |
| `feat/mygo-start-banner` | `38f354bea6f` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/mygo-start-banner.patch` |
| `feat/mygo-terminal-session-selector` | `d3ad2e1cab5` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/mygo-terminal-session-selector.patch` |
| `feat/mygo-tsp-pages-closure` | `a0af608db40` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/mygo-tsp-pages-closure.patch` |
| `feat/mygo-tsp-sdk-0-1-0` | `dfa3b8b91df` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/mygo-tsp-sdk-0-1-0.patch` |
| `feat/mygo-ui` | `1018aa83b73` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/mygo-ui.patch` |
| `feat/opencode-start-screen` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/opencode-start-screen.patch` |
| `feat/pages-slash-command-20261220` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/pages-slash-command-20261220.patch` |
| `feat/plugin-html-page` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/plugin-html-page.patch` |
| `feat/plugin-overlay-ui` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/plugin-overlay-ui.patch` |
| `feat/remote-hosts-ui` | `c1517cd4513` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/remote-hosts-ui.patch` |
| `feat/resume-usage-metrics` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/resume-usage-metrics.patch` |
| `feat/rich-output-final` | `f349e9b4175` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/rich-output-final.patch` |
| `feat/rich-output-present` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/rich-output-present.patch` |
| `feat/rich-output-tsp` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/rich-output-tsp.patch` |
| `feat/session-mode-handoff` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/session-mode-handoff.patch` |
| `feat/settings-env-editor` | `9ffadd6866f` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/settings-env-editor.patch` |
| `feat/team-catalog-identity-128-92` | `da078ad1751` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/team-catalog-identity-128-92.patch` |
| `feat/team-persona-packs-94` | `80e255aceea` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/team-persona-packs-94.patch` |
| `feat/terminal-database` | `e0a51f42a09` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/terminal-database.patch` |
| `feat/terminal-kanban-canvas` | `e85a476e62f` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/terminal-kanban-canvas.patch` |
| `feat/terminal-notes-notebook` | `048db58491d` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/terminal-notes-notebook.patch` |
| `feat/terminal-resource-backend` | `c2d74e03a50` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/terminal-resource-backend.patch` |
| `feat/terminal-resource-ui` | `7cb540a56c9` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/terminal-resource-ui.patch` |
| `feat/terminal-tab-animation` | `726bccdc9d4` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/terminal-tab-animation.patch` |
| `feat/tsp-sdk-contract-gaps` | `f590cf8ab87` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/tsp-sdk-contract-gaps.patch` |
| `feat/update-page-194-core` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/update-page-194-core.patch` |
| `feat/update-page-194-ui` | `26b4e215e59` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/update-page-194-ui.patch` |
| `feat/zeta-core` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/zeta-core.patch` |
| `feat/zeta-pages-resume` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/zeta-pages-resume.patch` |
| `fix/1.5.37-archive-replay` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/1.5.37-archive-replay.patch` |
| `fix/1.5.37-audio-side-context` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/1.5.37-audio-side-context.patch` |
| `fix/1.5.37-cache-warmer` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/1.5.37-cache-warmer.patch` |
| `fix/1.5.37-catalog-claude56` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/1.5.37-catalog-claude56.patch` |
| `fix/1.5.37-catalog-providers` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/1.5.37-catalog-providers.patch` |
| `fix/1.5.37-eval-handles` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/1.5.37-eval-handles.patch` |
| `fix/1.5.37-mcp-oauth-scheme` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/1.5.37-mcp-oauth-scheme.patch` |
| `fix/1.5.37-mcp-schema` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/1.5.37-mcp-schema.patch` |
| `fix/1.5.37-peer-addressing` | `f290cfa0e23` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/1.5.37-peer-addressing.patch` |
| `fix/1.5.37-peer-mesh-core` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/1.5.37-peer-mesh-core.patch` |
| `fix/1.5.37-quiet-usage` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/1.5.37-quiet-usage.patch` |
| `fix/1.5.37-resume-unanswered` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/1.5.37-resume-unanswered.patch` |
| `fix/1.5.37-settings-toolactivity` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/1.5.37-settings-toolactivity.patch` |
| `fix/1.5.37-tools-a` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/1.5.37-tools-a.patch` |
| `fix/1.5.37-tools-b` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/1.5.37-tools-b.patch` |
| `fix/cd-picker-render` | `fe6850b8abe` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/cd-picker-render.patch` |
| `fix/data-integrity-small` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/data-integrity-small.patch` |
| `fix/lsp-shared-startup-cancel` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/lsp-shared-startup-cancel.patch` |
| `fix/main-ci` | `1e482546baa` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/main-ci.patch` |
| `fix/mygo-git-ssh-integration` | `4ce020b7e2e` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/mygo-git-ssh-integration.patch` |
| `fix/mygo-terminal-render-16` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/mygo-terminal-render-16.patch` |
| `fix/next-subagent-main` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/next-subagent-main.patch` |
| `fix/next-team-vibe` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/next-team-vibe.patch` |
| `fix/next-tui-chrome` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/next-tui-chrome.patch` |
| `fix/next-tui-rich` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/next-tui-rich.patch` |
| `fix/notify-osc99-noise` | `e9ca00bc3f0` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/notify-osc99-noise.patch` |
| `fix/omp-v19-8-6-verify` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/omp-v19-8-6-verify.patch` |
| `fix/plugin-session-core` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/plugin-session-core.patch` |
| `fix/pty-controller-fixes` | `3c9215996d2` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/pty-controller-fixes.patch` |
| `fix/pty-native-fixes` | `315e7e389ce` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/pty-native-fixes.patch` |
| `fix/resume-stable-order-20261220` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/resume-stable-order-20261220.patch` |
| `fix/safe-attach-service-20261220` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/safe-attach-service-20261220.patch` |
| `fix/snapcompact-frame-budget` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/snapcompact-frame-budget.patch` |
| `fix/status-compaction-display-20261220` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/status-compaction-display-20261220.patch` |
| `fix/status-session-isolation-20261220` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/status-session-isolation-20261220.patch` |
| `fix/team-honeycomb-accept` | `0c174b0147c` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/team-honeycomb-accept.patch` |
| `fix/team-mode-exit` | `38602fdbbe3` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/team-mode-exit.patch` |
| `fix/terminal-grid-growth` | `c3285c69ff8` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/terminal-grid-growth.patch` |
| `fix/tsp-page-close-parity` | `03b9fd5b440` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/tsp-page-close-parity.patch` |
| `fix/tui-clickable-actions` | `21ff139615a` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/tui-clickable-actions.patch` |
| `fix/tui-focus-drafts` | `bab385b243f` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/tui-focus-drafts.patch` |
| `fix/wait-self-deadlock-audit` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/wait-self-deadlock-audit.patch` |
| `model-config-unify` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/model-config-unify.patch` |
| `modeler-preset` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/modeler-preset.patch` |
| `mygo-beta15` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/mygo-beta15.patch` |
| `omp-v19-8-6-lsp-restart` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/omp-v19-8-6-lsp-restart.patch` |
| `stream-truncation-retry` | — | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/stream-truncation-retry.patch` |
| `trial-shared-config` | `93bb631e97f` | 2026-12-24 | 已并入 main（ancestor 校验），worktree 与本地分支已删；未提交内容归档于 `temp/wt-evidence-2026-12-24/trial-shared-config.patch` |

## 定期动作

- `merge-gate` 的 `branch registry` 门禁会在本地跑：未登记分支、登记了却消失的 `keep` 行、
  超过 30 天的 `feat/*|fix/*|chore/*`、超过 90 天的 `backup/*|spike/*` 都会报出来。
- 定期运行 `bun scripts/branch-cleanup.ts` 审计本地分支；候选先 dry-run，再
  `--apply`（产出 bundle、更新本表、删分支）。`dev/*`/`park/*`/`archive/*` 默认受保护。
- 每轮上游同步结束（台账更新后）检查一次：`sync/omp-release/*` 应只剩当前在飞的。
