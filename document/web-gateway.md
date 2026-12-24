# Web Runtime Gateway (`zeta serve` → web-ui)

> **Status (2026-12-13).** `web-ui/`, Work Studio and the Electron desktop are
> retired. References below to `web-ui`, Next rewrites or `spawnWebUi` are
> historical migration notes; the current browser surface is the scoped
> Team/Rooms/IM/Models/Board fallback bundle served from `dist/zeta-pages`.


> 背景与决策记录见 `roadmap.md` 「Web workbench foundation and desktop handoff」。
> 用户已确认（2026-08）：web-ui (Node/Next) 无法 in-process 加载 Bun-only 的
> `@linxiraos/zeta`（node_modules 内为 `.ts` 源码 + `bun:sqlite`/`Bun.*`，
> Node 报 `ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`），
> 采用 **Runtime Gateway** 边界。

## 架构

```
Browser ── :43141 (Bun.serve, ZetaServer)
             ├─ /api/*          → Web Gateway（同进程内 Bun 处理器，不走 Next）
             ├─ /api/stats/*    → Stats Dashboard (:43147)
             └─ 其余             → Next.js Web UI（内部随机端口）

开发模式：next dev / next start 直连时，next.config `beforeFiles` rewrites
把 /api/* 转发到 Gateway；目标来自 `ZETA_WEB_GATEWAY_URL`（未设置时回退
`ZETA_WEB_GATEWAY_PORT`，再回退默认 43143）。注意 Next 在**加载配置时**求值
rewrites（`next start` 用构建产物里的 routes-manifest），因此该目标必须在
web-ui 构建（或 dev server 启动）时就已知：`zeta serve` 不依赖它——网关所属的
`/api/*` 由统一监听器在**进程内**分派（`classifyRequest`，含 `/api/tracking`），
而 Next 自己实现的网关路径（`/api/git/{branches,checkout,branch}`）用**请求期
代理**（`app/api/git/*` 经 `resolveGatewayUrl()`）跟随 `--gateway-port`。
```

- Gateway 是 Bun 进程内 `Bun.serve`（由 `zeta serve` 启动，desktop 同源），
  端口环境变量 `ZETA_WEB_GATEWAY_PORT`（默认 43143），仅监听 127.0.0.1。
  `zeta serve` 按 `--gateway-port` 启动它，并把解析出的 origin 作为
  `ZETA_WEB_GATEWAY_URL` 注入 web-ui 子进程（`spawnWebUi`），供 Next 侧代理/
  请求期代理解析目标。
- web-ui 进程内 **不再 value-import 任何 `@linxiraos/*`**（类型 import 亦禁止，
  Node 解析不了其类型入口；DTO 类型全部本地定义，以网关 JSON 契约为准）。
- 运行时状态（AgentSession 注册表、start 锁、登录回调）从 web-ui 的
  `globalThis.__pi*` 迁到网关模块级（Bun 无热重载，模块级状态即正确）。
- 网关未启动时，Next rewrites 会返回 502；UI 需可感知（后续加降级横幅，
  本期只保证不崩溃）。

## 路由归属

| 路径 | 归属 | 状态 |
| --- | --- | --- |
| `api/sessions`、`api/sessions/[id]`、`[id]/context`、`[id]/state`、`[id]/entries/[entryId]/thinking`、`[id]/export`、`[id]/artifacts`、`[id]/artifacts/[name]`（GET/PUT/**DELETE**） | Gateway | W1 ✅；`[id]/artifacts` 另带 `artifactId`/`kind`/`mimeType`/`bytes`/`createdAt`/`sha256` 与 `kind`/`limit`/`cursor` 分页（pages host 契约要求），`DELETE` 走同一 realpath 包含校验 |
| `api/agent/new`、`api/agent/[id]`、`[id]/events`、`api/agent/running/events` | Gateway（rpc-manager 迁移） | W2 ✅ |
| `api/agent/[id]/memory`、`[id]/memory/search`、`[id]/memory/items/[memId]` | Gateway（`MemoryRuntimeContext` + 会话级 `MnemopiSessionState`） | W5 ✅（**只读**：列表 / 搜索 / 单条；`PATCH` item 与 `POST /memory` 已占位但返回 501） |
| `api/agent/[id]/bash-output` | Gateway | W2 不实现（运行时会话无 `pi-bash-*.log` 临时文件，bash 全量输出走 session artifact；`role === "bashExecution"` 消息在运行时会话文件中不存在，web-ui 永远不会为此构建链接 → 保持 404） |
| `api/extension-ui/response` | Gateway（新增，非迁移） | ✅ 无会话应答通道：`{id, value?｜confirmed?｜cancelled?｜timedOut?｜answers?｜decision?}` → 按 `uiRequestOwners` 转发到拥有该对话框的会话。仅 `POST`（其余 405）；未知 id 404；`answers` 非数组 / `decision` 非字符串 400。见下方「Ask 通道」 |
| `api/agent/[id]/context` | Gateway（新增，非迁移） | ✅ 上下文统计面板数据源：窗口占用 + 分类占用 + 压缩阈值 + 会话累计 token/调用计数（`context-usage.ts`）。**仅活会话**：未运行时回 `{ running: false }`（同 `GET /api/agent/<id>`），仅 `GET`（其余 405） |
| `api/agent/[id]/subagents`、`[id]/subagents/events`（SSE）、`[id]/subagents/[subId]/transcript`、`[id]/subagents/[subId]/output` | Gateway（新增，非迁移） | ✅ 子代理名册读面（`subagents.ts`）：快照 / 增量 SSE / 字节分页转写 / 已发布输出。仅 `GET`（其余 405）；本节下方「子代理名册」给出 DTO 与词表映射。动作面（`cancel`/`steer`）**未实现**，见该节末尾 |
| `api/agents` | Gateway（新增，非迁移） | ✅ Web pages 团队图的活主代理事实（`team.ts`）：仅 `GET`（其余 405），只返回 `AgentRegistry` 的根 ref（`kind:"main"`、无 `parentId`）。子代理仍走上面的名册路由；`cwd` 只在内进程 hop 中使用，pages host 契约把它哈希成 `WorkspaceId`，绝不返回路径。见下方「团队图事实」 |
| `api/auth/*`（5 条）、`api/models`、`api/models-config`、`models-config/test` | Gateway（AuthStorage/ModelRegistry） | W3 ✅ |
| `api/skills/*`（5 条）、`api/plugins` | Gateway（`DefaultResourceLoader`/`DefaultPackageManager`） | W4 ✅ |
| `api/channels/status` | Gateway（`im-instances.ts`） | ✅ 实例状态：`{instances:[{id,platform,label,enabled,configured,running,state,detail,lastError,agentProfileId,agentProfileLabel,targetDisplay,targetAvailable,targetReason?,qrPending?,boundPeers}],runtime}`；响应掩码密钥。 |
| `api/channels/instances`（GET/PUT）、`instances/[id]/{validate,enable,disable}`、`instances/[id]/wechat/{qrcode,reconnect,unbind}` | Gateway（`im-instances.ts`） | ✅ 实例 CRUD 与分实例动作；`PUT` 校验全数组并重启运行时；`GET qrcode`、其余 `POST`；密钥 `••••`/省略保留、`null` 清除、值替换。 |
| `api/channels/send` | Gateway（`web-gateway/channels.ts`） | ✅ **IM 写入口**：`{instanceId,to,text}`；200 回执 / 400 未配对 / 404 实例未知或未运行 / 500 平台拒绝；仅 `POST`。 |
| `api/im/agents`（GET/PUT）、`api/im/bindings`（GET/PUT）、`api/im/conversations`（GET）、`api/im/conversations/attach`（POST）、`api/im/commands`（GET） | Gateway（`im-instances.ts`） | ✅ Agent Profile（persona/model/location/工具白名单/记忆）与绑定（instance+chat+profile+target+conversation+answer/mention/observe）；conversations 按名称汇总 registry + 现有 TUI/Web 会话，attach 只登记原文件与 `nativeSessionId`（无复制/无转写写入）；commands 返回当前绑定/会话/模型/语音/示例。 |
| `api/board`、`api/board/[id]`、`[id]/move`、`[id]/handoff` | Gateway（新增，非迁移；`web-gateway/board.ts`） | ✅ 用户看板 CRUD：卡片 = `<cwd>/.zeta/board/<id>.md`，列表/单读/创建/更新/移动/删除 + `handoff` 返回 brief（**不代起会话**）；`assign: true` 记 `assignee: agent`。非法 id/字段/日期 400、缺卡 404、文件存在但无法解析 422 `{error:"not a card",reason}`；见 `docs/board.md` |
| `api/tracking`、`api/tracking/events`（SSE） | Gateway（`tracking.ts`） | ✅ `zeta serve` 进程内分派（`classifyRequest`，不依赖 Next rewrite）；dev/standalone 经 Next rewrite |
| `api/fs/directories`（GET/POST）、`api/files/[…path]`（GET/POST）、`api/cwd/{browse,validate}`、`api/default-cwd`、`api/file-index` | Gateway（`web-gateway/{cwd,files,file-index}.ts`，从 Next 迁移） | ✅ 文件树 / 编辑器读写 / 元数据 / 图片·音频·文档流 / DOCX 预览 / SSE 监听 / 上传 / 目录选择器 / @ 索引。JSON 与旧 Next 路由逐字段一致；路径按 allowed roots 双重校验（`realpath` 防符号链接逃逸），越界 403、文本超 256 KiB 与上传超限 413、重名文件夹/上传冲突 409 |
| `api/git/*`（读面 + 写面） | Gateway（`web-gateway/{git,git-reads,git-actions}.ts`，全部经 pi-vcs addon；Next `app/api/git/*` 仅做请求期代理） | ✅ 写面：`branches`/`checkout`/`branch`/`stage`/`unstage`/`commit`/`push`/`fetch`/`pull`；读面新增：`status`、`diff`（单文件或单 commit）、`remotes`、`show`、`worktrees`、`log`（默认 50、最大 500）。非仓库 404、未知 commit 404、越界路径 400、补丁超 512 KiB 413；`branches` 增带 `headOid`/`upstream`/`ahead`/`behind`，`log` 增带 `parents`/`authorName`/`authorDate`/`refs` |
| `api/home`、`api/worktrees`（Next 的创建/删除面） | **留在 Next**（纯 Node，无 runtime import） | — |
| `api/settings/values?path=…` | Gateway（新增，非迁移；`web-gateway/settings.ts`） | ✅ 读任意**已注册**设置的当前值（`ui` 元数据可有可无），未知路径答 `null`。`GET /api/settings` 仍是「面板文档」（只列可渲染的行），组合状态的调用方用这条 |
| `api/settings`（PUT） | Gateway | ✅ 写入放宽为「已注册即可」：`ui` 只决定面板是否列出，不再决定能否写（模型供应商顺序 / 启用集合本来就没有 `ui`）。未知路径仍 400 |
| `api/skills/reveal` | Gateway（新增，非迁移） | ✅ 在系统文件管理器里打开**一个**技能目录：`{cwd, name, scope?}` 或 `{cwd, root:true, scope?}`。目录由服务端用 `GET /api/skills` 的同一扫描解析，客户端从不传路径；扫描里找不到 404，落在项目/agent 根之外 403 |
| `health`、`api/v1/*` | Gateway（`pages-host/`，新增） | ✅ 兜底页面 host 契约：`/health`、`pair`、`session/revoke`、`bootstrap`、`query`、`command`、`events`（WS）。`zeta serve` 主监听器与网关监听器都挂载它（`vite dev` 的 `/api` 代理因此可用）。与 `/api/*` 同一道远程访问门：只有 **socket 为 loopback 且无代理转发头**（`forwarded`、`x-forwarded-*`、`x-real-ip` 等）的对等方才免 `remote.token`；反向代理/隧道下 `remote.token` 必需，失败尝试共用限流器。配对码 + `pages_session` cookie + `X-Pages-CSRF`（兼容旧名）；配错码与错 token 一样计入限流（超限 429）。隐式 loopback 配对只在未配置 `remote.token`/`remote.publicUrl` 的纯本地安装生效。能力清单由已注册操作生成，未实现的面在渲染器里不可达 |

## 会话转写分页（`GET api/sessions/:id` 的窗口）

渲染器只挂载**当前**对话，但每次打开/切换都会读整份转写。该路由现在接受窗口参数，
让「一页」真的是一页：

| 参数 | 值 | 说明 |
| --- | --- | --- |
| `window` | `tail` 或非负整数 | `tail` = 最新一窗；整数 = 以 `messages[]` 该下标为右边界（不含）向前取 |
| `limit` | 1–100，默认 50 | 窗口最多多少条消息 |
| `origin` | 上一页 `page.origin` | 校验用：窗口左边界那条消息的 `entryId`；对不上答 409 `cursor-stale` |
| `deferThinking` / `deferMedia` | 既有 | 不变 |

带 `window` 或 `limit` 时：

- 响应不含 `tree`（分支视图走 `[id]/state`），`context.messages`/`entryIds` 只含窗口；
- 新增 `page`：`{ origin, transcriptRevision, total, windowStart, windowEnd, hasMoreBefore, timestamps }`，
  其中 `timestamps` 只覆盖窗口内条目（宿主不再需要整棵树补 `createdAt`）；
- 序列化后超过 768 KiB 时从最旧一端继续裁剪，`windowStart/windowEnd` 是权威边界；
- `origin` 用「边界条目的 id」而非文件 mtime：**追加不使游标失效**（前缀下标不变），
  压缩/切分支会让边界指向别的消息，此时 409。

不带这两个参数时响应与之前一致（整份 context + tree），旧客户端不受影响。
实测（8.3 MB / 2,000 条消息的会话，冷缓存）：整份 202 ms / 8.3 MB → 窗口 40 ms / 214 KB。

宿主侧：`session.transcript.read` / `readPage` / `conversation.open` 都走窗口，游标
（`{v,k,s,b,e}`，`b`=边界下标、`e`=边界 entryId）由宿主签发，客户端契约不变。

## 网关内部模块（`packages/coding-agent/src/server/web-gateway/`）

- 入口 `../web-gateway.ts`（`packages/coding-agent/src/server/web-gateway.ts`）：
  `*_RE` 路由常量 + `webGatewayFetch` dispatch（按 `URL.pathname` 前缀）、
  错误包装（JSON `{ error }`，5xx）、SSE 支持；子目录 `web-gateway/`
  每资源一个 handler 模块（下列列表非穷尽）。
- `sessions.ts` — W1：列表（`session-listing.listAllSessions` + 兜底文件扫描）、
  打开（`SessionManager.open` 语义 → DTO）、context（entryIds 配对）、
  state（running/streaming 状态）、thinking、export（`../export/html` + 递归补丁）。
- `artifacts.ts` — 会话 `local://` 根：列表（recursive、新→旧；带 pages host 需要的
  `artifactId`/`kind`/`mimeType`/`bytes`/`createdAt`/`sha256`，`kind` 按文件名派生并缓存
  摘要）、单文件读、单文件写、单文件删（28 MiB 上限；`InternalUrlRouter.locate` 做 realpath +
  根包含校验，穿越/逃逸符号链接返回 403）。
  供远端 attach 的 `/local` 拉取-编辑-回写使用，与工具读写的是同一目录。
- `agents.ts` — W2 ✅：`createAgentSession` + `AgentSessionWrapper` 注册表 +
  RPC 命令转发 + SSE（session/events、running/events）。web-ui 的
  `AgentSessionWrapper`/`startRpcSession`/extension-UI 对话框语义全部迁入
  （含富 `ask` 对话框与 `uiRequestOwners` 的登记点，见「Ask 通道」）；
  `queue_update` 与 `running`/`not-running` 事件为网关合成（运行时事件集
  不含二者）；`auto_compaction_end` 的事件载荷补上运行时缺失的
  `estimatedTokensAfter`（`getContextUsage()` 合成）。bash-output 不实现。
- `context-usage.ts` — 上下文统计面板（右栏 `context` 面板，web-ui
  `components/context-ring/**`）：把会话自有的记账投影成一份快照 ——
  `computeSessionContextBreakdown`（分类占用 / 窗口 / 空闲 / 压缩缓冲）+
  `getSessionCompactionBoundaries`（阈值与投机压缩百分比）+
  `AgentSession.getSessionStats()`（累计 token / 调用计数 / 花费 / 路由模型）。
  不新增任何 token 计算；分类是估算值，面板按 `~` 语义呈现。
- `subagents.ts` — 子代理名册读面（新增）：`AgentRegistry` 行 + 活会话 `task:subagent:*`
  帧（`RpcSubagentRegistry`，订阅级别 `progress`）投影成名册快照，SSE 增量（帧名
  逐字复用 stdio RPC 契约），转写走 `readRpcSubagentTranscript`（字节游标），输出读
  `<artifactsDir>/<id>.md`（+ `.json` sidecar）。根作用域：一个网关会话一个 sink，
  挂在 `AgentSessionWrapper.subagentSink` 上，`destroy()` 时释放；`startRpcSession`
  为每个会话注入自己的 `subagentEventBus`（`createAgentSession` 的公开选项）。
- `auth.ts` — W3 ✅：`AuthStorage`/`ModelRegistry` 的 provider/API-key/OAuth 流。
- `models.ts` — W3 ✅：models 列表、`models.json` 读写、连接测试。
- `channels.ts` — IM 写入口（新增）：`POST /api/channels/send` 的 handler
  （`handleChannelSend`）与运行时下沉的模块级桥（`registerChannelSend`/
  `classifySendError`）。渠道读面（`status`/`wechat/*`）仍在 `../web-gateway.ts`
  内联分派，走 `../channels` 既有的桥；本模块只承载写入口。
- `skills.ts`、`skills-lock.ts`、`skill-updates.ts`、`npx.ts` — W4 ✅：skills 列表
  （`DefaultResourceLoader` + `.skill-lock.json` 注解，`Settings.loadIsolated` 隔离
  实例避免触碰 CLI 单例）、PATCH `disable-model-invocation` 外科式编辑、install/
  search/check/update（shell-free `npx` 包装 + GitHub tree / skills.sh 版本对比）。
  纯 Node 逻辑文件从 `web-ui/lib/` 迁入，配套测试迁为 `test/web-gateway/` bun 测试。
- `plugins.ts` — W4 ✅：把 web-ui 的 `settings.packages` 包视图映射到运行时原生
  `settings.extensions` + `disabledExtensions`（zeta 无项目级 packages 持久化：
  路径位于 `cwd` 内的条目按 project scope 显示，其余为 global；install/remove/
  update 幂等写配置，未落盘的包显示 `missing` + warning，与 OMP Web 一致；
  disable/enable 写 `disabledExtensions` 的 `extension-module:<name>` 条目）。

- `git.ts` / `git-reads.ts` / `git-actions.ts` — Git 读面与写面：分支列表（含
  `headOid`/`upstream`/`ahead`/`behind`，分支数 > 100 时省略派生字段）、
  工作区状态（porcelain v1 `-z`，5000 行封顶并回带 `truncated`）、单文件/单 commit
  补丁（512 KiB 封顶，超限 413；未跟踪文件用 `diffNoIndex` 对 `/dev/null` 合成补丁）、
  remotes、单 commit（`numstat` 计数 + 补丁头判定 `status`，root commit 回退到补丁解析）、
  worktrees（addon 不暴露 `bare`/`locked`，故不产出该字段）、log（`--oneline` 行 + 每行
  `commitDetails`；行数 > 100 时省略 `refs`）。`stashCount` 无 addon API，不产出。
  所有读操作都在进程内走 addon，不 spawn `git`。

- `memory.ts` — W5 ✅：记忆**读面**（`list`/`search`/`item`）。逐后端能力矩阵
  （`MEMORY_CAPABILITIES`）是唯一真源，且每个响应都回带 `capabilities`；后端
  不支持的操作一律 `200 + supported:false + message`（不是空数组、不是 5xx，沿
  `memory-backend/runtime.ts` 的"结构化不可用"语义）。`mnemopi` 走会话自带的
  `MnemopiSessionState`（未初始化时报"not initialised"，不假装空库）；`local`
  的条目是记忆根下的 markdown 文件（id = 相对路径，含越界防护）；`sharpshooter`
  按行列出三个决策文件。写操作留位：`PATCH items/:memId` 与 `POST /memory`
  返回 501（`unsupported:true`），矩阵里 `write`/`archive`/`maintenance` 全 false。

DTO 契约以 web-ui `lib/types.ts` / `lib/api-types.ts` 为准，网关负责产出；
web-ui 侧类型定义保留（客户端在用），路由文件删除。新增族的 DTO 与产生它的
handler 同处：上下文统计 = `web-ui/components/context-ring/types.ts` ↔
`web-gateway/context-usage.ts`（web-ui 不 import 任何 `@linxiraos/*` 类型入口，
故镜像定义）。

## 记忆读面（W5）契约与逐后端能力矩阵

五个记忆后端（`memory.backend`）能力严重不对称，故**每个响应都回带 `capabilities`**，
前端据其决定渲染搜索框、文件列表还是"该后端不支持"。矩阵唯一真源是
`web-gateway/memory.ts` 的 `MEMORY_CAPABILITIES`（`memory.test.ts` 逐行断言）。

| 后端 | `list` | `search` | `item` | `files` | 说明 |
| --- | --- | --- | --- | --- | --- |
| `off` | ✗ | ✗ | ✗ | ✗ | 无后端；`message` 明确"nothing to list/search" |
| `local` | ✓ | **✗** | ✓ | ✓ | 条目 = 记忆根（`getMemoryRoot(agentDir, cwd)`）下的 markdown 文件；`id` = 相对路径（`learned.md`、`skills/<name>.md`、`rollout_summaries/**`），`kind ∈ memory/summary/learned/skill/rollout/other`；无结构化搜索（回带"用列表接口"的指引） |
| `mnemopi` | ✓ | ✓ | ✓ | ✗ | `list` = 会话各作用域 bank 的**活跃 working 行**（`Mnemopi.getContext`，已过滤 `invalidate`/`supersede`；episodic 只经 `search` 出现）；`search` = 作用域 recall；`item` = `getScopedMemory(id)`，含全文、`store`(working/episodic/fact)、`bank`、`metadata` |
| `sharpshooter` | ✓ | ✓ | **✗** | ✗ | `list` = `architecture.md`/`product.md`/`style.md` 的逐行；行 `id` 形如 `architecture.md#0`（仅供列表定位，不可寻址）；`search` 是朴素子串 |
| `hindsight` | ✗ | ✗ | ✗ | ✗ | 内容在远端服务、本地不可寻址；`message` 指引用 `recall` 工具 / `reflect` |
| 写面（下一批） | — | — | — | — | 本批所有后端 `write`/`archive`/`maintenance = false`：`PATCH`/`POST` 仅占位并返回 501。下一批可写者只有 `mnemopi`（`update`/`forget`/`invalidate`，`forget` 硬删、`invalidate` 软归档）与 `local` 的 `learned.md`（`learn` 工具路径） |

路由与响应（**不支持 = `200 + supported:false + message`**，绝不空数组、绝不 5xx；
沿 `memory-backend/runtime.ts:36-40` 的结构化不可用语义）：

```
GET   /api/agent/:id/memory?limit=1..50      → { backend, supported, available, capabilities, status,
                                                  count, items[], message? }
GET   /api/agent/:id/memory/search?q=&limit= → { backend, supported, capabilities, query, count, items[], message? }
GET   /api/agent/:id/memory/items/:memId     → { backend, supported, capabilities, item } | 404 { error, ... }
PATCH /api/agent/:id/memory/items/:memId     → 501 { error, unsupported, message }   // 留位
POST  /api/agent/:id/memory                  → 501 { error, unsupported, message }   // 留位（maintenance）
```

- `limit` 夹取 `1..50`（列表默认 20、搜索默认 10；缺省/非数字回默认值）。
- `memId` 客户端须 `encodeURIComponent`：`local` 的 id 是相对路径（可含 `/`），
  `sharpshooter` 的 id 含 `#`。服务端解码后再解析，`local` 逐级校验不越出记忆根。
- `available` 区分"后端不支持"（`capabilities.* = false`）与"后端支持但本会话未初始化"
  （`mnemopi` 未装 `MnemopiSessionState` 时 `status.message = "…not initialised…"`，不假装空库）。
- 读面需要**真实运行时会话**：网关按 `getRpcSession` → 会话文件 `startRpcSession`
  的顺序解析（与 `GET /api/agent/:id/events` 同款），拿不到会话即 404。
- 写入口必须走 `memory-backend/redact.ts` 的凭据擦除——本批无写路由，故该约束
  记录在下一批的契约里，不得在本批以只读之外的形式绕过。
## 服务发现与复用（`zeta serve` ↔ 桌面）

- `../serve-registry.ts`（`packages/coding-agent/src/server/serve-registry.ts`）：
  `zeta serve` 绑定端口成功后把自身写进 `<config root>/serve.json`
  （`pid/webUrl/statsUrl/gatewayUrl/version/startedAt/cwd`，`0600`，临时文件 +
  rename 原子替换，`shutdown()` 按 pid 撤回；`ZETA_SERVE_REGISTRY` 覆盖路径，
  供测试与多用户/可移植安装使用）。`pid` 已死的条目在下次启动时被删除并打印提示，
  而不是被信任。`--stats-only` 不发布：它没有 identity 端点，探活无法确认。
- `web-gateway/identity.ts`：`GET /api/server/identity` →
  `{ app: "zeta", version, pid, startedAt, webUrl, statsUrl, gatewayUrl }`，由服务
  进程自身回答（注册过 URL 后带上 URL）。它是既有 `/api/*` 面上的只读探针，走既有
  访问门：非 loopback 调用仍需 `remote.token`。
- 决策矩阵：**同版本 + 健康** ⇒ 复用（CLI 打印对方 URL 与"强制另起/重启"选项后
  `exit 0`；桌面 shell 直接 adopt，不 spawn）；**版本不符** ⇒ 明确拒绝并给同样选项
  （CLI `exit 1`，桌面弹选择），绝不静默抢占；**同版本但在其他端口** ⇒ 只提示，显式
  `--web-port` 仍照常起第二个监听；**身份探测失败/陌生服务** ⇒ 不当作自家实例。
- 桌面镜像：`desktop/src/serve-discovery.ts` 因 desktop 是独立 npm 项目（无
  `packages/*` 工作区依赖、`tsc` 的 `rootDir: src`、CLI 以不透明二进制交付）而必须
  自带"读取/探活/判定"这一半；两份读**同一个**注册文件与**同一个**端点，写入侧由
  CLI 独占。两个文件头部互相注明对方路径。
- 桌面镜像已退役；原先的 serve-discovery 漂移守卫随 `desktop/` 退役删除。
  每个动作携带的字段、版本比较（严格 `!==`）与分支顺序**做对比（不做整文件 diff，
  注释/格式/桌面特有字段不算漂移），并强制 `DIFFERENCES` 里记录的刻意差异
  （CLI `start` ↔ 桌面 `spawn`、`stale` ↔ `stalePid`、只有 CLI 有 `occupiesTarget`
  目标端口门）；任一侧抽不出来即失败。接线在 GitHub `ci.yml` 与 Gitea
  `local-ci.yml` 的 `check` job 内（"Serve-discovery parity guard"）。

## 关键实现要点

- 会话 ID：持久化 Web 会话 ID 用 `session.sessionManager.getSessionId()`；
  `AgentSession.sessionId` 是 provider-facing，不可当路由键。
- 打开会话：`SessionManager.open(filePath, undefined, undefined, { suppressBreadcrumb: true })`，
  注意 title slot（fixed-width）在 session header 前，禁止裸解析第一行；
  列表兜底扫描用 `session-loader`/`readTitleSlotFromFile`。
- agentDir：网关入口先按 web-ui 原语义归一 env：
  `ZETA_CODING_AGENT_DIR → OMP_CODING_AGENT_DIR → ZETA_CODING_AGENT_DIR → ~/.zeta/agent`，
  再调用 `getAgentDir()`（`@linxiraos/pi-utils`），保证 CLI/Web 同目录。
- 扩展生命周期：`createAgentSession`（sdk）内部完成扩展发现/加载/初始化；
  网关在启动新会话后立即 `setToolUIContext(uiContext, true)` 把
  extension-UI 请求路由进 SSE（`extension_ui_request` 事件 + 包装器的
  pending-response 映射；对话框 `timeout` 由客户端主导，网关只兜底超时）。
- 空工具契约：`toolNames: []` 时按 web-ui 语义清空
  `session.agent.state.systemPrompt`（运行时类型为 `string[]`，置 `[]`）。
- SSE 头：`Content-Type: text/event-stream`、`Cache-Control: no-cache`、
  `Connection: keep-alive`；ZetaServer 主代理已设 `idleTimeout: 0`。
- 日志走 `logger`，网关请求失败记录 `web-gateway` 上下文；不上 `console.*`。

## 子代理名册（`api/agent/[id]/subagents*`）

读面四端点，作用域**必须**挂在顶层会话下：子代理 id 只在「父根会话 artifacts 树」
内唯一（`<artifactsDir>/<id>.jsonl`，嵌套为 `<artifactsDir>/<parent>/<id>.jsonl`），
进程级 `AgentRegistry` 每 id 只保留最新 ref。首个路径参数因此永远是根会话 id。

| 方法 | 路由 | 语义 |
| --- | --- | --- |
| GET | `/api/agent/:id/subagents` | 名册快照（活会话 + 磁盘恢复的 parked/aborted 行） |
| GET | `/api/agent/:id/subagents/events` | SSE：先 `subagent_snapshot`，再增量帧 |
| GET | `/api/agent/:id/subagents/:subId/transcript?fromByte=N` | 按**字节偏移**分页转写 |
| GET | `/api/agent/:id/subagents/:subId/output?json=1` | 已发布结果（`?json=1` 附带 `.json` sidecar） |

`:subId` 是任意非 `/` 段（agent id 可含 `.`/`:`）。四个端点都是 `GET`，其余方法 405；
未知会话 404 `{error:"Unknown session: <id>"}`，未知子代理 404 `{error:"Unknown subagent: <subId>"}`。

### 快照 DTO

```ts
interface SubagentRosterResponse { subagents: SubagentRosterEntry[]; maxConcurrency: number; generatedAt: number }
interface SubagentRosterEntry {
  id: string; displayName: string; kind: "sub" | "advisor";
  parentId: string | null; depth: number;            // depth = 本树内层级（0 = 根会话直接 spawn）
  index?: number;                                     // 同一 task 调用的 spawn 序号（只有活观察者知道）
  agent?: string; agentSource?: string;
  status: AgentStatus;                                // 权威（registry 词表）
  taskStatus?: "pending"|"running"|"completed"|"failed"|"aborted";  // 仅展示（observer 词表）
  description?: string; task?: string; assignment?: string;
  sessionFile: string | null; createdAt: number; lastActivity: number;
  detached?: boolean; parentToolCallId?: string;
  activity?: string;                                  // 仅 running 有意义；**不发事件**，只在快照/合并刷新时可信
  lifecycle?: { responseAt?: number; acceptedAt?: number; terminalAt?: number };
  staleAcceptedRun?: boolean;
  progress?: { lastIntent?; currentTool?; toolCount?; requests?; tokens?;
               contextTokens?; contextWindow?; cost?; durationMs?; recentOutput?: string[] };
  metrics?: AgentMetricsSummary;                      // 持久化行或活观察者 progress
  outputPath?: string | null; patchPath?: string | null; branchName?: string | null;   // 来自持久化 history
  persisted: boolean;                                 // true = 无活会话（磁盘恢复/已 park）
}
```

排序与 TUI Agent Hub 完全一致（`STATUS_ORDER` → `lastActivity` 降序 → id），行数上限 512；
`metrics` 由 `progressMetrics()`（TUI 同一投影）产出。**advisor 默认过滤**（与 TUI 一致），
`kind` 字段保留以便前端将来区分。`depth`/`parentId` 足够前端自行建树，网关不下发树形嵌套。

### 状态词表映射（两套 → 一份 DTO）

| observer `taskStatus`（`AgentProgress.status`） | registry `status`（`AgentStatus`） |
| --- | --- |
| `pending` | `running` |
| `running` | `running` |
| `completed` | `idle`（会话释放后 `parked`） |
| `failed` | `idle` / `parked`（失败运行同样离开 `running`） |
| `aborted` | `aborted`（**终态**，tombstone，不再回活） |

前端**只渲染 `status`**；`taskStatus` 仅解释「为什么是这个状态」。映射由运行时
（`AgentRegistry.setStatus` / 会话 run-state 订阅）施加，网关不重算。

### SSE 帧

判别式是 JSON 的 `type`（与既有 SSE 相同：`data: <json>\n\n`，无 `event:` 名、无 `seq`，
30s 心跳注释帧 `:\n\n`）：

- `subagent_snapshot { subagents, maxConcurrency, generatedAt }` —— **首帧**（先写快照再订阅，
  扫描期间到达的帧不会抢在快照前；那些帧只描述进度，状态已在快照里）。
- `subagent_lifecycle { payload: SubagentLifecyclePayload }` —— 逐字复用 RPC 帧（observer 词表
  `started|completed|failed|aborted`）。
- `subagent_progress { payload: SubagentProgressPayload }` —— 复用 RPC 帧；**同一子代理只留最新一帧**，
  150ms 合并窗口；终端状态帧同时触发 `subagent_removed`。
- `subagent_status { subagent: SubagentRosterEntry }` —— 网关合成：`AgentRegistry.onChange`
  （`registered|status_changed|metadata_changed`）的权威行，前端按 id 替换即可。
- `subagent_removed { id }` —— 网关合成：终态清理（RPC 契约是直接删快照，web 需要显式删除通知）。

`activity`/`lastActivity`/`session` 的变更**不发事件**（`AgentRegistry.setActivity`/`attachSession`
刻意静默），只能靠快照帧或 `subagent_status`/`subagent_progress` 合并刷新 —— 需要更强保证时轮询
`GET …/subagents`。

**慢消费者策略**：进度帧两级丢弃 —— sink 内 150ms 合并（最新优先）；每条连接再按流缓冲
（`controller.desiredSize <= 0`）丢弃并只保留每个子代理的最新一帧，缓冲排空后补发。
状态帧（snapshot/lifecycle/status/removed）**永不丢弃**：它们小且受子代理churn 限制，
慢客户端因此只会丢失被覆盖的进度细节，最终收敛到真相。

### 转写与输出

- 转写分页复用 `readRpcSubagentTranscript(sessionFile, fromByte)`：一次读 `fromByte` 到 EOF 的完整行，
  丢弃尾部半行，返回 `{sessionFile, fromByte, nextByte, reset, entries, messages}`；`nextByte` 是下次的游标
  （追加输出后从该游标继续即为增量），`fromByte > filesize` 时 `reset: true` 且从 0 重读。
- subId → 会话文件解析顺序：活观察者快照 → `AgentRegistry` ref（须在本树内）→ 磁盘探测
  `<artifactsDir>/**/<subId>.jsonl`（深度上限 8，覆盖嵌套 spawn），因此重启后仍可按 id 读历史转写。
- 输出：`<artifactsDir>/<subId>.md`（+ 同名 `.json` sidecar，`?json=1` 取）。已发布 →
  `{published:true, outputPath, content, size, status}`；已注册但尚未发布 → 200
  `{published:false, status, message, progress?, metrics?}`（`agent://<id>` 的 progress 视图语义）；
  `?json=1` 而无 sidecar → 404 `{error}`。
- **动作面（未实现）**：`POST /api/agent/:id/subagents/:subId` 的 `{action:"cancel"}` /
  `{action:"steer", message}` 拟复用 `handleRpcCancelSubagent` / `handleRpcSteerSubagent`
  （`rpc-mode.ts`，均已导出）+ `resolveOwnedLiveSubagent` 的所有权校验；本批只做读面，
  该路由保留为 404（未注册），实现时须一并补上 `AgentLifecycleManager.release` 与 tombstone 语义。

## 团队图事实（`api/agents`）

`GET /api/agents` 是 Web pages `team.graph.get` 的唯一主代理来源（`web-gateway/team.ts`）：

```json
{ "agents": [ {
  "id": "Main", "sessionId": "…", "displayName": "…",
  "status": "running|idle|parked|aborted",
  "createdAt": 0, "lastActivity": 0,
  "live": true, "hasTranscript": true, "vibeEnabled": false,
  "cwd": "…", "activity": "…"
} ] }
```

- 只列 `AgentRegistry` 的根 ref（`kind === "main"` 且无 `parentId`）。子代理**不**在这里：
  团队图经 `api/agent/:sessionId/subagents` 读取它们，保持父级/任务文本的既有投影。
- `sessionId` 取活会话的 session id；无活会话时读 transcript 头；都没有则省略（该主代理
  的子代理树在图中缺失，Web pages 用 `incompleteMainIds` 报告）。
- `vibeEnabled` 来自活会话的 `getVibeModeState()`；没有活会话时无法得知，返回 `false`，
  Web pages 侧映射为 `executionMode: "unknown"`，不猜测。
- `cwd` 是内进程 hop 字段：`ops/team.ts` 用 `workspace-id.ts` 把它哈希成 Web pages 的
  `WorkspaceId`；Web pages 读模型和渲染器都不会拿到路径。
- 注册表是进程级的：其他进程里的主代理不会出现。这是团队图声明的缺口，不是本路由的
  静默降级。
- 团队图的 **Team 根本身不是 Agent 节点**：它是无主容器（无 Agent / workspace / Git /
  session / `AGENTS.md`）。`pm-workspace`、`git-repo`、`db-room`、`linked-worktree`
  节点需要 `.zeta/team.json`、`.zeta/pm.json`、仓库/`repo_bindings` 与房间 DB 的生产者；
  本路由不提供这些数据，`team.graph.get` 用 `gaps` 声明缺失，绝不伪造。基础仓库只有
  `<team>/repos/<repo>` 一份，工作树位于 `<team>/worktrees/<repo>/<role>/{home,<task>}/`。
  `.zeta/pm.json`、`repo_bindings`、PM/工程师工作树与 Team 数据库属于已删除的
  PM/Leader/Secretary 旧基础（`b458aa2dd82`）；现在只有 `.zeta/team.json` schema v2 的
  项目/模块/角色目录（ADR-0128），所以 `pm-workspace` 与 `db-room` 缺口不会再有生产者。

## Ask 通道（`extension_ui_request(method:"ask")`）

`ask` 工具的多问题富对话框走**会话 SSE**（不是新开通道）：网关的 UI 上下文
（`web-gateway/agents.ts` 的 `createGatewayUiContext`）实现了 `askDialog`，一次
`ask` 调用 = **一帧**，一次答复 = **一个 `answers` 数组**。

```
SSE   data: { type:"extension_ui_request", id, method:"ask", questions:[…], timeout? }
HTTP  POST /api/extension-ui/response  { id, answers: AskDialogAnswer[] }
SSE   data: { type:"extension_ui_resolved", id }
```

- **帧形状逐字复用 stdio RPC 的 wire 契约**（`modes/rpc/wire/frames.ts` 的
  `AskUiRequest`）：`questions: AskQuestion[]`，每项
  `{id, question, header?, options:[{label, description?, preview?}], multi?, recommended?}`，
  `recommended` 是 `options` 的**下标**；`timeout`（毫秒）缺省=无截止。
- **答复体**：`answers` 每问一项、**顺序与请求一致**——
  `{id, selectedOptions: string[], customInput?: string, note?: string}`；
  `selectedOptions` 是**选项标签原值**（不是下标）。`customInput`（自定义输入）与
  `note`（备注）都是可选字符串；`multi:false` 的题只允许一个答案（选项+自定义输入互斥）。
- **校验器共享**：`extensibility/extensions/ask-dialog-response.ts::parseAskDialogResponse`
  是唯一实现，stdio RPC 与网关共同调用（网关**不再**自建第二套）；规则=数量相等、
  id 对齐、未知选项拒绝、重复选项拒绝、单选排他、`customInput`/`note` 必须为字符串。
  网关通道**不接受图片附件**（`customInputImages`/`noteImages`）——带附件即报错，
  不静默丢弃。
- **超时**：客户端主导倒计时（与既有 `select` 一致，`timeoutStartsOnPresentation:false`）；
  网关另设**安全网**（同 `timeout` 毫秒）防 SSE 断连后扩展永久挂起。两条路径都落到
  **每问取 `recommended`（无则首项）并标 `timedOut:true`**（`timedOutAskDialogResult`
  语义，与 RPC 一致）——**不是**空答复；网关侧超时还会补发
  `extension_ui_request(method:"cancel", targetId)` 让客户端收起对话框，
  之后的答复因 pending 已释放而被忽略。
- **未应答/取消**：`{cancelled:true}` 或客户端取消 → `askDialog` resolve
  `undefined` → `ask` 工具按"用户取消"报 `ToolAbortError`（fail-closed，绝不当作
  "空答案"）。网关超时是 `{cancelled:true, timedOut:true}`，与用户取消区分。
- **非法载荷 fail-closed**：`answers` 与问题不符（数量/id/选项/重复/单选越界）→
  校验器抛错 → **扩展的 await 被 reject**（`ask` 工具调用即报错），不会被当成已回答；
  HTTP 层只做浅校验（`answers` 必须是数组、`decision` 必须是字符串，否则 400；
  未知 id 404），语义校验在持有问题的那次调用里做。
- **应答路由（`uiRequestOwners`）**：所有者登记搬到了 `dispatchUiRequest`
  （真正的发出点，而不是"有 SSE 订阅者时"）——因此**没有** `/events` 订阅者、
  或答复来自另一个标签页时，`POST /api/extension-ui/response` 仍能转发到正确的会话；
  仅可应答方法（`select`/`confirm`/`input`/`editor`/`ask`）占位，`notify`/`setStatus`
  /`cancel` 等单向帧不留 owner；对话框 settle 或 wrapper `destroy()` 时释放。
- **`decision` 字段**：本批只定义并透传（`{id, decision}` 直达会话），供下一批的
  审批通道复用同一应答体；本批没有任何 pending 消费者。
- **与既有路径的关系**：`select` 兜底**保留**（未提供 `askDialog` 的上下文仍走
  `extension_ui_request(method:"select")`）；web-ui 的 `AskCard` 接线在后续片，
  网关契约先行（帧/应答体如上）。

## 批次验收

- W1 完成：`bun check`（runtime 包）+ `zeta serve --web-only` 起服后
  `curl /api/sessions`、`/api/sessions/<id>/context` 正常；
  web-ui 删除 sessions 族路由与 `session-title.ts`(+test)、
  `rpc-manager.ts`（W2 才删）、`skills-service.ts`（W4 才删）——
  每批删除后 web-ui `tsc --noEmit` 的报错只减不增。
- W2 完成：`bun check` 通过；`zeta serve --web-only` 起服后
  `POST /api/agent/new`（`ensure_session` 与带 `prompt` 两种）、
  `GET/POST /api/agent/<id>`（`get_state`/`get_tools`/`get_commands`）、
  `GET /api/agent/<id>/events`（SSE 首帧 `connected`）、
  `GET /api/agent/running/events`（首帧 `running`）逐一冒烟通过。
- 列表可见性遵循 runtime 的 lazy-persistence 契约：新会话未产出 assistant
  输出前不落盘（`#shouldHaveSessionFile()` 要求已有 assistant 消息或文件已
  存在），`GET /api/sessions` 与 runtime 自身一样不列出未物化会话；
  `set_session_name` 在空会话上只改内存标题，随首次真实写入一并持久化
  （冒烟实测：`set_session_name` 后状态可见、列表仍空、`~/.zeta/agent/sessions/`
  下无文件 —— 与 runtime 行为一致）。
- 全绿标准：web-ui `tsc --noEmit` 无错；`next build` 通过；desktop Linux/Windows CI 通过。
- W3 完成：`bun check` 通过；`zeta serve --web-only` 起服后 `GET /api/auth/all-providers`、
  `GET /api/models`、`GET/PUT /api/models-config`、`POST /api/models-config/test` 冒烟通过。
- W4 完成：`bun check` 通过；web-ui 删除 skills 5 路由、plugins 路由、
  `lib/skills-service.ts`/`skill-lock.ts`/`skill-updates.ts`/`npx.ts`（+旧 .mjs 测试，
  逻辑迁入网关，测试迁为 `test/web-gateway/*.test.ts`，12 用例全绿）后
  `tsc --noEmit` 无错；`zeta serve --web-only` 起服后 `GET/POST /api/skills*`、
  `GET/POST /api/plugins` 冒烟通过（本机注意：plugins 写 settings 依赖
  `@linxiraos/pi-natives` FileLock，staging dll 过期时 POST 持久化报
  `NativeFileLock.tryAcquire` undefined —— natives 重建后恢复，属环境问题非网关缺陷）。
- W5 完成（记忆读面，只读）：`bun check`（runtime 包）+ 聚焦测试
  `test/web-gateway/memory.test.ts`（14 用例：矩阵逐行、5 后端降级路径、
  `limit` 夹取、`local` 越界拒绝、`sharpshooter` 行/搜索、保留写路由 501）全绿；
  真实 HTTP 证据（`startWebGateway` + `POST /api/agent/new` + 真实读写路径）
  逐后端落盘：`off`/`hindsight` 全 `supported:false` 带 message、`local` 真实
  `learned.md` 与"不支持搜索"、`sharpshooter` 行列表与子串搜索、
  `mnemopi` 真实列表 3 条 + 搜索 3 条 + 单条全文（`store:working`/`bank`/`metadata`）。
  写面未实现：`PATCH`/`POST` 返回 501，矩阵 `write`/`archive`/`maintenance` 全 false。
- 子代理名册（新增）完成：`bun test test/web-gateway/subagents.test.ts`（快照形状与作用域、
  SSE 首帧快照 + 进度 + 终态、转写字节游标/重放/越界 reset、输出已发布/未发布/404）全绿；
  `bun run check:types` 无错；起服后真跑一个子代理，四个端点逐一冒烟通过（证据见 PR）。
- Ask 通道（新增）完成：`bun test test/web-gateway/ask-channel.test.ts`（5 用例：多问题单帧
  回环、`recommended` 超时兜底 + `cancel` 帧、用户取消、非法载荷 reject、共享校验器规则）
  全绿；`bun run check:types` 无错；真实运行证据（`zeta serve` 起服 + 生产网关监听器 +
  真实 `AskTool` + 真实 SSE/POST）：一帧携带全部问题、一次 `answers` POST 后工具继续
  （`q1: "postgres 16" (note: …)` / `q2: [web, cli]`），非法载荷 reject、取消报
  `ToolAbortError`、超时取推荐项并补发 `method:"cancel"`（原始帧见 PR 描述）。

## 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `ZETA_WEB_GATEWAY_PORT` | `43143` | Gateway 监听端口（仅 127.0.0.1）；`zeta serve --gateway-port` 优先 |
| `ZETA_WEB_GATEWAY_URL` | `http://127.0.0.1:43143` | Next rewrites / 请求期代理的目标（web-ui 侧）；`zeta serve` 按 `--gateway-port` 注入，未注入时回退 `ZETA_WEB_GATEWAY_PORT` 再回退默认端口 |
