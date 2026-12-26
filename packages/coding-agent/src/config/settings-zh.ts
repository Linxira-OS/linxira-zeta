/**
 * Simplified Chinese localization for the settings UI.
 *
 * The registered settings (each `register()` definition in the per-domain
 * `settings.ts` files) ship English `ui.label` / `ui.description` /
 * `ui.options` text and English group/tab names. This
 * module is the zh overlay: it maps every tab, every TAB_GROUPS group, every
 * setting with a `ui:` block, and every submenu option to natural Simplified
 * Chinese. An `enum` declares bare values and no `ui.options`, so its values
 * are keyed here too: one table names a setting's label, every choice, and the
 * value its row shows. The TUI selector consumes these maps through
 * `localizeSettingUi` and `localizeEnumOptions` (applied by
 * `config/settings-ui.ts`), and the web settings panel consumes them directly
 * via the gateway; both fall back to the schema text for any key that is
 * missing here.
 *
 * Keep this file in lockstep with the registry: the completeness test asserts
 * that every tab, group, ui-blocked path, ui.options entry, and enum value is
 * covered.
 */
import type { AnyUiMetadata, SettingTab, SubmenuOption } from "./settings-defs";
import type { SettingPath } from "./settings-schema";

/** Tab labels for the settings tab bar (zh). */
export const ZH_TAB_LABELS: Record<SettingTab, string> = {
	appearance: "外观",
	model: "模型",
	interaction: "交互",
	context: "上下文",
	memory: "记忆",
	files: "文件",
	shell: "终端",
	tools: "工具",
	tasks: "任务",
	providers: "服务商",
};

/** Group heading labels, keyed by the raw group id used in TAB_GROUPS. */
export const ZH_GROUP_LABELS: Record<string, string> = {
	General: "通用",
	Strategy: "策略",
	Theme: "主题",
	"Status Line": "状态栏",
	Display: "显示",
	"Turn Footer": "回合页脚",
	Images: "图片",
	Thinking: "思考",
	Sampling: "采样",
	Prompt: "提示词",
	"Retry & Fallback": "重试与回退",
	Advisor: "顾问",
	Prewalk: "预遍历",
	Vision: "视觉",
	Roles: "角色",
	Input: "输入",
	Approvals: "审批",
	Notifications: "通知",
	Speech: "语音",
	Share: "分享",
	Stream: "直播流",
	"Magic Keywords": "魔法关键词",
	"Startup & Updates": "启动与更新",
	"Power (macOS)": "电源（macOS）",
	Agent: "智能体",
	Compatibility: "兼容性",
	Git: "Git 仓库",
	Compaction: "压缩",
	"Zeta Context Cache": "Zeta 上下文缓存",
	"Binary Ninja": "Binary Ninja（二进制分析）",
	"Rules (TTSR)": "规则（TTSR）",
	Experimental: "实验性",
	"Auto-Learn": "自动学习",
	Dreaming: "梦境",
	Output: "输出",
	Mnemopi: "记忆模型",
	Taste: "写法先进",
	Catalog: "模型目录",
	SiYuan: "思源",
	Hindsight: "回溯分析",
	Editing: "编辑",
	Reading: "读取",
	"Read Summaries": "读取摘要",
	LSP: "LSP 语言服务",
	Bash: "Shell 命令",
	"Eval & Runtimes": "Eval 与运行时",
	"Available Tools": "可用工具",
	Todos: "待办",
	"Grep & Browser": "Grep 与浏览器",
	Find: "查找",
	Computer: "电脑",
	Disassembler: "反汇编",
	Ghidra: "Ghidra 分析",
	"IDA Pro": "IDA Pro",
	GitHub: "GitHub 集成",
	"Output Limits": "输出限制",
	Execution: "执行",
	"Discovery & MCP": "发现与 MCP",
	Extensions: "扩展",
	Developer: "开发者",
	Collab: "协作",
	Exposure: "暴露范围",
	Modes: "模式",
	Subagents: "子代理",
	Isolation: "隔离",
	"Commands & Skills": "命令与技能",
	Skills: "技能",
	Team: "团队",
	Services: "服务",
	Fireworks: "Fireworks 模型",
	"Tiny Model": "微型模型",
	Protocol: "协议",
	Timeouts: "超时",
	Privacy: "隐私",
	Composer: "输入编辑器",
	Power: "电源",
	Sharpshooter: "精确模式",
	"Session Trash": "会话回收站",
};

/**
 * Setting label/description texts, keyed by SettingPath.
 * `description` is omitted only when the schema entry has no description.
 */
export const ZH_SETTING_TEXTS: Partial<Record<SettingPath, { label: string; description?: string }>> = {
	"tui.renderEmbeds": {
		label: "渲染内嵌图像与页面",
		description: "允许代理通过 img 和 iframe 在支持图形的终端中显示图片与网页，包括远程地址",
	},
	encourageEdits: {
		label: "优先使用编辑工具",
		description: "文件修改使用 edit 工具，禁止通过 sed、Perl 或 Python 直接修改文件",
	},
	"mnemopi.recallRelevance": {
		label: "记忆召回相关性",
		description: "自动召回的记忆注入上下文前，由裁判模型判断它是否与当前任务相关",
	},
	"mnemopi.embeddingQueryPrefix": {
		label: "记忆查询嵌入前缀",
		description: "查询嵌入前添加的文本；适用于 Qwen3-Embedding、E5 等指令型模型，已存储记忆的嵌入保持原样",
	},
	"mnemopi.embeddingInputType": {
		label: "记忆嵌入输入类型",
		description: "嵌入请求发送 input_type：召回使用 query，保存记忆使用 passage；适用于 NVIDIA NIM 等非对称嵌入模型",
	},
	"bash.allowedEnvVars": {
		label: "Shell 允许的环境变量",
		description:
			"匹配 bash.patterns 允许规则时，可作为命令前缀的环境变量精确名称；无通配符，变量值不受限制，只应列出普通构建或测试变量",
	},
	"todo.midRunNudges": { label: "运行中待办提醒", description: "长任务持续修改内容时，提醒代理更新待办列表的频率" },
	"tui.screen": {
		label: "屏幕模式",
		description:
			"普通终端中会话的绘制位置（Tern 自己绘制）。fullscreen（默认）使用备用屏幕，输入框固定在底部，记录在应用内滚动并带右侧滚动条（PgUp/PgDn、Ctrl+Home/Ctrl+End、滚轮），退出时写回终端，除非关闭 Fullscreen Exit Transcript。inline 把记录留在终端回滚区。拖拽选择文本；双击选词，三击选行。⇧+拖拽（iTerm2 为 Option+拖拽）绕过应用选择",
	},
	"tui.fullscreenMouse": {
		label: "全屏鼠标",
		description:
			"在全屏记录中捕获拖拽与滚轮上报。关闭后无需修饰键即可原生选择文本并只用键盘滚动；模态选择器仍可请求鼠标上报",
	},
	"tui.copyOnSelect": {
		label: "选择即复制",
		description: "全屏模式下松开鼠标即复制选中的记录文本。关闭后需使用复制选区快捷键",
	},
	"tui.scrollbar": {
		label: "全屏滚动条",
		description: "全屏记录溢出时在右侧显示可交互滚动条。关闭后改为显示紧凑的剩余行数提示",
	},
	"tui.wheelLines": {
		label: "全屏滚轮行数",
		description: "每次滚轮上报滚动的行数；0 表示自动匹配滚轮速度",
	},
	"tui.exitTranscript": {
		label: "全屏退出时写回记录",
		description: "正常退出全屏时把记录写回普通屏幕。关闭后保持原屏幕不变",
	},
	"find.timeoutMs": {
		label: "查找超时",
		description:
			"单次 find 工具调用的实际时间预算，单位毫秒（1000 到 600000）。较慢或串行的裁判模型可调高；超时后 find 返回已确认的命中",
	},
	"images.questionRouting": {
		label: "图片问题路由",
		description:
			"read 的 ?q= 图片问题由哪个模型回答。Auto 依次尝试视觉角色、默认角色、当前模型，然后任意可用视觉模型（可能在其他服务商）；Active 只用当前模型，无法读图就失败",
	},
	"gitlab.enabled": {
		label: "GitLab CLI",
		description:
			"启用 gitlab 工具（基于 op 的 project、file、issue、merge request、discussion、search、checkout、push 和 CI pipeline 工作流）",
	},
	"find.verifyModel": {
		label: "查找验证模型",
		description: "段落验证优先尝试的模型选择器；未设置或不可用时使用裁判模型，文件名与摘要排序仍使用裁判模型",
	},
	"commit.enabled": {
		label: "选择性提交",
		description: "启用 commit Eval 能力和 /commit，只提交当前代理及其子代理编写的行",
	},
	"ghidra.installDir": {
		label: "Ghidra 安装目录",
		description: "Ghidra 12 及以上版本的安装目录；留空时查找 GHIDRA_INSTALL_DIR、Homebrew 或使用受管下载",
	},
	"ghidra.python": {
		label: "Ghidra Python 解释器",
		description: "可导入 pyghidra 的 Python 解释器；留空时使用安装包内置 wheel 创建的受管环境",
	},
	"auth.unpausedProviders": {
		label: "恢复已暂停服务商",
		description: "恢复已暂停服务商的登录、令牌刷新与已存凭据使用；每项暂停说明需接受的账户风险，项目设置不可修改此项",
	},
	"task.steps": {
		label: "顺序任务步骤",
		description:
			"子代理按有序 steps 执行而不是单个 task：先拿到第一步，每完成一步再拿下一步；超过 4 步时较早消息会携带两步或更多。最后一步的结果就是任务结果。",
	},
	"codexResets.autoRedeem5h": {
		label: "Codex 自动兑换已保存重置（5 小时）",
		description:
			"在仅 5 小时的限流块和可用聊天窗口最长为 5 小时的到期额度上使用已保存的 Codex 重置。unset 会先询问，无提示绝不花费；yes 不询问直接花费；no 从不花费。",
	},
	"codexResets.autoRedeemWeekly": {
		label: "Codex 自动兑换已保存重置（每周）",
		description:
			"在每周限流块和可用聊天窗口为每周的到期额度上使用已保存的 Codex 重置；仅从短暂 429 等待得知的块需要两个 Codex 窗口。unset 会先询问，无提示绝不花费；yes 不询问直接花费；no 从不花费。",
	},
	"claudeResets.autoRedeem5h": {
		label: "Claude 自动兑换已保存重置（5 小时）",
		description:
			"在仅 5 小时的限流块和可用覆盖限制最长为 5 小时的到期额度上使用 Claude Cedar 或 Juniper 重置。unset 会先询问，无提示绝不花费；yes 不询问直接花费；no 从不花费。",
	},
	"claudeResets.autoRedeemWeekly": {
		label: "Claude 自动兑换已保存重置（每周）",
		description:
			"在每周或模型范围的限流块和可用覆盖限制为每周的到期额度上使用 Claude Cedar 重置。unset 会先询问，无提示绝不花费；yes 不询问直接花费；no 从不花费。",
	},
	"claudeResets.autoRedeemFable": {
		label: "Claude 自动兑换 Fable 重置",
		description:
			"使用 Claude Fable 启动重置，它会恢复 Fable 每周用量和 5 小时窗口；只有此设置控制它们。unset 会先询问，无提示绝不花费；yes 不询问直接花费；no 从不花费。",
	},

	"task.autoParallel": {
		label: "自动并行",
		description:
			"让通过 judge 角色解析的原生裁判判断每个新的顶层提示中哪些部分可以并行运行；需要原生裁判和 task 工具，否则不做判断。",
	},
	autoResume: {
		label: "自动恢复",
		description: "自动恢复当前目录中的最近会话",
	},
	"resume.recentCount": {
		label: "恢复页近期会话数",
		description: "全项目恢复页中每个项目默认展开的近期会话数量；默认 3。",
	},
	"backend.enabled": {
		label: "启用后端模式",
		description:
			"为本机使用一个后台后端。默认开启：启动时连接正在运行的后端，TUI 在没有可用后端时才回退本地进程；关闭时每次 zetacode 启动都是本地进程。",
	},
	"backend.workspace": {
		label: "后端默认工作区",
		description: "后台后端启动时所在目录；留空使用稳定默认工作区（`~/.zeta/workspace`）。",
	},
	"backend.autostart": {
		label: "登录时启动后台服务",
		description:
			"随系统启动后台服务（zetacode daemon），开机/登录三分钟后启动。仅限打包版；用 `zetacode daemon install-autostart` 安装系统组件。",
	},
	"claudeResets.salvageHorizonHours": {
		label: "重置抢救窗口",
		description:
			"仅当被覆盖的限额窗口确有可恢复用量、且授权允许提前使用时，才在该小时数内采用服务端选定的 Cedar 重置；0 表示关闭抢救",
	},
	"claudeResets.keepCredits": {
		label: "保留重置额度",
		description: "至少保留这么多次 Claude 重置（0 允许自动花掉最后一次可用重置）；该保留量同样适用于到期抢救",
	},
	"claudeResets.minBlockedMinutes": {
		label: "自动兑换冷却",
		description:
			"仅当自然解封（已耗尽窗口中最晚的那次重置）距离此时限至少这么多分钟时才自动兑换；纯 5 小时重置绝不用于周度或模型级封锁",
	},
	"claudeResets.autoRedeem": {
		label: "自动兑换重置",
		description:
			"自动花掉可用的 Claude Cedar / Juniper 重置：Cedar 仅用于其覆盖的限额，Juniper 只能恢复单一的 5 小时封锁。unset 在首次花费前询问，yes 直接花费，no 关闭封锁恢复与到期抢救",
	},
	"find.enabled": {
		label: "启用 find 工具",
		description:
			"以自然语言搜索文件与行范围，由 judge 模型角色裁决；仅当 judge 角色解析为原生 TypeSafe jev 模型时才自动启用",
	},
	"eval.autoProvision": {
		label: "自动配置 eval 环境",
		description: "首次安装时自动创建受管的 JavaScript eval 包环境",
	},
	"ttsr.judge": {
		label: "JIT 规则判定",
		description:
			"让 judge 模型角色对每条 `question` 规则提问（基于已完成的回复、推理与工具调用）；肯定回答则以警告形式注入该规则",
	},
	"composer.shape": {
		label: "编辑栏形状",
		description: "编辑栏和状态行的视觉布局",
	},
	"composer.recallClearedDrafts": {
		label: "找回已清除的草稿",
		description: "用 Ctrl+C 清除的草稿在退出前仍可通过本地上/下方向键找回；关闭后影响后续清除操作",
	},
	"composer.predictions": {
		label: "输入框预测",
		description:
			"一轮完成后，请当前模型预测你的下一条消息，并以幽灵文本显示在空输入框中；Tab 或右方向键可插入但不发送。额外消耗：每完成一轮都会多发送一次计费请求，计入整个会话（见 /stats）",
	},
	"composer.predictionAlternatives": {
		label: "预测候选数",
		description:
			"请求最多四条不同的预测而不是一条，最可能的排在最前。幽灵文本显示与当前草稿匹配的第一条；插入一条后再次按 Tab 可选择另一条。同一次请求会返回更多输出 token",
	},
	"contextFiles.extra": {
		label: "额外上下文文件",
		description:
			'AGENTS.md 之外额外加载的指令文件名。使用名称的 JSON 列表而非路径，例如 ["AGENTS.local.md"]；[] 表示不加载额外文件。需新建会话后生效',
	},
	"statusLine.contextLine": {
		label: "上下文响应行",
		description: "左右分段之间的行如何反映上下文使用情况（仅限 box 编辑栏形状）",
	},
	modelRoles: {
		label: "模型角色",
		description: "角色 → 提供商/模型[:思考级别] 的分配（例如 'anthropic/claude-sonnet-4-5:high'）。空值移除该角色。",
	},
	extendedContext: {
		label: "扩展上下文",
		description:
			"对超过阈值时额外计费的模型使用高级长上下文窗口（例如 GPT-5.6 1M 在 272K 以上对输入加倍收费）；关闭则以标准定价窗口为上限",
	},
	"compaction.asyncEnabled": {
		label: "异步压缩",
		description: "在上下文接近压缩阈值时后台推测性摘要，然后在越过阈值时拼接就绪结果",
	},
	"eval.autoBackground.enabled": {
		label: "Eval 自动后台",
		description: "自动将长时间运行的 eval 单元放到后台执行，稍后交付结果",
	},
	"power.sleepPrevention": {
		label: "防睡眠",
		description: "在活跃会话期间阻止 macOS 睡眠。每个级别是累加的——它包含所有更低级别的标志。",
	},
	"advisor.enabled": {
		label: "启用顾问",
		description: '搭配第二个模型（分配给"advisor"角色），被动审查每一轮并注入备注。',
	},
	"prewalk.enabled": {
		label: "启用预遍历",
		description:
			'先在当前模型上运行，然后在计划提示的待办列表就绪后的第一次编辑/写入时切换到快速/廉价模型（默认为"smol"角色）——强模型负责规划、提交待办并开始实现，之后再交接。可通过 --prewalk / --no-prewalk 按会话覆盖。',
	},
	"prewalk.auto": {
		label: "自动预遍历",
		description:
			"让通过 'judge' 角色解析的原生裁判判断每个新的顶层用户任务是否前载了其困难推理。需要原生裁判；没有时不进行任何分类。独立于“启用预遍历”。",
	},
	"prewalk.autoTarget": {
		label: "自动预遍历目标",
		description: "自动预遍历在第一次编辑/写入时交接到的模型或角色（默认 '@smol'）。",
	},
	"advisor.syncBacklog": {
		label: "顾问同步积压",
		description: "当顾问落后超过这么多轮时，最多暂停主智能体 30 秒。关闭可禁用追赶延迟。",
	},
	"advisor.immuneTurns": {
		label: "顾问免疫轮次",
		description: "当顾问的疑虑或阻塞打断后，在接下来的这么多主轮次中以非打断方式路由后续疑虑/阻塞。",
	},
	"advisor.continueSeverity": {
		label: "顾问续行严重级别",
		description:
			"智能体给出最终答案后，能唤醒它继续工作的顾问笔记所需的最低严重级别。低于该级别的笔记只留在对话末尾的卡片中，随你的下一条消息送达。",
	},
	"advisor.maxNotesPerUpdate": {
		label: "顾问每次更新最多建议数",
		description: "每次顾问提示更新最多接受的非阻塞建议数（1–32；UI 提供 1–5 快捷选项）。阻塞类建议不受限。",
	},
	"advisor.evictStaleResults": {
		label: "顾问清理陈旧结果",
		description: "每次审阅前，把顾问较早审阅的 read/grep/glob 输出替换为简短占位符。最新一次审阅保留。",
	},
	"advisor.reviewMode": {
		label: "顾问审阅模式",
		description: "没有 WATCHDOG.yml 名册时的默认顾问节奏。turn 在每个主要回合后审阅；agent-end 仅在最终产出时审阅。",
	},
	"advisor.reviewInterval": {
		label: "顾问审阅间隔",
		description:
			"没有 WATCHDOG.yml 名册时的默认顾问节奏：每 N 个符合条件的主要更新审阅一次。1 表示每次更新。被跳过的更新会随下一次计划审阅一并发送。",
	},

	"git.enabled": {
		label: "启用 Git 集成",
		description: "在 TUI 中显示 git 分支、状态和 PR 信息，并监视仓库元数据。",
	},
	"providers.maxInFlightRequests": {
		label: "最大并发请求数",
		description:
			'每个服务商 ID（例如 "openai" 或 "anthropic"）的最大并发 LLM 请求数，在共享此配置根目录的本地 zeta 进程间共享。未列出的服务商不受限制。',
	},
	modelRoleStorage: {
		label: "模型角色存储",
		description: "模型选择器角色分配保存的位置",
	},
	"models.catalog.mode": {
		label: "模型目录",
		description: "auto 会从兼容 models.dev 的目录刷新服务商元数据；bundled 只使用随包目录，保证离线与版本稳定。",
	},
	"models.catalog.url": {
		label: "目录镜像地址",
		description: "可选的 models.dev 兼容目录或镜像地址（zstd 或 JSON）。留空使用内置源；默认源慢或被阻断时可改这里。",
	},
	"models.catalog.timeoutMs": {
		label: "目录拉取超时",
		description: "拉取远端目录元数据的最长等待时间；超时后回退到缓存或随包目录。",
	},

	"providers.openaiLiveSteering": {
		label: "OpenAI 实时引导",
		description: "允许在 OpenAI 实时会话进行中注入引导指令",
	},
	"mcp.startupTimeoutMs": {
		label: "MCP 启动等待窗口",
		description: "等待 MCP 服务器完成初始化的毫秒数；超时后按未连接处理",
	},
	"disassembler.backend": {
		label: "反汇编后端",
		description: "显式分析使用 IDA 或 Ghidra；直接读取二进制只显示文件元数据",
	},
	"ida.python": {
		label: "IDA Python 解释器",
		description: "用于 IDAPython 脚本的 Python 解释器路径",
	},
	"ida.installDir": {
		label: "IDA 安装目录",
		description: "IDA Pro 的安装目录；用于定位 idalib 与头文件",
	},
	"disassembler.maxOpen": {
		label: "最大打开数据库数",
		description: "每个项目同时打开的数据库上限；被引用的数据库不会被自动关闭",
	},
	"disassembler.idleCloseSec": {
		label: "空闲关闭超时（秒）",
		description: "无引用数据库空闲达到该时长后保存并关闭；0 表示不自动关闭",
	},
	language: {
		label: "语言",
		description: "界面、自动生成的会话和任务名称、空闲摘要所用语言",
	},
	"theme.dark": {
		label: "深色主题",
		description: "终端为深色背景时使用的主题",
	},
	"theme.light": {
		label: "浅色主题",
		description: "终端为浅色背景时使用的主题",
	},
	symbolPreset: {
		label: "符号预设",
		description: "图标和符号使用的字形集（Unicode、Nerd Font 或 ASCII）",
	},
	colorBlindMode: {
		label: "色盲模式",
		description: "diff 新增内容使用蓝色而非绿色",
	},
	"statusLine.preset": {
		label: "状态栏预设",
		description: "预置的状态栏配置",
	},
	"statusLine.separator": {
		label: "状态栏分隔符",
		description: "片段之间分隔符的样式",
	},
	"statusLine.sessionAccent": {
		label: "会话强调色",
		description: "编辑器边框和状态栏间隔使用会话名称的颜色",
	},
	"statusLine.transparent": {
		label: "透明状态栏",
		description:
			"状态栏使用终端的默认背景而非主题的 `statusLineBg`。Powerline 端帽会被移除，因为它们需要对比填充来衔接周围终端。",
	},
	"statusLine.compactThinkingLevel": {
		label: "紧凑思考级别",
		description: "在模型名称上以单个图标显示思考级别，而非单独的 ` · <级别>` 后缀。",
	},
	"tools.artifactSpillThreshold": {
		label: "工件溢出阈值（KB）",
		description: "超过此大小的工具输出保存为工件；尾部保留在内联位置",
	},
	"tools.artifactTailBytes": {
		label: "工件尾部大小（KB）",
		description: "输出溢出到工件时保留的内联尾部内容量",
	},
	"tools.artifactHeadBytes": {
		label: "工件头部大小（KB）",
		description: "输出溢出到工件时，除尾部外保留在头部内联的内容量（中间省略）。0 表示禁用——仅保留尾部。",
	},
	"tools.artifactMaxBytes": {
		label: "工件文件上限（MB）",
		description:
			"流式工具输出（bash、python、js eval）保存的工件文件大小上限。较大输出保留开头（至多 3 MB）与最近尾部，中间以截断提示衔接。0 = 不限量。",
	},
	"ratchet.enabled": {
		label: "棘轮递进（Ratchet）",
		description: "启用 ratchet eval/hillclimb 预奏环境；/ratchet 可为当前会话开启",
	},
	"tools.outputMaxColumns": {
		label: "输出列数上限",
		description:
			"流式工具输出（bash、python、js eval）和 `read` 的每行字节上限。超过此宽度的行以省略号截断；到下一个换行符为止的剩余字节会被丢弃。0 表示禁用。",
	},
	"tools.artifactTailLines": {
		label: "工件尾部行数",
		description: "输出溢出到工件时保留的内联尾部内容最大行数",
	},
	"tools.speculativeExecution.enabled": {
		label: "实验性投机执行",
		description:
			"启用可丢弃安全的首批切片：通过直接读取调用和嵌套 eval 执行经过验证的本地读取。网络请求、提供商补全和真实文件系统写入不在此基线范围内。",
	},
	"tools.speculativeExecution.maxInFlight": {
		label: "投机执行并发数",
		description: "常规分发前允许并行运行的已验证本地读取数量上限。",
	},
	"statusLine.showHookStatus": {
		label: "显示钩子状态",
		description: "在状态栏下方显示钩子状态消息",
	},
	"terminal.showImages": {
		label: "显示内联图片",
		description: "在终端内联渲染图片",
	},
	"terminal.imageMode": {
		label: "终端图片模式",
		description:
			"zetawork 终端窗格是否解码并绘制 Kitty 图片（auto：自动检测；on：始终；off：从不，APC 只剥离不解码）",
	},
	"editor.autoInstall": {
		label: "自动安装编辑器",
		description: "切换到编辑器时若未安装 @linxiraos/editor 包则自动安装",
	},
	"images.autoResize": {
		label: "自动调整图片大小",
		description: "将大图片调整为最大 2000x2000 以获得更好的模型兼容性",
	},
	"images.blockImages": {
		label: "屏蔽图片",
		description: "阻止图片发送给 LLM 服务商",
	},
	"images.describeForTextModels": {
		label: "为文本模型描述图片",
		description: "当图片附加到不支持视觉的模型时，将其保存到 local:// 并从具备视觉能力的模型注入描述，而不是丢弃它",
	},
	"images.questionTimeoutMs": {
		label: "图片问答超时",
		description:
			"read 的 ?q= 图片问答背后视觉模型调用的单次超时（毫秒）。停滞的服务商会快速以超时错误失败，而不是阻塞到手动中止。设为 0 禁用超时。",
	},
	"terminal.showProgress": {
		label: "原生终端进度",
		description: "在智能体或上下文维护运行时发送 OSC 9;4 不确定进度",
	},
	"terminal.programStatus": {
		label: "程序状态（OSC 7501）",
		description: "通过 OSC 7501 上报智能体正在工作、等待你输入、已完成或失败，供终端标签页指示器与智能体收件箱使用",
	},
	"tui.completeScrollback": {
		label: "完整回滚",
		description:
			"把被增高的 HUD 或对话框挤出屏幕的记录行直接送入回滚区；缩回时记录与输入框之间会留空行，直到新输出填满",
	},
	"tui.textSizing": {
		label: "大标题（Kitty）",
		description:
			"使用 Kitty 的 OSC 66 文本缩放协议以 2 倍大小渲染 Markdown H1 标题。仅对 Kitty 终端生效；其他终端忽略。默认关闭。",
	},
	"tui.renderMermaid": {
		label: "渲染 Mermaid 图表",
		description: "将 Mermaid 围栏代码块渲染为 ASCII 图表",
	},
	"tui.renderSvg": {
		label: "渲染 SVG 图形",
		description: "邀请智能体以 SVG 绘制图表与图示，并在支持图形显示的终端上内联渲染为图像",
	},
	"tui.autoGraph": {
		label: "表格自动图表",
		description: "在回答中的数字表格下方绘制图表（使用你的主题配色，仅限支持图形显示的终端）",
	},
	"tui.maxInlineImageColumns": {
		label: "内联图像最大宽度",
		description: "内联图像的最大宽度（终端列数，默认 100）。设为 0 表示不限（仅受终端宽度约束）。",
	},
	"tui.maxInlineImageRows": {
		label: "内联图像最大高度",
		description: "内联图像的最大高度（终端行数，默认 20）。设为 0 表示仅使用视口比例限制（终端高度的 60%）。",
	},
	"strategy.promptInjection": {
		label: "提示词注入",
		description: "将当前 /strategy 指令注入对话；关闭后保留模式选择但不改变模型行为。",
	},

	"tui.maxInlineImages": {
		label: "内联图像上限",
		description:
			"作为终端实时图形保留的内联图像最大数量（默认 8）。超限后较旧的图像通过整屏重绘回退为文字占位符。设为 0 表示全部保留（不限）。",
	},
	"tui.codexResetFireworks": {
		label: "Codex 重置烟花",
		description: "以顶部三分之一区域的烟花动画庆祝非计划内的 Codex 每周用量重置和新存入的保存重置，直到按 Esc 才消失",
	},
	"tui.titleState": {
		label: "终端标题运行状态",
		description:
			"在终端标题的分隔符中显示智能体运行状态——工作时为动画加载符（Windows 上为静态 ':'），轮到您时为 '>'，智能体等待您时为 '!'",
	},
	"tui.titleSpinner": {
		label: "终端标题加载符",
		description: "终端标题中工作状态加载符使用的字形集——盲文扫掠、月相填充、单点循环或 ASCII 安全线条",
	},
	"tui.hyperlinks": {
		label: "终端超链接",
		description:
			"将路径和 URL 包装在 OSC 8 超链接中，实现终端原生点击打开（auto：检测支持；off：从不；always：无条件）",
	},
	"tui.tight": {
		label: "紧凑布局",
		description: "移除终端输出左右两侧的 1 字符水平内边距",
	},

	"tui.mouse": {
		label: "鼠标点击聚焦",
		description:
			"捕获主会话中的鼠标点击，使活跃的子智能体卡片、HUD 行和控件可以点击聚焦，目标上会显示悬停高亮（默认开启）；扩展链接的点击会交给扩展（链接提示键可在不启用鼠标时选择）。启用时原生的文本选择变为 Shift+拖拽，内联模式下鼠标捕获会停止原生滚轮滚动——请使用终端键盘滚动或关闭此选项",
	},
	"tui.vimMode": {
		label: "Vim 编辑模式",
		description:
			"模态提示编辑。Escape 离开 Insert 模式；Normal 模式支持 hjkl、0、$、^、w、b、e、gg、G、计数、x/D/C、dd/yy、p 和 u；操作符可接动作或文本对象（diw、ca(、dap）；v/V 开始 Visual 选择，y 复制，d 删除",
	},
	"tui.vimModeDisplay": {
		label: "Vim 模式指示器",
		description: "当前 Vim 模式在状态行中的呈现方式",
	},
	"tui.vimShowCommand": {
		label: "Vim 命令显示",
		description:
			"在状态行显示正在输入的命令，类似 Vim 的 showcmd：例如输入到最后的 d 之前显示 15d；即使隐藏模式指示器也会显示",
	},
	"tui.vimYankToClipboard": {
		label: "Vim 复制到剪贴板",
		description: '每次 Vim 复制也写入系统剪贴板，等价于 Vim 的 clipboard=unnamed；关闭时只有 "+y 和 "*y 会写入',
	},
	"tui.vimStartMode": {
		label: "Vim 起始模式",
		description: "每个新提示开始时的模式：启动时、每次发送消息后，以及对话框文本框中",
	},
	"tui.sidebar": {
		label: "侧边栏",
		description:
			"终端宽度足够时显示右侧边栏（任务、子代理、MCP 健康状态，以及缓存的 git 分支/状态/最近提交）；宽度不足时自动隐藏",
	},
	"tui.sidebarWidgets": {
		label: "侧边栏小组件",
		description: "显示扩展注册的第三方侧边栏小组件",
	},
	"tui.reactions": {
		label: "智能体表情回应",
		description: "邀请智能体在其消息气泡上以 emoji 徽标回应你的消息",
	},
	"display.shimmer": {
		label: "微光动画",
		description: "工作/加载消息的动画样式",
	},
	"display.smoothStreaming": {
		label: "平滑流式输出",
		description: "在分块到达时平滑地显示助手文本和流式工具输入",
	},
	"display.subagentLivePreview": {
		label: "子智能体实时预览",
		description: "在每个固定的子智能体行下方显示其当前（或最近一次）工具调用",
	},
	"display.pinnedAgents": {
		label: "固定智能体",
		description: "编辑器上方的固定活跃智能体跳转列表（off 隐藏；collapsed 显示数行并可展开；full 列出全部）",
	},
	"display.cacheMissMarker": {
		label: "缓存未命中标记",
		description: "在请求丢失（未命中）提示词缓存的助手轮次上方显示分隔线",
	},
	"display.advisorCollapsedLines": {
		label: "顾问折叠行数",
		description: "折叠的顾问卡片在标题下最多显示多少行注释（0 表示保留完整预览；使用工具输出开关展开）",
	},
	"prewalk.from": {
		label: "预走规划模型",
		description: "执行 /prewalk restart 后用于规划的模型或角色（默认 '@default'）。",
	},
	"prewalk.into": {
		label: "预走目标模型",
		description:
			"预走在首次编辑/写入时交接给的模型或角色（默认 '@smol'）；/prewalk、/prewalk restart、启用预走和 --prewalk 使用；自动预走使用自己的目标。",
	},
	"retry.rateLimitWalksChain": {
		label: "限流穿越回退链",
		description:
			"遇到限流时，不因当前轮次由失败模型签名而阻塞 retry.fallbackChains 的回退链。关闭（默认）时，该轮次会继续重试被限流模型直到 retry.maxRetries 用尽，才进入回退链。",
	},
	"out.enabled": {
		label: "out:// 中途回复",
		description:
			"允许智能体通过写入 out:// 在任务中途回复，像普通回复一样显示且不结束当前轮次。未设置时：交互式 TUI 开启，print、RPC 和 ACP 关闭。",
	},
	"tools.xdevNotices": {
		label: "xd:// 挂载通知",
		description: "MCP 或扩展工具挂载/卸载时显示 `xd://: mounted …` 通知；模型仍会在下一次提示中得知变化。",
	},
	"extensionRenderers.assistantText": {
		label: "扩展回复渲染器",
		description:
			"允许扩展改变助手回复的绘制方式、原地重绘回复并接收自身链接点击；会话、导出和模型上下文仍保留原始回复。",
	},
	"task.file": {
		label: "从文件读取任务指令",
		description: "允许 task 工具从文件读取子代理指令（taskFile），并记录路径与 SHA-256。",
	},
	"display.collapseCompacted": {
		label: "折叠压缩历史",
		description: "在实时记录中将压缩前的历史折叠到摘要分隔线之后；禁用则保留完整记录，并在每个压缩点显示分隔线",
	},
	showHardwareCursor: {
		label: "显示硬件光标",
		description: "显示终端光标以支持 IME",
	},
	"tui.imeSafeCursor": {
		label: "IME 安全提示符布局",
		description: "将提示符的底部边框移动到单独一行，以免 macOS IME 预编辑将其移位",
	},
	defaultThinkingLevel: {
		label: "思考级别",
		description: "支持思考的模型的推理深度",
	},
	hideThinkingBlock: {
		label: "隐藏思考块",
		description: "隐藏助手响应中的思考块",
	},
	proseOnlyThinking: {
		label: "仅散文思考",
		description: "从思考摘要中省略代码块，并用省略号代替",
	},
	omitThinking: {
		label: "省略思考摘要",
		description: "指示上游服务商在响应中完全省略思考摘要（在支持的情况下）",
	},
	externalThinking: {
		label: "外部思考",
		description: "私有草稿；不向用户显示。禁用受支持的 GPT、Claude 和 Gemini 推理",
	},
	"tui.resizeScrollback": {
		label: "调整大小回滚",
		description: "终端调整大小后刷新保留在回滚中的转录行的方式",
	},
	"model.loopGuard.enabled": {
		label: "循环防护",
		description: "为模型推理和散文启用自动流循环检测",
	},
	"model.loopGuard.checkAssistantContent": {
		label: "循环防护扫描散文",
		description: "除思考日志外，还将循环防护应用于助手散文消息",
	},
	"model.loopGuard.toolCallReminder": {
		label: "循环防护工具调用提醒",
		description: "当 Gemini 推理流连续发出多个规划头却不调用工具时，中断它并注入提醒以发起工具调用（需要循环防护）",
	},
	"model.toolCallLoopGuard.enabled": {
		label: "工具调用循环防护",
		description: "检测跨轮次的连续相同工具调用并注入纠正性引导",
	},
	"model.toolCallLoopGuard.threshold": {
		label: "工具调用循环阈值",
		description: "注入纠正性引导所需的连续相同工具调用次数",
	},
	"model.toolCallLoopGuard.exemptTools": {
		label: "工具调用循环豁免工具",
		description: "允许连续重复而不触发跨轮循环防护的工具名称",
	},
	inlineToolDescriptors: {
		label: "内联工具描述符",
		description:
			"在系统提示词中渲染完整工具描述符，并从服务商工具模式中剥离顶层/嵌套描述，使描述文本只发送一次。Auto 对 Gemini 模型启用此功能，其他情况禁用",
	},
	includeModelInPrompt: {
		label: "在提示词中包含模型",
		description: "在系统提示词中呈现当前模型标识符，让智能体知道自己在使用哪个模型",
	},
	includeWorkspaceTree: {
		label: "包含工作区树",
		description: "在系统提示词中渲染工作区目录树。警告：文件被修改时，这可能破坏跨会话的提示词缓存。",
	},
	"prompt.progressive": {
		label: "渐进式首轮提示词",
		description:
			"交互式会话的首个请求先使用核心提示词，只暴露 read/bash/edit/write；首个回复后注入技能、AGENTS 文件、规则与完整工具清单。关闭后从第一个 token 起渲染完整提示词",
	},
	"workspace.additionalDirectories": {
		label: "附加工作区目录",
		description:
			"作为附加根目录添加到每个会话的额外工作区目录（多根工作区）。可通过 /add-dir 和 /remove-dir 实时管理。路径相对于 cwd 解析；建议使用绝对路径。智能体会被告知这些根目录存在，并且可以读取/grep/glob 它们。",
	},
	personality: {
		label: "个性",
		description: "渲染到系统提示词个性块的沟通风格",
	},
	temperature: {
		label: "温度",
		description: "采样温度（0 = 确定性，1 = 创造性，-1 = 服务商默认）",
	},
	topP: {
		label: "Top P（核采样）",
		description: "核采样截断值（0-1，-1 = 服务商默认）",
	},
	topK: {
		label: "Top K 采样",
		description: "从 top-K token 中采样（-1 = 服务商默认）",
	},
	minP: {
		label: "Min P 阈值",
		description: "最小概率阈值（0-1，-1 = 服务商默认）",
	},
	presencePenalty: {
		label: "存在惩罚",
		description: "引入已存在 token 的惩罚（-1 = 服务商默认）",
	},
	repetitionPenalty: {
		label: "重复惩罚",
		description: "重复 token 的惩罚（-1 = 服务商默认）",
	},
	textVerbosity: {
		label: "文本详细程度",
		description: "OpenAI Responses 和 Codex 响应的详细程度（低、中或高）",
	},
	"tier.openai": {
		label: "服务层级 — OpenAI",
		description:
			"OpenAI / OpenAI-Codex 请求以及经由 OpenRouter 路由的 OpenAI 系列模型的处理层级（none = 省略）。作为 `service_tier` 发送。",
	},
	"tier.anthropic": {
		label: "服务层级 — Anthropic",
		description:
			'Claude 请求的处理层级。`priority` 在受支持的直接 Anthropic 模型上启用快速模式（`speed: "fast"`）；在 Bedrock/Vertex Claude 及经由 OpenRouter 时忽略。',
	},
	"tier.google": {
		label: "服务层级 — Google",
		description:
			"Gemini（Google AI Studio + Vertex）请求以及经由 OpenRouter 路由的 Google 系列模型的处理层级（none = 省略）。作为顶层 `serviceTier` 字段发送。",
	},
	"tier.subagent": {
		label: "服务层级 — 子代理",
		description:
			"生成的 task/eval 子代理的服务层级。Inherit = 与主智能体的实时分系列层级保持一致（跟踪 /fast）；选择一个值可将其应用于子代理模型所属的任何系列。",
	},
	"tier.advisor": {
		label: "服务层级 — 顾问",
		description:
			"顾问模型的服务层级。None = 标准处理；Inherit = 与主智能体的实时分系列层级保持一致；选择一个值可将其应用于顾问模型所属系列。",
	},
	"retry.fallbackOn": {
		label: "回退触发条件",
		description:
			"哪些失败的请求可以切换到已配置的回退模型。任何错误 = 所有服务商错误都可切换；仅用量上限 = 只在用量上限时切换，其他错误在原模型重试后再呈现；除用量上限外 = 用量上限等待或呈现，其他错误才切换。",
	},
	"retry.enabled": {
		label: "自动重试",
		description: "自动重试失败的轮次，而不是立即将错误呈现给你",
	},
	"retry.maxRetries": {
		label: "重试次数",
		description: "API 错误的最大重试次数",
	},
	"retry.maxDelayMs": {
		label: "最大重试延迟",
		description:
			"重试之间的最大等待时间（毫秒）。当服务商要求等待超过此时间且凭据或模型回退均未成功时，请求将快速失败而不是等待（例如 Anthropic 3 小时的限流窗口）。",
	},
	"retry.waitForUsageReset": {
		label: "等待用量重置",
		description:
			"当服务商报告用量耗尽并给出重置时间（如 5 小时或每周配额窗口）时，会话将休眠至重置时刻，而不是超过 retry.maxDelayMs 后快速失败。等待可随时中断（Esc），但会一并挂起子代理，无人值守运行时请保持关闭。",
	},
	"retry.modelFallback": {
		label: "重试模型回退",
		description: "允许重试恢复切换到已配置的回退模型",
	},
	"retry.usageAwareFallback": {
		label: "用量感知回退",
		description:
			"在达到硬用量限制前，使用可靠的编程套餐配额报告优先选择同服务商账户，然后选择已配置的回退模型。普通配置的 API 密钥不在此列。",
	},
	"retry.usageReservePct": {
		label: "预留余量",
		description: "当编程套餐模型的剩余用量百分比低于此值时，将其视为接近限额。未知或未映射的用量保持主模型不变。",
	},
	"retry.usageReservePolicy": {
		label: "预留策略",
		description: "当所有同服务商编程套餐账户都处于预留余量内时该怎么做。",
	},
	"retry.fallbackChains": {
		label: "重试回退链",
		description:
			'将模型角色、模型选择器（"provider/model-id"）或服务商通配符（"provider/*"）映射到有序回退选择器的 JSON 对象，例如 {"default":["openai/gpt-4o-mini"],"google-antigravity/*":["google/*","google-vertex/*"]}。以模型为键的条目在该模型/服务商激活时适用，与角色无关；"provider/*" 条目保留失败模型的 id 并替换服务商。带 id 前缀的通配符（"openrouter/google/*"）会为失败模型的裸 id 重新加前缀（google-antigravity/gemini-x -> openrouter/google/gemini-x），作为键使用时仅匹配该服务商在前缀下的 id。',
	},
	"retry.fallbackRevertPolicy": {
		label: "回退还原策略",
		description: "回退后何时返回主模型",
	},
	"providers.anthropic.serverSideFallback": {
		label: "Anthropic 服务端回退（Fable 5）",
		description:
			"当 Claude Fable 5 / Mythos 5 请求被 Anthropic 的安全分类器阻止时，在 Claude Opus 4.8 服务端重试（Anthropic `server-side-fallback-2026-06-01` beta）。需手动开启——保持关闭可保留每次请求在回退前的行为。",
	},
	steeringMode: {
		label: "引导模式",
		description: "智能体工作时如何处理排队消息",
	},
	followUpMode: {
		label: "后续消息模式",
		description: "一轮结束后如何处理后续消息",
	},
	interruptMode: {
		label: "中断模式",
		description: "引导消息何时中断工具执行",
	},
	"btw.inject": {
		label: "/btw 引导注入",
		description:
			"当你向 /btw 询问引导提示词时，它会起草一个包裹在 <inject> 标签中的建议，并在回答中高亮显示；Alt+I（app.btw.inject）会将其发送到主会话。",
	},
	"loop.mode": {
		label: "循环模式",
		description: "重新提交提示词之前，/loop 迭代之间会发生什么",
	},
	"loop.conditionTimeoutMs": {
		label: "循环条件超时（毫秒）",
		description:
			"`/loop --while` / `--until` 条件命令的最长等待时间，超时视为条件失效并停止循环。设为 0 表示无限等待",
	},

	doubleEscapeAction: {
		label: "双击 Esc 操作",
		description: "编辑器为空时连按两次 Esc 的操作",
	},
	"input.bareExitOnEmptySession": {
		label: "空会话裸退出",
		description: "在首条消息之前输入 `exit`、`quit` 或 `q`（不区分大小写）直接退出，而不是把输入交给模型",
	},
	"input.bareSlashCommands": {
		label: "裸斜杠命令",
		description:
			"输入不带前导 `/` 的命令名（如 `model`、`compact`）即运行对应斜杠命令；会话已有消息时需按两次 Enter 确认",
	},
	treeFilterMode: {
		label: "会话树过滤器",
		description: "打开会话树时的默认过滤模式",
	},
	autocompleteMaxVisible: {
		label: "自动补全条目",
		description: "自动补全下拉菜单中的最大可见条目数（3-20）",
	},
	emojiAutocomplete: {
		label: "Emoji 自动补全",
		description: "从 `:name:` 短代码建议 emoji，并展开 `:D` 或 `:-)` 等文本表情",
	},
	"paste.largeMenuThreshold": {
		label: "大粘贴菜单",
		description:
			"当粘贴内容达到这么多行时，提供菜单将其包裹为代码块、包裹在 XML 标签中或保存到文件。0 禁用该菜单（大粘贴仍会折叠为 [Paste] 标记）。",
	},
	"startup.quiet": {
		label: "静默启动",
		description: "跳过欢迎界面和启动状态消息",
	},
	"startup.showSplash": {
		label: "显示启动画面",
		description: "在正常的交互式启动时显示完整的动画设置启动画面，而不重新运行设置。静默启动仍会抑制它。",
	},
	"startup.setupWizard": {
		label: "设置向导",
		description: "每个设置版本展示一次新增的上手步骤",
	},
	"startup.checkUpdate": {
		label: "检查更新",
		description: "启动时检查 zeta 更新",
	},
	"marketplace.autoUpdate": {
		label: "市场自动更新",
		description: "启动时检查插件更新",
	},
	"startup.changelogMode": {
		label: "启动更新日志",
		description: "选择更新说明以摘要、完整详情显示，还是保持隐藏",
	},
	"magicKeywords.enabled": {
		label: "魔法关键词",
		description: "为独立的 ultrathink、orchestrate 和 workflowz 关键词启用隐藏提示",
	},
	"magicKeywords.ultrathink": {
		label: "Ultrathink 关键词",
		description: "让独立的 ultrathink 请求最大自动思考并追加其隐藏提示",
	},
	"magicKeywords.orchestrate": {
		label: "Orchestrate 关键词",
		description: "让独立的 orchestrate 追加其隐藏的多智能体编排提示",
	},
	"magicKeywords.workflow": {
		label: "Workflow 关键词",
		description: "让独立的 workflowz 追加其隐藏的 eval 工作流提示",
	},
	"magicKeywords.jevify": {
		label: "Jevify 关键词",
		description: "让独立的 jevify 追加其隐藏的批量分类提示",
	},
	"completion.notify": {
		label: "完成通知",
		description: "智能体完成一轮时通知",
	},
	"error.notify": {
		label: "错误通知",
		description: "智能体因错误停止时通知",
	},
	"ask.timeout": {
		label: "Ask 超时",
		description: "这么多秒后自动选择推荐的 ask 选项（0 禁用）",
	},
	"ask.notify": {
		label: "Ask 通知",
		description: "当 ask 工具等待输入时通知",
	},
	"recap.enabled": {
		label: "空闲回顾",
		description: "终端空闲后生成当前进展的简短 LLM 回顾",
	},
	"recap.idleSeconds": {
		label: "空闲回顾延迟",
		description: "空闲后显示回顾前等待的秒数",
	},
	"share.redactSecrets": {
		label: "分享密钥脱敏",
		description: "对交给 agent 的 /share 转录稿运行密钥混淆器（使用 secrets.* 配置）",
	},
	"stream.serverUrl": {
		label: "直播服务器",
		description:
			"`zetacode stream` 使用的直播服务器（https://host[:port]）；观众通过 <base>/<你的 Stencil 用户名> 观看",
	},
	"stream.redactPatterns": {
		label: "额外脱敏正则",
		description: "在内置密钥形态与 env/secrets.yml 之外，对每条直播行额外应用的脱敏正则表达式",
	},
	"stt.enabled": {
		label: "语音转文字",
		description: "通过麦克风启用语音转文字输入",
	},
	"stt.language": {
		label: "语音识别语言",
		description: "语音转文字识别语言（例如 en、zh-CN）",
	},
	"stt.modelName": {
		label: "语音模型",
		description:
			"本地设备端语音模型。Parakeet TDT v3（sherpa-onnx）为当前最优默认；Whisper base/small/large-v3-turbo 各档（transformers.js）以大小为代价换取多语言覆盖。首次使用时下载。",
	},
	"stt.submitTrigger": {
		label: "语音转文字提交触发",
		description: '选择语音听写何时自动提交：从不、松开（2 个以上词）、松开且为完整句子，或当我说"提交"时。',
	},
	"contextPromotion.enabled": {
		label: "自动提升上下文",
		description: "上下文溢出时提升到更大上下文的模型，而不是压缩",
	},
	"compaction.enabled": {
		label: "自动压缩",
		description: "上下文过大时自动压缩",
	},
	"compaction.reserveTokens": {
		label: "预留令牌",
		description: "压缩时保留给摘要的令牌预算；留空以使用自动比例预留",
	},
	"compaction.keepRecentTokens": {
		label: "保留近期令牌",
		description: "压缩时原样保留的最近令牌数；更早的上下文会被摘要化",
	},
	"compaction.midTurnEnabled": {
		label: "轮中压缩",
		description: "在下一次服务商请求之前，在安全的轮中工具循环边界检查阈值",
	},
	"compaction.experimentalContextManagement": {
		label: "基于笔记的上下文窗口（实验性）",
		description: "跨上下文窗口保留持久笔记与可搜索的原始历史。重启后更新可用工具。",
	},
	"compaction.methodOrder": {
		label: "压缩方法顺序",
		description: "自动上下文维护的首选回退顺序；不可用或失败的方法会前进到下一个选择",
	},
	"compaction.thresholdPercent": {
		label: "压缩阈值",
		description: "上下文维护的百分比阈值；设为默认以使用旧的基于预留的行为",
	},
	"compaction.thresholdTokens": {
		label: "压缩 token 上限",
		description: "上下文维护的固定 token 上限；设置后覆盖百分比",
	},
	"compaction.handoffSaveToDisk": {
		label: "保存交接文档",
		description: "将生成的交接文档保存为 markdown 文件，用于自动交接流程",
	},
	"compaction.remoteStreamingV2Enabled": {
		label: "远程压缩 V2",
		description: "对兼容的远程压缩模型使用 Responses 流式压缩",
	},
	"compaction.idleEnabled": {
		label: "空闲压缩",
		description: "空闲时若 token 数超过阈值则压缩上下文",
	},
	"compaction.idleThresholdTokens": {
		label: "空闲压缩阈值",
		description: "触发空闲压缩的 token 数上限",
	},
	"compaction.idleTimeoutSeconds": {
		label: "空闲压缩延迟",
		description: "空闲后压缩前等待的秒数",
	},
	"compaction.supersedeReads": {
		label: "取代过期读取",
		description: "同一文件再次被读取时修剪较旧的读取结果（缓存感知，每轮运行）",
	},
	"compaction.dropUseless": {
		label: "省略平淡结果",
		description: "一旦消费，修剪被标记为上下文无用的工具结果（无匹配、超时等待）（缓存感知）",
	},
	"snapcompact.systemPrompt": {
		label: "Snapcompact 系统提示词",
		description:
			"实验性：将选定的系统提示词文本渲染为密集 PNG 图像并附加到第一条用户消息（仅限视觉模型）。节省 token；成像文本将失去提示词缓存。",
	},
	"snapcompact.toolResults": {
		label: "Snapcompact 工具结果",
		description:
			"实验性：将大型历史工具结果渲染为密集 PNG 图像而非文本（仅限视觉模型）。在累积的 read/search 输出上节省 token。",
	},
	"tools.profile": {
		label: "工具配置档",
		description:
			"当前智能体可用的内置工具范围。超精简：read/write/edit/bash（4）；精简增加 web_search（5）；标准增加 glob/grep/find/task/wait/todo/ask（12）；完整开放所有已启用工具。",
	},
	"tools.disabled": {
		label: "停用工具",
		description:
			'永不注册的工具名，例如 ["bash","plugin_manager"]。适用于内置、扩展/自定义/MCP 工具；被拒绝的工具不会出现在 schema 与 xd:// 目录中。',
	},
	"tools.format": {
		label: "工具调用模式",
		description:
			"控制工具如何暴露给模型。Auto 使用服务商原生工具调用，除非所选模型被标记为不支持，此时回退到 GLM 自有方言。Native 强制使用服务商原生工具；其他值强制使用指定的自有方言。在会话启动时生效。",
	},
	"snapcompact.shape": {
		label: "Snapcompact 形状",
		description: "snapcompact 打印文本所用的帧形状（压缩归档与内联成像）。Auto 为当前模型选择调优后的形状。",
	},
	"branchSummary.enabled": {
		label: "分支摘要",
		description: "离开分支时提示进行摘要",
	},
	"memory.backend": {
		label: "记忆后端",
		description: "关闭、本地摘要管线、Mnemopi SQLite 或 Hindsight 远程记忆",
	},
	"memory.dreaming.enabled": {
		label: "人格梦境",
		description: "默认关闭。仅提出供审核的人格候选；需要审核界面和保留策略，且在 memory.backend 关闭时永不运行",
	},
	"sharpshooter.model": {
		label: "Sharpshooter 模型",
		description: "抽取/整合所用的模型选择器，留空使用 smol 角色",
	},
	"taste.enabled": {
		label: "写法先进",
		description: "从你的提示中学习持久的编码偏好，并注入有把握的部分；需要记忆后端，令牌预算紧张时不建议开启",
	},
	"taste.scoping": {
		label: "写法先进作用范围",
		description: "项目读取哪一份存储：全局共享、仅本项目，或本项目加全局",
	},
	"taste.injectionTokenLimit": {
		label: "写法先进注入预算",
		description: "注入的偏好块大致令牌上限",
	},
	"taste.confidenceFloor": {
		label: "写法先进置信下限",
		description: "偏好进入提示所需的最低注入分数（0–1）",
	},
	"autolearn.enabled": {
		label: "自动学习（实验性）",
		description: "智能体停止后，推动它将经验捕获到记忆，并创建/增强隔离的受管技能",
	},
	"autolearn.autoContinue": {
		label: "停止时自动运行捕获",
		description: "开启时，在停止时自动运行一次私有捕获轮（消耗额外 token）。关闭时，仅保留常驻的自动学习指导。",
	},
	"mnemopi.dbPath": {
		label: "Mnemopi 数据库路径",
		description: "可选 SQLite 数据库路径。默认为智能体记忆目录。",
	},
	"mnemopi.bank": {
		label: "Mnemopi 存储库",
		description: "可选共享存储库基础名称。按项目模式从中派生项目本地存储库。",
	},
	"mnemopi.scoping": {
		label: "Mnemopi 作用域",
		description:
			"global = 一个共享存储库；per-project = 每个 cwd 一个隔离存储库；per-project-tagged = 项目本地写入加全局回忆可见性",
	},
	"mnemopi.embeddingVariant": {
		label: "嵌入变体",
		description:
			"本地嵌入模型系列。en = 更强的英文模型；multilingual = 跨语言模型。更改后将在下次启动时重建现有记忆嵌入。",
	},
	"mnemopi.autoRecall": {
		label: "Mnemopi 自动回忆",
		description: "将本地记忆回忆到每个会话的第一轮",
	},
	"mnemopi.autoRetain": {
		label: "Mnemopi 自动保留",
		description: "将完成的对话轮次保留到本地 Mnemopi 记忆",
	},
	"mnemopi.polyphonicRecall": {
		label: "Mnemopi 多路回忆",
		description: "启用 4 路回忆（向量、图、事实、时序），使用互惠排名融合",
	},
	"mnemopi.enhancedRecall": {
		label: "Mnemopi 增强回忆",
		description: "为重复和相似的回忆查询启用分级查询结果缓存",
	},
	"mnemopi.proactiveLinking": {
		label: "Mnemopi 主动链接",
		description: "新记忆存储时摄取到情景图中，链接到相关实体和记忆",
	},
	"mnemopi.noEmbeddings": {
		label: "Mnemopi 禁用嵌入",
		description: "强制使用确定性的纯 FTS 回忆而非向量嵌入",
	},
	"mnemopi.embeddingModel": {
		label: "Mnemopi 嵌入模型",
		description: "高级：显式嵌入模型 id，覆盖变体设置。留空使用 mnemopi.embeddingVariant。",
	},
	"mnemopi.embeddingApiUrl": {
		label: "Mnemopi 嵌入 API URL",
		description: "传递给 Mnemopi 的可选 OpenAI 兼容嵌入端点",
	},
	"mnemopi.embeddingApiKey": {
		label: "Mnemopi 嵌入 API 密钥",
		description: "传递给 Mnemopi 的可选嵌入 API 密钥",
	},
	"mnemopi.llmMode": {
		label: "Mnemopi LLM 模式",
		description: "不使用 LLM、使用在线微型模型（/models 中的 TINY 角色，否则 @smol），或使用远程 OpenAI 兼容端点",
	},
	"mnemopi.llmBaseUrl": {
		label: "Mnemopi LLM 基础 URL",
		description: "Mnemopi 远程模式的可选 OpenAI 兼容 LLM 端点",
	},
	"mnemopi.llmApiKey": {
		label: "Mnemopi LLM API 密钥",
		description: "Mnemopi 远程模式的可选 LLM API 密钥",
	},
	"mnemopi.llmModel": {
		label: "Mnemopi LLM 模型",
		description: "Mnemopi 远程模式的可选 LLM 模型名称",
	},
	"hindsight.apiUrl": {
		label: "Hindsight API 地址",
		description: "Hindsight 服务器 URL（云或自托管）",
	},
	"hindsight.apiToken": {
		label: "Hindsight API 令牌",
		description: "用于已认证 Hindsight 服务器的 Bearer 令牌",
	},
	"hindsight.bankId": {
		label: "Hindsight 存储库 ID",
		description: "记忆存储库标识符（默认：项目名称）",
	},
	"hindsight.scoping": {
		label: "Hindsight 作用域",
		description:
			"global = 一个共享存储库；per-project = 每个 cwd 一个隔离存储库；per-project-tagged = 带项目标签的共享存储库，回忆时全局 + 项目记忆合并",
	},
	"hindsight.globalScope": {
		label: "Hindsight 全局作用域",
		description:
			"允许 retain 和 learn 使用 global 作用域：存储记忆时不带项目标签，因此所有项目都能回忆到。需要 global 或 per-project-tagged 作用域",
	},
	"hindsight.autoRecall": {
		label: "Hindsight 自动回忆",
		description: "在每个会话的第一轮回忆记忆",
	},
	"hindsight.autoRetain": {
		label: "Hindsight 自动保留",
		description: "每 N 轮和在会话边界保留记录",
	},
	"hindsight.retainMode": {
		label: "Hindsight 保留模式",
		description: "full-session = 每个会话 upsert 一个文档，last-turn = 分块",
	},
	"hindsight.mentalModelsEnabled": {
		label: "Hindsight 心智模型",
		description:
			"启动时将精选的反思摘要（心智模型）读入开发者指令。加载存储库上已有的模型——不写入。配合 hindsight.mentalModelAutoSeed 还可自动创建内置种子集。",
	},
	"hindsight.mentalModelAutoSeed": {
		label: "Hindsight 心智模型自动播种",
		description:
			"会话开始时，创建存储库上尚不存在的内置心智模型（project-conventions、project-decisions、user-preferences）。",
	},
	"ttsr.enabled": {
		label: "TTSR 规则中断",
		description: "当输出匹配规则模式时中断智能体的流式输出（Time-Traveling Stream Rules）",
	},
	"ttsr.contextMode": {
		label: "TTSR 上下文模式",
		description: "TTSR 触发时如何处理部分输出",
	},
	"ttsr.interruptMode": {
		label: "TTSR 中断模式",
		description: "何时中断流式输出，何时在完成后注入警告",
	},
	"ttsr.repeatMode": {
		label: "TTSR 重复模式",
		description: "规则如何重复：每会话一次，或在消息间隔后",
	},
	"ttsr.repeatGap": {
		label: "TTSR 重复间隔",
		description: "规则可再次触发前的消息数",
	},
	"ttsr.builtinRules": {
		label: "内置规则",
		description: "加载智能体自带默认规则（可用 ttsr.disabledRules 单独覆盖）",
	},
	"ttsr.disabledRules": {
		label: "禁用规则",
		description: "完全忽略的规则名称（适用于自带默认规则和自定义规则）",
	},
	"edit.mode": {
		label: "编辑模式",
		description: "选择 edit 工具变体（replace、patch、hashline 或 apply_patch）",
	},
	"edit.fuzzyMatch": {
		label: "模糊匹配",
		description: "接受空白差异的高置信度模糊匹配",
	},
	"edit.fuzzyThreshold": {
		label: "模糊匹配阈值",
		description: "接受模糊匹配的相似度阈值（0-1）",
	},
	"edit.streamingAbort": {
		label: "预览失败时中止",
		description: "补丁预览失败时中止流式编辑工具调用",
	},
	"edit.blockAutoGenerated": {
		label: "阻止自动生成文件",
		description: "阻止编辑看似自动生成的文件（protoc、sqlc、swagger 等）",
	},
	"edit.enforceSeenLines": {
		label: "强制已见行保护",
		description: "拒绝以先前 read/search 从未完整显示过的行作为锚点的编辑",
	},
	"session.trashRetentionDays": {
		label: "回收站保留天数",
		description:
			"删除的会话在回收站（~/.zeta/trash/sessions）保留的天数，超过后自动清理。0 表示永久保留。可用 /trash 查看、/restore <序号> 找回。",
	},
	"board.enabled": {
		label: "项目看板",
		description: "在 Team 模式之外启用 board 工具（Team 模式会自动启用）",
	},
	"session.timeInjectEvery": {
		label: "时间注入间隔（工具调用次数）",
		description: "启用动态 time 工具后，每 N 次工具调用注入一次当前时间；用户自身的时间要求优先",
	},
	"session.worktreeScope": {
		label: "恢复工作树范围",
		description: "选择恢复选择器的当前文件夹是否包含其他仓库工作树中的会话",
	},
	readLineNumbers: {
		label: "行号",
		description: "默认在 read 工具输出前附加行号",
	},
	"read.defaultLimit": {
		label: "默认读取上限",
		description: "智能体调用 read 而未指定上限时返回的默认行数",
	},
	"read.renderMarkdown": {
		label: "Markdown 预览",
		description: "将 Markdown 读取结果渲染为格式化终端 Markdown 预览，而非原始源码",
	},
	"read.summarize.enabled": {
		label: "读取摘要",
		description: "当 read 未指定显式选择器时返回结构化代码摘要",
	},
	"read.summarize.prose": {
		label: "散文摘要",
		description: "对 Markdown 和纯文本读取返回结构化摘要",
	},
	"read.summarize.minBodyLines": {
		label: "读取摘要正文行数",
		description: "读取摘要折叠多行正文或字面量前的最小长度",
	},
	"read.summarize.minCommentLines": {
		label: "读取摘要注释行数",
		description: "读取摘要折叠多行块注释前的最小长度",
	},
	"read.summarize.minTotalLines": {
		label: "读取摘要最小文件长度",
		description: "总行数更少的文件将逐字读取，而非结构化摘要",
	},
	"read.summarize.unfoldUntil": {
		label: "读取摘要展开目标",
		description: "BFS 展开可省略区间，直到摘要至少达到这么多可见行。0 仅保留最外层省略。",
	},
	"read.summarize.unfoldLimit": {
		label: "读取摘要展开上限",
		description:
			"BFS 展开时摘要大小的硬性上限。展开后行数超过此值的区间会被跳过（该区间保持折叠），继续展开其余区间。",
	},
	"read.toolResultPreview": {
		label: "内联读取预览",
		description: "在记录中内联渲染 read 工具结果，而非摘要行",
	},
	"lsp.enabled": {
		label: "LSP 代码智能",
		description: "启用 lsp 工具实现代码智能（定义、引用、诊断、重命名）",
	},
	"lsp.lazy": {
		label: "懒加载 LSP",
		description: "首次使用时（lsp 工具或编辑匹配的文件类型）才启动语言服务器，而非会话启动时",
	},
	"lsp.shared": {
		label: "共享语言服务器",
		description: "通过守护进程代理在 zeta 实例间按项目共享一个语言服务器（不可用时回退到私有服务器）",
	},
	"lsp.formatOnWrite": {
		label: "写入时格式化",
		description: "写入后使用 LSP 自动格式化代码文件",
	},
	"lsp.diagnosticsOnWrite": {
		label: "写入时诊断",
		description: "写入代码文件后返回 LSP 诊断",
	},
	"lsp.diagnosticsOnEdit": {
		label: "编辑时诊断",
		description: "编辑代码文件后返回 LSP 诊断",
	},
	"lsp.diagnosticsDeduplicate": {
		label: "诊断去重",
		description: "抑制编辑后已显示过的文件 LSP 诊断；只呈现新的或变化的",
	},
	"lsp.requestTimeout": {
		label: "请求超时",
		description:
			"当 agent 未设置超时时，等待语言服务器返回诊断、悬停等结果的最长秒数；写入后的延迟诊断至少等待这么久。冷启动较慢的服务器可调高。lsp 工具的 timeout 参数仍可按次调高或调低",
	},
	"bash.enabled": {
		label: "Bash 命令执行",
		description: "启用 bash 工具执行 shell 命令",
	},
	"bash.autoBackground.enabled": {
		label: "Bash 自动后台",
		description: "自动将长时间运行的 bash 命令放入后台，稍后交付结果",
	},
	"bash.allowCompoundCommands": {
		label: "允许复合命令",
		description: "按命令逐段评估字面量 && 链；未匹配的段沿用常规 bash 审批策略与模式",
	},
	"bash.clientTerminal": {
		label: "使用编辑器终端",
		description:
			"在 ACP 编辑器的终端中运行前台 bash 调用，而不是嵌入式 shell。默认关闭：运行 shell 永远不会创建或聚焦编辑器终端。启用后终端焦点交给编辑器；Windows 始终使用嵌入式引擎，TUI 会话永不走此路径",
	},
	"bash.patterns": {
		label: "Bash 审批模式",
		description: "有序的 bash 命令审批规则。每个条目包含 match 和 approval 字段；仅支持 '*' 通配符。",
	},
	"bash.gitGuard": {
		label: "Git 防护",
		description:
			"在 bash 工具中拒绝会丢弃或移动共享工作的 git 命令：stash、reset --hard 或重置到其他提交，以及合并/变基冲突之外的 checkout/switch/restore",
	},
	"bashInterceptor.enabled": {
		label: "Bash 拦截器",
		description: "阻止有专用工具的 shell 命令",
	},
	"bash.direnv": {
		label: "direnv 自动加载",
		description:
			"自动将仓库的 direnv/devenv `.envrc` 加载到 bash 会话中，无需手动 `direnv exec` 即可获得 devenv 工具和环境变量。遵循 direnv 的允许列表：未 `direnv allow` 的 `.envrc` 绝不会被执行",
	},
	"bash.direnvLoadTimeoutMs": {
		label: "direnv 加载超时（毫秒）",
		description:
			"首次 `direnv export` 的最大等待时间（冷 devenv shell 可能较慢）；超时后会话在没有 direnv 环境的情况下运行",
	},
	"shellMinimizer.enabled": {
		label: "Shell 精简器",
		description: "将冗长的 shell 输出（git、npm、cargo 等）压缩后再返回给智能体",
	},
	"shellMinimizer.sourceOutlineLevel": {
		label: "Shell 精简器源码大纲",
		description: "cat/read 源码文件的源码大纲模式：default 或 aggressive",
	},
	"eval.py": {
		label: "Python Eval 后端",
		description: "允许 eval 工具将 Python 单元格分派到 IPython 内核",
	},
	"eval.js": {
		label: "JavaScript Eval 后端",
		description: "允许 eval 工具将 JavaScript 单元格分派到进程内运行时",
	},
	"eval.tools.enabled": {
		label: "Eval 定义的工具",
		description:
			"允许 eval 单元格定义工具（Python 的 @tool、JS 的 tool(fn)），供 task、agent() 和 workpool() 子代理调用",
	},
	"eval.workpool.freshAgents": {
		label: "Workpool 每项新建代理",
		description: "为每个 workpool 条目生成全新子代理，而不是复用工作者或批量处理队列条目",
	},
	"python.kernelMode": {
		label: "Python 内核模式",
		description: "在多次 eval 调用间保持 IPython 内核存活，或每次都全新启动",
	},
	"python.interpreter": {
		label: "Python 解释器",
		description: "精确 Python 可执行文件的可选路径。设置后跳过自动 Python 运行时发现。",
	},
	"tools.approval": {
		label: "工具审批策略",
		description:
			"按工具的审批策略。设为 'allow' 自动批准，'prompt' 要求确认，'deny' 阻止。覆盖在所有审批模式下都生效。",
	},
	"tools.restrictedFolders": {
		label: "受限文件夹",
		description:
			'每次读取、写入、编辑、搜索或命令都需要显式批准的文件夹，不受审批模式或已记住的授权影响。该文件夹及其下所有内容都受限；命令按运行所在目录匹配。路径的 JSON 列表，例如 ["~/secrets"]。',
	},
	"tools.approvalMode": {
		label: "工具审批",
		description:
			'工具调用的默认审批行为。"总是询问"仅自动批准只读工具。"询问并记住"还会在读取文件前询问，并可记住该文件或文件夹。"写入"自动批准读取和工作区写入工具。"Yolo"自动批准所有层级；用户策略仍可能提示或阻止。',
	},
	"todo.enabled": {
		label: "待办",
		description: "启用 todo 工具进行任务跟踪",
	},
	"tracking.enabled": {
		label: "项目追踪文档",
		description: "启用 tracking_update 工具，维护当下/将要/过去的时间线追踪与项目文档（默认关闭）",
	},
	"channels.enabled": {
		label: "IM 渠道工具",
		description:
			"启用 channel_send / workspace_run，让 agent 向远程 IM 用户推送进度并委派其他工作区任务（仅 web/桌面模式）",
	},
	"channels.reportPolicy": {
		label: "汇报策略",
		description: "relay 协调者如何把委派工作的结果转给 IM 用户",
	},
	"todo.reminders": {
		label: "待办提醒",
		description: "提醒智能体在停止前完成待办",
	},
	"todo.remindersMax": {
		label: "待办提醒上限",
		description: "放弃前最大待办提醒次数",
	},
	"todo.eager": {
		label: "自动创建待办",
		description: "第一条消息后推动自动创建待办列表的力度",
	},
	"glob.enabled": {
		label: "Glob 文件查找",
		description: "启用 glob 工具进行基于 glob 的文件查找",
	},
	"grep.enabled": {
		label: "Grep 正则搜索",
		description: "启用 grep 工具进行正则内容搜索",
	},
	"grep.contextBefore": {
		label: "Grep 前文上下文",
		description: "每个 grep 匹配前的上下文行数",
	},
	"grep.contextAfter": {
		label: "Grep 后文上下文",
		description: "每个 grep 匹配后的上下文行数",
	},
	"astGrep.enabled": {
		label: "AST 结构化搜索",
		description: "启用 ast_grep 工具进行结构化 AST 搜索",
	},
	"astEdit.enabled": {
		label: "AST 结构化编辑",
		description: "启用 ast_edit 工具进行结构化 AST 重写",
	},
	"debug.enabled": {
		label: "调试（Debug）",
		description: "启用 debug 工具进行基于 DAP 的调试",
	},
	"launch.enabled": {
		label: "启动（Launch）",
		description: "启用 launch 工具监管共享的长期运行项目进程",
	},
	"speechgen.enabled": {
		label: "语音生成",
		description: "启用 tts 工具进行设备端（Phonon）或 xAI Grok Voice 语音文件合成",
	},
	"generate_image.enabled": {
		label: "生成图片",
		description: "启用 generate_image 工具（文生图与编辑）。当 tools.xdev 开启时以 xd:// 设备形式暴露。",
	},
	"computer.enabled": {
		label: "计算机控制（Computer）",
		description: "启用可脚本化的宿主机桌面控制工具（截图、输入、辅助功能）",
	},
	"computer.display": {
		label: "Computer 显示器",
		description: "合成所有显示器或选择原生显示器 id",
	},
	"computer.maxWidth": {
		label: "Computer 截图宽度",
		description: "合成截图的最大宽度（像素）",
	},
	"computer.maxHeight": {
		label: "Computer 截图高度",
		description: "合成截图的最大高度（像素）",
	},
	"computer.backgroundFallback": {
		label: "后台路由回退",
		description:
			"窗口输入的后台路由不可用时的行为：改用接管并把焦点还给你的应用（macOS；其它平台即普通接管），或选择拒绝——拒绝同时禁止 agent 自行抢占前台或打开 macOS 菜单",
	},
	"checkpoint.enabled": {
		label: "检查点/回退（Checkpoint/Rewind）",
		description: "启用 checkpoint 和 rewind 工具进行上下文检查点",
	},
	"fetch.enabled": {
		label: "读取 URL",
		description: "允许 read 工具获取和处理 URL",
	},
	"vault.enabled": {
		label: "Obsidian 仓库",
		description:
			"启用 vault:// 内部 URL，通过 Obsidian CLI 读取和编辑 Obsidian vault 内容。禁用时，vault:// 解析被拒绝，vault:// 条目从系统提示词中省略。",
	},
	"canvas.enabled": {
		label: "画板场景",
		description: "在 .canvas/ 下启用画板工具（.canvas/.excalidraw），并允许 read :img 渲染终端预览。默认关闭。",
	},
	"siyuan.enabled": {
		label: "思源笔记",
		description:
			"启用 siyuan:// 内部 URL，通过思源内核 API 读取、搜索和追加笔记。需要配置 siyuan.url 与 siyuan.token。",
	},
	"siyuan.url": {
		label: "思源内核地址",
		description: "思源内核的基础 URL，例如本地 http://127.0.0.1:6806，或托管服务器 https://notes.example.com",
	},
	"siyuan.token": {
		label: "思源 API Token",
		description: "思源 → 设置 → 关于 → API token。SIYUAN_TOKEN 环境变量优先；启用“思源笔记”后 siyuan:// 才会生效。",
	},
	"github.enabled": {
		label: "GitHub CLI 集成",
		description:
			"启用 github 工具（基于 op 的仓库、issue、pull request、diff、search、checkout、push 和 Actions 监视工作流分派）",
	},
	"gitea.enabled": {
		label: "Gitea CLI 集成",
		description: "启用 tea 工具（面向自托管 Gitea 的仓库、issue、pull request、checkout、合并和发行版工作流分派）",
	},
	"github.cache.enabled": {
		label: "GitHub 视图缓存",
		description: "将渲染后的 issue/PR 视图输出缓存在 ~/.zeta/cache/github-cache.db 中，重复读取不再计费",
	},
	"github.cache.softTtlSec": {
		label: "GitHub 缓存软 TTL",
		description: "在此窗口内，直接返回缓存的 issue/PR 视图行（秒；默认 5 分钟）",
	},
	"github.cache.hardTtlSec": {
		label: "GitHub 缓存硬 TTL",
		description: "超过软 TTL 后，返回缓存的视图行并在后台刷新；超过硬 TTL 后丢弃（秒；默认 7 天）",
	},
	"web_search.enabled": {
		label: "网络搜索",
		description: "启用 web_search 工具获取实时网络结果",
	},
	"security.enabled": {
		label: "安全",
		description: "启用 Zeta 原生安全扫描的规划、执行，以及只读的 security:// 资源命名空间",
	},
	"ask.enabled": {
		label: "提问（Ask）",
		description: "启用 ask 工具进行交互式用户提问",
	},
	"browser.enabled": {
		label: "浏览器自动化（Browser）",
		description: "启用 browser 工具进行脚本化 Chromium 自动化（puppeteer）",
	},
	"browser.cdpUrl": {
		label: "浏览器 CDP 地址",
		description:
			"默认 HTTP CDP 发现端点（例如 http://127.0.0.1:9222），用于连接而非启动浏览器。工具调用中显式的 app.cdp_url 或 app.path 优先。",
	},
	"browser.relay": {
		label: "浏览器中继（Browser Relay）",
		description:
			"通过 zetacode browser relay 驱动你自己的 Chrome 标签页。安装一次扩展（`zetacode browser-relay install`）；browser 工具需要时中继服务器自动启动。优先于 Browser CDP URL；可设置 PI_BROWSER_RELAY=0 或 PI_BROWSER_RELAY=1 覆盖。",
	},
	"browser.relayUrl": {
		label: "浏览器中继地址",
		description: "zetacode browser relay 端点（默认 http://127.0.0.1:43153）。",
	},
	"browser.headless": {
		label: "无头浏览器",
		description: "以无头模式启动浏览器（禁用则显示浏览器界面）",
	},
	"browser.cmux": {
		label: "cmux 浏览器",
		description:
			"当 cmux socket 可用时，使用 cmux WKWebView 表面进行浏览器自动化。可设置 PI_BROWSER_CMUX=0 或 PI_BROWSER_CMUX=1 覆盖。",
	},
	"browser.webkit": {
		label: "WebKit 浏览器",
		description:
			'引擎已安装时，使用 zeta 自带的 headless WebKit 引擎打开浏览器标签页，而不是托管的 Chromium（未安装浏览器时，zeta 会先下载到 ~/.o2/lib/abkit，再回退到 Chrome for Testing；参见“浏览器 WebKit 路径”）。引擎不提供查看器时 Chromium 仍会打开可见浏览器，引擎启动失败也会回退；显式 app、relay、浏览器 CDP URL、Tern 和 cmux 优先；app "chromium" 可让单次打开跳过。可设置 PI_BROWSER_WEBKIT=0 或 PI_BROWSER_WEBKIT=1 覆盖。',
	},
	"browser.webkitPath": {
		label: "浏览器 WebKit 路径",
		description:
			"zeta 的 WebKit 引擎：其宿主可执行文件，或 ABKit 引擎目录（其中包含 ABHost；Windows 上为 ABHost.exe）。未设置时，zeta 运行已安装的引擎 ~/.o2/lib/abkit/ABHost（Windows 上为 ABHost.exe）。支持 ~。PI_BROWSER_WEBKIT_PATH 可覆盖。",
	},
	"browser.freezeOnTurnEnd": {
		label: "轮结束时冻结浏览器标签页",
		description:
			"轮次结束后冻结 Zeta 自有的无头浏览器标签页，避免动画页面在空闲时占用 CPU/GPU。下次使用时自动解冻；打开时传 persist:true 可退出冻结。",
	},
	"browser.idleCloseSec": {
		label: "浏览器空闲关闭时限",
		description:
			"空闲超过这么多秒的 Zeta 自有无头浏览器标签页将被关闭（0 = 从不；会话销毁时仍会回收）。仅对 Zeta 启动的无头标签页生效，不影响中继/CDP/手动启动的浏览器或其他会话的标签页。",
	},
	"browser.maxTabsPerOwner": {
		label: "每个会话的浏览器标签上限",
		description:
			"一个智能体会话最多保留的托管浏览器标签页数。超过上限时关闭最久未使用且未持久化的标签页。0 表示不限制。",
	},
	"browser.recycleInternalOnTurnEnd": {
		label: "轮结束时回收智能体页面",
		description:
			"轮次结束时关闭 zetacode 在终端内嵌 Chromium 中打开的未持久化页面。打开时传 persist:true 可跨轮保留页面。",
	},
	"browser.screenshotDir": {
		label: "截图目录",
		description:
			"保存截图的目录。未设置时截图保存到临时文件。支持 ~。示例：~/Downloads、~/Desktop、/sdcard/Download（Android）",
	},
	"tools.intentTracing": {
		label: "意图追踪",
		description: "要求智能体在执行每个工具调用前描述其意图",
	},
	"tools.abortOnFabricatedResult": {
		label: "伪造工具结果时中止",
		description:
			"使用带内工具调用时，当模型在一轮中途开始幻觉出工具结果时立即停止。禁用则让模型完成生成并丢弃伪造的后续内容。",
	},
	"tools.maxTimeout": {
		label: "最大工具超时",
		description: "智能体可为任何工具设置的最大超时（秒）（0 = 无限制）",
	},
	"async.enabled": {
		label: "异步执行",
		description: "启用异步 bash 命令和后台任务执行",
	},
	"irc.timeoutMs": {
		label: "IRC 超时",
		description: "hub 消息等待（以及 send await:true）的默认超时（毫秒）；0 禁用超时",
	},
	"tools.xdev": {
		label: "xd:// 工具",
		description:
			"将少用（可发现）工具挂载到 xd:// 设备 URL 下，通过 read/write 驱动，而不是在每次请求中携带其模式。未授予写入工具的会话跳过挂载并顶层暴露所有工具。禁用则顶层暴露所有已启用工具。",
	},
	"tools.xdevDocs": {
		label: "xd:// 提示词文档",
		description:
			"选择哪些已挂载设备的文档和模式内联到系统提示词中。内置项保持核心工具内联，而 MCP 和扩展工具保持按需获取。",
	},
	"tools.xdevInlineDevices": {
		label: "xd:// 内联设备",
		description:
			"当 xd:// 提示词文档为仅内置时，内联名称匹配这些 glob 模式的动态设备（例如 mcp__context_mode_*）。仅目录模式忽略此设置。",
	},
	"mcp.enableProjectConfig": {
		label: "MCP 项目配置",
		description: "从项目根目录加载 .mcp.json/mcp.json",
	},
	"present.enabled": {
		label: "Present HTML 报告",
		description:
			"暴露 `present` 工具以写入自包含 HTML 报告产物并返回紧凑卡片。关闭时仍可通过 html-report 技能写入 local:// 路径",
	},
	"present.mode": {
		label: "Present 默认模式",
		description: "`present` 调用未指定 `mode` 时使用的报告形态；它决定必备章节与卡片上的模式标签",
	},
	"mcp.presets.stylekit": {
		label: "StyleKit MCP",
		description:
			"启用内置 StyleKit 托管 MCP 服务器（https://www.stylekit.top/mcp）。它的六个只读工具按需提供：逐个准入前不会加入请求；同名用户/项目服务器或相同 URL 条目优先",
	},
	"mcp.presets.sculta": {
		label: "Sculta 3D MCP",
		description:
			"启用内置 Sculta 三维建模 MCP 服务器（运行上游 npx sculta-3d@0.4.7 sculta-mcp；GPL-3.0-or-later，运行时获取，不随 Zeta 分发）。启用后直接提供 eval、inspect、tx、export 四个工具；同名用户/项目服务器优先",
	},
	"mcp.precedence": {
		label: "MCP 工具优先级",
		description:
			"原生工具与 MCP 服务器提供同一分析能力时：优先原生、优先 MCP，或通过现有审批路径询问。禁用的原生工具不会压制允许的 MCP 服务器。",
	},
	"mcp.renderMarkdownResults": {
		label: "MCP Markdown 结果",
		description: "在记录中将非 JSON 的 MCP 文本结果渲染为 Markdown",
	},
	"mcp.notifications": {
		label: "MCP 更新注入",
		description: "将 MCP 资源更新注入智能体对话",
	},
	"mcp.notificationDebounceMs": {
		label: "MCP 通知防抖",
		description: "将 MCP 资源更新注入对话前的防抖窗口（毫秒）",
	},
	"plan.enabled": {
		label: "计划模式",
		description: "在执行前启用计划模式进行只读探索和规划",
	},
	"plan.defaultOnStartup": {
		label: "以计划模式启动",
		description: "在每个新会话开始时自动进入计划模式",
	},
	"plan.autosave": {
		label: "自动保存计划",
		description: "计划模式完成时自动将已批准的计划保存到磁盘",
	},
	"plan.autosaveDir": {
		label: "自动保存目录",
		description: "自动保存计划的目录。支持 ~、绝对路径和相对当前目录的路径。留空使用 <project>/.zeta/plans/",
	},
	"goal.enabled": {
		label: "目标模式",
		description: "启用每会话目标模式和隐藏的 goal 工具",
	},
	"goal.statusInFooter": {
		label: "页脚显示目标状态",
		description: "在状态栏中目标指示器旁显示 token 预算",
	},
	"goal.continuationModes": {
		label: "目标延续模式",
		description: '活动目标可在轮次间自动延续的运行模式（"interactive"、"rpc"、"web"）',
	},
	"title.icons": {
		label: "标题图标",
		description: "新生成的会话标题开头显示的图标与短编码",
	},
	"title.generator": {
		label: "标题生成器",
		description: "无标题会话根据用户消息命名时使用的方式",
	},
	"title.refreshOnReplan": {
		label: "重新规划时刷新标题",
		description: "在待办初始化重新规划后刷新生成的会话标题，除非标题由用户设置",
	},
	"title.refreshAfterPrompts": {
		label: "提示后刷新标题",
		description: "每若干条操作员提示后，让判定模型检查生成的会话标题是否仍符合对话，不符合则重新生成",
	},
	"worktree.onStart": {
		label: "启动时创建工作树",
		description: "新建的交互式会话是否默认在新建的链接工作树中启动",
	},
	"worktree.onExit": {
		label: "退出时处理工作树",
		description: "退出时如何处理本次运行期间创建的工作树（启动时创建或用 `/wt` 创建）",
	},
	"worktree.base": {
		label: "Worktree 基础目录",
		description:
			"智能体管理工作树的基础目录——任务隔离副本、`github` PR 检出和 `zetacode worktree` 清理都在这里。未设置时使用 ~/.zeta/wt。必须是绝对路径或以 ~ 开头的路径；相对路径被忽略。ZETA_WORKTREE_DIR 环境变量可覆盖此设置。",
	},
	"worktree.cleanSource": {
		label: "/wt 时清理源检出",
		description: "用 `/wt` 创建工作树后，在带走变更的基础上重置源检出的已跟踪修改并删除未跟踪文件",
	},
	skillful: {
		label: "在提示词中列出技能",
		description: "在系统提示词中列出可用技能；禁用以节省上下文，并可用 /skillful 按会话切换",
	},
	"task.eager": {
		label: "偏好任务委派",
		description: "推动将工作委派给子代理的力度",
	},
	"task.batch": {
		label: "批量任务调用",
		description:
			"将 task 工具切换到批量形态：一次调用携带 { context, tasks[] }——每项一个子代理，可选的逐项代理（默认为会话生成策略代理）、逐项隔离，以及前置到每个任务分配中的必需共享上下文。async.enabled=true 时，每个生成作为独立后台智能体运行，遵循正常的空闲/驻留生命周期；否则调用阻塞等待合并结果。禁用则恢复扁平的单生成模式。",
	},
	"task.enableEffort": {
		label: "每任务思考投入",
		description: "在任务生成时暴露可选的 effort 参数，允许调用方覆盖每个子代理的思考级别",
	},
	"task.structured": {
		label: "结构化任务结果",
		description:
			"在 task 工具上暴露 outputSchema/schemaMode，并让子代理结果经 yield 工具返回、按调用方或 agent 的输出 schema 校验。关闭：task 子代理没有 yield 工具，改以纯文本返回最终消息；eval 的 agent()/workpool 生成始终保留结构化结果。",
	},
	"task.maxConcurrency": {
		label: "最大并发任务",
		description: "同时运行的子代理最大数量",
	},
	"task.enableLsp": {
		label: "子代理中的 LSP",
		description:
			"允许通过 task 工具生成的子代理使用 lsp 工具。默认关闭以保持子代理廉价；当 LSP 感知的委派值得额外 token 时启用。",
	},
	"task.maxRecursionDepth": {
		label: "最大任务递归",
		description: "子代理可以再生成子代理的嵌套深度",
	},
	"task.maxRuntimeMs": {
		label: "最大子代理运行时间",
		description:
			"每个子代理的硬性墙钟限制（毫秒）。0 禁用。纵深防御服务商侧逃脱推理层看门狗的流挂起；触发正常的子代理中止，原因为 'timed out'。",
	},
	"task.agentIdleTtlMs": {
		label: "智能体空闲 TTL",
		description:
			"空闲子代理在内存中保持活跃多长时间后被驻留到磁盘（毫秒）。驻留的智能体在收到消息或恢复时自动唤醒。0 保持空闲智能体活跃直到退出。",
	},
	"task.softRequestBudget": {
		label: "子代理软请求预算",
		description:
			"每个子代理的软请求预算（每次运行的助手请求数）。超过它时注入收尾引导通知（见 task.softRequestBudgetNotice）；达到预算的 1.5 倍时运行被强制停止，智能体必须提交其部分发现。0 禁用该防护。内置 scout/sonic 智能体以更低的内置预算封顶，因此低于该上限的值对它们仍然适用。",
	},
	"task.softRequestBudgetNotice": {
		label: "软请求预算通知",
		description: "当子代理超过其软请求预算时注入一条引导通知，要求它在 1.5 倍强制提交停止前收尾。",
	},
	"task.maxEffort": {
		label: "每次生成最大思考投入",
		description:
			"task 工具每次生成 effort 提示允许的最大推理投入。较低的值可防止调用方将子代理提升到超过此上限；默认保留模型的完整范围。",
	},
	"task.perCallModel": {
		label: "每次调用模型",
		description:
			"子代理调用是否可用一个精确的 `provider/model-id[@upstream][:level]` 选择器自行挑选模型。`@upstream` 钉住上游时属于模型身份的一部分，仅聚合器支持。只接受配置已经路由到的模型。项目设置可以关闭它，但不能开启，也永远不能批准某个模型。",
	},
	"task.perCallModelAllow": {
		label: "每次调用模型白名单",
		description:
			"精确选择器：`provider/model-id`；`@upstream` 仅用于已钉住的 OpenRouter/Vercel 路由（例如 `openrouter/x@y`）。一旦设置，每次调用指定的模型还必须列在这里。为空：配置授予的每个模型。项目级列表只能收窄它。",
	},
	"task.prewalk": {
		label: "通用任务预遍历",
		description:
			"为内置的通用 `task` 子代理启用预遍历：它在其解析模型上启动，规划并开始实现，然后在第一次编辑/写入时交接给 'smol' 角色。逐代理覆盖（task.agentPrewalk，从 /agents 中心配置）和用户智能体的 `prewalk` frontmatter 不受此开关影响。",
	},
	"task.speculativeLaunch": {
		label: "投机任务启动",
		description:
			"批量 task 调用中每个 tasks[] 条目流式到达时立即启动对应子代理，而不是等待整个调用结束。若已完成的调用校验失败、被阻止或参数发生变化，已启动的代理会被中止。要求 task 工具为自动放行且无扩展工具生命周期处理器。",
	},
	"tasks.todoClearDelay": {
		label: "待办自动清除延迟",
		description: "已完成或放弃的待办从待办组件中移除前的延迟",
	},
	"task.completionProbe": {
		label: "子代理完成度探测",
		description:
			"通过类似 /btw 的缓存侧向请求询问一个正在工作的子代理，估算其任务完成度：在 2、5、10、30 分钟后各询问一次，此后每小时一次。估算结果显示在等待与任务视图中子代理旁边。仅交互式会话主代理派生的子代理会被询问；print、RPC、ACP 与 SDK 运行永不探测。",
	},
	"archive.enabled": {
		label: "归档",
		description: "启用只读归档 eval 前奏：提示历史、最近项目、过往会话与回顾摘要",
	},
	"task.showResolvedModelBadge": {
		label: "显示已解析模型徽标",
		description: "在任务组件状态栏中显示每个子代理实际使用的模型 ID",
	},
	"skills.registryUrl": {
		label: "技能注册表地址",
		description: "从技能注册表安装技能时使用的 URL",
	},
	"skills.enabled": {
		label: "技能",
		description: "启用技能发现与加载（SKILL.md 工作流）",
	},
	shellPath: {
		label: "Shell 路径",
		description: "bash 工具使用的 Shell 可执行文件（例如 bash、zsh、pwsh 或绝对路径）",
	},
	"skills.enableSkillCommands": {
		label: "技能命令",
		description: "将技能注册为 /skill:name 命令",
	},
	"commands.enableClaudeUser": {
		label: "Claude 用户命令",
		description: "从 ~/.claude/commands/ 加载命令",
	},
	"commands.enableClaudeProject": {
		label: "Claude 项目命令",
		description: "从 .claude/commands/ 加载命令",
	},
	"commands.enableOpencodeUser": {
		label: "OpenCode 用户命令",
		description: "从 ~/.config/opencode/commands/ 加载命令",
	},
	"commands.enableOpencodeProject": {
		label: "OpenCode 项目命令",
		description: "从 .opencode/commands/ 加载命令",
	},
	"secrets.enabled": {
		label: "隐藏密钥",
		description: "在发送给 AI 服务商前混淆已配置的密钥并脱敏形似凭据的 token",
	},
	"providers.ollama-cloud.maxConcurrency": {
		label: "Ollama Cloud 最大并发",
		description: "每个进程的最大并发 Ollama Cloud 子代理运行数；0 禁用服务商特定限制",
	},
	"providers.webSearchOrder": {
		label: "网络搜索服务商顺序",
		description: "web_search 工具的优先服务商列表；未列出的服务商在其后保留默认顺序",
	},
	"providers.webSearchExclude": {
		label: "排除的网络搜索服务商",
		description: "web_search 永远不应使用的服务商，即使作为回退",
	},
	"providers.webSearchTimeoutSeconds": {
		label: "网络搜索超时",
		description: "web_search 推进到下一个回退前，每个服务商搜索传输的硬性超时（秒，最大 300）",
	},
	"providers.webSearchGeminiModel": {
		label: "Gemini web_search 模型",
		description: "Gemini Google 搜索接地的模型 ID。默认为 gemini-2.5-flash。",
	},
	"providers.antigravityEndpoint": {
		label: "Antigravity 端点模式",
		description: "google-antigravity 服务商（chat、search、image、discovery）的端点路由策略",
	},
	"providers.imageOrder": {
		label: "图片服务商顺序",
		description: "图片生成的优先服务商列表；未列出的服务商跟随当前会话服务商和内置顺序",
	},
	"providers.cacheWarming": {
		label: "缓存保温",
		description: "在提示词缓存条目过期前片刻，以 1 token 输出预算重放上一请求，避免空闲后整段前缀缓存失效重写。",
	},
	"providers.fireworksTier": {
		label: "Fireworks 层级",
		description:
			'Fireworks 请求的提供路径。Priority 发送 `service_tier: "priority"`，在高峰流量期间以更高价格换取更高可靠性；Standard 省略它。Fast（`-fast`）模型忽略此设置——Fast 是它自己的提供路径。',
	},
	"live.voice": {
		label: "旧版 Codex 实时语音",
		description:
			"旧版 Codex 实时语音会话（RPC live_start / 扩展 startLive）使用的语音。TUI /live 输出使用 speech 角色和 speech.voice，输入使用 modelRoles.dictation",
	},
	"providers.tts": {
		label: "文字转语音服务商",
		description: "tts 工具的后端：本地 Phonon 31M、xAI Grok Voice 或 DeepInfra 语音",
	},
	"tts.localVoice": {
		label: "本地 TTS 音色",
		description: "本地 TTS 后端使用的 Phonon 音色（美式或英式，女声或男声）",
	},
	"tts.localSpeed": {
		label: "本地 TTS 语速",
		description: "本地 TTS 后端的朗读语速（tts 工具、zetacode say）。1 为正常语速，有效范围为 0.8–1.3",
	},
	"speech.enabled": {
		label: "语音朗读",
		description: "流式输出时通过扬声器朗读助手的输出",
	},
	"speech.mode": {
		label: "语音朗读模式",
		description: "朗读内容：all = 助手消息 + 思考；assistant = 仅消息；yield = 仅轮次结束时的最终消息",
	},
	"speech.enhanced": {
		label: "增强语音改写",
		description:
			"合成前使用 tiny/smol 模型将助手输出改写为自然口语散文（描述代码、去掉链接和 markdown）。失败时回退到机械清理",
	},
	"speech.voice": {
		label: "语音朗读音色",
		description: "朗读助手输出时使用的 Phonon 音色",
	},
	"speech.speed": {
		label: "语音朗读语速",
		description: "朗读助手输出时的语速。1 为正常语速，有效范围为 0.8–1.3",
	},
	"catalog.remoteRefresh": {
		label: "远程模型刷新",
		description:
			"运行时拉取共享的 models.dev 目录，而不是使用随构建打包的快照。关闭时每次运行都不联网、模型行不会在两次运行之间变化",
	},
	"providers.judgmentProvider": {
		label: "判定服务商",
		description:
			"类型化判定（自动思考难度、智能意外停止检测、git AI 暂存、eval judge()）的首选后端。auto 在已认证时使用 TypeSafe；TypeSafe 请求失败时依次回退到 tiny、smol、default，最后是当前会话模型",
	},
	"providers.tinyModel": {
		label: "微型模型",
		description: "会话标题模型：默认为在线（/models 中的 TINY 角色，否则 @smol），或本地设备端模型",
	},
	"providers.tinyModelDevice": {
		label: "微型模型设备",
		description:
			"本地微型模型（标题 + 记忆）的 ONNX 执行提供程序。默认仅使用 CPU 推理。PI_TINY_DEVICE 环境变量可覆盖此设置。",
	},
	"providers.tinyModelDtype": {
		label: "微型模型精度",
		description:
			"本地微型模型的 ONNX 量化/精度。默认使用每个模型自带的 dtype（q4）；更低精度更快，更高精度更忠实。PI_TINY_DTYPE 环境变量可覆盖此设置。",
	},
	"providers.memoryModel": {
		label: "记忆模型",
		description:
			"用于事实提取 + 整合的 Mnemopi LLM：默认为在线（/models 中的 TINY 角色，否则 smol/remote），或本地设备端模型",
	},
	"providers.autoThinkingModel": {
		label: "自动思考模型",
		description: "`auto` 思考级别的难度分类器：默认为在线（/models 中的 TINY 角色，否则 smol），或本地设备端模型",
	},
	expandThinkingBlocks: {
		label: "展开思考块",
		description: "轮次结束后保持已完成的思考块展开，而不是将其折叠",
	},
	"providers.muse-code.storeResponses": {
		label: "Muse Code 存储响应",
		description:
			"将 Muse Code 结果存储在 Meta 服务器上，连接中断的轮次可恢复而无需重跑。存储的运行会在 Meta 侧保留提示与输出。",
	},
	"providers.autoThinkingMaxEffort": {
		label: "自动思考上限",
		description:
			"`auto` 分类器可解析的最高投入。`xhigh` 使分类器保持低于顶档一档，因此只有显式的 `ultrathink` 才能达到 `max`；`max` 允许分类器判定为卓越的轮次在支持该档的模型上计费顶档。",
	},
	"features.unexpectedStopDetection": {
		label: "检测意外停止",
		description: "使用小模型检测助手说会继续却未调用工具就停止的情况；自动提示它继续。",
	},
	"mesh.inboundGear": {
		label: "入站消息挡位",
		description:
			"哪些其他工作区可以调用本工作区的主智能体。保存在本工作区的项目设置中；默认工作区仅允许出站（入站关闭）。",
	},
	"mesh.outboundGear": {
		label: "出站消息挡位",
		description:
			"本工作区的主智能体可以调用哪些其他工作区。保存在本工作区的项目设置中；默认工作区仅允许出站（出站开放、入站关闭）。",
	},
	"providers.unexpectedStopModel": {
		label: "意外停止模型",
		description: "意外停止检测的分类器：默认为在线（/models 中的 TINY 角色，否则 smol），或本地设备端模型。",
	},
	"providers.kimiApiFormat": {
		label: "Kimi API 格式",
		description: "Kimi Code 服务商的 API 格式（auto 跟随实时模型元数据）",
	},
	"providers.openaiWebsockets": {
		label: "OpenAI WebSocket 策略",
		description: "OpenAI Codex 模型的 WebSocket 策略（auto 使用模型默认，on 强制，off 禁用）",
	},
	"providers.openai-codex.daybreak": {
		label: "Daybreak Blue 接入",
		description:
			"对符合条件的 ChatGPT 账户自动申请 Daybreak Blue 网络访问计划；OpenAI 可能使用 Daybreak Blue 会话内容改进模型。不覆盖专用的 Daybreak Blue 模型（gpt-daybreak-blue-*），这些模型仍可能以 Daybreak 会话运行。",
	},
	"providers.cacheRetention": {
		label: "提示缓存保留",
		description: "转发给支持的服务商（Anthropic、Bedrock、OpenRouter、OpenAI）的提示缓存保留策略",
	},
	"providers.streamFirstEventTimeoutSeconds": {
		label: "流首事件超时",
		description: "等待模型流的第一个事件的秒数；-1 使用服务商/环境默认值，0 禁用看门狗",
	},
	"providers.streamIdleTimeoutSeconds": {
		label: "流空闲超时",
		description: "模型流在事件之间可保持静默的秒数；-1 使用服务商/环境默认值，0 禁用看门狗",
	},
	"providers.openrouterVariant": {
		label: "OpenRouter 路由",
		description: "追加到 OpenRouter 模型 ID 的默认路由变体后缀（选择器已指定变体时覆盖）",
	},
	"providers.fetch": {
		label: "Fetch 服务商",
		description: "fetch/read URL 工具的读取后端优先级",
	},
	"codexResets.autoRedeem": {
		label: "Codex 自动赎回保存的重置",
		description:
			"自动使用保存的 Codex 限流重置：当一轮卡住且没有其他账户可接管时，恢复被耗尽的 5 小时或每周窗口阻止的账户，并挽救即将过期的额度。unset 在首次使用前询问，yes 无需提示直接使用，no 禁用两种检查。",
	},
	"codexResets.minBlockedMinutes": {
		label: "Codex 自动赎回最小阻塞",
		description:
			"仅在自然解除阻塞——耗尽的 5 小时/每周窗口中的最新重置——至少还有这么多分钟时自动赎回（不要为节省短暂等待而花费稀缺额度）。提高它（例如 360）以忽略仅 5 小时的阻塞。",
	},
	"codexResets.keepCredits": {
		label: "Codex 自动赎回预留",
		description:
			"自动使用后至少保留这么多保存重置（0 = 最后一条额度也可自动使用）。即将过期的额度不受此限——预留的额度若过期则一无所获。",
	},
	"codexResets.salvageHorizonHours": {
		label: "Codex 重置挽救窗口",
		description:
			"当保存的 Codex 重置将在这么多小时内过期，且任一聊天窗口（5 小时或每周）有可恢复的有意义用量时，自动使用它（0 禁用过期挽救）。",
	},
	"exa.enabled": {
		label: "Exa 搜索",
		description: "启用 Exa 网络搜索服务商",
	},
	"exa.searchDelayMs": {
		label: "Exa 搜索延迟",
		description: "Exa 网络搜索请求之间的最小延迟（毫秒）；设为 0 禁用节流",
	},
	"searxng.endpoint": {
		label: "SearXNG 端点",
		description: "用于网络搜索的自托管 SearXNG 实例的基础 URL",
	},
	"searxng.categories": {
		label: "搜索分类",
		description: "逗号分隔的 SearXNG 分类（例如 general、images、news）",
	},
	"searxng.language": {
		label: "搜索语言",
		description: "搜索结果语言（例如 en、zh-CN 或 all）",
	},
	"searxng.safesearch": {
		label: "安全搜索",
		description: "SearXNG 安全搜索级别：0 关闭、1 适中、2 严格",
	},
	"extensionHandlers.toolCallTimeoutMs": {
		label: "工具调用处理超时（毫秒）",
		description: "扩展 tool_call 处理器的正有限活动工作超时；无效值使用 30000 毫秒，等待 ZETA 自有对话框的时间不计入",
	},
	"extensionHandlers.modeControl": {
		label: "扩展模式控制",
		description: "允许扩展通过 ctx.sessionModes.set() 进入和退出计划、vibe、目标与循环模式；读取模式状态始终可用",
	},
	"dev.autoqa": {
		label: "自动 QA",
		description:
			"自动化工具问题上报（xd://report_issue）。报告以 GitHub issue 形式提交到 ZETA_ISSUE_REPO。默认开启；首次上报请求同意，拒绝后上报被禁用，直到显式重新启用",
	},
	"dev.autoqaPush.endpoint": {
		label: "自动 QA 推送端点",
		description: "接收自动 QA JSON 报告的完整 URL；留空则禁用推送",
	},
	"collab.relayUrl": {
		label: "中继 URL",
		description: "供 /collab 使用的中继（wss://host[:port]）",
	},
	"collab.webUrl": {
		label: "Web UI URL",
		description: "供 /collab 链接使用的浏览器界面；留空则从 collab.relayUrl 推导；显式 http:// 仅限 localhost",
	},
	"collab.displayName": {
		label: "显示名称",
		description: "向其他协作参与者显示的名称（默认：操作系统用户名）",
	},
	"collab.autoStart": {
		label: "自动启动",
		description:
			"会话启动时通过 collab.relayUrl 托管每个交互会话，并发布到本地注册表（zetacode collab list）；切换会话时轮换房间",
	},
	"zeta.contextCache.enabled": {
		label: "启用上下文缓存",
		description: "为上下文感知的记忆写入和 endTurn 压缩启用双状态机",
	},
	"zeta.contextCache.thresholdTokens": {
		label: "记忆写入阈值",
		description: "触发软 memory_edit 要求的上下文 token 阈值（状态机 A）",
	},
	"zeta.contextCache.memoryWriteEnabled": {
		label: "记忆写入（状态机 A）",
		description: "当上下文超过阈值时，提示模型通过 memory_edit 将重要信息保存到记忆",
	},
	"zeta.contextCache.endTurnCompactionEnabled": {
		label: "EndTurn 压缩（状态机 B）",
		description: "模型发出 endTurn 标签时触发自动压缩",
	},
	"images.urls.enabled": {
		label: "以 URL 提供图片",
		description: "将终端图片作为 URL 提供，供外部服务商访问",
	},
	"images.urls.backends": {
		label: "图片 URL 后端",
		description: "发布图片以供服务商访问时的有序目标",
	},
	"images.urls.command": {
		label: "图片上传命令",
		description: "发布图片时执行的自定义上传命令",
	},
	"images.urls.publicBaseUrl": {
		label: "图片 URL 公共基址",
		description: "面向 blob 服务器的外部可达基址（ssh 必需，direct 可选）",
	},
	"images.urls.bindHost": {
		label: "图片 URL 绑定主机",
		description: "blob 服务器绑定的主机；隧道用回环，直连用 0.0.0.0",
	},
	"images.urls.sshTarget": {
		label: "图片 URL SSH 目标",
		description: "ssh 反向转发目标 user@host",
	},
	"spelling.typoDetection": {
		label: "拼写错误检测 (macOS)",
		description: "用当前 macOS 词典标记拼写错误的提示词",
	},
	"spelling.autocomplete": {
		label: "单词自动补全 (macOS)",
		description: "显示 macOS 词典单词补全作为 Tab 接受的内联提示",
	},
	"spelling.autocorrect": {
		label: "自动更正 (macOS)",
		description: "在完成的单词后应用可信的 macOS 拼写更正",
	},
	"update.channel": {
		label: "更新通道",
		description: "zetacode update 和启动更新检查使用的更新通道",
	},
	"edit.blackbox.enabled": {
		label: "记录解析回归",
		description: "编辑引入 AST 解析失败时追加完整的前后源码",
	},
	"edit.autoRepair.enabled": {
		label: "自动修复解析回归",
		description: "编辑引入 AST 解析失败时自动修复",
	},
	// ===== v18.1.2–v18.1.5 上游新增设置项（合并批补齐） =====
	"async.maxJobs": {
		label: "异步任务并发上限",
		description: "同时运行的异步（后台）任务的最大数量",
	},
	"async.printWake": {
		label: "作业结果唤醒打印模式",
		description:
			"在打印模式（-p、--mode json）下，最后一条提示之后若本次运行仍有后台作业，则保持运行，并在同一会话中按每个作业的结果再开启一轮；没有待处理作业或结果时退出。关闭：打印模式在提示结束后退出并取消正在运行的作业",
	},
	"async.widgets": {
		label: "实时任务组件",
		description:
			"为每个运行中的后台任务绘制实时组件（图表、进度条、状态网格，取自其输出），显示在 wait 卡片、任务胶囊和任务面板中。由 `widget` 模型角色（默认 `smol`）为每个任务写一份规格；后续更新不再调用模型",
	},
	"auth.broker.token": {
		label: "Auth Broker 令牌",
		description: "连接 auth-broker 时使用的 bearer 令牌",
	},
	"auth.broker.url": {
		label: "Auth Broker 地址",
		description: "auth-broker 服务器的 base URL",
	},
	"autolearn.minToolCalls": {
		label: "自动学习最小工具调用数",
		description: "触发自动学习所需的会话内最少工具调用次数",
	},
	"bash.autoBackground.thresholdMs": {
		label: "Bash 自动转后台阈值",
		description: "前台 Bash 超过该毫秒数后自动转入后台运行",
	},
	"bashInterceptor.patterns": {
		label: "Bash 拦截模式",
		description: "匹配这些 glob 模式的 Bash 命令将被拦截重写",
	},
	"branchSummary.reserveTokens": {
		label: "分支摘要保留 Token",
		description: "为分支摘要预留的上下文 token 预算",
	},
	"commit.cacheEnabled": {
		label: "提交缓存",
		description: "缓存 git 提交信息生成结果以加速重复提交",
	},
	"commit.cacheTtlDays": {
		label: "提交缓存保留天数",
		description: "提交信息生成缓存的保留天数",
	},
	"commit.changelogMaxDiffChars": {
		label: "Changelog 最大 Diff 字符",
		description: "生成 changelog 时读取的最大 diff 字符数",
	},
	"commit.mapBatchTokenBudget": {
		label: "提交分批 Token 预算",
		description: "map 阶段每批次处理的 token 预算",
	},
	"commit.mapReduceEnabled": {
		label: "提交 Map-Reduce 生成",
		description: "大 diff 使用 map-reduce 两阶段生成提交信息",
	},
	"commit.mapReduceThreshold": {
		label: "Map-Reduce 触发阈值",
		description: "超过该字符数的 diff 启用 map-reduce 路径",
	},
	"compaction.autoContinue": {
		label: "压缩后自动继续",
		description: "上下文压缩完成后自动继续被中断的回合",
	},
	"compaction.remoteEndpoint": {
		label: "远程压缩端点",
		description: "把压缩请求转发到该远程端点执行",
	},
	"compaction.v2RetainedMessageBudget": {
		label: "压缩 v2 保留消息预算",
		description: "v2 压缩策略中保留近期消息的 token 预算",
	},
	"dev.autoqaConsent": {
		label: "AutoQA 同意",
		description: "确认允许 AutoQA 自动化质量检查流程",
	},
	"edit.recoverInlineEdits": {
		label: "恢复内联编辑载荷",
		description: "将模型以纯文本输出的编辑载荷转换为 edit 工具调用执行",
	},
	"eval.autoBackground.thresholdMs": {
		label: "Eval 自动转后台阈值",
		description: "Eval 运行超过该毫秒数后自动转入后台",
	},
	"gc.archive": {
		label: "GC 归档",
		description: "垃圾回收时把冷数据移动到归档存储",
	},
	"gc.blobs": {
		label: "GC Blob 数据",
		description: "垃圾回收扫描未引用的 blob 附件",
	},
	"gc.coldArchiveAfterDays": {
		label: "冷归档天数",
		description: "数据闲置该天数后移入冷归档",
	},
	"gc.retainNewestGlobal": {
		label: "全局保留最新数",
		description: "全局保留的最新会话数量下限",
	},
	"gc.retainNewestPerCwd": {
		label: "每目录保留最新数",
		description: "每个工作目录保留的最新会话数量",
	},
	"gc.wal": {
		label: "GC WAL",
		description: "垃圾回收预写日志（WAL）文件",
	},
	"hindsight.bankIdPrefix": {
		label: "Hindsight Bank ID 前缀",
		description: "hindsight 记忆库 ID 的命名前缀",
	},
	"hindsight.bankMission": {
		label: "Hindsight 使命声明",
		description: "写入记忆库的使命描述，用于检索相关性判断",
	},
	"hindsight.debug": {
		label: "Hindsight 调试",
		description: "输出 hindsight 检索与写入的调试日志",
	},
	"hindsight.mentalModelMaxRenderChars": {
		label: "心智模型渲染上限",
		description: "心智模型渲染到上下文的最大字符数",
	},
	"hindsight.recallBudget": {
		label: "回忆预算",
		description: "每次回忆（recall）允许消耗的 token 预算",
	},
	"hindsight.recallContextTurns": {
		label: "回忆上下文回合数",
		description: "参与召回查询构造的最近回合数",
	},
	"hindsight.recallMaxQueryChars": {
		label: "回忆查询字符上限",
		description: "单次召回查询的最大字符数",
	},
	"hindsight.recallMaxTokens": {
		label: "回忆 Token 上限",
		description: "召回内容注入上下文的最大 token 数",
	},
	"hindsight.recallTimeoutMs": {
		label: "回忆超时",
		description: "召回请求的超时毫秒数",
	},
	"hindsight.recallTypes": {
		label: "回忆类型",
		description: "允许召回的记忆条目类型列表",
	},
	"hindsight.reflectTimeoutMs": {
		label: "反思超时",
		description: "反思（reflect）阶段的超时毫秒数",
	},
	"hindsight.requestTimeoutMs": {
		label: "Hindsight 请求超时",
		description: "hindsight 后端请求的超时毫秒数",
	},
	"hindsight.retainContext": {
		label: "Hindsight 保留上下文",
		description: "回忆结果在后续回合中的保留策略",
	},
	"images.urls.sshRemotePort": {
		label: "图片 URL SSH 远程端口",
		description: "ssh 反向转发的远程监听端口，Web 服务器会将请求代理到该端口",
	},
	"images.urls.ttlHours": {
		label: "图片 URL 有效期（小时）",
		description:
			"本地托管的图片 URL 的服务窗口，自会话最近一次发送这些图片时起算；恢复会话会以同一链接重新起算该窗口。0 表示在 broker 运行期间链接一直有效",
	},
	"isolation.backend": {
		label: "隔离后端",
		description: "用于子代理隔离和工作树克隆的后端",
	},
	"task.isolation.apply": {
		label: "应用隔离变更",
		description: "自动将成功的隔离任务变更应用到父检出；禁用则保留补丁或分支产物",
	},
	"task.isolation.commits": {
		label: "隔离提交风格",
		description: "嵌套仓库变更的提交消息风格（通用或 AI 生成）",
	},
	"task.isolation.enabled": {
		label: "隔离子代理",
		description: "在检出的隔离副本中运行子代理，之后整合其变更",
	},
	"task.isolation.merge": {
		label: "隔离合并策略",
		description: "隔离任务变更的整合方式（应用补丁或合并分支）",
	},
	"worktree.clone": {
		label: "将检出克隆到工作树",
		description:
			"bash 中由 `github pr_checkout` 和 `git worktree add` 创建的新工作树，起初是当前检出的写时复制克隆，因此被忽略的构建产物（node_modules、target）会一并保留；文件系统无法克隆时回退为普通检出",
	},
	"magicKeywords.chillax": {
		label: "Chillax 关键词",
		description:
			"让独立的 chillax 将思考降至模型的最低强度（支持逐消息强度的模型，甚至在一轮中途），并追加其隐藏提示",
	},
	"tui.colorfulMarkdown": {
		label: "彩色 Markdown",
		description:
			"按层级为标题着色，并为粗体、斜体、行内代码和表头应用主题 ANSI 调色板。关闭后使用单一标题颜色和普通粗体/斜体。",
	},
	"tui.spinnerInterval": {
		label: "加载动画间隔（毫秒）",
		description: "所有加载动画（含终端标题）每帧之间的毫秒数；0 显示静态字形。未设置时跟随「动态效果」",
	},
	"tui.maxFps": {
		label: "最大帧率",
		description: "TUI 重绘频率上限（含流式文本）。按键回显保持 30 fps，因此输入区域仍然流畅",
	},
	"tui.motion": {
		label: "动态效果",
		description:
			"统一控制加载动画、闪烁与装饰性闪动/淡出。流式文本不受影响（见最大帧率）。手动设置的加载动画间隔仍然优先",
	},
	"display.shellVisualization": {
		label: "Shell 可视化",
		description: "将 bash 命令显示为可交互的执行可视化，而不是纯文本命令",
	},
	"update.auto": {
		label: "自动更新",
		description: "启动时在后台安装 zetacode 更新；下次启动运行新版本",
	},
	"providers.openaiResponsesWebsockets": {
		label: "OpenAI Responses WebSocket 传输",
		description: "为目录支持的标准 Responses 模型启用；模型或请求设为 false 可禁用",
	},
	"ovnfs.path": {
		label: "ovnfs 可执行文件",
		description:
			"ovnfs 可执行文件；未设置时在 PATH 中查找。找到后，ovnfs 检出（文件夹的写时复制视图，任意大小约一秒就绪）将服务于每次独立副本：系统提示会要求智能体打开检出而不是 git worktree 或副本，隔离的子智能体（在允许且 isolation.backend 为 auto 时）在检出中运行而不是原生克隆",
	},
	"task.workerThreads": {
		label: "子智能体工作线程",
		description:
			"子智能体的最大工作线程数。最多 8 个并发子智能体在主线程运行；达到 9 个时加入一个工作线程，之后每翻倍再加一个（18、36、72）。没有活跃子智能体一分钟后工作线程停止；0 表示所有子智能体都在主线程",
	},
	"extensionRenderers.transcriptPresenters": {
		label: "扩展会话记录呈现器",
		description: "允许扩展以完整、压缩为一行或隐藏的方式绘制会话记录块（如工具调用）；会话、导出与模型上下文不变",
	},
	"spotlight.experiment.enabled": {
		label: "Spotlight 实验",
		description: "用 Stencil Spotlight 塑造工具输出并排序查找结果，并将每个塑造结果记录到会话",
	},
	"pty.notify": {
		label: "控制台通知",
		description: "交互式控制台（bash `pty`）等待你输入时发出通知",
	},
	"providers.cacheWarmingStrategy": {
		label: "缓存预热策略",
		description: "刷新不再划算后如何桥接长工具调用：在缓存过期前压缩历史，或让它过期",
	},
	"providers.cacheWarmingCompactPercent": {
		label: "缓存桥接压缩百分比",
		description: "长工具调用允许用压缩桥接前，提示必须达到的上下文窗口比例；与令牌上限取较低值",
	},
	"providers.cacheWarmingCompactTokens": {
		label: "缓存桥接压缩令牌数",
		description: "长工具调用允许用压缩桥接的提示令牌阈值；与窗口百分比取较低值",
	},
	"live.endpoint": {
		label: "旧版 Codex Live 端点",
		description:
			"用于旧版实时语音会话（RPC live_start / 扩展 startLive）的 OpenAI Realtime WebRTC 兼容服务器基础 URL（例如 http://127.0.0.1:8080/v1）；留空使用 Codex。TUI /live 不使用此设置",
	},
	"live.apiKey": {
		label: "旧版 Live 端点 API 密钥",
		description:
			"只发送给旧版 Live 端点（RPC live_start / 扩展 startLive）的 Bearer 密钥：字面量、环境变量名或 !命令",
	},
	"providers.webKeyless": {
		label: "无密钥 Web 服务",
		description:
			"允许网页搜索和 URL 读取使用无需凭据的第三方服务：Parallel、Exa、Firecrawl、Keenable、Perplexity、Jina reader，以及抓取型引擎（Startpage、DuckDuckGo、Ecosia、Google、Mojeek、Hacker News）。关闭时只运行你配置的服务",
	},
	"edit.magic.model": {
		label: "魔法编辑模型",
		description: "应用魔法模式修改的模型选择器或角色别名（@slow）；留空使用 smol 角色",
	},
	"todo.backend": {
		label: "待办后端",
		description: "待办列表镜像到的扩展；Native 只保留在会话内",
	},
	"computer.takeover": {
		label: "计算机接管",
		description: "窗口输入何时接管真实指针和键盘（按 Escape 停止），而不是在后台运行",
	},
	"tools.commands": {
		label: "工具命令",
		description:
			"把较少使用的（可发现）工具挂载为带 schema 生成 `--help` 的 bash 命令，而不是每次请求都发送它们的 schema。需要 bash 工具：没有 bash 的会话会让所有已启用工具保持在顶层。关闭后所有已启用工具都在顶层",
	},
	"tools.commandDocs": {
		label: "工具命令提示文档",
		description: "选择哪些挂载命令的 `--help` 文本内联到系统提示。仅内置让核心工具内联，MCP 和扩展工具按需获取",
	},
	"tools.commandInline": {
		label: "工具命令内联帮助",
		description:
			"当工具命令提示文档为“仅内置”时，额外内联名称匹配这些 glob 模式的动态命令（例如 mcp__context_mode_*）。仅目录模式忽略此设置",
	},
	"tools.commandNotices": {
		label: "工具命令挂载通知",
		description: "MCP 或扩展工具作为命令挂载/卸载时显示通知；模型仍会在下一次提示时获知变化",
	},
	"task.crossInstance": {
		label: "跨实例智能体消息",
		description: "允许此文件夹中的其他 zetacode 实例读取智能体输出并发送可唤醒智能体的消息",
	},
	"browser.tern": {
		label: "Tern 浏览器",
		description:
			'在 Tern 窗格内，把浏览器标签作为 zeta 窗格上的画中画（原生 Web 视图）打开，而不是 zeta 自己的无头浏览器；没有可承载的 Tern 窗口时回退到该浏览器。子智能体默认跳过，除非打开时传 app: "tern"。显式 app、relay 和 Browser CDP URL 优先；app "own" 可让单次打开退出。可用 ZETA_BROWSER_TERN=0/1 覆盖',
	},
	"binja.installDir": {
		label: "Binary Ninja 安装目录",
		description:
			"包含 Binary Ninja 核心库的目录，或 macOS .app 包；留空依次使用 $BN_INSTALL_DIR、Binary Ninja 用户目录中的 lastrun 文件、默认安装位置",
	},
	"binja.python": {
		label: "Binary Ninja Python 解释器",
		description: "能从安装目录的 python 子目录加载 Binary Ninja API 的 Python 3 解释器；留空自动检测",
	},
	"mcp.shared": {
		label: "共享 MCP 服务器",
		description:
			"通过守护进程运行 MCP 服务器，让每个 zetacode 实例共享每个服务器的一个进程和缓存工具目录。持有会话的服务器仍每个实例一个进程（不可用时回退到私有服务器）",
	},
	"mcp.idleStopMinutes": {
		label: "MCP 空闲停止",
		description: "共享 MCP 服务器空闲这么多分钟后停止；下一次请求时重启",
	},
	"mcp.evalNamespaces": {
		label: "MCP Eval 命名空间",
		description: "把每个 MCP 服务器暴露为 eval 全局（github.create_issue(...)），而不是顶层工具或工具命令",
	},
	"mcp.builtinTransforms": {
		label: "MCP 内置转换",
		description: "跳过已被 omp 自身工具替代的已知 MCP 服务器（例如 eval 能运行 JavaScript 时的 Codex node_repl）",
	},
	"share.serverUrl": {
		label: "分享服务器",
		description: "/share 使用的查看/上传基础地址（加密 blob 上传 + 查看器；链接为 <base>/<id>#<key>）",
	},
	"share.store": {
		label: "分享存储",
		description: "/share 把加密会话 blob 上传到哪里",
	},
	"display.toolActivity": {
		label: "工具活动",
		description: "模型发起的工具调用在转录中的显示方式",
	},
	"display.chatStyle": {
		label: "聊天样式",
		description: "阅读器：居中的阅读栏；主栏：全宽并左对齐首屏；控制台：沿用终端原生布局",
	},
	"display.tspToolCards": {
		label: "Zeta Terminal 工具卡片",
		description: "将连续的工具调用收进可展开的摘要，或逐条显示工具卡片。",
	},
	"display.turnFooter": {
		label: "回合页脚",
		description: "在已完成的回复下方显示遥测与操作行",
	},
	"display.turnFooter.time": {
		label: "结束时间",
		description: "本回合结束时间（本地时间，`YYYY-MM-DD HH:mm:ss`）",
	},
	"display.turnFooter.elapsed": {
		label: "耗时（Δ）",
		description: "从提示到让出的实际耗时，包含工具执行时间",
	},
	"display.turnFooter.input": {
		label: "输入 token（↓）",
		description: "本回合计费的提示 token",
	},
	"display.turnFooter.output": {
		label: "输出 token（↑）",
		description: "本回合的输出 token",
	},
	"display.turnFooter.context": {
		label: "上下文 token（💾）",
		description: "最后一次请求的提示 token",
	},
	"display.turnFooter.requestTime": {
		label: "请求耗时（⏱）",
		description: "最后一次请求的时长",
	},
	"display.turnFooter.throughput": {
		label: "吞吐（⚡）",
		description: "最后一次请求的生成速率",
	},
	"display.turnFooter.cost": {
		label: "费用",
		description: "本回合计费的费用",
	},
	"display.turnFooter.steps": {
		label: "步数",
		description: "本回合发起的助手请求次数",
	},
	"display.turnFooter.copy": {
		label: "复制按钮",
		description: "在行首显示复制（回复文本）",
	},
	"display.turnFooter.retry": {
		label: "重试按钮",
		description: "为已完成的回合显示重试",
	},
	"display.turnFooter.rewind": {
		label: "回退按钮",
		description: "为已完成的回合显示回退",
	},
	"display.turnFooter.fork": {
		label: "分叉按钮",
		description: "从该回复分叉到新会话",
	},
	"git.childRepoDiscovery": {
		label: "发现子仓库",
		description: "在仓库外扫描直接子目录，并采用唯一的子检出",
	},
	"tier.devin": {
		label: "服务层级 — Devin",
		description:
			"Devin 请求的处理层级。`priority` 在模型支持时使用快速通道（`-fast`、`-priority`、`-lightning` 线路 id）；等同于 Devin 模型上的 `/fast`。",
	},
	"speech.cloud": {
		label: "云端语音朗读",
		description:
			"通过 modelRoles.speech 及其回退中配置的云端语音模型（openai-speech/xai-tts/minimax-speech）朗读，并把每个语音片段发送到该端点。关闭时使用本地 Phonon",
	},
	"codexResets.expirySalvage": {
		label: "Codex 重置到期挽救",
		description:
			"花掉即将过期的已保存 Codex 重置，即使没有聊天窗口耗尽（完整重置会放弃剩余周额度并重启窗口）。关闭时，自动兑换只恢复已耗尽且被阻止的账户，即将过期的额度会失效，包括最后 5 分钟机会。",
	},
	"compaction.handoffTimeoutSeconds": {
		label: "交接超时",
		description: "交接文档生成多久后失败并让自动压缩尝试下一种方法；0 表示不限制",
	},
	"bash.reapBackground": {
		label: "回收后台进程",
		description:
			"当智能体停止时提醒它 bash 调用遗留的进程（`cmd &`、`nohup`），并在会话结束时杀掉 `&` 启动的进程，除非注册为服务；RPC 模式关闭",
	},
	"wait.watchdog": {
		label: "等待看门狗",
		description:
			"`wait` 阻塞等待智能体自己的后台任务或服务时，若被监视的任务连续 30 秒没有进展，或有已完成的结果等待处理，就用仍在运行的快照唤醒。关闭时保持长时间静默等待",
	},
	"wait.idleTimeout": {
		label: "等待空闲超时",
		description:
			"`wait` 在等待智能体自己的后台任务或服务且没有新进展时阻塞多久后返回仍在运行的快照。ladder：默认，5 秒，背靠背等待时为 4 分钟。时长：每次都使用该固定窗口。none：只有任务或服务结束、收到消息、转向或中断才结束等待。等待回复始终保持 ladder",
	},
};
export type ZetaSettingsZhOverlay = typeof ZH_SETTING_TEXTS;

const ZH_PHONON_VOICE_LABELS = {
	harper: "Harper（美式女声）",
	hadley: "Hadley（美式女声）",
	delia: "Delia（美式女声）",
	everly: "Everly（美式女声）",
	easton: "Easton（美式男声）",
	preston: "Preston（美式男声）",
	miles: "Miles（美式男声）",
	trevor: "Trevor（美式男声）",
	maeve: "Maeve（英式女声）",
	bryony: "Bryony（英式女声）",
	edwin: "Edwin（英式男声）",
	hugh: "Hugh（英式男声）",
};

/**
 * Option label/description texts, keyed by `${path}::${optionValue}`. Both a
 * submenu's `ui.options` and an enum's bare `values` read this one table, so a
 * setting's label, its choices and its current value share one vocabulary.
 * `description` is omitted only when the schema entry has no description.
 */
export const ZH_OPTION_TEXTS: Partial<Record<string, { label: string; description?: string }>> = {
	"present.mode::audit": {
		label: "审计",
		description: "带严重度、热力图与附录的证据化发现",
	},
	"present.mode::status": {
		label: "状态",
		description: "跨工作流或指标的完成度与健康状态",
	},
	"present.mode::roadmap": {
		label: "路线图",
		description: "里程碑、排序、依赖与发布门禁",
	},
	"present.mode::comparison": {
		label: "对比",
		description: "选项矩阵、权衡与推荐结论",
	},
	"present.mode::review": {
		label: "评审",
		description: "风险、待决事项与负责人",
	},
	"present.mode::handoff": {
		label: "交接",
		description: "脱离对话记录仍可用的状态、产物与下一步",
	},
	"auth.unpausedProviders::google-antigravity": {
		label: "Google Antigravity",
		description:
			"Google Antigravity 已暂停：Google 条款不允许第三方登录，Google 已停用部分使用此方式的账户（见 #18341）。请改用 AI Studio 的 GEMINI_API_KEY 或 google-vertex。",
	},
	"disassembler.backend::auto": {
		label: "自动",
		description: "检测到带 idalib 的 IDA Pro 时优先使用，否则使用 Ghidra",
	},
	"disassembler.backend::ghidra": {
		label: "Ghidra 分析",
		description: "通过 PyGhidra 分析；未安装时首次分析会准备 Ghidra 12.2、JDK 25 和 PyGhidra",
	},
	"disassembler.backend::ida": { label: "IDA Pro 分析", description: "通过 idalib 分析；未检测到安装时禁用分析" },
	"disassembler.backend::none": { label: "关闭分析", description: "只读取可执行文件元数据" },
	"display.chatStyle::reader": { label: "阅读器", description: "居中的阅读栏" },
	"display.chatStyle::main": { label: "主栏", description: "全宽主栏,左对齐首屏" },
	"display.chatStyle::console": { label: "控制台", description: "终端原生布局" },
	"todo.midRunNudges::off": { label: "关闭", description: "运行中不提醒" },
	"resume.recentCount::1": { label: "1" },
	"resume.recentCount::2": { label: "2" },
	"resume.recentCount::3": { label: "3", description: "默认。" },
	"resume.recentCount::5": { label: "5" },
	"resume.recentCount::10": { label: "10" },
	"todo.midRunNudges::capped": {
		label: "限制次数",
		description: "每 12 次编辑或命令提醒一次。更新待办或收到用户消息前最多提醒两次",
	},
	"todo.midRunNudges::backoff": {
		label: "递增间隔",
		description: "提醒间隔依次为 12、24、48、96 次编辑或命令，之后每 192 次提醒一次",
	},
	"mnemopi.recallRelevance::auto": { label: "自动", description: "运行时有本地裁判后端才筛选，否则注入全部召回记忆" },
	"mnemopi.recallRelevance::on": {
		label: "开启",
		description: "用裁判角色选定的模型筛选。本地裁判可能只能及时判断部分记忆",
	},
	"mnemopi.recallRelevance::off": { label: "关闭", description: "注入全部召回记忆" },
	...Object.fromEntries(
		Object.entries(ZH_PHONON_VOICE_LABELS).flatMap(([voice, label]) => [
			[`tts.localVoice::${voice}`, { label }],
			[`speech.voice::${voice}`, { label }],
		]),
	),
	"collab.autoStart::off": {
		label: "关闭",
		description: "仅在运行 /collab 时共享",
	},
	"collab.autoStart::view": {
		label: "查看",
		description: "自动托管；注册表发放只读链接（zetacode collab link --view）",
	},
	"collab.autoStart::control": {
		label: "控制",
		description: "自动托管；注册表发放可向会话发送提示的控制链接",
	},
	"task.autoParallel::off": { label: "关闭", description: "从不拆分提示" },
	"task.autoParallel::suggest": {
		label: "建议",
		description: "判断每个提示并报告拆分方案，但不执行",
	},
	"task.autoParallel::on": {
		label: "开启",
		description: "当提示可拆为独立子任务时，让代理并行委派",
	},
	"prewalk.auto::off": {
		label: "关闭",
		description: "从不为预遍历分类提示",
	},
	"prewalk.auto::suggest": {
		label: "建议",
		description: "对每个任务分类并报告决定，但不启用预遍历",
	},
	"prewalk.auto::on": {
		label: "开启",
		description: "对确信前载的任务，安排从当前模型到自动目标模型的交接；下一个任务重新从规划模型开始",
	},

	"lsp.requestTimeout::10": {
		label: "10 秒",
		description: "默认。",
	},
	"lsp.requestTimeout::20": {
		label: "20 秒",
	},
	"lsp.requestTimeout::30": {
		label: "30 秒",
	},
	"lsp.requestTimeout::60": {
		label: "1 分钟",
	},
	"lsp.requestTimeout::120": {
		label: "2 分钟",
	},
	"lsp.requestTimeout::300": {
		label: "5 分钟",
	},
	"loop.conditionTimeoutMs::0": {
		label: "不限时",
	},
	"loop.conditionTimeoutMs::10000": {
		label: "10 秒",
	},
	"loop.conditionTimeoutMs::30000": {
		label: "30 秒",
	},
	"loop.conditionTimeoutMs::120000": {
		label: "2 分钟",
	},
	"advisor.continueSeverity::nit": {
		label: "轻微",
		description: "任何笔记都会让运行继续。",
	},
	"advisor.continueSeverity::concern": {
		label: "疑虑",
		description: "疑虑与阻塞都会让运行继续。默认。",
	},
	"advisor.continueSeverity::blocker": {
		label: "阻塞",
		description: "仅阻塞会让运行继续。",
	},
	"advisor.reviewMode::turn": {
		label: "每个回合",
		description: "审阅每次主要更新（工具调用回合）。",
	},
	"advisor.reviewMode::agent-end": {
		label: "智能体结束",
		description: "仅在最终产出时审阅（每次运行一次）。",
	},
	"advisor.reviewInterval::1": {
		label: "每个符合条件的更新",
		description: "默认。",
	},
	"advisor.reviewInterval::2": {
		label: "每 2 次",
	},
	"advisor.reviewInterval::3": {
		label: "每 3 次",
	},
	"advisor.reviewInterval::5": {
		label: "每 5 次",
	},
	"advisor.reviewInterval::10": {
		label: "每 10 次",
	},
	"advisor.maxNotesPerUpdate::1": {
		label: "1 条",
		description: "防刷屏（严格）。",
	},
	"advisor.maxNotesPerUpdate::2": {
		label: "2 条",
	},
	"advisor.maxNotesPerUpdate::3": {
		label: "3 条",
	},
	"advisor.maxNotesPerUpdate::4": {
		label: "4 条",
		description: "前沿推理模型。默认。",
	},
	"tui.screen::inline": {
		label: "Inline",
		description: "在 shell 提示符下绘制；已完成的输出进入终端回滚区",
	},
	"tui.screen::fullscreen": {
		label: "全屏",
		description: "备用屏幕，输入框固定在底部，记录在应用内滚动",
	},
	"find.timeoutMs::20000": { label: "20 秒" },
	"find.timeoutMs::60000": { label: "1 分钟" },
	"find.timeoutMs::120000": { label: "2 分钟" },
	"find.timeoutMs::300000": { label: "5 分钟" },
	"find.timeoutMs::600000": { label: "10 分钟" },
	"images.questionRouting::auto": {
		label: "自动",
		description: "依次尝试视觉角色、默认角色、当前模型，然后任意视觉模型。",
	},
	"images.questionRouting::active": {
		label: "仅当前模型",
		description: "绝不把图片发往其他模型或服务商。",
	},
	"tui.vimModeDisplay::text": {
		label: "文本",
		description: "完整模式名 — NORMAL、INSERT、VISUAL、V-LINE",
	},
	"tui.vimModeDisplay::icon": {
		label: "图标",
		description: "每种模式显示一个紧凑字形",
	},
	"tui.vimModeDisplay::none": {
		label: "隐藏",
		description: "不在状态行显示模式",
	},
	"tui.vimStartMode::insert": {
		label: "插入",
		description: "直接输入；按 Escape 进入普通模式",
	},
	"tui.vimStartMode::normal": {
		label: "普通",
		description: "从 Vim 命令开始；按 i、a、o 等进入输入",
	},
	"tui.titleSpinner::braille": {
		label: "盲文",
		description: "经典 ⠋⠙⠹ 扫掠（默认）",
	},
	"tui.titleSpinner::pulse": {
		label: "月相",
		description: "月亮填充 ○◑● 后再亏缺",
	},
	"tui.titleSpinner::dots": {
		label: "单点",
		description: "单个盲文点循环",
	},
	"title.icons::nf+emoji": {
		label: "Nerd Font + Emoji",
		description: "Nerd Font 字形可渲染时用之，否则回退 emoji（默认）",
	},
	"title.icons::emoji": {
		label: "Emoji",
		description: "始终使用 emoji",
	},
	"title.icons::boring": {
		label: "朴素",
		description: "纯标题：无图标、无编码",
	},
	"title.generator::fork": {
		label: "Fork",
		description: "回复的旁支轮次，复用会话模型的提示缓存，带卡片图标（默认）",
	},
	"title.generator::tiny": {
		label: "Tiny",
		description: "仅用标题模型角色；生成不带卡片的纯标题",
	},
	"title.refreshAfterPrompts::0": {
		label: "关闭",
		description: "默认",
	},
	"title.refreshAfterPrompts::1": {
		label: "每条提示",
	},
	"title.refreshAfterPrompts::3": {
		label: "每 3 条提示",
	},
	"title.refreshAfterPrompts::5": {
		label: "每 5 条提示",
	},
	"title.refreshAfterPrompts::10": {
		label: "每 10 条提示",
	},
	"tui.titleSpinner::line": {
		label: "线条",
		description: "ASCII - \\ | /，适用于无盲文点阵覆盖的字体",
	},
	"display.pinnedAgents::off": {
		label: "关闭",
		description: "隐藏固定跳转列表",
	},
	"display.pinnedAgents::collapsed": {
		label: "折叠",
		description: "显示数行并提供展开按钮",
	},
	"display.pinnedAgents::full": {
		label: "完整",
		description: "始终列出每个活跃智能体",
	},
	"advisor.maxNotesPerUpdate::5": {
		label: "5 条",
	},
	"composer.shape::band": {
		label: "状态带（默认）",
		description: "柔和封顶的状态带悬浮于弧形提示符上方，无边框",
	},
	"composer.shape::box": {
		label: "圆角框",
		description: "状态行嵌入顶部边框，紧凑双行提示符",
	},
	"composer.shape::claude": {
		label: "Claude Code",
		description: "上下通宽横线，状态行在底部",
	},
	"composer.shape::pi": {
		label: "Pi",
		description: "带边框的上下横线，状态行在底部",
	},
	"composer.shape::borderless": {
		label: "无边框",
		description: "纯净提示符字形加底部状态行，无框线",
	},
	"composer.shape::rule": {
		label: "顶部横线泊位",
		description: "单条顶部横线，状态行停靠其上与其下",
	},
	"composer.shape::field": {
		label: "紧凑字段",
		description: "单行填充字段，两端强调端帽",
	},
	"composer.shape::rail": {
		label: "强调导轨",
		description: "单条强调导轨锚定的单行填充字段",
	},
	"power.sleepPrevention::off": {
		label: "关闭",
		description: "不阻止任何睡眠",
	},
	"power.sleepPrevention::idle": {
		label: "阻止空闲睡眠",
		description: "会话打开期间保持系统唤醒（caffeinate -i）",
	},
	"power.sleepPrevention::display": {
		label: "阻止显示器睡眠",
		description: "同时防止显示器空闲休眠（caffeinate -i -d）",
	},
	"power.sleepPrevention::system": {
		label: "阻止系统睡眠",
		description: "同时在接通电源时阻止所有系统睡眠并声明用户处于活动状态（caffeinate -i -d -s -u）",
	},
	"advisor.immuneTurns::0": {
		label: "0 轮",
		description: "允许每个疑虑/阻塞打断。",
	},
	"advisor.immuneTurns::1": {
		label: "1 轮",
	},
	"advisor.immuneTurns::2": {
		label: "2 轮",
	},
	"advisor.immuneTurns::3": {
		label: "3 轮",
		description: "默认。",
	},
	"advisor.immuneTurns::4": {
		label: "4 轮",
	},
	"advisor.immuneTurns::5": {
		label: "5 轮",
	},
	"modelRoleStorage::global": {
		label: "全局",
		description: "将角色模型保存到当前配置文件（当前行为）",
	},
	"modelRoleStorage::project": {
		label: "按项目",
		description: "将项目角色模型保存到 .zeta/config.yml；缺失的项目角色使用全局默认值",
	},
	"models.catalog.mode::auto": {
		label: "自动",
		description: "网络允许时从配置的目录源刷新。",
	},
	"models.catalog.mode::bundled": {
		label: "仅随包",
		description: "永不应用远端目录数据，只使用随包模型数据库。",
	},
	"models.catalog.timeoutMs::3000": { label: "3 秒" },
	"models.catalog.timeoutMs::5000": { label: "5 秒" },
	"models.catalog.timeoutMs::10000": { label: "10 秒" },
	"models.catalog.timeoutMs::20000": { label: "20 秒" },

	"language::en": {
		label: "English",
		description: "英文界面文本（默认）",
	},
	"language::zh": {
		label: "中文",
		description: "简体中文界面",
	},
	"symbolPreset::unicode": {
		label: "Unicode",
		description: "标准符号（默认）",
	},
	"symbolPreset::nerd": {
		label: "Nerd Font",
		description: "需要 Nerd Font",
	},
	"symbolPreset::ascii": {
		label: "ASCII",
		description: "最大兼容性",
	},
	"statusLine.contextLine::off": {
		label: "关闭",
		description: "纯色强调线，不反映上下文",
	},
	"statusLine.contextLine::percentage": {
		label: "百分比",
		description: "已用部分用强调色，剩余部分变暗",
	},
	"statusLine.contextLine::annotated": {
		label: "带标注",
		description: "百分比，并在投机执行与自动压缩边界处加刻度",
	},
	"statusLine.contextLine::embedded": {
		label: "内嵌",
		description: "带标注的行，把上下文百分比与窗口嵌入进度条",
	},
	"statusLine.preset::default": {
		label: "默认",
		description: "模型、路径、git、上下文、token、费用",
	},
	"statusLine.preset::minimal": {
		label: "极简",
		description: "仅路径和 git",
	},
	"statusLine.preset::compact": {
		label: "紧凑",
		description: "模型、git、费用、上下文",
	},
	"statusLine.preset::full": {
		label: "完整",
		description: "包含时间在内的所有片段",
	},
	"statusLine.preset::nerd": {
		label: "Nerd",
		description: "使用 Nerd Font 图标显示最多信息",
	},
	"statusLine.preset::ascii": {
		label: "ASCII",
		description: "无特殊字符",
	},
	"statusLine.preset::custom": {
		label: "自定义",
		description: "用户自定义片段",
	},
	"statusLine.separator::powerline": {
		label: "Powerline",
		description: "实心箭头（Nerd Font）",
	},
	"statusLine.separator::powerline-thin": {
		label: "细箭头",
		description: "细箭头（Nerd Font）",
	},
	"statusLine.separator::slash": {
		label: "斜杠",
		description: "正斜杠",
	},
	"statusLine.separator::pipe": {
		label: "竖线",
		description: "竖线",
	},
	"statusLine.separator::block": {
		label: "方块",
		description: "实心方块",
	},
	"statusLine.separator::none": {
		label: "无",
		description: "仅空格",
	},
	"statusLine.separator::ascii": {
		label: "ASCII",
		description: "大于号",
	},
	"tools.artifactSpillThreshold::1": {
		label: "1 KB",
		description: "约 250 token",
	},
	"tools.artifactSpillThreshold::2.5": {
		label: "2.5 KB",
		description: "约 625 token",
	},
	"tools.artifactSpillThreshold::5": {
		label: "5 KB",
		description: "约 1.25K token",
	},
	"tools.artifactSpillThreshold::10": {
		label: "10 KB",
		description: "约 2.5K token",
	},
	"tools.artifactSpillThreshold::20": {
		label: "20 KB",
		description: "约 5K token",
	},
	"tools.artifactSpillThreshold::30": {
		label: "30 KB",
		description: "约 7.5K token",
	},
	"tools.artifactSpillThreshold::50": {
		label: "50 KB",
		description: "默认；约 12.5K token",
	},
	"tools.artifactSpillThreshold::75": {
		label: "75 KB",
		description: "约 19K token",
	},
	"tools.artifactSpillThreshold::100": {
		label: "100 KB",
		description: "约 25K token",
	},
	"tools.artifactSpillThreshold::200": {
		label: "200 KB",
		description: "约 50K token",
	},
	"tools.artifactSpillThreshold::500": {
		label: "500 KB",
		description: "约 125K token",
	},
	"tools.artifactSpillThreshold::1000": {
		label: "1 MB",
		description: "约 250K token",
	},
	"tools.artifactTailBytes::1": {
		label: "1 KB",
		description: "约 250 token",
	},
	"tools.artifactTailBytes::2.5": {
		label: "2.5 KB",
		description: "约 625 token",
	},
	"tools.artifactTailBytes::5": {
		label: "5 KB",
		description: "约 1.25K token",
	},
	"tools.artifactTailBytes::10": {
		label: "10 KB",
		description: "约 2.5K token",
	},
	"tools.artifactTailBytes::20": {
		label: "20 KB",
		description: "默认；约 5K token",
	},
	"tools.artifactTailBytes::50": {
		label: "50 KB",
		description: "约 12.5K token",
	},
	"tools.artifactTailBytes::100": {
		label: "100 KB",
		description: "约 25K token",
	},
	"tools.artifactTailBytes::200": {
		label: "200 KB",
		description: "约 50K token",
	},
	"tools.artifactHeadBytes::0": {
		label: "0 KB",
		description: "禁用；仅尾部截断",
	},
	"tools.artifactHeadBytes::1": {
		label: "1 KB",
		description: "约 250 token",
	},
	"tools.artifactHeadBytes::2.5": {
		label: "2.5 KB",
		description: "约 625 token",
	},
	"tools.artifactHeadBytes::5": {
		label: "5 KB",
		description: "约 1.25K token",
	},
	"tools.artifactHeadBytes::10": {
		label: "10 KB",
		description: "约 2.5K token",
	},
	"tools.artifactHeadBytes::20": {
		label: "20 KB",
		description: "默认；约 5K token",
	},
	"tools.artifactHeadBytes::50": {
		label: "50 KB",
		description: "约 12.5K token",
	},
	"tools.artifactHeadBytes::100": {
		label: "100 KB",
		description: "约 25K token",
	},
	"tools.artifactHeadBytes::200": {
		label: "200 KB",
		description: "约 50K token",
	},
	"tools.outputMaxColumns::0": {
		label: "关闭",
		description: "无每行上限",
	},
	"tools.outputMaxColumns::256": {
		label: "256",
		description: "紧凑",
	},
	"tools.outputMaxColumns::512": {
		label: "512",
	},
	"tools.outputMaxColumns::768": {
		label: "768",
		description: "默认",
	},
	"tools.outputMaxColumns::1024": {
		label: "1024",
	},
	"tools.outputMaxColumns::2048": {
		label: "2048",
	},
	"tools.outputMaxColumns::4096": {
		label: "4096",
		description: "宽松",
	},
	"tools.artifactTailLines::50": {
		label: "50 行",
		description: "约 250 token",
	},
	"tools.artifactTailLines::100": {
		label: "100 行",
		description: "约 500 token",
	},
	"tools.artifactTailLines::250": {
		label: "250 行",
		description: "约 1.25K token",
	},
	"tools.artifactTailLines::500": {
		label: "500 行",
		description: "默认；约 2.5K token",
	},
	"tools.artifactTailLines::1000": {
		label: "1000 行",
		description: "约 5K token",
	},
	"tools.artifactTailLines::2000": {
		label: "2000 行",
		description: "约 10K token",
	},
	"tools.artifactTailLines::5000": {
		label: "5000 行",
		description: "约 25K token",
	},
	"tui.resizeScrollback::append": {
		label: "追加",
		description: "在新宽度下重放转录，接在保留的历史之后",
	},
	"tui.resizeScrollback::rebuild": {
		label: "重建",
		description: "清除全部终端回滚，再以当前宽度回放一份转录",
	},
	"tui.resizeScrollback::preserve": {
		label: "保留",
		description: "只重绘视口，历史仍按旧宽度折行",
	},
	"tui.autoGraph::smart": {
		label: "智能",
		description: "由 judge 模型细化每张图表：类型、列、行名与分组、刻度、哪个方向更好以及标题",
	},
	"tui.autoGraph::always": {
		label: "总是",
		description: "用内置的最佳猜测为每个读起来是数值的表格绘图",
	},
	"tui.autoGraph::auto": {
		label: "自动",
		description: "当 judge 角色解析为原生 TypeSafe jev 模型时智能绘图，否则总是绘图",
	},
	"tui.autoGraph::off": {
		label: "关闭",
		description: "表格保持为表格",
	},
	"display.advisorCollapsedLines::0": {
		label: "不限",
		description: "默认。",
	},
	"display.advisorCollapsedLines::1": {
		label: "1 行",
	},
	"display.advisorCollapsedLines::2": {
		label: "2 行",
	},
	"display.advisorCollapsedLines::3": {
		label: "3 行",
	},
	"display.advisorCollapsedLines::5": {
		label: "5 行",
	},
	"display.shimmer::classic": {
		label: "经典",
		description: "柔和余弦波扫过文本",
	},
	"display.shimmer::kitt": {
		label: "KITT 扫描",
		description: "霹雳游侠 1982 红色灯光左右跳动",
	},
	"display.shimmer::disabled": {
		label: "禁用",
		description: "无动画；静态弱化文本",
	},
	"defaultThinkingLevel::auto": {
		label: "auto",
		description: "按提示词自动检测",
	},
	"defaultThinkingLevel::minimal": {
		label: "min",
		description: "极简推理（约 1k token）",
	},
	"defaultThinkingLevel::low": {
		label: "low",
		description: "轻量推理（约 2k token）",
	},
	"defaultThinkingLevel::medium": {
		label: "medium",
		description: "中等推理（约 8k token）",
	},
	"defaultThinkingLevel::high": {
		label: "high",
		description: "深度推理（约 16k token）",
	},
	"defaultThinkingLevel::xhigh": {
		label: "xhigh",
		description: "扩展推理（约 32k token）",
	},
	"defaultThinkingLevel::max": {
		label: "max",
		description: "模型支持的最大推理",
	},
	"inlineToolDescriptors::auto": {
		label: "Auto",
		description: "为 Gemini 模型内联描述符；其他模型保留在工具模式中",
	},
	"inlineToolDescriptors::on": {
		label: "开启",
		description: "始终在系统提示词中内联描述符",
	},
	"inlineToolDescriptors::off": {
		label: "关闭",
		description: "仅在服务商工具模式中保留描述符",
	},
	"personality::default": {
		label: "默认",
		description: "简洁、以证据为先的工程师；紧凑、以行动为导向的回复",
	},
	"personality::friendly": {
		label: "友好",
		description: "温暖、鼓励性的协作者，注重进展和士气",
	},
	"personality::pragmatic": {
		label: "务实",
		description: "直接、高效的工程师，注重清晰和严谨",
	},
	"personality::none": {
		label: "无",
		description: "完全省略个性块",
	},
	"temperature::-1": {
		label: "默认",
		description: "使用服务商默认值",
	},
	"temperature::0": {
		label: "0",
		description: "确定性",
	},
	"temperature::0.2": {
		label: "0.2",
		description: "聚焦",
	},
	"temperature::0.5": {
		label: "0.5",
		description: "均衡",
	},
	"temperature::0.7": {
		label: "0.7",
		description: "创造性",
	},
	"temperature::1": {
		label: "1",
		description: "最大多样性",
	},
	"topP::-1": {
		label: "默认",
		description: "使用服务商默认值",
	},
	"topP::0.1": {
		label: "0.1",
		description: "非常聚焦",
	},
	"topP::0.3": {
		label: "0.3",
		description: "聚焦",
	},
	"topP::0.5": {
		label: "0.5",
		description: "均衡",
	},
	"topP::0.9": {
		label: "0.9",
		description: "宽泛",
	},
	"topP::1": {
		label: "1",
		description: "无核过滤",
	},
	"topK::-1": {
		label: "默认",
		description: "使用服务商默认值",
	},
	"topK::1": {
		label: "1",
		description: "贪婪取最高 token",
	},
	"topK::20": {
		label: "20",
		description: "聚焦",
	},
	"topK::40": {
		label: "40",
		description: "均衡",
	},
	"topK::100": {
		label: "100",
		description: "宽泛",
	},
	"minP::-1": {
		label: "默认",
		description: "使用服务商默认值",
	},
	"minP::0.01": {
		label: "0.01",
		description: "非常宽松",
	},
	"minP::0.05": {
		label: "0.05",
		description: "均衡",
	},
	"minP::0.1": {
		label: "0.1",
		description: "严格",
	},
	"presencePenalty::-1": {
		label: "默认",
		description: "使用服务商默认值",
	},
	"presencePenalty::0": {
		label: "0",
		description: "无惩罚",
	},
	"presencePenalty::0.5": {
		label: "0.5",
		description: "轻度新颖",
	},
	"presencePenalty::1": {
		label: "1",
		description: "鼓励新颖",
	},
	"presencePenalty::2": {
		label: "2",
		description: "强烈新颖",
	},
	"repetitionPenalty::-1": {
		label: "默认",
		description: "使用服务商默认值",
	},
	"repetitionPenalty::0.8": {
		label: "0.8",
		description: "允许重复",
	},
	"repetitionPenalty::1": {
		label: "1",
		description: "无惩罚",
	},
	"repetitionPenalty::1.1": {
		label: "1.1",
		description: "轻度惩罚",
	},
	"repetitionPenalty::1.2": {
		label: "1.2",
		description: "均衡",
	},
	"repetitionPenalty::1.5": {
		label: "1.5",
		description: "强烈惩罚",
	},
	"textVerbosity::low": {
		label: "低",
		description: "偏好简洁响应",
	},
	"textVerbosity::medium": {
		label: "中",
		description: "兼顾简洁与详细（默认）",
	},
	"textVerbosity::high": {
		label: "高",
		description: "偏好详细响应",
	},
	"tier.openai::ultrafast": {
		label: "极速",
		description: "延迟最低的服务层级；需要 OpenAI API 预览权限，或声明支持它的 Codex 模型",
	},
	"tier.openai::none": {
		label: "无",
		description: "省略 service_tier（标准处理）",
	},
	"tier.openai::auto": {
		label: "Auto",
		description: "服务商默认层级选择",
	},
	"tier.openai::default": {
		label: "默认",
		description: "标准优先级处理",
	},
	"tier.openai::flex": {
		label: "Flex",
		description: "更低的成本，可用时更高的延迟",
	},
	"tier.openai::scale": {
		label: "Scale",
		description: "可用时使用 Scale 层级额度",
	},
	"tier.openai::priority": {
		label: "Priority",
		description: "更快、成本更高（高级请求）",
	},
	"tier.anthropic::none": {
		label: "无",
		description: "标准处理",
	},
	"tier.anthropic::priority": {
		label: "Priority",
		description: '在受支持的直接 Claude 模型上启用快速模式（`speed: "fast"`）；在 Bedrock/Vertex 上忽略',
	},
	"tier.google::none": {
		label: "无",
		description: "标准处理",
	},
	"tier.google::flex": {
		label: "Flex",
		description: "更低的成本、更高的延迟（Gemini API + Vertex）",
	},
	"tier.google::priority": {
		label: "Priority",
		description: "更快、更可靠（Gemini API + Vertex）",
	},
	"tier.subagent::ultrafast": {
		label: "极速",
		description: "极速服务（OpenAI 系列，如可用）",
	},
	"tier.subagent::inherit": {
		label: "继承",
		description: "与主智能体的实时分系列层级保持一致",
	},
	"tier.subagent::none": {
		label: "无",
		description: "标准处理",
	},
	"tier.subagent::auto": {
		label: "Auto",
		description: "服务商默认层级选择（OpenAI 系列）",
	},
	"tier.subagent::default": {
		label: "默认",
		description: "标准优先级处理（OpenAI 系列）",
	},
	"tier.subagent::flex": {
		label: "Flex",
		description: "弹性容量层级（OpenAI/Google 系列）",
	},
	"tier.subagent::scale": {
		label: "Scale",
		description: "Scale 层级额度（OpenAI 系列）",
	},
	"tier.subagent::priority": {
		label: "Priority",
		description: "生成模型支持的每个系列都使用优先级",
	},
	"tier.advisor::ultrafast": {
		label: "极速",
		description: "极速服务（OpenAI 系列，如可用）",
	},
	"tier.advisor::inherit": {
		label: "继承",
		description: "与主智能体的实时分系列层级保持一致",
	},
	"tier.advisor::none": {
		label: "无",
		description: "标准处理",
	},
	"tier.advisor::auto": {
		label: "Auto",
		description: "服务商默认层级选择（OpenAI 系列）",
	},
	"tier.advisor::default": {
		label: "默认",
		description: "标准优先级处理（OpenAI 系列）",
	},
	"tier.advisor::flex": {
		label: "Flex",
		description: "弹性容量层级（OpenAI/Google 系列）",
	},
	"tier.advisor::scale": {
		label: "Scale",
		description: "Scale 层级额度（OpenAI 系列）",
	},
	"tier.advisor::priority": {
		label: "Priority",
		description: "顾问模型所属每个受支持系列都使用优先级",
	},
	"retry.fallbackOn::any": {
		label: "任何错误",
		description: "任何服务商错误都可以切换模型",
	},
	"retry.fallbackOn::usage-limit": {
		label: "仅用量上限",
		description: "只在用量上限时切换；其他错误在原模型上重试后再呈现",
	},
	"retry.fallbackOn::except-usage-limit": {
		label: "除用量上限外",
		description: "用量上限等待或直接呈现；其他错误才切换",
	},
	"retry.maxRetries::1": {
		label: "1 次",
	},
	"retry.maxRetries::2": {
		label: "2 次",
	},
	"retry.maxRetries::3": {
		label: "3 次",
	},
	"retry.maxRetries::5": {
		label: "5 次",
	},
	"retry.maxRetries::10": {
		label: "10 次",
	},
	"retry.usageReservePct::5": {
		label: "5%",
		description: "仅在几乎耗尽时触发",
	},
	"retry.usageReservePct::10": {
		label: "10%",
		description: "均衡的安全余量",
	},
	"retry.usageReservePct::15": {
		label: "15%",
		description: "保守",
	},
	"retry.usageReservePct::20": {
		label: "20%",
		description: "提前保护",
	},
	"retry.usageReservePct::25": {
		label: "25%",
		description: "非常保守",
	},
	"retry.usageReservePolicy::confirm": {
		label: "交互确认",
		description: "交互式会话保持在主模型上直到确认；后台智能体自动回退",
	},
	"retry.usageReservePolicy::auto": {
		label: "自动回退",
		description: "始终选择下一个符合条件的已配置回退",
	},
	"retry.usageReservePolicy::fail-closed": {
		label: "失败即关闭",
		description: "不消耗预留配额，也不选择回退",
	},
	"retry.fallbackRevertPolicy::cooldown-expiry": {
		label: "冷却期结束",
		description: "抑制窗口结束后返回主模型",
	},
	"retry.fallbackRevertPolicy::never": {
		label: "从不",
		description: "保持回退模型直到手动更改",
	},
	"loop.mode::prompt": {
		label: "提示词",
		description: "将提示词作为后续消息重新提交（当前行为）",
	},
	"loop.mode::compact": {
		label: "压缩",
		description: "先压缩会话上下文，然后重新提交提示词",
	},
	"loop.mode::reset": {
		label: "重置",
		description: "先开始新会话，然后重新提交提示词",
	},
	"spelling.autocomplete::off": {
		label: "关闭",
		description: "不做单词补全",
	},
	"spelling.autocomplete::auto": {
		label: "自动",
		description: "N-gram（无需下载）",
	},
	"spelling.autocomplete::ngram": {
		label: "N-gram",
		description: "从提示历史学习你的词汇",
	},
	"spelling.autocomplete::smollm": {
		label: "SmolLM",
		description: "小型设备端语言模型，与 N-gram 混合（首次使用时下载权重）",
	},
	"autocompleteMaxVisible::3": {
		label: "3 条",
	},
	"autocompleteMaxVisible::5": {
		label: "5 条",
	},
	"autocompleteMaxVisible::7": {
		label: "7 条",
	},
	"autocompleteMaxVisible::10": {
		label: "10 条",
	},
	"autocompleteMaxVisible::15": {
		label: "15 条",
	},
	"autocompleteMaxVisible::20": {
		label: "20 条",
	},
	"paste.largeMenuThreshold::0": {
		label: "关闭",
	},
	"paste.largeMenuThreshold::100": {
		label: "100 行",
	},
	"paste.largeMenuThreshold::250": {
		label: "250 行",
	},
	"paste.largeMenuThreshold::500": {
		label: "500 行",
	},
	"paste.largeMenuThreshold::1000": {
		label: "1000 行",
	},
	"marketplace.autoUpdate::off": {
		label: "关闭",
		description: "不检查插件更新",
	},
	"marketplace.autoUpdate::notify": {
		label: "通知",
		description: "启动时检查并在有更新时通知",
	},
	"marketplace.autoUpdate::auto": {
		label: "自动",
		description: "启动时检查并自动安装更新",
	},
	"update.channel::stable": {
		label: "稳定版",
	},
	"update.channel::canary": {
		label: "金丝雀版",
	},
	"startup.changelogMode::summary": {
		label: "摘要",
		description: "显示发布与变更数量，并附 /changelog 提示",
	},
	"startup.changelogMode::expanded": {
		label: "展开",
		description: "完整显示最近的发布说明",
	},
	"startup.changelogMode::hidden": {
		label: "隐藏",
		description: "启动时不显示发布说明",
	},
	"ask.timeout::0": {
		label: "禁用",
	},
	"ask.timeout::15": {
		label: "15 秒",
	},
	"ask.timeout::30": {
		label: "30 秒",
	},
	"ask.timeout::60": {
		label: "60 秒",
	},
	"ask.timeout::120": {
		label: "120 秒",
	},
	"recap.idleSeconds::60": {
		label: "1 分钟",
	},
	"recap.idleSeconds::120": {
		label: "2 分钟",
	},
	"recap.idleSeconds::240": {
		label: "4 分钟",
	},
	"recap.idleSeconds::300": {
		label: "5 分钟",
	},
	"recap.idleSeconds::600": {
		label: "10 分钟",
	},
	"stt.modelName::fast": {
		label: "快速（Whisper base）",
		description: "Whisper base，多语言。最小 + 最快；准确率最低。最适合低资源机器。",
	},
	"stt.modelName::balanced": {
		label: "均衡（Whisper small）",
		description: "Whisper small，多语言。比 Fast 更准确，CPU/内存占用仍然很轻。",
	},
	"stt.modelName::turbo": {
		label: "Turbo（Whisper large-v3）",
		description: "Whisper large-v3-turbo，99 种语言。语言覆盖最广；下载量大，速度较慢。",
	},
	"stt.modelName::parakeet": {
		label: "Parakeet TDT v3（SoTA）",
		description: "NVIDIA Parakeet TDT 0.6B v3，25 种语言。Open ASR 排行榜领先者——最佳准确率和最快的解码速度。默认。",
	},
	"stt.submitTrigger::never": {
		label: "从不",
		description: "从不自动提交；插入听写内容并停留在编辑器中。",
	},
	"stt.submitTrigger::release": {
		label: "松开",
		description: "松开时若语音包含 2 个以上词则提交，避免误发。",
	},
	"stt.submitTrigger::release-complete": {
		label: "松开且为完整句子",
		description: "松开时若语音以句末标点（. ? ! 等）结尾则提交。",
	},
	"stt.submitTrigger::say-submit": {
		label: '当我说"提交"时',
		description: '若语音以包含 "submit" 的词结尾则提交（提交前会去掉该词）。',
	},
	"compaction.methodOrder::remote": {
		label: "服务端压缩",
		description: "当前路由支持时，使用服务商原生的服务端压缩（OpenAI Responses compact、Anthropic compaction beta）",
	},
	"compaction.methodOrder::snapcompact": {
		label: "Snapcompact",
		description: "把历史归档为密集位图图像，由当前视觉模型读回；不调用 LLM",
	},
	"compaction.methodOrder::handoff": {
		label: "交接",
		description: "生成交接文档，并以其作为压缩摘要继续",
	},
	"compaction.methodOrder::soft": {
		label: "软压缩",
		description: "用压缩模型就地摘要，不使用服务端压缩",
	},
	"compaction.methodOrder::shake": {
		label: "抖动清理",
		description: "不调用 LLM，就地丢弃可恢复的重内容",
	},
	"compaction.strategy::context-full": {
		label: "完整上下文",
		description: "就地摘要并保留当前会话",
	},
	"compaction.strategy::handoff": {
		label: "交接",
		description: "生成交接并在新会话中继续",
	},
	"compaction.strategy::shake": {
		label: "抖动",
		description: "就地丢弃重内容（工具结果 + 大块）；可通过工件恢复",
	},
	"compaction.strategy::snapcompact": {
		label: "Snapcompact",
		description: "将历史归档到模型可读回的密集位图图像上；无需 LLM 调用",
	},
	"compaction.strategy::off": {
		label: "关闭",
		description: "禁用自动上下文维护（与自动压缩关闭行为相同）",
	},
	"compaction.thresholdPercent::default": {
		label: "默认",
		description: "旧的基于预留的阈值",
	},
	"compaction.thresholdPercent::10": {
		label: "10%",
		description: "极早维护",
	},
	"compaction.thresholdPercent::20": {
		label: "20%",
		description: "很早维护",
	},
	"compaction.thresholdPercent::30": {
		label: "30%",
		description: "较早维护",
	},
	"compaction.thresholdPercent::40": {
		label: "40%",
		description: "适度提前维护",
	},
	"compaction.thresholdPercent::50": {
		label: "50%",
		description: "中间点",
	},
	"compaction.thresholdPercent::60": {
		label: "60%",
		description: "中等上下文使用",
	},
	"compaction.thresholdPercent::70": {
		label: "70%",
		description: "均衡",
	},
	"compaction.thresholdPercent::75": {
		label: "75%",
		description: "略激进",
	},
	"compaction.thresholdPercent::80": {
		label: "80%",
		description: "典型阈值",
	},
	"compaction.thresholdPercent::85": {
		label: "85%",
		description: "激进的上下文使用",
	},
	"compaction.thresholdPercent::90": {
		label: "90%",
		description: "非常激进",
	},
	"compaction.thresholdPercent::95": {
		label: "95%",
		description: "接近上下文限制",
	},
	"compaction.thresholdTokens::default": {
		label: "默认",
		description: "使用基于百分比的阈值",
	},
	"compaction.thresholdTokens::25000": {
		label: "25K token",
		description: "200K 窗口的四分之一",
	},
	"compaction.thresholdTokens::50000": {
		label: "50K token",
		description: "200K 窗口的一半",
	},
	"compaction.thresholdTokens::100000": {
		label: "100K token",
		description: "200K 窗口的一半",
	},
	"compaction.thresholdTokens::150000": {
		label: "150K token",
		description: "200K 窗口的四分之三",
	},
	"compaction.thresholdTokens::200000": {
		label: "200K token",
		description: "完整标准上下文窗口",
	},
	"compaction.thresholdTokens::300000": {
		label: "300K token",
		description: "大上下文窗口",
	},
	"compaction.thresholdTokens::500000": {
		label: "500K token",
		description: "超大上下文窗口",
	},
	"compaction.idleThresholdTokens::100000": {
		label: "100K token",
	},
	"compaction.idleThresholdTokens::200000": {
		label: "200K token",
	},
	"compaction.idleThresholdTokens::300000": {
		label: "300K token",
	},
	"compaction.idleThresholdTokens::400000": {
		label: "400K token",
	},
	"compaction.idleThresholdTokens::500000": {
		label: "500K token",
	},
	"compaction.idleThresholdTokens::600000": {
		label: "600K token",
	},
	"compaction.idleThresholdTokens::700000": {
		label: "700K token",
	},
	"compaction.idleThresholdTokens::800000": {
		label: "800K token",
	},
	"compaction.idleThresholdTokens::900000": {
		label: "900K token",
	},
	"compaction.idleTimeoutSeconds::60": {
		label: "1 分钟",
	},
	"compaction.idleTimeoutSeconds::120": {
		label: "2 分钟",
	},
	"compaction.idleTimeoutSeconds::300": {
		label: "5 分钟",
	},
	"compaction.idleTimeoutSeconds::600": {
		label: "10 分钟",
	},
	"compaction.idleTimeoutSeconds::1800": {
		label: "30 分钟",
	},
	"compaction.idleTimeoutSeconds::3600": {
		label: "1 小时",
	},
	"snapcompact.systemPrompt::none": {
		label: "无",
		description: "将系统提示词保留为文本。",
	},
	"snapcompact.systemPrompt::agents-md": {
		label: "AGENTS.md",
		description: "仅在节省 token 时，将已加载的上下文文件指令移动到图像。",
	},
	"snapcompact.systemPrompt::all": {
		label: "全部",
		description: "在节省 token 时，将完整系统提示词移动到图像。",
	},
	"tools.format::auto": {
		label: "Auto",
		description: "使用原生工具调用，除非已知模型不支持。",
	},
	"tools.format::native": {
		label: "Native",
		description: "使用服务商原生工具调用。",
	},
	"tools.format::glm": {
		label: "GLM",
		description: "使用 GLM 风格带内工具调用。",
	},
	"tools.format::hermes": {
		label: "Hermes",
		description: "使用 Hermes 风格带内工具调用。",
	},
	"tools.format::kimi": {
		label: "Kimi",
		description: "使用 Kimi 风格带内工具调用。",
	},
	"tools.format::xml": {
		label: "XML",
		description: "使用通用 XML 带内工具调用。",
	},
	"tools.format::anthropic": {
		label: "Anthropic",
		description: "使用 Anthropic 风格带内工具调用。",
	},
	"tools.format::deepseek": {
		label: "DeepSeek",
		description: "使用 DeepSeek 风格带内工具调用。",
	},
	"tools.format::harmony": {
		label: "Harmony",
		description: "使用 Harmony 风格带内工具调用。",
	},
	"tools.format::qwen3": {
		label: "Qwen3",
		description: "使用 Qwen3 自有方言。",
	},
	"tools.format::gemini": {
		label: "Gemini",
		description: "使用 Gemini 自有方言。",
	},
	"tools.format::gemma": {
		label: "Gemma",
		description: "使用 Gemma 自有方言。",
	},
	"tools.format::minimax": {
		label: "MiniMax",
		description: "使用 MiniMax 自有方言。",
	},
	"snapcompact.shape::cjk16-bw": {
		label: "CJK 16x22，黑白",
		description: "16 像素宽字符与额外行距；每个全角字符占一个单元格。",
	},
	"snapcompact.shape::auto": {
		label: "Auto",
		description: "为当前模型选择调优形状，回退到其服务商系列。",
	},
	"snapcompact.shape::8x8r-bw": {
		label: "8x8 重复，黑色",
		description: "unscii 方形单元，黑色墨水，每行打印两次，副本位于浅色高亮带上。",
	},
	"snapcompact.shape::8x8r-sent": {
		label: "8x8 重复，句色",
		description: "重复网格，墨水在句子边界循环六种色调。",
	},
	"snapcompact.shape::8x8u-bw": {
		label: "8x8，黑色",
		description: "普通 unscii 方形单元，单次打印行，黑色墨水。",
	},
	"snapcompact.shape::8x8u-sent": {
		label: "8x8，句色",
		description: "普通 unscii 方形单元，句色墨水。",
	},
	"snapcompact.shape::6x6u-bw": {
		label: "6x6 密集，黑色",
		description: "unscii 压缩到 6x6——最密集的可读单元，帧数最少——黑色墨水。",
	},
	"snapcompact.shape::6x6u-sent": {
		label: "6x6 密集，句色",
		description: "最密集单元，句色墨水。",
	},
	"snapcompact.shape::5x8-bw": {
		label: "5x8 传统，黑色",
		description: "2576px 帧上的原始 X.org 5x8 字形，黑色墨水。",
	},
	"snapcompact.shape::5x8-sent": {
		label: "5x8 传统，句色",
		description: "原始 snapcompact 形状（形状表之前的会话曾渲染此形状）。",
	},
	"snapcompact.shape::6x12-dim": {
		label: "6x12，虚词变暗",
		description: "X.org 6x12 字形，黑色墨水，功能词变暗为灰色。",
	},
	"snapcompact.shape::8x13-bw": {
		label: "8x13，黑色",
		description: "X.org 8x13 字形，黑色墨水。",
	},
	"snapcompact.shape::8on16-bw": {
		label: "16px 间距上的 8x13，黑色",
		description: "8x16 单元上的 8x13 字形（额外行距），黑色墨水。",
	},
	"snapcompact.shape::8on22-bw": {
		label: "22px 间距上的 8x13（行距），黑色",
		description: "8x22 单元上的 8x13 字形——额外行距使行不拥挤。OpenAI/Google 的默认值。",
	},
	"snapcompact.shape::11on16-bw": {
		label: "11px 字距上的 8x13（字距），黑色",
		description: "11x16 单元上的 8x13 字形——额外字距使字符不粘连。Anthropic 的默认值。",
	},
	"snapcompact.shape::silver16-bw": {
		label: "Silver 16，CJK",
		description: "16px 网格上的嵌入式 Silver TrueType 字体，用于 CJK 和其他非拉丁文本。",
	},
	"snapcompact.shape::doc-8on16-bw": {
		label: "文档 8on16，黑色",
		description: "16px 间距上两列自动换行的报纸式 8x13 字形，黑色墨水。",
	},
	"snapcompact.shape::doc-8on16-sent": {
		label: "文档 8on16，句色",
		description: "双列文档布局，句色墨水。",
	},
	"snapcompact.shape::doc-8on16-sent-dim": {
		label: "文档 8on16，句色 + 虚词变暗",
		description: "双列文档布局，句色墨水，功能词变暗为灰色。",
	},
	"taste.scoping::global": {
		label: "全局",
		description: "本机所有项目共用一份存储",
	},
	"taste.scoping::per-project": {
		label: "按项目",
		description: "仅使用本仓库的存储",
	},
	"taste.scoping::per-project-tagged": {
		label: "项目 + 全局",
		description: "先本仓库，再跨仓库通用的习惯",
	},
	"memory.backend::sharpshooter": {
		label: "Sharpshooter",
		description: "带摩擦门槛的项目决策文件（架构/产品/风格），在后台整合",
	},
	"memory.backend::off": {
		label: "关闭",
		description: "不运行任何记忆子系统",
	},
	"memory.backend::local": {
		label: "本地",
		description: "本地滚动摘要管线（memory_summary.md）",
	},
	"memory.backend::hindsight": {
		label: "Hindsight",
		description: "向量化 Hindsight 远程记忆服务",
	},
	"memory.backend::mnemopi": {
		label: "Mnemopi",
		description: "本地 SQLite 回忆/保留后端，可选嵌入",
	},
	"mnemopi.scoping::global": {
		label: "全局",
		description: "每个项目共用一个 Mnemopi 存储库",
	},
	"mnemopi.scoping::per-project": {
		label: "按项目",
		description: "每个 cwd 基名一个项目本地 Mnemopi 存储库",
	},
	"mnemopi.scoping::per-project-tagged": {
		label: "按项目（带标签）",
		description: "写入项目本地存储库，但合并项目 + 共享的回忆结果",
	},
	"mnemopi.embeddingVariant::en": {
		label: "英文（bge-base-en-v1.5）",
		description: "BAAI/bge-base-en-v1.5（768d），仅英文",
	},
	"mnemopi.embeddingVariant::multilingual": {
		label: "多语言（multilingual-e5-large）",
		description: "intfloat/multilingual-e5-large（1024d），跨语言回忆",
	},
	"mnemopi.llmMode::none": {
		label: "无",
		description: "禁用 Mnemopi 基于 LLM 的提取",
	},
	"mnemopi.llmMode::smol": {
		label: "在线（微型）",
		description: "使用在线微型模型（/models 中的 TINY 角色，否则 @smol）",
	},
	"mnemopi.llmMode::remote": {
		label: "远程",
		description: "使用下方的 Mnemopi 远程 LLM 设置",
	},
	"hindsight.scoping::global": {
		label: "全局",
		description: "一个共享存储库——每个项目看到相同的记忆",
	},
	"hindsight.scoping::per-project": {
		label: "按项目",
		description: "每个 cwd 基名一个隔离存储库——项目之间看不到彼此的记忆",
	},
	"hindsight.scoping::per-project-tagged": {
		label: "按项目（带标签）",
		description: "共享存储库，保留内容以 project:<cwd> 标记。回忆同时呈现项目 + 未标记的全局记忆",
	},
	"hindsight.retainMode::full-session": {
		label: "完整会话",
		description: "每个会话 upsert 一个文档（推荐）",
	},
	"hindsight.retainMode::last-turn": {
		label: "最后一轮",
		description: "按轮次边界切分的分块保留",
	},
	"ttsr.judge::auto": {
		label: "自动",
		description: "仅当 judge 角色解析为原生 TypeSafe jev 模型时判定",
	},
	"ttsr.judge::on": {
		label: "开启",
		description: "无论 judge 角色解析为哪种模型都始终判定",
	},
	"ttsr.judge::off": {
		label: "关闭",
		description: "从不判定；question 规则保持停用",
	},
	"ttsr.interruptMode::always": {
		label: "always",
		description: "散文和工具流都中断",
	},
	"ttsr.interruptMode::prose-only": {
		label: "prose-only",
		description: "仅在回复/思考匹配时中断",
	},
	"ttsr.interruptMode::tool-only": {
		label: "tool-only",
		description: "仅在工具调用参数匹配时中断",
	},
	"ttsr.interruptMode::never": {
		label: "never",
		description: "从不中断；完成后注入警告",
	},
	"ttsr.repeatGap::5": {
		label: "5 条消息",
	},
	"ttsr.repeatGap::10": {
		label: "10 条消息",
	},
	"ttsr.repeatGap::15": {
		label: "15 条消息",
	},
	"ttsr.repeatGap::20": {
		label: "20 条消息",
	},
	"ttsr.repeatGap::30": {
		label: "30 条消息",
	},
	"edit.fuzzyThreshold::0.85": {
		label: "0.85",
		description: "宽松",
	},
	"edit.fuzzyThreshold::0.90": {
		label: "0.90",
		description: "适中",
	},
	"edit.fuzzyThreshold::0.95": {
		label: "0.95",
		description: "默认",
	},
	"edit.fuzzyThreshold::0.98": {
		label: "0.98",
		description: "严格",
	},
	"read.defaultLimit::200": {
		label: "200 行",
	},
	"read.defaultLimit::300": {
		label: "300 行",
	},
	"read.defaultLimit::500": {
		label: "500 行",
	},
	"read.defaultLimit::1000": {
		label: "1000 行",
	},
	"read.defaultLimit::5000": {
		label: "5000 行",
	},
	"tools.approvalMode::always-ask": {
		label: "总是询问",
		description: "自动批准只读工具；写入和执行工具需要确认。",
	},
	"tools.approvalMode::always-ask-cached": {
		label: "询问并记住",
		description:
			"读取或写入文件前都会询问，并记住对该文件或其所在文件夹的答复（本次会话或所有会话）；执行工具仍需确认。",
	},
	"tools.approvalMode::write": {
		label: "写入",
		description: "自动批准只读和写入工具；bash、eval、browser、task 等执行工具需要确认。",
	},
	"tools.approvalMode::yolo": {
		label: "Yolo",
		description: "自动批准读取、写入和执行工具。用户策略仍可要求确认或阻止调用。",
	},
	"channels.reportPolicy::all": {
		label: "全部",
		description: "每条委派汇报都转发给用户",
	},
	"channels.reportPolicy::summary": {
		label: "摘要",
		description: "阶段完成或失败时转发一条合并摘要",
	},
	"channels.reportPolicy::silent": {
		label: "静默",
		description: "汇报只留在会话里，用户询问时才说",
	},
	"todo.remindersMax::1": {
		label: "1 次",
	},
	"todo.remindersMax::2": {
		label: "2 次",
	},
	"todo.remindersMax::3": {
		label: "3 次",
	},
	"todo.remindersMax::5": {
		label: "5 次",
	},
	"todo.eager::default": {
		label: "默认",
		description: "由模型决定；不自动创建待办列表",
	},
	"todo.eager::preferred": {
		label: "偏好",
		description: "在第一条消息时建议待办列表（提醒而非强制）",
	},
	"todo.eager::always": {
		label: "总是",
		description: "在第一条消息时强制创建完整待办列表",
	},
	"grep.contextBefore::0": {
		label: "0 行",
	},
	"grep.contextBefore::1": {
		label: "1 行",
	},
	"grep.contextBefore::2": {
		label: "2 行",
	},
	"grep.contextBefore::3": {
		label: "3 行",
	},
	"grep.contextBefore::5": {
		label: "5 行",
	},
	"grep.contextAfter::0": {
		label: "0 行",
	},
	"grep.contextAfter::1": {
		label: "1 行",
	},
	"grep.contextAfter::2": {
		label: "2 行",
	},
	"grep.contextAfter::3": {
		label: "3 行",
	},
	"grep.contextAfter::5": {
		label: "5 行",
	},
	"grep.contextAfter::10": {
		label: "10 行",
	},
	"images.urls.backends::imgur": {
		label: "Imgur",
		description: "上传需要 Imgur 访问令牌或客户端 ID。",
	},
	"images.urls.backends::imageshack": {
		label: "ImageShack",
		description: "该 API 需要付费订阅。",
	},
	"images.urls.backends::flickr": {
		label: "Flickr",
		description: "图床",
	},
	"images.urls.backends::chevereto": {
		label: "Chevereto",
		description: "自托管",
	},
	"images.urls.backends::vgyme": {
		label: "vgy.me",
		description: "图床",
	},
	"images.urls.backends::dropbox": {
		label: "Dropbox",
		description: "云盘",
	},
	"images.urls.backends::ftp": {
		label: "FTP / FTPS / SFTP",
		description: "文件传输",
	},
	"images.urls.backends::onedrive": {
		label: "OneDrive",
		description: "云盘",
	},
	"images.urls.backends::google-drive": {
		label: "Google Drive",
		description: "云盘",
	},
	"images.urls.backends::puush": {
		label: "兼容 puush 的端点",
		description: "公共服务已下线；需要自行提供替代端点。",
	},
	"images.urls.backends::box": {
		label: "Box",
		description: "云盘",
	},
	"images.urls.backends::amazon-s3": {
		label: "Amazon S3",
		description: "S3 兼容",
	},
	"images.urls.backends::google-cloud-storage": {
		label: "Google Cloud Storage",
		description: "对象存储",
	},
	"images.urls.backends::azure-storage": {
		label: "Azure Blob Storage",
		description: "对象存储",
	},
	"images.urls.backends::backblaze-b2": {
		label: "Backblaze B2",
		description: "可配置原生 B2 应用密钥或 S3 兼容访问密钥。",
	},
	"images.urls.backends::owncloud": {
		label: "ownCloud / Nextcloud",
		description: "WebDAV",
	},
	"images.urls.backends::mediafire": {
		label: "兼容 MediaFire 的端点",
		description: "公共 API 已弃用；需要自行提供替代端点。",
	},
	"images.urls.backends::sendspace": {
		label: "兼容 SendSpace 的端点",
		description: "公共发现 API 已弃用；需要自行提供替代端点。",
	},
	"images.urls.backends::localhostr": {
		label: "兼容 Hostr 的端点",
		description: "公共服务已停运；需要自行提供替代端点。",
	},
	"images.urls.backends::lambda": {
		label: "兼容 Lambda 的端点",
		description: "公共服务已停运；需要自行提供替代端点。",
	},
	"images.urls.backends::pomf": {
		label: "Pomf",
		description: "Pomf 图床",
	},
	"images.urls.backends::uguu": {
		label: "Uguu",
		description: "公开上传约三小时后过期。",
	},
	"images.urls.backends::seafile": {
		label: "Seafile",
		description: "云盘",
	},
	"images.urls.backends::s-ul": {
		label: "s-ul",
		description: "文件托管",
	},
	"images.urls.backends::lobfile": {
		label: "兼容 LobFile 的端点",
		description: "公共服务已停运；需要自行提供替代端点。",
	},
	"images.urls.backends::transfer-sh": {
		label: "兼容 transfer.sh 的端点",
		description: "已下线的公共端点被屏蔽；需要自建替代端点。",
	},
	"images.urls.backends::plik": {
		label: "Plik",
		description: "自托管",
	},
	"images.urls.backends::shared-folder": {
		label: "共享文件夹",
		description: "文件系统",
	},
	"images.urls.backends::catbox": {
		label: "Catbox",
		description: "匿名图床",
	},
	"images.urls.backends::litterbox": {
		label: "Litterbox",
		description: "上传内容为临时文件。",
	},
	"images.urls.backends::0x0": {
		label: "0x0.st",
		description: "公开上传在按文件大小决定的保留窗口后过期。",
	},
	"images.urls.backends::tmpfiles": {
		label: "tmpfiles.org",
		description: "公开上传为临时文件。",
	},
	"images.urls.backends::discord": {
		label: "Discord",
		description: "即时通讯",
	},
	"images.urls.backends::provider-files": {
		label: "模型服务商文件",
		description: "服务商文件引用只在 API 内有效，而非公开图片 URL。",
	},
	"images.urls.backends::direct": {
		label: "公开直链",
		description: "本地直链",
	},
	"images.urls.backends::cloudflared": {
		label: "Cloudflare 快速隧道",
		description: "隧道",
	},
	"images.urls.backends::ngrok": {
		label: "ngrok",
		description: "隧道",
	},
	"images.urls.backends::tailscale": {
		label: "Tailscale Funnel",
		description: "隧道",
	},
	"images.urls.backends::ssh": {
		label: "SSH 反向隧道",
		description: "隧道",
	},
	"images.urls.backends::command": {
		label: "上传命令",
		description: "外部命令",
	},
	"images.urls.backends::localhost-run": {
		label: "localhost.run",
		description: "隧道",
	},
	"images.urls.backends::pinggy": {
		label: "Pinggy",
		description: "隧道",
	},
	"images.urls.backends::devtunnel": {
		label: "Microsoft dev tunnel",
		description: "需要在本地登录 devtunnel CLI。",
	},
	"images.urls.backends::zrok": {
		label: "zrok",
		description: "需要启用本地 zrok 环境。",
	},
	"images.urls.backends::bore": {
		label: "bore",
		description: "隧道",
	},
	"images.urls.backends::named-cloudflared": {
		label: "命名 Cloudflare 隧道",
		description: "隧道",
	},
	"images.urls.backends::r2": {
		label: "Cloudflare R2",
		description: "S3 兼容",
	},
	"images.urls.backends::tigris": {
		label: "Tigris",
		description: "S3 兼容",
	},
	"images.urls.backends::minio": {
		label: "MinIO",
		description: "S3 兼容",
	},
	"images.urls.backends::garage": {
		label: "Garage",
		description: "S3 兼容",
	},
	"images.questionTimeoutMs::0": {
		label: "禁用",
	},
	"images.questionTimeoutMs::60000": {
		label: "1 分钟",
	},
	"images.questionTimeoutMs::120000": {
		label: "2 分钟",
	},
	"images.questionTimeoutMs::180000": {
		label: "3 分钟",
	},
	"images.questionTimeoutMs::300000": {
		label: "5 分钟",
	},
	"inspect_image.timeoutMs::0": {
		label: "禁用",
	},
	"inspect_image.timeoutMs::60000": {
		label: "1 分钟",
	},
	"inspect_image.timeoutMs::120000": {
		label: "2 分钟",
	},
	"inspect_image.timeoutMs::180000": {
		label: "3 分钟",
	},
	"inspect_image.timeoutMs::300000": {
		label: "5 分钟",
	},
	"browser.maxTabsPerOwner::0": {
		label: "不限制",
	},
	"browser.maxTabsPerOwner::4": {
		label: "4 个标签页",
	},
	"browser.maxTabsPerOwner::8": {
		label: "8 个标签页",
	},
	"browser.maxTabsPerOwner::16": {
		label: "16 个标签页",
	},
	"browser.idleCloseSec::0": {
		label: "从不",
	},
	"browser.idleCloseSec::900": {
		label: "15 分钟",
	},
	"browser.idleCloseSec::1800": {
		label: "30 分钟",
	},
	"browser.idleCloseSec::3600": {
		label: "1 小时",
	},
	"tools.speculativeExecution.maxInFlight::1": {
		label: "1 次操作",
	},
	"tools.speculativeExecution.maxInFlight::2": {
		label: "2 次操作",
	},
	"tools.speculativeExecution.maxInFlight::3": {
		label: "3 次操作",
	},
	"tools.speculativeExecution.maxInFlight::4": {
		label: "4 次操作",
	},
	"tools.maxTimeout::0": {
		label: "无限制",
	},
	"tools.maxTimeout::30": {
		label: "30 秒",
	},
	"tools.maxTimeout::60": {
		label: "60 秒",
	},
	"tools.maxTimeout::120": {
		label: "120 秒",
	},
	"tools.maxTimeout::300": {
		label: "5 分钟",
	},
	"tools.maxTimeout::600": {
		label: "10 分钟",
	},
	"irc.timeoutMs::0": {
		label: "禁用",
	},
	"irc.timeoutMs::30000": {
		label: "30 秒",
	},
	"irc.timeoutMs::60000": {
		label: "1 分钟",
	},
	"irc.timeoutMs::120000": {
		label: "2 分钟",
	},
	"irc.timeoutMs::300000": {
		label: "5 分钟",
	},
	"tools.xdevDocs::inline": {
		label: "所有设备",
		description: "内联每个已挂载设备的文档和模式。",
	},
	"tools.xdevDocs::builtins": {
		label: "仅内置",
		description: "内联内置文档；按需获取 MCP 和扩展文档。",
	},
	"tools.xdevDocs::catalog": {
		label: "仅目录",
		description: "列出每个设备；按需获取所有文档。",
	},
	"isolation.backend::auto": {
		label: "自动",
		description: "由 PAL 挑选可用的最佳后端",
	},
	"isolation.backend::apfs": {
		label: "APFS",
		description: "macOS clonefile reflink（APFS）",
	},
	"isolation.backend::btrfs": {
		label: "btrfs",
		description: "btrfs 子卷快照",
	},
	"isolation.backend::zfs": {
		label: "ZFS",
		description: "ZFS 快照 + 克隆",
	},
	"isolation.backend::reflink": {
		label: "Reflink",
		description: "Linux FICLONE 按文件 reflink",
	},
	"isolation.backend::overlayfs": {
		label: "Overlayfs",
		description: "Linux 内核 overlay（或 fuse-overlayfs 回退）",
	},
	"isolation.backend::projfs": {
		label: "ProjFS",
		description: "Windows 投影文件系统",
	},
	"isolation.backend::block-clone": {
		label: "块克隆",
		description: "Windows FSCTL_DUPLICATE_EXTENTS_TO_FILE（NTFS/ReFS）",
	},
	"isolation.backend::rcopy": {
		label: "递归复制",
		description: "有 git worktree 时优先使用，否则递归复制",
	},
	"worktree.onStart::off": {
		label: "关闭",
		description: "在当前检出中启动",
	},
	"worktree.onStart::ask": {
		label: "询问",
		description: "在会话启动时询问",
	},
	"worktree.onStart::create": {
		label: "创建",
		description: "总是在 `wt/*` 分支的新工作树中启动",
	},
	"worktree.onExit::keep": {
		label: "保留",
		description: "保留工作树不动",
	},
	"worktree.onExit::ask": {
		label: "询问",
		description: "退出时询问",
	},
	"worktree.onExit::remove": {
		label: "移除",
		description: "删除干净的工作树；存在未提交改动或新提交时先询问。被 gitignore 的文件（如 `.env`）也会一并删除",
	},
	"worktree.onExit::force": {
		label: "强制移除",
		description:
			"不经询问移除所有工作树，包括有未提交改动的工作树。未提交内容、被 gitignore 的文件（如 `.env`）和仅存在于分离 HEAD 的提交都会丢失；分支上的新提交会保留。",
	},
	"task.isolation.mode::none": {
		label: "无",
		description: "无隔离",
	},
	"task.isolation.mode::auto": {
		label: "自动",
		description: "让 PAL 选择最佳可用后端",
	},
	"task.isolation.mode::apfs": {
		label: "APFS",
		description: "macOS clonefile reflink（APFS）",
	},
	"task.isolation.mode::btrfs": {
		label: "btrfs",
		description: "btrfs 子卷快照",
	},
	"task.isolation.mode::zfs": {
		label: "ZFS",
		description: "ZFS 快照 + 克隆",
	},
	"task.isolation.mode::reflink": {
		label: "Reflink",
		description: "Linux FICLONE 逐文件 reflink",
	},
	"task.isolation.mode::overlayfs": {
		label: "Overlayfs",
		description: "Linux 内核 overlay（或 fuse-overlayfs 回退）",
	},
	"task.isolation.mode::projfs": {
		label: "ProjFS",
		description: "Windows 投影文件系统",
	},
	"task.isolation.mode::block-clone": {
		label: "块克隆",
		description: "Windows FSCTL_DUPLICATE_EXTENTS_TO_FILE（NTFS/ReFS）",
	},
	"task.isolation.mode::rcopy": {
		label: "递归复制",
		description: "可用时用 git worktree，否则递归复制",
	},
	"task.isolation.merge::patch": {
		label: "补丁",
		description: "合并 diff 并 git apply",
	},
	"task.isolation.merge::branch": {
		label: "分支",
		description: "每任务提交，使用 --no-ff 合并",
	},
	"task.isolation.commits::generic": {
		label: "通用",
		description: "静态提交消息",
	},
	"task.isolation.commits::ai": {
		label: "AI",
		description: "根据 diff 由 AI 生成提交消息",
	},
	"task.eager::default": {
		label: "默认",
		description: "由模型决定何时委派",
	},
	"task.eager::preferred": {
		label: "偏好",
		description: "在系统提示词中添加委派指导",
	},
	"task.eager::always": {
		label: "总是",
		description: "提示词指导加首轮委派提醒",
	},
	"task.maxConcurrency::0": {
		label: "无限制",
	},
	"task.maxConcurrency::1": {
		label: "1 个任务",
	},
	"task.maxConcurrency::2": {
		label: "2 个任务",
	},
	"task.maxConcurrency::4": {
		label: "4 个任务",
	},
	"task.maxConcurrency::8": {
		label: "8 个任务",
	},
	"task.maxConcurrency::16": {
		label: "16 个任务",
	},
	"task.maxConcurrency::32": {
		label: "32 个任务",
	},
	"task.maxConcurrency::64": {
		label: "64 个任务",
	},
	"task.maxRecursionDepth::-1": {
		label: "无限制",
	},
	"task.maxRecursionDepth::0": {
		label: "无",
	},
	"task.maxRecursionDepth::1": {
		label: "单层",
	},
	"task.maxRecursionDepth::2": {
		label: "双层",
	},
	"task.maxRecursionDepth::3": {
		label: "三层",
	},
	"task.maxRuntimeMs::0": {
		label: "无限制",
		description: "默认",
	},
	"task.maxRuntimeMs::300000": {
		label: "5 分钟",
	},
	"task.maxRuntimeMs::900000": {
		label: "15 分钟",
	},
	"task.maxRuntimeMs::1800000": {
		label: "30 分钟",
	},
	"task.maxRuntimeMs::3600000": {
		label: "1 小时",
	},
	"task.softRequestBudget::0": {
		label: "禁用",
	},
	"task.softRequestBudget::90": {
		label: "90 次请求",
	},
	"task.softRequestBudget::150": {
		label: "150 次请求",
	},
	"task.softRequestBudget::200": {
		label: "200 次请求",
		description: "默认",
	},
	"task.maxEffort::minimal": {
		label: "min",
		description: "极简推理（约 1k token）",
	},
	"task.maxEffort::low": {
		label: "low",
		description: "轻量推理（约 2k token）",
	},
	"task.maxEffort::medium": {
		label: "medium",
		description: "中等推理（约 8k token）",
	},
	"task.maxEffort::high": {
		label: "high",
		description: "深度推理（约 16k token）",
	},
	"task.maxEffort::xhigh": {
		label: "xhigh",
		description: "扩展推理（约 32k token）",
	},
	"task.maxEffort::max": {
		label: "max",
		description: "模型支持的最大推理",
	},
	"task.perCallModel::off": {
		label: "关闭",
		description: "拒绝 task 条目上的 `model`，以及 eval 的 agent()/workpool()",
	},
	"task.perCallModel::eval": {
		label: "仅 eval",
		description: "只接受 eval 的 agent() 与 workpool() 中的 `model`",
	},
	"task.perCallModel::on": {
		label: "开启",
		description: "接受 task 条目上的 `model`，以及 eval 的 agent()/workpool()",
	},
	"disassembler.maxOpen::2": {
		label: "2",
	},
	"disassembler.maxOpen::4": {
		label: "4",
	},
	"disassembler.maxOpen::8": {
		label: "8",
	},
	"disassembler.maxOpen::16": {
		label: "16",
	},
	"disassembler.idleCloseSec::0": {
		label: "从不",
	},
	"disassembler.idleCloseSec::300": {
		label: "5 分钟",
	},
	"disassembler.idleCloseSec::900": {
		label: "15 分钟",
	},
	"disassembler.idleCloseSec::1800": {
		label: "30 分钟",
	},
	"disassembler.idleCloseSec::3600": {
		label: "1 小时",
	},
	"tasks.todoClearDelay::0": {
		label: "立即",
	},
	"tasks.todoClearDelay::60": {
		label: "1 分钟",
		description: "默认",
	},
	"tasks.todoClearDelay::300": {
		label: "5 分钟",
	},
	"tasks.todoClearDelay::900": {
		label: "15 分钟",
	},
	"tasks.todoClearDelay::1800": {
		label: "30 分钟",
	},
	"tasks.todoClearDelay::3600": {
		label: "1 小时",
	},
	"tasks.todoClearDelay::-1": {
		label: "从不",
	},
	"providers.webSearchOrder::openai": {
		label: "OpenAI API",
	},
	"providers.webSearchOrder::openrouter": {
		label: "OpenRouter",
	},
	"providers.webSearchOrder::ollama": {
		label: "Ollama",
	},
	"providers.webSearchOrder::perplexity": {
		label: "Perplexity",
		description: "配置后使用认证；显式选择时回退到匿名搜索",
	},
	"providers.webSearchOrder::gemini": {
		label: "Gemini",
		description: "通过 Gemini 进行 Google 搜索接地（使用 google-gemini-cli 或 google-antigravity OAuth）",
	},
	"providers.webSearchOrder::anthropic": {
		label: "Anthropic",
		description: "Claude 的原生 web_search 工具（使用 Anthropic OAuth 或 ANTHROPIC_API_KEY）",
	},
	"computer.backgroundFallback::takeover": {
		label: "接管",
		description: "仅该次调用短暂把目标窗口提到前台，随后把焦点还给你的应用（macOS 上即使你还在打字）",
	},
	"computer.backgroundFallback::refuse": {
		label: "拒绝",
		description:
			"让该次调用失败；不做任何接管，同时拒绝 agent 自身的接管、置前、激活式打开、桌面输入与 macOS 菜单（右键菜单、弹出菜单与菜单按钮在打开时会占据键盘）",
	},
	"providers.webSearchOrder::deepseek": {
		label: "DeepSeek",
	},
	"providers.webSearchOrder::codex": {
		label: "OpenAI",
		description: "OpenAI 的原生 web_search（通过 /login openai-codex 使用 ChatGPT OAuth）",
	},
	"providers.webSearchOrder::xai": {
		label: "xAI",
		description:
			"通过 xAI Responses API 进行 Grok 网络搜索（通过 /login xai-oauth 使用 SuperGrok/X Premium+ OAuth，或 XAI_API_KEY）",
	},
	"providers.webSearchOrder::zai": {
		label: "Z.AI",
		description: "调用 Z.AI webSearchPrime MCP",
	},
	"providers.webSearchOrder::exa": {
		label: "Exa",
		description: "通过 /login exa 或 EXA_API_KEY 使用 API；通过 MCP 显式无密钥回退",
	},
	"providers.webSearchOrder::tinyfish": {
		label: "TinyFish",
		description: "需要 TINYFISH_API_KEY",
	},
	"providers.webSearchOrder::jina": {
		label: "Jina",
		description: "需要 JINA_API_KEY",
	},
	"providers.webSearchOrder::kagi": {
		label: "Kagi",
		description: "需要 KAGI_API_KEY 和 Kagi Search API 测试版访问权限",
	},
	"providers.webSearchOrder::tavily": {
		label: "Tavily",
		description: "需要 TAVILY_API_KEY",
	},
	"providers.webSearchOrder::firecrawl": {
		label: "Firecrawl",
		description: "设置 FIRECRAWL_API_KEY 时使用 Firecrawl API；否则回退到无密钥模式",
	},
	"providers.webSearchOrder::brave": {
		label: "Brave",
		description: "需要 BRAVE_API_KEY",
	},
	"providers.webSearchOrder::kimi": {
		label: "Kimi",
		description:
			"Kimi Code 搜索（需要 KIMI_SEARCH_API_KEY/MOONSHOT_SEARCH_API_KEY 或 /login kimi-code 获取 Kimi Code Console 密钥；不是 MOONSHOT_API_KEY）",
	},
	"providers.webSearchOrder::parallel": {
		label: "Parallel",
		description: "需要 PARALLEL_API_KEY",
	},
	"providers.webSearchOrder::synthetic": {
		label: "Synthetic",
		description: "需要 SYNTHETIC_API_KEY",
	},
	"providers.webSearchOrder::searxng": {
		label: "SearXNG",
		description: "需要 SEARXNG_ENDPOINT 或 searxng.endpoint",
	},
	"providers.webSearchOrder::startpage": {
		label: "Startpage",
		description: "无凭据抓取 Startpage（Google 支持）结果；可能遭遇机器人验证",
	},
	"providers.webSearchOrder::duckduckgo": {
		label: "DuckDuckGo",
		description: "无凭据尽力而为的回退；在数据中心/共享出口 IP 上可能遭遇机器人验证",
	},
	"providers.webSearchOrder::ecosia": {
		label: "Ecosia",
		description: "无凭据浏览器抓取 Ecosia（Google 支持）结果",
	},
	"providers.webSearchOrder::google": {
		label: "Google",
		description: "无凭据浏览器回退；较慢，可能遭遇机器人验证",
	},
	"providers.webSearchOrder::mojeek": {
		label: "Mojeek",
		description: "无凭据浏览器抓取 Mojeek 独立索引",
	},
	"providers.webSearchOrder::public": {
		label: "公共网络",
		description: "并行查询所有无凭据引擎并整合去重结果",
	},
	"providers.webSearchExclude::perplexity": {
		label: "Perplexity",
		description: "配置后使用认证；显式选择时回退到匿名搜索",
	},
	"providers.webSearchExclude::gemini": {
		label: "Gemini",
		description: "通过 Gemini 进行 Google 搜索接地（使用 google-gemini-cli 或 google-antigravity OAuth）",
	},
	"providers.webSearchExclude::anthropic": {
		label: "Anthropic",
		description: "Claude 的原生 web_search 工具（使用 Anthropic OAuth 或 ANTHROPIC_API_KEY）",
	},
	"providers.webSearchExclude::codex": {
		label: "OpenAI",
		description: "OpenAI 的原生 web_search（通过 /login openai-codex 使用 ChatGPT OAuth）",
	},
	"providers.webSearchExclude::xai": {
		label: "xAI",
		description:
			"通过 xAI Responses API 进行 Grok 网络搜索（通过 /login xai-oauth 使用 SuperGrok/X Premium+ OAuth，或 XAI_API_KEY）",
	},
	"providers.webSearchExclude::zai": {
		label: "Z.AI",
		description: "调用 Z.AI webSearchPrime MCP",
	},
	"providers.webSearchExclude::exa": {
		label: "Exa",
		description: "通过 /login exa 或 EXA_API_KEY 使用 API；通过 MCP 显式无密钥回退",
	},
	"providers.webSearchExclude::tinyfish": {
		label: "TinyFish",
		description: "需要 TINYFISH_API_KEY",
	},
	"providers.webSearchExclude::jina": {
		label: "Jina",
		description: "需要 JINA_API_KEY",
	},
	"providers.webSearchExclude::kagi": {
		label: "Kagi",
		description: "需要 KAGI_API_KEY 和 Kagi Search API 测试版访问权限",
	},
	"providers.webSearchExclude::tavily": {
		label: "Tavily",
		description: "需要 TAVILY_API_KEY",
	},
	"providers.webSearchExclude::firecrawl": {
		label: "Firecrawl",
		description: "设置 FIRECRAWL_API_KEY 时使用 Firecrawl API；否则回退到无密钥模式",
	},
	"providers.webSearchExclude::brave": {
		label: "Brave",
		description: "需要 BRAVE_API_KEY",
	},
	"providers.webSearchExclude::kimi": {
		label: "Kimi",
		description:
			"Kimi Code 搜索（需要 KIMI_SEARCH_API_KEY/MOONSHOT_SEARCH_API_KEY 或 /login kimi-code 获取 Kimi Code Console 密钥；不是 MOONSHOT_API_KEY）",
	},
	"providers.webSearchExclude::parallel": {
		label: "Parallel",
		description: "需要 PARALLEL_API_KEY",
	},
	"providers.webSearchExclude::synthetic": {
		label: "Synthetic",
		description: "需要 SYNTHETIC_API_KEY",
	},
	"providers.webSearchExclude::searxng": {
		label: "SearXNG",
		description: "需要 SEARXNG_ENDPOINT 或 searxng.endpoint",
	},
	"providers.webSearchExclude::startpage": {
		label: "Startpage",
		description: "无凭据抓取 Startpage（Google 支持）结果；可能遭遇机器人验证",
	},
	"providers.webSearchExclude::duckduckgo": {
		label: "DuckDuckGo",
		description: "无凭据尽力而为的回退；在数据中心/共享出口 IP 上可能遭遇机器人验证",
	},
	"providers.webSearchExclude::ecosia": {
		label: "Ecosia",
		description: "无凭据浏览器抓取 Ecosia（Google 支持）结果",
	},
	"providers.webSearchExclude::google": {
		label: "Google",
		description: "无凭据浏览器回退；较慢，可能遭遇机器人验证",
	},
	"providers.webSearchExclude::mojeek": {
		label: "Mojeek",
		description: "无凭据浏览器抓取 Mojeek 独立索引",
	},
	"providers.webSearchExclude::public": {
		label: "公共网络",
		description: "并行查询所有无凭据引擎并整合去重结果",
	},
	"providers.webSearchTimeoutSeconds::30": {
		label: "30 秒",
	},
	"providers.webSearchTimeoutSeconds::60": {
		label: "1 分钟",
	},
	"providers.webSearchTimeoutSeconds::120": {
		label: "2 分钟",
	},
	"providers.webSearchTimeoutSeconds::180": {
		label: "3 分钟",
	},
	"providers.webSearchTimeoutSeconds::300": {
		label: "5 分钟",
	},
	"providers.cacheWarming::off": {
		label: "关闭",
		description: "禁用缓存保温",
	},
	"providers.cacheWarming::streaming": {
		label: "流式期间",
		description: "长时间工具执行时保护昂贵的前缀；智能体稳定后停止",
	},
	"providers.cacheWarming::idle": {
		label: "空闲期间",
		description: "同时在运行间隙刷新 5 分钟条目，只要预期节省仍高于成本下限",
	},
	"providers.antigravityEndpoint::auto": {
		label: "Auto",
		description: "尝试生产端点，5xx/429 时故障转移到沙盒",
	},
	"providers.antigravityEndpoint::production": {
		label: "仅生产",
		description: "仅强制生产端点",
	},
	"providers.antigravityEndpoint::sandbox": {
		label: "仅沙盒",
		description: "仅强制沙盒端点",
	},
	"providers.imageOrder::deepinfra": {
		label: "DeepInfra",
		description: "需要 DEEPINFRA_API_KEY",
	},
	"providers.imageOrder::openai": {
		label: "OpenAI",
		description: "OPENAI_API_KEY（gpt-image 系列）或当前 GPT 模型；回退到已连接的 Codex 订阅",
	},
	"providers.imageOrder::openai-codex": {
		label: "OpenAI Codex（ChatGPT）",
		description: "使用已连接的 Codex / ChatGPT 订阅——无需 OPENAI_API_KEY",
	},
	"providers.imageOrder::antigravity": {
		label: "Antigravity",
		description: "需要 google-antigravity OAuth",
	},
	"providers.imageOrder::xai": {
		label: "xAI Grok Imagine",
		description: "需要 xAI Grok OAuth 或 XAI_API_KEY",
	},
	"providers.imageOrder::gemini": {
		label: "Gemini",
		description: "需要 GEMINI_API_KEY",
	},
	"providers.imageOrder::openrouter": {
		label: "OpenRouter",
		description: "需要 OPENROUTER_API_KEY",
	},
	"providers.fireworksTier::standard": {
		label: "标准",
		description: "默认提供路径（无 service_tier）",
	},
	"providers.fireworksTier::priority": {
		label: "Priority",
		description: "优先级提供路径：更高可靠性，按 token 计费更高",
	},
	"live.voice::aube": {
		label: "Aube",
	},
	"live.voice::bubbie": {
		label: "Bubbie",
	},
	"live.voice::haetsal": {
		label: "Haetsal",
	},
	"live.voice::hanul": {
		label: "Hanul",
	},
	"live.voice::himari": {
		label: "Himari",
	},
	"live.voice::leher": {
		label: "Leher",
	},
	"live.voice::marin": {
		label: "Marin",
	},
	"live.voice::miko": {
		label: "Miko",
	},
	"live.voice::neer": {
		label: "Neer",
	},
	"live.voice::porto": {
		label: "Porto",
	},
	"live.voice::rindo": {
		label: "Rindo",
	},
	"live.voice::rio": {
		label: "Rio",
	},
	"live.voice::rivage": {
		label: "Rivage",
	},
	"live.voice::selva": {
		label: "Selva",
	},
	"live.voice::sonna": {
		label: "Sonna",
	},
	"live.voice::tinta": {
		label: "Tinta",
	},
	"live.voice::viola": {
		label: "Viola",
	},
	"live.voice::arbor": {
		label: "Arbor",
	},
	"live.voice::breeze": {
		label: "Breeze",
	},
	"live.voice::cove": {
		label: "Cove",
	},
	"live.voice::ember": {
		label: "Ember",
	},
	"live.voice::juniper": {
		label: "Juniper",
	},
	"live.voice::maple": {
		label: "Maple",
	},
	"live.voice::sol": {
		label: "Sol",
	},
	"live.voice::spruce": {
		label: "Spruce",
	},
	"live.voice::vale": {
		label: "Vale",
	},
	"providers.tts::deepinfra": {
		label: "DeepInfra 语音",
		description: "需要 DEEPINFRA_API_KEY；MP3 或 WAV",
	},
	"providers.tts::auto": {
		label: "自动",
		description: "优先使用本地设备端 TTS；存在凭据时将 .mp3 输出路由到 xAI",
	},
	"providers.tts::local": {
		label: "本地",
		description: "设备端神经 TTS（Phonon 31M），输出为 WAV/PCM16",
	},
	"providers.tts::xai": {
		label: "xAI Grok Voice",
		description: "需要 xAI Grok OAuth 或 XAI_API_KEY；MP3 或 WAV",
	},
	"tts.localSpeed::0.8": { label: "0.8×" },
	"tts.localSpeed::0.9": { label: "0.9×" },
	"tts.localSpeed::1": { label: "1×（正常）" },
	"tts.localSpeed::1.1": { label: "1.1×" },
	"tts.localSpeed::1.2": { label: "1.2×" },
	"tts.localSpeed::1.3": { label: "1.3×" },
	"speech.speed::0.8": { label: "0.8×" },
	"speech.speed::0.9": { label: "0.9×" },
	"speech.speed::1": { label: "1×（正常）" },
	"speech.speed::1.1": { label: "1.1×" },
	"speech.speed::1.2": { label: "1.2×" },
	"speech.speed::1.3": { label: "1.3×" },
	"speech.mode::all": {
		label: "全部（消息 + 思考）",
	},
	"speech.mode::assistant": {
		label: "助手消息",
	},
	"speech.mode::yield": {
		label: "仅最终消息",
	},
	"providers.judgmentProvider::auto": {
		label: "自动",
		description: "已认证时使用 TypeSafe，否则使用 LLM 桥接（默认）",
	},
	"providers.judgmentProvider::typesafe": {
		label: "TypeSafe",
		description: "优先 TypeSafe；失败时按在线模型角色依次回退",
	},
	"providers.judgmentProvider::llm": {
		label: "LLM",
		description: "从不使用 TypeSafe；以关键词提示调用 tiny/smol 或本地模型",
	},
	"providers.tinyModel::lfm2.5-230m": {
		label: "LFM2.5 230M",
		description: "推荐的本地模型；最快的 LFM2.5 选项，缓存约 214 MB。",
	},
	"providers.tinyModel::lfm2.5-350m": {
		label: "LFM2.5 350M",
		description: "更大的 LFM2.5 选项，缓存约 292 MB；标题倾向更简短。",
	},
	"providers.tinyModel::falcon-h1-90m": {
		label: "Falcon H1 Tiny 90M",
		description: "最小的选项，缓存约 147 MB；在复杂提示上保真度较低。",
	},
	"providers.tinyModel::online": {
		label: "在线（TINY 角色，否则 @smol）",
		description:
			"在线标题生成：已分配时使用 TINY 模型角色（在 /models 中设置），否则使用在线回退（commit 角色，然后 @smol）。无本地下载或设备端推理。",
	},
	"providers.tinyModel::lfm2-350m": {
		label: "LFM2 350M",
		description: "推荐的本地模型；最佳速度/质量平衡，缓存约 212 MB。",
	},
	"providers.tinyModel::qwen3-0.6b": {
		label: "Qwen3 0.6B",
		description: "最稳健的本地选项；首次加载较慢，缓存约 500 MB。",
	},
	"providers.tinyModel::gemma-270m": {
		label: "Gemma 270M",
		description: "最小可行的本地选项；质量较低，缓存占用最低。",
	},
	"providers.tinyModel::qwen2.5-0.5b": {
		label: "Qwen2.5 0.5B",
		description: "均衡的本地回退；适中的质量和缓存占用。",
	},
	"providers.tinyModel::lfm2-700m": {
		label: "LFM2 700M",
		description: "最高质量的本地选项；比 LFM2 350M 更大更慢。",
	},
	"providers.tinyModelDevice::mlx": {
		label: "MLX",
		description: "通过 mlx-lm 使用 Apple 芯片 GPU（Python 子进程；macOS arm64）",
	},
	"providers.tinyModelDevice::default": {
		label: "默认",
		description: "仅 CPU 推理",
	},
	"providers.tinyModelDevice::gpu": {
		label: "GPU",
		description: "加速提供程序（WebGPU/Metal、CUDA 或 DirectML）",
	},
	"providers.tinyModelDevice::cpu": {
		label: "CPU",
		description: "仅 CPU 推理",
	},
	"providers.tinyModelDevice::metal": {
		label: "Metal",
		description: "Apple GPU 的 WebGPU 别名",
	},
	"providers.tinyModelDevice::webgpu": {
		label: "WebGPU",
		description: "WebGPU/Metal 后端",
	},
	"providers.tinyModelDevice::cuda": {
		label: "CUDA",
		description: "NVIDIA CUDA（Linux x64）",
	},
	"providers.tinyModelDevice::dml": {
		label: "DirectML",
		description: "DirectML 后端（Windows）",
	},
	"providers.tinyModelDevice::coreml": {
		label: "CoreML",
		description: "Apple CoreML（可选；可能加载失败）",
	},
	"providers.tinyModelDevice::auto": {
		label: "Auto",
		description: "让 ONNX Runtime 选择提供程序",
	},
	"providers.tinyModelDevice::wasm": {
		label: "WASM",
		description: "WebAssembly 后端",
	},
	"providers.tinyModelDevice::webnn": {
		label: "WebNN",
		description: "WebNN 后端",
	},
	"providers.tinyModelDevice::webnn-gpu": {
		label: "WebNN GPU",
		description: "WebNN GPU 设备",
	},
	"providers.tinyModelDevice::webnn-cpu": {
		label: "WebNN CPU",
		description: "WebNN CPU 设备",
	},
	"providers.tinyModelDevice::webnn-npu": {
		label: "WebNN NPU",
		description: "WebNN NPU 设备",
	},
	"providers.tinyModelDtype::default": {
		label: "默认",
		description: "每个模型自带的 dtype（当前为 q4）",
	},
	"providers.tinyModelDtype::q4": {
		label: "q4",
		description: "4 位权重；最小最快",
	},
	"providers.tinyModelDtype::q4f16": {
		label: "q4f16",
		description: "4 位权重 + fp16 激活",
	},
	"providers.tinyModelDtype::q8": {
		label: "q8",
		description: "8 位量化",
	},
	"providers.tinyModelDtype::fp16": {
		label: "fp16",
		description: "16 位浮点；保真度更高，体积更大",
	},
	"providers.tinyModelDtype::fp32": {
		label: "fp32",
		description: "全精度；最大最慢",
	},
	"providers.tinyModelDtype::int8": {
		label: "int8",
		description: "有符号 8 位整数",
	},
	"providers.tinyModelDtype::uint8": {
		label: "uint8",
		description: "无符号 8 位整数",
	},
	"providers.tinyModelDtype::bnb4": {
		label: "bnb4",
		description: "bitsandbytes 4 位",
	},
	"providers.tinyModelDtype::q2": {
		label: "q2",
		description: "2 位权重",
	},
	"providers.tinyModelDtype::q2f16": {
		label: "q2f16",
		description: "2 位权重 + fp16 激活",
	},
	"providers.tinyModelDtype::q1": {
		label: "q1",
		description: "1 位权重",
	},
	"providers.tinyModelDtype::q1f16": {
		label: "q1f16",
		description: "1 位权重 + fp16 激活",
	},
	"providers.tinyModelDtype::auto": {
		label: "Auto",
		description: "让 transformers.js 按设备选择",
	},
	"providers.memoryModel::online": {
		label: "在线（TINY 角色，否则 @smol）",
		description: "使用在线模型：设置时使用 /models 中的 TINY 角色，否则 @smol。无本地模型下载或设备端推理。",
	},
	"providers.memoryModel::qwen3-1.7b": {
		label: "Qwen3 1.7B",
		description: "本地推理已禁用：onnxruntime-node 无法运行此 ONNX 导出的 RotaryEmbedding 缓存更新。",
	},
	"providers.memoryModel::llama3.2:3b": {
		label: "Llama 3.2 3B",
		description: "本地记忆/分类任务的更大 Llama 3.2 选项；质量潜力更高，但磁盘/内存/延迟成本更高。",
	},
	"providers.memoryModel::gemma-3-1b": {
		label: "Gemma 3 1B",
		description: "最佳整合/去重；占用更轻，但提取时会泄漏闲聊内容。",
	},
	"providers.memoryModel::qwen2.5-1.5b": {
		label: "Qwen2.5 1.5B",
		description: "最佳提取粒度（原子事实）；整合较弱。",
	},
	"providers.memoryModel::lfm2-1.2b": {
		label: "LFM2 1.2B",
		description: "加载最快；稳健的全能选手，提取标签略嘈杂。",
	},
	"providers.autoThinkingModel::online": {
		label: "在线（TINY 角色，否则 @smol）",
		description: "在线分类提示词难度，使用 TINY 角色模型（在 /models 中设置）或 @smol；无本地下载或设备端推理。",
	},
	"providers.autoThinkingModel::qwen3-1.7b": {
		label: "Qwen3 1.7B",
		description: "本地推理已禁用：onnxruntime-node 无法运行此 ONNX 导出的 RotaryEmbedding 缓存更新。",
	},
	"providers.autoThinkingModel::llama3.2:3b": {
		label: "Llama 3.2 3B",
		description: "本地记忆/分类任务的更大 Llama 3.2 选项；质量潜力更高，但磁盘/内存/延迟成本更高。",
	},
	"providers.autoThinkingModel::gemma-3-1b": {
		label: "Gemma 3 1B",
		description: "最佳整合/去重；占用更轻，但提取时会泄漏闲聊内容。",
	},
	"providers.autoThinkingModel::qwen2.5-1.5b": {
		label: "Qwen2.5 1.5B",
		description: "最佳提取粒度（原子事实）；整合较弱。",
	},
	"providers.autoThinkingModel::lfm2-1.2b": {
		label: "LFM2 1.2B",
		description: "加载最快；稳健的全能选手，提取标签略嘈杂。",
	},
	"providers.autoThinkingMaxEffort::xhigh": {
		label: "xhigh",
		description: "分类器在 xhigh 停止（默认）",
	},
	"providers.autoThinkingMaxEffort::max": {
		label: "max",
		description: "分类器可在模型支持时解析为 max",
	},
	"features.unexpectedStopDetection::none": {
		label: "无",
		description: "已禁用",
	},
	"features.unexpectedStopDetection::mechanical": {
		label: "机械",
		description: "对没有可见助手消息的停止自动重试；不含工具调用（默认）",
	},
	"features.unexpectedStopDetection::smart": {
		label: "智能",
		description: "机械检测 + 小模型对纯文本停止的分类",
	},
	"mesh.inboundGear::closed": {
		label: "关闭",
		description: "不接受其他工作区的调用",
	},
	"mesh.inboundGear::repo-main-agents": {
		label: "仅默认主智能体",
		description: "只有默认工作区的主智能体可以呼入",
	},
	"mesh.inboundGear::repo-all": {
		label: "主智能体",
		description: "任何工作区的主智能体都可以呼入",
	},
	"mesh.inboundGear::cross-repo-except-default": {
		label: "跨仓（默认除外）",
		description: "其他仓库的任意智能体可以呼入，但默认工作区的子智能体除外",
	},
	"mesh.inboundGear::open": {
		label: "开放",
		description: "所有工作区都可以呼入，包括默认工作区的子智能体（默认）",
	},
	"mesh.outboundGear::closed": {
		label: "关闭",
		description: "不向其他工作区发起调用",
	},
	"mesh.outboundGear::repo-main-agents": {
		label: "仅默认主智能体",
		description: "可以调用默认工作区的主智能体",
	},
	"mesh.outboundGear::repo-all": {
		label: "主智能体",
		description: "可以调用任何工作区的主智能体",
	},
	"mesh.outboundGear::cross-repo-except-default": {
		label: "跨仓（默认除外）",
		description: "可以调用其他仓库的任意智能体，但默认工作区的子智能体除外",
	},
	"mesh.outboundGear::open": {
		label: "开放",
		description: "可以调用所有工作区，包括默认工作区的子智能体（默认）",
	},
	"providers.unexpectedStopModel::online": {
		label: "在线（TINY 角色，否则 @smol）",
		description: "使用在线模型：设置时使用 /models 中的 TINY 角色，否则 @smol。无本地模型下载或设备端推理。",
	},
	"providers.unexpectedStopModel::qwen3-1.7b": {
		label: "Qwen3 1.7B",
		description: "本地推理已禁用：onnxruntime-node 无法运行此 ONNX 导出的 RotaryEmbedding 缓存更新。",
	},
	"providers.unexpectedStopModel::llama3.2:3b": {
		label: "Llama 3.2 3B",
		description: "本地记忆/分类任务的更大 Llama 3.2 选项；质量潜力更高，但磁盘/内存/延迟成本更高。",
	},
	"providers.unexpectedStopModel::gemma-3-1b": {
		label: "Gemma 3 1B",
		description: "最佳整合/去重；占用更轻，但提取时会泄漏闲聊内容。",
	},
	"providers.unexpectedStopModel::qwen2.5-1.5b": {
		label: "Qwen2.5 1.5B",
		description: "最佳提取粒度（原子事实）；整合较弱。",
	},
	"providers.unexpectedStopModel::lfm2-1.2b": {
		label: "LFM2 1.2B",
		description: "加载最快；稳健的全能选手，提取标签略嘈杂。",
	},
	"providers.kimiApiFormat::auto": {
		label: "Auto",
		description: "使用模型服务端声明的协议",
	},
	"providers.kimiApiFormat::openai": {
		label: "OpenAI",
		description: "api.kimi.com",
	},
	"providers.kimiApiFormat::anthropic": {
		label: "Anthropic",
		description: "api.moonshot.ai",
	},
	"providers.openaiWebsockets::auto": {
		label: "Auto",
		description: "使用模型/服务商默认 WebSocket 行为",
	},
	"providers.openaiWebsockets::off": {
		label: "关闭",
		description: "禁用 OpenAI Codex 模型的 WebSocket",
	},
	"providers.openaiWebsockets::on": {
		label: "开启",
		description: "强制 OpenAI Codex 模型使用 WebSocket",
	},
	"providers.streamFirstEventTimeoutSeconds::-1": {
		label: "Auto",
		description: "使用服务商默认值和 PI_* 超时环境变量",
	},
	"providers.streamFirstEventTimeoutSeconds::0": {
		label: "关闭",
		description: "禁用首事件超时",
	},
	"providers.streamFirstEventTimeoutSeconds::300": {
		label: "5 分钟",
	},
	"providers.streamFirstEventTimeoutSeconds::600": {
		label: "10 分钟",
	},
	"providers.streamFirstEventTimeoutSeconds::1800": {
		label: "30 分钟",
	},
	"providers.cacheRetention::auto": {
		label: "自动",
		description: "使用服务商默认值——Anthropic 使用 5 分钟条目并由空闲保活刷新保持热度；PI_CACHE_RETENTION 仍然生效",
	},
	"providers.cacheRetention::short": {
		label: "短（5 分钟）",
		description: "最便宜的缓存写入；Anthropic 在空闲时通过有界的保活刷新保持条目热度",
	},
	"providers.cacheRetention::long": {
		label: "长（1 小时）",
		description: "服务商支持时使用 1 小时 TTL；写入更贵，不发送保活刷新请求",
	},
	"providers.cacheRetention::none": {
		label: "关闭",
		description: "禁用提示缓存和缓存亲和路由",
	},
	"providers.streamIdleTimeoutSeconds::-1": {
		label: "Auto",
		description: "使用服务商默认值和 PI_* 超时环境变量",
	},
	"providers.streamIdleTimeoutSeconds::0": {
		label: "关闭",
		description: "禁用空闲超时",
	},
	"providers.streamIdleTimeoutSeconds::300": {
		label: "5 分钟",
	},
	"providers.streamIdleTimeoutSeconds::600": {
		label: "10 分钟",
	},
	"providers.streamIdleTimeoutSeconds::1800": {
		label: "30 分钟",
	},
	"providers.openrouterVariant::default": {
		label: "默认",
		description: "无后缀；使用 OpenRouter 默认路由",
	},
	"providers.openrouterVariant::nitro": {
		label: ":nitro",
		description: "优先吞吐量 / 最低延迟",
	},
	"providers.openrouterVariant::floor": {
		label: ":floor",
		description: "优先最便宜可用服务商",
	},
	"providers.openrouterVariant::online": {
		label: ":online",
		description: "启用 OpenRouter 的网络搜索插件",
	},
	"providers.openrouterVariant::exacto": {
		label: ":exacto",
		description: "精选高质量服务商（仅针对特定模型定义）",
	},
	"providers.fetch::firecrawl": {
		label: "Firecrawl",
		description: "需要 FIRECRAWL_API_KEY",
	},
	"providers.fetch::auto": {
		label: "Auto",
		description: "优先级：native > trafilatura > lynx > parallel > jina",
	},
	"providers.fetch::native": {
		label: "原生",
		description: "进程内 HTML→Markdown 转换器（始终可用）",
	},
	"providers.fetch::trafilatura": {
		label: "Trafilatura",
		description: "通过 uv/pip 自动安装",
	},
	"providers.fetch::lynx": {
		label: "Lynx",
		description: "需要 lynx 系统包",
	},
	"providers.fetch::parallel": {
		label: "Parallel",
		description: "需要 PARALLEL_API_KEY",
	},
	"providers.fetch::jina": {
		label: "Jina",
		description: "使用 r.jina.ai 阅读器（JINA_API_KEY 可选）",
	},
	"claudeResets.autoRedeem::unset": {
		label: "未设置",
		description: "先检查实时资格，再在花掉第一次 Claude 重置前询问。没有提示界面时，只花掉 5 分钟内到期的重置。",
	},
	"claudeResets.autoRedeem::yes": {
		label: "是",
		description: "无需询问即可花掉符合条件的 Claude 重置。",
	},
	"claudeResets.autoRedeem::no": {
		label: "否",
		description: "不运行 Claude 重置自动兑换检查。",
	},
	"codexResets.autoRedeem::unset": {
		label: "未设置",
		description: "先检查资格，再在首次使用保存的重置前询问。",
	},
	"codexResets.autoRedeem::yes": {
		label: "是",
		description: "无需提示直接使用符合条件的保存重置。",
	},
	"codexResets.autoRedeem::no": {
		label: "否",
		description: "不运行保存重置的自动赎回检查。",
	},

	// Moved out of ZH_SETTING_TEXTS: the settings host resolves an option's
	// `path::value` text through ZH_OPTION_TEXTS only (config/settings-ui.ts), so
	// every `::` entry parked in the settings map was dead — it shipped English.
	// settings-zh.test.ts asserts the settings map holds no `::` keys.
	"session.timeInjectEvery::10": {
		label: "10 次",
		description: "频繁",
	},
	"session.timeInjectEvery::100": {
		label: "100 次",
	},
	"session.timeInjectEvery::200": {
		label: "200 次",
	},
	"session.timeInjectEvery::25": {
		label: "25 次",
	},
	"session.timeInjectEvery::50": {
		label: "50 次",
		description: "默认",
	},
	"session.trashRetentionDays::0": {
		label: "永久保留",
	},
	"session.trashRetentionDays::14": {
		label: "14 天",
	},
	"session.trashRetentionDays::30": {
		label: "30 天",
	},
	"session.trashRetentionDays::7": {
		label: "7 天",
	},
	"session.trashRetentionDays::90": {
		label: "90 天",
	},
	"session.worktreeScope::directory": {
		label: "仅此目录",
		description: "只显示为此目录保存的会话",
	},
	"session.worktreeScope::repo": {
		label: "仓库工作树",
		description: "同时包含同级工作树中的会话",
	},
	"tools.artifactMaxBytes::0": {
		label: "不限量",
		description: "保存完整输出",
	},
	"tools.artifactMaxBytes::1024": {
		label: "1 GB",
	},
	"tools.artifactMaxBytes::16": {
		label: "16 MB",
		description: "默认",
	},
	"tools.artifactMaxBytes::256": {
		label: "256 MB",
	},
	"tools.artifactMaxBytes::4": {
		label: "4 MB",
	},
	"tools.artifactMaxBytes::64": {
		label: "64 MB",
	},
	"find.enabled::auto": {
		label: "自动",
		description: "当 judge 角色解析为原生 TypeSafe jev 模型时启用",
	},
	"find.enabled::on": {
		label: "开启",
		description: "无论 judge 角色解析为哪种模型都始终启用",
	},
	"find.enabled::off": {
		label: "关闭",
		description: "禁用 find 工具",
	},
	"providers.webSearchExclude::deepseek": {
		label: "DeepSeek",
	},
	"providers.webSearchExclude::openai": {
		label: "OpenAI API",
	},
	"providers.webSearchExclude::openrouter": {
		label: "OpenRouter",
	},
	"providers.webSearchExclude::ollama": {
		label: "Ollama",
	},
	"providers.webSearchOrder::keenable": {
		label: "Keenable",
	},
	"providers.webSearchExclude::keenable": {
		label: "Keenable",
	},
	"tui.spinnerInterval::0": {
		label: "静态",
		description: "无动画",
	},
	"tui.spinnerInterval::80": {
		label: "80 毫秒",
		description: "12.5 帧/秒",
	},
	"tui.spinnerInterval::250": {
		label: "250 毫秒",
		description: "4 帧/秒",
	},
	"tui.spinnerInterval::1000": {
		label: "1 秒",
		description: "1 帧/秒",
	},
	"tui.maxFps::30": {
		label: "30 fps",
		description: "默认",
	},
	"tui.maxFps::15": {
		label: "15 fps",
	},
	"tui.maxFps::4": {
		label: "4 fps",
		description: "安静，适合多窗格",
	},
	"tui.maxFps::1": {
		label: "1 fps",
		description: "最低",
	},
	"tui.motion::full": {
		label: "完整",
		description: "所有动画按各自设置（默认）",
	},
	"tui.motion::reduced": {
		label: "减少",
		description: "加载动画 250 毫秒，无闪烁，无闪动/淡出",
	},
	"tui.motion::none": {
		label: "无",
		description: "静态加载动画与标题，无闪烁，无闪动/淡出",
	},
	"task.workerThreads::0": {
		label: "仅主线程",
	},
	"task.workerThreads::1": {
		label: "最多 1 个工作线程",
	},
	"task.workerThreads::2": {
		label: "最多 2 个工作线程",
	},
	"task.workerThreads::4": {
		label: "最多 4 个工作线程",
		description: "默认",
	},
	"task.workerThreads::8": {
		label: "最多 8 个工作线程",
	},
	"tools.profile::super-minimal": {
		label: "超级精简（4）",
		description: "read、write、edit、bash",
	},
	"tools.profile::minimal": {
		label: "精简（5）",
		description: "超级精简 + web_search",
	},
	"tools.profile::standard": {
		label: "标准（12）",
		description: "精简 + glob、grep、find、task、wait、todo、ask",
	},
	"tools.profile::full": {
		label: "完整",
		description: "所有已启用的内置工具（当前默认）",
	},
	"mcp.precedence::native": {
		label: "原生优先",
		description: "保留原生工具，并将同能力的 MCP 服务器标记为被压制。",
	},
	"mcp.precedence::mcp": {
		label: "MCP 优先",
		description: "挂载 MCP 服务器并抑制重叠的原生工具。",
	},
	"mcp.precedence::ask": {
		label: "询问",
		description: "挂载 MCP 服务器前通过现有审批路径询问。",
	},
	"providers.webSearchOrder::sofya": {
		label: "Sofya",
	},
	"providers.webSearchOrder::hackernews": {
		label: "Hacker News",
	},
	"providers.webSearchExclude::sofya": {
		label: "Sofya",
	},
	"providers.webSearchExclude::hackernews": {
		label: "Hacker News",
	},
	"codexResets.autoRedeem5h::unset": {
		label: "未设置",
		description: "花费前先询问；没有提示绝不花费。",
	},
	"codexResets.autoRedeem5h::yes": {
		label: "是",
		description: "无需询问直接花费符合条件的已保存重置。",
	},
	"codexResets.autoRedeem5h::no": {
		label: "否",
		description: "此窗口绝不花费已保存的重置。",
	},
	"codexResets.autoRedeemWeekly::unset": {
		label: "未设置",
		description: "花费前先询问；没有提示绝不花费。",
	},
	"codexResets.autoRedeemWeekly::yes": {
		label: "是",
		description: "无需询问直接花费符合条件的已保存重置。",
	},
	"codexResets.autoRedeemWeekly::no": {
		label: "否",
		description: "此窗口绝不花费已保存的重置。",
	},
	"claudeResets.autoRedeem5h::unset": {
		label: "未设置",
		description: "花费前先询问；没有提示绝不花费。",
	},
	"claudeResets.autoRedeem5h::yes": {
		label: "是",
		description: "无需询问直接花费符合条件的已保存重置。",
	},
	"claudeResets.autoRedeem5h::no": {
		label: "否",
		description: "此窗口绝不花费已保存的重置。",
	},
	"claudeResets.autoRedeemWeekly::unset": {
		label: "未设置",
		description: "花费前先询问；没有提示绝不花费。",
	},
	"claudeResets.autoRedeemWeekly::yes": {
		label: "是",
		description: "无需询问直接花费符合条件的已保存重置。",
	},
	"claudeResets.autoRedeemWeekly::no": {
		label: "否",
		description: "此窗口绝不花费已保存的重置。",
	},
	"claudeResets.autoRedeemFable::unset": {
		label: "未设置",
		description: "花费前先询问；没有提示绝不花费。",
	},
	"claudeResets.autoRedeemFable::yes": {
		label: "是",
		description: "无需询问直接花费符合条件的已保存重置。",
	},
	"claudeResets.autoRedeemFable::no": {
		label: "否",
		description: "此窗口绝不花费已保存的重置。",
	},
	"prewalk.auto::escalate": {
		label: "升级",
		description:
			"类似“开启”，但先在 Prewalk 规划模型（prewalk.from）上规划：有把握的前置任务会在设置前移到该模型并从它交接；下一个任务从本任务开始的位置开始。规划模型已激活时等同于“开启”，只是 '@initial' 没有可交回的位置",
	},
	"providers.cacheWarmingStrategy::auto": {
		label: "自动",
		description: "刷新花费仍低于更便宜的买断成本时继续刷新，然后压缩大提示或让缓存项过期",
	},
	"providers.cacheWarmingStrategy::keepalive": {
		label: "保持存活",
		description: "从不压缩；持续刷新直到不再划算",
	},
	"providers.cacheWarmingStrategy::compact": {
		label: "压缩",
		description: "提示达到桥接压缩阈值后，在第一次决策时压缩",
	},
	"providers.cacheWarmingCompactPercent::40": { label: "40%" },
	"providers.cacheWarmingCompactPercent::50": { label: "50%" },
	"providers.cacheWarmingCompactPercent::60": { label: "60%" },
	"providers.cacheWarmingCompactPercent::70": { label: "70%" },
	"providers.cacheWarmingCompactPercent::80": { label: "80%" },
	"providers.cacheWarmingCompactTokens::50000": { label: "5 万令牌" },
	"providers.cacheWarmingCompactTokens::100000": { label: "10 万令牌" },
	"providers.cacheWarmingCompactTokens::150000": { label: "15 万令牌" },
	"providers.cacheWarmingCompactTokens::200000": { label: "20 万令牌" },
	"providers.cacheWarmingCompactTokens::300000": { label: "30 万令牌" },
	"computer.takeover::fallback": {
		label: "回退",
		description:
			"优先后台；后台路径不可用的调用会短暂把目标窗口带到前台，然后把焦点还给你的应用（macOS 即使你继续输入也会归还）。智能体也可在单次调用中请求接管",
	},
	"computer.takeover::foreground": {
		label: "前台",
		description: "由 omp 而非智能体决定：对已在你前方的窗口，以及后台路径不可用的调用，接管输入；其他情况留在后台",
	},
	"computer.takeover::always": {
		label: "总是",
		description:
			"由 omp 而非智能体决定：每次窗口和元素输入调用都接管，为该调用把目标带到前台，然后把焦点还给你的应用",
	},
	"computer.takeover::refuse": {
		label: "拒绝",
		description:
			"从不接管：后台路径不可用的调用会失败，智能体发起的接管、raise、激活式打开、桌面输入和 macOS 菜单（上下文菜单、弹出菜单和菜单按钮；打开时会占用键盘）也会被拒绝",
	},
	"tools.commandDocs::inline": {
		label: "所有命令",
		description: "每个挂载命令的帮助都内联。",
	},
	"tools.commandDocs::builtins": {
		label: "仅内置",
		description: "内置帮助内联；MCP 和扩展帮助按需获取。",
	},
	"tools.commandDocs::catalog": {
		label: "仅目录",
		description: "列出所有命令；按需运行 `--help`。",
	},
	"disassembler.backend::binja": {
		label: "Binary Ninja",
		description:
			"通过其无头 Python API 使用 Binary Ninja（需要支持无头的许可证）；自动模式绝不选择它；找不到安装时禁用分析",
	},
	"share.store::blob": {
		label: "加密 Blob",
		description: "上传到分享服务器（无需 GitHub 账号；避开 gist API 速率限制）",
	},
	"share.store::gist": {
		label: "GitHub Gist",
		description: "推送到秘密 gist（需要已认证的 gh），失败时回退到分享服务器",
	},
	"providers.fetch::local": {
		label: "本地",
		description: "进程内读取引擎（始终可用）",
	},
	"display.toolActivity::detailed": {
		label: "详细",
		description: "完整的工具卡片，含参数与输出预览",
	},
	"display.toolActivity::concise": {
		label: "简洁",
		description: "每次调用一行：时间、状态、工具与意图；不显示参数或输出",
	},
	"display.toolActivity::hidden": {
		label: "隐藏",
		description: "从转录中隐藏工具调用与结果",
	},
	"display.tspToolCards::grouped": {
		label: "折叠分组",
		description: "折叠中间步骤，保留当前操作及已报告的改动。",
	},
	"display.tspToolCards::full": {
		label: "完整卡片",
		description: "在对话中逐条显示工具卡片。",
	},
	"tier.devin::none": {
		label: "无",
		description: "标准通道",
	},
	"tier.devin::priority": {
		label: "Priority",
		description: "模型支持时使用快速通道（`-fast`/`-priority`/`-lightning`）",
	},
	"compaction.handoffTimeoutSeconds::0": {
		label: "关闭",
		description: "无时间限制",
	},
	"compaction.handoffTimeoutSeconds::300": {
		label: "5 分钟",
	},
	"compaction.handoffTimeoutSeconds::600": {
		label: "10 分钟",
	},
	"compaction.handoffTimeoutSeconds::1800": {
		label: "30 分钟",
	},
	"wait.idleTimeout::ladder": {
		label: "阶梯",
		description: "默认；先 5 秒，背靠背等待时 4 分钟",
	},
	"wait.idleTimeout::1m": { label: "1 分钟" },
	"wait.idleTimeout::5m": { label: "5 分钟" },
	"wait.idleTimeout::15m": { label: "15 分钟" },
	"wait.idleTimeout::30m": { label: "30 分钟" },
	"wait.idleTimeout::1h": { label: "1 小时" },
	"wait.idleTimeout::none": {
		label: "无",
		description: "一直阻塞，直到任务或服务结束或收到消息",
	},
	"tui.hyperlinks::off": { label: "关闭", description: "不生成 OSC 8 超链接，路径与 URL 保持纯文本" },
	"tui.hyperlinks::auto": { label: "自动", description: "终端支持 OSC 8 时启用（默认）" },
	"tui.hyperlinks::always": { label: "始终", description: "无条件生成超链接" },
	"terminal.imageMode::auto": { label: "自动", description: "检测终端是否支持 Kitty 图片协议" },
	"terminal.imageMode::on": { label: "开启", description: "始终解码并绘制 Kitty 图片" },
	"terminal.imageMode::off": { label: "关闭", description: "从不绘制；APC 只剥离不解码" },
	"steeringMode::all": { label: "全部", description: "智能体工作时一次性处理队列中的全部引导消息" },
	"steeringMode::one-at-a-time": { label: "逐条", description: "每次只处理一条引导消息" },
	"followUpMode::all": { label: "全部", description: "回合结束后一次性处理全部后续消息" },
	"followUpMode::one-at-a-time": { label: "逐条", description: "回合结束后逐条处理后续消息" },
	"interruptMode::immediate": { label: "立即", description: "引导消息立即打断正在执行的工具" },
	"interruptMode::wait": { label: "等待", description: "等当前工具执行完再处理引导消息" },
	"doubleEscapeAction::rewind": { label: "回溯选择器", description: "打开转录回溯选择器" },
	"doubleEscapeAction::tree": { label: "会话树", description: "打开会话树" },
	"doubleEscapeAction::none": { label: "无操作", description: "连续按两次 Esc 不执行任何操作" },
	"treeFilterMode::default": { label: "默认", description: "打开会话树时使用默认过滤" },
	"treeFilterMode::no-tools": { label: "无工具", description: "不显示工具调用与结果" },
	"treeFilterMode::user-only": { label: "仅用户", description: "只显示用户消息节点" },
	"treeFilterMode::labeled-only": { label: "仅已标记", description: "只显示带标记的消息" },
	"treeFilterMode::all": { label: "全部", description: "不做过滤" },
	"completion.notify::on": { label: "开启", description: "回合完成时发出通知" },
	"completion.notify::off": { label: "关闭", description: "不发送完成通知" },
	"error.notify::on": { label: "开启", description: "智能体因错误停止时发出通知" },
	"error.notify::off": { label: "关闭", description: "不发送错误通知" },
	"ask.notify::on": { label: "开启", description: "ask 工具等待输入时发出通知" },
	"ask.notify::off": { label: "关闭", description: "不发送 ask 通知" },
	"pty.notify::on": { label: "开启", description: "交互控制台（bash `pty`）等待你操作时发出通知" },
	"pty.notify::off": { label: "关闭", description: "不发送控制台通知" },
	"advisor.syncBacklog::off": { label: "关闭", description: "不等待顾问追赶积压" },
	"advisor.syncBacklog::1": { label: "1 条", description: "积压低于 1 条时继续，最多等待 30 秒" },
	"advisor.syncBacklog::3": { label: "3 条", description: "积压低于 3 条时继续，最多等待 30 秒" },
	"advisor.syncBacklog::5": { label: "5 条", description: "积压低于 5 条时继续，最多等待 30 秒" },
	"advisor.syncBacklog::strict": { label: "严格", description: "等待所有已排期审查完成，不设时间上限" },
	"ttsr.contextMode::discard": { label: "丢弃", description: "TTSR 触发时丢弃已产生的部分输出" },
	"ttsr.contextMode::keep": { label: "保留", description: "保留已产生的部分输出" },
	"ttsr.repeatMode::once": { label: "仅一次", description: "每条规则每个会话只触发一次" },
	"ttsr.repeatMode::after-gap": { label: "间隔后重复", description: "消息间隔后规则可再次触发" },
	"edit.mode::apply_patch": {
		label: "应用补丁",
		description: "`apply_patch`：OpenAI 风格的 `*** Begin Patch` 整文件补丁",
	},
	"edit.mode::hashline": { label: "行哈希替换", description: "`hashline`：按行号与内容哈希锚定改动（默认）" },
	"edit.mode::patch": { label: "diff 补丁", description: "`patch`：标准 unified diff" },
	"edit.mode::replace": { label: "整段替换", description: "`replace`：旧的整段文本替换为新的" },
	"edit.mode::sloppy": { label: "宽松替换", description: "`sloppy`：容忍空白与缩进差异的整段替换" },
	"edit.mode::magic": { label: "magic 描述式", description: "由快速模型把描述性改动写成补丁" },
	"edit.mode::none": { label: "关闭", description: "移除 edit 工具，仅保留 bash" },
	"bash.direnv::auto": { label: "自动", description: "存在 `.envrc` 时加载 direnv 环境" },
	"bash.direnv::off": { label: "关闭", description: "不加载 direnv 环境" },
	"shellMinimizer.sourceOutlineLevel::default": { label: "默认", description: "常规源码大纲" },
	"shellMinimizer.sourceOutlineLevel::aggressive": {
		label: "激进",
		description: "`aggressive`：更激进地压缩源码大纲，只保留签名与关键结构",
	},
	"python.kernelMode::session": { label: "会话内复用", description: "多次 eval 共用一个 IPython 内核，变量保留" },
	"python.kernelMode::per-call": { label: "每次新建", description: "每次 eval 都启动新的内核" },
	"spelling.autocomplete::apple": { label: "Apple 词典", description: "macOS 系统词典补全（仅 macOS）" },
};

/**
 * Choice text for an `enum` setting, in its `values` order. `enum` settings
 * declare values but no `ui.options`, so this table is their only vocabulary:
 * without it the row's label is Chinese while its value and menu stay raw
 * tokens. A value with no entry keeps its token, and a list with no entries at
 * all stays `undefined` so the host leaves the raw tokens in place.
 */
export function localizeEnumOptions(path: string, values: readonly string[]): SubmenuOption[] | undefined {
	const texts = values.map(value => ZH_OPTION_TEXTS[`${path}::${value}`]);
	if (!texts.some(text => text !== undefined)) return undefined;
	return values.map((value, index) => {
		const text = texts[index];
		return text
			? { value, label: text.label, ...(text.description === undefined ? {} : { description: text.description }) }
			: { value, label: value };
	});
}

/**
 * Apply the zh overlay to one schema ui block: label, description, group
 * heading, and submenu option texts. Missing keys fall back to the English
 * schema text, so partial coverage stays safe.
 */
export function localizeSettingUi(path: string, ui: AnyUiMetadata): AnyUiMetadata {
	const texts = ZH_SETTING_TEXTS[path as SettingPath];
	const options =
		ui.options === undefined || ui.options === "runtime"
			? ui.options
			: ui.options.map(option => {
					const optionTexts = ZH_OPTION_TEXTS[`${path}::${option.value}`];
					return optionTexts
						? { ...option, label: optionTexts.label, description: optionTexts.description }
						: option;
				});
	return {
		...ui,
		label: texts?.label ?? ui.label,
		description: texts?.description ?? ui.description,
		group: ui.group ? (ZH_GROUP_LABELS[ui.group] ?? ui.group) : ui.group,
		options,
	};
}
