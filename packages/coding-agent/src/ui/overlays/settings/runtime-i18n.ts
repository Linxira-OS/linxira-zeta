/** Chinese copy for host-supplied runtime settings pages (IM + 2FA). */
import { currentLanguage } from "../../../i18n";

const EXACT: Readonly<Record<string, string>> = {
	Runtime: "运行时",
	Verification: "验证",
	"Recovery codes": "恢复码",
	"Shown once": "仅显示一次",
	Done: "完成",
	"Bot instance": "机器人实例",
	Profile: "配置",
	Binding: "绑定",
	"Binding details": "绑定详情",
	"New binding": "新建绑定",
	Conversation: "会话",
	"Instance ID": "实例 ID",
	"Display name": "显示名称",
	Note: "备注",
	Enabled: "启用",
	"Agent Profile": "Agent 配置",
	"Allowed chat IDs": "允许的聊天 ID",
	"Agent Profile ID": "Agent 配置 ID",
	"Model provider/model": "模型提供方/模型",
	"Persona source": "人设来源",
	"Persona file": "人设文件",
	"Persona text": "人设文本",
	"Execution target": "执行目标",
	"Instance metadata only. Platform credentials are never read or shown here.":
		"仅显示实例元数据，平台凭据不会在此读取或展示。",
	"Immutable after creation": "创建后不可修改",
	"Shown in bindings and the runtime list": "显示在绑定和运行时列表中",
	"Optional operator note": "可选的运维备注",
	"Profile that answers for this instance": "为该实例应答的配置",
	"Comma separated; empty allows nobody": "逗号分隔；留空表示不允许任何人",
	"Blank inherits the conversation model": "留空则继承会话模型",
	"Where this profile reads its persona from": "该配置从哪里读取人设",
	"Path to the persona file": "人设文件路径",
	"The persona instructions": "人设指令",
	"Set in the serve gateway; the target decides where this profile works":
		"在 serve 网关中设置；目标决定该配置在哪里工作",
	Workspace: "工作区",
	File: "文件",
	"Inline text": "内联文本",
	"Conversation ID": "会话 ID",
	Target: "目标",
	Attachment: "附件",
	Availability: "可用性",
	Entrances: "入口",
	Attached: "已连接",
	"Not attached": "未连接",
	Available: "可用",
	Unavailable: "不可用",
	Authenticator: "认证器",
	"Enrollment state of this host's second factor": "本机双重认证的注册状态",
	"Remote write policy": "远程写入策略",
	"Whether remote writes require a fresh code": "远程写入是否需要新的验证码",
	"Pending enrollment": "待确认注册",
	"A secret is waiting to be confirmed; it expires on its own": "密钥等待确认；会自动过期",
	Enrolled: "已注册",
	"Not enrolled": "未注册",
	Required: "必需",
	Optional: "可选",
	"Awaiting confirmation": "等待确认",
	None: "无",
	"Each code works once": "每个恢复码只能使用一次",
	"Enrolled at": "注册时间",
	Code: "验证码",
	"6-digit authenticator code or a current recovery code": "6 位认证器验证码或当前恢复码",
	"6-digit authenticator code": "6 位认证器验证码",
	"Enter a code first": "请先输入验证码",
	"Expected provider/model": "需要 provider/model 格式",
	"A native conversation owned by the serve runtime. This page is read-only.":
		"由 serve 运行时拥有的原生会话。此页面只读。",
	Back: "返回",
	"Refresh instance": "刷新实例",
	"Refresh profile": "刷新配置",
	Refresh: "刷新",
	"No choices available": "没有可选项",
	"None available": "没有可用项",
};

const PATTERNS: readonly (readonly [RegExp, string])[] = [
	[/^Agent Profile (.+)\. Changes save to the serve runtime\.$/, "Agent 配置 $1。更改会保存到 serve 运行时。"],
	[/^Conversation unavailable: (.+)$/, "会话不可用：$1"],
	[/^Instance (.+) was removed; refresh the IM page\.$/, "实例 $1 已被移除；请刷新 IM 页面。"],
	[/^Agent Profile (.+) was removed; refresh the IM page\.$/, "Agent 配置 $1 已被移除；请刷新 IM 页面。"],
	[/^Binding (.+) was removed; refresh the IM page\.$/, "绑定 $1 已被移除；请刷新 IM 页面。"],
	[/^Conversation (.+) is no longer available$/, "会话 $1 已不可用"],
	[/^Recovery code (\d+)$/, "恢复码 $1"],
];

const WORDS: readonly (readonly [RegExp, string])[] = [
	[/\bAgent Profile\b/g, "Agent 配置"],
	[/\bnot attached\b/g, "未连接"],
	[/\battached\b/g, "已连接"],
	[/\bunavailable\b/g, "不可用"],
	[/\bavailable\b/g, "可用"],
	[/\bdisabled\b/g, "停用"],
	[/\benabled\b/g, "启用"],
	[/\bneeds review\b/g, "待复核"],
	[/\bunresolved\b/g, "未解决"],
	[/\bentrances\b/g, "入口"],
	[/\bprofile\b/g, "配置"],
	[/\bstopped\b/g, "已停止"],
	[/\brunning\b/g, "运行中"],
];

/** Translate one runtime-page string; unknown dynamic text passes through unchanged. */
export function runtimeZh(text: string): string {
	const exact = EXACT[text];
	if (exact !== undefined) return exact;
	for (const [pattern, value] of PATTERNS) {
		if (pattern.test(text)) return text.replace(pattern, value);
	}
	let out = text;
	for (const [pattern, value] of WORDS) out = out.replace(pattern, value);
	return out;
}

/** The render-time accessor used by the pages. */
export function runtimeText(text: string): string {
	return currentLanguage() === "zh" ? runtimeZh(text) : text;
}
