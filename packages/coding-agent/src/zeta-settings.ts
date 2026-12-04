/**
 * Settings owned by the Zeta distribution.
 *
 * Keeping the Zeta-specific keys in a registry domain prevents upstream merges
 * from dropping them while preserving the legacy defaults and settings-panel
 * metadata.
 */
import { effect, register } from "./config/registry";
import { LANGUAGE_TAGS, setLanguage } from "./i18n";

/** The registry enum follows the catalogue tags so they cannot drift apart. */
const LANGUAGE_VALUES = LANGUAGE_TAGS;

/** UI and automatic-name language; system prompts remain English. */
export const cfgLanguage = register({
	id: "language",
	type: "enum",
	values: LANGUAGE_VALUES,
	default: "en",
	ui: {
		tab: "appearance",
		group: "General",
		label: "Language",
		description: "Language for CLI text and automatic session/task names (system prompts stay English)",
		options: [
			{ value: "en", label: "English", description: "English UI text (default)" },
			{ value: "zh", label: "中文", description: "Simplified Chinese UI" },
		],
	},
});

/** Apply the effective setting immediately, including writes from the settings panel. */
effect(cfgLanguage, value => {
	setLanguage(value);
});
