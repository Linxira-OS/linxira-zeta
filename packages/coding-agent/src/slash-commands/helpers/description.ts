/**
 * Localize a builtin command description without changing its English spec.
 *
 * Function descriptions already read `M.cmd*` at call time. Plain strings use
 * the `BUILTIN_DESCRIPTION_ZH` overlay under Chinese; custom/extension copy is
 * never translated. Never cache the result.
 */
import { currentLanguage } from "../../i18n";
import { BUILTIN_DESCRIPTION_ZH } from "./description-zh";

export function resolveCommandDescription(description: string | (() => string), name?: string): string {
	if (typeof description === "function") return description();
	if (name !== undefined && currentLanguage() === "zh") {
		const zh = BUILTIN_DESCRIPTION_ZH[name];
		if (zh !== undefined) return zh;
		// A subcommand without Chinese copy shows its name/usage only instead of
		// dropping an English sentence into an otherwise Chinese menu.
		if (name.includes(" ")) return "";
	}
	return description;
}
