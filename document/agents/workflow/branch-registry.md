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

3. **删除前先登记**：把分支名、SHA、日期、原因写进「已退役」表。恢复：
   `git branch <name> <sha>`（gc 之前一直可用）。
4. **worktree 里的未提交内容不算分支内容**：worktree 脏着就删 = 直接丢数据。
   先 commit（或拷到 `~/.zeta/parked-evidence/<date>/`），再删 worktree。
5. 一轮落地 ≤1 次 push（见根 `AGENTS.md` §7）；本表不改变那条规则。

2026-11-17 主线开发裁决：本轮已核账的历史分支保留为恢复引用，表内旧 `temp/<topic>`
路径是来源记录，不代表工作树仍存在；主代理收口后统一移除临时载体。旧“合入后删”行不
授权自动删除用户/dev/park分支；本轮不删除heads，后续活跃开发统一在main。

## 在册分支（2026-11-01）

| 分支 | 类别 | 内容 | 负责人 | 建立 | 何时删 |
|---|---|---|---|---|---|
| `feat/session-identity-v4` | feat | ADR-0142 会话规范身份（conversationId 不可变、segmentId/identityHash）与回归测试；worktree `temp/session-identity` | SessionIdentity | 2026-12-14 | 并入 `main` 后删（删前记 SHA） |
| `fix/b1-missing-session-image` | fix | REQ-201，增量已回收到 `main` 并核对；原始补丁 `local://b1-missing-session-image.patch`，工作树 `temp/b1-missing-session-image` | ResumeImages | 2026-12-08 | 主线提交后退役，删前记 SHA |
| `fix/b1-yaml-comments` | fix | REQ-202，回归复现；原始补丁 `local://b1-yaml-comments-repro.patch`，工作树 `temp/b1-yaml-comments` | SettingsYaml | 2026-12-08 | ADR-0118 决定且复现回收后退役，删前记 SHA |
| `fix/b1-yaml-roundtrip` | fix | REQ-202 按 ADR-0118 实现 YAML 注释保留，工作树 `temp/b1-yaml-roundtrip` | YamlRoundtrip | 2026-12-08 | 回收并验证后退役，删前记 SHA |
| `fix/b1-stop-settle` | fix | REQ-203 B1 会话终止通知与 Todo 恢复，工作树 `temp/b1-stop-settle` | SessionSettle | 2026-12-08 | 回收并验证后退役，删前记 SHA |
| `fix/zetaide-theme-flash` | fix | Stop TermIDE theme motion preview and remove the preview state; worktree `temp/zetaide-theme-flash` | agent | 2026-12-07 | 并入 `main` 后删（删前记 SHA） |
| `fix/zeta-theme-preview` | fix | Zeta Code 主题设置/选择器取消逐项实时预览，只在确认时应用；worktree `temp/zeta-theme-preview` | agent | 2026-12-07 | 并入 `main` 后删（删前记 SHA） |
| `research/upstream-tui-20261205` | research | OMP v19.3.0→v19.4.1/v19.4.4 TUI 变更调查与回迁候选；worktree `temp/upstream-tui-research` | agent | 2026-12-05 | 调查归档后删（删前记 SHA） |
| `feat/tui-compaction-20261205` | feat | #338 活动分支压缩次数状态栏；worktree `temp/tui-compaction` | agent | 2026-12-05 | 并入 `main` 后删（删前记 SHA） |
| `fix/tui-async-outcome-20261205` | fix | #339 后台任务真实状态/intent/exit code；worktree `temp/tui-async-outcome` | agent | 2026-12-05 | 并入 `main` 后删（删前记 SHA） |
| `feat/tui-attachment-chips-20261205` | feat | #340 图片加载期间即时附件 chip；worktree `temp/tui-attachment-chips` | agent | 2026-12-05 | 并入 `main` 后删（删前记 SHA） |
| `feat/mcp-elicitation-20261205` | feat | #341 MCP form elicitation 与 Decline/Cancel；worktree `temp/mcp-elicitation` | agent | 2026-12-05 | 并入 `main` 后删（删前记 SHA） |
| `feat/fleet-surface-20261205` | feat | #342 fleet tray/thread/tape/wait console；worktree `temp/fleet-surface` | agent | 2026-12-05 | 并入 `main` 后删（删前记 SHA） |
| `feat/tui-read-gallery-20261205` | feat | #343 read 图片 gallery 与文件回退；worktree `temp/tui-read-gallery` | agent | 2026-12-05 | 并入 `main` 后删（删前记 SHA） |
| `fix/tui-resume-timings-20261205` | fix | #344 resume 后工具/思考耗时；worktree `temp/tui-resume-timings` | agent | 2026-12-05 | 并入 `main` 后删（删前记 SHA） |
| `fix/tui-working-intent-20261205` | fix | #345 working row 保留最后工具 intent；worktree `temp/tui-working-intent` | agent | 2026-12-05 | 并入 `main` 后删（删前记 SHA） |
| `feat/tsp-read-gallery-host-20261205` | feat | #343 TSP host `omp.reads` gallery/peek/lightbox/attachment；worktree `temp/tsp-read-gallery-host` | agent | 2026-12-05 | 并入 `main` 后删（删前记 SHA） |
| `feat/fleet-tape-address-20261205` | feat | #342 phase 4-5 work tape + `@agent` addressing；worktree `temp/fleet-tape-address` | agent | 2026-12-05 | 并入 `main` 后删（删前记 SHA） |
| `ci/macos-nonpublish-20261206` | ci | 恢复 macOS 非发布 CI 构建/测试 lane；worktree `temp/macos-action` | agent | 2026-12-06 | 并入 `main` 后删（删前记 SHA） |
| `fix/win-uia-bounds-20261206` | fix | Windows UIA 有界客户端/超时语义；worktree `temp/win-uia` | agent | 2026-12-06 | 并入 `main` 后删（删前记 SHA） |
| `feat/dreaming-core-20261205` | feat | Dreaming 设置门禁、journal、宿主侧无会话 runner；worktree `temp/dreaming-core` | agent | 2026-12-05 | 并入 `main` 后删（删前记 SHA） |
| `feat/dreaming-naming-20261205` | feat | 伴生模式中文命名、Dreaming/凝练/演化边界与 i18n/docs；worktree `temp/dreaming-naming` | agent | 2026-12-05 | 并入 `main` 后删（删前记 SHA） |
| `feat/dreaming-mnemopi-20261205` | feat | Mnemopi DreamStore 适配与 dream 操作执行；worktree `temp/dreaming-mnemopi` | agent | 2026-12-05 | 并入 `main` 后删（删前记 SHA） |
| `sync/omp-release/v19.1.0` | sync | OMP `v19.1.0` 真 merge；tip `8a92b497ceaa`；已合入 `main` | main | 2026-11-23 | 已并入 `main`；保留作恢复引用，删除前记 SHA |
| `sync/omp-release/v19.2.0` | merge | OMP `v19.2.0` 真 merge（`cc12f580c58`，父 `c1deb382dcd` + `5c5ecb16fa4`）；本地已合入 `main`（`8c6a566ad1`）；worktree `temp/sync-19.2` | main | 2026-11-25 | 远端推送待补对象；删除前记 SHA |
| `sync/omp-release/v19.0.0` | sync | OMP v19.0.0 真 merge；worktree `temp/omp-v19.0.0`，tip `579992ddd2e`；PR #325 | main | 2026-11-19 | 用户合并/关闭后删，删前记 SHA |
| `sync/studio-v0.2.4` | sync | Studio v0.2.4 机械差异 + 共享协议/包同步；tip `03c247259d`；Host/契约适配已完成并随 v1.5.13 发布 | main | 2026-11-21 | 已并入 `main`；保留作恢复引用，删除前记 SHA |
| `fix/1.5.13-hotfix` | fix | 1.5.13 热修与路径治理；worktree `temp/1.5.13-hotfix`，tip `82f054e11f`；Studio v0.2.4、plan 自启门禁均已合入；v1.5.13 发布提交 `81e18b9184`（tag `v1.5.13`） | main | 2026-11-21 | 已随 v1.5.13 发布；分支保留作恢复引用，删除前记最终 SHA |
| `chore/repo-path-governance` | chore | 仓库路径治理：ADR-0080、retired/ 边界、旧 Zetawork/web-ui 迁移；worktree `temp/repo-governance`，tip `0a6c4b6f2a7` | main | 2026-11-20 | 已并入 main；分支保留作恢复引用，删除前记 SHA |
| `fix/room-wake-repair` | fix | 源会话房间唤醒origin与child-ready通知重试修复；隔离`temp/room-wake-repair` | RoomWakeRepair / main | 2026-11-17 | 本轮清除worktree；分支保留作恢复引用 |
| `fix/rpc-client-repair` | fix | attach/RPC连接来源逐消息标记修复，tip `8677187f0834ff797a2069e629b4e69b999b6e5d`；窄补丁已纳入main | RpcClientRepair / main | 2026-11-17 | 本轮清除worktree；分支保留作恢复引用 |
| `fix/saved-build-fixes` | fix | 2026-11-17 保存的 Nix/browser/release-scope 窄修复恢复；tip `9e0f70904c0284bd9bbbdf97a86ec97f4bfdfe0c`，补丁已适配主线 | SavedBuildFixes / main | 2026-11-17 | 本轮清除 worktree；分支保留作恢复引用，后续由 main 开发 |
| `recover/original-gaps-20261117` | recover | Feishu/Robomp/工件来源门禁原始补丁恢复，基线 `c25b45e854ba41d769fd564fe1126325310407c8`，staged delta 已归档并纳入 main | OriginalGapRecovery / main | 2026-11-17 | 本轮清除 worktree；分支保留作恢复引用 |
| `fix/studio-evaluation-producer` | fix | REQ-099 Studio v0.2.1 evaluation Host/runtime producer adaptation; isolated `temp/studio-evaluation-producer` | StudioEvaluationProducer | 2026-11-15 | 验收并入集成分支后删（删前记 SHA） |
| `fix/studio-computer-producer` | fix | REQ-099 Studio v0.2.1 passive native computer/Host private media producer; isolated `temp/studio-computer-producer` | StudioComputerProducer | 2026-11-15 | 验收并入集成分支后删（删前记 SHA） |
| `fix/report-automation` | fix | REQ060 roboomp 离线回放/XDG/CLI + REQ022 v18.18.3 台账纠正；worktree `temp/report-automation`（sparse） | agent | 2026-11-11 | 合入 `main` 后删（删前记 SHA） |
| `park/session-fork-diff` | park | 会话 fork 结构差异：`forkDiff(a,b)` 按 entry id 分出 added/removed/changed 与共同祖先；含 `session fork --diff` 接线与 8 个测试。**原 `feat/superagent-runtime`**，2026-11-01 已 commit（`2e542337c1d`） | user | 2026-10-31 | 决定是否把 diff 暴露给 `session fork` 之后再动 |
| `feat/pet-rust` | park | 桌宠 Rust crate（未提交，9 files，`main/crates/zetapet/`） | user | 2026-10-21 | P1 暂缓；保持 park，不动 |
| `feat/pet-packaging` | park | 桌宠 npm 打包（未提交，5 files，`main/npm/pet/`） | user | 2026-10-21 | 同上 |
| `docs/roadmap-audit` | docs | DSH 内核 + TUI/IM 两份 2026-10-31 审计（+24 行，已 commit `faea369a066`） | agent | 2026-10-31 | **等用户提交 `document/roadmap.md` 的改动后**再合（否则工作区脏，git 拒绝合并） |
| `sync/omp-release/v18.15.0` | sync | OMP v18.15.0（`3fedf8d5326`）真 merge，基于 `feat/taste-memory`；56 处冲突按类别 resolve（Zeta 面保留、测试取上游后 `.omp→.zeta`、代码上游语义 + 重放 Zeta-only）；worktree `temp/sync-18.15` | agent | 2026-11-02 | 六阶段门禁与 CI 绿后并入 `main`，删前记 SHA |
| `feat/session-window` | feat | 会话转写窗口：`GET /api/sessions/:id?window&limit&origin`、宿主游标带边界 entryId；worktree `temp/session-window` | agent | 2026-11-06 | 合入 `main` 后删（删前记 SHA） |
| `chore/registry-cleanup` | chore | 退役 `feat/ship-webapp` / `feat/transcript-read` 的登记行；worktree `temp/registry-cleanup` | agent | 2026-11-06 | 下一轮清理时删并登记退役 |
| `feat/taste-layer` | feat | P4 `taste` super-memory 层本体（`packages/coding-agent/src/{taste,tools/super-memory.ts,prompts/taste}`、设置/角色/session 接线、`docs/memory.md` + `docs/tools/super_memory.md` + `docs/models.md`、`test/taste/`）；基于 `sync/omp-release/v18.15.0` 的 `e7d7f7f5776`。worktree `temp/taste-layer` | agent | 2026-11-02 | 并入 `main` 后删（合并前记 SHA） |
| `feat/taste-memory` | feat | P0–P2 上游 host/默认值清理 + `check-no-upstream-defaults` / `check-doc-host-parity` 两个新门禁；随后在此之上做 P4 `taste` super-memory 层（`packages/coding-agent/src/taste/`）。worktree `temp/taste-memory` | agent | 2026-11-02 | P4 落地并入 `main` 后删（合并前记 SHA） |
| `feat/design-bridge` | feat | 工作区级 OpenDesign 桥：`.zeta/design.yml` 开关、`/design` 命令、单个 `design` 工具（托管 MCP + `od` CLI）、安装/daemon/MCP 状态检测；默认关闭，不写全局；worktree `temp/design-bridge` | agent | 2026-11-04 | 合入 `main` 后删（删前记 SHA） |
| `fix/ui-audit-p0` | fix | `document/ui-bugfix-report.md` 的 P0/P1/P2 UI/功能修复：托盘驻留、分栏/页脚、会话删除、modal 交互与浮岛视觉；附带 Git 面板提交全部更改/推送闭环；worktree `temp/ui-audit-fixes` | agent | 2026-11-04 | 修复合入 `main` 后删（删前记 SHA） |
| `backup/pre-studio-ui-2026-11-05` | backup | Studio 迁移前冻结快照，`c1f6c6c6a79789ed99e37c42b14f3648e00fe624`（`v1.4.10` 线）；已推 `origin` | agent | 2026-11-05 | 迁移分支通过全量验证后再删（删前记 SHA） |
| `dev/main-v1830-wip` | dev | v18.3.0 合并 WIP（2026-09-25，已被 v18.14.2 远超） | user | 2026-09-25 | **用户决定**；技术上是死的 |
| `port/studio-conversation` | port | Studio 会话面语义移植（`d2ab1add16f`，未并入 `main`；内容随 `feat/web-ui-studio-migration` 走） | agent | 2026-11-05 | 迁移分支合入 `main` 后删；删前记 SHA |
| `port/studio-sidebar` | port | Studio 侧栏移植 + `port/studio-pages` 合并（`d5ef794bfd7`，未并入 `main`） | agent | 2026-11-05 | 迁移分支合入 `main` 后删；删前记 SHA |
| `temp/release-dispatch` | temp | 临时 release dispatch 工作流实验（`89963b49b81`，未并入 `main`） | unassigned | — | 实验结束即删；删前记 SHA |
| `feat/StaticCompression` | feat | 静态资源构建期预压缩（`.br`/`.gz` 边车）+ `Accept-Encoding` 协商；worktree `temp/StaticCompression` | agent | 2026-11-06 | 合入 `main` 后删（删前记 SHA） |
| `feat/PluginRegistry` | feat | Studio 插件列表改为真实 Zeta 插件注册表 + 启停写对文件 + `ui.panels` 清单；worktree `temp/PluginRegistry` | agent | 2026-11-06 | 合入 `main` 后删（删前记 SHA） |
| `feat/UsageData` | feat | 用量数据：`packages/stats` 的日/时聚合读 API + `GET /api/usage/daily` + `usage.get` 填充 + deep link/`usage.openDashboard`；worktree `temp/UsageData` | agent | 2026-11-06 | 合入 `main` 后删（删前记 SHA） |
| `feat/session-window` | feat | 会话转写窗口分页（已并入 `main` 的 `952b3c0`）；worktree `temp/session-window` | agent | 2026-11-06 | 删分支/worktree 前登记退役 |
| `docs/update-log-1.4.11` | docs | 1.4.11 的 `UPDATE-LOG.md` 条目；worktree `temp/update-log-114` | agent | 2026-11-06 | 合入后删 |
| `fix/board-tool` | fix | 把 `.zeta/board/` 从仅有 API/UI 提升为内置 `board` 工具：共享 store、list/get/create/update/move/assign/delete、项目根绑定、子代理显式 `tools: board` 门禁与测试；worktree `temp/board-tool` | agent | 2026-11-09 | 合入 `main` 后删（删前记 SHA） |
| `perf/tui-subagent-load` | fix | 多子代理 fan-out 下 TUI 响应性：`task` 批次进度更新按 100 ms 合并（leading + trailing，终态立即 flush），消除每 spawn 每 150 ms 的全卡重建/深清洗；含合并正确性与 fan-out 预算测试。worktree `temp/tui-load-perf` | agent | 2026-11-10 | 合入 `main` 后删（删前记 SHA） |

| `feat/team-core` | feat | Team path/DB foundation（第一纵切）：`.zeta/team.json` / `.zeta/pm.json` 解析与上行 resolver、单库 `~/.zeta/data/zeta.db`（teams/team_pms/repos/repo_bindings/engineers/worktrees）、`zetacode team` 的 init/pm/repo/engineer/worktree/doctor（真实 `git worktree add`）；无 UI/房间/graph。worktree `temp/team-core` | agent | 2026-11-09 | 合入 `main` 后删（删前记 SHA） |
| `docs/execution-system` | docs | 需求台账 + 执行契约 + ADR 规范性规则：`document/requirements-ledger.md`（25 条 seeded REQ）、`document/agents/workflow/execution-contract.md`、`scripts/check-requirements-ledger.ts`、`check:adr`/`check:reqs` 接入 `bun check`、`document/release.md` 预打 tag 清单；无产品代码。worktree `temp/execution-system` | agent | 2026-11-11 | 合入 `main` 后删（删前记 SHA） |
| `fix/pi-messenger` | fix | official pi-messenger 插件测试修复：`/editor` 延迟加载 Bun-only 宿主运行时、Node/Windows 测试夹具（USERPROFILE 临时 home、junction 目录别名、路径断言规范化、overlay 的 pi-tui mock）、移除 standalone vitest 无法加载的核心解析器直引；基于 `sync/omp-release/v18.19.0@77710b18d9d`。worktree `temp/pi-messenger-fix` | agent | 2026-11-12 | 合入 `main` 后删（删前记 SHA） |
| `docs/qq-wecom-pause` | docs | QQ/WeCom owner pause docs：ADR-0035、roadmap Owner holds、ledger REQ-091、`docs/channels.md`/`docs/gui-im-channels.md` owner-pause 文案、personal-account 2026-11-12 update；docs-only，不改代码/测试。worktree `temp/qq-wecom-pause` | agent | 2026-11-12 | 合入 v18.19.0 sync 分支后删（删前记 SHA） |
| `feat/report-completion` | feat | 报告完成列车集成分支；ledger delta + matrix/owner seams + ADR reservations；不 push/PR，本地小 lane 合入。worktree `temp/report-completion` | agent | 2026-11-11 | 全部小 lane 合入并独立验收后删（删前记 SHA） |
| `feat/active-surface-completion` | feat | A core/Team：Team Hub headless/ACP/IM、`/lead` `/pm` headless、mobile Settings+security gating+单次 2FA verify、SSH probe、metadata、permanent mounted step-up browser regression、1.6.0 readiness gate；ADR-0031/0032。worktree `temp/active-surface-completion`；source commits `5c40b5c27ed` + `befef7c8df6` + `ffab8dcb8ab` + `31e8955f933`；merges `52b7c0c08ab` + `bdcd7026b05` | agent | 2026-11-12 | 合入 `feat/report-completion` 并独立验收后删（删前记 SHA；保留 evidence） |
| `feat/android-cli-completion` | feat | Android Tier1 CLI + IDE walker/robomp runtime boundary；wrapper Gradle 8.9、39 tasks success、11 JUnit 0 fail、signed debug APK；walk post-fix nextest 2/2；IdePage `captures_escape` fix 后 panel-ide 52/52（3 leaky），GNU rebuild RC0 28.84s；inline `OpenGitDiff`/`GitDiffPanel::new_for_commit_file` 组件 smoke 通过，全 App mouse focus/paging 未验。worktree `temp/android-cli-completion`；HEAD `a189d4385b6600fd8a7574059a3413ffb76cf2a5` | android-research | 2026-11-12 | 已本地合入 `feat/active-surface-completion`；device/emulator/release 未验；删前记 SHA |
| `fix/report-studio` | fix | Studio A0–A4：workspace read-model 契约、顶栏/上下文/最近对话/长名/听写门控；独占 App.tsx。worktree `temp/report-studio` | agent | 2026-11-11 | 合入 `feat/report-completion` 后删 |
| `feat/report-team` | feat | Team service：doctor、bootstrap、task queue、room live delivery、read model；不改 Studio/IM/SDK。worktree `temp/report-team` | agent | 2026-11-11 | 合入集成分支后删 |
| `feat/report-im` | feat | IM 多实例/Agent Profile/上下文隔离后端；独占 `server/zeta-server.ts`。worktree `temp/report-im` | agent | 2026-11-11 | 合入集成分支后删 |
| `feat/report-agent-profiles` | feat | SDK/tool profile：真正 per-agent 工具白名单、profile/persona 接线；独占 `sdk.ts`。worktree `temp/report-agent-profiles` | agent | 2026-11-11 | 合入集成分支后删 |
| `fix/report-remote` | fix | 远端 token 注入/#authorize/2FA step-up/pairing/scope/SSH bridge 契约；独占 auth 模块。worktree `temp/report-remote` | agent | 2026-11-11 | 合入集成分支后删 |
| `fix/report-tui` | fix | TUI Windows 9001/IME 帧序/relay/focus/Hub；无上游 merge。worktree 由 worker 建。 | agent | 2026-11-11 | 合入集成分支后删 |
| `fix/report-cd` | fix | `/cd` 根路径/卷挂载缓存/补全/pins/headless；macOS C3 保持排除。worktree 由 worker 建。 | agent | 2026-11-11 | 合入集成分支后删 |
| `feat/report-im-ui` | feat | Studio IM Discord/QQ 凭据、allowlist、多实例 UI；不改 IM 后端。worktree 由 worker 建。 | agent | 2026-11-11 | 合入集成分支后删 |
| `feat/report-commands` | feat | 命令 lane：REQ-052 official command migration + custom command `agent`/model metadata；只源码，不跑大 build。worktree `temp/report-commands` | agent | 2026-11-11 | 合入集成分支后删 |
| `feat/report-context-reload` | feat | Context/prompt hot reload lane：REQ-057；SDK hook 由 tools owner 接。worktree `temp/report-context-reload` | agent | 2026-11-11 | 合入集成分支后删 |
| `fix/report-automation` | fix | Robomp/automation lane：REQ-060 + REQ-022 只读评估、ledger 事实纠正；不 merge/tag upstream。worktree `temp/report-automation` | agent | 2026-11-11 | 合入集成分支后删 |
| `feat/report-ide` | feat | zetaide Git center/inline diff/JSON/TODO：REQ-069；只编辑。worktree `temp/report-ide` | agent | 2026-11-11 | 合入集成分支后删 |
| `feat/report-learning` | feat | Context learning window extraction：REQ-056；与 compaction service hook 协调。worktree `temp/report-learning` | agent | 2026-11-11 | 合入集成分支后删 |
| `feat/report-mcp` | feat | Embedded MCP recognition：REQ-053；SDK/manager 只交 tool-scope hook，不 race 工具白名单。worktree `temp/report-mcp` | agent | 2026-11-11 | 合入集成分支后删 |
| `feat/report-memory` | feat | Memory H3：REQ-061–REQ-065；large-session-perf 试发，dead 由父 recover；REQ-066 仍 desktop owner。worktree `temp/report-memory` | agent | 2026-11-11 | 合入集成分支后删 |

| `archive/web-ui-zetawork-gui-2026-11-12` | archive | 局部存档：`web-ui/` 1081 files + `main/crates/zetawork-gui/` 92 files + README；orphan 无父 commit `e528e6c18dea`；不 build/不 merge/不 publish | agent | 2026-11-12 | 保留；确认不再需要时删 branch（删前记 SHA） |
| `docs/maintenance` | docs | 维护/归属/安全协议：`document/maintenance-ownership.md`、README 中英文维护与文档边界章节、`assets/maintenance-map.svg`、`SECURITY.md`/`CONTRIBUTING.md` 路由；仅文档，无代码/测试；worktree `temp/maintenance-docs` | agent | 2026-11-12 | 合入 `main` 后删（删前记 SHA） |
| `feat/webui-model-config` | feat | Web UI model-config import parity: shared `parseModelsConfigDocument` accepting block-style YAML and standard JSON with typed errors/no fallback, Work Studio Providers → Import Config dialog wired to `models.yml.write`, parser/dialog tests, `docs/models.md` formats; plus Settings → All Settings generic `GET/PUT /api/settings` catalog (`SchemaSettingsPane`, providerLimits/modelRoles/multiselect/submenu/secrets), gap audit `document/agents/workflow/webui-settings-gap.md`, `docs/settings.md` mapping. Worktree `temp/webui-model-config`; base `ddb44711b5d` | agent | 2026-11-12 | 合入 `main` 后删（删前记 SHA） |
| `chore/release-freeze` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-11 | Preserve; owner review |
| `chore/remove-paused-zetawork` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-10 | Preserve; owner review |
| `chore/report-gov` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-12 | Preserve; owner review |
| `docs/adr-records` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-11 | Preserve; owner review |
| `docs/agent-modes` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-09 | Preserve; owner review |
| `docs/agent-team-peer-messaging` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-08 | Preserve; owner review |
| `docs/channel-metadata` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-09 | Preserve; owner review |
| `docs/im-session-status` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-09 | Preserve; owner review |
| `feat/adr-prd-skills` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-10 | Preserve; owner review |
| `feat/cd-directory-picker` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-10 | Preserve; owner review |
| `feat/default-logo-avatar` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-11 | Preserve; owner review |
| `feat/dev-isolation` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-10 | Preserve; owner review |
| `feat/device-2fa` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-10 | Preserve; owner review |
| `feat/im-adapters` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-10 | Preserve; owner review |
| `feat/im-onboarding-ui` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-10 | Preserve; owner review |
| `feat/logo-04-cluster` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-10 | Preserve; owner review |
| `feat/model-visibility` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-11 | Preserve; owner review |
| `feat/official-html-report-skill` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-11 | Preserve; owner review |
| `feat/omp-cleanup` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-07 | Preserve; owner review |
| `feat/package-linkage` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-10 | Preserve; owner review |
| `feat/pm-skill-control` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-10 | Preserve; owner review |
| `feat/report-android` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-12 | Preserve; owner review |
| `feat/report-compaction` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-12 | Preserve; owner review |
| `feat/report-desktop` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-12 | Preserve; owner review |
| `feat/report-plugins` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-12 | Preserve; owner review |
| `feat/report-provenance` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-12 | Preserve; owner review |
| `feat/report-rooms` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-12 | Preserve; owner review |
| `feat/report-team-studio` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-12 | Preserve; owner review |
| `feat/report-tracking` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-11 | Preserve; owner review |
| `feat/report-voice` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-12 | Preserve; owner review |
| `feat/resume-visibility` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-11 | Preserve; owner review |
| `feat/retire-collab` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-07 | Preserve; owner review |
| `feat/studio-capability-matrix` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-11 | Preserve; owner review |
| `feat/studio-im-settings` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-10 | Preserve; owner review |
| `feat/studio-terminal` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-10 | Preserve; owner review |
| `feat/team-graph` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-09 | Preserve; owner review |
| `feat/team-graph-producer` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-10 | Preserve; owner review |
| `feat/team-hub` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-09 | Preserve; owner review |
| `feat/team-lead` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-09 | Preserve; owner review |
| `feat/team-origin` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-09 | Preserve; owner review |
| `feat/team-rooms` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-09 | Preserve; owner review |
| `feat/team-secretary` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-09 | Preserve; owner review |
| `feat/team-vibe-hardening` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-11 | Preserve; owner review |
| `feat/team-runtime` | feat | Team runtime：Vibe worker 长期身份/local 隔离/递归治理，`/team` 主代理 Team mode、强制 tracking/ADR 架构索引、Work Studio Team v2；旧 PM/Lead 面改名 Super Team 并默认隐藏；worktree `temp/team-runtime`。首个切片 `e6189ecb6e4` 已推送，CI run [43564367593](https://github.com/Linxira-OS/linxira-zeta/actions/runs/43564367593) | agent | 2026-11-14 | 完成所有已登记 Team runtime/product/Studio slices、定向测试和要求的 CI 验收后再删（删前登记 SHA） |
| `feat/tern-cleanup` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-07 | Preserve; owner review |
| `fix/acp-identity` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-10 | Preserve; owner review |
| `fix/channels-project-routing` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-09 | Preserve; owner review |
| `fix/channels-security` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-08 | Preserve; owner review |
| `fix/cli-docs` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-09 | Preserve; owner review |
| `fix/cli-help-inventory` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-10 | Preserve; owner review |
| `fix/desktop-sharp` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-08 | Preserve; owner review |
| `fix/desktop-shell` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-08 | Preserve; owner review |
| `fix/desktop-size-audit` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-10 | Preserve; owner review |
| `fix/desktop-titlebar` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-08 | Preserve; owner review |
| `fix/desktop-window-controls` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-11 | Preserve; owner review |
| `fix/export-viewer-metadata` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-07 | Preserve; owner review |
| `fix/im-adapters-ci` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-10 | Preserve; owner review |
| `fix/im-session-origin` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-09 | Preserve; owner review |
| `fix/omp-residue` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-08 | Preserve; owner review |
| `fix/omp-ui-residue` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-11 | Preserve; owner review |
| `fix/package-linkage-151` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-10 | Preserve; owner review |
| `fix/plugin-chain-naming` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-10 | Preserve; owner review |
| `fix/plugin-cutover-proof` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-10 | Preserve; owner review |
| `fix/release-1.4.13-leaves` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-09 | Preserve; owner review |
| `fix/release-notes-desktop-browser` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-09 | Preserve; owner review |
| `fix/report-im-config` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-12 | Preserve; owner review |
| `fix/report-im-fixtures` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-11 | Preserve; owner review |
| `fix/report-models` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-12 | Preserve; owner review |
| `fix/resume-project-separator` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-10 | Preserve; owner review |
| `fix/runtime-diagnostics` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-11 | Preserve; owner review |
| `fix/server-auth` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-08 | Preserve; owner review |
| `fix/session-path-binding` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-09 | Preserve; owner review |
| `fix/stats-i18n` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-09 | Preserve; owner review |
| `fix/studio-fake-surfaces` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-08 | Preserve; owner review |
| `fix/studio-host-ops` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-08 | Preserve; owner review |
| `fix/studio-rpc` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-08 | Preserve; owner review |
| `fix/ui-naming` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-08 | Preserve; owner review |
| `perf/large-session-load` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-10 | Preserve; owner review |
| `perf/mermaid-lazy-chunk` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-11 | Preserve; owner review |
| `perf/plugin-roots-resolution-cache` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-10 | Preserve; owner review |
| `perf/startup-latency` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-10 | Preserve; owner review |
| `rescue/root-20261110` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-10 | Preserve; owner review |
| `sync/omp-release/v18.18.0` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-08 | Preserve; owner review |
| `sync/omp-release/v18.18.1-2` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-09 | Preserve; owner review |
| `sync/omp-release/v18.18.3` | preserved | Present local branch; owner/review intent not reviewed in this metadata-only pass; do not merge/delete without owner | unassigned | 2026-11-09 | Preserve; owner review |
| `sync/omp-release/v18.19.0` | sync | OMP v18.19.0 真 merge（`f2ad635e014`），基于 `ddb44711b5d`；worktree `temp/omp-v18.19.0-sync` | agent | 2026-11-12 | 门禁与 CI 绿后合入 `main` 再删（删前记 SHA） |
| `sync/omp-release/v18.20.0` | sync | Main亲自集成官方v18.19.0→v18.20.0，base e37c23c144d；worktree temp/omp-v18.20.0-sync；不交子代理合并 | main agent | 2026-11-14 | 本地门禁与CI绿、用户手动合PR后登记SHA退役 |
| `sync/studio-release/v0.2.0` | sync | Main-owned complete official v0.1.17→v0.2.1 renderer/Host/Desktop integration; branch name predates final target; worktree `temp/omp-studio-v0.2.0-sync` | main agent | 2026-11-14 | 独立审查门禁CI绿、用户手动合PR后退役 |
| `feat/team-lifecycle-finish` | feat | REQ098生命周期切片；worktree temp/team-lifecycle-finish；不做上游merge | TeamLifecycleFinish | 2026-11-14 | delta整合并验收后登记SHA退役 |
| `feat/team-rooms-finish` | feat | REQ098房间/IM切片；worktree temp/team-rooms-finish；不做上游merge | TeamRoomsFinish | 2026-11-14 | delta整合并验收后登记SHA退役 |
| `feat/team-surfaces-finish` | feat | REQ098/100 Team UI与IM逐消息来源切片；worktree temp/team-surfaces-finish | TeamSurfacesFinish | 2026-11-14 | delta整合并验收后登记SHA退役 |
| `feat/original-gaps-finish` | feat | REQ098原创缺口切片；worktree temp/original-gaps-finish | OriginalGapsFinish | 2026-11-14 | delta整合并验收后登记SHA退役 |
| `docs/team-lines-adr` | preserved | 既有本地分支，未审查用户工作；不合并不删除 | owner | 2026-11-14 | owner决定 |
| `docs/toolcall-deferred` | preserved | 既有本地分支，未审查用户工作；不合并不删除 | owner | 2026-11-14 | owner决定 |
| `feat/resume-background-ownership` | feat | REQ094 source-bound后台切片；保留原worktree未提交实现 | BackgroundOwnership | 2026-11-14 | 集成验收后登记SHA退役 |
| `feat/team-runtime` | feat | REQ098 Team集成及后台resume/tray修复；temp/team-runtime未提交内容保留 | main agent | 2026-11-14 | 双上游与Team整合验证后owner手动合PR |
| `feat/team-runtime-resume-agents` | feat | REQ094 running-Agent picker切片；保留原实现 | ResumeRunningAgents | 2026-11-14 | 集成验收后登记SHA退役 |
| `fix/nix-ci` | preserved | 既有本地Nix修复分支，未审查；不合并不删除 | owner | 2026-11-14 | owner决定 |
| `fix/remote-probe-zeta-bins` | fix | 已合PR323，远程zetacode探测；保留原分支 | owner | 2026-11-14 | owner决定退役 |
| `release/1.5.2-bump` | release | 已发布1.5.2 bump与资产证据；禁止重写 | owner | 2026-11-14 | 保留发布历史 |
| `docs/qq-wecom-pause` | docs | 用户要求的 QQ/WeCom 暂停文档；worktree `temp/active-surface-completion` 之外，保留原分支 | user | 2026-11-12 | 合入 sync 后由 owner 决定；不删 |
| `release/1.5.2-prep` | release | 1.5.2 资产验收准备：`release-scope.json` 17 REQ/5 ADR + 12 approved deferrals、ledger 1.5.2 证据、14 CHANGELOG Unreleased 与 UPDATE-LOG 1.5.2；worktree `temp/release-152-prep` | agent | 2026-11-12 | 1.5.2 资产验收合并后删（删前记 SHA） |
| `vendor/termide-0.49.0` | vendor | TermIDE 0.49.0 vendor 分支；保留原分支 | user | 2026-11-12 | owner 决定；不删 |
| `sync/termide-0.51` | sync | TermIDE 0.51.0 vendor sync（tag `0.51.0` = `05a90636…`，peeled `3a176ead…`；base `c3d153f659`，0.49.0 → 0.51.0）；三向重放、冲突与验证记录见 `termide/VENDOR.md`；worktree `temp/termide-0.51-sync` | agent | 2026-12-07 | 合入 `main` 后删（删前记 SHA） |
| `feat/zetaide-phase3` | feat | Phase 3：Zeta dark/light 主题生成与默认、IDE 菜单入口、IDE 页面中英化；基于 `sync/termide-0.51` 并合入 `fix/zeta-theme-preview`；worktree `temp/zetaide-phase3` | agent | 2026-12-07 | 合入 `main` 后删（删前记 SHA） |
| `feat/zetaide-phase4` | feat | Phase 4：document surface / attention / artifact governance；worktree `temp/zetaide-phase4` | agent | 2026-12-07 | 合入 `main` 后删（删前记 SHA） |
| `archive/web-ui-zetawork-gui-2026-11-12` | archive | 用户侧快照分支；未审查内容，不得合并/删除 | user | 2026-11-12 | owner 决定；不删 |
| `docs/maintenance` | docs | 用户侧文档维护分支；未审查内容 | user | 2026-11-12 | owner 决定；不删 |
| `feat/webui-model-config` | feat | 用户侧 WebUI 模型配置分支；未审查内容 | user | 2026-11-12 | owner 决定；不删 |
| `fix/favicon-brand` | fix | Work Studio 浏览器标签图标对齐官方 `zeta-mark`：`retired/web-app/index.html` 的 tab 链接改为 SVG/PNG32/ICO/apple-touch，并带 `?v=` 内容哈希缓存失效；`retired/web-app/public/favicon.ico` 与 `assets/favicon.ico` 同字节，新增 `zeta-mark-32.png`；`icon.png` 本已与 `assets/icon-512.png` 同字节。worktree `temp/favicon-brand` | agent | 2026-11-12 | 合入 `main` 后删（删前记 SHA） |
| `fix/stats-spotlight` | fix | Stats Spotlight read-path normalization against the session cwd；`packages/stats/src/spotlight-ingest.ts`；head `51c6a275b93` | agent | 2026-11-12 | 已合入 sync（merge `cad02d965c99`）；1.5.2 验收后删（删前记 SHA） |
| `fix/omp-native-bazel-night` | fix | OMP v18.20.0 native linker/toolchain 与 Bazel lock 阻塞；独立 worktree `temp/omp-native-bazel-night`，仅交 delta | OmpNativeBazel | 2026-11-15 | delta 整合与验收后登记 SHA 退役 |
| `fix/studio-desktop-night` | fix | Studio v0.2.1 desktop 功能族适配；独立 worktree `temp/studio-desktop-night`，保留 Zeta serve/auth 权威，仅交 delta | StudioDesktopCutover | 2026-11-15 | delta 整合与验收后登记 SHA 退役 |
| `fix/studio-browser-closure-20261116` | fix | REQ-099 S2 Browser/WebMCP current-source lifecycle acceptance; isolated `temp/studio-browser-closure-20261116` | StudioBrowserClosure | 2026-11-16 | delta 集成与验收后登记 SHA 退役 |
| `fix/studio-surface-closure-20261116` | fix | REQ-099 S5 terminal/files/graphics/floating/performance acceptance; isolated `temp/studio-surface-closure-20261116` | StudioSurfaceClosure | 2026-11-16 | delta 集成与验收后登记 SHA 退役 |
| `fix/studio-accounts-20261116` | fix | REQ-099 accounts/search credentials/extension links native Host producers; isolated `temp/studio-accounts-20261116` | AccountSearchLinksProducer | 2026-11-16 | delta integrated and verified, then record SHA before retiring |
| `fix/studio-agent-surfaces-20261116` | fix | REQ-099 child BTW and agent-model inspection native producers; isolated `temp/studio-agent-surfaces-20261116` | AgentBtwModelProducer | 2026-11-16 | delta integrated and verified, then record SHA before retiring |
| `fix/studio-session-worktrees-20261116` | fix | REQ-099 nine session-worktree operations; isolated `temp/studio-session-worktrees-20261116` | SessionWorktreeProducer | 2026-11-16 | delta integrated and verified, then record SHA before retiring |
| `fix/studio-ida-20261116` | fix | REQ-099 version-fenced IDA worker and Host surfaces; isolated `temp/studio-ida-20261116` | IdaStudioProducer | 2026-11-16 | delta integrated and verified, then record SHA before retiring |
| `fix/studio-compaction-20261116` | fix | REQ-099 native session compaction policy and queued-maintenance barriers; isolated `temp/studio-compaction-20261116` | CompactionQueueProducer | 2026-11-16 | delta integrated and verified, then record SHA before retiring |
| `fix/studio-view-fence-20261116` | fix | REQ-099 per-invocation queue mutation authority and staged-image cleanup; isolated `temp/studio-view-fence-20261116`, three-file delta independently verified | FixQueueViewFence | 2026-11-16 | 集成验收后删（删前记 SHA，未提交 delta 已集成） |
| `fix/studio-portability-fence-20261116` | fix | REQ-099 captured per-invocation portability authority and owner-bound import review; isolated `temp/studio-portability-fence-20261116` | FixPortabilityFence | 2026-11-16 | delta 集成验收后删（删前记 SHA） |
| `fix/studio-annotations-20261116` | fix | REQ-099 versioned annotation capture and native prompt preparation; isolated `temp/studio-annotations-20261116` | AnnotationHostProducer | 2026-11-16 | delta integrated and verified, then record SHA before retiring |
| `fix/studio-media-20261116` | fix | REQ-099 image/video job producer through native session artifact ports; isolated `temp/studio-media-20261116` | ImageVideoMediaProducer | 2026-11-16 | delta integrated and verified, then record SHA before retiring |
| `fix/studio-feature-settings-20261116` | fix | REQ-099 native feature-setting and model compaction editor producers; isolated `temp/studio-feature-settings-20261116` | FeatureSettingsProducer | 2026-11-16 | delta integrated and verified, then record SHA before retiring |
| `fix/studio-artifact-desktop-20261116` | fix | REQ-099 Desktop session-artifact binary import/export and trusted resource channel; isolated `temp/studio-artifact-desktop-20261116` | ArtifactDesktopProducer | 2026-11-16 | delta integrated and verified, then record SHA before retiring |
| `fix/studio-artifact-renderer-20261116` | fix | REQ-099 authenticated browser/Desktop artifact previews and queue image recovery; isolated `temp/studio-artifact-renderer-20261116` | ArtifactRendererProducer | 2026-11-16 | delta integrated and verified, then record SHA before retiring |
| `fix/studio-history-controls-20261116` | fix | REQ-099 session titles/portability/compression/archive history producers plus native inspect/preserveExisting/collectGc prerequisites; isolated `temp/studio-history-controls` | StudioHistoryControls | 2026-11-16 | delta integrated and verified, then record SHA before retiring |
| `fix/studio-utilities-20261116` | fix | REQ-099 session options/presets/tier/skills, resources, shell views and main BTW Host producers; isolated `temp/studio-utilities-20261116` | StudioUtilityControls | 2026-11-16 | delta integrated and verified, then record SHA before retiring |
| `fix/studio-native-extension-links-20261116` | fix | REQ-099 worker-owned extension link schemes and home-thread RPC; isolated `temp/studio-native-links-20261116` | NativeLinkHomeThread | 2026-11-16 | delta integrated and verified, then record SHA before retiring |
| `docs/public-docs-103` | docs | REQ-103 English README split and bilingual public/product/development/ownership/contribution/security guides; isolated `temp/public-docs-finish` | PublicDocsFinish | 2026-11-16 | exact delta integrated and independently checked; record SHA before retiring |
| `verify/req099-eval-close` | verify | REQ-099 S3 final-source Evaluation behavioral closure; isolated `temp/studio-eval-close` | EvaluationClose | 2026-11-16 | preserve evidence and record SHA before retiring |
| `fix/studio-two-factor-20261116` | fix | REQ-102 TOTP authority, terminal status; REQ-110 shared IM conversation/name-first UI; REQ-111 Chinese generated names; isolated `temp/studio-two-factor-20261116` at published Studio baseline | main | 2026-11-16 | after local acceptance, one scoped push/full CI authorized by owner; preserve evidence and SHA before retiring; no main merge/tag/release |
| `fix/shared-im-conversation` | fix | REQ-110 explicit multi-entrance shared native conversation and name-first IM bindings; isolated `temp/shared-im-conversation` | SharedImConversation | 2026-11-16 | exact owned delta integrated and independently accepted; record SHA and preserve evidence before retiring; no worker push |
| `feat/chinese-generated-names` | feat | REQ-111 effective-language automatic conversation titles and task labels; isolated `temp/chinese-generated-names`; ADR-0062 | ChineseGeneratedNames | 2026-11-16 | owned delta integrated and independently accepted, record SHA and preserve evidence before retiring; no worker push |


| `vendor/termide-0.49.0` | vendor | TermIDE `0.49.0` vendor bump（annotated tag `0.49.0` = `4cc014fb…`，commit `057eb55e…`；base `ddb44711b5d`）；三向重放与测试记录见 `termide/VENDOR.md`；worktree `temp/termide-0.49.0-sync` | agent | 2026-11-12 | 合入 `main` 后删（删前记 SHA） |

### 2026-12-07 收编的未登记分支

| 分支 | 类别 | 内容 | 负责人 | 建立 | 何时删 |
|---|---|---|---|---|---|
| `feat/session-identity-v4` | feat | ADR-0142 会话规范身份（conversationId 不可变、segmentId/identityHash）与回归测试；worktree `temp/session-identity` | SessionIdentity | 2026-12-14 | 并入 `main` 后删（删前记 SHA） |
| `feat/cd-picker` | feat | 2026-12-07 清理时发现的未登记历史 lane；无 worktree；保留供 owner 复核 | main/cleanup | 2026-11-28 | owner 复核后删除；删前记 SHA `f6328366d42bd770afa62c4e5ff93bc468a1090b` |
| `feat/google-interactions` | feat | 2026-12-07 清理时发现的未登记历史 lane；无 worktree；保留供 owner 复核 | main/cleanup | 2026-11-29 | owner 复核后删除；删前记 SHA `28ca2f2ad67f2682ad12abb42b0f9fa38cb09126` |
| `feat/settings-runtime` | feat | 2026-12-07 清理时发现的未登记历史 lane；无 worktree；保留供 owner 复核 | main/cleanup | 2026-11-28 | owner 复核后删除；删前记 SHA `7c7b7e6b5e94741ca95465ad2a84c7da122ac339` |
| `feat/tsp-guest` | feat | 2026-12-07 清理时发现的未登记历史 lane；无 worktree；保留供 owner 复核 | main/cleanup | 2026-11-28 | owner 复核后删除；删前记 SHA `b17700e8a76e23ae5b791543d0c9df4fed8c17c9` |
| `feat/tsp-host-core` | feat | 2026-12-07 清理时发现的未登记历史 lane；无 worktree；保留供 owner 复核 | main/cleanup | 2026-11-28 | owner 复核后删除；删前记 SHA `3928a3a084bd18eb43a6dfe7fcc92c99f704d0ba` |
| `feat/tsp-render` | feat | 2026-12-07 清理时发现的未登记历史 lane；无 worktree；保留供 owner 复核 | main/cleanup | 2026-11-28 | owner 复核后删除；删前记 SHA `ddb50bddb6680bb0d1d2640b69122c579f194b18` |
| `fix/cli-plugin-fix` | fix | 2026-12-07 清理时发现的未登记历史 lane；无 worktree；保留供 owner 复核 | main/cleanup | 2026-12-01 | owner 复核后删除；删前记 SHA `bcaf1695af645fb90c83752362bdd44fad56b201` |
| `fix/protocol-singleton` | fix | 2026-12-07 清理时发现的未登记历史 lane；无 worktree；保留供 owner 复核 | main/cleanup | 2026-12-02 | owner 复核后删除；删前记 SHA `b8b232af5c36935f6d71049d6518c6cc1a0587be` |
| `fix/session-lifecycle` | fix | 2026-12-07 清理时发现的未登记历史 lane；无 worktree；保留供 owner 复核 | main/cleanup | 2026-12-01 | owner 复核后删除；删前记 SHA `5d0770c3c2cff1df6e393fada27f1563eb5f0c7f` |
| `sync/omp-19.3-final` | sync | OMP 19.3.0 最终整合分支；已合入 `main`，保留作上游 ancestry 恢复引用 | main/cleanup | 2026-11-29 | 不作为普通孤儿删除；仅在 owner 明确退役后记 SHA `164e78b593586c66be831c02f50c7e30464caa33` |
| `zeta/work/kitty-images` | work | 2026-12-07 清理时发现的未登记 terminal lane；无 worktree；保留供 owner 复核 | main/cleanup | 2026-12-02 | owner 复核后删除；删前记 SHA `d7bf3c3dba26336a0e6fde4dfcca38bdd56e6f68` |

## 已退役（删除前登记）

| 分支 | SHA | 退役日期 | 原因 |
|---|---|---|---|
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

## 定期动作

- `merge-gate` 的 `branch registry` 门禁会在本地跑：未登记分支、登记了却消失的 `keep` 行、
  超过 30 天的 `feat/*|fix/*|chore/*`、超过 90 天的 `backup/*|spike/*` 都会报出来。
- 每轮上游同步结束（台账更新后）检查一次：`sync/omp-release/*` 应只剩当前在飞的。
