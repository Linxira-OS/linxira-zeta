# Upstream manual implementation ledger (post-19.3)

This is **not** an upstream pull, patch, or merge ledger. Upstream is a
read-only reference; every behavior below is written manually in Zeta-owned
files and proved by Zeta tests.

Policy: [ADR-0115](adr/0115-upstream-reference-manual-implementation.md), which
replaces the earlier “PR-level backport” intake wording; [ADR-0108](adr/0108-omp-19-3-product-fork.md)
fixes the product line at OMP v19.3.0, and [ADR-0105](adr/0105-tsp-open-implementation.md)
owns the TSP contract. The runtime tree is fixed at OMP
**v19.3.0**. It is the last full upstream tree and it will not move again.
`omp-upstream/main` and v19.4+ tags are not sources.

## Current upstream intake pointer

- **Runtime baseline:** OMP `v19.3.0`; frozen by ADR-0108. No upstream tree/tag/PR is a source.
- **Last upstream release reviewed:** `v19.8.14` (published 2026-12-24T04:57:55Z); intake recorded as R-19.
- **Current migration batch:** OMP `v19.8.7`–`v19.8.9` → Zeta **1.5.37**, recorded by
  [ADR-0190](adr/0190-omp-19-8-7-19-8-9-migration-for-1-5-37.md) and R-18 below.
- **Not yet fully itemized:** the `v19.8.5`/`v19.8.6` intake remains `[~]` in R-17; do not
  call the whole v19.8 line synchronized until those rows are closed. `v19.8.5` was tag-only
  (no GitHub Release); its changes are included in the v19.8.6 release notes.
- **Rule:** after each migration slice, update R-18/B/C rows and this pointer in the same
  change; an unrecorded item is not considered synchronized.

**Owner ruling 2026-12-06:** upstream PRs, commits, files, diffs, and tests are
**references only**. Never fetch/clone/checkout upstream into this repository;
never `refs/pull/*`, cherry-pick, rebase, `git am`, apply, merge, or copy a file
as a code input. Read the upstream tag/source/release note, then implement the
behavior manually in Zeta with our own tests. Upstream PR/issue numbers in this
file are locators, not instructions to apply a patch.

## Integration is Zeta-only

1. Create a short-lived Zeta branch from `main`.
2. Write the behavior in Zeta-owned source and add Zeta tests.
3. Run the targeted tests, then `bun check`; review the diff.
4. Integrate that Zeta branch into local `main` with a normal Zeta branch merge
   or fast-forward. This is a merge of our own commits only.
5. Push `main` normally. No upstream commit ever enters Zeta's history or becomes
   an ancestor; no upstream code migration occurs at any step.

## Upstream matrix

| Upstream | Intake | Notes |
|---|---|---|
| OMP | read-only reference; manual implementation | runtime fixed at 19.3.0; no tree/tag merge; no PR fetch/apply |
| Wave Terminal | named snapshot via `terminal/ZETA-FORK.md` | Zeta Terminal; never upstream Git history |
| TermIDE | its own release tag, separate vendor sync | `zetaide`; not tied to an OMP tag |
| Pi / Pi Web | semantic port (`port/pi*`) | never a merge source |
| OMP Web | frozen snapshot | `retired/web-ui/` only |
| OMP Studio | **retired** | no sync; archived `web-app/` lineage + MIT attribution only |
| tern-sdk (stencil-hq) | contract reference, read-only | source of TSP wire types and examples; see below |

## TSP contract source

Upstream OMP changes TSP in every release and is moving toward a closed, edge-only
client. Zeta does not follow that. Zeta's goal is a **fully open implementation** of
the protocol (ADR-0105).

- The contract reference is the SDK, not the OMP tree. Read field names, types,
  comments and examples from the SDK.
- If the SDK lacks something Zeta needs, fix our own SDK fork first, then implement
  it in `packages/wire/src/tsp.ts` and the Terminal host/renderer.
- The SDK fork is consumed from the Linxira-OS repository, not published as a
  package. Wire-level identity (handshake, field names) stays compatible with
  the SDK.
- OMP 19.4+ TSP changes (`attachment` props, `actions.swipe`, picker `blob`/`flow`/
  `completion`, `interrupted`, `tool`, `at`/`access`, `scatter`, `TspSpan.status`)
  are **never applied as patches**. Each is implemented from the SDK contract and
  recorded in the TSP gap table below.

## Allowed lanes

Only self-contained behavior fixes in these lanes, manually implemented with
Zeta tests:

- Provider/auth/security fixes.
- Session/format compatibility fixes.
- Data-loss fixes.
- Other self-contained bug fixes that do not touch the Zeta presentation stack.

No upstream model/catalog data, product features, prompt-engine changes, or
presentation code are input.

## Forbidden lanes

- `packages/tui/**`
- `packages/wire/src/tsp.ts`
- `packages/coding-agent/src/ui/**` and presentation controllers under
  `packages/coding-agent/src/modes/**`
- The Zeta Terminal TSP host/renderer (`terminal/frontend/app/view/term/tsp/**`)

Implement the behavior manually in Zeta-owned files. Never apply an upstream
patch there.

## Upstream product convergence (2026-12-01 probe)

Stencil Labs is converging on the same agent-native stack from the other side:
`tern-sdk` (TSP SDKs, MIT), `abkit` (WPE WebKit + ABHost; no SPDX license
declared), `dquickts` (durable QuickJS; NOASSERTION), `ovnfs` (agent CoW
checkouts, MIT), `vibemon` (KVM/HVF sandboxes, MIT), and `slab` (agent design
language, MIT). can1357 also maintains `cmux`, `telectron`, `isobox`, `hazeldb`
and `merman`. This is product validation, not a merge source.

Rules unchanged: do not alias OMP runtime packages; do not import `abkit` or
`dquickts` without a resolved license. `tern-sdk` (and our fork of it) is the TSP
conformance reference. Our differentiator is the integrated OMP runtime + Zeta
Terminal + Linux suite, not the protocol alone.

## Intake rules

1. Read the upstream tag/code/release note and identify the behavior in prose.
   Cite the upstream tag plus PR/issue number only as a locator; never fetch the
   PR ref or apply its patch.
2. Implement manually on a short-lived Zeta-owned branch named `fix/omp-<topic>`
   or `feat/omp-<topic>` from `main`.
3. Write Zeta tests for the behavior; do not import an upstream test file as
   code. A missing or skipped test is red.
4. Run the targeted tests plus `bun check`; record the exact commands/results here.
5. Never read, copy, rewrite or delete the user profile (`C:\Users\...`,
   `~/.zeta`, credentials, sessions, local settings). Intake touches repository
   source only.
6. Update this file's **统一迁移与调查台账** below in the same change. Every
   request to inspect/port upstream, every document addition, and every
   investigation result must add or update a row there. An unrecorded manual
   implementation or investigation does not land.

## 统一迁移与调查台账（2026-12-19 起唯一状态表）

> **Owner rule（2026-12-19）**：每次要求补文档、查看/迁回 OMP、做上游调查，都必须在下面的
> 表单里登记。后续只更新本节的勾选与结论；下方旧分节保留为历史证据，若与本节冲突以本节为准。
>
> **状态图例**：`[x]` 已迁移/等效已确认（有 Zeta 代码与测试或已有闭合 issue）；`[~]` 已有等价
> 实现或部分实现，但缺测试/需复核；`[ ]` 待迁（已排期/建议排期）；`[—]` 暂不看或明确排除
> （展示层/商业依赖/产品功能/不具备条件）。**迁法**：除标为“等效已有/仅调查”外，均为
> **只读参考 + Zeta 手工实现 + Zeta 测试**，禁止 fetch/cherry-pick/apply/merge 上游代码。
> **价值**：`高价值` = 安全/数据丢失/provider 协议/会话兼容；`一般` = 自包含工具/UX 修复；
> `功能新增` 单独列在 C 表，不和关键修复混批。

### A. 请求 / 调查 / 文档记录表

| ID | 日期 | 用户要求 / 调查项 | 上游范围 | 结果 / 产出 | 状态 |
|---|---|---|---|---|---|
| R-01 | 2026-12-01/02 | OMP 分叉与冻结决定 | v19.3.0 之后整树 | ADR-0106/0108/0115：v19.3.0 为最后整树合并，之后只读参考、手工实现 | `[x]` |
| R-02 | 2026-12-06 | 创建 OMP/TSP SDK 与 Terminal 接口 issues #346–#352 | TSP-sdk / Terminal / Go / CI | #346–#352 全量记录并按 issue 处理；见 D 表与 TSP gap table | `[x]` |
| R-03 | 2026-12-06 | 19.4 data-loss/session 手工迁回（#353） | v19.4.4–v19.4.5 | 7 项候选全部完成并留有测试；见 B 表 19.4 行 | `[x]` |
| R-04 | 2026-12-06 | 19.4 provider/auth/native 手工迁回（#354） | v19.4.4–v19.4.5 | 8 项候选全部完成；见 B 表 19.4 行 | `[x]` |
| R-05 | 2026-12-06 | `/cd` 切换 workspace/session（#355） | 本地 UX bug，非上游 | `/cd` 已改为切换 workspace/session；见 D 表 | `[x]` |
| R-06 | 2026-12-07 | Post-19.3 audit | v19.4.0–v19.4.5 | 20 项确认已存在、P0/P1/P2 缺口与后续 wave 清单 | `[x]` |
| R-07 | 2026-12-07 | 19.4.6–19.4.8 intake | v19.4.6–v19.4.8 | 分别列出 P0/P1/P2 缺口与 2 个 wave 文件归属 | `[x]` |
| R-08 | 2026-12-14 | Post-19.4.5 release audit | v19.4.6–v19.6.0 | 5 个 P0 已手工实现；P1/P2 队列与 backlog 入账 | `[x]` |
| R-09 | 2026-12-15/16 | v19.6.1 / v19.7.0 选择性手工同步 | v19.6.1 / v19.7.0 | `--preset`、`wait.watchdog`、长会话恢复、19.7.0 12 组修复等已落地 | `[x]` |
| R-10 | 2026-12-18/19 | Rich Markdown / multimodal / present 调查 | v19.6.1–v19.8.2 release notes | Zeta 按行为自行实现 ADR-0170（非上游代码）；见 C 表 | `[x]` |
| R-11 | 2026-12-19 | Owner 复核：统一迁移表 + 19.7/19.8 全面评估 + 功能新增拆分 | v19.7.0–v19.8.4 | 新增本节 A–D 表；19.7/19.8 逐项分类；明确 `[x]/[~]/[ ]/[—]` | `[x]` |
| R-12 | 2026-12-19 | 19.5/19.6/19.7 待迁队列复核 | v19.5.1–v19.7.1 | 确认 #22511/#22573/#22598/#22050/#22661/#23297/late tool result/shake 已存在或等效；#23149 属 ADR-0115 禁止 lane；#22555/#23190/#23151/#22426 拆四个切片 | `[~]` |
| R-13 | 2026-12-19 | 19.4 待迁队列复核 | v19.4.0–v19.4.8 | 确认 #22018 同文件顺序/#21804/#21619/#21770/#21801 已等效；#21933/#21936/#21885/#22023/#22005/#21939 部分；#21837/#20617/#20815/#21268/#18250/#21811/#21685 缺失；按 slice 1/2/3A/3B/4 + 验证 PR 排期 | `[~]` |
| R-14 | 2026-12-19 | 19.8.3/19.8.4 待迁队列复核 | v19.8.3–v19.8.4 | 定位 compaction excludeFromContext/pythonExecution、errorId 丢失、server_error、abort reason、JSON discardable sink、local proxy timeout、Antigravity replay limit；#23347/#23376 需拆分；edit literal 命令与 OMP edit 格式不匹配 | `[~]` |
| R-15 | 2026-12-19 | 19.8.0–19.8.2 待迁队列复核 | v19.8.0–v19.8.2 | 19.8.0 Codex pong 已存在/补测、edit headers 语法不适用、large rewrite diff 无界与 completion chain 真实缺口；19.8.1 九项均定位缺口；19.8.2 text-tool-call outbound defuse/工具开关缺失 | `[~]` |
| R-16 | 2026-12-19 | 19.8.3/19.8.4 安全/工具项复核 | v19.8.3–v19.8.4 | 定位 5 个真实缺口（__zeta_fn 页面数据信任、MCP OAuth scheme、browser relay 注册、Windows smart quotes、auth broker token race）；其余等效/不适用/展示 lane；拆 Slice A/B | `[~]` |
| R-17 | 2026-12-21 | Owner 查看 OMP 当前更新到多少 | v19.8.5–v19.8.6 release notes；基线仍为 v19.3.0（ADR-0108/0115） | GitHub 最新 published release 为 `v19.8.6`（2026-12-20T03:48:12Z），标签列表含 `v19.8.5`；19.8.5/19.8.6 尚未逐项完成只读 intake 分类与 B/C 表登记 | `[~]` |
| R-18 | 2026-12-22 | Owner 复核 OMP 19.8.6 之后更新，并要求先汇报设置/样式与 Codex/OpenCode 调研 | v19.8.7–v19.8.9；v19.8.5 为 tag-only；基线仍为 v19.3.0（ADR-0108/0115） | 最新 published release 为 `v19.8.9`（2026-12-22T02:20:57Z）；已保存 19.8.6–19.8.9 release notes 与 repo tree 于 `temp/refs/`。初筛：高价值修复候选为循环 fallback、MCP 项目配置/Exa 隔离、MCP Unicode schema、后台 shell 输出留存、eval handle 留存、memory 跨项目、远端压缩/缓存生命周期、音频上限与 compaction 目标模型限制、history 修复与 resume 未答工具调用、LSP 行定位/取消、SQLite `+`、write 格式化漂移、RPC/ACP 事件补齐；功能候选为 `task.capEffortAtParent`、`modelRoleStorage: session`、`thinkingTitles`、aside fold、RPC `/loop`/`/goal`/`todo_updated`/`dictation_levels`。catalog/Stencil/SubQ/Neuralwatt/Grok/Opus 5.6 数据、Tern 展示层与 Agent 无模型 breaking API 不进入手工迁移；待 owner 选定后落 B/C 行与实现 | `[~]` |
| R-19 | 2026-12-24 | Owner: pi-ai/pi-agent 是否随上游更新；新模型/服务商与别名不识别（DeepSeek flash / V4.1 Flash / 1214 快照） | v19.8.10–v19.8.14 release notes（基线仍 v19.3.0，ADR-0108） | 只读 intake 完成，逐项见 F 表；结论：不整包升级，按模型/provider 缺口手工移植；待 owner 批准计划 | `[~]` |
| R-20 | 2026-12-25 | Owner: pi-agent transport/contract survey (`yannelli/pi-rust` v0.12.41, commit `af99c6c`) | D1 candidate list in `document/rust-kernel-investigation.md` §6; no source imported | 只读调研完成；bounded per-connection send 与 attachment identity/revocation 均已手工实现（ADR-0203）；其余显式拒绝/延后 | `[~]` |

### F. v19.8.10–v19.8.14 intake (2026-12-24, read-only)

Baseline remains OMP v19.3.0 (ADR-0108). These rows are release-note intake only; no upstream
source, test or patch was imported. Status: `[ ]` not started, `[~]` planned/intake, `[x]` implemented.

| ID | 上游项 | 价值 | 落点建议 | 状态 |
|---|---|---|---|---|
| E-01 | v19.8.10 dated DeepSeek V4.1 Flash snapshots on Alibaba Token Plan get 1M context / 384K output | 高（owner 的 1214 别名直接相关） | `packages/catalog` 日期后缀规则 + `deepseek`/第三方 provider rules | `[~]` |
| E-02 | 模型 id 归一：大小写/空格/点号 → 连字符；`DeepSeek V4.1 Flash`、`deepseek flash` 识别为 deepseek/flash | 高 | `packages/catalog/src/compat/taxonomy` 前置 normalize + 测试 | `[~]` |
| E-03 | v19.8.10 Fireworks Nexus provider、Kimi K3.2 Flash、`ollama-systemone` judgment API、role 默认模型换代 | 中 | `packages/catalog` 规则/种子；仅采用 owner 实际使用的 provider 子集 | `[ ]` |
| E-04 | v19.8.11 恢复 V2 OpenAI/Codex 远程压缩的 `prompt_cache_key` | 高（缓存成本） | `packages/ai` OpenAI/Codex 压缩请求 | `[~]` |
| E-05 | v19.8.11 catalog 轴 `side-turn-cache` / `handoff-session`；阈值 handoff 复用热缓存 | 中 | `packages/catalog` + `packages/agent` handoff 策略 | `[~]` |
| E-06 | v19.8.12 文本工具调用默认不执行（`textToolCalls` 显式开关）；`thinkingSavings` 语义 | 高（安全/行为） | `packages/agent` + `packages/ai` | `[~]` |
| E-07 | v19.8.12 OpenAI Responses thinking token 重复计数修复 | 高（usage 准确性；与 8.1B/12.5B 统计口径相关） | `packages/ai` usage 归一 + 测试 | `[~]` |
| E-08 | v19.8.13 `Agent.contextTools()`、`doses` 流选项、输出截断工具调用最多重试 3 次 | 中 | `packages/agent` + `packages/ai` | `[ ]` |
| E-09 | v19.8.13 压缩按 `edit` 补丁跟踪移动/改名文件；读取按实际打开文件分组 | 高（上下文准确性） | `packages/agent/src/compaction` | `[~]` |
| E-10 | v19.8.14 OpenAI 默认模型改 GPT-6.1 Sol；nix 预构建（不适用仓库） | 低 | `packages/catalog` 默认值 | `[ ]` |
| E-11 | v19.8.6–19.8.9 未闭合的 R-17 行（`[~]`）继续保持未同步状态 | — | 见 R-17 | `[~]` |

## B. 关键修复与兼容项统一表（19.4–19.8.4）

| 状态 | 价值 | 版本 / 上游定位 | 事项 / 行为 | 怎么迁 / 结论 | 落点 / 测试 / Issue |
|---|---|---|---|---|---|
| `[x]` | 高价值 | v19.4.0 `#20993` / `#20342` | `/clear` reset boundary 防旧历史回流；remote compaction 重放历史 | 已手工实现 | `packages/agent/src/compaction/*`；`compact-reset-boundary.test.ts`；`session-context.ts`/`session-maintenance.ts` |
| `[x]` | 高价值 | v19.4.0 `#20602` / `#21839` / `#20619` | SQLite credential CAS/self-lease；auth blocks/usage cache/reset | 已手工实现 | `sqlite-credential-store.ts`、`auth/blocks.ts`、`auth/usage-cache.ts`、`auth/resets.ts` 及相关测试 |
| `[x]` | 高价值 | v19.4.0 `#21056/#21062` / `#21787` | OSC 7577 token scrub + `--restore` argv 顺序 | 已手工实现 | `utils/program-resume*.ts`、`program-resume.test.ts` |
| `[x]` | 一般 | v19.4.0 `#18709` | persisted shell trace 脱敏（测试较薄） | 已手工实现 | `tools/bash.ts`；`bash-failure-result.test.ts` |
| `[x]` | 高价值 | v19.4.0/19.4.4 `#20410/#21437` | RPC malformed input/output 校验 | 已手工实现 | `modes/rpc/rpc-frame.ts` 等 |
| `[x]` | 高价值 | v19.4.4 `#21689` | `EPROTO`/TLS transient 错误分类（仅源码证据） | 已手工实现 | `packages/ai/src/error/flags.ts` |
| `[x]` | 高价值 | v19.4.2/19.4.3 `#21053/#21699/#21130` | MCP HTTP handshake fallback、id-less legacy stream、resource templates | 已手工实现 | `mcp/client.ts`、`mcp/manager.ts`、`mcp-host/upstream-http.test.ts` |
| `[x]` | 一般 | v19.4.2 `#21518` | task output manager reserved ids/device names | 已手工实现 | `task/output-manager.ts`、`task/output-manager.test.ts` |
| `[x]` | 一般 | v19.4.2 `#21361` | debug report bundle artifact cache | 已手工实现 | `debug/report-bundle.ts`、`report-bundle-artifact-cache.test.ts` |
| `[x]` | 高价值 | v19.4.0 `#20740` | foreign session entries 原子重写 | 已手工实现 | `session-manager.ts`、`session-manager-atomic-rewrite-race.test.ts` |
| `[x]` | 高价值 | v19.4.0 `#16144` / `#21127` | SQLite salvage；Windows 8.3 路径（8.3 测试缺） | 已手工实现 | `packages/utils/src/sqlite.ts`、`utils/dirs.ts`、`session/session-paths.ts` |
| `[x]` | 高价值 | v19.4.1 `#16084` / `#17968/#19236/#21184` | usage key probe；credential DDL busy handler；auth-broker retry/backoff；retry-after Date.parse（后两者 partial/起始 caveat） | 已手工实现/部分 | `auth/usage.ts`、`sqlite-credential-store.ts`、`auth-broker/remote-store.ts`、`utils/retry-after.ts` |
| `[x]` | 高价值 | v19.4.0 `#20906` / `#21119` / `#21004/#20999` | 缺失历史图片回放占位；YAML 注释保留；snapcompact 5% glyph budget | 已手工实现 | `session/messages.ts`、`config/settings-yaml.ts`、`snapcompact/*` 及对应测试 |
| `[x]` | 高价值 | v19.4.4/19.4.5 `#21693/#21678/#21788/#21787/#21762/#21818/#21728` | selective commit rename、eval log、`\\?\` cwd、OSC restore、new-session memory reset、isolation mtime diff、parked subagent release | 已手工实现；#21787 与上合并 | `crates/vcs/src/git/patch.rs`、`tools/eval.ts`、`session/*`、`task/executor.ts` 等；见原分节证据 |
| `[x]` | 高价值 | v19.4.4/19.4.5 `#19620/#21647/#21434/#21428/#21664/#21136/#21691/#21819/#21676` | snapcompact archive shape/text archive、Codex OAuth 1457、credential disable CAS、model discovery effort、shell 256 MiB 输入上限、eval staging EPERM、browser tab ownership | 已手工实现；#21647 是未合并上游行为的 Zeta 实现 | 见原分节文件/测试清单 |
| `[x]` | 高价值 | v19.4.7 `#21789/#21986`、v19.4.6 `#21953` | RPC goal continuation gate；Mnemopi WAL immutable probe；credential keyring lock/rekey | 已手工实现 | `goals/continuation-controller.ts`、`mnemopi/config.ts`、`sqlite-credential-store.ts` |
| `[x]` | 高价值/等效 | v19.4.7/19.4.8 `#21804/#21619/#21770/#21801` | purge order、encrypted compaction import、RPC promptResult/settled | 已存在/等效；2026-12-19 审计确认；补验证测试 | `session-storage.ts:1490-1508`、`codex-session-store.ts:595-651`、`rpc-prompt-results.ts` 及现有测试 |
| `[~]` | 关键修复 | v19.4.7/19.4.8 `#22005/#21939` | speculative parked child retirement；inline tool descriptors custom prompt preservation | 部分实现；需补 retire hook/inventory guard 与目标测试 | 原 19.4.6–19.4.8 audit 行 |
| `[ ]` | 高价值 | v19.4.8 `#21837/#22018/#21685/#22001/#22005` | models.yml 单条坏项不丢整文件；同消息多个 conflict 解决（Zeta write/edit/eval 已 exclusive；仅 no-op/read-back 缺口）；yield 终态等待前序工具；丢弃 speculative launch 不留 parked child（discard abort 已有，缺 retire） | 待迁：手工实现 + Zeta 回归测试；`#22018` 仅补 no-op/读回拒绝 | `config/models*`、`tools/conflict-*`、`tools/yield.ts`、`task/executor.ts`、`task/spawn-run.ts` |
| `[ ]` | 高价值 | v19.4.0–v19.4.8 `#20617/#20815/#21268/#18250` | Responses replay `created_by`（含 V2 history）；auth-gateway `response_format`/`text.format`；evicted job owner 隔离；native early-stop `outputIncomplete` | 待迁；四类缺口均已定位 | `packages/ai/src/utils.ts`、`auth-gateway/server.ts`、`async/job-*`、`crates/natives/src/shell.rs` |
| `[~]` | 高价值 | v19.4.6–v19.4.8 `#21933/#21936/#21930/#21885/#22023/#21811` | signingEndpoint override/cross-wire drop；gateway model cache；Anthropic compaction advance；background compaction quota fallback；failed session lease | 部分/待补：`#21930` likely equivalent 需缓存测试；`#21933/#21936/#21885/#22023` 部分实现；`#21811` lease 缺失 | 对应 provider/compaction/session 文件 |
| `[ ]` | 一般 | v19.4 `#22033/#21102/#21366/#21739/#21806/#21748/#21257/#21793/#22062/#21926/#21323/#22013/#22014/#22012` + shell/native group | ACP empty session、staging freshness、text archive switch、yield dedupe、advisor result、IPC scrub、restart cwd、cache key、JSON escapes、eval rewrite、edit 4MB、transcript disposal、shell/native 小修 | 待迁（一般项）；按原 audit 细分 | 见原分节 |
| `[—]` | 暂不看 | v19.4 `#21756/#21656/#21332` | Claude Code diagnostics/thinking probes/Kiro effort（19.4-only） | 19.3 runtime 无对应面，不迁 | — |
| `[x]` | 高价值 | v19.5.0/19.5.1 / v19.6.0 | `git://status/log/diff` ranges、`git://show`、`compat.uncachedInstructions` | 已存在（审计确认）；`git://` 源码已有 | `internal-urls/git-protocol.ts`、`compat/axes.ts` 等 |
| `[~]` | 高价值 | v19.5.0 | pending tool requirement retries 不强推 unsupported tools | 源码已存在，缺 focused oracle test | `session/agent-session.ts` |
| `[x]` | 高价值 | v19.6.1 `#22735/#22744/#22811` | `x-should-retry:false` 直接 fallback、Bash 二进制输出不产伪图片、append-only strict compare/tool key | 已手工实现 | `error/finalize.ts`、`utils/terminal-graphics.ts`、`packages/agent/src/append-only-context.ts` 及测试 |
| `[x]` | 高价值 | v19.6.0 `#22536` / v19.6.1 `#22812` | MCP `properties` 参数 schema；`/clear` reset boundary 防旧历史 | 已手工实现 | `packages/ai/src/utils/schema/wire.ts`、`session/exit-diagnostics.ts`、`turn-recovery.ts` |
| `[x]` | 一般 | v19.6.1 `--preset` / `wait.watchdog` / long-session fork-resume | 启动 preset、wait watchdog、长会话 staging/probe | 已手工实现 | `main.ts`、`tools/wait.ts`、`session-storage.ts`/`session-manager.ts` |
| `[x]` | 高价值/等效 | v19.5.1–v19.6.0 `#22511/#22598/shake release note/#22573` | stalled stream 保留已显示文本、aside 非字符串错误不丢、shake 不改写 tool arguments、output-token fitting 回看 earlier conversation | 已存在/等效；2026-12-19 审计确认 | `packages/agent/src/agent-loop.ts:2503-2514,1291-1318`、`compaction/shake.ts:310-472`、`compaction/compaction.ts:326-332`、`output-budget.ts:133-147` 及测试 |
| `[x]` | 高价值/等效 | v19.4.11–v19.6.0 `#22050/#22661/#23297/#22556` | follow-up drain/notification 不丢；Windows marketplace EPERM 重试；readBoundedBody abort 不卡死；wait widget pipe contents | 已存在/等效；2026-12-19 审计确认 | `agent-loop.ts:2025-2031`、`marketplace/fetcher.ts:340-346`、`utils/temp.ts:164-186`、`utils/bounded-json.ts:20-70` 及测试 |
| `[ ]` | 一般 | v19.6.0 `#22717/#22582/#22555/#22426` | side request session id；persisted bash Spawn argv secrets（#22555，切片）；ACP plan-mode journal/reopen（#22426，切片） | 待迁；#22661 已存在（见上） | provider/cache、bash persistence、ACP |
| `[ ]` | 高价值/一般 | v19.4.6–v19.4.11 backlog `#22025/v19.4.9 onProviderRetry-stallSignal/#22349/#22420/#22389` | remote compaction cache、retry/stall 可观察、oversized 400 当 overflow、signed manifest/no downgrade、disabledExtensions 联动 | 待评估/排期；`#22420` 需先核对 Zeta update provenance；#22050 已存在（见上） | 原 backlog 表 |
| `[x]` | 高价值 | v19.7.0 selective manual sync（sloppy edit / patch headers） | `edit` 模糊匹配/partial rejection、`@@:` 输入头/BOM/heredoc/CR/U+2028 处理 | 已手工实现 | `tools/details/edit.ts`、`edit/index.ts`；见原 Ledger 2026-12-16 |
| `[x]` | 高价值 | v19.7.0 selective manual sync（路径/URL） | `unescapeShellPath`（`/add-dir`、workspace normalize）；URL reader notes/redirect/GitHub commit patch | 已手工实现 | `session/session-workspace.ts`、`slash-commands/builtin-lifecycle.ts`、`crates/web/src/reader.rs` 等 |
| `[x]` | 高价值 | v19.7.0 selective manual sync（Gemini/Anthropic/usage） | Gemini malformed function calls/drop-unparsed；Anthropic 低额度 400 分类；credential usage `reportForSelection` | 已手工实现 | `packages/ai/src/error/*`、`auth/usage.ts`、`auth/select.ts` |
| `[x]` | 高价值 | v19.7.0 selective manual sync（ACP/LSP/tool） | ACP permission/replay/turn settlement；LSP root-marker/reload cache；`o2ctl` eval/bash 桥 | 已手工实现 | `acp`、`lsp/config.ts`、`lsp/tool.ts`、`utils/which.ts`、`eval/shell-bridge.ts`、`tools/bash.ts` |
| `[x]` | 一般 | v19.7.0 selective manual sync（session/output/catalog） | session mention canonical id；job result suffix/ACP write 字节；catalog append-only cleanup | 已手工实现 | `autocomplete/mentions/sources/sessions.ts`、`async/job-control.ts`、`tools/write.ts`、catalog compat |
| `[x]` | 高价值/等效 | v19.7.0 | late tool result 不替换 cached prefix | 已存在/等效；2026-12-19 审计确认 | `packages/agent/src/agent.ts:90-106,1919-1934` |
| `[ ]` | 高价值 | v19.7.0（剩余） | OpenAI remote compaction trim oversized result `#22950`；Codex 重复行 tool call 截断重试；Claude >20 图片一致缩放；DeepSeek/Anthropic thinking placeholder；custom grammar `*** End Patch` | 待迁/评估；属 prompt-cache/provider 正确性 | `packages/agent/src`, `packages/ai/src/providers/*`, `packages/coding-agent/src` |
| `[ ]` | 一般 | v19.7.0 | Bedrock Mantle 路由/展示/大小写、模型 ID 缺版本点解析；`glob !` 排除；LSP worktree root；find judge 16 并发/超时；URL delayed redirect/llms.txt/line-range/PDF-Office；`edit` 拒绝远程 URL；history/session detail；MCP command names；image inline limit；plugin doctor；`/add-dir` escaped；todo empty phase；wait deadline；model presets isolation；`cfg://modelRoles` preset save 指引等 | 待评估/按需迁；不阻塞 19.7 修复批 | 分别落 `tools/glob.ts`、`lsp/*`、`tools/find.ts`、`tools/read-url*`、`config/*` 等 |
| `[—]` | 暂不看 | v19.7.0 | WireTools 替换 AppendOnlyContextManager、`provider.appendOnlyContext` 移除、`Agent.setOnModelCallDispatch`、GPT-5.4 `additional_tools`、Gemini `streamFunctionCallArguments`、Bedrock model discovery | 架构大改/新 API/目录数据；Zeta 有自有 append-only context；如需另立 ADR/目录同步 | — |
| `[ ]` | 高价值 | v19.7.1 `#23190/#23151` | OpenAI-compatible 不静默 64k maxTokens cap；OpenAI usage-policy refusal terminal | 待迁；协议/重试安全高价值；独立切片 | `config/model-*`、`packages/ai` |
| `[—]` | 暂不看 | v19.7.1 `#23149` | 长 paste 前导 `!`/`$ ` 不执行 shell/Python | 决策在 `modes/controllers/input-controller.ts`，属 ADR-0115 禁止的展示/控制器 lane；不迁 | — |
| `[ ]` | 一般 | v19.7.1 `#22712/#23152/#22857/#22868/#22866/#23187/#23188/#23077/#22767/#22870` 等 | Z.ai token 登录；daemon upgrade/reconnect；persistence warning；read `?q` git://show；eval commit draft 输出；compaction 后内存；persistent side request；RPC approval toolCallId；Tern/UI/native/metaharness 批量修复 | 待评估；Tern/presentation 不迁；provider/runtime 可按需手工实现 | 见 v19.7.1 release notes |
| `[~]` | 高价值 | v19.8.0 | OpenAI Codex WS pong 超时（已存在，补回归测试）；malformed edit GPT headers（Zeta apply_patch/sloppy 语法不同，补等价拒绝测试）；large rewrite commit.draft/edit auto-repair 无界 diff 卡死（真实缺口）；completion smol/slow role chain fallback（真实缺口：expandRoleAlias 只取第一项） | 部分/待迁；已审计定位 | `responses-websocket-connection.ts`、`commit/selective/attribution.ts`、`edit/auto-repair.ts`、`eval/completion-bridge.ts` |
| `[x]` | 高价值/等效 | v19.8.0 | WAV/MP3 附件与多模态音频输入 | Zeta 已在 1.5.32 / 多模态输入线实现等效能力，不按上游代码迁 | ADR/REQ-240、`packages/ai`、`packages/coding-agent` |
| `[—]` | 暂不看 | v19.8.0 | `stencil` provider、Stencil Cloud `/v1/systemone`、omp pass 5h/weekly usage、WebSocket delta tunnel、Spotlight `/v1/spotlight`、Stencil web search、Jev、omp pass model/price 目录、`/fast`/`/ultrafast` pass 门控 | 商业控制面/Stencil Cloud 依赖，Zeta 独立产品不接入 | — |
| `[ ]` | 高价值/一般 | v19.8.1 `#23277/#23308/#23293/#22630/#23231/#23252/#23254/#23279/#23238/#23306` | xAI anyOf/oneOf tool schema quarantine（object root union 缺口）；可选参数名 `toString/constructor`（key in 原型链 bug）；OAuth 无 refresh token 崩溃；native judge 概率边界/rejected usage；Codex quota reset time；LiteLLM 成本；Antigravity steering 超时；`/login otari` URL | 待迁（9项已定位缺口；`#23297` 已存在见上；按 provider/auth/runtime 一组） | `packages/ai/src/utils/schema/*`、`auth/select.ts`、`judgment/native.ts`、`providers/*`、`packages/utils` |
| `[ ]` | 一般 | v19.8.1 `#23301/#23280/#23296/#23218/#23250/#23220/#23214/#22763` 等 | composer Tab 选区、fullscreen report 焦点、extension 无效内容警告、paste typed-ahead、commit.draft 格式化文件、OpenRouter 路由、eval symlink 删除、native cursor/annotation、TextPredictor.close、metaharness 修复 | 待评估；非 Tern 部分可按需手工迁 | 见 v19.8.1 release notes |
| `[ ]` | 高价值/安全 | v19.8.2 | text-based tool call 不再执行文件/网页/消息引用文本中的 tool/edit syntax（缺 outbound defuse/单 scanner）；`tools.textToolCalls` 开关缺失；inline edit recovery 仅按 sloppy mode 未按 text-tool-call 模型门控；quoted `<think>` 不再吞回复；DeepSeek special tokens 清洗；malformed DeepSeek call 标失败；Ollama text tool recovery | 待迁；prompt-injection/误编辑安全修复，优先级高；已定位原始缺口 | `packages/ai/src/utils/stream-markup-healing.ts`、`dsml-leak.ts`、`providers/openai-completions.ts`、`ollama.ts`、`packages/coding-agent/src/sdk.ts`、`config/settings-schema.ts` |
| `[ ]` | 一般 | v19.8.2 | `steeringTarget: aside`、`/btw` read-only 工具、`/btw` transcript 标记、`mcp.namespaceThreshold` 聚合 MCP 命令、Chat Completions/etc provider 修正 | 待评估；其中 `/btw`/namespace 属功能新增见 C 表 | 见 v19.8.2 release notes |
| `[~]` | 高价值 | v19.8.3 `#23370/#23376/#20644/#22088/#22092/#23347/#22085/#23407/#19315/#23233` 等 | compaction 不切/不计 context-excluded（Zeta 仅处理 custom_message，缺通用 excludeFromContext/pythonExecution）；compaction/handoff 保留 provider errorId（createSummarizationError 丢 errorId）；Chat Completions `server_error` 未映射 500；取消原因透传（register-builtins 丢 reason）；JSON mode `discardable` sink 缺失；Antigravity 150k replay 限未实现；local proxy first-event timeout 反向；`#23347` cache replay output limits 与 auth-gateway Responses thought-signature/item-id 分拆；`#22085` side-request cleanup 待评估 | 部分/拆分；已定位 slice 1/2；其余继续按审计切片 | `packages/agent/src/compaction/*`、`packages/ai/src/providers/*`、`packages/coding-agent/src/session/*`、`packages/catalog/src/compat/*` |
| `[~]` | 高价值/安全 | v19.8.3 | 真实缺口：browser/computer page 返回 `{__zeta_fn}` 被当宿主代码（`run-code.ts`/preludes）；MCP OAuth 端点未强制 HTTP(S)；browser relay `/ext` 接受未注册扩展；Windows typographic quote URL；auth broker token 并发创建；已等效：guest 不跑 host turns、MCP optional empty strings、loop guard 空 wait、ACP steering background、`/todo` 无参、session same-dir path、Python eval wait、`local://` tan clone、daemon reconnect、advisor budgets、read audio/video metadata、MCP enable/disable、gitlab token；不适用/展示 lane：edit literal commands（无该 surface）、file previews terminal sequences（ADR-0115 presentation lane） | 审计拆分：Slice A（items 2/4/5 安全边界）+ Slice B（smart quotes + token race）+ 验证项；`#23347`/gateway Responses replay 已等效/无需重开 | `tools/run-code.ts`、`tools/browser/prelude.js`、`tools/computer/prelude.js`、`mcp/oauth-*.ts`、`tools/browser/relay/*`、`tools/fetch.ts`、`cli/token-file.ts`、`cli/auth-broker-cli.ts` |
| `[ ]` | 一般 | v19.8.3 | `Tool.editPayload` 示例头（见 C 表）、`<omp-tool-view>`、RPC handoff local、RPC plan mode、`wake`/SubQ/Gemini Helium/Muse/Jev 等 | 功能新增见 C 表；商业/Tern 排除 | 见 C 表 |
| `[—]` | 暂不看 | v19.8.3 | Factory Droid provider 移除（`factory-droid`）、`geminiNativeContent`/stream options/旧 export 移除、Stencil Spotlight 相关 compaction 行为 | 直接移除上游商业/旧协议面；Zeta 不跟做破坏性移除，按自身兼容策略保留 | — |
| `[x]` | 高价值/等效 | v19.8.4 | `edit` replacement 末尾空行不产生 stray blank；`bash`/`eval` 删除重复内容多出时 `to.file` 崩溃 | 审计：Zeta sloppy parse 已 trim replacement 边缘（`crates/edit/src/modes/sloppy/parse.rs:454-462,575`）；无 `to.file` token；可补一个 trailing-blank fixture，无需生产的修复 | `crates/edit/src/modes/sloppy/parse.rs`、`tools/bash.ts`、`tools/eval.ts` |
| `[—]` | 暂不看 | v19.8.4 | Tern lightbox 图片清晰度；omp Wrapped / year-in-review 移除；`paste.autoFileThreshold`（见 C 表） | Tern/展示层不迁；Wrapped 已移除；paste 设置按功能新增表裁 | — |

### C. 功能新增单独批次（19.4–19.8.4；不混入关键修复批）

> 按 ADR-0108/0115，上游展示层、prompt 产品面、catalog/model 数据默认不作为手工迁回输入。
> 这里把所有“功能新增”单独列批；只有在 owner 明确立项/ADR 后才迁，或按 Zeta 自研路线实现等效能力。

| 状态 | 价值 | 版本 / 上游定位 | 功能 | 结论 / 怎么迁 | 落点 / 证据 |
|---|---|---|---|---|---|
| `[x]` | 高价值 | v19.6.1–v19.8.2（Rich Markdown/Tern cards/usage） | 富回复（callout/details/tabs/cards/timeline/stats/tree/inference/file:line/diff/SVG/images/media）与 `present` HTML artifact | **Zeta 已按释放说明行为手工实现等效能力**，非上游代码；见 ADR-0170 | `terminal/frontend/app/view/term/tsp/markdown.tsx`、`packages/tui/src/text/markdown/rich.ts`、`tools/present.ts` |
| `[x]` | 高价值/等效 | v19.8.0 WAV/MP3 等音频输入 | 音频/视频多模态输入 | Zeta 1.5.32 已有多模态输入实现；不按上游代码迁移 | REQ-240、`packages/ai`、`packages/coding-agent` |
| `[—]` | 暂不看 | v19.4–v19.8 Tern/presentation 批量 | Tern cards、rich UI、fullscreen/console 细节、theme/overlay、terminal gallery、SVG preview、`<omp-tool-view>`、Tern `/live` 设备/push-to-talk、Tern composer/attachment/等视觉与交互 | 展示层归 Zeta TSP/TUI 自有；禁止上游展示代码输入；Zeta 自研已覆盖的部分见上 | ADR-0105/0108/0115 |
| `[—]` | 暂不看 | v19.5–v19.6 | `/precise`、`/handoff --local`、imports、`@int:` rename、Tern cards、usage lines、`ThinkingLevel.Persistent`/`/effort persistent` | 产品/prompt 面；需 owner 单独产品决策；不进入 1.5 修复批 | — |
| `[—]` | 暂不看 | v19.7.0 | WireTools 重写、`Agent.setOnModelCallDispatch`、GPT-5.4 `additional_tools`、Gemini `streamFunctionCallArguments`、Bedrock model discovery、Tern computer/audio/canvas/console/composer 新交互、extensions searchSelect 等 | 架构/新 API/目录/展示产品功能；Zeta 不直接迁，若需要单独立 ADR | — |
| `[ ]` | 一般 | v19.7.1 `#21446` | `wake: "all"` 批量后台 task 结果合并 follow-up | 可迁/需评估 Zeta task batch 现有聚合；手工实现 + 测试 | `task/index.ts`、`task/*` |
| `[ ]` | 高价值 | v19.7.1 | `read` 无外部工具渲染 PDF 页为图片（Linux arm64/最小容器也可用） | 功能候选；需评估 Zeta 现有 read/PDF skill 与多模态能力 | `tools/read.ts`、PDF renderer |
| `[ ]` | 一般 | v19.7.0/v19.7.1 | `/refresh` → `/reload`（`/reload keep`、`reload tree`）、context 变更立即/延迟应用策略、RPC tool approval `toolCallId/parentToolCallId`、RPC `handoff local:true`、RPC/ACP plan mode 控制、`/btw` follow-up/steer、`mcp.namespaceThreshold` | 按需/需产品裁决；不能直接照搬 Tern 语义，需映射 Zeta RPC/ACP/TUI | 对应 `modes/rpc`、`modes/acp`、`slash-commands`、`mcp` |
| `[ ]` | 一般 | v19.8.2 | `steeringTarget: aside`、`/btw` 只读 read/grep/glob、`/btw` transcript 标记为 `btw → main` | 与 Zeta mode/steering 契约对齐后可单独立项 | `session/agent-session.ts`、RPC/TUI |
| `[ ]` | 一般 | v19.8.0/19.8.2/19.8.4 | `paste.autoFileThreshold`（本地大 paste 直存 local://）、`Tool.editPayload` 示例头、`mcp.namespaceThreshold` 聚合命令 | 一般功能候选；评估现有 paste/edit/MCP 契约后决定 | paste controller、edit tool、MCP namespace |
| `[—]` | 暂不看 | v19.7.1–v19.8.3 | `xiaomi-tts`/MiMo TTS、Antigravity conversation sweep、SubQ provider/SubQ Snap/Savant、Muse Glimmer、Gemini Helium、TypeSafe Jev 1.16、omp pass 模型/价格、Stencil Cloud `/live`/websearch/Spotlight、omp Wrapped、year-in-review | 模型/目录数据、商业订阅或展示产品功能；ADR-0115 明确不做目录数据输入；需 owner 单独目录同步/商业决策 | — |

### D. GitHub issue 台账（本仓库）

| Issue | 标题 / 主题 | 状态 | 结果 / 对应台账 |
|---|---|---|---|
| `#346` | TSP SDK paste transport / key delivery 加固 | `[x]` CLOSED | 已完成（TS input/paste 安全） |
| `#347` | TSP SDK window/range 四语言移植 | `[x]` CLOSED | 已完成（TS/Rust/Go/Python） |
| `#348` | Go SDK Windows ConPTY framing/chunk/blob 限制 | `[x]` CLOSED | 已完成 |
| `#349` | TSP SDK repository-only consumption | `[x]` CLOSED | 已完成 |
| `#350` | Terminal single-source agent renderer env / TERN_TSP opt-out | `[x]` CLOSED | 已完成 |
| `#351` | Host-SDK contract 进 CI | `[x]` CLOSED | 已完成 |
| `#352` | 客端 `el` 语义与作用域 stylesheet / 256 KiB cap | `[x]` CLOSED | 已完成：`2868241051`/`f33fabec4e` 实现 `el` 渲染与 `style-scope.ts` 作用域样式表；见 B/C 表与 TSP 相关测试 |
| `#353` | 19.4 data-loss/session 手工迁回清单 | `[x]` CLOSED | 候选 7/7 已落地，见 B 表 19.4 行 |
| `#354` | 19.4 provider/auth/native 手工迁回清单 | `[x]` CLOSED | 候选 8/8 已落地，见 B 表 19.4 行 |
| `#355` | `/cd` 应切换 workspace/session 而非移动当前 transcript | `[x]` CLOSED | `handleCdCommand` 已落地并保留 `/move` 语义 |

### E. 1.5.37 OMP 19.8.7–19.8.9 migration queue

ADR: [0190](adr/0190-omp-19-8-7-19-8-9-migration-for-1-5-37.md). All items are
Zeta-authored behavior/data with Zeta tests; OMP release notes/PR numbers are
locators only. `v19.8.5/v19.8.6` remain partially itemized under R-17.

| 状态 | 批次 | 迁移项 | 结论 / 当前证据 |
|---|---|---|---|
| `[~]` | settings/TUI | Remove legacy `display.hideToolActivity`; make `display.toolActivity` the startup/live source; preserve config migration; no duplicate UI row | Applied to root; focused tests passed (11 + 3); `check:ts` passes; awaiting release acceptance |
| `[~]` | transcript design | Unify TUI/TSP tool grouping, turn footer/stats, thinking header, and settings semantics; do not show per-step timestamp/token spam | Research completed; Slice A (quiet per-step usage, one gated turn footer in terminal/TSP, request count) applied to root; focused tests passed (110 + terminal/TSP 82). Grouped view / thinking header remain open decisions |
| `[~]` | theme | Theme display/picker/preview TUI/TSP consistency | Dedicated read-only Codex/OpenCode/Zeta study completed; implementation deferred with findings recorded |
| `[x]` | MCP | Unicode-aware schema `pattern`/`patternProperties`; `mcp__` host-tool reservation; discovered OAuth authorization URL must be HTTP(S); project MCP/Exa isolation audit | Applied to root: Unicode-aware schema regex + diagnostics, `mcp__` reservation, HTTP(S) OAuth endpoint validation, project MCP/Exa opt-out isolation; focused tests passed (18 + 230 schema + 133 OAuth) |
| `[x]` | session/agent P0 | Resume after display-only messages must run unanswered tool calls | Applied to root; focused tests passed (4) |
| `[x]` | cache | Stop idle cache warming after a failed main stream; preserve close/disable/context/TTL/miss stops | Applied to root; focused cache-warmer tests passed (51) |
| `[x]` | eval | `agent()` handles remain usable after job eviction | Applied to root; focused eval handle tests passed (4) |
| `[x]` | session/audio | Decoded-audio budget and source notes; compaction/side requests use destination model media limits | Applied to root; provider-audio/side-request tests passed (12 pass, 1 skip + 5 side context); compat regeneration/tests passed (1294 rules, 84 pass) |
| `[~]` | tools/LSP A | SQLite `+` literal; write format-drift result; LSP code-action line targeting; project `tsc`; broker token race | Applied to root; focused tests 246 pass / 11 skip / 1 unrelated Windows symlink `EPERM` failure in an existing LSP regression; new tests covered; awaiting final check |
| `[x]` | tools/LSP B | todo JSON op; `provider/*` slash matching; discovery proxy; MCP empty optional strings; symlink cwd equality; `tab.observe` abort | Applied to root; focused tests passed (689 pass across todo/model-resolver/mcp-tool-args/same-cwd/browser-observe/model-registry/model-discovery); type/format clean per slice |
| `[~]` | catalog/model | OMP 19.8.7–19.8.9 model/provider/catalog additions, names/subtext, capabilities, prices, defaults and compat rules | Claude Opus/Sonnet 5.6 + Sarvam Token Factory + Neuralwatt applied and regenerated (`gen:compat` 1302 rules; Sarvam 8 rows; catalog focused tests 221 + 113 + agent registry 16 pass). Residual: Neuralwatt usage dashboard lacks `kwh`/history/rate-limit surface; Kilo/Vercel/Cursor live 5.6 rows await credentialed discovery; Stencil Cloud is a pending owner/provider decision recorded in `pending-investigations.md` |
| `[x]` | self-history replay | Zeta-owned acceptance: read-only `archive.replay` across continuation shards and active branch; `write`/`edit` final-content projection; bash/SSH/eval commands dry-run only; no thinking; never execute | Applied to root: `archive/replay.ts`, prelude JS/Python/schema, `archive.md`, `docs/tools/eval.md`; `bun test archive-replay.test.ts archive-prelude.test.ts` → 29 pass; `check:ts` passes all packages; `bun check` only blocked by pre-existing `check:rs` link.exe environment |
| `[x]` | equivalent, guard test later | Circular fallback chains, repeated-prompt history repair, memory snapshot root/session, daemon restart mid-request, bash `local://` artifact retention, duplicate-cache-charge freeze, usage-header credential attribution | Audit found Zeta equivalent; add regression guards where cheap |

---

## 历史明细（以下分节保留原始证据；状态以统一台账 A–E 为准）

### 历史 Ledger（2026-12-06–2026-12-16）

| Date | Upstream reference (tag + PR/issue) | Behavior implemented manually | Lane | Files | Tests | Decisions / differences | Status |
|---|---|---|---|---|---|---|---|
| 2026-12-25 | `yannelli/pi-rust` v0.12.41 (`af99c6c`) — `pi-server` bounded send | A Pages/RPC WebSocket at or above the 64 KiB `bufferedAmount` high-water mark is closed; the serve session and other clients stay alive; a throwing send is treated the same way | Transport/backpressure | `packages/coding-agent/src/utils/ws-backpressure.ts`, `src/server/pages-host/server.ts`, `src/server/web-gateway/rpc-ws.ts`, `src/collab/relay-client.ts` | `test/utils/ws-backpressure.test.ts` (3), `test/server/pages-socket-backpressure.test.ts` (1), state-invalidation/collab backpressure (30 pass) | Zeta JSON frames and a 64 KiB high-water mark; no CBOR/framing; additive to the existing collab constant; no session disposal | implemented |
| 2026-12-25 | `yannelli/pi-rust` v0.12.41 (`af99c6c`) — `pi-protocol`/`pi-server` attachment identity and revocation | Each RPC WebSocket attach mints an opaque `attachmentId` in `ready`; a handoff/takeover/wrapper disposal unregisters and closes old attachments with 4009 `attachment revoked: session moved`; the session and other attachments survive; the client reattaches once then stops | Attach/transport | `packages/coding-agent/src/server/web-gateway/rpc-attachments.ts`, `rpc-ws.ts`, `agents.ts`, `src/backend/attach-close.ts`, `attach-link.ts`, `rpc-socket.ts`, `src/modes/rpc/rpc-attach-close.ts`, wire/schema + SDK generated types | `test/server/rpc-attachment-revocation.test.ts` (9), gateway attach roundtrip; `bun run check:ts` | Additive, not pi's exclusive triple-on-every-call; optional ready field, no protocol-version bump; 4009 is a stable client surface only after owner acceptance | implemented |
| 2026-12-16 | v19.7.0 selective manual sync (local WIP diff; no PR locator verified locally) | Sloppy edit matching and partial-rejection reporting: fuzzy matching requires an identical alphanumeric/`_`/`$` identifier signature (only punctuation may differ), respects the Find's newline span, and notes approximate line matches; multiple candidates prefer the unique whole-line match, else the unique match at the Find's indentation; a literal ellipsis fallback applies when the file contains the Find verbatim; unified-diff-shaped Find/Replace input recovers after stripping leading `-`/`+`/space prefixes; an operation matching only text written earlier in the same call is rejected with combine-or-split guidance; a replacement restating its Find is a no-op; partial-line deletion/replacement adds a note and keeps the rest of the line; `rejection` propagates from the Rust engine through native/TS results, marking the result `isError` while keeping the landed diff visible and committed | Data-loss / edit correctness (plus local edit renderer adaptation) | `crates/edit/src/modes/sloppy/apply.rs`, `crates/edit/src/modes/sloppy/mod.rs`, `crates/edit/src/modes/sloppy/types.rs`, `crates/edit/src/engine.rs`, `crates/edit/src/session.rs`, `crates/natives/src/edit.rs`, `packages/coding-agent/src/edit/index.ts`, `packages/coding-agent/src/tools/details/edit.ts`, `packages/coding-agent/src/ui/tools/edit.tsx`, `crates/edit/tests/fixtures/sloppy/apply.json` | `crates/edit/tests/sloppy.rs` runs the updated `crates/edit/tests/fixtures/sloppy/apply.json` (`never fuzzy-matches a misspelled identifier`); related existing suites: `crates/edit/tests/session.rs`, `packages/coding-agent/test/edit-tool-details.test.ts`, `packages/coding-agent/test/tools/edit-renderer.test.ts`; no dedicated local regression test added for each new matching/rejection branch | Partial application is an error result whose diff still landed and stays visible in the editor card; identifier fuzzy matching is deliberately stricter than punctuation matching; renderer change only adapts Zeta's existing edit card to the new rejection field | implemented |
| 2026-12-16 | v19.7.0 selective manual sync (local WIP diff; no PR locator verified locally) | `getPatchInputMode` detects `apply_patch` or `sloppy` from the first file header while tolerating BOM, indentation, and heredoc/`*** Begin Patch` wrappers; patch header/section helpers treat indented header-shaped rows inside an update body as context lines and only the final `*** End Patch` (before optional blank/EOF rows) as the envelope close; header paths allow any non-newline text so CR/U+2028/U+2029-trimmed paths survive | Session/format compatibility / tool correctness | `packages/coding-agent/src/tools/details/edit.ts`, `packages/coding-agent/src/edit/index.ts` | Related existing tests: `packages/coding-agent/test/edit-input-paths.test.ts`, `packages/coding-agent/test/tools/edit-renderer.test.ts`; no dedicated local test for the new wrapper/indented-header/CR-path cases | Mirrors the Rust `apply_patch` parser's header and terminator rules in the TS helper; no native parser change | implemented |
| 2026-12-16 | v19.7.0 selective manual sync (local WIP diff; no PR locator verified locally) | Shell/Finder-escaped spaces and punctuation in directory arguments are unescaped before path resolution: `unescapeShellPath` is used by `normalizeWorkspaceDirectory`, `/add-dir`, and `/remove-dir`, so paths like `/tmp/My\ Folder` resolve to the real directory | Session compatibility / path handling | `packages/coding-agent/src/session/session-workspace.ts`, `packages/coding-agent/src/slash-commands/builtin-lifecycle.ts` | No dedicated local test in the diff; related existing workspace/slash tests include `packages/coding-agent/test/session-manager/workspace-prompt-refresh.test.ts` and `packages/coding-agent/test/slash-commands/cd.test.ts` | Only backslash-escaped space and shell punctuation are unescaped, so ordinary Windows paths keep their separators; no persisted workspace format change | implemented |
| 2026-12-16 | v19.7.0 selective manual sync (local WIP diff; no PR locator verified locally) | URL reading preserves reader notes on blob payloads and reports navigation details: a linked document blob gets `Read linked document: <url>`; the fetch/read tool adds `Redirected from <url> to <final>` when the final URL differs and no redirect/linked note already exists; URL reads passed through a rewritten selector add `Used URL with original line selector: <original>`; GitHub `/commit/<ref>.patch` and `.diff` URLs fetch the raw patch with method `github-commit-patch` and note `Fetched commit patch`/`diff` | Web/tool data correctness | `crates/web/src/reader.rs`, `crates/web/src/sites/github.rs`, `crates/natives/src/web.rs`, `packages/coding-agent/src/tools/fetch.ts`, `packages/coding-agent/src/tools/read.ts` | `crates/web/src/sites/github.rs` (`a_commit_patch_returns_the_raw_patch`); `packages/coding-agent/test/tools/fetch-raw-mode.test.ts` (updated redirect and original-line-selector expectations); `crates/web/src/reader.rs` existing blob/note tests; no dedicated local test for the linked-document note | Blob converters still receive the same MIME/url/extension and now inherit notes; redirect notes are suppressed when the reader already explained the hop; raw patch truncation is propagated | implemented |
| 2026-12-16 | v19.7.0 selective manual sync (local WIP diff; no PR locator verified locally) | Gemini malformed function calls and replay: GenerateContent, Gemini CLI, and Interactions validate function-call arguments as JSON objects; malformed strings/non-objects become standard `__parseError`/`__rawJson` diagnostic arguments and surface as `MalformedFunctionCall`; provider `finishMessage` and malformed detail are included when the finish reason is an error; a known malformed reason avoids the missing-finish-reason stream error; new Google compat axis `drop-unparsed-tool-calls` (enabled on the `gemini` class) makes replay omit unparsed tool calls and their paired results while keeping history paired; turn recovery injects the malformed-function-call corrective reminder even when preserving a failed turn, skipping only switched models | Provider/protocol + turn recovery | `packages/ai/src/providers/google-shared.ts`, `packages/ai/src/providers/google-gemini-cli.ts`, `packages/ai/src/providers/google-interactions.ts`, `packages/ai/src/providers/google-types.ts`, `packages/ai/src/providers/transform-messages.ts`, `packages/ai/src/utils/tool-call-arguments.ts`, `packages/catalog/src/compat/axes.ts`, `packages/catalog/src/compat/resolve.ts`, `packages/catalog/src/compat/rules/classes/gemini.kdl`, `packages/catalog/src/types.ts`, `packages/catalog/src/compat/rules.json`, `packages/catalog/src/models.json`, `packages/coding-agent/src/session/turn-recovery.ts`, `packages/agent/src/types.ts` | `packages/ai/test/google-malformed-tool-call.test.ts` (new: GenerateContent/Interactions malformed arguments, `finishMessage`, compat flag, and replay omission); `packages/coding-agent/test/agent-session-retry-fallback.test.ts` (updated to expect the corrective developer reminder before the recovered assistant) | Uses the existing parse-error sentinel instead of executing guessed arguments; replay omission is opt-in per model compat and preserves call/result pairing; corrective reminder is allowed on a preserved failed turn but still skipped after a model switch | implemented |
| 2026-12-16 | v19.7.0 selective manual sync (local WIP diff; no PR locator verified locally) | Anthropic API-key low-credit responses (HTTP 400 `invalid_request_error` with credit-balance-too-low wording) are classified as billing-cap/usage-limit errors and parsed as `QUOTA_EXHAUSTED`; usage-limit text matching is status-aware and error flag classification passes the clean status | Provider/auth/error classification | `packages/ai/src/error/rate-limit.ts`, `packages/ai/src/error/flags.ts` | No new local test in the diff; related existing coverage is in `packages/ai/test/rate-limit-utils.test.ts` (billing-cap and out-of-credit cases) and `packages/coding-agent/test/agent-session-out-of-credit.test.ts` | The Anthropic wording is admitted to the billing-cap lane only with status 400, keeping it account-local and eligible for credential rotation/fallback | implemented |
| 2026-12-16 | v19.7.0 selective manual sync (local WIP diff; no PR locator verified locally) | Credential selection reads usage through `UsageService.reportForSelection` (`known` alias): return the last-known report immediately and refresh an expired report in the background, still awaiting the first report for a cold credential; selection drops expired limits via shared `isCurrentUsageLimit`; `CredentialSelector` uses `reportForSelection` | Provider/auth performance | `packages/ai/src/auth/usage.ts`, `packages/ai/src/auth/select.ts`, `packages/ai/src/auth/usage-report.ts` | No dedicated new local test in the diff; related existing suites: `packages/ai/test/auth-storage-usage-cache.test.ts` (cache/last-good/invalidation) and `packages/ai/test/auth-storage-codex-selection.test.ts` | Selection is non-blocking for warmed caches while cold credentials keep first-report semantics; rate-limit blocks and cache reconciliation behavior are unchanged | implemented |
| 2026-12-16 | v19.7.0 selective manual sync (local WIP diff; no PR locator verified locally) | ACP permission/replay/turn-settlement fixes: extension tool approval uses the ACP client's `requestPermission` when advertised with allow-once/allow-always/reject-once/reject-always options and no provider safety checks or cached always-ask path; allow-always grants session approval and records `acpApprovedArgs` so the inner gate does not ask twice; SDK passes `clientBridge` to tool context; host ACP bridge maps permission option labels to allow/reject and once/always kinds; ACP prompt handling tracks `agent_end` handlers separately, waits for accepted handlers before the prompt response and on cancel (bounded by cleanup timeout), and session replay omits developer/internal synthetic, agent-attributed, or `display:false` user/custom/hook messages | ACP/tool approval + session compatibility | `packages/coding-agent/src/extensibility/extensions/wrapper.ts`, `packages/coding-agent/src/sdk.ts`, `packages/coding-agent/src/tools/context.ts`, `packages/coding-agent/src/modes/acp/acp-agent.ts`, `packages/coding-agent/src/modes/acp/host-bridge.ts` | Related existing tests: `packages/coding-agent/test/agent-session-acp-permission.test.ts` (ACP grant/prompt policy), `packages/coding-agent/test/acp-client-bridge.test.ts`, `packages/coding-agent/test/acp-agent.test.ts` (prompt draining/internal replay), `packages/coding-agent/test/extensions-runner.test.ts` (approval context); no new modified test file in the local diff | ACP approval is used only when the bridge advertises the capability and no safety/restriction path overrides it; internal reminders remain model context but are never replayed as client-visible turns; cancel settlement still respects the existing cleanup timeout | implemented |
| 2026-12-16 | v19.7.0 selective manual sync (local WIP diff; no PR locator verified locally) | LSP root-marker discovery searches ancestors up to the filesystem root instead of stopping at the session cwd, so nested project markers outside cwd are found; LSP `reload` also clears the process-wide command-resolution cache via new `clearWhichCache` export | Tool/LSP correctness | `packages/coding-agent/src/lsp/config.ts`, `packages/coding-agent/src/lsp/tool.ts`, `packages/utils/src/which.ts` | Related existing tests: `packages/coding-agent/test/tools/lsp-regressions.test.ts` (`reload * invalidates the per-cwd config cache...`, nested root-marker and Windows shim tests); no dedicated new test in the diff | Root-marker walk is unbounded to the filesystem root by design; `which` cache is cleared only on explicit LSP reload | implemented |
| 2026-12-16 | v19.7.0 selective manual sync (local WIP diff; no PR locator verified locally) | Launch-mode shell tool commands: when launch mode is enabled and the bash tool is active, eval's shell bridge exposes `o2ctl` as a session tool command and dispatches it through `runO2ctlCommand`; `BashTool` also registers `o2ctl` as a session tool command and rejects running any session tool command as a background service with guidance to run it directly in bash | Tool/runtime compatibility | `packages/coding-agent/src/eval/shell-bridge.ts`, `packages/coding-agent/src/tools/bash.ts` | Related existing tests: `packages/coding-agent/test/agent-session-acp-permission.test.ts` (eval bridge dispatch), `packages/coding-agent/test/tools/proc-service.test.ts`, `packages/coding-agent/test/bash-job-lifecycle.test.ts`; no dedicated new test in the diff | `o2ctl` is exposed only under `cfgLaunchEnabled` and an active bash tool; service dispatch fails closed with an actionable ToolError | implemented |
| 2026-12-16 | v19.7.0 selective manual sync (local WIP diff; no PR locator verified locally) | Session mention summaries use `conversationId ?? id` as the canonical ID for deduplication and emitted session IDs, so continuations of one conversation collapse instead of appearing twice | Session compatibility / autocomplete | `packages/coding-agent/src/autocomplete/mentions/sources/sessions.ts` | Related existing test: `packages/coding-agent/test/autocomplete/unified-mentions.test.ts` (session mention warming/query); no dedicated continuation-dedup test in the diff | Empty sessions remain filtered out; titles and first-message previews keep their existing behavior | implemented |
| 2026-12-16 | v19.7.0 selective manual sync (local WIP diff; no PR locator verified locally) | Job-result rendering adds the bash tail/deadline suffix only when an elapsed tail is present or the job has a deadline; ACP-bridged `write` reports `Successfully wrote N bytes` using the verified post-write UTF-8 byte length (`bridgeWrite.text`) | Tool/runtime hygiene | `packages/coding-agent/src/async/job-control.ts`, `packages/coding-agent/src/tools/write.ts` | Related existing tests: `packages/coding-agent/test/tools/wait-structured.test.ts`, `packages/coding-agent/test/tools/wait.test.ts`, `packages/coding-agent/test/tools.test.ts` (write result text); no dedicated new test in the diff | Avoids extra bash suffix work when neither a tail nor deadline exists; write reports bytes actually verified on disk after a bridge write | implemented |
| 2026-12-16 | v19.7.0 selective manual sync (local WIP diff; no PR locator verified locally) | Catalog compatibility cleanup: removes the `append-only-context-providers` behavior declaration, compiler/schema fields, runtime KDL entries, generated rules/models data, and `prefersAppendOnlyContext` accessor; retains the per-provider compatibility contract for `drop-unparsed-tool-calls` | Catalog/model compatibility | `packages/catalog/scripts/compat-compiler/compile-behavior.ts`, `packages/catalog/src/compat/behavior.ts`, `packages/catalog/src/compat/rules/runtime/behavior.kdl`, `packages/catalog/src/compat/rules/README.md`, `packages/catalog/src/compat/types.ts`, `packages/catalog/src/compat/rules.json`, `packages/catalog/src/models.json` | No dedicated catalog test in the local diff; generated `rules.json`/`models.json` reflect the compiler output | Catalog behavior no longer supplies an append-only provider default list; provider compat remains data-driven through KDL compilation | implemented |
| 2026-12-15 | v19.6.1 `--preset` launch flag | `--preset` is applied to runtime launch settings before model/session resolution using `applyModelPresetOverrides`; unknown/invalid names fail clearly instead of acting as a no-op; runtime only, no config persistence | Session/config compatibility | `packages/coding-agent/src/main.ts` (apply after `settingsInstance`) | `packages/coding-agent/test/cli-preset-flag.test.ts` (`applies --preset instead of silently ignoring an unknown name`) | Preserves whole-record launch semantics and explicit per-role/thinking flags; full per-session `modelPreset` redesign is separate (ADR-0148) | implemented |
| 2026-12-15 | v19.6.1 `wait.watchdog` | Opt-in `wait.watchdog` (default false) wakes a blocking wait with a still-running snapshot when caller-owned watched work is quiet for 30s or when completed caller-owned results are pending; owner-scoped, no job consumption/hiding, precedence abort/steering > completion > watchdog > idle timeout; works with `wait.idleTimeout: none` | Coordination/runtime | `packages/coding-agent/src/tools/wait.ts`, `packages/coding-agent/src/tools/settings.ts`, `packages/coding-agent/src/prompts/tools/wait.md`, `docs/tools/wait.md`, `packages/coding-agent/src/config/settings-zh.ts`, `docs/settings.md` | `packages/coding-agent/test/tools/wait.test.ts` (disabled default, quiet wake, progress reset, pending result, owner scoping, completion precedence, watchdog/idle tie, none interaction, abort precedence; 81 pass) | No wait-card presentation change; reply/parent waits keep the existing ladder and are not watchdog-armed | implemented |
| 2026-12-15 | v19.6.1 long-session fork/resume | Session storage checks expected size before staging an oversized rewrite; `SessionManager.open({ throwIfMissing: true })` reuses the revive probe only when stat and leading header id still match instead of loading twice | Session/format performance | `packages/coding-agent/src/session/session-storage.ts`, `packages/coding-agent/src/session/session-manager.ts` | `packages/coding-agent/test/session/long-session-fork-resume.test.ts` (7 pass) plus session storage/manager suites (56 pass, 1 skip) | No persisted-format or lease change; lazy prefix loading/Tern presentation excluded (ADR-0148) | implemented |
| 2026-12-15 | v19.6.0 + [#22536](https://github.com/can1357/oh-my-pi/issues/22536) | `normalizeEmptySchemas` recurses only through schema-valued positions, so an MCP tool input parameter literally named `properties` keeps its empty `properties: {}` map instead of becoming `properties: true`; `normalizeSchemaForMCP` → `toolWireSchema` → `sanitizeSchemaForOpenAIResponses` → `adaptSchemaForStrict(false)` emits a Codex-accepted schema | Provider/protocol | `packages/ai/src/utils/schema/wire.ts` (`normalizeEmptySchemas` recursion through `SCHEMA_VALUE_KEYS`/`SCHEMA_MAP_KEYS`/`SCHEMA_ARRAY_KEYS`) | `packages/ai/test/schema-wire.test.ts` (`preserves a parameter named properties and its empty property map`, nested-schema case, end-to-end MCP→Codex adaptation case). Command: `cd packages/ai && bun test test/schema-wire.test.ts` (28 pass, 0 fail) | Recurse only schema positions; instance data such as defaults/enums is not descended into. | implemented |
| 2026-12-15 | v19.6.1 + [#22812](https://github.com/can1357/oh-my-pi/pull/22812) | `/clear` reset boundaries stop exit diagnostics backward/forward scans (tail, unfinished turn, false-abort snapshot, restorable turn, exit-follows-last-message, interrupted tool results, pending tool calls, terminated bash jobs); manual retry and aborted-tail transcript builds pass `collapseCompactedHistory: true`; checkpoint/rewind rehydration reads only entries after the latest `reset_boundary` | Session/format + data-loss | `packages/coding-agent/src/session/exit-diagnostics.ts` (`lastResetBoundaryIndex` and boundary checks), `packages/coding-agent/src/session/turn-recovery.ts` (`hasAbortedToolCallTail`, `retry`), `packages/coding-agent/src/session/agent-session.ts` (`#rehydrateCheckpointRewindState`) | `packages/coding-agent/test/session-exit-diagnostics.test.ts` (pending tools/restorable turns and bash-job restore ignore pre-boundary entries; post-boundary still diagnosed); `packages/coding-agent/test/agent-session-manual-retry.test.ts` (failed turn before `/clear` neither offered nor retried); `packages/coding-agent/test/agent-session-checkpoint-rewind-branch.test.ts` (completed and active checkpoints before `/clear` are not rehydrated). Commands: `cd packages/coding-agent && bun test test/session-exit-diagnostics.test.ts` (18 pass, 0 fail), `... bun test test/agent-session-manual-retry.test.ts` (16 pass, 0 fail), `... bun test test/agent-session-checkpoint-rewind-branch.test.ts` (18 pass, 0 fail) | Upstream's follow-up dropped task step-progress cutting; Zeta does not touch `task/executor.ts` step progress. Checkpoint rehydration counts messages after the boundary so `checkpointMessageCount` matches the cleared active context. | implemented |
| 2026-12-15 | v19.6.1 + [#22735](https://github.com/can1357/oh-my-pi/issues/22735) ([PR #22737](https://github.com/can1357/oh-my-pi/pull/22737)) | A transient error whose response carried `x-should-retry: false` is finalized with `Flag.RetriesExhausted`: turn recovery skips same-model retries and goes straight to the fallback chain, or ends the turn with the provider message when no fallback exists. Usage-limit errors stay with credential rotation. | Provider/protocol + turn recovery | `packages/ai/src/error/finalize.ts` (retry-veto flag), `packages/ai/src/error/flags.ts` (flag doc) | `packages/ai/test/x-should-retry.test.ts` (finalized Anthropic/OpenAI 503s marked retries-exhausted; usage limit excluded); `packages/coding-agent/test/agent-session-retry-fallback.test.ts` (signed-thinking table row, direct fallback/no-fallback vetoed 503 cases). Commands: `cd packages/ai && bun test test/x-should-retry.test.ts` (10 pass, 0 fail); `cd packages/coding-agent && bun test test/agent-session-retry-fallback.test.ts -t "x-should-retry|vetoed|503 the transport|signed thinking"` (10 pass, 0 fail) | Header verdict read from the error or captured response headers in `AIError.finalize`, so every provider using finalize (Anthropic and OpenAI wires) gets it; no same-model replay, fallback chain still consulted. | implemented |
| 2026-12-15 | v19.6.1 + [#22744](https://github.com/can1357/oh-my-pi/issues/22744) ([PR #22746](https://github.com/can1357/oh-my-pi/pull/22746)) | Binary command output no longer becomes phantom terminal images: `TerminalGraphicsDecoder` aborts a Kitty/Sixel frame at the first byte outside printable ASCII plus tab/CR/LF, returns its introducer and buffered body as ordinary text, and resumes parsing at that byte; oversize `discard` frames keep their prior behavior. | Tool output / binary data | `packages/coding-agent/src/utils/terminal-graphics.ts` (`DroppedFrame`, `#frameIntro`, `#consumeFrame`, `#frameText`, `#resetFrame`) | `packages/coding-agent/test/utils/terminal-graphics.test.ts` (`passes binary frame junk through as text without producing images`). Command: `cd packages/coding-agent && bun test test/utils/terminal-graphics.test.ts` (13 pass, 0 fail) | The offending byte is not consumed so an introducer inside junk can still be parsed; exact intro/body bytes are preserved as text, no image attachments. | implemented |
| 2026-12-15 | v19.6.1 + [#22811](https://github.com/can1357/oh-my-pi/pull/22811) | Append-only context syncing compares each normalized message against the synced log entry directly (reference then strict `Bun.deepEquals`) instead of lossy 32-bit digests; `StablePrefix` confirms matching fingerprints with strict deep equality before reusing a snapshot; tool prefix/fingerprint keys include `deferLoading` and `native`, so changed tool definitions are resent. | Agent context / data-loss | `packages/agent/src/append-only-context.ts` (`toolKeyForPrefix`, `StablePrefix.build`, `AppendOnlyContextManager.#longestStablePrefix`, `wireToolFields`) | `packages/agent/test/append-only-context.test.ts` (32-bit collision regressions for StablePrefix tool name and synced message content; deferLoading/native rebuild case). Command: `cd packages/agent && bun test test/append-only-context.test.ts` (54 pass, 0 fail) | Kept the fingerprint string for API stability but never trusts a hash match alone; direct comparison also avoids per-message stringify/hash allocation. | implemented |
| 2026-12-12 | v19.4.7 + [#21986](https://github.com/can1357/oh-my-pi/issues/21986) | A legacy Mnemopi bank in WAL mode with no `-wal` sidecar stays recallable: the probe opens the main file with SQLite `immutable=1` instead of a read-only handle that must create sidecars (which mutates the bank or fails with `SQLITE_CANTOPEN`) | Session compatibility / data-loss | `packages/coding-agent/src/mnemopi/config.ts` (`openLegacyBankProbe`, header check, URI escape) | `packages/coding-agent/test/mnemopi-bank-derivation.test.ts` (missing sidecar admitted, no sidecars recreated, mixed/empty still excluded, uncreatable sidecars admitted) | Zeta-owned SQLite URI probe; no temp copy and no user-data write. Banks with a live WAL keep the ordinary read-only path | implemented |
| 2026-12-12 | v19.4.6 + [#21953](https://github.com/can1357/oh-my-pi/issues/21953) | `SqliteAuthCredentialStore.unlock()` and `rekey()` create or replace the OS-keyring master key without holding the SQLite write lock; a credential-key file lock serializes key creation/replacement, and rekey re-reads sealed rows inside a short write transaction so rows written while the keyring prompt was open are resealed | Provider/auth/security | `packages/ai/src/auth/sqlite-credential-store.ts` (`CredentialKeyRing`, `#withKeyLock`, `unlock`, `rekey`), `packages/ai/src/auth/credential-cipher.ts` (comments) | `packages/ai/test/auth-credential-keyring-lock.test.ts` (`unlock creates the master key without holding the database write lock`, `rekey stores the new key before taking the database write lock`) | Zeta uses an OS-backed `withFileLock` on `<agent.db>.credential-key`; the database lock is taken only for the row rewrite. A vault write followed by a failed transaction leaves the new key in the vault (same crash window as upstream); the store restores its in-process cipher to the previous one. | implemented |
| 2026-12-07 | v19.4.7 + [PR #21789](https://github.com/can1357/oh-my-pi/pull/21789) | RPC goal continuation is admitted only when no run is open, including a run paused on background jobs/subagents; a session change cannot start a second continuation into that run, and its own `agent_end` resumes the loop | Session compatibility / goal continuation | `packages/coding-agent/src/goals/continuation-controller.ts` (`RpcGoalSession.isRunActive`, idle predicate) | `packages/coding-agent/test/rpc-goal.test.ts` (`does not admit a continuation while a run is open on background work`) | Adapted upstream's held-job fixture to the controller gate; Zeta's real controller is `goals/continuation-controller.ts`, not the `rpc-goal.ts` shim. No presentation change | implemented |
| 2026-12-06 | v19.4.4 + [PR #21693](https://github.com/can1357/oh-my-pi/pull/21693) (`c34db4d5a4`) | A selective commit keeps independently staged rename targets: an existing destination is never adopted/overwritten, and the kept entry is reported in the commit notes | session/VCS fix | `crates/vcs/src/git/patch.rs` (`prepare_commit_index` already refuses an existing destination; test only) | `selective_commit_keeps_an_independently_staged_rename_target` (unique move, rename elsewhere, two sources, two destinations) | Zeta's private-index reconciliation is a different implementation from upstream's `commit_reconciled` adoption logic; it already preserves the staged target, so no source change was needed. Test proves all four shapes keep `:new.txt` at its independently staged content and report `new.txt:` | verified / regression test added |
| 2026-12-06 | v19.4.5 + [PR #21678](https://github.com/can1357/oh-my-pi/pull/21678) (`a67a29ee74`) | Eval model results carry the cell's `log()` lines after printed text under `log():`, bounded by the remaining inline budget, with an omission line when the status log or budget dropped earlier lines | eval data-loss fix | `packages/coding-agent/src/tools/eval.ts`, `packages/coding-agent/src/tools/details/eval.ts` (comment), `docs/tools/eval.md` | `test/tools/eval-display-text.test.ts` (log lines with/without print, cancelled, bounded status log, budget, phase-only) | Adapted to Zeta's multi-cell aggregate result with a separate model-output accumulator; `details.cells[].output` and metadata stay printed-text only. Python and JavaScript share the status-event path | implemented |
| 2026-12-06 | v19.4.5 + [PR #21788](https://github.com/can1357/oh-my-pi/pull/21788) (`f7d7a90fcf`) | ACP/session paths strip Windows `\\?\` and `\\?\UNC\` from the cwd before deriving session directory names, so `session/new` and resume work and prefixed/plain spellings share a bucket | session compatibility fix | `packages/coding-agent/src/session/session-paths.ts` | `test/session-paths.test.ts` (prefixed cwd equals plain; helper prefix/UNC/no-op) | Added the helper exported for tests; legacy absolute-name lookups strip too. No migration needed because the prefixed name could never be created on Windows | implemented |
| 2026-12-06 | v19.4.5 + [PR #21787](https://github.com/can1357/oh-my-pi/pull/21787) (`1ff2b3815f`) | OSC 7577 resume argv places `--restore <file>` directly after the base command, before kept launch flags, so trust rules can match `<base> --restore <pattern>` | session restore fix | `packages/coding-agent/src/utils/program-resume.ts` | `test/program-resume.test.ts` (restore now precedes `--model opus`) | `restartArgv` is unchanged for `/restart` and `/fork`; only `buildResumeArgv` reorders. Test path expectations normalized with `path.resolve` for Windows | implemented |
| 2026-12-06 | v19.4.5 + [PR #21762](https://github.com/can1357/oh-my-pi/pull/21762) (`bc72b0852b`) | A new session whose memory context reset throws now keeps answering: the reset is best-effort, a post-commit failure reconnects the agent in `finally`, and reconnects are guarded by a monotonic disconnect generation plus disposal | session data-loss fix | `packages/coding-agent/src/session/agent-session.ts` | `test/agent-session-new-session-boundary.test.ts` (failed memory reset still delivers events, post-commit failure reconnects, dispose during reset does not reattach) | Upstream's RPC fixture is replaced with direct AgentSession boundary tests; behavior covers the same three failure windows. System-prompt rebuild still surfaces a repeated failure, as upstream documents | implemented |
| 2026-12-06 | v19.4.5 + [PR #21818](https://github.com/can1357/oh-my-pi/pull/21818) (`70f32a953d`) | Non-Git isolation diffs skip unchanged text entries, so mtime-only changes do not emit a bare `diff --git` header and adjacent symlink/empty-file patches apply cleanly | isolation fix | `crates/iso/src/diff.rs` (`plain_change` already returns `Option` and compares type+bytes; tests only) | `crates/iso/src/diff.rs` tests (mtime-only keep.txt omitted; empty-file add/remove applies) | Source behavior was already present in Zeta's `plain_change`; added the upstream oracle cases and deterministic mtimes. Unix-gated test module matches the crate's existing fixtures | verified / regression tests added |
| 2026-12-06 | v19.4.4 + [PR #21728](https://github.com/can1357/oh-my-pi/pull/21728) (`fb9f2ea163`) | A parked subagent spawned under `models.offline` or with per-call model grants no longer pins its disposed session: the dispatch guard is a module-scope function taking only plain data | task memory-leak fix | `packages/coding-agent/src/task/executor.ts` | `test/task/parked-subagent-session-release.test.ts` (`models.offline dispatch guard` case) | Same function extraction as upstream, using Zeta's `assertModelSupportsEffortCeiling`/`Effort` names | implemented |
| 2026-12-06 | post-19.4.4 `#19620` (merge `4e950d001d`) | A snapcompact archive is re-rendered from its kept source in the next reader's frame shape (edge, grid, ink, repetition, detail) when the stored frames were drawn for another model; each image reader's shaped view is cached per shape/frame cap/reasoning policy, an unchanged shape sends the original, and a source no font can draw falls back to its text within the reader's window share. | Provider/auth/native + session format | `packages/snapcompact/src/snapcompact.ts` (`archiveInShape`), `packages/coding-agent/src/session/session-maintenance.ts` (`#viewInShape`, `#renderInShape`, shaped-view caches and scan key) | `packages/snapcompact/test/archive-in-shape.test.ts`; `packages/coding-agent/test/agent-session-snapcompact-reader.test.ts` (`re-renders the archive in the reader's frame shape…`) | Implemented manually from the 19.4.3+ behavior; no patch applied. The shaped view is in-memory per compaction entry, never persisted; the stored archive stays intact. | done |
| 2026-12-06 | post-19.4.4 `#21647` (closed, unmerged) + `v19.4.4` `#19620` | `snapcompact-text-archive` catalog rule: DeepSeek V4.1 Flash reads the archive's kept text (bounded by its own window share) instead of frames, on every host, while other DeepSeek lines and image readers keep frames. | Catalog/model data | `packages/catalog/src/compat/axes.ts`, `packages/catalog/src/compat/image-tokenization.ts`, `packages/catalog/src/compat/rules/classes/deepseek.kdl`, generated `rules.json`, `packages/coding-agent/src/session/session-maintenance.ts` (`archiveReader`) | `packages/catalog/test/snapcompact-text-archive.test.ts`; reader test (`gives a model ruled to read text its archive text…`) | `#21647` never merged upstream; its behavior is implemented as the documented catalog rule from the PR, not copied. Text readers reuse the existing `#viewWithoutFrames` budget path. | done |
| 2026-12-06 | `v19.4.4` `#21434` (merge `7909c0249b`) | Codex OAuth login retries the provider-registered fallback callback port 1457 after 1455 is occupied, advertising the matching redirect URI; a broker `--via` login always pins the tunnel port and disables both the registered fallback and random-port fallback; errors name every port tried. | Provider/auth | `packages/ai/src/registry/oauth/callback-server.ts`, `packages/ai/src/registry/engine/oauth-code.ts`, `packages/catalog/src/compat/types.ts`, `packages/catalog/scripts/compat-compiler/compile-auth.ts`, `packages/catalog/src/compat/rules/auth/openai-codex.kdl`, generated `rules.json`, `packages/coding-agent/src/cli/auth-broker-cli.ts` | `packages/ai/test/callback-server-port-fallback.test.ts`, `packages/ai/test/oauth-callback-port-env.test.ts`, `packages/coding-agent/test/auth-broker-login.test.ts` | Manual port; `fallback-port=1457` is static metadata, and `redirect-uri-env` overrides still get no fallback port. | done |
| 2026-12-06 | `v19.4.4` `#21428` (merge `84bec19e4d`) | A credential disable after a failed OAuth refresh is compare-and-set end to end: the remote store checks its mirrored serialized credential, the broker adds `POST /v1/credential/:id/disable-if-matches` (409 on mismatch), and a refused client re-fetches its snapshot instead of clobbering a rotated row. | Provider/auth/security | `packages/ai/src/auth-broker/{client,remote-store,server,types,wire-schemas}.ts`, `packages/ai/src/auth/{pool,sqlite-credential-store,types}.ts`, `packages/coding-agent/src/thread/services/{auth-protocol,auth-remote,auth}.ts` | `packages/ai/test/remote-auth-store.test.ts` (peer rotation under a loaded/cached broker row, matching row, old-broker fallback), `packages/ai/test/auth-broker-wire-schema-contract.test.ts` | SQLite CAS now shares `credentialDataMatches` with the remote store, so key order/spacing cannot make an unchanged row look rotated. | done |
| 2026-12-06 | `v19.4.4` `#21664` (merge `795d28de4a`) | `openai-models-list` and proxy discovery copy `supportsReasoningEffort`, `reasoningEffortMap` and `omitReasoningEffort` only from a same-provider bundled reference; LiteLLM rich rows do the same for effort support/omit while keeping the effort map as a provider-independent hint. Discovery cache namespaces are bumped. | Catalog + coding-agent discovery | `packages/coding-agent/src/config/model-discovery.ts`, `packages/coding-agent/src/config/model-registry.ts`, `packages/catalog/src/provider-models/openai-compat.ts`, `packages/catalog/src/provider-models/cache-provider-id.ts` | `packages/catalog/test/litellm-provider.test.ts`, `packages/coding-agent/test/model-discovery.test.ts`, `packages/coding-agent/test/model-registry.test.ts` | Zeta's generic OpenAI-compatible default is effort-capable; a cross-provider `false` pin no longer suppresses it, so the wire keeps `high` while a same-provider pin still suppresses. Cache versions: openai `context-v10`, proxy `context-v8`, lm-studio `context-v2`, LiteLLM `rich-v9`/`scoped-v2`. | done |
| 2026-12-06 | post-19.4.0 `#21136` (merge `ca2678bec1`) | One built-in-shell read keeps at most `EngineConfig::input_limit` (256 MiB default): `$(<file)`, `. /dev/stdin`, `read` and `mapfile` fail with a diagnostic and status 1 instead of growing until timeout/cancel; the continuation parts of one `read` and callback/count parts of `mapfile` share the bound. | Native/shell | `crates/shell/src/bash/engine.rs`, `crates/shell/src/bash/vm/probe.rs`, `crates/shell/src/bash/vm/proc.rs`, `crates/shell/src/bash/vm/builtins/{io,mapfile}.rs`, `crates/shell/src/testkit/suites/{mod,input_limit}.rs` | `crates/shell/src/testkit/suites/input_limit.rs` | Manual port adapted to Zeta's `Probe::Input`: added `span_parts` (Zeta lacked it) and the same bound/error shape; NUL squeezing remains Zeta's `LineState` behavior rather than upstream's probe flag. | done |
| 2026-12-06 | `v19.4.4` `#21691` (merge `55def2324d`) | A bash script read from standard input stops at an over-limit line without executing a pending backslash continuation or feeding an unterminated here-document; normal EOF still finishes pending commands. | Native/shell | `crates/shell/src/bash/vm/exec.rs`, `crates/shell/src/testkit/suites/input_limit.rs` | `crates/shell/src/testkit/suites/input_limit.rs` (`overlong_stdin_discards_pending_script_commands_but_eof_does_not`) | Error path truncates the script source at the parser position and clears `aux.pending`; EOF path untouched. | done |
| 2026-12-06 | post-19.4.4 `#21819` (merge `b372289cd3`) | Concurrent eval setup publishes a staged script atomically and reuses a byte-identical target when Windows refuses the second rename with `EPERM`, instead of failing or hanging one call. | Native/eval staging | `packages/coding-agent/src/eval/runner-cache.ts` (`publishStagedFile`, used by `stageRunnerScript`) | `packages/coding-agent/test/runner-cache-publish.test.ts`; `packages/coding-agent/test/runner-cache-restage.test.ts` | Zeta has no 19.4 `eval/touch-hook` module to patch; the same Windows atomic-publish race is fixed at Zeta's eval runner staging (the hook feature itself is not ported here). A mismatched existing target is refused rather than overwritten. | done |
| 2026-12-06 | post-19.4.4 `#21676` (merge `72c62af51c`) | `browser.open` refuses a tab name another agent's live tab holds, naming that agent; a subagent may reuse an ancestor's tab as-is but may not close it to reopen it; queued opens check inside the per-name queue, and a WSL/WebKit/Tern fallback only releases its own agent's stale tab. | Browser tool | `packages/coding-agent/src/tools/browser/tab-supervisor.ts` (`claimTabName`, opener fields, `sameAllowedDomains` export), `packages/coding-agent/src/tools/browser/actions.ts` (`tabOpener`, pre-checks, `matchingTab`, `replacesTab`) | `packages/coding-agent/test/tools/browser-lifecycle-leak.test.ts` (sibling refusal, ancestor reuse/replace refusal, `browser.open` refusal), `packages/coding-agent/test/tools/browser-freeze-settle.test.ts` (owner/ancestor reuse) | Manual port; ancestor identity is the live session key + transcript nesting (`sessionFileBelongsToRoot`) or `parentSessionKey`, never a registry id alone. SDK callers without owner ids keep sharing names. | done |

## Post-19.4.5 release audit — 2026-12-14

Method: read the upstream **release tag pages directly** with
`gh release view <tag> --repo can1357/oh-my-pi --json tagName,publishedAt,body`
and the package changelogs (`packages/agent`, `packages/ai`,
`packages/catalog`, `packages/coding-agent`). No upstream Git fetch, clone,
checkout, patch, or test import was used. Baseline is the last recorded Zeta
intake at **v19.4.5**; tags read were `v19.4.6` through `v19.6.0`
(`v19.4.6`, `v19.4.7`, `v19.4.8`, `v19.4.9`, `v19.4.10`, `v19.4.11`,
`v19.5.0`, `v19.5.1`, `v19.6.0`).

### Already present in Zeta, previously not recorded here

| Upstream locator | Zeta evidence | Status |
|---|---|---|
| v19.5.0/v19.5.1 `git://status`, `git://log`, `git://diff` ranges, `git://show/<rev>:<path>` | `packages/coding-agent/src/internal-urls/git-protocol.ts`; `docs/tools/read.md`; `packages/coding-agent/src/prompts/internal-urls/git.md` | implemented before this audit |
| v19.6.0 `compat.uncachedInstructions` for OpenAI Responses proxies | `packages/catalog/src/compat/axes.ts`, `packages/catalog/src/compat/resolve.ts`, `packages/ai/src/providers/openai-responses.ts` | implemented before this audit |
| v19.5.0 pending tool requirement retries without forcing unsupported tools | Zeta uses the same tool-choice/retry contract in `packages/coding-agent/src/session/agent-session.ts`; verify before claiming parity | source present; queue a focused oracle test |

### Manual intake queue (not merged upstream code)

Only self-contained provider/auth/security, session/format, data-loss, or native
fixes are eligible; TUI/TSP/prompt-product features stay out.

| Priority | Upstream locator | Behavior to implement manually | Lane | Status |
|---|---|---|---|---|
| P0 | v19.6.1 [#22735](https://github.com/can1357/oh-my-pi/issues/22735) | Transient errors marked `x-should-retry: false` skip same-model retries and proceed to fallback chain / end turn | Provider/protocol | implemented 2026-12-15 (ledger above) |
| P0 | v19.6.1 [#22744](https://github.com/can1357/oh-my-pi/issues/22744) | Binary Bash output must not produce spurious image attachments | Tool output | implemented 2026-12-15 (ledger above) |
| P0 | v19.6.1 [#22811](https://github.com/can1357/oh-my-pi/pull/22811) | Append-only context compares messages directly; resend tool definitions when `deferLoading`/`native` changes | Agent context | implemented 2026-12-15 (ledger above) |
| P0 | v19.6.0 [#22536](https://github.com/can1357/oh-my-pi/issues/22536) | An MCP tool whose input schema has a parameter named `properties` must not make Codex reject every turn; preserve the parameter and emit a schema the provider accepts | Provider/protocol | implemented 2026-12-15 (ledger above) |
| P0 | v19.6.1 [#22812](https://github.com/can1357/oh-my-pi/pull/22812) | `/clear` prevents earlier history from resurfacing during exit recovery, manual retries, or checkpoint restoration | Session/format | implemented 2026-12-15 (ledger above) |
| P1 | v19.5.1 [#22511](https://github.com/can1357/oh-my-pi/pull/22511) | A stalled/aborted stream preserves already shown assistant text and discards unfinished tool calls before recovery | Data-loss / turn recovery | queued |
| P1 | v19.6.0 [#22598](https://github.com/can1357/oh-my-pi/pull/22598) | A queued follow-up/aside failure with a non-string value must not lose the aside or mask the original error | Data-loss / queue | queued |
| P1 | v19.6.0 (release note) | Shake must not rewrite tool-call arguments with placeholders/compacted excerpts; collapse the whole exchange instead | Context/data-loss | queued |
| P1 | v19.6.0 [#22573](https://github.com/can1357/oh-my-pi/pull/22573) | Output-token fitting must inspect earlier conversation when the last response billed output but reported zero context occupancy | Context fitting | queued |
| P2 | v19.6.0 [#22717](https://github.com/can1357/oh-my-pi/pull/22717), [#22582](https://github.com/can1357/oh-my-pi/pull/22582) | Side requests (prediction/title/recap) carry the parent conversation's session id for prompt-cache routing | Provider cache | queued |
| P2 | v19.6.0 [#22555](https://github.com/can1357/oh-my-pi/pull/22555) | Persisted bash results must not retain arguments of programs the command started (secrets in `argv`) | Privacy/data-loss | queued |
| P2 | v19.5.0 [#22426](https://github.com/can1357/oh-my-pi/pull/22426), post-19.6 ACP rule reload | ACP plan-mode resume restores model/effort; `session/new/load/fork` re-read rule/context files | ACP/session compatibility | queued |
| P2 | v19.6.0 [#22661](https://github.com/can1357/oh-my-pi/pull/22661) | Windows git-marketplace add/update retries transient `EPERM` while AV scans the clone | Update/native (Windows second) | queued |
| Deferred | v19.6.0 `ThinkingLevel.Persistent` / `/effort persistent` | Long-running reasoning and renewable task deadline | Product/provider feature | needs owner scope |
| Not intake | v19.5.0/v19.6.0 Tern cards, `/precise`, `/handoff --local`, usage lines, sloppy edit, imports, `@int:` rename, `/tan` | Presentation/prompt/product surface | Forbidden by ADR-0108/0115 | excluded |

### Notable audit backlog (not implemented)

These are release-note findings that are not yet a 1.5.29 intake. They are
recorded so the next batch starts from a concrete queue instead of re-reading
the tags.

| Upstream tag | Behavior | Decision |
|---|---|---|
| v19.4.6 [#21885](https://github.com/can1357/oh-my-pi/issues/21885) | A failed Anthropic server-side compaction must advance to the next method after the first failure, not replay the failure | candidate; validate against Zeta's compaction order |
| v19.4.7 [#22025](https://github.com/can1357/oh-my-pi/pull/22025) | OpenAI remote compaction should reuse the normal turn's prompt cache and cleaned history | provider/cache candidate |
| v19.4.8 [#22050](https://github.com/can1357/oh-my-pi/pull/22050) | Background-job completions and queued follow-ups must not be lost when the agent is stopping | data-loss candidate |
| v19.4.9 (release note) | `onProviderRetry` / `stallSignal` make provider retries and stalls observable and cancellable | provider reliability candidate |
| v19.4.10 [#22349](https://github.com/can1357/oh-my-pi/pull/22349) | An oversized gateway `400` must be treated as context overflow and compacted, not retried forever | context/provider candidate |
| v19.4.11 [#22420](https://github.com/can1357/oh-my-pi/pull/22420) | Update/auto-update install only signed build manifests and never downgrade with `--force` | supply-chain candidate; compare Zeta's update provenance first |
| v19.4.11 [#22389](https://github.com/can1357/oh-my-pi/pull/22389) | Project `disabledExtensions` adds to global and `enabledExtensions` can re-enable; SDK gets an effective read-only list | session/config compatibility candidate |
| v19.5.0/v19.5.1 | Idle compaction, prompt-cache refresh axis, CoralBricks provider, `--output-schema`, `wait` watchdog | product/provider features; not 1.5.29 |
| v19.6.0 | Tern cards/usage/precise/sloppy edits, persistent thinking, git-show UX, imports | presentation/product; excluded from intake |

### Queue policy

1. Implement one row at a time on `fix/omp-<topic>` from `main`; add a Zeta test
   that would fail without the behavior.
2. Record the tag/PR locator and the Zeta test command/result above before
   landing.
3. Do not put these upstream items into 1.5.29. 1.5.29 is the hosted-session
   correctness patch; this queue targets 1.5.30/1.6.0 unless the owner reopens a
   specific item.
4. Re-check the tag body on the release page after implementation; an upstream
   release note is a locator, never a patch source.

## TSP gap table (implemented from the SDK contract, not merged)

| Field / feature | Contract source | Status |
|---|---|---|
| `attachment` props (`name`, `variant`, `ext`, `blob`, `state`, `progress`, `removable`, `actions`, `href`/`path`) | SDK | planned, first |
| `actions.swipe` + `action` event | SDK (`Actions.swipe`) | planned |
| picker `TspPickerMark.blob`, `flow: up`, `completion`, `preview: aside` | SDK | planned |
| `interrupted`, `tool`, `TspToolProps.at`/`access`, `TspAgentProps.open`/`reveal` | SDK | planned |
| `scatter` chart, `TspSpan.status` | SDK | product decision pending |

## Intake issues (created 2026-12-06)

- [#346](https://github.com/Linxira-OS/linxira-zeta/issues/346) SDK input transport hardening
- [#347](https://github.com/Linxira-OS/linxira-zeta/issues/347) four-language `window`/`range`
- [#348](https://github.com/Linxira-OS/linxira-zeta/issues/348) Go SDK ConPTY/chunk/blob
- [#349](https://github.com/Linxira-OS/linxira-zeta/issues/349) repository-only SDK consumption
- [#350](https://github.com/Linxira-OS/linxira-zeta/issues/350) Go backend renderer env
- [#351](https://github.com/Linxira-OS/linxira-zeta/issues/351) host-SDK contract in CI
- [#352](https://github.com/Linxira-OS/linxira-zeta/issues/352) scoped stylesheets / `el` host semantics (frozen frontend)
- [#353](https://github.com/Linxira-OS/linxira-zeta/issues/353) manual 19.4 data-loss/session intake
- [#354](https://github.com/Linxira-OS/linxira-zeta/issues/354) manual 19.4 provider/auth/native intake
- [#355](https://github.com/Linxira-OS/linxira-zeta/issues/355) `/cd` must switch workspace/session, not move the transcript

## Post-19.3 audit — 2026-12-07

Method: read-only source/changelog comparison. The exact baseline is
`temp/omp-19.3/` (OMP v19.3.0); the post-freeze references are
`temp/omp-v19.4.0.md` … `temp/omp-v19.4.5.md`, `temp/omp-19.4-notes.md`,
`temp/pr22033.diff`, and the v19.4.7 `#21789` row above. `temp/headfmt` is
**not** a post-19.3 upstream snapshot (it is Zeta-branded v18.22/19.2), so it
was not used as the post-freeze source. v19.4.6–v19.4.8 release notes were read
on 2026-12-07; package-level changelog text for 19.4.6/7 remains partial. This
audit ran source/test inspection only.

### Implemented in Zeta but not recorded above

These are present in Zeta source/tests; their absence from the ledger is a
provenance-recording gap, not a missing behavior.

| Upstream locator | Zeta evidence | Status |
|---|---|---|
| v19.4.0 `#20993` | `packages/agent/src/compaction/{entries,compaction}.ts`; `compact-reset-boundary.test.ts` — pre-`/clear` turns do not resurrect | implemented |
| v19.4.0 `#20342` | `agent-session-remote-compaction-switch.test.ts`; `session-context.ts` / `session-maintenance.ts` replay history behind the opaque payload | implemented |
| v19.4.0 `#20602` | `sqlite-credential-store.ts` `credentialDataMatches`; `remote-auth-store.test.ts` CAS/self-lease case | implemented |
| v19.4.0 `#21056`/`#21062` | `utils/program-resume-token.ts`, `cli.ts`; `program-resume.test.ts` OSC7577 token capture/scrub | implemented |
| v19.4.0 `#18709` | `tools/bash.ts` `redactPersistedShellTrace`; `bash-failure-result.test.ts` | implemented (test coverage thin) |
| v19.4.0 `#20410` / v19.4.4 `#21437` | `modes/rpc/rpc-frame.ts`, `rpc-input.ts`, `rpc-output.ts`; malformed-input/output tests | implemented |
| v19.4.4 `#21689` | `packages/ai/src/error/flags.ts` `EPROTO`/TLS transient classification | implemented (source only) |
| v19.4.3 `#21053`/`#21699` | `mcp-host/upstream-http.test.ts` handshake fallback and id-less legacy stream | implemented |
| v19.4.2 `#21130` | `mcp/client.ts`, `manager.ts`; `mcp-resource-templates-missing.test.ts` | implemented |
| v19.4.2 `#21518` | `task/output-manager.ts`; `task/output-manager.test.ts` reserved ids/device names | implemented |
| v19.4.5 `#21839`, v19.4.0 `#20619` | `auth/blocks.ts`, `auth/usage-cache.ts`, `auth/resets.ts`; `auth-storage-claude-reset.test.ts` | implemented |
| v19.4.2 `#21361` | `debug/report-bundle.ts`; `report-bundle-artifact-cache.test.ts` | implemented |
| v19.4.0 `#20740` | `session-manager.ts` `#adoptForeignEntries`; `session-manager-atomic-rewrite-race.test.ts` | implemented |
| v19.4.0 `#16144` | `packages/utils/src/sqlite.ts` salvage; `utils/test/sqlite.test.ts` | implemented |
| v19.4.0 `#21127` | `utils/dirs.ts`, `session/session-paths.ts`; 8.3-specific case absent | implemented (test gap) |
| v19.4.1 `#16084` | `packages/ai/src/auth/usage.ts` probes the key inference sends | implemented |
| v19.4.0 `#17968` | `sqlite-credential-store.ts` busy handler before DDL, `BEGIN IMMEDIATE`; still `CREATE TABLE IF NOT EXISTS` on open | implemented (partial) |
| v19.4.0 `#19236` | `auth-broker/remote-store.ts` retry/backoff/long-poll; startup with no cache still fail-closed | implemented (startup caveat) |
| v19.4.1 `#21184` | `utils/retry-after.ts` `Date.parse`; asctime-without-zone untested | partial |
| v19.4.0 `#20906` | Zeta's `session/messages.ts` replaces missing images in the replay view, not the journal. `agent-session-resume.test.ts` resumes a persisted turn and retains the readable image; `session-messages.test.ts` exercises tool and native replay. | implemented |
| v19.4.0 `#21119` | Zeta edits the locked YAML source and verifies the result with Bun before saving. `settings-noop-saves.test.ts` covers comments, CRLF, disjoint external edits, project model roles and an unsafe anchor edit that leaves the file untouched. See [ADR-0118](adr/0118-preserve-settings-yaml-comments.md). | implemented |
| v19.4.0 `#21004`/`#20999` | Snapcompact admits ASCII first, then the most frequent remaining characters, and caps `?` substitution at 5% of visible glyphs; over budget the archive stays text. Only frame pixels receive `?`; the persisted source keeps every character. `snapcompact.test.ts` covers one-glyph replacement, the 5% rejection, source preservation, and over-budget text fallback. | implemented |

### Missing / unverified in allowed lanes

| Priority | Upstream locator | Behavior | Zeta gap | Status |
|---|---|---|---|---|
| **P1** | v19.4.0 `#20617` | Replayed Responses history drops output-only `created_by` | `packages/ai/src/utils.ts` sanitizer deletes internal metadata/id but not `created_by` | **MISSING** |
| **P1** | v19.4.0 `#20815` | `auth-gateway` passes structured `response_format` or rejects with 400 | `auth-gateway/server.ts` logs and drops `responseFormat` | **MISSING** |
| **P1** | v19.4.2 `#21268` | Sessions without an agent id must not see other agents' evicted jobs | `getEvictedJob(s)` treats undefined owner as unrestricted. The `proc://` and `wait` callers can pass an absent ID. Verify which records are reachable across sessions. | **UNVERIFIED** |
| **P1** | v19.4.3 `#18250` | Native output stream stopping early reports `outputIncomplete` + notice | No `outputIncomplete` field in shell/native/TS paths | **UNVERIFIED** |
| **P2** | v19.4.7 `#22033` | ACP `session/list` hides never-prompted stubs and `close` drops them | `isEmptySession` and `dropOnCloseIfEmpty` exist outside the ACP list/close flow | **MISSING** |
| **P2** | v19.4.0 `#21102` | Check publish freshness before staging a large temp transcript | `session-storage.ts` always stages before the in-lock size check | **MISSING / PARTIAL** |
| **P2** | v19.4.2 `#21366` | Switching a snapcompacted session to a text-only model preserves recent instructions | text archive path exists; no switch-preservation test | **UNVERIFIED** |
| **P2** | v19.4.4 `#21739` | Restored subagent `yield` reaches parent once | restore registers under the same id; no dedupe coverage found | **UNVERIFIED** |
| **P2** | v19.4.4 `#21806` | Advisor-restarted kept-alive subagent delivers its revised result | no dedicated test found | **UNVERIFIED** |
| **P2** | v19.4.4 `#21748` | Bash children do not inherit restart-supervisor IPC (`NODE_CHANNEL_FD`) | no env scrub found | **UNVERIFIED** |
| **P2** | v19.4.2 `#21257` | `/restart` and OSC 7577 use the active cwd, not startup `--cwd` | `restartArgv` keeps `--cwd`; OSC sends cwd separately | **UNVERIFIED** |
| **N/A** | v19.4.x `#21756`/`#21656`/`#21332` | Claude Code diagnostics / thinking probes / Kiro effort | 19.4-only features absent from the 19.3 runtime | **N/A** |

### Genuinely worth watching

1. **`#20906` blob placeholders** — implemented in the replay view; verify packaged session recovery separately.
2. **`#21119` YAML comment preservation** — implemented for settings saves; unsupported source edits fail without rewriting the file.
3. **`#20617` Responses replay metadata** — recurring Azure/Codex replay-rejection class.
4. **`#21268` evicted-job ownership** — check `proc://` and `wait` in two test sessions.
5. **`#22033` ACP empty-session lifecycle** — close a never-prompted session and verify it disappears from the list while prompted sessions remain.
6. **`#17968` SQLite schema under contention** — Zeta mitigates the lock but still runs DDL on open.
7. **`#19236` auth-broker recovery** — startup without cache remains fail-closed.
8. **Subsequent release notes** — v19.4.6–v19.4.8 are now covered; re-read the
   next tag before the following intake pass.

No upstream fetch, merge, cherry-pick, apply, or file copy was performed.

## 19.4.6–19.4.8 intake — 2026-12-07

Release references read from the GitHub release pages:

- v19.4.6 — `e8c0917` (2026-12-06)
- v19.4.7 — `b9b6b55` (2026-12-06)
- v19.4.8 — `72d16a4` (2026-12-07)

Only allowed lanes are considered. Presentation-only fixes (Tern composer,
What's New, row labels, terminal frames, resume key labels) and 19.4-only
features (thinking probes, Claude Code diagnostics, Kiro effort) are excluded.

### Already present, needs test evidence

| Locator | Zeta evidence | Status |
|---|---|---|
| v19.4.8 `#21804` | `session/session-db-purge.ts`, `session-storage.test.ts`, `session-delete-purge-order.test.ts` | present; verify partial-failure ordering |
| v19.4.8 `#21619` | `session/codex-session-store.ts` preserves imported `openaiRemoteCompaction` state and compaction/switch tests cover regular cases | Large encrypted payload save/reload in a Zeta session remains unverified. |
| v19.4.8 `#21770`/`#21801` | `modes/rpc/rpc-mode.ts`, `rpc-client.ts` `promptResult`/`session_settled` | present; verify every prompt gets its own result on abort/queue removal |
| v19.4.7 `#22005` | `task/speculative-launch.ts` aborts invalid, changed or unadopted launches | Exercise the parked-child case from `#22001`. |
| v19.4.7 `#21939` | `config/inline-tool-descriptors-mode.ts`, `system-prompt.ts` (`{{toolInventory}}`) | Verify custom prompts without inventory keep wire descriptors. |

### Missing / unverified — P0

| Locator | Behavior | Zeta gap |
|---|---|---|
| v19.4.8 `#21837` | One invalid `models.yml` entry must be reported/skipped without discarding valid providers/keys/headers | validation currently surfaces warnings; the whole-file discard path needs proof or a fix |
| v19.4.8 `#22018` | Multiple `conflict://` writes in one message must preserve all resolutions; no-op resolves error | conflict tool has bulk/per-id resolution but no same-message ordering guarantee |
| v19.4.8 `#21685` | A subagent's final `yield` must not cancel writes/other tool calls earlier in the same message | `task/executor.ts` has terminal-yield turn-stop; same-message cancellation is unverified |
| v19.4.7 `#22001`/`#22005` | A discarded speculative launch leaves no parked child | Abort path exists. Exercise a batch with a child that parked before the finished call dropped it. |

Earlier findings `#20906`, `#21119` and `#21268` remain in the post-19.3 table above.

### Missing / unverified — P1/P2

| Priority | Locator | Behavior | Zeta gap |
|---|---|---|---|
| P1 | v19.4.6 `#21933`, v19.4.8 `#21936` | `compat.signingEndpoint` must not send another model's unsigned thinking; Claude↔Cursor switch drops unsigned reasoning | `signingEndpoint` logic exists; cross-wire/unsigned cases unverified |
| P1 | v19.4.7 `#21930` | pi-native gateway keeps gateway-listed models after restart from cache | model-registry has pi-native roster/cache; cold-cache path unverified |
| P1 | v19.4.6 `#21885` | Failed Anthropic server-side compaction advances to the next method after one failure | method-order/retry exists; remote failure replay unverified |
| P1 | v19.4.8 `#22023` | Codex quota/provider failure during background compaction triggers retry/fallback | background handoff failure path unverified |
| P1 | v19.4.8 `#21811` | Failed session switch/reload keeps the active session lease | `sessionClaimed` exists; takeover path unverified |
| P2 | v19.4.8 `#21793` | Tool-gating changes that keep the active tool set must not invalidate prompt cache | prompt signature/cache key unverified |
| P2 | v19.4.8 `#22062` | JSON/RPC/ACP escape U+0085/U+2028/U+2029 in tool output | partial escaping exists; all three surfaces unverified |
| P2 | v19.4.7 `#21926` | Eval compaction must not rewrite the whole session file to correct token count | eval-state note path unverified |
| P2 | v19.4.8 `#21323` | `edit` over 4 MB must skip syntax checks/context instead of stalling | edit tool threshold unverified |
| P2 | v19.4.8 `#22013`/`#22014`/`#22012` | Tool cards, bash results and edit sessions must release on transcript disposal | memory-retention path unverified |
| P2 | v19.4.8 shell/native group | `pgrep -f` empty cmdline, `read -t` regular file, `BASH_FUNC` both spellings, Windows `rm` read-only, gVisor children, shell output/named-pipe retention, worktree clear | `crates/shell`/`crates/natives`; self-contained but lower user impact |

### Parallel intake slices

| Wave | Slice | Files / ownership | Items |
|---|---|---|---|
| 1 | **Auth/provider** | `packages/ai/src/auth/**`, `providers/anthropic*`, catalog and model registry as assigned | `#21953`, `#21933`/`#21936`, `#21930` |
| 1 | **Session persistence** | `session/{blob-store,session-loader,session-db-purge}`, `utils/yaml-config`, `config/settings`, `mnemopi/config` | `#20906`, `#21119`, `#21804`, `#21986` |
| 1 | **Task/subagent** | `task/**`, `async/job-manager`, `session/agent-session` job owner seams | `#21685`, `#22001`/`#22005`, `#21268`, `#21945`/`#21946`/`#21947` |
| 1 | **Config/tools/ACP** | `config/model-*`, `tools/conflict-detect`, `modes/acp` | `#21837`, `#22018`, `#22033` |
| 2 | **Compaction** | `agent/src/compaction/**`, `session-maintenance.ts`, `model-registry.ts` | `#21885`, `#22023`, `#21926`, `#21939` |
| 2 | **RPC/JSON/memory** | `modes/rpc/**`, `utils/json*`, `session/**` disposal seams | `#21770`/`#21801` verify, `#22062`, `#22013`/`#22014`/`#22012`, `#21323` |
| 2 | **Shell/native** | `crates/shell/**`, `crates/natives/**` | shell/native group above |

Candidate waves have four slices and three slices respectively. Assign shared
files (`session-maintenance.ts`, `agent-session.ts`, `model-registry.ts`) to
one owner per wave. The main integrator schedules isolated Zeta worktrees and
reviews their Zeta tests before integration.

## Freeze record

- Baseline line: upstream **19.3.0** (`828ffec8b1250c7da95df78d6ce27857ae9a8df7`), merged into
  `main` as `a6548c0891`; `git merge-base --is-ancestor v19.3.0 HEAD` passes.
- Final merge tag: **v19.3.0**, decided by the owner on 2026-12-02. No later tag is merged.
- `v19.4.0` (`b28a3d938d`) and `v19.4.1` (`4d358eb90b`) were fetched for inspection
  only. Their TSP changes touch only forbidden lanes; their non-TSP fixes (per-model
  rate limiting, retry-after parsing, shell/builtins) are reference material for
  manual Zeta implementations, never tag or PR applications.
- The earlier 19.2.x freeze (`v19.2.1` available, `v19.2.2` pending) is superseded.

## Rich Markdown, multimodal presentation, and default-off present (2026-12-19)

Read-only reference: OMP release notes v19.6.1–v19.8.2 describe rich reply
rendering (callouts/GitHub alerts, details, tabs, columns, cards, timeline,
stats, trees, inference badges, clickable `file:line`, diff highlighting,
inline SVG, charts/SVG colors, gallery preview) as presentation/Markdown
dialect behavior, not a default-off tool. No upstream source, tests, patches,
or commits were imported.

Zeta manual implementation (ADR-0170, Zeta-owned files only):

- TSP `markdown.tsx`/`renderer.css`: safe Rich Markdown block parser/renderer
  (callouts/alerts, details, tabs, columns, cards, timeline/steps, stats,
  tree/diff fences, inference badge, clickable `file:line`, sanitized inline
  SVG, image/media elements) with tolerant streaming parsing.
- TUI/surfaces: `packages/tui/src/text/markdown/rich.ts` degrades the same
  source to ordinary Markdown; TSP markdown, TUI rich, IM/ACP full-reply paths
  use it. Inline SVG is omitted from non-TSP surfaces rather than emitted raw.
- Multimodal attachments continue through TSP `image`/`media`/`attachment`
  nodes and existing blob/annotator roundtrip; present artifacts carry
  `details.card` metadata and are written under the session `local://` root.
- `present` tool is default-off (`present.enabled=false`), validates offline
  HTML (no script/frames/external resources/non-anchor links), injects CSP,
  enforces basename path containment, and writes atomically.

Evidence: `terminal/frontend/app/view/term/tsp/markdown.test.tsx` (24 pass),
`packages/tui/test/markdown/rich.test.ts` (3 pass),
`packages/coding-agent/test/present-tool.test.ts` + builtin-defaults (7 pass).
