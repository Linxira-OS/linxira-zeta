/** The settings window's pages: label and lead sentence per settings tab. */
import { currentLanguage } from "../../../i18n";
import { ZH_TAB_LABELS } from "../../../config/settings-zh";
import type { SettingTab } from "../../../config/settings-defs";

/** A settings page's title and the sentence under it. */
export interface SettingsPage {
	readonly label: string;
	readonly lead: string;
}

/** English source pages; `settingsPage` overlays the zh catalogue. */
const EN_PAGES: Readonly<Record<SettingTab, SettingsPage>> = {
	appearance: { label: "Appearance", lead: "Theme, composer, status line and how the transcript renders." },
	model: { label: "Model", lead: "Thinking, sampling, the system prompt, retries and the helper models." },
	interaction: { label: "Interaction", lead: "Input, approvals, notifications, speech and what happens at startup." },
	context: { label: "Context", lead: "What the model sees, and when and how the conversation compacts." },
	memory: { label: "Memory", lead: "What zetacode remembers across sessions and where it keeps it." },
	files: { label: "Files", lead: "How files are read, summarized and edited, and the language servers." },
	shell: { label: "Shell", lead: "The bash tool and the eval runtimes." },
	tools: { label: "Tools", lead: "Which tools the model has, their limits and the external integrations." },
	tasks: { label: "Tasks", lead: "Modes, subagents, isolation and custom commands." },
	providers: { label: "Providers", lead: "Services, provider protocols, timeouts and privacy." },
};

const ZH_LEADS: Readonly<Record<SettingTab, string>> = {
	appearance: "主题、输入编辑器、状态栏以及对话的渲染方式。",
	model: "思考、采样、系统提示词、重试与辅助模型。",
	interaction: "输入、审批、通知、语音以及启动时的行为。",
	context: "模型能看到什么，以及对话何时、如何压缩。",
	memory: "zetacode 跨会话记住什么，以及保存在哪里。",
	files: "文件如何读取、总结、编辑，以及语言服务器。",
	shell: "Shell 命令工具与 eval 运行时。",
	tools: "模型可用的工具、限制与外部集成。",
	tasks: "模式、子代理、隔离与自定义命令。",
	providers: "服务商、协议、超时与隐私。",
};

/** The page label/lead in the active language. */
export function settingsPage(tab: SettingTab): SettingsPage {
	if (currentLanguage() !== "zh") return EN_PAGES[tab];
	return { label: ZH_TAB_LABELS[tab], lead: ZH_LEADS[tab] };
}

/** The installed-plugins page label. */
export function settingsInstalledPage(): string {
	return currentLanguage() === "zh" ? "已安装" : "Installed";
}
