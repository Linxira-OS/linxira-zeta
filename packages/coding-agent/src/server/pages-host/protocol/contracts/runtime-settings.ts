import { GUI_SETTING_KEYS, type GuiSettingsSnapshot } from "./gui-settings.js";
import type { SessionId } from "./ids.js";

/** Runtime settings intentionally exposed to the Pages Bridge. */
export const PAGES_RUNTIME_SETTING_KEYS = [
	...GUI_SETTING_KEYS,
	"modelRoles.judge",
	"claudeResets.autoRedeem",
	"claudeResets.minBlockedMinutes",
	"claudeResets.keepCredits",
	"claudeResets.salvageHorizonHours",
	"mcp.startupTimeoutMs",
	"ttsr.judge",
	"edit.autoRepair.enabled",
	"features.unexpectedStopDetection",
	"providers.unexpectedStopModel",
	"extendedContext",
	"compaction.asyncEnabled",
	"compaction.methodOrder",
	"providers.openai-codex.codeMode",
	"plan.autosave",
	"plan.autosaveDir",
	"retry.waitForUsageReset",
	"compaction.experimentalContextManagement",
	"task.enableEffort",
	"task.maxEffort",
	"task.agentServiceTierOverrides",
	"providers.autoThinkingMaxEffort",
	"providers.judgmentProvider",
	"images.describeForTextModels",
	"images.questionTimeoutMs",
	"tools.speculativeExecution.enabled",
] as const;

export type PagesRuntimeSettingKey = (typeof PAGES_RUNTIME_SETTING_KEYS)[number];

export const PAGES_RUNTIME_UNEXPECTED_STOP_MODES = ["none", "mechanical", "smart"] as const;
export type PagesRuntimeUnexpectedStopMode = (typeof PAGES_RUNTIME_UNEXPECTED_STOP_MODES)[number];

export const PAGES_RUNTIME_UNEXPECTED_STOP_MODELS = [
	"online",
	"qwen3-1.7b",
	"llama3.2:3b",
	"gemma-3-1b",
	"qwen2.5-1.5b",
	"lfm2-1.2b",
] as const;
export type PagesRuntimeUnexpectedStopModel = (typeof PAGES_RUNTIME_UNEXPECTED_STOP_MODELS)[number];

export const PAGES_RUNTIME_COMPACTION_METHODS = ["remote", "snapcompact", "handoff", "soft", "shake"] as const;
export type PagesRuntimeCompactionMethod = (typeof PAGES_RUNTIME_COMPACTION_METHODS)[number];

export const PAGES_RUNTIME_CODE_MODES = ["off", "on", "auto"] as const;
export type PagesRuntimeCodeMode = (typeof PAGES_RUNTIME_CODE_MODES)[number];

/** Exact schema-backed public values; no arbitrary key/value escapes. */
export interface PagesRuntimeSettingsSnapshot extends GuiSettingsSnapshot {
	"modelRoles.judge"?: string;
	"claudeResets.autoRedeem"?: "unset" | "yes" | "no";
	"claudeResets.minBlockedMinutes"?: number;
	"claudeResets.keepCredits"?: number;
	"claudeResets.salvageHorizonHours"?: number;
	"mcp.startupTimeoutMs"?: number;
	"ttsr.judge"?: "auto" | "on" | "off";
	"edit.autoRepair.enabled": boolean;
	"features.unexpectedStopDetection": PagesRuntimeUnexpectedStopMode;
	/** Legacy Runtime snapshot compatibility; new Runtime uses modelRoles.judge. */
	"providers.unexpectedStopModel"?: PagesRuntimeUnexpectedStopModel;
	extendedContext: boolean;
	"compaction.asyncEnabled": boolean;
	"compaction.methodOrder": PagesRuntimeCompactionMethod[];
	"providers.openai-codex.codeMode": PagesRuntimeCodeMode;
	"plan.autosave"?: boolean;
	"plan.autosaveDir"?: string;
	"retry.waitForUsageReset"?: boolean;
	"compaction.experimentalContextManagement"?: boolean;
	"task.enableEffort"?: boolean;
	"task.maxEffort"?: "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
	"task.agentServiceTierOverrides"?: Record<
		string,
		"inherit" | "none" | "auto" | "default" | "flex" | "scale" | "priority" | "ultrafast"
	>;
	"providers.autoThinkingMaxEffort"?: "xhigh" | "max";
	"providers.judgmentProvider"?: "auto" | "typesafe" | "llm";
	"images.describeForTextModels"?: boolean;
	"images.questionTimeoutMs"?: number;
	"tools.speculativeExecution.enabled"?: boolean;
}

export type PagesRuntimeSettingValue = Exclude<PagesRuntimeSettingsSnapshot[PagesRuntimeSettingKey], undefined>;

export interface PagesRuntimeSettingsActivation {
	sources?: Partial<Record<PagesRuntimeSettingKey, "env" | "runtime" | "overlay" | "project" | "global" | "default">>;
	configured: Partial<PagesRuntimeSettingsSnapshot>;
	restartRequired: PagesRuntimeSettingKey[];
	hindsightCredential?: {
		configured: boolean;
		source: "env" | "runtime" | "overlay" | "project" | "global" | "default";
	};
	resolvedEditMode?: NonNullable<GuiSettingsSnapshot["edit.mode"]>;
}

type PagesRuntimeSettingSetInputFor<K extends PagesRuntimeSettingKey> = {
	key: K;
	value: Exclude<PagesRuntimeSettingsSnapshot[K], undefined>;
	persist: boolean;
};

/** Correlated client input without the Runtime operation discriminant. */
export type PagesRuntimeSettingSetInput = {
	[K in PagesRuntimeSettingKey]: PagesRuntimeSettingSetInputFor<K>;
}[PagesRuntimeSettingKey];

/** Correlated key/value operation used by `runtime.settings.set`. */
export type PagesRuntimeSettingSetOperation = {
	[K in PagesRuntimeSettingKey]: PagesRuntimeSettingSetInputFor<K> & {
		kind: "runtime.settings.set";
	};
}[PagesRuntimeSettingKey];

export interface PagesRuntimeSettingsGetResult {
	values: Partial<PagesRuntimeSettingsSnapshot>;
	activation?: PagesRuntimeSettingsActivation;
	hindsightStatus?: "ready" | "authentication-failed" | "not-found" | "unavailable" | "inactive";
}

export interface PagesRuntimeSettingsSetResult {
	key: PagesRuntimeSettingKey;
	value: PagesRuntimeSettingValue;
	persisted: boolean;
	effectiveValue?: PagesRuntimeSettingValue;
	restartRequired?: boolean;
}

export interface PagesPlanSaveAndQuitResult {
	saved: true;
	path: string;
	exitedPlan: true;
	/** `failed` means save + Plan exit committed, but new-session creation threw. */
	newSession: "started" | "cancelled" | "failed";
	sessionId?: SessionId;
}

/** Runtime's optional snapshot-only speculation state. */
export type PagesCompactionSpeculation = "idle" | "running" | "armed";
