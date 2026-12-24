import { SETTING_TABS, type SettingsDisplayEntry, type SettingsHost } from "./settings-defs";
import { localizeEnumOptions, localizeSettingUi } from "./settings-zh";
import { isSettingsInitialized, Settings, settings } from "./settings";
import { orderedSettings } from "./all-settings";
import { type AnySetting, lookup } from "./registry";
import { cfgPlanAutosave, cfgPlanEnabled } from "../plan-mode/settings";
import {
	cfgDefaultThinkingLevel,
	cfgRetryUsageAwareFallback,
	normalizeProviderMaxInFlightRequests,
	validateProviderMaxInFlightRequests,
} from "../session/settings";
import { cfgAutolearnEnabled } from "../autolearn/settings";
import { cfgMemoryBackend } from "../memory-backend/settings";
import { cfgComposerPredictions, cfgTuiVimMode } from "../modes/settings";
import { cfgAdvisorEnabled } from "../advisor/settings";
import { currentLanguage } from "../i18n";
import { computed } from "@linxiraos/pi-tui/reactive";
import { cfgContextFilesExtra } from "../session/context-settings";
import { cfgTaskPerCallModelAllow } from "../task/settings";
import { cfgToolsRestrictedFolders } from "../tools/settings";
import { cfgAuthUnpausedProviders } from "./model-settings";
import { nativeRendering } from "@linxiraos/pi-tui";
import { terminalCapabilities } from "@linxiraos/pi-tui/driver/session";

/** Condition over the global settings; hidden (false) until they are initialized. */
function whenSettings(test: (settings: Settings) => boolean): () => boolean {
	return () => isSettingsInitialized() && test(Settings.instance);
}

const CONDITIONS: Record<string, () => boolean> = {
	macOS: () => process.platform === "darwin",
	hasImageProtocol: () => terminalCapabilities().images !== null,
	nativeRendering: () => nativeRendering(),
	advisorEnabled: whenSettings(s => cfgAdvisorEnabled.get(s) === true),
	vimModeEnabled: whenSettings(s => cfgTuiVimMode.get(s) === true),
	composerPredictionsEnabled: whenSettings(s => cfgComposerPredictions.get(s) === true),
	hindsightActive: whenSettings(s => cfgMemoryBackend.get(s) === "hindsight"),
	mnemopiActive: whenSettings(s => cfgMemoryBackend.get(s) === "mnemopi"),
	autolearnActive: whenSettings(s => cfgAutolearnEnabled.get(s) === true),
	autoThinkingActive: whenSettings(s => cfgDefaultThinkingLevel.get(s) === "auto"),
	usageAwareFallbackEnabled: whenSettings(s => cfgRetryUsageAwareFallback.get(s) === true),
	planModeEnabled: whenSettings(s => cfgPlanEnabled.get(s)),
	planAutosaveEnabled: whenSettings(s => cfgPlanEnabled.get(s) && cfgPlanAutosave.get(s)),
	// These editors write the global layer; hide them so a project-supplied list is never promoted to global.
	contextFilesExtraNotProject: whenSettings(s => cfgContextFilesExtra.provenance(s) !== "project"),
	restrictedFoldersNotProject: whenSettings(s => cfgToolsRestrictedFolders.provenance(s) !== "project"),
	perCallModelAllowNotProject: whenSettings(s => cfgTaskPerCallModelAllow.provenance(s) !== "project"),
	unpausedProvidersNotProject: whenSettings(s => cfgAuthUnpausedProviders.provenance(s) !== "project"),
};

/** Description suffix telling the panel user that an environment variable is in play. */
function envNote(setting: AnySetting): string {
	if (!setting.envName || setting.envValue() === undefined) return "";
	if (currentLanguage() === "zh") {
		return setting.envFallback
			? ` 未设置时使用 $${setting.envName}。`
			: ` 设置后，$${setting.envName} 会覆盖此选项。`;
	}
	return setting.envFallback
		? ` Unset, it falls back to $${setting.envName}.`
		: ` $${setting.envName} overrides this setting while it is set.`;
}

/**
 * Adapt the application schema and settings store to the terminal overlay. The panel shows and
 * edits the value of the settings layers, never an environment-supplied one (so an env credential
 * is never pre-filled or written to config); descriptions note an active environment variable.
 */
export function createSettingsHost(): SettingsHost {
	const entries = computed((): SettingsDisplayEntry[] => {
		const language = currentLanguage();
		const entries: SettingsDisplayEntry[] = [];
		for (const tab of SETTING_TABS) {
			for (const setting of orderedSettings()) {
				const ui = setting.ui;
				if (ui?.tab !== tab) continue;
				const zh = localizeSettingUi(setting.id, ui);
				const localized = language === "zh" ? zh : ui;
				const alternate = language === "zh" ? ui : zh;
				const note = envNote(setting);
				entries.push({
					path: setting.id,
					type: setting.type,
					defaultValue: setting.default,
					ui: note ? { ...localized, description: `${localized.description}${note}` } : localized,
					searchAliases: `${alternate.label} ${alternate.description}`,
					groupKey: ui.group,
					enumValues: setting.enumValues,
					// An enum has values but no `ui.options`: its labels come from the same
					// option table a submenu reads, so the row, the menu and the value agree.
					enumOptions:
						language === "zh" && setting.type === "enum" && ui.options === undefined
							? localizeEnumOptions(setting.id, setting.enumValues ?? [])
							: undefined,
					credential: setting.isCredential,
					condition: ui.condition ? CONDITIONS[ui.condition] : undefined,
				});
			}
		}
		return entries;
	});
	const resolve = (path: string): AnySetting => {
		const setting = lookup(path);
		if (!setting) throw new Error(`Unknown setting: ${path}`);
		return setting;
	};
	return {
		get entries() {
			return entries();
		},
		get: path => lookup(path)?.layered(settings),
		set: (path, value) => resolve(path).set(settings, value),
		unset: path => resolve(path).unset(settings),
		normalizeProviderLimits: normalizeProviderMaxInFlightRequests,
		validateProviderLimits: validateProviderMaxInFlightRequests,
	};
}
