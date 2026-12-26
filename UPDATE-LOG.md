# Zeta 更新日志

## 下一版本（Unreleased）

### Zeta 1.5.42

- 输入框背景：status band / Claude Code / Pi / borderless / top-rule 形状的 prompt 行统一铺主题 `selectedBg` 灰底，`field`/`rail` 同步；输入位置不再和终端背景混在一起。
- 删除首屏独立的 context gauge（`1% / 1M`）与输入框上方的 composer 上下文条；首屏改用和正常会话同一个可配置 status band，不再有硬编码的 token 读数或布局跳变。下方重复遥测行（回合耗时、会话 token、缓存命中率）也一并删除；状态栏保留可配置的 context / cost / elapsed 段。
- 市场插件固定精确 commit：分支/tag/普通 ref 在安装前解析成不可移动的 commit，避免安装后上游分支移动。
- 浏览器中继按实际 loopback origin 返回 CORS，`/ext` 扩展注册在托管页面里可用。
- LSP rename 拒绝应用到已变化的目标行，返回 stale range 而不是写坏文件。
- `models.yml` 局部无效不再丢整份配置：保留全部有效 provider，并报告无效条目。
- compaction 失败保留 `errorId`，失败回合之后仍可追踪。
- DeepSeek web search 查询上限提升到 10,000 字符，与文档一致。
- 右侧侧栏在宿主自绘 chrome 时保留截图栏、开关和标题行；figure painter 与 emitter 统一使用 `zetacode.figure.*` role。

### Zeta 1.5.41

- Team/Vibe 退出确定性：失败过的 worker teardown 不再因为后续 compaction 切段而丢失；pending exit 与 worker 以 owner id + canonical conversation id 为锚，失败退出后仍冲刷 deferred segment，重进 Team 重试并保留 tombstone；`/team off` 只写一条 `mode_change: none`。
- 右侧侧栏 subagent 面板与主 HUD 对齐：只列/只计 running agent，名称用主界面的 display id，不再把已完成/失败/idle/parked 的 agent 计入总数，也不再显示按批重置的 `Subagent #N`。
- Hosted TUI chrome 交给 Zeta Terminal：host 宣告 `host-chrome` 时 TUI 抑制 header 角标和 session tab strip；`q host rail.toggle` 开关原生左栏；`app.host.leftRail` / `app.host.agentPanel` 提供键位；真实左栏和右侧 Agents dock 退役由 Terminal 侧负责。
- `/history` 统一 Session history 页面（Sessions/Tree/Context/Trajectory/Rewind）；`session://` 与 `history://` 跨 compaction segments 读取，目录 header 扫描按需并缓存。
- 自更新 chunk 完整性校验与回滚（延续 1.5.40 未发布条目）。

### Zeta 1.5.40

- 粘贴不再把终端自己的鼠标/焦点上报带进输入框：开启鼠标上报时，粘贴途中的每一次移动都是一条上报，旧实现把它当粘贴文本插入、再当转义序列画回终端，屏幕被 `[555;48;31M` 之类的碎片填满并最终崩溃。现在粘贴内消费这些上报，且所有粘贴入口在进入草稿或单元格前剥掉控制字节；不含控制字节的裸文本仍按原样粘贴。
- 侧栏成为真正的面板：整块铺主题 `selectedBg`，内侧有一条 1 列分隔线可拖动改变宽度（24–60 列，保留 64 列正文下限，拖太宽则自动隐藏而不是挤压正文），左上/右上各有一个开关可关闭并重新打开（会话内隐藏，不同于 `tui.sidebar`）；连接模式下开关独占一行、位于会话 tab 条之上，不会覆盖 tab。
- 侧栏待办改为与 dock HUD 相同的树：阶段保留子项、已完成阶段仍可见、折叠是真正的开关；侧栏的近期提交可点击，打开 `/git` 并定位到该 commit。
- 起始页不再把侧栏和全屏滚动条画在空会话上；首轮对话后两者自动恢复。
- 回答页脚从两行合并为一行：Copy 图标在左、指标居中、Fork 图标在右；原来的 Copy/Fork 文字行已删除，Retry/Rewind 等仍在长按菜单里。
- 连接模式下 `/cd` 改为把会话切换到宿主上的目录（复用绑定了该目录的会话，或在那里新建后接入），不再执行本地工作目录切换；`/move` 保留“移动”语义。远程路径标注 `(remote)`，工作目录菜单拒绝“在本地打开”同名目录。
- 统计：自定义服务商模型会按其内置参照行计价，不再记 $0；完全无价目表的模型标记为 unpriced，而不是当作免费。
- `vibe_send` / `vibe_kill` / `vibe_broadcast` 支持 `sessions` 多目标，一次调用可转向、终止或通知多个 worker，并逐个回执；`outputSchema`、`schemaMode`、`handoffTo` 仍是单目标，批量传会明确报错。
- 模型目录刷新：新增 Claude Opus 5.6、Claude Sonnet 5.6、Gemini Helium。
- GitHub bot 由 `robomp` 全面改名为 `robzeta`：包名与命令、包目录与 import、npm 脚本命名空间、环境变量（只认 `ROBZETA_*`，无回退）、Dockerfile、compose 服务、契约守卫与文档。vendored 变更日志里两条上游账号署名保留原样。
- 输入框力送（`app.message.force`，默认 `Ctrl+Enter`）：在 composer 里按下即把当前草稿立刻发出——主会话正在流式时以 `steer` 送入当前回合（打断队列），空闲时按普通发送开始一回合；空草稿不发送，也不复用 `/btw` 或 promote 队列的语义。`Ctrl+Q` 仍是 `app.message.followUp` 的排队键，且在所有终端可用；Windows Terminal 不投递 `Ctrl+Enter`，需要时重映射 `app.message.force` 即可。

> 上游基线：仍为 OMP v19.3.0 分叉（ADR-0108/0115）；本版未引入上游 Git 历史或整树同步，全部为 Zeta 自有实现与手工兼容修复。

### Zeta 1.5.39

- 统计后端修复：stats 同步 worker 的每次解析请求现在有 10 分钟硬超时；worker 加载失败或静默不回复时会终止该 worker 并以可见错误结束本次同步，live sync 自动重试，不再把 `phase: syncing` 和同步锁永久占住（此前会让 12-17 之后的会话完全不进 `stats.db`，页面显示的是截断数据）。新增回归测试 `packages/stats/test/sync-worker-timeout.test.ts`。
- 页面契约修复：`remote.hosts.list` 在没有会话选择（未绑定 workspace）时只列用户级主机，不再回落到 serve 进程 cwd 的项目级 `ssh.json`，避免手机端看到其他工作区的主机；CLI `zetacode remote list` 行为不变。
- Team 模式退出修复：compaction 后的 transcript segment 轮转在 Team/Vibe 活跃期间延迟到退出后执行；`/team off` 分步 best-effort 清理 worker、owner scope、Team 工具、tracking/board override 与 Team 上下文，持久化 `mode_change: none`，teardown 失败不再让 Team mode 卡死，并保留 fork 重锚、Team 激活时拒绝移动与重进重试语义。
- TUI 连接模式体验：侧边栏默认开启且可在普通终端按宽度绘制（36 列、至少 100 列）；输入框下方新增耗时/token/缓存命中率/实时 tok/s 信息行；会话 tab 条始终可见 `+` 并在后端无 tab 时显示当前会话默认 tab；工具卡片标题可点击展开/折叠；助手回复提供 Copy/Fork；终端会话记录支持右键复制选中文本并显示提示。
- 用量与恢复：连接服务端时 `/usage` 的日活动数据走 `/api/usage/activity`（先已有记录再合并同步），头部显示当前会话模型与仓库；`/resume` 当前项目用量条显示各模型 token 占比进度条与缓存命中率；连接模式 Resume 首屏使用缓存列表，后台补全本地与实时行。
- 子代理用量与 transcript 详情：`/usage` 区分主代理自身与子代理消耗，展示子代理数量、总/平均成本与 token、按已完成终态计算的成功率，并逐行显示结果、成本、token、token 速度、请求数且可点击打开对应子代理；Agent Hub transcript viewer 底部提示本地化且可点击（发送/关闭/展开收起/顶部/底部），stats 行显示 token 用量、token 速度、耗时、成本与上下文，点击进入子代理详情（结果、token 拆分、速度、请求、工具、成本、时间、产物）并可回链主代理 `/usage`。
- Zeta Terminal（MyGo）：TSP 普通文本/Markdown 可选择并在右键时复制；托盘菜单新增 Refresh/Restart/Stop backend 控制内嵌 `wavesrv`；有运行中终端时关闭窗口会询问 Hide to tray / Keep open。
- Remote SSH 首切片（ADR-0195 / REQ-224）：`zetacode remote add/list/remove/tunnel/attach` 把现有 SSH 账号登记为 Remote SSH 主机并打开受控的仅 loopback `ssh -L` 隧道，校验远端 `/api/server/identity` 后以 `--attach --backend-url` 附着完整 TUI（远端 `serve` 拥有会话/工具/模型/执行，本地不 fork）；MyGo 命令面板/菜单/添加面板的远程 SSH 对话框列出主机并在终端块运行 `remote attach`。SSH 端点默认以 SSH 为认证边界、不额外要求 Zeta TOTP；LAN/公网 access 规则不变；手机扫码设备密钥配对与每端点 2FA 策略留待后续。
- Remote SSH 修复（ADR-0195 / REQ-224）：`remote add --key` 的密钥现在通过受控隧道以 `ssh -i` 生效（`remote list --json` 仍不输出身份路径），项目范围主机按命令工作目录解析；MyGo 的 attach 块改用 `cmd` 控制器并以工作区根目录运行 `zetacode remote attach`，不再被 wavesrv 当作交互 shell；MyGo 的 Git 页在 Windows 上不再因 `rev-parse` 结果末尾换行导致 `ERROR_DIRECTORY`。
低于 $0.01 的回合费用不再统一显示 `<$0.01`，按实际精度显示（如 `$0.0034`，低于 $0.0001 才显示 `<$0.0001`）；`turn_stats` 同步；`task` 子代理 usage 计入当前回合汇总，与会话累计一致。

### Zeta 1.5.38

- 修复 npm 发布身份（REQ-277）：所有发布包的 `repository.url`/`bugs.url`、native leaf 生成清单和 `setup-npm-trust.ts` 默认仓库改用规范的 `Linxira/linxira-zeta` GitHub 仓库，与 GitHub Actions OIDC trusted publishing 身份一致；修复 1.5.36/1.5.37 npm 发布在 trusted-publisher 校验处返回 404 的问题，使 npm 恢复发布。1.5.36/1.5.37 的 GitHub Releases 已发布，npm 版本由本版恢复。
- 模型配置统一（`modelAgents` canonical）：normal `task`、Vibe/Team worker、Agents Hub 与 Models 页面统一解析 model、thinkingLevel 与 scoped fallback；旧 `task.agentModelOverrides` 保留为迁移回退，Vibe/Team virtual target 走统一解析。
- MyGo 上游 pin 升级到 `v1.0.0-beta.15`，适配 markdown `OnLink` 返回 `bool` 的新签名，panel/TSP 链接行为保持兼容。

### Zeta 1.5.37

- OMP 19.8.7–19.8.9 手工迁移（ADR-0190，只读参考、Zeta 自有实现与测试）：MCP Unicode schema 正则编译与 `mcp__` 保留名、MCP OAuth 端点强制 HTTP(S)、项目 MCP/Exa 隔离、display-only 后 resume 未答工具调用、cache warmer 失败即停、`eval` `agent()` handle 在 job 淘汰后仍可用、解码音频预算与 compaction/side-request 目标模型媒体限制、SQLite `+` 与 write 格式漂移提示、LSP code action 行定位/项目 `tsc`、auth broker token 并发创建、todo JSON op、`provider/*` slash glob、模型发现代理、MCP 可选空字符串按 schema 保留/省略、symlink cwd 等价、`tab.observe` deadline/cancel。
- 模型目录：Claude Opus/Sonnet 5.6（1M/128K、自适应思考、默认与 fallback-credit/pricing 规则）以及 Sarvam Token Factory（8 个种子 chat 模型）与 Neuralwatt（per-key `/v1/models`）provider/规则/缓存测试；`gen:compat`/`gen:models` 重新生成。Stencil Cloud 与 Neuralwatt usage 仪表板按 ADR-0190 记录为后续/待 owner 决定。
- 设置与 transcript：移除遗留 `display.hideToolActivity`（由 `display.toolActivity` 统一启动/实时来源与迁移）；移除每步重复 usage 行和 read 组 usage 噪声，只在回合结束显示一个受 `display.showTokenUsage`/`display.showTurnTime` 控制的 footer（含 `N steps`），终端与 TSP 均有渲染。
- 自有验收功能 `archive.replay(id, {since?, until?})`：Eval `archive` prelude 的只读 dry-run 会话回放。跨 `continuationOf` 分片合并并只重放 active branch；跳过 thinking/reply；由 `write` 参数与 `edit` 结果快照重建最终文件，未知/裁剪变更标 partial；`bash`/`ssh_exec`/`eval` 只输出 `dry-run` 命令记录，绝不执行命令或写文件。详见 `docs/tools/eval.md` 与 `packages/coding-agent/src/prompts/tools/archive.md`。
- 跨实例 peer 消息修复（ADR-0191）：`agent://peers`/`agent://<pid>/<root>` 现在按真实 owner 曝光，standalone 会话与 `zetacode serve` 托管的每个顶层会话都可独立寻址，attach 的显示 replica 不再注册成会吞消息的假 peer；多根 host 的轮询状态/标题/活动与断线清理一并补齐，非主根回复保留 `pid/<root-id>` 发件地址。

### Zeta 1.5.36

- Zeta Terminal 原生通知与顶栏：TUI 已发出的 OSC 9/OSC 99 完成、等待输入与错误通知现在由 MyGo host 转成系统通知（Windows toast / macOS Notification Center / Linux D-Bus），由 `term:desktopnotifications` 控制；通知标题使用 `zetacode` 而不是已退役的 `omp`。顶栏按平台放置窗口控制、文件/拆分/终端搜索/命令面板/设置/通知操作，`+` 跟随最后一个标签并打开添加面板（ADR-0186）。
- 标签页资源与硬限制（ADR-0187 / REQ-270）：悬停大标签或窗格标签显示该 tab 内终端进程树的 CPU、RSS、进程数和排行；本地 Linux/Windows 终端可设置 CPU 核数与内存 MB。Linux 使用用户 systemd scope，Windows 使用 Job Object，macOS/SSH/WSL 明确只读；限制按块保存，只有 controller status 确认后才算生效，需要重启时提供重启动作。
- 标签动效（REQ-271）：MyGo spring/颜色/淡入淡出驱动大标签和窗格标签的 hover、选中圆角边框、close 图标和水平活动指示器，并遵守 reduced motion；不改变关闭、拖动、重命名和菜单命中区域。
- 内置本地文档（ADR-0188 / REQ-272）：Notes、Notebook、Kanban、Canvas 以有界块元数据保存；Database 为只读 SQLite 浏览器，使用固定参数 `sqlite3`、语句白名单、5 秒超时和输出上限，缺少引擎时明确提示。添加面板与命令面板可打开这些视图；Screen 暂缓。
- MyGo 上游 pin 升级到 `v1.0.0-beta.14`（Go 1.27.3 保持兼容），并保留 Apache-2.0 LICENSE/NOTICE 与逐文件修改标记。

> Terminal 发布线仍按 ADR-0163 休眠：本版只发布 Zeta Code，不创建 `zeta-terminal-v*` tag、不发布 Terminal 资产。

### Zeta 1.6.0（开发中）

- Sculta 三维建模 MCP 预设（ADR-0189 / REQ-273）：新增默认关闭的 `mcp.presets.sculta` 开关（Tools → Discovery & MCP、`/mcp preset`、`/extensions`、`zetacode mcp`、`mcp_manage install/enable/disable/remove sculta`），通过上游 `npx -y -p sculta-3d@0.4.7 sculta-mcp` 提供 `eval`/`inspect`/`tx`/`export` 四个建模工具；启用后直接暴露给 `modeler` worker，保留不内置/不分发 Sculta GPL 代码的边界，worker 不自行安装工具。
- Zeta Terminal 双语短指南与原生 Help/About：新增中英文 `mygo-trial/guide/user-guide*.md` 并嵌入 native host、随包放入 `docs/`；`Help → User Guide`（`F1`）提供 Markdown 弹窗与 English/简体中文切换，About 展示版本/构建信息（REQ-264）。
- MyGo 原生 Shell 基础补齐：新增 en/zh-CN 原生 i18n 并跟随 `app:language`；Settings 菜单/快捷键（Cmd/Ctrl+,）与分组化类型化表单（语言、`agent:renderer`、原始标量回退）；原生 `sysinfo`、`processviewer`（Linux `/proc`，其他平台诚实降级）、`tips`、`help` 视图；侧栏/New Block 菜单支持 terminal/browser/preview/settings/help 并遵循 `app:defaultnewblock`。
- MyGo 运行时契约：TSP hello 协商受支持 features、Windows 本地 ConPTY reply framing；visibility/reduced-motion 传播、`term:scrollback`/`term:disableinlineimages` 解析与元数据优先级；瞬时 `/wave/file` 读取重试、PTY 退出/断线状态显示；原生 TSP 图片查看器、可关闭 surface 关闭控制、detached surface 过滤与 `zeta-input` key forwarding（未实现 annotator/styles/font/scroll 的功能不对外宣告）。
- Terminal 浏览器与打包硬化：CDP target 延迟轮询与跨块 claim/重复 URL/foreign target 去重，`ZETA_TERMINAL_CDP_PORT` 与 loopback 端口探测；打包校验 frontend/wavesrv/wsh/CLI 版本一致性并保留 `docs/` 指南与 `docs/runtime-prerequisites.md`；新增 REQ-245 MyGo pin 预检与上游比较（ADR-0163 继续休眠 Terminal 发布线）。
- Slack 双入口：新增官方 Socket Mode + Web API channel adapter（DM/group/thread/mention/replyTo/history/discovery/attachments/dedupe/allowlist/lease，`slack` platform/config/CLI/status）与独立的 Slack hosted MCP 绑定（`https://mcp.slack.com/mcp`，OAuth user token；明确不是入站 listener），记录于 ADR-0182（REQ-265）。Slack 增加浏览器 OAuth 授权弹窗流程：通道 `channels login slack --oauth` / TUI `/channels login` 走 loopback 回调、state/PKCE/超时校验与 token 交换（Socket Mode app token 明确引导），MCP 绑定支持显式 `oauth` endpoints 与 `/mcp reauth slack` 浏览器授权；凭据脱敏/保存测试覆盖（REQ-266）。
- ADR-0180 表面统一（REQ-259）：`zetacode serve` 按机器 profile 强制单实例所有权（`serve-owner.json` 排他 claim、per-pid 发现含显式端口、显式 `--own-instance` 隔离），Pages Host 对本地过期/外来 cookie 自动恢复（远端访问仍 fail closed）；`zeta-pages` 通过 host event gate 消费 Serve 事件（epoch/cursor gap/重连/resync 去重与一次性 resync），Models/Board/Plugins/Team/Rooms 自动刷新；Team Home 新增 `usage.get` 用量面板与 Stats 打开动作；Serve 内部失效总线在 settings/models/plugins/web-config/board 写入后向页面推送既有 `state.changed` 并提升 live wrapper 状态版本；页面清单/导航/主题 token 与 Stats/TSP/MyGo 共享语义 token/尺度对齐；修复同源/Serve base、Vite dev proxy 目标解析和 fetch 错误分类。
- ADR-0180 完整化（ADR-0183 / REQ-267）：Serve 在主入口同源代理 Stats Dashboard `/stats/`（含子路径/资产/SSE/错误与 loopback 边界，`/api/stats/*` 与独立端口保留），Stats 客户端支持 base path；页面清单/导航/identity 加入 `settings`（`/settings`、`/pages/settings/`、`/zeta-pages/settings`）与同源 Stats 链接；新增后端 `tabs.list`/`tabs.open`/`tabs.activate`/`tabs.close` 页面操作映射到 `SessionTabsRegistry`（不复用第二 tab store）与 Web TabStrip（激活/关闭/经现有 `projects.list`+`session.create` 新建会话）；新增 `settings.panel.get`/`settings.panel.set` 与 SettingsPage（凭据脱敏只读、基础类型编辑、复杂项诚实只读回退）；`zeta.theme` 默认 `system` 并保留旧键迁移；完成后测试见验证记录。
- Team 模式完整化（ADR-0184 / REQ-268）：`team.graph.get` 版本纳入房间成员与 Vibe worker 事实（state/model/thinking/persona/activity/summary/queue/currentTool），持久 worker 自动刷新 TUI/HTML 联系人、群聊成员与关系图；TUI `/team spawn` 与 Team Hub `n`/`t`/`c` 内联操作、HTML Team Home **New worker/Create teacher** 与单 worker model/thinking 配置表单；`vibe_spawn` 支持 lead-only `model`/`thinking`，角色/persona 支持可选 model/thinking，新增 lead-only `vibe_configure` 与 pages `team.worker.configure`，思考强度实际应用且 spawn/rehydrate 保留配置；新增 resident/read-only 的 `teacher` 模板角色/persona（`/team teacher`、`/team spawn teacher`），Team room 回复默认路由回触发提问者；TUI/HTML 展示 model/thinking/persona/teacher 徽章。
- MyGo TSP 与终端交互补齐：分离式 `view:"tsp"` 页面块（延迟绑定 host、Attach/Release、所有权限定、关闭与 ever-live 自动关闭）与每 host/page 状态化 `tsp.Renderer`；TSP IME composition 状态机、提交最小 diff、pending host 延迟与旧 echo 抑制；终端 Ctrl+Shift+C/V、Ctrl/Cmd+K clear、Shift+Enter 换行、复制选择设置、连接选择器（Cmd/Ctrl+G）、durable/restart/jobstatus/connection 状态、`fileread`/`filewrite` RPC 与 `wsh://` 远程 URI；全局 refocus（Cmd/Ctrl+I）、`app:disablectrlshiftarrows` 与 Ctrl+Shift+S 分屏 chord。
- Terminal 打包验收硬化：拒绝 `node_modules/.bin` Bun shim 等非独立 CLI，隔离/暂存后复验 `zetacode --version`；Windows 新增 `--skip-installer` 非发布 zip 验收路径；Linux zip 保留可执行权限；随包在 host 旁放入固定 SHA-256 的 MyGo `libghostty-vt`（不运行时下载），并补充打包/上游 pin/MyGo 构建 CI 任务与安装器条目。

### Zeta 1.5.35（2026-12-21）

- OpenCode 风格起始页与连接模式会话 tabs：居中 logo/composer/快捷键提示、可点击工作目录路径与版本更新入口、居中 `/cd` 目录选择器、从用户主目录启动时保持 Temp 默认工作区；项目范围 `/resume` 显示真实用量统计并支持 `resume.recentCount`；backend 拥有全局 `/api/tabs` 会话 tab 注册表，重连恢复并支持切换，关闭 tab 不停止后台会话（ADR-0177）。
- 会话级插件 scope 与托管插件页：`SessionPluginScope` 按 live session 隔离启用状态与会话安装，`plugin_manager` 默认 `scope: session`；TSP 插件详情提供 All sessions/This session 独立开关，`/pages/plugins/` 提供完整浏览器安装/更新/卸载管理（ADR-0178）。
- `/exit` 与 `/quit` 语义区分：`/exit` 终止会话，`/quit` 在 attached 下 detach、standalone 下 promote 到后台 host；`/standalone` 可将 attached 本地会话 demote 回 standalone；独占 lease handoff、启动时自动 attach 唯一 live owner、409 冲突停止重连（ADR-0179）。
- 统一 Inspect 页面：Context、Trajectory、Rewind 共用全屏页面与顶栏 tabs；`/context`、`/trajectory`、`/branch`/`/rewind`（及 double-Esc）分别打开对应 tab；TUI 与 Tern 一致，切换 tab 保留 Rewind 选择/过滤状态，关闭恢复焦点；`/tree` 与 `/fork` 保持独立。聚焦子代理时 Context/Trajectory 跟随该会话，Rewind 与轮次操作仅主会话可用（ADR-0181）。
- Resume 跨设备存活状态与安全连接（ADR-0174）、只读可交互六边形 Team 拓扑页（ADR-0175）、外部 Sculta 3D 建模 `modeler` 预设（ADR-0176）。
- 修复：Google 账户验证 403 与上游 HTTP/2/流截断错误分类重试、Codex 流结束 partial 快照；TUI 多行 composer gutter 对齐、固定 header 区域；Snapcompact 预留一半图像预算给实时截图；stats 按项目目录+模型聚合。

> 上游基线：仍为 OMP v19.3.0 分叉（ADR-0108/0115）；本版未引入上游 Git 历史或整树同步，全部为 Zeta 自有实现与手工兼容修复。

### Zeta 1.5.34（2026-12-20）

- Team 主线补齐 ADR-0128/0092/0094/0114/0147：`.zeta/team.json` schema v2 项目/模块/角色目录与 `team_config`、`/team project|role|upgrade|status`；五层身份组装；一级 Team persona 与内容寻址插件包（`persona_manage`、审计、回滚）；`im-persona`/`im-conversation`/`im-dm` 记忆 scope、显式 promotion 与默认关闭的 persona dreaming；release-manager/external-liaison 预设、functional coordinator 边界与 `manage_agent` 分组/启停开关（ADR-0169）。
- Rich agent output 与多模态回复：TSP 原生安全 Rich Markdown（callouts/details/tabs/columns/cards/timeline/stats/tree/inference badge/clickable `file:line`/diff/净化 inline SVG/图片媒体附件），TUI/终端/IM/ACP/export 可读降级；统一附件/标注回传；默认关闭的 `present` HTML 报告工具写入自包含 artifact 并以严格 CSP/sandbox 预览（ADR-0170）。
- 并行写入：非隔离 task/eval 子代理、Team 与 Vibe worker 采用乐观共享工作树并发，移除整轮 checkout writer lease 与粗暴的根/批次硬拒绝；保留短 git 锁、Team 隔离/项目模块 lease、`task.maxConcurrency` 排队与 per-session JSON 写入（ADR-0171）。
- MCP 与设计桥：内置 StyleKit MCP 预设（`mcp.presets.stylekit`）、per-server `toolExposure: "on-demand"` 按需工具暴露、discoverable/profile-exempt `mcp_manage`、`/mcp preset` 与 CLI 配置流；Agent 可查询/开关 OpenDesign bridge（`design_status`/`design_enable`/`design_disable`）、`design` 按需发现、`manage_agent set_enabled/set_group` 切换 designer（ADR-0172、ADR-0173）。
- `/team off` 修复：Team/Vibe 活跃期间延迟 compaction 后的 transcript segment 轮转，退出时分步 best-effort 清理 worker/scope/工具/override/context 并持久化 `mode_change: none`；worker teardown 失败不会卡死 Team mode，错误可见且重进可重试，保留 fork 重锚与 `/move`/`/wt` 拒绝契约。
- Windows 隐藏控制台：显式 ExecutionHost/Shell `layout`（`terminal`/`hosted`/`process`），统一 `windowsHide`/`CREATE_NO_WINDOW` 覆盖 shell、runtime-install、VCS/git、stats 端口探测、Antigravity/Perplexity helper、TUI notify/tmux、mnemopi `getconf` 与 Rust detached spawn；connected/attach/无控制台会话不再闪出 Git Bash/console 窗口。
- 连接模式与会话生命周期：裸进入不再自动 resume/创建空幽灵会话，删除会话写 tombstone 不反弹；backend print/rpc、serve modes、session ownership、2FA 写边界、IM 账号租约/thread 上下文/出站白名单/DM-group 分类、plugin CLI/panel/page、浏览器统一生命周期清理与真实运行模拟测试补齐。
- 多代理与稳定性修复：subagent 取消/审批缓存/主代理 id/预设/分组、Vibe/Team worker/room/lease 生命周期、TUI chrome i18n/宽度、Rich Markdown 链接路由、export 渲染及 orphan 测试套件接入 CI。

> 上游基线：仍为 OMP v19.3.0 分叉（ADR-0108/0115）；本版未引入上游 Git 历史或整树同步，全部为 Zeta 自有实现与手工兼容修复。

## [1.5.33] - 2026-12-17

### Zeta 1.5.33

- TSP 统一更名为 Terminal Surface Protocol；Zeta Terminal 设置 `TERM_PROGRAM=zetaterm` 并导出 `TSP_ENABLE`，TUI/agent 识别新终端标识并保留旧 `tern`/`waveterm` 兼容；MyGo host 固定升级到 `v1.0.0-beta.13`。
- Zeta Terminal 侧栏组件打开新 pane，不再覆盖当前 pane 的已有 tab；pane 仍拥有自己的 tab（ADR-0157，取代 ADR-0154）。
- 新增 `--safe-mode`：只以 `read`/`write`/`edit`/`bash` 四个核心工具启动（可用 `--tools` 指定其他内置工具），不加载插件、扩展、钩子、MCP、LSP、自定义工具/命令、记忆、auto-learn、Auto-QA 或 IRC，跳过技能/规则/上下文文件，并支持 `--resume`/`--continue`（ADR-0156）。
- `tools.profile` 与 `tools.disabled` 更完整地执行内置工具暴露档位、禁用名单和 `xd://` 启用请求，包括通过 `--tools` 显式指定内置工具时。
- 提示词历史将自由输入与本地执行的 slash/shell/Python 命令分开存储；slash 命令与文件模板展开标记 `promptOrigin`，不进入用户消息统计，并在发送给模型前剥离。
- 统计看板的 Frustration judge 增加用户提示词质量 0–3 评分、五维雷达/列和情绪稳定性自检，覆盖中文与语音转写；Host 白名单读取 `ZETA_STATS_ALLOWED_HOSTS`。
- 退掉 `pi-messenger` 插件及其文档、构建和发布接线；`example-panel` 改为随 npm 包和编译二进制分发的内置示例插件（默认关闭、可离线种子启用）。`plugin_manager` 与 `plugin_inspect` 在完整档位和 TUI/ACP 会话可用，agent 可在会话内生成、加载、热重载插件及斜杠命令（ADR-0158）。

> 上游基线：仍为 OMP v19.3.0 分叉（ADR-0108/0115）；本版未引入新的上游代码，只发布 Zeta 自有的 Terminal/TSP、插件、安全模式与统计修复。

## [1.5.32] - 2026-12-17

### Zeta 1.5.32

- 原生多模态输入：模型内容支持 audio/video 块，按 provider 能力规则路由；OpenAI Responses、Moonshot/Kimi、StepFun、Gemini 支持原生视频输入，GPT-6.3 支持客户端执行的 `video_read`，`read` 对不支持原生媒体的模型回退为占位说明或本地音频频谱图。
- 媒体与语音工作台：新增 MiniMax speech/video、OpenAI chat-audio、Tencent/Volcengine ASR 等 runner 与模型目录种子；TTS/STT/图片生成能力按模型角色配置，MiniMax 聊天发现合并媒体种子。
- `/live` 改为无需 Codex 实时服务的 hands-free 语音对话：输入走 dictation/STT，输出走 speech/TTS；保留旧 RPC/扩展实时接口。
- OMP v19.7.0 选择性手动兼容修复：sloppy edit 匹配与部分提交报错、GitHub commit `.patch`/`.diff` 原始读取与 URL 重定向/选择器提示、Gemini 畸形函数调用诊断与重放剔除、Anthropic 低额度 400 归类、凭据使用量后台刷新、ACP 权限对话框/回合收口、LSP 根标记祖先查找与 `reload` 缓存清理、`o2ctl` 评估桥、会话 mention 去重、`write` 字节数和工作结果后缀。
- Backend attach 收口：replica 恢复 canonical session id/cwd，修复/隔离历史重复副本，会话 id 统一、cwd 移动广播、standalone 租约冲突返回 `409 session-owned-elsewhere`，旧版本空闲 host 自动回收；Resume picker 显示运行状态并支持停止。
- 只读 transcript（`session://`、`history://`、`agent://`）保留 compaction/reset 之前的历史并把 compaction 按时间线内联；消息身份与 wire-tool 缓存随设置/命令挂载及时刷新。
- Zeta Terminal 结构整理：pane 拥有各自 tab strip，设置改为全局 modal，语言成为全局设置并同步 agent 会话，ACP 面板懒加载，starter layout 不再放占位块（ADR-0154）。

> 上游基线：仍为 OMP v19.3.0 分叉（ADR-0108/0115）；本版只手工纳入 v19.7.0 选定的 provider/auth/edit/web/tool/ACP/session 修复，不引入上游 Git 历史。

## [1.5.30] - 2026-12-14

### Zeta 1.5.30

- 会话现在有不可变的 canonical id：压缩或争用文件产生的新 segment 共用同一会话；恢复、attach、列表和历史 id alias 都解析到当前文件（ADR-0142）。
- Team Git 仓库列表显示 staged/unstaged/untracked 紧凑标记；基础仓库保持只读，worktree 可操作。
- 起始页的版本/更新行改为可交互：悬停显示灰色底，点击通过现有 auto-update worker 安装新版本；无更新时保持普通版本标签。
- Windows 上由 GUI backend 启动的 hosted shell 不再弹出可见 console。
- 修复压缩后的 v4 会话被误判为「另一个 zetacode 进程正在运行」而无法 resume：租约按文件 segment id 检查，不再用 canonical conversation id。
- Computer use 默认仍走内置跨平台后端；启用后模型会询问一次是否改用可选的 DeepSeek Harness CUA（`dsh --profile cua-mcp`）或上游 Cua Driver MCP（`cua-driver mcp`），不会自动安装或切换。
- 模型目录识别 DeepSeek V4.1 Flash 1214 的带日期 checkpoint（Factory Droid、Cline Pass、Cursor、OpenCode Go、CommandCode）；DeepSeek 第一方 API 继续使用 `deepseek-flash`，不伪造官方日期 id。

## [1.5.31] - 2026-12-15

### Zeta 1.5.31

- Team 增加独立 Leader room：同一 Team 下 3–5 个 Team-mode main 自动进入，也可显式 `team room-sync --leader`；worker 不在其中。Leader 消息带 `@` 只发给被点到的人，不带 `@` 发给房内所有 main；不做层级、不自动决策，也不作为 IM 目标。
- Team Hub 增加 `l` 进入 Leader room；standalone 下从房间/worker 卡片 `Enter` 打开同进程 worker 直接对话，`Esc` 返回同一 Hub 位置。attach 模式仍由 backend 拥有 worker，使用 Agent Hub 观察。
- 压缩轮次跨 JSONL segment 记录：v4 header 保存 `compactionCountBase`，旧会话按 `continuationOf` 祖先一次性求和；TUI token 条、attach 状态和 web context 不再在轮转后回到 1。Resume 的 JSON 文件数改称「会话分段」，不再混用「轮转」。
- 默认欢迎页新增低干扰欢迎插画；`?welcome=aquarium` 显示鱼缸彩蛋，不发送任何 TSP 数据。
- 新增 `local_room_forward`：把一条既有 room 事件显式转发到另一个仓库的 room，目标事件记录源 room/seq/actor/repo 路径；不订阅、不自动 fan-out、不产生执行权限，Team room 仍需走 owner-scoped API。
- Windows 上由 GUI 父进程启动的 hosted shell 显式使用 `SW_HIDE`；backend session/subagent SSE 在 controller 已关闭时丢弃帧而不是抛异常。
- attach 到已重启 backend 的旧 session id 时，错误提示指向 `zetacode backend status --json`，不再只显示 `event stream HTTP 404`。
- Terminal MyGo host 增加 `-native-titlebar` 选项：隐藏标题栏但保留原生窗口控制，tab bar 预留 `--mygo-titlebar-inset-*` 并声明 drag/no-drag 区域。
- Agent 预设与分组：新增普通子代理、Vibe、Team 及用户自定义分组；Vibe/Team 各有独立的默认副本和按需启用的增强团队；内置角色使用中文显示名，提示词统一为任务契约型英文说明。
- `/agents` 支持分组筛选、中文角色标签和用户组创建/改名/删除；主代理可通过 `manage_agent` 草拟并确认创建预设或用户分组，worker 与无交互 UI 会话不能持久创建。
- 第一层 worker 可通过 `owns-todo` 显式拥有自己的 TODO，跨轮次及冷/热恢复保留；父代理/Agent Hub 只读，嵌套子代理无 TODO；新任务会提示过期计划重新规划。
- `--preset` 启动参数真正应用模型预设；新增可选 `wait.watchdog`，在长时间无进展或有待处理完成结果时提前唤醒等待。
- OMP v19.6.0/v19.6.1 手动兼容修复：`x-should-retry: false` 直接走 fallback；Bash 二进制输出不再生成伪图片；append-only context 同步和工具定义重发；MCP 参数名 `properties` 不再破坏 Codex schema；`/clear` 后旧历史不再回流；长会话 fork/resume 减少重复加载和大重写 staging。

> 上游基线：OMP v19.3.0 分叉（ADR-0108/0115）；本版手工纳入 v19.6.0/v19.6.1 选定的 session/provider/data-loss 修复。
>
> **升级提示**：1.5.31 改变了 Team room、会话分段计数和 backend 事件流的关闭路径。升级后请完全退出旧的 `zetacode`/`zeta` TUI、旧的 `zetacode serve` backend 和 Zeta Terminal，再启动新版本；不要在同一 backend 上继续使用旧 session id。只升级 CLI 而不重启 backend，仍可能连到旧进程并看到旧的压缩计数。

## [1.5.29] - 2026-12-14

### Zeta 1.5.29

- 连接模式的 Ctrl+D 提示改为真实的 backend session：`zetacode --attach-session <id>`；单进程模式使用 `zeta --resume <id>`，不再打印不可恢复的 replica id。
- update 后的新 TUI 会发现旧默认 host；空闲时在同端口 handoff，忙碌时保留旧 host 并在后台等待其空闲后迁移。
- attach 客户端检测 serve 的 pid/version 变化，排空旧事件队列后重置游标并全量重建 replica；TUI 明确显示 backend 已替换并刷新。
- attach 首帧等待 backend 的 subagent roster；replica 重建后重新绑定 TODO HUD，`/todo expand|collapse` 不再被后端拒绝。
- backend 子进程不再继承 `~/.omp` 的 preload；hosted shell（持久与 one-shot）共享隐藏 console，不再为每条命令创建 ConPTY。
- 后台 backend catch-up 只迁移已空闲的 host；探测后变忙时不再等待或重启旧 host，下一轮再试。
- 构建链 Bun 精确 pin 从 1.4.4 升到 1.4.5（安全补丁；Nix 侧已是 1.4.5），CI 与本机同版。
- TODO 未完成时不会被一次文本 stop 静默截断；按 `todo.remindersMax` 继续提醒，显式 pause 与真实用户问题仍保留。

## [1.5.28] - 2026-12-14

### Zeta 1.5.28

- 修复 serve/attach 模式下 bash/terminal 工具在 Windows 新建 console/ConPTY 窗口并抢走焦点的问题：PTY 只允许由显式声明 `supportsCustomView` 的宿主创建，backend/attach 默认退化为管道。
- 新版本 backend 会先停止接收新提示，等待当前 turn、dialog、队列和 subagent 完成，再刷新 transcript 并 handoff；超时则恢复接收并保留旧 host，不杀任务。超过自动等待窗口的长任务仍走 side-by-side。
- IDE 与 Terminal 继续独立发布；本版只发布 Zeta Code，不 bump `@linxiraos/ide` 或 `zeta-terminal-v*`。

## [1.5.27] - 2026-12-12

### Zeta 1.5.27

- 新增 `zetacode --backend-own`：单次启动拥有独立实例目录、动态 loopback 端口和 per-pid registry 的 backend；默认关闭 IM、共享 MCP、browser relay/CDP，不读写全局 `serve.json`。
- 同机不同版本的 backend 可并存：旧实例忙碌时新版本走 side-by-side；空闲时可 handoff；`zetacode backend status/handoff/restart [--force]` 提供状态、优雅交接和显式硬重启。
- TODO HUD 补齐 owner 标签、attach/启动时隐藏已完成历史、丢弃 compaction 前已完成计划；sidebar 不再残留 `Release 1.5.26 4/4`。
- TSP guest 改为直接 spawn，不经过 pane shell；Nu、PowerShell 7、Git Bash 均可完成 TSP hello/surface/输入回传。
- TUI 连接模式提交普通消息时立即显示本地 pending 行，不再等上一轮 Bash/tool 结束；Alt+Up 可取回 backend 队列中的消息并显示恢复状态。
- TUI 连接 backend 时先水合 model/TODO/queue/modes 再展示；队列 live-steered、idle/parked 子代理、Team Hub 观察、resume 重命名和 Runtime 设置都按 backend owner 处理，standalone/attach 状态不再分叉。
- TUI 重连后输入框的 `1M ×N` 保留 backend 实际压缩轮次；replica 只保存最新压缩上下文，计数改由 backend 的 active-branch compaction count 提供。
- 新增 GPT-6.3 Astra 目录条目：1.05M context、$8/$40、272K 长上下文倍率、int 64/tps 63.7；基础 text/image 走通用 Responses 路径。
- 新增 ACP stdio 接入文档，覆盖 initialize、session、prompt、权限与 resume 限制；`docs/acp.md` 可直接作为 SDK 客户端入口。
- stats 面板在大整数端口下不再丢失端口绑定；secrets 在启用后 fail closed，自动修复只读回写，shell/console 不再弹出可见控制台窗口。

## [1.5.26] - 2026-12-11

- 修复 `zetacode update` 在 npm 全局安装下把正常的 `zetacode/1.5.25` launcher 判成不可用，并误走 Stencil build service 的失败链；更新校验同时接受 `zeta/` 与 `zetacode/` 前缀。
- 未产生对话的 `/new` 不再落成可恢复的空白会话；未使用的 fresh boundary 保持懒写入，退出后不会出现在 Resume。
- Snapcompact 遇到没有单一字体覆盖的字符时改为打印 `?`，不再整段退回文本/其他压缩方法。
- Vibe/Team 角色改为持久身份：一个角色最多一个存活或停靠 worker，已有角色用 `vibe_send` 继续；Team 模式的新角色先登记到 `.zeta/team.json` 角色目录（ADR-0128 移除了 `newRole`），`newGeneration` 只替换空闲/已死亡 worker（ADR-0127/0128）。
- 新增 Agent chat 页面：左侧列出 Team room 与 agent，右侧显示房间事件或 agent 会话 transcript。
- Terminal 1.5.26 随独立 `zeta-terminal-v1.5.26` tag 发布 Windows/Linux MyGo 载荷，并携带匹配的 `zetacode` CLI。

## [1.5.25] - 2026-12-10

- 后端 host 拥有会话：生产启动复用或拉起 `zetacode serve`，`--resume`、`/new`、`/cd` 都在 host 上执行，选择器显示 `running`。
- ACP 作为 host 客户端接入会话、分支、模型/思考配置、权限与 elicitation；未匹配对话框 fail closed。
- Team 模式可把当前会话接入已有 Team（`/team attach <key> [--takeover]`），不再另起一套会话。
- `/relay` 升级为 builtin：拒绝流式回合，并在 goal/vibe 开启时硬拒绝、点名 `/goal off`/`/vibe off`。
- `/strategy` 新增 `user` / `taste` / `learn` 三个 profile：观察带日期与来源，人物卡禁止行为推断，候选先批准后写入。
- 测试、CI 与 `--no-session` 启动永不 attach 环境中的 `serve`；显式 `--backend`/`--attach` 仍按指定 host 连接。
- stats 概览补齐所选语言的标签、窗口控件与空状态。
- Terminal 随 1.5.25 线发布 MyGo host（独立 `zeta-terminal-v1.5.25` tag）。

## [1.5.24] - 2026-12-09

- 长回复流式输出时，视口装不下的行会先冻结进回看，不再出现「屏幕上看不到、回看里也没有」的丢行；settle 之后按原样补齐。
- 新增 `/relay [focus]`：把当前会话写成十段交接文档（`<cwd>/.zeta/relay/<时间戳>.md`），普通会话随后 `/new`，团队模式随后 `/clear`，保证 session id 与 worker 不变。
- 自动压缩默认顺序与上游一致：`remote → snapcompact → handoff → shake → soft`。
- 中文模式下斜杠菜单描述、会话与模型标签、recap 与状态提示跟随所选语言；`、` 与 `／` 在命令位可唤起斜杠菜单。
- 恢复缺失图片的旧会话时，模型收到文字占位符，其余图片与已保存 transcript 保持不变。
- zetaide 补全脚本补齐 `--ide` 与 `--view-markdown`；15 种语言的词典键集合与英文一致。

## [1.5.23] - 2026-12-06

- `/cd` 只切换工作区/会话，TUI 与 headless/ACP 都不再迁移当前 transcript；`/move` 才是显式迁移命令。
- TSP host 的 `el` 节点按白名单渲染，guest stylesheet 按 surface 隔离并执行 256 KiB 总量限制。
- 补入 OMP 19.4 的 session、provider/auth/native 手动实时修正及回归测试。
- 空状态下的 composer、fleet 与 working row 改进随 1.5.23 稳定补丁发布。

## [1.5.21] - 2026-12-03

### Zeta 1.5.21 发布候选

- 发布线拆分后的首个稳定版：Zetacode 使用 `v1.5.21`，组件发布与包仓库按独立 tag 解析。
- TSP 表面完成 ambient conversation、编辑器焦点、Kitty 图像、标注与浏览器 tab 容器接入。
- 全量保留 job 报告与真实模态焦点，快捷键说明、侧栏默认值与 dock 布局同步收敛。
- Terminal 同包携带匹配版本的 `zetacode` CLI，安装后不再依赖 PATH 或额外 npm 安装。

### Zeta 1.5.20 发布候选

- 新增 `/strategy` 纯提示词模式：review、qa、speed、delete-half、gremlin；不注入工具，可关闭提示词注入。
- 修复 19.3 合并后的 singleton/native/runtime 契约，恢复 title usage、restart、shell、MCP host、advisor、缓存与 URL handler。
- 品牌、导出、任务分支前缀与设置默认值重新对齐 Zeta。

- 完成 OMP v19.3.0 最终整树合并；保留 Zeta Team/IM、设置、TSP、终端与品牌层。
- 接入 Google Gemini Interactions provider、Google API-key 登录与相关 catalog/provider 注册。
- 恢复并补齐 Zeta 的 SessionManager、xd://、MCP、plugin/extension、vibe、artifact、browser relay 兼容契约。
- 更新 19.3 API 迁移后的测试夹具、mock 与品牌标识。
- TSP 与上游 Tern 对齐：host 以 `term: "tern"` 应答，广播完整 v1 kind 词汇；接受 `flow`、`listen:false`、`font` 与 stylesheet 消息，新增 kind 走真实渲染器。
- 终端内嵌浏览器成为 zetacode 默认浏览器：通过 `ZETA_BROWSER_CDP_URL` 选择 Terminal 自有 Chromium；agent 页面默认在 turn 结束回收，5 分钟 idle 关闭，并受每 owner 8 个 tab 的 LRU 上限约束，`persist: true` 可保留。
- Brand residue guard 清零；重新生成 export viewer 与 relay 嵌入产物，恢复 `bun install --frozen-lockfile`。
- Terminal 发布资产接入 GitHub Release：Linux/Windows zip 由独立 workflow 打包并附加到同一 tag。

### Zeta 1.5.18 发布候选

- Team workspace/Hub 完成：`/team` 与 `/team hub` 恢复真实 TUI 交互，包含房间事件、composer、成员/任务操作。
- `/cd` 完成 POSIX 根目录、挂载缓存刷新、pins/roots 补全；目录列表有界。
- 右侧栏接入缓存的 Git 状态和 BTW 未读入口；设置页、侧栏、Team 与侧问界面完成汉化。
- `zeta` 收归本地 zeta code 二进制；`zetacode` 保持共享 Host；退役归档的 `zetacode web`，`serve` 为唯一 headless 后端。
- `/2fa`、`/im` 在无匹配 serve 时自动复用/启动本地 Host。

### Zeta 1.5.13 热修候选

- Serve 与 TUI 分家：serve 作为机器级长期后台进程，由安装形态和 autostart 管理；`zetacode` TUI 每次启动仍是独立本地进程，不启动、不探测、不接管 serve；只有显式 attach/backend URL 或 print/protocol 的 backend mode 才连接已有服务。
- Settings：移除顶层 Runtime tab；身份与 IM 作为 Interaction 下已有入口的子页面；默认打开正常设置页；emoji 保持每个 tab 一个。
- Web 侧栏：项目名显式左对齐，不再继承按钮默认的居中文字。
- 模型快捷栏：More Models 增加模型可见性入口，可按 exact `provider/model` 隐藏，不按 provider 整体隐藏。
- Windows 桌面安装器在每次安装/更新时修复开始菜单与桌面快捷方式的 AppUserModelID，使任务栏能关联运行窗口与 Zeta 图标。
- 发布说明生成顺序改为摘要优先，技术 traceability 折叠到末尾；1.5.13 不再沿用 1.5.12 的错误自动启动 Host 描述。
- Rust Pi 保持 `rpi` 名称；本轮只整理公开资产、安装链接、来源仓库和 MIT/Zeta 维护说明，发布仍暂缓。

### Zeta 1.5.12 发布候选

- 单一 Host：`zetacode` 普通启动与 `zetacode web` 复用同一个共享 Host；不同版本的活动实例被拒绝接管，不再静默杀旧进程。跨进程 smoke 覆盖两个独立 CLI 进程和 Desktop 的同一 `serve.json` 复用/版本冲突语义。
- Team 工作区：Studio Team 路由挂载完整 Team 页面，包含 Team tabs、Overview、Onboarding、Tasks、Rooms、Board、Calendar、Mail、Graph 和 IM chat；新增直聊房间与 Team 根目录 `.zeta/board`、`.zeta/calendar/events`、`mail/*.eml` 读取。
- TUI：右栏同时显示待办与运行中的 Agent，窄屏分档收缩；非输入态 Backspace 返回上一页；resume 不取消后台任务，结果回到拥有它的 transcript。
- 设置：General 增加 Emoji 标签开关（默认开），关闭后 Team tabs 只用文字；语言/术语设置沿用既有 i18n。
- Host 文件面：`team.files.list/read` 只接受 Team 根相对路径，拒绝 `..` 与真实路径逃逸，读取上限 1 MiB。
- 验证边界：上述功能已在隔离 Team DB/Team root 的浏览器实例实测；`bun check` 的 Rust 段曾因依赖下载在 900 秒超时，不作为完整 CI 绿；最终源码以 tag 前的 GitHub CI push run 为准，构建与发布由 release tag run 执行。

### Zeta 1.5.10 发布候选

- 基线：OMP `v18.22.0`。沿用现有 Work Studio 和 TermIDE 产品边界；Android 和移动真机流程不纳入本版（ADR-0071、REQ-125、REQ-141）。
- 适配上游会话生命周期与 DSM。分离任务完成、恢复和 IM 回复按原会话归属；Work Studio 与 TUI 继续共用 `zetacode serve` 的运行时、配置和认证（ADR-0068、REQ-125）。
- 简体中文设置与 Work Studio 将「品味」显示为「写法先进」，原有 `taste.*` 配置、`@taste` 模型角色和 `taste.md` 不变（REQ-130）。
- 保留项目看板 `board` 和日历 `calendar` 工具；不包含新的 Work Studio 页面、页面编辑或 Outlook 导入（REQ-140、REQ-141）。
- 从 `1.5.10` 起恢复常规稳定版本发布，发布通过现有 CI 和 npm OIDC 流程执行（ADR-0072、REQ-142）。
- 基线不包含 GPT‑6.2 Astra 和 Sol 的内置目录条目。本版不承诺这两个模型；`v18.22.2` 另行评估（REQ-127、REQ-137）。

### 2026-11-17 主线整合（未发布）

- 按用户裁决将 OMP18.20.0、Studio0.2.1、2FA/共享IM/中文命名及保存的 Team/runtime/source 增量集中到 `main`；历史分支只作恢复引用，后续主代理开发在 `main`，子代理写入仍用短命隔离工作树。
- 恢复飞书 image/file 有界入站附件、Robzeta 离线与只读 running probe、工件来源拒绝门禁，以及 Nix/browser/release-scope 保存修复。飞书富文本 post、Team 首次 tracking 骨架和 canonical architecture revision/hash 仍未完成；不借整合改写为已验收。
- 原始活跃56项按源码为55完整/1部分；Team15组为13完整/2部分。检查通过与源码完成分开；180秒内存检查 RSS 增长2963.64MiB，超过384MiB门槛。Bazel锁生成超时，现有依赖覆盖守卫通过，锁新鲜度不冒充成功。
- 1.5.2只作统一源码版本线；TermIDE叶二进制、发布图标是保存工件恢复，未新编native、未tag、未发布。ADR0063沿用既有Accepted，0064–0066与0043–0062保留Proposed。
- 整合接缝修复：headless会话导航按源恢复Team状态、Plan/Goal/Vibe/Lead对活动Team对称互斥；完成用户气泡在持久entry提交后投影。attach/RPC按连接逐消息保存CLI来源，即时/steer/followUp与既有Web头及旧历史隔离；13tests49assertions通过。真实StudioHost浏览器已打开Team房间历史，未启动worker或调用外部服务。
- 房间唤醒任务在live/cold-revive路径固定发起transcript；来源无法解析时拒绝回退当前会话。Team worker挂载后重送启动窗口留下的durable round，重复ready不重复投递；普通Vibe不初始化Team房间。wake19tests71assertions、ready/lifecycle24tests158assertions、真实inactive-origin落盘1test4assertions通过；沿用1.5.1addon，非新编1.5.2native。
- 最终`bun run check:ts`通过：545条warning、0 errors，7797文件格式通过，coding-agent5833文件与TUI1458文件类型通过；ADR51条、requirements112行、181本地分支登记、1.5.2版本线、19SVG/13PNG/4ICO与Nix锁输入新鲜度检查通过。这不覆盖内存超标、Bazel生成超时或Windows symlink EPERM，也不替代完整CI/发布验收。
- 完成主线收口：源码提交`d98528f022a`；171临时worktree与778其余顶层条目经归档、hash校验及junction-safe删除后清空，Git仅余根main。181本地heads与8stashes保留，保护源码9处hash一致；完整恢复bundle验证通过（1300106471bytes，SHA256`28e1c31103e370bebb24fe6a6b0051bb2aba1a428e0022541a06d34d402dbc36`）。REQ112仅对本次整合/核账/清理标VERIFIED；原始功能与发布验收缺口不升级。

### Work Studio v0.2.1 适配与 Host producer（未发布）
- **官方来源**：Studio `v0.2.1`（tag `6d0b764bb9eac88c1671c0380229823c5630cc74`）以真 merge 进入集成分支，`merge-base --is-ancestor` 成立；1,751 条官方路径核账为 1,248 accepted / 0 unresolved / 0 problems（最终 `final6` 报告，含本地 XLSX 来源修复）。这证明逐路径处置与源码来源，不等于全部功能验收。OMP 仍固定 `v18.20.0`。
- **单一权威**：仍是 Zeta `serve` 的 HTTP/cookie/CSRF/设备绑定/2FA/会话上下文；Studio 只做适配层，不安装上游 Runtime/Host/独立 Desktop 工件库。
- **二进制工件**：受认证的 `POST/GET/HEAD /api/v1/artifacts` 支持 `Range`/416、`no-store`/`nosniff`/sandbox CSP，实际字节上限 28 MiB。写入要求活跃上下文、事件 socket 和精确驻留会话，并与会话进回收站串行；读取要求打开的上下文。Desktop 经精确本地/SSH 连接处理 `zeta-artifact://library/…`，断线不回退本地；原生终端录制使用独立的 `zeta-artifact://recorder/…`。导出在临时文件写完后、原子 rename 前重查原上下文；失权清理临时文件。导入生成种类优先于冲突的文本后缀，音频创建仍 owner-held。
- **已接线的 Host 家族**：`accounts.*`（原生凭据精确行登出、配额、池）、`search.credentials.*`、`extensions.links.*`（worker 子代理走其 home-thread runner）、`agent.btw.*`/`agent.model.inspect`（停驻代理读活动 journal 分支）、`annotations.*`、`ida.*`、`media.*`、`session.compaction.*`/`session.queue.*`、`worktrees.session.*`、`preferences.features.*`/`models.compaction.*`、`session.titles.inspect`、`session.portability.*`、`maintenance.compression.*`、`archive.*`、`session.lease.read|inspect`、evaluation 旧历史导入。
- **并发与生命周期修复（独立 review 发现）**：凭据写入与子代理 BTW 在异步准备后重新校验视图权威；worktree 预览/删除在 lease 与原生计划后重查存活与脏状态，视图中途撤销不再执行删除；serve 关闭先停两个监听、再停 loop/goal 续跑，然后 abort 并清理 worktree。
- **最终 review 修复**：资源页按实际不带 `kind` 的输入分派并转交异步视图 fence；BTW 原生分支先 rekey 驻留 wrapper，再交接当前选择，较新的选择不被覆盖；录制 shell 源限制在当前 transcript bucket/所属子代理并检查设备绑定；迁移检查次级会话与目标工作区，单会话绑定不能导入新会话。队列失权保留待发消息并丢弃暂存图片；迁移状态缓存不再替换进行中操作的原始视图权威。
- **npm 12 安装修复（ADR-0059）**：SheetJS XLSX 0.20.3 改用仓库内官方原始 tarball，SHA-512 与集成前锁文件完全相同；不降级、不放开远程安装。守卫要求根包直接声明、包内真实路径与完整性匹配。npm12 `ci` 默认 `allow-remote=none` 成功，中文工作簿 4 行精确往返、来源守卫 4 tests / 9 assertions、renderer build/首屏 2,810.9 kB 通过；同步保留 Apache-2.0 版权和完整许可证。
- **最新验证**：`check:ts` 通过（lint 544 warnings、0 errors，格式通过；Host 5,809 文件），Rust 格式通过；Host/工件 26 tests / 255 assertions，原生权威回归 35 tests / 308 assertions，Desktop 原始字节/录制 3 tests，受影响 renderer 5 files / 21 tests 通过。保留的完整 renderer 177 files / 1,428 tests 与 Electron45.3 实际导入→预览→导出/回放、终端字号和生命周期证据仍按原源码范围引用。原生 `test:rs` 因缺 `cargo-nextest` 未执行，后续 doctest 阶段未启动。隔离 provider 成功/完整 Ratchet、Windows source-matched addon/物理桌面和真实 SSH 验收仍受阻；未注册的原生偏好/目录/恢复等家族仍是缺口。ADR 0043–0058 按台账保留 Proposed；未 tag、未发布、未合并 `main`。
### Team 开发分支修复（未发布）
- 恢复 `systemPromptDigest()` 的 BigInt seed 与按块 `Bun.hash.wyhash` 累积，修复安装会话探针中的 `hash is not defined`（REQ-093）。CLI settings/session isolation 安装冒烟通过。
- 修复 TUI `/team on/off` 被误当作切换的问题：显式命令幂等，裸 `/team` 继续切换，命令等待状态变更完成；定向回归 1 pass / 0 fail。
- Gateway 的 `get_state.modes` 与 `mode_changed` 补上活动 Team 状态，避免 Team 已启用但客户端读不到；真实 AgentSession + wrapper 进出状态与事件回归通过。
- Active Team surfaces（REQ-098，定向检查通过，整体仍部分）：`/team hub` 读取源会话绑定的 Vibe worker 与 mesh Team/mains 房间；持久 TUI Hub、worker observer 返回保留选择/搜索，Studio Team 默认导航读取活动关系图；旧 Super Team 数据保留。
- 逐消息来源（REQ-100，ADR0063）：用户/IM 保持右侧 user 气泡，Agent 保持左侧；来源取每条持久entry，Web/TUI/IM不按当前绑定重标旧历史。即时、steer、followUp、aside实测live/persisted一致；完整外部平台验收另列。

### 1.5.2（2026-11-12）
- **性质**：exact owner-review GitHub assets 构建（ADR-0033）；npm 仍为 1.5.1；不是 1.6.0 稳定声明。
- **上游基线**：OMP `v18.19.0`（tag `04cd1a7549a02d62ad1d24826198d52507595683`，merge `f2ad635e0142bf9c64b8fe8253683da4430698a7`，基于 `ddb44711b5d`）。
- **发布范围**：17 个 VERIFIED REQ + 5 个 Accepted ADR（0005/0008/0033/0034/0035）；这是资产验收范围，不等于对全部历史 REQ 的重新验证。新增/修复/移除条目见下方各未发布小节。
- **安全相关**：2FA step-up 单次验证修复；IM 密钥掩码/写入语义与 ADR-0030 权限边界。
- **未发布/暂挂**：Android、桌面新开发、音频、Work Studio 多终端管理页（ADR-0034）；QQ/WeCom（ADR-0035）；不列入 1.5.2 资产。未验证的 E2E/held 项不作为资产验收证据。

### 发布勘误（未发布）
- **已发布的 1.5.1 段落不可改写**：`### 1.5.1` 及其条目保持原样（包括 #297 的 logo 归属），不回填、不搬迁历史；勘误只写在本 Unreleased 段落。
- **以下变更合并在 1.5.1 tag 之后，并未随 1.5.1 发布**：#304（Studio capability matrix）、#307（desktop window controls）、#318（Electron 45）、#319（html-report 技能）、#320（release freeze）、#321（model visibility）。它们只在后续内部构建/1.6.0 中生效；1.5.2 只在 exact owner-review override 下发布 GitHub assets，npm 仍为 1.5.1；1.5.3–1.5.10 仍是 code-only 内部 tag，不发布资产或 npm 包；1.6.0 仍需 owner 明确批准后才公开发布。

### Team Hub headless 与成员命令（未发布）
- `/team hub` 新增 headless/ACP/IM 纯文本入口：`resolveTeamEntry` + `createTeamHubDataSource` 复用真实 Team DB 快照（PM/工程师/房间/选中房间事件/任务），不新增 backend、agent 或伪造状态。空 Team 只输出真实 CLI next steps；DB row 缺失保留真实 warning。
- 新增 `zetacode team room member add/remove`，复用既有 `addRoomMember`/`removeRoomMember` 与 PM ownership 规则；TUI 空 Team 指引补上 member 命令。
- 实测：真实 fixture 在 PM cwd 无 `--root` 创建房间/成员/发事件/任务；ACP `executeAcpBuiltinSlashCommand` 返回 `{consumed:true}` 并显示真实 row/event/task；团队窄测试 37/0。
- `/lead`（`/pm`）补 headless `handle`：复用 `AgentSession` 的 Lead mode 服务，进出均走同一 PM workspace/工具集/冲突校验，不启用 Vibe；真实 ACP dispatch + tools 恢复测试 7/0（ADR-0032）。

### 移动端安全入口（未发布）
- 修复手机 Work Studio 的 Settings 入口缺失：File、侧栏 OMP 菜单与 Zeta 菜单此前在 mobile 上隐藏 Settings，现仅隐藏 diagnostics；手机实际 `surface=mobile`（iPhone UA、390px、coarse=true）可点击进入 Settings → 身份与设备。
- 安全能力矩阵在 mobile 上保持发布策略：设备列表/pairing pass-through、TOTP read-only（首绑仅本机）、remote token/device revoke/enroll 隐藏；删除 `remote-token=hidden` 时仍渲染 Rotate/Revoke 的错误，配对 QR 在隔离 fixture 实际显示成功；mobile 契约测试 14/0。
- **2FA step-up 单次验证修复**：真实 mounted `AuthStepUpBoundary` + `createStepUpFetch` + repo-local 远端身份 fixture 实际得到 command 403 → 弹窗 → verify 200（一次）→ replay 202；修复前 boundary 与 wrapper 各 verify 一次，第二次 401 导致命令不重放。boundary 现在只收码，wrapper 独占 verify+replay，server replay protection 不变。既有 remote socket 2FA fixture 2/0；custom-prompt 协议测试 4/0；新增 browser-bucket mounted regression 2/0（真 Chromium + 单次 consume server：旧 double-verify 路径会因 verify=2/accepted=0 失败，正确路径 verify=1/protected=2/accepted=1，wrong-code 不 grant）。完整 App 手机 remote 2FA 与原生设备配对仍待 E2E。

### 平台 CLI / IDE 运行边界（未发布）
- **Android Tier1 CLI**：Gradle 8.9 wrapper、`BUILD SUCCESSFUL` 39s、11 JUnit 0 fail、debug APK 已签名（sha256/证书见 `local://android-cli-build-evidence-20261112.md`）；package `com.zeta.android` min26/target35/compile35。未接 device/emulator，release 仍 unsigned/frozen。
- **ASCII `!` 指令优先**：workspace/agent/team/session/help 用户入口统一推荐 ASCII 感叹号；全角 `！` 继续由既有 `normalizeFullWidth` 归一化；旧 `@` 别名继续兼容但不推荐。真实 router tests 22/0/121 expect，独立 final-accept 的 SessionRouter/WebConfig/AgentRegistry/TeamDb fixture 验证 EN/ZH、fullwidth、`!workshop` fallback、agent/team/session state；未声称外部平台全链路。
- **robzeta Windows 离线 CLI**：懒加载 POSIX `fcntl`/`grp`、Windows queue-root guard；offline paths/replay/status 19/0、config 31/0、真实 triage/replay SQLite 通过；生产仍按 POSIX/Linux-root 边界，不声称 Windows 生产已验证。
- **TermIDE walker**：`require_git(false)` 尊重 git root 外 ignore，Windows-only slash normalization；post-fix nextest walk 2/2、三 IDE crates 66/66（3 leaky 已记录），doctest RC0。后续 Esc/JSON/TODO/Git 实测见下条；旧“未打开/早于 fix”表述已由当前实测取代。
- **TermIDE Esc preview/commit fix**：IdePage 为 transient preview 与 commit box 设置 `captures_escape`；`a189d4385b6` 后 panel-ide 52/52（3 leaky），GNU rebuild RC0 28.84s，doctest RC0 0 examples。实际 pyte 屏幕：JSON tree 值/Esc 退出/折叠、TODO scan/sample jump、独立 Git `[Diff]` hunk 通过；组件级 inline `OpenGitDiff{README.md}` smoke 通过（只显示 `README change`、不含 `SECOND change`，用后删除），`GitDiffPanel::new_for_commit_file` 真实单提交双文件 smoke 1/1（README hunk 在、第二文件不出现，用后删除）；永久 `panel-git-log` per-file filter 与 1200 commits scrolling 测试通过。完整 App IDE lower Git mouse focus/per-file history UI paging 未验，不宣称。

### Owner 范围暂挂（2026-11-12，未发布）
- **Android**：原生开发与正式发布资产再次挂起（用户原话「安卓这边可以先挂着，等我后面开，反正现在接口有就行了。我们安卓什么时候开发都没问题」）。既有 Android 源码/CLI 接口/Gradle + 11 JUnit + debug APK 证据保留，不装设备/模拟器、不建 release key、不把 APK 作为任何 release 资产；恢复条件为 owner 重新开启 Android。
- **桌面新开发**：暂挂；既有 Electron 45、打包源码与 SSH bridge 源码保留，不把已实现代码改回“缺失”。SSH 真实目标验收由另一 worker 继续复查。
- **音频/TTS/STT/系统麦克风/桌面音频**：继续暂挂（用户原话『STT TTS、系统麦克风与桌面音频一直暂挂，暂不开发』）；保留既有 capability gate/host bridge 证据，不新增媒体功能或安装音频服务商。
- **Work Studio 多终端管理页 + ELYTerminal 参考**：暂挂且架构未裁决（扩展 zetaide vs 复用旧 zetawork TUI 前后端渲染）；ELYTerminal 仅作公开参考，不作为依赖。现有多标签终端（`TerminalPane`/`terminalSessions`，最多恢复 4 个标签）保留，但 Orca 式左侧多终端管理专页尚未存在、未开工。旧 TY/TUI PR 不合并、暂挂。
- 决策记录为 ADR-0034；roadmap 的“Owner holds (2026-11-12)”与 ledger REQ-018/030/066/089/090 同步。暂挂项不算完成，不作为 1.5.2 资产验收证据。

### QQ / WeCom 通道暂挂（2026-11-12，未发布，docs-only）
- **QQ 与 WeCom 通道暂停**：第三方 OneBot bridge 生态不可用；QQ 官方接口需要公网回调 + 固定出口 IP 白名单，个人电脑/动态 IP 不满足；WeCom 两类接口都涉及 IP/企业/开发者/用户准入白名单，实际可用性不如飞书。现有 OneBot v11 源码保留、行为不改，但不承诺支持、不做 live 验收、不作为 release 资产；不打包/自动安装 bridge，不新增官方 QQ adapter；WeCom 保持无 adapter；飞书为现有企业通道，TIM 仍 PLANNED。
- 文档记录 ADR-0035、roadmap Owner holds、ledger REQ-091、`docs/channels.md` 与 `docs/gui-im-channels.md` 的 owner-pause 说明；未改代码/测试。

### 1.6.0 公开发布准入（2026-11-12）
- 用户明确：只有全部计划内开发有逐项证据、用户在 1.5.x 亲测全部功能并确认稳定、手机全部开发且真实设备流程验收、SSH 真实目标功能完整、无未解决 known bug 后，才考虑 1.6.0；未验/held/blocked 不能算 100%。当前不授权 1.6.0 tag/bump/publish/PR/main-merge，1.5.1 冻结与 1.5.3–1.5.10 code-only 不变，1.5.2 仅按 ADR-0033 exact owner-review override 做资产验收；ADR-0006 仅由 ADR-0033 对 exact 1.5.2 取代，owner exact-version override 仍是最后机械门。本轮 owner 已明确先进行 upstream tag 合并和 1.5.2 资产验收；这不是 1.6.0 的 tag/bump/publish/PR/main-merge 授权。详见 `document/release.md` §1.6.0 readiness。

### 本地工作树/缓存清理（2026-11-12，未发布）
- 在用户授权下只处理仓库内、已合并且 clean 的 3 个旧 worktree/分支：`fix/browser-relay-hello-race`（`c1f6c6c6a79`）、`feat/ci-buckets`（`06671d0b7860`）、`feat/device-account-ux`（`509e4390233b`），no-follow logical 合计 5,116,494,208 B；worktree 数量 120→117、本地 heads 128→125。
- 先经 `bun scripts/safe-remove-tree.ts` 删除 junction/`node_modules` 链接（分别为 18/18 links），再 `git worktree remove` 与 `git branch -d`；未使用 `rm -rf`/递归 PowerShell。登记先写“待删除”（`f695f93ad1fd`），结果证据单独提交（`b3cc7077c559`）。
- 仅清 19 个 Git 识别的 `tmp_pack_*` garbage，pack 目录 3,763,768,558→3,690,089,703 B（−73,678,855 B）；未执行 repack/gc/prune/reflog expiry，未动 pack/idx/promisor。
- 保留 integration、owner-review、用户/park/dev/backup/sync/release/report-*、root `main` 与外部缓存；未见并发写入，未杀用户进程。

### Agent 自建插件与页面宿主（未发布）

- **会话内开发插件**：主代理可在 `<agentDir>/plugins-dev/<session>/<name>/` 里 scaffold / validate / load_dev / reload / discard 一个自写插件；文件不写仓库、不改全局 settings。`validate` 对 session/插件根、manifest 入口和相对 import 做词法 + `realpath` containment，junction/symlink 逃逸直接拒绝；dev 包必须声明至少一个 `extensions` 入口，tools/hooks-only 清单返回明确错误而不是让 `load_dev` 静默失败。`load_dev` 把扩展工具与命令绑进当前 runner，回合结束检测文件变化后重载并移除旧 runner 注册，失败保留上一版。promote / export 只由用户通过 `zetacode plugin promote|export` 执行，提升到 `~/.zeta/agent/plugins/<name>` 后需重启；`plugin dev cleanup` 清理过期会话目录。YOLO 仍是默认审批，未新增插件级审批、沙箱或安装通道。
- **版本化页面宿主**：`plugin.json` 的 `ui.panels`（`kind: "html"`）现在决定可挂载页面，网关 `GET /api/plugin-pages` 列出清单、`GET /api/plugin-assets/<plugin>/<path>` 提供受 containment 保护的包内资源；资源 URL 携带 `?cwd=<project>`，iframe 导航无需 Studio 的 `x-zeta-cwd` header 也能解析项目级插件根。Studio 的 `/plugins/view/<plugin>/<entry>` 以 sandbox iframe 打开页面，注入 `window.__zetaPage` v1（ready / callTool / getContext / subscribe / notify / resize）；`subscribe` 当前返回 `UNSUPPORTED_SUBSCRIPTION`，写操作只走 `callTool`；工具必须属于该插件、在当前会话启用，并经既有 tool wrapper/审批执行。HTTP `/api/*` 继续是只读数据面；dev 页面在 promote 前不预览。

### zetaide 工具（未发布）
- **Git 中心逐文件闭环**：History 在切换标签页/关闭标签页/点击标签页时重新指向当前文件（此前只在首次打开历史时设置过滤）；新增 `L` 键按需读取下一批（标题在仍有历史时显示 `L older`），已读行只追加不重建；`panel-git-log` 的 `d` 现在把文件过滤一起交给 diff；新增 `GitDiffPanel::new_for_commit_file`，app 事件按「提交 + 文件」优先匹配，不再退化成工作区 diff。IDE 内的 `OpenGitDiff` 改为在编辑区以预览面板内联渲染，`Esc` 回到文件。二进制 diff 显示 `binary file — no textual diff`，重命名沿用 `rename to` 的新路径，空结果画 `no changes to show`。
- **JSON Viewer（只读）**：`panel-ide` 新增自包含 JSON 解析器，数字按源码文本保存（大数/指数不经过 `f64`），字符串保留原始转义；树可折叠、语法错误显示行/列，`c` 复制值、`p` 复制 JSON Pointer，绝不写回文件。`Ctrl+J` 打开当前文件。
- **TODO Scanner**：复用 `termide-walk` 的 git-ignore walker 与 `termide-core::util::is_binary_file`，跳过二进制与超过 1 MiB 的文件，结果上限 2000，支持取消；`Enter` 通过 `OpenFileAt` 跳到真实编辑器行列。`Ctrl+D` 打开。
- **未验证**：完整 App IDE lower Git pane 的鼠标焦点与 per-file history UI paging 未验（winpty 鼠标焦点不可用、SGR button click inert）；组件 inline smoke 与永久过滤/滚动测试已过，仍不宣称全 App E2E。完整 App 手机 remote 2FA/native 设备配对与 SSH 真实目标仍待。

### IM 运行时 UI（未发布）

- **按实例管理 IM**：Studio 新增 IM 运行时页（`web-app/src/studio/settings/ImRuntimePage.tsx`，导出给 Studio 路由挂载），消费冻结契约 ADR-IM-0007：`channels.instances` / `remote.imBindings` / `imAgents`。同一平台多实例、实例 id 命名空间、note、启用/停用、平台校验、每实例微信二维码/重连/解绑；密钥读取一律 `••••`，写入语义为“留空保留 / 显式清除写 null / 填值替换”，掩码不回传。
- **绑定**：实例 + 聊天/线程/用户 + Agent Profile + target（workspace / team-pm / engineer）+ session + **answer/mention/observe**；mention 只在本实例被 @ 时回复、不自动回复，answer 每 (platform,chatId) 唯一。显示 needsReview 与 target-unavailable 原因并阻止保存到不可用目标；写回时剥离 UI 展示字段。
- **Agent Profile**：persona（inline/file/workspace）、模型、位置、工具白名单（builtin/extensions/MCP/customTools/skills/commands，空=不允许、不继承环境工具）与记忆后端；`capabilities` 已从 schema 删除，页面不提供权限开关也不标示未建模权限；运行身份含 bindingId，由后端计算展示。
- **Bot 状态**：读取当前绑定/会话/模型/answer-observe/语音能力与命令示例，实例级发送测试（409 ambiguous 待后端给候选实例）。
- **TUI `/channels`**：新增管理页（instances/targets/bindings、needs-review/unknown-target）与 `enable-instance`/`disable-instance`；只读 v2 `channels.instances`/`remote.imBindings`，不再合成旧 platform path（未迁移时明确提示执行后端迁移）；任何 token/secret 不进入快照或 transcript。
- **边界**：后端实例契约在 `feat/report-im`（041e8c0），本切片为本地集成；SettingsPage 接入 `imRuntime` 分组与命令面板；App.tsx 只增加 legacy `channels` 深链别名；真实浏览器交互验证见 final-accept @ `f3511fc8`（实例编辑/保存 PUT HTTP 200、`Instance saved.`、持久化到 web.yml、reload 保留、console/pageerror 无 #185），pre-fix #185 未重新复现；验证不要求生产凭据。
- **Settings 收敛（2026-11-12）**：删除 legacy「IM 渠道」设置组、tab 与命令面板 `set-channels`；`app.settings:channels` 与旧 `zeta.settingsIntent` 统一别名为 `imRuntime`。`ImChannelsPane` 保留为历史组件但不再挂载，不再向用户展示 Discord/QQ「凭据不可用」；QQ/Discord 凭据只在实例编辑器的统一 credential fields 中配置，仍走 `/api/channels/instances/<id>/validate`，不新增第二套 credential store。设备/2FA 仍在「身份与设备」。
### Work Studio 诊断（未发布）

- **系统 Runtime 不再被误报为未安装**：当 Host 自身就是运行中的 `compatible-system` Runtime（源码/开发构建）时，诊断页显示「系统 Runtime 运行正常（未托管）」、托管卡片「系统 Runtime（未托管）」、签名「不适用（无托管制品）」、上游「本机 Runtime · 无上游记录」；`runtime.install` 与 `runtime.ensure` 能力分开渲染，不再给出必败的 Install 按钮，也不再弹「无法确认 Runtime 工件通道」。运行中的托管 Runtime 缺少安装记录改为黄色提示，launch/handshake/断连失败保留自身错误文案。

### 桌面安装包体积（未发布）

- **Electron 版减重 ~165 MiB**：内核二进制已把本平台 native addon 以 zstd 帧内嵌（`packages/natives/scripts/embed-native.ts`，首次运行解压到 `~/.zeta/natives/<版本>/`），`prepare-runtime.mjs` 仍把 `.node` 再复制一份到 `resources/zeta`，1.5.1 Windows 安装树里重复了 124.1 MiB。现不再随包复制，与命令行版发布物保持一致。
- **Electron 语言包收敛**：`electron-builder.yml` 新增 `electronLanguages: [en-US, zh-CN]`，不再随包 55 个 `.pak`（安装后 42 MiB、安装包约 10 MiB）。
- **实测**：1.5.1 安装树 744 MiB（约 780 MB）、NSIS 安装包 250 MiB；同配置重建后 572 MiB（本机内核，比发布内核小 6.8 MB）、安装包 192 MiB；换回 1.5.1 发布内核约 579 MiB / 195 MiB。
- **回归防护**：新增 `desktop/scripts/packaging-budget.mjs`（`package-desktop.mjs` 打包后校验：`resources/zeta` 不得出现 `.node`，`locales/` 只能有 `en-US`/`zh-CN`），附 4 个单测；违反即打包失败。

### 会话可见性与删除（未发布）

- **统一隐藏 / 移除 / 删除语义**：隐藏对话只写共享元数据（`session-visibility.json`，按会话 id），转写与产物不动；隐藏文件夹写 `resume-projects.json` 的 `hidden` 标志，从 Work Studio 默认项目列表与 TUI 目录默认视图消失，但不删除 checkout 或会话；移除项目只删注册/分组记录（`registered: false` / `unregisterProject`），不碰转写；删除对话由 TUI 选择器与 `DELETE /api/sessions/:id` 共用 `session-delete.ts`，默认移入 `<agentDir>/trash/sessions` 回收站，并清除该会话的隐藏/固定元数据。
- **TUI**：resume 选择器默认显示全部，新增 `h` 隐藏/取消隐藏、`v` 显示已隐藏项（不重新扫描目录），项目/文件夹菜单同样支持隐藏。
- **Work Studio**：侧栏与历史默认隐藏共享隐藏项；项目行 `⋯` 只保留「隐藏文件夹」，会话行 `⋯` 只保留 Fork 与「删除对话」（确认后走同一 `session.delete`），删除 `更多（暂未实现）` 占位按钮。
- **API**：新增 `workspace.hide`（`{ workspaceId, hidden? }` → 共享注册表）和 `history.list` 的 `includeHidden` 开关；`projects.list` / `history.list` 默认过滤隐藏项。
- **文档/测试**：`docs/session.md` 记录四种操作的边界与两端显示策略；新增共享可见性、目录过滤、隐藏偏好和共享删除的聚焦测试。

### Work Studio 默认头像（未发布）

- **默认 Zeta/AI 头像改用产品标记**：对话消息头（原 18px `π` 角色徽标）与 Agent Hub 主对话横幅（原 message 图标）改用概念 04 Cluster 标记；≥32px 用双块簇，16/24 用单块 LZ 回退（`zeta-mark-16.svg`），带细描边、无障碍名称与资源缺失时的内联回退。PM/工程师/子代理等角色图标、项目/文件夹图标和操作员本人头像不变。

### 品牌文案清理（未发布）

- **Work Studio / `zeta-web` 文案去上游名（#306）**：诊断「会话与维护」此前仍显示「执行 OMP 原生导出与清理」「范围为本机 OMP 数据目录」——渲染器切换只清理了 `web-app/`。本版把 `web-ui/` 两套 Studio 文案（各 42 条，保持两份逐字节一致）与 shell 目录统一为 `Z Work Studio`（产品）/ `Zeta`（运行时），批准卡、历史、设置、技能分享、技能与预览 fixture 同步；文案里的 `~/.omp`、`.omp/` 路径改为 `~/.zeta`（配置根即 `CONFIG_DIR_NAME`），`omp login` / `omp models refresh` / `omp agents unpack` 改为 `zetacode …`（产品没有 `omp` 二进制），助手徽标 `π` 改 `ζ`，演示项目名 `omp-web`/`omp-studio` 改 `zeta-web`/`zeta`，演示仓库与更新 URL 指向本仓库，技能注册表 fixture 改 `skills.sh`。CLI/TUI 侧同步修正 MCP 向导、setup、设置、`ps`、更新/changelog 提示、浏览器与会话迁移报错、凭据来源标签与 catalog 的 GitLab 登录说明（`rules.json` 重新生成）。
- **文案守卫**：新增 `web-ui/scripts/check-studio-naming.ts`（两条 CI 工作流都跑），扫描 locale 值与 JSX/字符串文案，冻结项（协议名、`OMP.*` 中继方法、`omp:` scheme、IndexedDB/CSS/事件名等）逐条列入允许表；`web-app` 守卫补上 `className` 行上的 JSX 文本（此前漏掉一个 `omp-web` 演示标签）；i18n 品牌测试同时禁止小写 `omp` 与上游项目名。上游出处注释与 MIT 归属保留原名。

### Team 技能分配（未发布）

- **PM → 工程师技能分配**：Team 数据库新增 `agent_skills` 表（schema v4；`team_id`/`pm_id`/`engineer_id`/`skill_name`/`source`/`qualified_name`/`assigned_by`/`created_at`，按工程师+技能唯一）。Lead 模式新增 `engineer_skills` 工具（`list|assign|remove`），PM 只能操作自己名下的工程师，拒绝 PM 自身与其他 PM；只接受已发现技能名，无路径参数。分配在工程师会话启动/恢复时以隐藏 autoload 提示注入，每次转写只注入一次；运行中的工程师需 `/reload-skills` 或重启，不做热重载。插件/注册表来源（可带 hooks/tools）为高风险，需操作员在 `team.skillAllowlist` 放行；官方/自写技能默认允许。删除只停止后续注入，不回收已加载内容。

### Team 工作队列（未发布）
- **持久任务队列**：Team 数据库升级到 schema v5（随后 v6 增加 bootstrap journal / room subscriptions），新增 `tasks` / `task_events`。PM 创建并指派任务，工程师（含 `execution = vibe`）用租约认领；`pending → claimed → review → done`，另有 `rejected → pending` 与 `cancelled`。认领以 `revision` 比较并交换，同一任务只能有一个 owner；租约过期可被同 PM 的其他工程师回收。任务与事件在同一 SQLite 事务提交，进程重启后状态、owner、租约与事件全部保留。
- **REQ 关联**：任务标题/正文与 `--req` 中的 `REQ-*` 仓库台账 id 会合并到任务并在每个事件留存；`task comment` 可追加只读审计备注。
- **CLI**：新增 `zetacode team task create|list|show|assign|claim|renew|release|submit|complete|reject|cancel|comment`；`task list` 显示状态、owner、租约与 REQ id。Lead 工具面与 Team Hub 本版不变（最小完整切片走 CLI）。
- **doctor**：修复 `room.member` 对已登记 Secretary 的误报；新增任务 PM/assignee/owner/lease/event actor 校验，过期租约只告警。
- **设计**：`document/team-task-queue.md` 记录 `/initzetateam` 的 plan/apply/journal/回滚/doctor 预检依赖顺序；IM 每 Agent 绑定未在本版实现。

### Team 引导、实时房间与任务 worker（未发布）
- **事务化 `/initzetateam`**：新增 schema v6 `team_bootstrap_runs`/`team_bootstrap_steps`。plan 在任何写入前校验无主根（非 Git、无 `AGENTS.md`、无嵌套 Git）、目录空、名称/路径/branch 冲突与 DB 冲突；apply 写前重新 preflight，每步写 journal，崩溃后以持久行/marker adopt；失败可 resume 或 rollback。只删除本 run 创建对象：dirty worktree、移动的 HEAD、增加文件的 clone 保留 DB 行并报 `rollback_failed`，不使用 force，不跨 junction。默认创建 coordination、PM 房间、binding 与指定工程师；`--engineer-only` 在既有 Team 上走同一流程。
- **房间实时投递**：新增 `room_subscriptions(accepted_through, read_through)`。`room post` 通过既有 `IrcBus`/mesh 投递给已订阅的在线成员；按 seq 最旧优先、失败 seq 不跳过，accepted 用 CAS 单调推进；`read` 只由显式 ack 推进，`queued` 不当作 accepted。离线成员在会话启动时由 `deliverPendingRoomEvents` 补投。
- **Team Hub**：新增 `TASKS` 列表/详情与 claim/renew/submit/complete/reject/cancel；房间 `m/M` 增删成员、`K` 切换 kind（pm/coordination/room）。
- **任务 worker**：新增 `/teamworker on|off|status [normal|vibe]`，仅限 engineer worktree 会话；mode 必须与 DB `execution` 一致。会话忙时不认领；只在本会话 idle 后排队一次真实 follow-up turn，等 `agent_end` 终态后才 submit；租约丢失 aborts execution，不能 submit/release 新 owner；review 不自动 complete。无 Vibe 自动启动、无后台 daemon。
- **文档**：`docs/team.md` 记录 runtime init/rollback、room accepted/read ack、task worker 与 Hub 动作；ADR 草稿 `local://team-adr-bootstrap-live-delivery.md` 由集成编号。

### 自定义命令执行策略（未发布）
- **命令级 agent/model/template（REQ-052）**：Markdown 与 TypeScript 自定义命令都接受 `agent`、`model`、`template`。执行时按名称解析已发现 agent，把其 persona 追加到本轮提示、把工具面收窄为「会话已有工具 ∩ agent 工具」；agent 声明 `spawns` 时把其允许名单交给 task 既有 spawn policy，名单外的子 agent 会被拒绝；`model` 走与 `--model` 相同的选择器解析，缺省时按 agent 的 model 列表依次尝试。未知 agent、无法解析的 model 在 handler 与模型请求之前明确报错；`template` 取代 Markdown 正文，TypeScript 命令可只给 template 不给 `execute`。优先级是命令 `model` > agent model 列表 > 当前会话 model，命令轮结束（含异常）恢复原 model、思考等级、persona 与工具面。流式运行及 plan/goal/vibe/lead 模式内拒绝带选择器的命令，不做隐式叠加。Codex/OpenCode 发现路径不再在剥离 frontmatter 后丢失这些字段。

### 最终运行时缺陷修复（未发布）

- **事件 socket 与 receipt**：Studio 在 bootstrap 成功、`studio_session` 写入后才订阅 `/api/v1/events`，避免 fresh cookie 下 socket 以无 session 身份 attach 导致 receipt 丢失；command 202 后 UI 收到匹配 `command.receipt` 并清除 busy。
- **IM 实例保存**：`ImRuntimePage` 移除 loader 对 `botInstance` 的自触发依赖；Save 不再触发 React #185，真实浏览器 PUT HTTP 200、持久化、reload 与 console 干净。
- **Team 房间即时刷新**：Post 在 durable receipt 后调用 open-room loader，零序列房间轮询执行完整读取；空房事件在收据后约 56ms 出现，无需切房。
- **Team IM transcript id**：`/api/im/sessions` 增加 additive `transcriptSessionId`（transcript header id），Team IM 用它读取真实 transcript；registry 键 404 保持诚实，缺失 transcript 显示空态，不伪造消息。
- **验证**：上述修复在 `f3511fc8` 由 final-accept 独立真实 host + Chromium 复验 PASS；`check:ts` RC 0、`check:adr` 18、`check:reqs` 88 行、`web-app` tsc/build 通过。公开发布与 Android/desktop/voice 等硬件验收仍未完成。

### 1.5.1

- **Work Studio 浏览器终端（#282）**：Studio 界面通过网关 PTY 在浏览器里跑真实终端（xterm.js），支持选择/创建 shell profile（shell、参数、工作目录、环境变量）、实时调整 PTY 尺寸、导航后保留会话列表，并在断线后重连回放而不是留下死面板；profile 由服务端校验，不能越出工作区根。
- **TUI `/channels` 与安全配对锁（#283）**：列出已配置 IM 渠道及其实时健康（状态、详情、最后错误、起始时间、最后入站），执行 `login`/`status`/`logout`/`unbind`，并按渠道加配对锁，避免两个进程同时配对同一账号；后端 attach 的客户端会拒绝该命令，把配对留给持有进程。
- **`/cd` 目录切换（#287）**：TUI 内新增高频 `/cd` 命令；无参数打开只列目录的文件夹选择器（Windows 显示真实卷、驱动器类型与卷标，A:/B: 仅在系统存在时出现；POSIX 读 `/proc/mounts`），支持固定目录、输入过滤、键鼠选择，`Ctrl+P` 固定、`Ctrl+R` 在该目录上打开 `/resume`；`/cd <path>` 等价 `/move`。切换会把会话文件与产物迁到目标桶并重绑项目设置/记忆/插件/技能/命令，失败整体回滚；主目录启动仍保留 `~/tmp` 工作区并在启动提示中说明。
- **Work Studio IM 渠道设置（#286）**：一个面板统一 WeChat、Feishu、Telegram、Discord、QQ：实时状态、微信扫码登录、token 类适配器的凭据录入、聊天绑定（`remote.sessionMappings`）与工作区/机器人会话选择；读写与 CLI 相同的 `web.yml`。
- **Discord 与 QQ OneBot v11 适配器（#288）**：Discord 走官方 Bot API（Gateway v10、`MESSAGE_CONTENT` intent、服务器频道/私信、@提及与回复触发、附件大小上限、2000 字分块、429 处理、断线重连、健康状态）；QQ 为通用 OneBot v11 客户端（正向/反向 WebSocket、Bearer token、`echo` 关联、群/私聊、图片、重连、`get_status` 探活）。两者默认拒绝启动，必须先配置 `channels.discord.allowedChannels` / `channels.qq.allowedGroups|allowedUsers`；`zetacode channels login discord|qq` 先验证后落盘。**QQ 桥全部 BYO**：不打包、不下载、不安装任何桥；NapCat、LLOneBot 由用户自行运行，SnowLuma 标注为实验性并指向社区镜像；桥的许可证与账号风险自负。
- **按设备令牌的远端鉴权（#285）**：配对为每台设备签发独立的 `zdt_…` 令牌与注册表行（标签、平台、scope、创建/最后活跃），可单独列出与吊销；轮换机器级 `remote.token` 不再让所有已配对设备掉线。令牌仅以哈希落盘，注册表损坏时设备令牌 fail-closed，loopback 与机器令牌仍可用。
- **设备 2FA / TOTP（#292）**：RFC 6238 注册、十个一次性恢复码、`/2fa` 命令面、可配置 `required` 策略，以及按设备校验（远端写 12 小时、吊销设备/轮换 token 等敏感操作 10 分钟）；注册仅限本地或最近验证过的写设备，避免被盗 token 装上攻击者的第二因子。密钥位于 `<agentDir>/auth/totp.json`，权限 `0600`。
- **大会话回放窗口（#284）**：resume 时只水合有界窗口，数千条转写不再在首帧前整份加载；滚动时再分页补入。
- **TUI 子代理进度合并（#289）**：`task` 批量生成的进度合并为每 100 ms 至多一个累计快照，宽扇出不再为每次 spawn 报告重建并深度 sanitize 整张卡片；终止快照仍立即发布。
- **启动/性能（#280）**：插件注册表（Claude Code、agent、Zeta）的祖先遍历与 project/cwd realpath 每项目只解析一次，而不是每个能力面各解析一次，减少技能与斜杠命令发现中的重复文件系统工作。
- **Team（1.5 线）**：无主 Team 根、数据库驱动的 Hub/房间、`/lead` PM 模式、PM Secretary 与 Studio Team 图自 1.5.0 起交付并在本版保持不变；1.5.1 不含 Team schema 变更。
- **官方技能 `adr` / `prd`（#293）**：随包新增架构决策记录（ADR）与产品需求文档（PRD）两个官方技能，包含模板、判定与交叉引用，`grill-me` 也指向它们；与 `docx`/`pptx`/`xlsx`/`pdf` 同一发现路径，合入 1.5.1 一并发布。
- **文档/i18n（#290/#291）**：渠道、桌面与远端文档指向 Work Studio IM 面板；`/channels` 描述与 CLI 帮助由 i18n 目录支撑，帮助清单按 Discord/QQ 新 flag 重新固定。
- **品牌：新产品标记（概念 04 Cluster）**：主标记、应用图标、favicon、托盘/PWA 图标换成两枚圆角方块（teal L、coral Z，2.5u 透明间隙，平涂无渐变/阴影）；**≥32px 用双块簇，16/24 用单块 LZ 回退**（`assets/zeta-mark-16.svg`）。旧标记保留为 `assets/legacy/*-lz-legacy.svg`，落选概念 01/02/03/05/06 与概念板存档于 `assets/archive/logo-2026/`，均不参与构建；启动字符画 `ZETA_LOGO`/`ZETA_WORDMARK`/`ZETA_SUBLINE` 不变。
- **未完成（不要当成已交付）**：**没有 Android 原生应用或 Tier 1 移动客户端**——移动端只有浏览器 UI 与 Work Studio 浏览器版，路线图中的轻量 WebView 外壳未构建，不存在 APK/AAB 或应用商店包；**聊天 → PM 的 `agentId` 持久绑定未做**，聊天绑定目前只映射到工作区别名或机器人会话，设置面板的该列标注“未实现”且从不写入；**2FA 密钥只有文件系统保护**（`0600`，无 OS keychain/TPM），也没有 WebAuthn/passkey 第二因子；**远端 Work Studio 的设备 token 注入仍未端到端打通**，仍需通过 URL fragment/localStorage 手动携带配对令牌。

### 1.5.0

- **IM 渠道扩展**：新增 **Discord**（官方 Bot API：Gateway v10 + `MESSAGE_CONTENT` intent、服务器频道/私信、@提及与回复触发、附件下载、2000 字分块、429/断线重连、健康状态）与 **QQ**（通用 OneBot v11 客户端：正向/反向 WebSocket、Bearer token、群/私聊、图片、`echo` 关联、重连与 `get_status` 探活）。两个新平台**默认拒绝启动**，必须先配置 `channels.discord.allowedChannels` / `channels.qq.allowedGroups|allowedUsers`；`zetacode channels login discord|qq` 先验证后落盘。QQ 不打包、不自动安装任何桥（NapCat / LLBot / SnowLuma 由用户自行运行，许可证与账号风险自负）。
- **Zeta Team 落地（无主 Team 根）**：`zetacode team` 新增无主 Team 根（`<root>/.zeta/team.json`；不是 Agent、没有 `AGENTS.md`/Git/Team 根会话）、PM 工作区（`pms/<pm>/`）、规范基础仓库（`repos/<repo>/`，也可用 `repo link` 就地登记）、PM↔仓库绑定、工程师与真实链接工作树（`home` + 每任务）位于 `worktrees/<repo>/<pm>/<engineer>/`；一个 SQLite Team 数据库（默认 `~/.zeta/data/zeta.db`，`ZETA_TEAM_DB` 可覆盖）记录 teams/PM/repos/bindings/engineers/worktrees/rooms/agents，`team doctor` 报告磁盘标记与数据库漂移。没有 team-wide Agent。
- **Team Hub**：在 Team 根或 PM 工作区直接启动 `zetacode` 打开数据库驱动的 Hub（房间、PM、工程师；房间显示类型/归属/成员数/最新 `seq`，工程师显示记录的 execution 与工作树），`r` 重载、`s` 以真实成员身份发帖、`/` 过滤；Hub 不创建会话或转写，也不伪造 Agent。显式会话启动（`--continue`/`--resume`/提示词等）仍进入普通编码。
- **DB-only 房间**：PM 房间、共享 coordination 房间与自定义房间只是数据库行（`rooms`/`room_members`/append-only `room_events`），带主机分配的单调 `seq`、`@提及` 与回复链；`room_read`/`room_post` 与 Hub 发帖都不会写入会话 JSONL。
- **Session origin 与恢复分组**：Team 位置内创建的会话写入 `origin: team`（team/pm/engineer/repo/room/workspaceAlias）；个人作用域的 resume/list 默认隐藏 Team 行，Team 作用域按 Team → PM → 工程师 → 仓库 → 会话分组。修复索引行丢失记录 cwd 导致会话漂移的问题（#274）。
- **Lead（PM）模式**：`/lead`（别名 `/pm`）在已登记的 PM 工作区运行 PM 主 Agent，工具面仅 `read`、可选父级 `todo`、`room_read`/`room_post`、`secretary`，以及按配置提供的 `channel_send`/`board`/`calendar`；在工作树、基础仓库或 Team 根会被拒绝，与 plan/goal/vibe 互斥，退出恢复原工具面。
- **PM Secretary**：每个 PM 一个持久 keep-alive 子 Agent；`secretary spawn` 幂等创建，`secretary send` 继续同一会话；Team 数据库持有其行与可恢复转写，工具仅 `read`/`todo`/`calendar`/`board`/只读 `room_read`。
- **Team 关系图**：`team.graph.get` 读取 Team 数据库快照 + 本进程活跃主 Agent，输出无主 Team 虚线边界、PM 工作区、规范仓库与 `binding` 边、工程师（记录 `vibe`/`normal`；无会话为 `offline`，不伪造 Agent）、链接工作树、DB 房间/成员边与 Secretary `spawn` 边；Studio 增加 PM/房间/仓库筛选和 Vibe/普通、持久/临时、home/task 徽标。
- **Vibe 不是 Team**：`/vibe` 仍是 Super Agent 的导演模式（router/worker 执行编排）；Team 工程师的 `--execution vibe` 只记录选择，任何 Team 入口都不会自动启用 Vibe，Team Vibe v2 未实现。
- **插件边界**：`pi-messenger` 仍是随包官方插件（Crew/Mesh）；`/teamagent` 是插件 crew 层，不是 Zeta Team，也不读 Team 数据库。`/team`、`/team hub`、`/lead`、`/pm` 属核心，新增测试锁定 core/plugin 边界。
- **上游基线 OMP v18.18.3**（含 v18.18.1/.2）：`ask` 改为 HTML 表单（`{ html }`，支持图片、free-text "Other"、扩展 `ui.formDialog`、ACP form elicitation、超时部分提交）；同时带入 shell `sd` builtin、重叠 bash 调用 fork shell，以及 Cursor/压缩/会话修复。
- **统计面板语言与单位**（#275）：仪表板跟随宿主 CLI/桌面语言，紧凑单位 `K`/`M`/`B` 与 `Token` 术语不随中文界面翻译，日期按仪表板 locale；英文界面不再残留中文标签。
- **清理**：删除未使用的 Team DB 访问器，刷新导出元数据与 Cargo/Bazel/nix 锁文件；保持发布面一致。
- **未完成（不要当成已交付）**：聊天 → PM 的持久化绑定仍缺（当前只有运行时与会话/workspace 绑定）；原生 Android 应用推到 1.5.1（目前只有移动 Web UI）；Team 图只读本进程活跃 Agent，跨进程注册表未做；插件的 Team 层重命名与既有数据迁移未做。

### 1.4.12

- **桌面应用回归，两种发行版**：Work Studio 桌面壳恢复发布，同一 staged runtime（编译后的 `zeta` 内核 + 原生 addon + `web-app` 渲染器）产出 Electron 版（内置 Chromium；Windows NSIS/zip、Linux AppImage/deb/tar.gz）与无浏览器引擎版（`linxira-zeta-<v>-workstudio-browser-*`，启动 `serve` 后用系统默认浏览器打开）。桌面壳不再依赖冻结的 `web-ui`，统一通过 `ZETA_WEB_APP_DIR` 指向随包的渲染器；`serve`/`web` 帮助文案与桌面菜单名统一为 Work Studio。
- **上游基线**：OMP `v18.18.0`。

### 1.4.11

- **Work Studio 品牌收口**：启动提示、更新对话框、预览夹具与 Studio 线协议名不再出现上游 `OMP Studio`/`omp-studio`（仓库链接指向 `Linxira-OS/linxira-zeta`，协议名 `zeta-studio`），品牌门禁新增对应规则；`LICENSE` / `NOTICE` / `THIRD-PARTY-NOTICES.txt` 补上 Zeta 维护方的版权行，Studio 不再标注"unmodified"。 README 新增「与上游的差异」：逐面说明 `zetacode`、`zetaide`、Work Studio、`zetawork` 的改动与维护方，并标注 `web-ui/` 为已放弃维护的第三方快照。
- **Work Studio 成为产品界面**：渲染器换成 `web-app/`（Vite + React），由 `zetacode serve` 同源托管；构建产物随 `@linxiraos/zeta` 出货到 `dist/web-app`，安装后无需仓库布局即可打开。Studio 宿主在 `/api/v1/*` 回答 pair/CSRF/query/command/events，能力清单只广播已实现的操作。`zetawork`（Rust TUI/GUI）与 Electron `desktop/` 按 2026-11-05 裁决暂停；**不存在 Rust UI**，`zetaide` 仍是终端 IDE。
- **会话转写分页与缓存**：`GET /api/sessions/:id` 支持 `window`/`limit`/`origin` 只回一页（≤768 KiB，边界用条目 id 校验，追加不会让游标失效）；整份响应按 `(mtime,size)` 缓存。8.3 MB / 2000 条会话冷读从 202 ms / 8.3 MB 降到 40 ms / 214 KB。
- **用量页数据补全**：新增 `/api/usage/daily`，从 `packages/stats` 的 `messages` + `message_rollup` 读 400 天；主页热力图、YTD 前五模型 + “其他”、今日按小时序列不再为空；仪表板链接改 `range=all`，“在浏览器中打开”真正可用。
- **插件注册表统一**：Studio 的插件列表改读真实 Zeta 插件注册表（marketplace + npm/git/link lockfile），展示 manifest 声明的 `ui.panels`，启停写入 CLI 使用的同一份 lockfile（不再误写 `settings.extensions`）。HTML 面板宿主仍不做。
- **静态资源压缩**：构建期生成 `.br`/`.gz` 边车并做 `Accept-Encoding` 协商；入口 2,084,639 B → gzip 625,173 B / brotli 480,301 B，`Vary` 与压缩后长度正确，缺边车回退 identity。
- **CI 分层**：真浏览器/Chromium 测试移入独立 `browser` 桶（76 个文件），只在夜间 schedule、显式 dispatch 与 release 运行；`release_gate` 断言它确实跑过。普通 PR 不再为这些用例反复重跑。
- **渲染端工具链**：Vite 7 → 8（rolldown，构建 ~3 s）、plugin-react 6、three 0.187、x_ite 16.7；mermaid 保持 11（v12 把懒加载块从 3.36 MB 涨到 5.16 MB）。
- **上游基线**：仍是 OMP `v18.16.0`（未同步 `v18.17.0`）。

### 1.4.10

- **OMP 外部导入开关**：新增 `ZETA_OMP_COMPAT=1`，默认不读取旧 `~/.omp` 的 `models.yml`、`agent.db` 和 `.env`；显式 `copy-from-omp` 导入仍可用，`.zeta` 配置始终优先。
- **GitHub CI 分层**：PR / 非 main dispatch 走快速路径，跳过 Rust、cross 与 native 编译，恢复 main 缓存或 npm native；main 全量并复用精确 native/cross 缓存；release 跳过测试 fan-out，复用 source commit 的 native 缓存。
- **OpenDesign 设计桥**：新增工作区级 `.zeta/design.yml` 开关、`/design status|enable|disable` 与单个 `design` 工具，封装 OpenDesign MCP 与白名单 `od` CLI；默认关闭，不写全局 MCP/CLI。
- **发布前门**：`CONTRIBUTING.md` 与 `.github/SECURITY.md` 改为 Zeta 自有流程，移除上游 Discord、个人邮箱与 vouch 规则；私有漏洞报告、secret scanning 与 push protection 已启用。

### 1.4.7

- **上游同步 OMP v18.14.0**：完整 tag 合并（511 commits、1450 files）；带入 native Chrome WebMCP、自定义 tool-loader 签名、精确 provider-qualified model selector、手动 compaction 事件、Tern 终端代码与 Bun 1.4.4 代码路径。Zeta 保留离线 HTML exporter，不接 hosted viewer。
- **PTC 编排指引**：main agent 的 system prompt 增加 code-first tool orchestration 指引；subagent 不接收。
- **TUI Git 侧栏**：右侧 gutter 增加 branch、ahead/behind、staged/unstaged/untracked 与最近 5 个 commit；异步刷新并合并请求，render 路径不做 Git IO。
- **Creator 插件工具**：新增 main-agent-only `plugin_manager` / `plugin_inspect`；支持列出、安装、卸载、启停与检查插件，subagent 不可见且有执行期守卫。
- **浏览器 relay**：Zeta 独立端口改为 43153，扩展名称/安装路径与 manifest 品牌修正；不再和 OMP 共用端口。
- **发布/CI**：Gitea 本地 CI 的依赖安装、cmake 与 Bazel cache 修复保留在 `fix/gitea-flow-1`，不进入本 release；发布仍以 GitHub `origin` 为准。

### 1.4.6

- **思源笔记接入**：新增 `siyuan://` 内部 URL，可列笔记本/文档、读 Markdown、大纲、搜索与追加；设置位于 Tools → SiYuan，支持 API 地址与 token，开启但未配置 token 时会提示。
- **画板场景**：新增 `canvas` 工具，在仓库根 `.canvas/` 下管理 Obsidian `.canvas` 与 Excalidraw `.excalidraw`（list/create/write/outline）；`read <file>:img` 可渲染终端预览，`vault://…?op=canvas` 可生成大纲。`canvas.enabled` 默认关闭，查看/编辑仍由 Obsidian 或 Excalidraw 客户端负责。
- **发布链**：GitHub release 成功后才通知 packages 仓库执行 PKGBUILD bump；普通 CI push 不会触发。
- **attach 断线可恢复**：backend 继续运行时，非本地标准存储的 attach 会话会写入标准 sessions 目录；旧的 `~/.zeta/backend` 副本在首次 resume 扫描时导入；重连不再按连接累积副本文件。
- **配置目录校验**：`ZETA_CONFIG_DIR` 只接受 home 下的相对目录名，绝对路径与 `..` 逃逸直接拒绝，避免文件散落到错误位置。

### 1.4.5

- **上游同步 v18.13.1 + v18.13.2**：两次完整 tag 合并（基线 v18.12.6 → v18.13.1 → v18.13.2），带上会话自有空闲维护、上下文查看器（替代旧 `/context` 网格）、RPC 会话结算与语音听写、模型发现自述推理档位、`ssh://` 目录直列、TAR 索引按区间读取，以及一批原生 shell 修复（`sort -S` 百分比/内存上限、FIFO 重定向、后台作业回收、取消、jq BOM、`ps` PID 选择）。
- **`/local` 双模式**：独立模式不变；attach 后端时经网关列出/读取/回写后端会话的 `local://` 文件（28 MiB 上限、路径包含校验），本地编辑后仅回写变化的文件。
- **`/share` 自定义钩子**：`~/.zeta/agent/share.{ts,js,mjs}` 接管分享；TUI 与后端 headless（attach 转发的 `/share`）两条路径都生效，失败不回退 gist。
- **ADE 定位**：README 明确本套件是 Agent 开发环境（ADE）——保留 IDE 形态，中心移到会话、子代理与 mesh。
- **上游商业面台账**：商业端点与替代状态集中记录并纳入 `check-shared-infra` 守卫；CLI `share` 仍默认上传到上游查看器（P1，待替代），上游 18.13.x 的构建服务、遥测设置等商业面继续拒绝进树。

### 1.4.4

- **桌面默认关闭后端**：`zetawork` 启动时读取 `backend status --json`；`backend.enabled=false`（默认）不再自动拉起 daemon，终端里的 `zetacode` 是本地进程。设置里的“启动/停止/重启”分别走 `backend on` / `backend off`（drain）/ `daemon restart`，启动工作区固定为 `backend.workspace`，退出时不再留下 enabled=true 的空后端。
- **内置等宽字体**：GUI 终端与编辑器内置 Maple Mono CN Regular（SIL OFL 1.1），覆盖中文、Braille Patterns 和常用字符画，ASCII:CJK 严格 1:2；随包分发 OFL 与第三方声明。`zetawork`/`zetaide` 在外部终端运行时仍使用宿主字体。

### 1.4.3

- **IDE 版本面**：`zetaide --version` / `termide-editor --version` 改按 Zeta 产品线显示（如 `1.4.3 (termide 0.41.0)`）；vendored TermIDE 的 Cargo workspace 仍保持上游 `0.41.0`，避免每次上游快照重放冲突。
- **Windows 图标统一**：zetawork GUI、TUI、zetacode、zetaide 以及 editor 载荷全部使用同一个 Zeta logo；安装器和桌面/开始菜单快捷方式固定引用随包 `zetawork.ico`，不再依赖 Explorer 的 exe 图标回退。发布链新增 PE 图标校验：Windows 产物缺 `RT_ICON`/`RT_GROUP_ICON` 或图标载荷与统一 logo 不一致，直接失败。
- **后端命令面补齐**：`/goal` 生命周期与队列编辑（remove/promote/abort-and-restore）在 WebSocket 存在时优先走协议面；HTTP 回退也实现同名指令，不再出现 `Unsupported command: goal`。
- **HTTP 斜杠命令真正执行**：轻量 `zetacode attach` 与无 WebSocket 回退不再把 `/compact`、`/fast`、`/rename` 等内置命令当普通提示词发给模型；后端按 ACP headless 处理器执行，TUI-only 命令改为提示使用完整 TUI。
- **resume 不再分裂**：`backend off` 自动把 `~/.zeta/backend` 的 attach replica 导入正常会话存储；独立 `zetacode --resume` 能看到完整后端对话，不再只看到本地 stub。
- **无协议面也保持状态一致**：模型、思考等级以及 plan/goal/vibe 切换在 WebSocket 不可用时改走 HTTP 命令，不再只改本地副本。

### 1.4.2

- **`/guided-goal` 后端可用**：interview 从 TUI 专属路径下沉到 `AgentSession.startGuidedGoal`，后端 RPC/网关新增 `guided_goal` 指令，attach 客户端转发并在状态中镜像 `guidedGoalInterview`（访谈期间裸 `c` 仍是回答，不会触发模式切换）。后端会话自己激活 `goal` 工具、发送隐藏 kickoff，收到 goal create 或首个工具调用后结束访谈；不再提示“仅限 TUI”。
- **后端模式开关**：新增全局 `backend.enabled`（默认关闭）与 `backend.workspace`。关闭时
  裸 `zetacode` 永远是本地进程，不探测、不附着、不自动拉起后端；打开时裸启动成为唯一默认
  后端的客户端，后端没跑会明确报错而不是静默降级。新增 `zetacode backend on|off|status|logs`：
  `on` 在默认工作区拉起隐藏的 detached 后端（已运行则复用，多于一个活后端直接报错）；
  `off` 立即关闭开关、让新会话变成本地、拒绝后端新提示词并排空运行中的回合后自动退出，
  `--force` 才直接停止，排空期间再执行 `on` 会取消排空。`--standalone`（别名 `--local`）
  强制当前进程本地运行，可与后端并存。自启组件现在同时要求 `backend.autostart` 与
  `backend.enabled` 为真。
- **attach 真正连上后端会话**：网关从运行时的 `model_change.model`（`"provider/modelId"`）
  解析模型，而不是读早已不存在的 `provider`/`modelId` 字段；attach 客户端同时容忍空会话
  的空模型。此前每次 attach 都在 `modelRegistry.find(undefined, undefined)` 抛错后静默
  降级成本地会话——界面正常、后端却是空的。失败现在会带 stack 写日志。
- **`/loop` 在所属后端会话执行**：新增后端 `LoopContinuationController`（每次会话一个
  实例），重复提示词、`--while`/`--until` shell 条件、次数/时长上限以及 `loop.mode`
  的 compact/reset 全部在后端会话内运行；attach 的 `/loop` 转发命令并镜像状态，第二次
  `/loop` 停止、Esc 暂停，`/new`、`/resume`、`/clear` 等会话切换会先停掉 loop。
  RPC 新增 `loop_start`/`loop_stop`/`loop_pause`/`loop_resume`/`loop_status`，
  `get_state.loop` 与 `loop_state` 事件供客户端接状态；loop 优先于 goal continuation。
- **会话隔离**：新增测试证明两个后端会话的 loop 状态互不可见；等待中的 loop 只吸收
  自己会话的下一条手动提示，不会落到默认工作区。

### 1.4.1

- **终端 attach 与本地会话对齐**：早期版本的 attach 只放开少量展示命令，其余斜杠命令
  一律拒绝，看起来像“连接后少了半套功能”。现在分三层：客户端命令与镜像开关在本地跑
  （`/language`、`/theme`、`/tool`、`/stats`、`/git`、`/model`、`/effort`、`/switch`…），
  后端有 headless 处理器的内置命令**转发给后端用自己的会话执行**（`/compact`、
  `/handoff`、`/session`、`/retry`、`/rename`、`/move`、`/mcp`、`/todo`、`/plugins` 等），
  命令输出（`command_output`）显示在 attach 的状态行；只有真正不能远程执行的会话切换
  （`/fork`、`/branch`、`/tree`、`/clear`、`/delete`、`/restart`）与凭据/共享/子代理
  工作流会带提示地拒绝。
- **attach 跨目录修复**：客户端与后端会话不在同一目录时，切换副本会被
  `SESSION_CWD_CHANGE_REJECTED` 拒绝并静默降级成进程内会话；现在 attach 会采纳后端
  会话的工作区（本地面板显示的就是提示词实际编辑的 checkout）。
- **会话生命周期**：`/new` 在后端新建会话并让当前 attach 客户端重新挂接；`/resume <id>`
  挂接到指定后端会话（id 来自 `zetacode attach --list`）；`/queue <text>` 与 `->`/`=>`
  简写进入后端的 follow-up 队列，`/btw <question>` 走后端侧上下文。
- **轻量 attach 客户端同规则**：`zetacode attach` 的斜杠命令不再被当作消息发给模型，
  可执行的交给后端、纯客户端命令与拒绝命令给出明确提示。
- **Web UI 状态与文档**：Web UI 开发降级，`zetacode serve` 的网页端口返回双语占位页
  （HTTP 200），文档全面改写为“暂不随包、后续从 npm 按需获取”；新增随包文档
  `zeta://docs/zeta-features.md` 列出 attach、RPC 控制面、Stats 语言切换、daemon 等
  Zeta 自有面。Stats 面板提供 EN ⇄ 中文 切换并记忆选择。

### 1.4.0

- **`zetacode` 变成客户端 + 后台常驻后端**：直接输入 `zetacode` 不再自己跑一个 agent，
  而是连到本机常驻后端里的会话（当前目录最近的那个，没有就新建），连不上时退回原来
  的进程内模式；`zetacode serve` 仍是前台后端（容器/CI/robzeta 不变），新增
  `zetacode daemon status|start|stop|restart|logs|install-autostart|uninstall-autostart`
  管理后台生命周期，重复启动是幂等空操作，残留 pid 会被清理而不是挂住。自启是显式安装
  （Linux 用户级服务 / Windows 登录项），命令会打印写入的路径与撤销方法。
- **跨会话消息规则化**：子代理只能对派它的主代理汇报，不能调其它主代理、兄弟子代理或
  跨仓库；主代理之间按**工作区**各自记忆两档（入站/出站），从默认全关逐级放宽到
  本仓库主代理 / 本仓库全开 / 跨仓库但默认工作区除外 / 全开（默认工作区专用）；
  一次调用要求双方都允许，接收方会再校验一次，放行方无法绕过关闭方。顺带修掉
  “本机另一个工作区被当成远端、消息进离线信箱”的误判。
- **飞书与 Telegram 凭据登录**：与微信扫码并列——`channels login feishu|telegram`
  先向平台校验再落盘（飞书应用 token + 机器人信息，Telegram `getMe`），错误里不带明文
  凭据，桌面端同一套“验证中 → 已验证：<机器人> / 验证失败：<原因>”状态与解绑。
- **桌面端成为后端的宿主**：启动时连接已有后端，没有则通过后台命令拉起，状态可见
  （启动中/就绪/失败可重试）；工作区标签连的是后端会话（连不上才退回本地进程并在标签
  上写明），后端重启后自动重连，崩溃以横幅呈现而不是冻结窗格。
- **桌面端补齐（第二批）**：历史页接会话目录（按天分组、搜索、置顶标记、运行中圆点，
  点开即进会话）；新增跟踪文档页（直接读 `.zeta/tracking` 的索引/状态/计划/摘要，不复用
  看板存储）；左栏新增跨项目会话管理（搜索、置顶、归档/恢复）；右栏新增工作树页
  （列主/会话/当前/锁定、新建、切换、删除），工作区分支改为来自真实的 git 状态，
  不再写死；新增 ⌘K 命令面板（只做跳转——项目/工作区/对话/文件——与桌面动作：
  切分支、打开远程设置页、重启后端）。
- **桌面端左栏三层**：顶部固定「默认项目」（系统自带、不可删改），其下是默认工作区与
  它的多个对话，全部强制置顶；普通项目 → 工作区 → 对话依次在下方，每个工作区可新建对话。
- **桌面端补齐**：右栏 Git 从只读变成可列本地/远端分支、切换、新建；上下文占用改成
  环形百分比（分段构成、阈值变色、悬停明细）；新增远程访问设置页（地址、TLS 证书、
  明文开关、令牌轮换/吊销、本机生成配对二维码）；终端图片显示可关闭（自动/开/关）；
  新增完整历史、跟踪文档、会话搜索/置顶/归档、每对话独立工作树、全局命令面板
  （只做跳转与桌面动作，不是斜杠命令）。
- **插件面板按终端激活**：只有 agent 运行在我们自己的终端里（或显式强制）时，插件声明的
  原生面板才出现；其它终端里插件照常提供工具与命令，但不出面板。
- **任务面板设计定稿**：`document/task-panel-design.md` 把工具形态（单工具 + op）、
  数据落点（每仓库 `.zeta/tasks/<id>.md` + 工作区绑定文件）、多仓库绑定与失效语义、
  与用户看板/会话待办的三层关系、以及“用户关闭后不自动复活”全部定死，并给出 23 条
  验收场景。用户看板仍是独立的一层，两者不合并。

- **用户看板**：`.zeta/board/` 下每张卡是一份带 front-matter 的 markdown，GUI 右栏
  新增「看板」页（表单增删改、列间移动）、TUI 新增看板窗格，网关提供
  `/api/board*` 与交接接口（termide vendored 偏离 30：`panel-ide` 的 `todo.rs`
  由 `board.rs` 取代）。
- **GUI PDF 阅读器**：`SessionKind::Pdf` + `pdf.rs`（hayro 纯 Rust 解码 → vello
  位图 → egui 纹理），翻页/缩放/适配/重读与错误提示齐全；TUI **永不**渲染 PDF
  （有守卫测试钉住）。
- **终端图形**：桌面内嵌终端实现 kitty 图形协议子集（`a=t/T/p/d/q`、`m=1` 分块、
  PNG/RGBA、`c`/`r`、`C=1`、`z`、`q`），按上报的**设备像素** 1:1 贴合单元格绘制；
  同时回答 `CSI 16 t`/`14 t`/`18 t`、DA1 与 XTVERSION，并以 `TERM_PROGRAM=zetawork`
  自报身份（本地 PTY 与 `serve` 挂载两条路径一致）。
- **移动端远程访问**：`zetacode serve` 新增 `--host`/`--tls`/`--tls-cert`/`--tls-key`/
  `--allow-plain-http`（非回环明文 HTTP 直接拒绝），配对二维码（SVG）、令牌轮换与
  吊销（SHA-256 存储）、401 门禁与失败限流（60 秒 10 次 → 429）；web-ui 懒加载媒体
  并支持 PWA。
- **GUI 设置 → IM 渠道**：二维码登录生命周期、本地 `qrcodegen` 回退、凭据掩码、
  工作区/别名/会话映射编辑；`PUT /api/web-config` 现在接受 `[{alias,path}]` 与
  `SessionMapping[]`，不再整文件重写丢键。
- **默认工作区**：首次使用时初始化 `git init` + `.zeta/settings.json`
  （`memory.backend = mnemopi`）+ `AGENTS.md` + `PERSONA.md` + 首次提交，幂等；
  `PERSONA.md` 注入到 personality 块之后；`@status` 汇总；新增
  `channels.reportPolicy` 设置。
- **跨进程 Agent 网格**：新增 `src/mesh/{transport,directory,mailbox,mesh-node,mutual-wait}.ts`，
  回环 socket（POSIX）/ 命名管道（Windows）+ 每工作区令牌握手，NDJSON、1 MiB 上限、
  心跳与 `gone` 判定、离线信箱 + wake + 去重；地址形如 `<workspaceId>/<agentId>`
  （别名与目录名可解析，歧义报错）；互相等待返回 `peer-waiting-on-you` 而不死锁。
  CLI：`@agent list`、`@agent use`、`@team`。根会话各自持有独立 id，`agent://main`
  只解析到调用方工作区。
- **CLI 内托管 IM 渠道**：`zetacode channels status|login|logout|enable|disable`
  （`--json`），终端二维码（UTF-8 半块），微信登录状态机；与 `serve` 共用
  `instance-lock.ts`；新增 `session-host.ts`，交互式与 `--print` 都能托管运行时。
- **插件三层的第二层**：插件清单可声明 `ui.panels[]`（`list`/`form`/`chart`/`html`），
  GUI 以原生控件绘制前三类、HTML 面板走 `/plugins/view/…` webview；`zetacode
plugins panel <plugin> <panel> --json` 供自动化读取；示例插件
  `plugins/official/example-panel/` 提供三面板 + 一页面 + 一工具 + 中英词条，发布链
  产出 `zeta-plugin-example-<ver>.zip`。`zetaide`/工作台 TUI 不带插件面（守卫测试）。
- **GUI「全部设置」与中英双语**：`settings_schema.rs` 按 schema 生成标签页/分组/类型化
  控件/搜索/掩码，写入后回读确认，切语言整页重取；新增 i18n 守卫测试（每个中文
  `t!` 键必须有 en 行）。
- **架构文档**：`document/architecture-layers.md`（core ← host ← 前端，HTTP 只是适配器，
  迁移顺序）、`document/agent-mesh.md`、`document/agent-mesh-scenarios.md`、
  `document/default-workspace-scenarios.md`、`document/personal-account-channels.md`；
  README 重写为中英双语锚点导航 + 仓库分层地图。

- **修复（本轮审计发现）**：设置按会话工作目录隔离（`Settings.sessionForCwd`，写后
  热重载，`x-zeta-cwd` 传递）；`web.yml` 读改写 + 文件锁 + 共享读取器、实例锁原子发布；
  渠道 `reportPolicy` 与 `sessionMappings.mode` 真正生效；发布链补齐
  `release_web_ui_packages`、单点数叶包源、`cargo-workspace-lock` 全量重写、
  叶包 `.stamp.json` 新鲜度守卫；`mesh` 互相等待的两端都能拿到答复（此前快的一方
  答完即撤回，慢的一方整段阻塞）。

### 1.3.2

- **桌面应用内更新**：状态栏右侧新增「检查更新」（`检查更新` / `正在检查…` /
  `有更新 <ver>` / `更新失败`），经随包 `zetacode update --desktop --check` 读取
  GitHub 发行版 —— GUI 仍不持有 TLS 客户端。弹窗显示当前版本、最新版本、安装包、
  大小与 SHA-256；「安装」经 `zetacode update --desktop` 下载、校验后以 `/S`
  静默运行 NSIS 安装器并退出。`zetacode update` 新增 `--desktop` 目标模式；
  `update.check_on_start`（`~/.zeta/zetawork.toml`，默认 false）控制启动检查。
- **`zetawork --version` 快速路径**：在创建窗口前打印 `zetawork <version>` 并退出，
  供发布冒烟与更新比较使用。
- **终端页与 companion 页都跑随包二进制**：pane 的 PTY 在 `PATH` 最前面注入本
  install 的 companion 目录（运行中二进制所在目录 + `ZETA_BIN_DIR`），键入
  `zetacode` 不再命中旧的全局 npm 副本；GUI 的本地回退 PTY 走同一规则
  （`panel-terminal::new_with_shell_env`，`termide/VENDOR.md` 偏离 29）。
- **zetacode 页挂网关**：`ensure` 接受封闭集合 `program: "zetacode" | "zetaide"`，
  companion 页成为 `zetacode serve` 的客户端（与 TUI/浏览器共享会话、窗口关闭后
  存活），serve 不可达时回落本地 PTY；缺 companion 时页面报错，不静默换 shell。
- 路线图登记「任务面板 = 官方插件（多仓库绑定、GUI 自动激活）」，评审前不动工。
- **桌面安装包**：Windows 发 NSIS 安装器 `zetawork-<ver>-setup-x64.exe`（GUI +
  `zetacode` + `zetaide` + `zetawork` 一并装进 `%LOCALAPPDATA%\Programs\zetawork`，
  开始菜单快捷方式、卸载项、安装前结束占用进程），同时保留**只含 GUI** 的
  `zetawork-<ver>-windows-x64.zip`；Arch `.pkg.tar.zst` 与 AppImage 也带上两个 companion。
  资产名一律用不带 `v` 的版本号；release preflight 要求安装器/zip/AppImage/pkg 四件齐全。
- **资源面板**：GUI 右栏与 TUI 各新增一页——CPU/内存/GPU 占比与按 CPU 排序的进程表，
  共用 `main/crates/sysmon` 的采样器与工作线程（UI 线程不做阻塞读）。
- **Web UI 会话标签与项目拖拽**：标签持久化/恢复、关闭其他/关闭右侧、草稿关闭确认、
  后台运行徽章；项目列表可拖拽重排并落盘（`ProjectMeta.order`，manual 模式）。
- **扩展 API 与 tea 二期**：扩展上下文新增 `ctx.agents`（只读名册）与 `ctx.messaging`
  （send/wait/inbox）；`tea` 支持 Gitea 的 `issue://`/`pr://` 与 `run_watch`。

### OMP 同步基线

- v18.12.1 → v18.12.2（620 提交 / 269 文件；真双亲合并 `aa4e88b275d`，
  仅比 tag 间差异，Zeta 侧 URL/素材/品牌面按 tag 增量重放，不整树覆盖）。

### 1.3.1

- **工作台 TUI 回到发布面**：`zeta-work-{linux-x64,win-x64}` 重新随 release 下发，
  `@linxiraos/main` 与两个平台叶包恢复走 npm（叶包内嵌二进制按 1.3.1 重编提交）；
  `zetacode` / `zetaide` 的资产与包保持原状。
- **桌面应用首次进发布链**：`zetawork-windows-x64.zip`（`zetawork-gui.exe` +
  `WebView2Loader.dll`，后者从构建所用 `webview2-com-sys` 直接取出）、
  `zetawork-<ver>-1-x86_64.pkg.tar.zst`（Arch，`pacman -U` 安装）、
  `zetawork-<ver>-x86_64.AppImage`。Linux 以发行版包为主形态，zip 不再是 Linux 首选；
  flatpak 不做。GUI 不进 npm，二进制装在 PATH 之外（`/usr/lib/zetawork/zetawork-gui`），
  对外仍只有 `zetawork` / `zetacode` / `zetaide` 三个命令。
- **GUI 中英文切换**：新增内容寻址的 i18n 表（`t!` 宏，中文为源文本，461 条 UI 字符串），
  语言存 `~/.zeta/zetawork.toml` 的 `lang = zh|en`，设置头部菜单即时切换；中文输出逐字不变。
- **TUI 文件/分支页**：工作台 TUI 左栏新增真实 `files` 与 `git` 页（懒加载目录树、
  分支与工作区状态、最近提交），键位与既有列表一致；`search/tasks/automation/mobile`
  仍是占位。
- **资源采样 crate `sysmon`**：CPU/内存/磁盘/网络 + GPU 三档探测（Windows PDH →
  Linux sysfs → NVML），拿不到显示不可用，不阻塞 UI。
- **插件发布修复**：`@linxiraos/pi-messenger@1.3.0` 走 OIDC trusted publishing 成功
  （此前 422 因 `repository.url` 指向 upstream）；仓库内不再存在任何 npm token。

### 新增

- **LSP 注册表统一**：`lsp/servers.json` 成为 coding-agent 与 termide 共用的唯一内建注册表（55 个服务器），`scripts/gen-lsp-servers.ts` 生成 `packages/coding-agent/src/lsp/servers.generated.ts` 与 `termide/crates/config/src/lsp_servers_generated.rs`，`scripts/check-lsp-servers.ts`（CI `check` job 与推送前本地门禁）断言生成物未漂移；两侧都按候选链选择「第一个能在项目本地 bin 或 PATH 解析的命令」，TypeScript 家族为 `tsgo --lsp --stdio` → `typescript-language-server --stdio` → `tsc --lsp --stdio`，Python 为 `ty server` → `pyrefly lsp` → `pylsp`；新增共享用户覆盖 `~/.zeta/lsp.json`（优先级：内建 < `~/.zeta/lsp.json` < termide `[lsp.servers]`）；`lsp status` 与 termide 启动日志报告实际选中的命令，链上无命令可用时该语言不启动并记录原因。
- **zetawork GUI 接入 gateway agent 会话页**：新增 `SessionKind::Agent` 子页，按 tab 持有 `SessionView` 与后台 SSE 读取（`GET /api/agent/<id>/events`，主线程 `poll` 非阻塞）；`extension_ui_request` 与 `running → not-running` 边沿分别产生「等待输入」「跑完」通知，走既有系统通知 → IM → 状态栏回落链；serve 不可达时页面显示传输层原因，不阻塞、不 panic；本进程 PTY 路径不变。
- **工作台左栏按钮可配置（内建视图槽）**：工作台（`main/`，终端形态）新增左栏按钮列 —— 默认 4 个内建视图按钮（搜索 / 任务 / 自动化 / 手机端；用量、上下文默认隐藏），点按钮把中间面板区整块换成该视图，再点一次或 `Esc` 回到窗格；按钮下方 `+` 打开「管理按钮」面板：勾选显示/隐藏、`K`/`J` 调序（也可点行切换），改动即时写回 `~/.zeta/workbench.toml` 的 `[[slots]]` 段（写回只动该段与工作台自己的 4 个偏好键，文件里其它键/注释/段落原地保留）。配置缺失、截断或含未知 id 一律回落默认四槽、不阻断启动；设置里多出来的字段被忽略（向前兼容）。左栏只放内建视图，**没有"新增 URL"入口**；六个内建视图本期只做"切换 + 说明帧"（帧内写明各自的数据来源），数据面实现是后续工单。
- **welcome/splash 字符画改标准工具生成**（2026-10-14 品牌字样规格）：新增 `scripts/brand/logo-art.ts` + `scripts/brand/generate-logo-art.ts`，用 FIGlet 标准字体生成字符画常量（mark = `Z`/`ANSI Shadow`，主行 `Zeta`/`ANSI Shadow`，次行 `Linxira-Zeta`/`mini`；字体 `ANSI Shadow.flf`、`mini.flf` 随包 vendored 到 `scripts/brand/fonts/`，root devDependency 加 `figlet@1.8.0` 作渲染器，CI 离线可复现）；`brand-check.ts` 新增"字符画必须与生成脚本输出逐字一致"校验——手改一个字符即红，`bun scripts/brand/generate-logo-art.ts` 重生成即绿。拉丁 `Z` 而非 `Ζ` 的原因：标准 FIGlet 字体全是单字节码表、无希腊区，`Ζ`/`ζ` 渲染为空串（`Z` 与 `Ζ`…

### 修复

- **welcome/splash 字符画不再手绘**：`ZETA_LOGO`（mark）、`ZETA_WORDMARK`（主行 `Zeta`）、`ZETA_SUBLINE`（次行 `Linxira-Zeta`）三个常量改为 FIGlet 生成（此前是手画的块格 ζ + 半块 wordmark，mark 用小写 ζ 造型）；锁排为 mark 旁置字标、版本在字标下、次行居中于其下，welcome 与 setup splash（含 native TSP 面）一致；着色/渐变/闪烁逻辑不变。

### 移除

- **editor 的 Agent 菜单项与 `handoff.toAgent` 命令**：editor↔Agent 切换设计定为互切，editor 侧不应有"单独打开 zetacode"入口——整删 `editor/internal/app/handoff_to_agent.go`（`SwitchToAgent`/`spawnZeta`/`registerHandoffCommands`）、菜单栏 Agent 项与下拉、Agent 设置分区、`AgentSettings`/`agent` 配置键及 zh 串，并重生成 `editor/config/settings.json`；**保留** agent→editor 单向下发（`consumeHandoff`/`ApplyHandoff`）与 agent 侧 `/editor` 入口。

## 1.2.0（2026-10-13）

### OMP 同步基线

- v18.8.6 → v18.9.1 → v18.9.2 两 tag 串联合并（PR #91 / #92；均为真双亲合并、谱系 gate 精确通过；账本见 `document/upstream-sync.md`，Integrated through `v18.9.2` = `bd4dffd5e617`）。

### 新增

- **会话来源标记**：每个会话头记录创建它的客户端（`cli` / `web` / `desktop` / `automation`）——CLI、ACP、`zeta serve` 协调器与 IM bot 会话各自盖章；`/new` 与原地分支继承，fork / persistCopy 显式复制，旧会话读取为 unknown。
- **自定义命令热重载**：改一个 TS 自定义命令文件无需重开会话——命令目录 watcher（200 ms 防抖）刷新会话命令表并广播给 TUI / ACP / RPC 三处订阅者；坏文件保留上一个好版本并给出可见警告。
- **Web UI 渲染模型产出的 ```svg 围栏**：闭合围栏渲染为图形块（缩放对话框与 mermaid 共用），流式中未闭合的围栏保持代码显示；DOMPurify svg+svgFilters 清洗，禁 `script`/`foreignObject`/`style`、丢弃外部引用，无 DOM 时失败关闭。
- **追踪四项完整性**：`status.json` 与全局索引的读-改-写整体进文件锁并原子替换、`tracking_update` 同批次串行；`actions.jsonl` 改为 5 MB × 3 轮转、所有读者有界尾读；Web 面板补上摘要标签页；`GET /api/tracking` 的 `updatedAt` 改为内容派生。
- **内存吃紧自动收紧子代理扇出**：`task` 取并发许可时采样进程与系统内存，紧张 ≤8、危急 ≤2（只降不升），恢复即回配置值；危急时同时挂起空闲 tab 缓存与 mnemopi worker。
- **崩溃报告带内存计数**：`~/.zeta/logs/native-*.log` 与 stderr 增加进程 rss/峰值/提交与系统内存读数，走 syscall 无分配路径，真 OOM 下数字先落地再谈报告本体。
- **插件成为一等 workspace 成员**：`plugins/*` 进根 workspaces 与版本线（pi-messenger 1.1.3 → 1.1.29 对齐），`plugins/**` 进 CI 触发路径；官方插件标准里 `locales/` 由硬要求降为预留（宿主 i18n 机制未实现，已登记 roadmap）。
- **web-ui 单元测试进 CI**：`web_ui_build` 在 Lint 与 Build 之间执行 web-ui 自身的 `npm test`（42 个测试文件）；首次执行即抓出 4 个从未被运行过的测试缺陷（含一个 fail-closed 真 bug）。

### 修复

- **teamagent 键名双读者兼容**：命令端同时写 `thinking`（镜像端字面读取）与 `thinkingLevel`（CLI 优先），镜像端读 `data.skills ?? data.autoloadSkills`——此前 `/teamagent add --thinking` 写的键没有任何读取者。
- **追踪提示契约**：追踪与记忆的边界、缓存顺序规则写进提示词（含 `/tracking start` 一行），并补两条渲染器回归测试。

### 移除

- 无。

## 1.1.24（2026-10-03）

### OMP 同步基线

- v18.4.4 + v18.4.11（双 tag 一轮直上集成，682+174 commits 全解；谱系 gate 精确通过；账本见 `document/upstream-sync.md` v18.4.11 条目）。

### 新增

- **Web UI 左栏大修（发布硬门）**：项目分组 IA（分组头 hover 浮现操作簇）、草稿直开（＋入口直接进空态 hero，工作区/分支选择降级为输入卡上方 chip，解析不到时保底默认工作区 `~/.zeta/workspace`）、空会话折叠清理、设置面板控件现代化（开关三态/destructive）、Open split-button（终端解析链 pwsh→Git Bash→powershell + `zeta-ide`/`zeta-editor` 目标）、composer context 用量指示与 Alt+T thinking 循环。
- **OMP 模型配置只读兼容**：上游 `~/.omp` 已配模型/key 自动映射进模型列表（「来自 OMP」徽标），key 内存复用不落盘，Zeta 本地配置优先。
- **插件存储契约**：`pi.storage`（`~/.zeta/plugins/{data,cache,state}/<id>/`）注入每个扩展 factory；`adoptLegacyFileOnce` 一次性迁移原语公共化。
- **skills 嵌套路由树发现**（限深 3 层，linxira-skills 三级树叶子全部可见）；`skills.enableOfficial` 开关接线；npm 源码安装补齐 official skills。
- **合并驱动**：`@mariozechner/*` 原作者 scope 纳入 package.json 合并映射（brand-rules 加守卫）。
- **zh 本地化回填**：v18.4.11 新设置面（工件上限/棘轮递进/子代理完成度探测/goal 斜杠命令等）。

### 修复

- **CLI 指令面审计**：会话退出提示与全部示例改用 `zeta-c`（此前打裸 `zeta` 落入工作台静默无动作）；`--resume` 尾斜杠/`.jsonl` 粘贴噪音归一为 id 解析，显式路径缺失报错而非静默铸造空会话；`update` 不再触碰工作台 `zeta` shim，GitHub/mise 回退指向 Linxira-OS/linxira-zeta。
- **teamagent（pi-messenger 1.1.3）**：crew 子进程改跑 zeta CLI（此前 spawn 上游 pi）；user 角色目录修正为真实发现目录；状态从 `~/.pi` 迁 `~/.zeta`；项目级 crew 改 opt-in。
- **插件锁文件名还原** `zeta-plugins.lock.json`（sweep 误改 `zeta-plugins.lock.json` 导致项目级插件解析静默丢功能——文件名非品牌面）。
- **虚拟模块 specifier 统一** `zeta-legacy-pi-modules`（生产/消费两侧，修复 install smoke bundle 失败）。
- **zh 本地化契约**：v18.4.11 新设置全部含 CJK 条目；`parseFlag`/`$env` 等测试桩补齐。
- **第三方协议头部**：THIRD-PARTY-NOTICES 标题与导语改 Zeta（vendored 法律文本与上游署名行原样保留）。

### 移除

- 无。

## 1.1.25（2026-10-03）

### OMP 同步基线

- 未同步（基线保持 v18.4.11）。

### 新增

- **桌面内置终端（批次 4 / Z2+U9）**：网关新增 `/api/terminal` REST 与 WS 数据面（64KiB 断线回放缓冲、并发上限 4、一次性 connect ticket 鉴权），web-ui 右侧 dock 新增 xterm.js 终端窗格（TerminalView，断线指数退避重连）；聊天文件芯片右键「在终端打开」→ 终端窗格跑 `zeta-ide <file>[:line[:col]]`（PATH 探测，未命中回退纯 shell）。桌面/浏览器共用同一 WS，PTY 全在网关进程，桌面壳零改动。
- **工作台 v1 批次**：OSC 8 超链接全链（termide 解析 + Ctrl+点击 → 右侧新窗格 `zeta-ide` 打开，IDE→editor 回退）；OSC 0/2 标题自动命名 + 槽位编号（`1:shell`，子进程报题实时接管 tab/pane 名）；子窗格单独关闭/提升为顶级 tab（Alt+B，PTY 存活）；死壳 tab 根因修复（关闭管线统一，不变量「tab 存在 ⇒ ≥1 活 pane」，末 tab 关闭自动补新 shell）；嵌套禁令（`ZETA_WORKBENCH=1` 时拒启，exit 2）；忙碌关闭二级确认（shell 有存活子进程时 Y/N，`~/.zeta/workbench.toml` 可关）。
- **zeta-ide 位置参数**：`zeta-ide file[:line[:col]]` 与目录参数（对标 `code`；TTT 侧原有能力不变）。
- **发布流程**：CI 双态切换（发布态跳过测试直进构建发布，tag 前强制同 SHA push-run 全绿）；set-version 纳管 main 工作区 Rust 版本（修复工作台二进制版本戳落后）。

### 修复

- 无。

### 移除

- 无。

## 1.1.26（2026-10-04）

### OMP 同步基线

- 未同步（基线保持 v18.4.11）。

### 新增

- 无。

### 修复

- **工作台 npm 二进制陈旧**：`@linxiraos/main-*` 平台叶包内嵌的 `zeta.exe`/`zeta` 是入库构建产物，1.1.25 发布链原样带出了 10 月 1 日的 1.1.23 陈旧二进制（缺失工作台 v1 批次全部功能且版本戳错误）。本版重建双平台二进制入库（1.1.26 戳，含 OSC 超链接/pane 生命周期/自动命名/嵌套禁令/忙碌确认），并把「发版前重编内嵌二进制」写入发布检查。

### 移除

- 无。

## 1.1.27（2026-10-07）

### OMP 同步基线

- v18.7.0 → v18.8.6 六 tag 串联合并（524 upstream commits；本轮窗口 v18.8.4→v18.8.6 为 292 commits / 244 文件 / +10555 / −2660）。谱系 gate 精确通过（`git merge-base HEAD v18.8.6` == v18.7.0 peeled `e0fc1cf4ea35`），合并后 `v18.8.6` 为 HEAD 祖先（真双亲合并，未 squash）。账本见 `document/upstream-sync.md`。

### 新增

- **Zetawork 工作区状态持久化 + 顶栏快捷启动**：桌面壳 `<userData>/workspace-state.json` 记录窗口位置/最大化状态与最近启动历史（工具、cwd、pid、zetacode 隔离 `--session-dir`），顶栏新增 zetacode / zetaide / zetaeditor 三个按钮，在当前会话目录启动对应产品（浏览器模式下自动隐藏）。恢复一律走 `--resume`（jsonl 仍是唯一事实源；运行中的 CLI 会话无法热接管，单写者约束）。
- **tea 工具套件（自托管 Gitea 一等公民）**：`repo_view`/`repo_create`/`issue_*`/`pr_*`/`release_*`/`checkout`/`merge` 等 op，创建类操作一律 API 回读验证（`tea repo create` 有静默失败史）；开关 `gitea.enabled` 默认关闭。
- **每会话 Git worktree（上游）**：`worktree.onStart` / `worktree.onExit` 两组设置，新建交互式会话可在独立链接工作树中启动并在退出时清理。
- **xAI 搜索与 X 内容读取（上游）**：X 帖子/话题/作者检索、作者排除、日期与新鲜度过滤，凭据可用时自动路由 xAI；已登录时可读帖子、串、回复与话题页（替代失效的 Nitter 镜像）。

### 变更

- **命令行标准指令名定为 `zetacode`**：四件套标准名统一无连字符（zetawork / zetacode / zetaide / zetaeditor），`--help` 用法与示例、`update` 横幅、`--resume` 提示、profile alias 生成脚本与文档全部改用标准名；`zeta-c`/`zeta-cli`/`zeta-ide`/`zeta-i`/`zeta-editor`/`zeta-e`/`zeta-work` 保留为 npm bin 兼容别名，垫片与发行资产文件名（`zeta-c.cmd`、`zeta-cli-*`、`zeta-capture-*`）不变。
- 桌面 `serve` 命令解析改为标准名优先（zetacode 先于历史别名），发行版原生包路径不再被别名遮蔽。

### 修复

- **合并期 Zeta 面丢失修复**：web_search 的 `provider` 强制钉（显式引擎不回落）、模型注册表只读 OMP 兼容面（`getOmpOriginProviders`/`getOmpCompatConfig`/`forceStatic`）、`setThinkToolEnabled`、provider 排序全局（web search + image-gen）、sdk 的 `channelSend`/`workspaceRun`/`imControl` 三 sink 全部恢复。
- **shell 快照环境变量重导出**：上游把快照脚本临时变量改为 `__omp_funcs`/`__omp_emit_referenced_exports`，而我们自有的 fn-env helper 仍定义 `__zeta_*`，两侧对不上导致被快照函数引用的环境变量在 Linux 上整片不再导出；两侧统一回 `__zeta_*`，快照文件头改 `generated by zeta agent`。
- **zh 本地化回填**：`worktree.onStart`/`worktree.onExit` 及其选项文案。
- `update` 横幅与 `update-cli` 拒绝文案改为跟随 `CLI_BIN_NAME`（不再硬编码 `omp update`）。
- 终端标题无会话名时回退 `zeta`；协作 replication 快照回到上游 no-copy 契约（活页眉 + 只读条目）；CHANGELOG 重复节头修复。
- `MODULE.bazel.lock` 按 crate_universe 哈希链刷新（从 CI 工件取回，未删除 freshness 校验）；`packages/catalog/src/compat/rules.json` 随新模型集重新生成。

### 移除

- 无。

## 1.1.23（2026-10-01）

### OMP 同步基线

- v18.4.3（经 dev/main 实验分支按 tag 差异合并验证后随本版落地；勘误 2026-10-02：初版误记为 v18.3.0）。

### 新增

- **`zeta` 工作台(嵌套终端工作台,bin `zeta`,包 @linxiraos/main)**:顶层标签页 + PaneTree 可分割窗格树(n 叉权重树,tmux 式扁平化)+ 每窗格子页栈;鼠标优先(菜单栏/标签栏/窗格标题控件全可点,滚轮切标签),快捷键为可选加速(Alt+C/E/I/F/D/P);原生组件窗格:时间+日历(可点翻月/选日)、🍅 番茄钟(可点启停)、📋 剪贴板历史;缺套件工具一键窗格内安装。窗格拖拽已上线(2026-10-01 调研裁定树机制健全后启用):拖共享边界伸缩(左右/上下),按下即钉住边界两侧窗格对、整段拖动只跟踪一条树实测边,嵌套布局不抓错边、连发事件精确累积;拖动中活动边界渲染亮白条实时指示位置;拖窗格标题到另一窗格即换位/移靠,拖标签即重排。**智能预设**:Tools 菜单与 `[layout]` 循环换为 6 形态——单窗、1+2(左⅓右⅔,agent 在左的默认工作形态)、三等分、T 形(上排⅓+⅔、下排整宽半高)、2×2、双列(左对⅓宽、右对⅔宽)。**窗格最小化**:标题栏 – / Pane 菜单 / Alt+M,窗格让位给兄弟窗格并沉到当前顶级标签页底部的泊坞条(PTY 保持运行,每标签页各显各的),点芯片即还原到聚焦窗格旁。**设置面板**:Settings 菜单打开可点击浮层——默认 shell(auto/powershell/pwsh 7/git bash,新窗格生效)、拖拽层总开关、焦点跟随鼠标;持久化 `~/.zeta/workbench.toml`,逐键容错回落。浮层互斥打开、点击任意处关闭(不再依赖键盘,IME 吞键也关得掉);菜单下拉清底不透。
- **套件命令入口**:`zeta code|editor|ide`(+首字母 c/e/i)接力各工具并透传参数,窗格内工具在 PATH 上时直接敲裸命令名(`zetacode`),与手敲一致;`zeta doctor` 报告全家桶安装状态与精确修复命令;连打别名 `zetawork`/`zeta-work` 随 npm 分发;Windows 默认 shell 修正(pwsh/powershell,不再落入 System32 bash.exe 的 WSL 陷阱)。
- **CLI 命名定稿**:coding CLI bin = `zeta-c`/`zeta-cli`/`zetacode`(`zeta` 名让位给工作台);IDE 包 @linxiraos/ide(bin `zeta-ide`/`zeta-i`);editor 包不变。
- **files 腿退场**:yazi 从未是 Zeta 代码,vendored 树整体移除,files 命令与窗格同步下线;终端文件管理器后续以原生 Rust 重做(roadmap 登记)。
- **CI 发布面**:新门禁 `check-ci-surface.ts`(job 清单/needs 接线/产物名三查);恢复 desktop_linux/desktop_windows/web_ui_build;产物名 zeta-cli-_/zeta-desktop-_;release_main_packages/release_ide_packages 接入发布链。

### 修复

- 官方插件编辑器切换按钮移除(统一入口=工作台);`/editor` 命令保留。
- 大量 CI 发布面回潮修复(v18.4.3 整文件带入上游 ci.yml 所致),详见 `document/upstream-sync.md` 损伤类 7 追记与 check-ci-surface 守卫。
- **agent ↔ editor 双向切换**(透传打开路径/git 工作区/会话):
   - handoff 文件 `~/.zeta/handoff.json` 一次性携带 cwd/gitRoot/sessionFile/file:line:col;write-then-rename 写入、读一次即删(不会重放昨天上下文);损坏或空 payload 不阻塞启动;**显式 CLI 参数永远优先**,同目录已开的工作区不拆。
   - zeta 侧入口:`/editor` 命令(右上角按钮形态随统一入口=工作台的裁定移除,见上)。
   - TTT 侧入口:**菜单栏 Agent 项**(直角配 editor 主题,追加在最后以免 menuOptionsIndex 指错)+ `handoff.toAgent` / `handoff.toAgentWithFile`(带光标位);spawn detached,PATH → 插件树 → repo checkout 三级解析。(**已移除**:用户裁定 editor↔Agent 互切,editor 侧不应有单独打开 zetacode 的入口,见"下一版本 → 移除";agent→editor 单向下发保留。)
   - 双层回归测试钉住跨进程契约(盘符冒号 vs 位置冒号、读一次语义、损坏容错、空 cwd 拒绝)——两侧无共享代码,契约只存在于两边。
- **`/teamagent` 指令**(一个词):把 crew 角色注册为可派发的 subagent。
   - `add <role> [--user]` 将 `TeamRoleDefinition`(只有 name/description/thinking/skills)转成标准 `AgentDefinition` frontmatter 写进 agents 目录——discovery 已经在看的路径,不养第二套注册表;保留名(main/sub)与非法名写入前拒绝,已存在不覆盖。
   - `agents` / `remove` / `roles` / `status` / `profile.list` / `charter.show` 共 7 个动词归一个命令(原 `/team` 删除,消除同名双注册)。
   - scope 默认 project(随仓库走),`--user` 写全局目录;discovery 缓存只在 runtime 刷新,故 add 明说需重开会话,不暗示立即可 spawn。
- **editor 按需安装守卫**:`editor.autoInstall`(默认 true)在切换时检测 `@linxiraos/editor`,缺失则自动 `npm i -g`;Linux/macOS 的 root-owned prefix EACCES 用 `sudo -n` 重试,需要密码时返回确切命令而非挂在不可见提示符上。配套 `editor.handoffSession` 控制是否把会话写进 handoff。
- **TTT Agent 设置分区**:启用交接 / 交接当前文件(tri-state,缺省即默认开)。(**已移除**,见"下一版本 → 移除"。)

### 修复

- **TTT agent 设置在默认配置中整段缺失**:`AgentSettings` 标了 `json:"agent,omitzero"` 而 `DefaultSettings()` 未赋该字段,导致新写配置里整块消失——Agent 菜单与两个 handoff 命令虽按 nil 即开生效,但用户没有任何键可以关掉它们。默认配置改为显式携带两字段;nil 仍表示"继承默认",旧配置不受影响。(**该 Agent 设置面随后整段移除**,见"下一版本 → 移除"。)
- **editor handoff 设置归错 tab**:两个 `editor.*` 键原先挂在 appearance tab 并自称 `"Editor"` 组,而 appearance 的 `TAB_GROUPS` 没有该组,`settings-layout` 测试直接红。改挂 interaction tab 的既有 `"Agent"` 组(语义本就属 agent 交互),不新增组。
- **CI 从不覆盖 editor/ 与 plugins/**:`ci.yml` 的 push 与 pull_request 两个 trigger 的 `paths` 过滤器都漏了这两个源码树,导致只改 editor 或 plugins 的 PR **跳过整个 workflow(零 check 直接绿合并)**。已双双补上。
- **TTT 汉化范围收窄为契约**:只译设置表单与描述性文案;**菜单栏/下拉动作/面板标题保持英文**——它们与快捷键并列,译名失去指位意义。此前译掉的 72 个菜单标签 + 8 个面板标题已回退,范围写进 `i18n.go` 头注防回潮。

## 1.1.20（2026-09-23）

### OMP 同步基线

- v18.2.5(`aead0d4742` 并入,随 1.1.16 发布);本版无新上游同步。

### 修复

- 内嵌 TTT 编辑器(editor vendor)鼠标交互整肃(v1.1.18 右键菜单乱弹的根治 + 用户实测验收):
   - 幽灵 Button2 残留位导致左键整体失灵——约 20 处 `Buttons()==ButtonNone` 绝对闩锁改为**发起键下降沿**判定(`ButtonGesture`/`capturedGesture`),对残留位免疫;root 捕获释放经 `capturedGesture.Ended`;modal overlay 吞事件时同步沿基线;新增幽灵流 e2e 回归测试。
   - 滚轮/中键穿透宿主终端(Tabby 收到后自己滚动或透给其它窗口):`Root.handleMouse` 末尾改为无条件 `EventConsumed`——TTT 是全屏 TUI,root 层兜底同时覆盖所有嵌套子页面(split/tab/内嵌终端/plugin widget)。
   - 中键关闭标签页(上游未实现的 tabbed-UI 惯例):press 记录 `middleDownTab`,**松开沿命中同一 tab 才关**;松开在别处取消;pinned tab 走 unpin。
- Zeta 品牌主题迁移:pi-tui titanium 色板(electricBlue accent / darkTitanium bg / brightAluminum 文本)映射为 TTT 86-token 主题文件 `zeta.json`,与 vermeer schema 逐 token 对齐(86/86),进 embedded themes FS,设置页 Appearance→Theme 直接可选。

### i18n 接口层(默认英文)

- 设置 TUI 完整本地化接口:`t()` 翻译表(130+ 条)覆盖分类标签、全部字段、枚举选项、菜单栏、侧栏/底部面板、下拉项、对话框按钮与状态行;语言选择器(Appearance→Language,中文/English/Default)Apply 后**即时重建**表单生效(工作草稿保留)。
- **斜杠命令描述跟随 `/language` 实时切换**(此前 import 时快照固化,`/language` 只重建列表、文字停留 OS 语言):203 处 spec/subcommand `description` 改 thunk,经共享 `resolveCommandDescription()` 在 TUI materialize、subcommand 补全、ACP available-commands payload 每个读取点解析;`/language` 文本模式补 `refreshCommands()` 让 ACP/RPC 客户端重新广告命令列表。回归测试钉住跨目录文案必须不同。
- **官方默认英文**:locale 探测收窄为显式 opt-in(settings.json `language` 或 `TTT_LANG=zh`),宿主 `LANG`/`LC_ALL` 不再触发切换——快捷键与命令名英文优先;翻译表完整保留供插件/社区自行适配。

### 版本线工具

- prerelease 版本号支持(semver `1.1.20-rc.1` 等):`set-version.ts` 校验放宽并拒绝空标识符/前导零/build metadata;`check-version-consistency.ts` 的 `__piNatives` 哨兵派生规则与 setter 对齐(此前 dots-only 规则会在 prerelease 下推出非法 Rust 标识符);两处 README badge 正则同步支持。
- 修复 9 个 `crates/*/BUILD.bazel` 自 1.1.17 起的版本漂移(setter 的 bazel 正则要求恰好 4 空格缩进,实际属性更深)。
- `writeJson` 保留 manifest 原有缩进与行尾(tab+CRLF),版本 bump 不再产生全文件 diff。
- `document/release.md` 记录版本号格式契约:稳定线纯数字、prerelease 仅内测/RC 且必须 `--tag` 不发 Release 资产、timestamp z 明确否决(混淆发布次序与构建时间)。

### 产品前门(README)

- Component Lineage 表:逐组件列上游来源 vs Zeta 所有权,含 TTT Editor 的插件兼容现状(当前跟随上游插件体系,若不适配则直接内嵌所需插件而非分叉协议)。
- npm 安装路径、Platform Support 矩阵、Interface Language 节;web/desktop 从 "planned" 更正为已发布;License 补 TTT 上游致谢。

## 1.1.19（2026-09-23）

### OMP 同步基线

- v18.2.5(`aead0d4742` 并入,随 1.1.16 发布);本版无新上游同步。

### 修复

- 内嵌 TTT 编辑器(editor vendor):无按键移动不再自动弹出右键菜单——按下沿检测免疫终端 SGR release 残留位(Windows/Tabby 实测,v1.1.18 损伤);内嵌终端鼠标按钮映射与 tcell v3 语义对齐;About/--help 品牌面清理(上游 tttedit.dev/eugenioenko 链接移除,改指 Linxira-OS/linxira-zeta;VENDOR.md 修改层 #1-#3)。

### Linux 主线分发(准备)

- 契约固化(document/release.md):`zeta-desktop-<ver>-linux-x64.tar.gz` 资产名冻结、字节稳定、正式 Release 形态、三处版本一致;范围 = 仅 zeta-desktop 壳,editor npm 分发不进系统包。接入由 Linxira-OS/packages 的 zetabin(asset 模式扫描器)自动驱动,v1.1.18 为首个契约样本。

## 1.1.18（2026-09-22）

### OMP 同步基线

- v18.2.5(`aead0d4742` 并入,随 1.1.16 发布);本版无新上游同步。

### 新增

- 全面板 CLI i18n(feat/i18n-overlay,PR #36):宿主可注入 tuiText 文本层,约 700 个 key 覆盖全部 TUI 面板、Settings、setup 场景与聊天/状态栏/工具元数据;`/language` 切换即时生效,无需重启。Settings 行由宿主侧 localizeSettingUi 覆写,zh 下 300+ 设置项全中文。
- Web 极简收尾(plan-surface-completion,PR #37):底部入口收敛为「折叠开关 + 设置」;侧栏可折叠为 56px 图标栏;欢迎态工作区/模式双选择器;区头新建工作区;命令面板 Ctrl+K(cmdk,动作 + 会话搜索);Shiki 替换 react-syntax-highlighter(代码块配色随主题 CSS 变量即时切换);设置窗口化(页内搜索 + 命中高亮 + 分组导航 + 外观组);侧栏 Plan 卡片;Tracking 面板入口按 tracking.enabled 条件显示;TrackingPanel/ChatInput 等硬编码文案全部入 i18n。
- Tracking v2(PR #37):`tracking_update` 新增 `sync_todo`(todo 阶段镜像 status.json,阶段推进记录 phase_complete);全局追踪索引升级对象行(path/name/phase/progress/lastActiveSessionId);INDEX.md 三读者模板(人/agent/协作者)自动落盘;批准的 plan 只读镜像至 tracking/plans/;todo 阶段完成后一次性隐藏提醒同步;`GET /api/plan` 白名单端点;agent 状态暴露实时 todos;docs/tools/tracking_update.md 与 docs/zeta-tracking.md 重写为 v2。
- 官方默认 skills 机制随 1.1.16 落地(docx/pptx/xlsx/pdf 首发,`skills.enableOfficial` 默认开)。

### 修复

- i18n 覆盖后 todo 警告选项丢失(hideWithToolActivity 第二参数)与测试语言钉扎(bunfig preload 钉 en,中文 Windows Intl 兜底不再产生假红)。
- 桌面托盘 Open Settings 404:`/?panel=settings` 深链 + `/settings` 307 重定向,点击先弹窗再导航。
- web-ui Next 构建钉 outputFileTracingRoot,消除多 lockfile 推断警告。
- 发布链三连修:`release_github` 等 desktop 产物(损伤类别 10 复发);editor npm 发布改 workflow_call 复用 editor-publish.yml 并显式授 id-token(reusable callee 不可越 caller 权限上限,startup_failure 根因);MCP instructions 测试等待两段式 prompt 重建的竞态。
- 发布链:editor 三包纳入 lockstep 版本线(`set-version.ts` EDITOR_NPM_PACKAGES),独立 `editor-publish.yml` 支持补发。

## 1.1.16（2026-09-19）

### OMP 同步基线

- v18.1.16（`61b1b8aef6`,经 `backup/pre-sync-v18.1.16` 离线验证分支全量合并 + 五守卫 + hunk 级丢失扫描后并入）；随后 v18.2.5（48 commits,streaming CLI 命令、热路径记忆化、TUI 主题/覆盖层组件迁移 pi-tui）。合并审阅方法论新增 slice 分层审阅(v14→15→16 逐 release 切片)。

### 新增

- 上游 v18.1.14→v18.1.16 功能面:任务执行器 AgentBusyError 忙碌反馈、事件循环 keepalive、idle 封装截止时间(arming/deadline)、上下文笔记(context-notes)、advisor 每轮建议条数上限设置、GitHub Copilot OAuth 公共 GitHub/GHE 双 client-id、renovate 系配置面、auth-broker wire-schema 资源。
- 上游 v18.2.5 功能面:streaming CLI 命令、热路径记忆化(工具 schema/stamp/which 缓存)、Astra 上下文确定性策略、eval 判定桥与 Python prelude 维护、设置 Stream 分区与 stencil.so 流式认证。

### Web UI 侧栏重构(feat/sidebar-redesign,PR #19)

- 项目=父节点、会话=子节点:每个项目行内联展示自己的对话(今天/昨天/本周/更早 分桶,超 10 条折叠),折叠父级收起全部子会话;箭头折叠、点名称切换项目。
- ⌘K 聚合面板:新建会话 + 会话(五档时间分组/标题匹配) + 命令,全键盘导航;悬浮预览卡承载重元数据(id/项目/分支/相对时间)。
- 排序体系:会话排序与项目排序 popover(含手动序),统一持久化;`lib/sidebar-prefs` 单 schema 自动迁移旧键。
- 破坏性操作二级确认:浮动菜单删除会话、归档、TEMP 清除全部需显式确认对话框;项目删除保留原对话框。
- 立体层次:ze-btn/ze-btn-hero/ze-quiet 三档 elevation(顶部受光+内嵌高光+分层阴影)。
- 移除与"打开工作区"语义重复的头部文件夹按钮;临时会话区补排序/新建/空态。
- 网关新增 git 端点(branches/checkout/branch)与会话 temp 标记;stats 孤儿行修剪、临时目录摄入过滤、Zeta 品牌/主题。

### 修复

- 中文界面 `/settings` 布尔项无法关闭:显示文案(开/关)被误用于机器值匹配,导致切换恒落 true;现值与显示分离(SettingsList 新增 valueLabel/valueLabels)。
- `/language` 切换后斜杠命令描述不刷新:内置命令注册表快照在启动语言冻结;现在切换后即时重建命令段与补全提供器,无需重启。
- Plan/Plan-ultra/Vibe/Goal 模式横幅、attach(`zeta attach`)模式提示此前为英文硬编码;全部接入 i18n 目录(新增 imPlanUltraModeEnabledFmt 等键)。
- `/loop`、`/rename` 描述入目录(上游新文案 en 保留,zh 补译),i18n 契约测试恢复全绿。
- bun 1.4.0 bytecode 编译产物启动崩溃(desktop smoke 全平台)。

## 1.1.10（2026-09-07）

### OMP 同步基线

- v18.1.11（tag commit `e3106be68f`）完整真合并（PR #9，`sync/omp-release/v18.1.11`）。

### 新增

- `retry.waitForUsageReset`：服务商报告用量耗尽并给出重置时间（5 小时 / 每周配额窗口）时，会话休眠至重置时刻，而不是超过 `retry.maxDelayMs` 后快速失败；等待可中断（Esc），但会挂起子代理。
- `bash.allowCompoundCommands`（可选开关）：对保守的字面量 `&&` 命令链逐段评估审批规则；要求已识别的 POSIX 引号语义 shell，整链 deny 优先于先前的 prompt，未匹配段沿用常规 bash 审批策略与模式。

### 修复

- 超长选中行无法放入读取上下文时，给出可用的 raw 恢复 selector，而不是无限循环的续读提示。
- WorkPool 子会话启动时构造增量 `yield` 工具 schema 不再崩溃。
- 越南语、韩语等带音调文字的 commit 摘要不再因长度上限被拒，且保留原样音调。
- 瞬态网关流失败重试，不再作为会话错误抛出；`extractRetryHint` 竞争信号按最长窗口合并。
- GitHub Copilot 登录只申请基础 profile 权限，恢复被拒绝 repo/gist/Codespaces 权限的企业组织登录。
- v18.1.11 合并损伤清零：复合命令审批功能（`shell-tokenize.ts`/`isPosixShell`/schema/bash.ts）与 zh 翻译（`retry.waitForUsageReset`/`bash.allowCompoundCommands`）在合并适配中被回卷，已逐项恢复并测试。

### 历史（1.1.9）

### OMP 同步基线

- v18.1.10（tag commit `f241301c83726afe75a847e919b89977a54dafbe`）完整真合并（PR #8，`sync/omp-release/v18.1.10`）：原生 Rust 编辑引擎（EditStore/EditSession/DiffStream）、`skillful` 技能列示、智能体表情回应、安全扫描命令族、发现/插件系统强化。

### 新增

- TUI 设置页全量汉化：顶部标签、分组标题、选项值、底部提示条、预览 chrome、斜杠命令描述全部跟随语言设置，`/language` 即时生效；修复侧边栏设置开启后 TUI 不渲染的回归，侧边栏内容重构（会话头/待办进度/子代理状态/MCP 健康，空面板隐藏）。

### 修复

- v18.1.10 合并损伤清零：UA 常量（全 provider 请求回到 `zeta/<version>`）、基础系统提示字节守卫、计划文件读取窗口、扩展检查器配置目录键、channel 工具顶层会话独占门控、`tracking_update` 门控、Windows 安装器（install.ps1）包名/仓库/二进制名还原。
- Rust 作业控制修复：管道子进程在等待注册前自行 SIGSTOP 时，brush-core 的停机检测永久失明（`run_string` 挂死）——`waitid` 改按 pid 查询 + wait 入口预检查已停子进程，附红绿回归测试；GitHub 托管 runner 首次执行 Rust 门禁即触发的环境潜伏缺陷。
- 品牌残留清零并进入 CI 守卫（`scripts/brand/brand-check.ts`，check job 每次运行）：oh-my-pi/.zeta/π 家族标记五级分类规则表 + 品牌 overlay 脚本（`brand-overlay.ts`），后续 OMP 合并的机械替换一步完成。
- i18n：zh 目录 OMP 自指清零（守卫测试固定）、设置项占位假翻译 74 处换真文案、上游 issue 链接等合法引用入册豁免。

### 1.1.8（历史）

- v18.1.5 合并损伤修复（六类清单第 4 类）：plan-ultra 模板选择、`.zeta/agents` 项目代理发现、每会话 `AsyncJobManager`、prompt-cache 守卫、模式状态版本通知、Z.ai OAuth 键名品牌。
- CI：bun-install action 改为安装 `packageManager` 钉住的版本（1.3.14 硬编码曾与 1.4.0 lockfileVersion 2 冲突）；`bun.lock` 重新生成为 lockfileVersion 1（bun2nix 只解析 v1）+ `nix/bun.nix` 同步重生成。
- 测试卫生中心化：`symlinkDirectorySync`（win32 junction）、temp 清理重试窗口 7.5s、locale 钉住策略。

### 新增（1.1.7 补充，随 OMP v18.1.2–v18.1.5 同步）

- OMP 同步基线更新：v18.1.2（`86bf72f52947`）+ v18.1.4（`39cf639c7b`）+ v18.1.5（`2b8471bc33`）三 tag 一串真合并（`sync/omp-release/v18.1.2`）。Agent Hub 活动流（`/hub` activity 分区 + `src/activity/` 模块）、`/trace` 命令 + stats 追踪面板、声明式 provider 认证注册表（registry/engine/hooks/oauth 重构）、Copilot 认证标准化、selector 转录回滚过滤、welcome tip latch、`boxDotted.*`/`icon.advisorClosed` 符号预设。
- 品牌覆盖：状态栏 `icon.omp` unicode 预设 π→ζ（ascii `pi`→`zeta`，nerd 保留 + 决议注释）；`ZETA_LOGO` 换 ζ 描边版（用户选定 B）；AGENTS.md 品牌登记表新增 `icon.omp` 守卫行。

### 新增（1.1.7，随 OMP v18.0.11 同步）

- OMP 同步基线：v18.0.11（`b8ce33a58911c26bed1d84f0db9a5e2e727c49a2`）。gallery 预览 CLI、状态栏紧凑思考档位图标、MCP OAuth 嵌套路径发现（Keycloak realm 等）、工具调用后传输错误安全重试与 fallback、损坏/截断图片可行动报错不再卡死会话、聊天链接 OSC 8 超链接、空闲 CPU 降低；pi-vcs 索引刷新（`load_index_or_head`/`status_with_fresh_index`）取代临时 gix_fresh 方案。
- Web UI 主题系统：43 套完整浅/深预设（背景/面板/语法/图表 8 色板全量变量，主题 JSON 入库）、VS Code 风格中性 zeta-dark（`#1E1E1E` 底 + 灰阶面板）、预水合主题引导（首屏即正确主题，不闪白）。
- 桌面信任打开桥：web-ui 经 HMAC 网关令牌 + 目标 ID 白名单 + 工作区包含检查安全唤起桌面 shell 打开本地目录。
- `zeta serve --host` 自定义绑定地址（远程访问 URL 统一展示）；blob 网关端点（外部客户端上传/拉取会话二进制）；Bing 搜索 provider；IM 频道转发任务深度守卫（嵌套任务不重复投递）。
- 追踪面板 compaction 摘要持久化；提示缓存仅在内容字节变化时刷新；增量 plan-ultra 工作流（plan 文件按完整默认窗口读取）。

### 新增（1.1.6，随 OMP v18.0.9 同步）

- Web UI 改造：右侧工具坞（会话 / 文件 / 追踪 / 插件四窗格常驻导轨，插件管理器 PluginsManager 上线）、左侧 Default Space 常驻首组、消息"涉及文件"下拉与 ⚡ 推理强度 / ⏱ 耗时元信息、三平台统一 frameless 自绘标题栏（桌面壳 IPC 控制窗口）。
- 插件平台落地：`plugins/official/` 与 `plugins/community/` 目录结构、pi-messenger 纳入版本管理。
- Zeta CLI 品牌恢复：v18.0.3 合并回退的 `ZETA_LOGO`、终端标题 `ζ`、`/language` `/tracking` 图标等逐项恢复，AGENTS.md 新增品牌登记表护栏。
- 下线 web-ui-next（Vite）UI 线：`zeta serve` 只托管一套 Web UI。
- v18.0.10 同步项：原生进程替换（支持 CLI `/restart`）、`VcsGitRepo.mergeBase`（PR 式 diff 以 merge-base 为基准）、`execReplace`、设置新增 Sharpshooter 记忆组。
- OMP 同步基线：v18.0.10（`33cc6b9a043a`，v18.0.9 经由其历史一并并入）。git/jj 工具迁入新 Rust crate `pi-vcs`，经 `@linxiraos/pi-natives/vcs` 暴露；Zeta 自有 web 网关（上游无此目录）同步移植到新 API。v18.0.9 合并提交 `842390f707`，v18.0.10 合并提交 `c1ee701735`。

### 修复

- v18.0.9/v18.0.10 合并损伤修复：恢复 AgentSession 会话层 mode API（plan/goal/vibe，web 网关与 ACP 外部客户端恢复可用）、channel 工具（`channel_send`/`workspace_run`/`im_control`）接线、root catalog `@linxiraos/*` 键与版本线（1.1.5）、包名规范与 `.zeta` 测试契约。
- 修复扩展发现读不到项目级配置：原生扩展根解析把项目配置目录写死为 `.zeta`，`<project>/.zeta/` 下的扩展注册失效。
- CI 门禁修复：PR 不再拉取 npm 最新发布 addon 充当测试产物（同步分支因旧 addon 缺新原生导出而必红），所有事件一律从源码构建；隔离上游继承的 issue-966 restage 竞态测试并立项（roadmap P1）。
- 发布链修复：1.1.0 各 `@linxiraos/*` 包依赖误带 Bun `catalog:` 协议（npm 无法解析、安装即报错），1.1.1 起发布时重写为实际版本并重发全部包。
- 1.1.2 空涨重发：重置 `latest` 指向，彻底排除坏的 1.1.0（内容与 1.1.1 无功能差异）。
- CLI 汉化自动检测修复：`language` 未显式设置时不再用 schema 默认值（`"en"`）顶掉环境检测，`LC_ALL` / `Intl` 区域设置生效——中文系统开箱即中文界面；显式 `/language` 设置仍优先。
- release 资产命名系统化：CLI 二进制统一 `zeta-cli-*`（不再与桌面产物混排），桌面安装包统一 `zeta-desktop-<version>-<os>-<arch>.<ext>`（electron-builder `artifactName`），release 正文自动附带桌面/CLI 资产索引分节。
- CI/发布链修复：release 发布串行化与幂等（darwin x64→arm64 串行、zeta-web 幂等发布、native_addons 超时 50→90min、warm 只预热 natives 缓存）。

### 新增（1.1.5，随 OMP v18.0.5 / v18.0.6 同步）

- `/language`、`/tracking` 斜杠指令恢复：v18.0.3 合并时上游重构遗漏了 Zeta 自定义指令注册，输入被当作普通消息；现已恢复注册并新增合并护栏测试。中文用户可直接 `/language zh` 切换界面语言。
- git TUI 内置 conventional commit 生成与 `commit --legacy` 统一生成入口、`if-bench` 基准框架。
- `read`/`inspect_image` 新增 `:img` 选择器：SVG 自动栅格化为 PNG 附件送视觉模型；git TUI 资产预览同步支持 SVG/PNG 媒体渲染与 Git LFS 指针解析。
- 新增 Yolo-Auto / OpenRouter 浏览器登录与 DeepInfra image_gen/tts 接入。
- canary 更新通道：更新器支持安装 prerelease 二进制（显式 opt-in），草稿/预发布校验更精确。

- OMP 同步基线：v18.0.6（`b4e8e856ad40`，v18.0.5 经由其历史一并并入）；PR #3 合并提交 `8043ec175c`。

---

## v1.1.0（2026-08-25）

### 网络与安全

- 网关访问控制：`zeta serve` 的 web 网关与 stats 现在**仅允许 loopback 访问**；通过非本机 IP/隧道/反代到达的请求必须携带配置的 `remote.token`（`X-Zeta-Token` 或 `Authorization: Bearer`），未配置令牌时一律 403 —— 端口即使被暴露也无法无鉴权操控。
- CSRF 防护：网关拒绝非本机 Origin 的浏览器请求（跨站简单 POST 不再能删凭据/控通道）。
- 点击劫持防护：web-ui 增加 `X-Frame-Options: DENY` 与 `frame-ancestors 'none'`。
- `remote.token` 从死配置变为真实访问令牌：设置面板保存后写入浏览器本地存储，LAN/隧道访问自动携带。
- Stats 仪表盘品牌修正（`OMP Stats` → `Zeta Stats`）。

### 微信 / 飞书连接

- 新增 IM 指令：`!workspace`（飞书可用，`@` 被飞书占用）、`!plan`、`!hello`（按平台回复验证绑定）、`*别名` 直达 / `*relay` 切回中转。
- 修复消息路由 bug（此前入站消息被丢弃、无回复）：`!workspace`/普通消息现在正确投递到协调者。
- 飞书消息清理 `@` 提及占位符（`@_user_N`）；裸 `@workspace`/`!workspace` 显示帮助而非报错。
- 飞书渠道凭据改为显式"保存"按钮（保存中…/已保存 ✓/错误反馈）；微信状态文案汉化。
- 微信二维码在 legacy iLink 返回页面 URL 时自动回退为二维码渲染。

### 中转委派（多工作区）

- 协调者（默认工作区）会话持久化并命名 **"Zeta Bot (Relay)"**，出现在会话列表、重启保留。
- 工作区别名（`remote.workspaces: [{alias,path}]`）、每聊天持久绑定（`remote.sessionMappings`）、通道默认仓库（`channels.*.workspaceRoot`）、直达/中转双模式。
- 远程计划审批增加 30 分钟超时。

### 服务商

- `models.yml` 定义的服务商在 Web 面板始终显示完整编辑卡片（不再被 auth 卡片隐藏）；模型编辑补全 `thinking`（思考强度）、headers、compat、per-model baseUrl 等字段。

### 设置面板

- Escape 在输入框内不再关闭整个面板；面板渲染崩溃时 ErrorBoundary 兜底（不再拖垮整个应用）。

### 同步基线

- 当前基于 **OMP v18.0.4**（`5eef8a2386`；v18.0.3 `160ed439ac` 亦已合并，`git merge-base --is-ancestor` 均验证通过）。
- **OMP v18.0.3 合并**：TUI 采用上游新渲染架构（provider window / resize replay），streaming edit guard 改为异步增量验证，Julia 内核可用性探测加固（超时上限 + 进程组击杀）；Zeta 侧保留 web-gateway / i18n / `.zeta` 路径与 scrollback 扩展（tui.ts 三方融合）。
- **OMP v18.0.4 合并**：update-cli 异步增量重构、streaming guard 漂移下限放宽（CI 抖动，上游 `4854db856c`）、zh 本地化 overlay（`38a7dff556`）。
- **Zeta 品牌适配**：14 包统一 `@linxiraos/*` 版本线 1.0.11、`@linxiraos` 残留清零、`.zeta` → `.zeta` 路径、desktop / web-ui 版本号识别单源（desktop `package.json`）。

### 版本与发布流程（v1.1.0）

- 各包 CHANGELOG 统一 Zeta 版本线：移除上游 OMP `[15.x]`-`[18.x]` 段（OMP 日志为 Zeta 子集，上游变更并入 `[Unreleased]`），恢复 Zeta 早期版本记录。
- 发布日志门禁：`release-v2` 发布前校验（无上游段 + 每包 `[Unreleased]` 非空 + UPDATE-LOG 非空）；CI 加版本一致性 + CHANGELOG 结构校验（`scripts/check-version-consistency.ts`）。
- README 徽章（版本 / Bun / TypeScript / Rust / CI）；版本号脚本体系 `scripts/set-version.ts`（14 包 + catalog + Cargo + sentinel + desktop + web-ui + README badge 一键对齐）。

- 当前基于 **OMP 17.3.8**（`858f7dd91f`）。
- 完整合并 OMP 17.3.8 官方 tag（分支 `zeta/v1.1.10-17.3.8`，合并提交 `2bf455c9c3`，`git merge-base --is-ancestor` 已验证），59 个冲突按 AGENTS.md 政策表解决：
   - 保留 Zeta 包名/版本（`@linxiraos/*` @ 1.0.9、workspace 1.0.9、native sentinel `__piNativesV1_0_9`）。
   - 接受上游依赖图（`bun.lock` 以 `@linxiraos/*` 名重新生成、`Cargo.lock` 经 `cargo metadata` 对齐）。
   - 上游实现 + Zeta 覆盖（i18n 键、`.zeta` 路径、`@linxiraos` 导入、Zeta 特性）逐文件保留；测试按 tests-as-contract 成对接受并适配 `.zeta` → `.zeta`。
   - `issue-887-repro.test.ts` 保留（上游删除），其 qwen3.7-max 断言随 17.3.8 `models.json` 路由更新。
- 合并分支已并入 `main`（合并提交 `76588be094`，无冲突；跟随修复提交 `82309f384d` 在其上保留）。
- 跟随修复（Phase 1-8，见各包 `CHANGELOG.md`）：stats 独立窗口导航、更新流程（checking 态 / 已是最新提示 / CLI 交互确认与 `--yes`）、微信 v1 API 登录与 peer 持久化及解绑、飞书首聊 onboarding、`allowedPeers` 白名单、web-ui `/plan` 进入计划模式、models 配置卡片去重、desktop 二次点击恢复、桌面菜单 i18n、设置面板新增可编辑项。

### 发布与 CI

- v1.0.10 已发布：13 个 `@linxiraos/*` 包全量 1.0.10（trusted publishing），GitHub Release `v1.0.10` 含 18 个二进制/桌面/checksum 资产。
- 发布门新增修复（release-v2 工具）：`selectLatestZetaTag` 现在排除上游 OMP 17.x tag（其自带 `chore: bump version to 17.x` subject，会误判为 Zeta tag 阻断发布）；Cargo.toml `[workspace.package]` 缩进版本格式适配。
- 发布 CI 首轮暴露并修复：`retry.enabled` 设置分组错放（interaction → model）、9 个新增 `ui:` 块补全 zh 文案（含 17.3.8 新增的 `providers.cacheRetention` 及选项）、`structured-subagent.test.ts` 的 `.zeta` 路径适配 `.zeta`。

### 版本准备（1.0.11）

- 全部 14 个 `@linxiraos/*` 包、根 workspace catalog、`Cargo.toml` workspace、pi-natives sentinel（`__piNativesV1_0_11`，含提交的 native 绑定）、desktop `package.json`/`package-lock.json` 统一 1.0.10 → **1.0.11**；`bun.lock` 重新生成并通过一致性核对。
- 安装测试（`run-ci.sh`、tarball 镜像）与 brew 公式更新脚本随 14 包清单同步。

### 渠道包提取（新发布包 `@linxiraos/pi-channels`）

- WeChat / 飞书 / Telegram 通道运行时自 `coding-agent/src/channels` 抽出为独立包 `packages/channels`（原 `channel.ts`、`feishu.ts`、`host.ts`、`telegram.ts`、`wechat.ts` 移出删除）；`im-control.ts`、`session-router.ts`、`channels/index.ts` 改引 `@linxiraos/pi-channels`。
- `release-v2.ts` 的 `ALL_PACKAGES`/`CATALOG_KEYS` 与 CI 发布门从 13 包扩展到 **14 包**（catalog 键数校验改为按清单长度断言）。
- IRC 总线（`irc/bus.ts`）精简为直接复用通道包导出。

### 品牌与身份清理

- GitLab Duo Workflow：inline agent/prompt 标识 `omp_agent`→`zeta_agent`、`omp_inline_prompt`→`zeta_inline_prompt`，MCP `serverName` omp→zeta（工具注册改用裸名，注释同步）；OpenAI 兼容 User-Agent 测试随动。
- Z.ai OAuth 持久化键名 `oh-my-pi`→`zeta`（登录不再误写 ZCode 键）。
- OpenRouter 请求头：`HTTP-Referer`/`X-OpenRouter-Title` 改为 Zeta 官方值。
- 主题符号 `icon.pi`：unicode π→**ζ**、ascii `pi`→`zeta`；poimandres 双主题品牌色修正；web-ui favicon 更换。
- 其余 `omp`→`zeta` 字符串清理：SARIF 输出、json-tree、`dirs.ts` 路径常量、`rewrite-system-prompt.ts`、zeta-server 日志等。

### Web UI

- 用户消息彩虹关键词：消息以独立散文包含 `ultrathink` / `orchestrate` / `workflowz` 时，关键词行按行渲染彩虹渐变（代码 span 内不触发），其余行保持 Markdown 渲染。
- 全局样式补充（globals.css）。

### TUI

- `normalizeTerminalOutput` 折叠裸 `\r`（回车不换行）：进度条类输出不再把单行拆成多终端行导致重叠/粘连；新增回归测试（text-utils、issue-2115 复现用例加固）。

### CLI 侧边栏、回合遥测与桌面入口（功能批次）

- **read 工具目录列表文件图标**：非目录条目按当前符号预设的语言图标表（`lang.*`，与 glob 文件列表同源）加图标前缀；系统提示词工作区树保持无图标（KV 缓存字节稳定）。`theme-class.ts` 导出共享解析器 `resolveLangSymbolKey()`。
- **回合遥测**：新状态栏片段 `turn_stats`（吞吐 ⚡、首 token 延迟 ⇄、时长 ⏱、输入/输出 token、费用），加入 full/nerd 预设；`statusLine.turnTelemetry` 设置（默认开）在每回合结束后于编辑器上方显示一行暗色遥测，下一回合开始自动清除。数据面统一在 `status-line/turn-stats.ts`。
- **CLI 右侧边栏**：`tui.sidebar` 设置（默认关）+ `/sidebar` 命令 + `app.sidebar.toggle` 键位。启用后引擎主区按 `columns-36` 合成绘制，右侧 36 列由每帧重绘的 gutter 面板填充（Context 用量仪表 / Token 与费用 / Git 分支脏状态 / 当前模型，数据与状态栏同源）；gutter 不进入合成帧与 scrollback；<100 列或 overlay 可见时自动隐藏。引擎新增 `setMainWidth`/`setGutterComponent` API 与滚动路径的 gutter 擦除保护。
- **桌面入口 `zeta-d` 与 `--desktop`**：桌面包新增 `resources/bin/zeta-d` shim（Windows `.cmd` / POSIX sh），NSIS 安装器把该目录写入用户 PATH（PowerShell 辅助脚本，卸载时移除），Linux 安装器 symlink 到 `~/.local/bin`。裸 `zeta` 永远属于 npm 安装；`zeta-d -d [cwd]` 打开桌面 GUI 并以指定目录启动服务；npm 侧 `zeta --desktop [cwd]` 探测桌面安装后打开 GUI，未找到列出探测路径退出。捆绑二进制拒绝独立自更新（防破坏捆绑布局）。
- **原生目录选择器**：桌面壳新增 preload 桥 `window.piDesktop.selectDirectory()`（sandbox 兼容）与 `pi:select-directory` IPC handler；网关新增 `GET /api/desktop/info` 能力探测。web-ui 目录选择器在桌面壳内显示 Browse… 按钮直开 OS 对话框，纯浏览器保持手填 + File System Access API 回退。

### Web UI 会话侧面板

- 新增右侧会话面板（设置 → Display → "会话侧面板"开关，localStorage 持久化，<1024px 自动隐藏）：当前模型与思考级别、上下文用量（百分比 + 窗口）、token 进/出与缓存读写、累计费用；数据复用 AppShell 已有订阅，新增 ChatWindow 模型回调，无新增轮询端点。

### 双端同览调查（设计）

- 完成 pi / pi-web / opencode-v2 三方跨进程会话共享机制调查，设计文档落盘 `local://dual-plane-live-session-design.md`：采纳"TUI 富客户端化 + serve 托管会话"方向（opencode 形态），四阶段实施另立计划。

### Web UI 工作区列表无法删除（问题调查，修复另行安排）

- **成因**：侧栏的"工作区/仓库"列表不是独立注册表，而是 `GET /api/sessions` 的派生结果——网关扫描 `~/.zeta/agent/sessions/<编码cwd>/*.jsonl`，每个会话携带 cwd，按 projectRoot 去重后得到项目列表。因此只要某个目录开过一次会话，它就会永久出现在选择器里，目前没有任何删除入口。
- **现状量化**：本机 `~/.zeta/agent/sessions` 共 127 个按 cwd 编码的目录，其中 **120 个是 `-AppData-Local-Temp-*`**（advisor-toggle 探针、bot 草稿 cwd、自动化测试遗留）；真实仓库仅约 7 个。总量约 2.4 MB——问题不在磁盘占用，而在选择器被垃圾路径淹没。
- **拟议方案（两级删除）**：
   1. _隐藏_：纯前端 localStorage 隐藏清单（按 projectRoot），列表过滤展示；不删任何文件，重新打开该仓库即恢复连接。
   2. _彻底删除_：新增网关 `DELETE` 工作区端点，级联清理该 cwd 名下全部状态——`~/.zeta/agent/sessions/<编码cwd>/` 整目录、`terminal-sessions/` 中引用这些会话的面包屑（否则 `--continue` 悬挂）、指向该 cwd 的 bot/draft 注册表绑定（`remote.sessionMappings`/`botSessions`）、运行中会话拒绝删除或先注销；未发现 per-workspace 锁文件，所谓"隐藏锁文件"实质就是 sessions 目录与面包屑残留。
- 附带建议：对 `-AppData-Local-Temp-*` 这类短命临时目录的会话提供一键清扫（其会话价值为零）。

## v1.0.9（2026-08-19）

### 新增

- 远程 `@plan <题目>`：IM 渠道（Telegram / 飞书 / 微信）向协调者发起计划模式，计划完成后以图片（无 Chromium 环境降级为文本）发送到手机，回复 1 执行 / 2 压缩后执行 / 3 新会话执行 / 4 取消。
- Web UI 设置面板新增"关于 / 使用"文档页：用户手册、Web UI 架构、网关 API 三份文档，语言跟随界面，章节目录可点击定位。
- 网关新增 `GET /api/docs/<path>`：随包 Markdown 文档（编译二进制 / npm 包内嵌，源码目录开发兜底）。
- Web UI 会话新增计划审批卡片（PlanApproval）：`get_state` 返回计划内容，可在界面上直接选择执行方式。
- 随包中英双语文档：`docs/web-ui/architecture`、`docs/web-ui/api`、`docs/user-guide`。

### 修复

- CI `setup-system-deps` apt 镜像挂死：改用规范镜像、带 kill-after 的超时、有界重试；`install_methods` 任务设超时上限。
- `update-cli` 恢复提示对齐 Zeta 安装地址。
- **CI 发布链拆分修复**：`release_gate` 拆为 `release_quality_gate`（测试门，`skip_tests` 时豁免）与 `release_build_gate`（产物门），发布作业分别受两门控制；`build_only` 新增（只构建不发布）。
- **browser-relay 扩展包文件名修复**：构建输出从 `omp-browser-relay-extension.zip` 改为 `zeta-browser-relay-extension.zip`，修复 GitHub Release 生成时 checksums 找不到文件（ENOENT）导致发布失败的问题。

### 发布与 CI 纪律

- 触发纪律（已写入 `AGENTS.md`）：`push` 只做质量检查、永不发布；`.github/**` 不再自我触发完整 CI（CI 改动走 `workflow_dispatch` 手动验证）；发布只走 `release-v2` 原子推送或 `workflow_dispatch`（`skip_tests` / `build_only`）。
- 凡发布 tag 必须同步更新本文件（`UPDATE-LOG.md`），与各包 `CHANGELOG.md` 同等级别的发布门禁。
- v1.0.9 npm 包已发布（trusted publishing）；GitHub Release 资产在修复后重新发布中。

### 同步基线

- 当前基于 **OMP 17.3.5**。
- **尚未同步 OMP 17.3.7 / 17.3.8**（OMP Release Sync Policy 要求官方 tag 完整验证后合并，待后续版本跟进）。

## 早期版本（v1.0.8）

- 桌面版与系统托盘（关闭窗口后常驻托盘）。
- 独立的追踪文档功能（默认关闭，`tracking.enabled`）。

更早版本记录见各包 `packages/*/CHANGELOG.md`。
