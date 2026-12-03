import type { Theme } from "../theme/contract";
import { BACKGROUND_KEYS, FOREGROUND_KEYS } from "../theme/schema";

const palettes = new WeakMap<Theme, string>();

/** Scoped CSS using the same resolved colors as the ANSI renderer. */
export function nativePalette(theme: Theme): string {
	const cached = palettes.get(theme);
	if (cached !== undefined) return cached;
	const declarations = [`color-scheme:${theme.dark ? "dark" : "light"}`];
	const tokens: string[] = [];
	for (const [keys, property] of [
		[FOREGROUND_KEYS, "color"],
		[BACKGROUND_KEYS, "background-color"],
	] as const) {
		for (const key of keys) {
			if (!theme.has(key)) continue;
			const color = Bun.color(theme.hex(key), "rgb");
			if (!color) continue;
			declarations.push(`--tsp-theme-${key}:${color}`);
			tokens.push(`.tsp-tok-${key}{${property}:var(--tsp-theme-${key})}`);
		}
	}
	for (const key of ["background", "foreground", "widget", "chrome"] as const) {
		const color = theme.terminalColor?.(key);
		if (color) declarations.push(`--tsp-theme-${key}:${color}`);
	}
	for (let slot = 0; slot < 16; slot++) {
		const color = theme.terminalColor?.(slot);
		if (color) declarations.push(`--tsp-theme-ansi-${slot}:${color}`);
	}
	const css = `@scope{:scope{${declarations.join(";")}}${tokens.join("")}}`;
	palettes.set(theme, css);
	return css;
}
