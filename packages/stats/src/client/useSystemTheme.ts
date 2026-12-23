import { useSyncExternalStore } from "react";

export type SystemTheme = "light" | "dark";
export type ThemePreference = "system" | "light" | "dark";

/** Shared preference key; see document/agents/surface/design-tokens.md. */
export const THEME_STORAGE_KEY = "zeta.theme";
/** Pre-shared Stats key, migrated once per origin when the canonical key is absent. */
export const LEGACY_THEME_STORAGE_KEY = "zeta-stats-theme";
const DARK_SCHEME_QUERY = "(prefers-color-scheme: dark)";

export interface ThemeStorage {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem?(key: string): void;
}

function browserStorage(): ThemeStorage | undefined {
	try {
		return typeof localStorage === "undefined" ? undefined : localStorage;
	} catch {
		return undefined;
	}
}

export function isThemePreference(value: unknown): value is ThemePreference {
	return value === "light" || value === "dark" || value === "system";
}

/**
 * Read the stored preference, defaulting to the system theme. The legacy
 * Stats key is read only on this origin and migrated once to `zeta.theme`.
 */
export function readThemePreference(storage: ThemeStorage | undefined = browserStorage()): ThemePreference {
	if (!storage) return "system";
	try {
		const stored = storage.getItem(THEME_STORAGE_KEY);
		if (isThemePreference(stored)) return stored;
		const legacy = storage.getItem(LEGACY_THEME_STORAGE_KEY);
		if (!isThemePreference(legacy)) return "system";
		try {
			storage.setItem(THEME_STORAGE_KEY, legacy);
			storage.removeItem?.(LEGACY_THEME_STORAGE_KEY);
		} catch {
			// Read-only storage: apply the legacy value for this page view only.
		}
		return legacy;
	} catch {
		return "system";
	}
}

/** Persist one preference under the shared key (storage failures never break the UI). */
export function storeThemePreference(
	preference: ThemePreference,
	storage: ThemeStorage | undefined = browserStorage(),
): void {
	try {
		storage?.setItem(THEME_STORAGE_KEY, preference);
	} catch {
		// Private mode or disabled storage: apply for this page view only.
	}
}

function getSystemTheme(): SystemTheme {
	if (typeof window === "undefined") return "dark";
	return window.matchMedia(DARK_SCHEME_QUERY).matches ? "dark" : "light";
}

// Module-level store shared by the toggle (writer) and every chart (reader) so
// an explicit override and the system default resolve through one source.
let preference: ThemePreference = readThemePreference();
let resolved: SystemTheme = preference === "system" ? getSystemTheme() : preference;
const listeners = new Set<() => void>();

function emit(): void {
	for (const listener of listeners) listener();
}

function applyResolvedTheme(): void {
	resolved = preference === "system" ? getSystemTheme() : preference;
	if (typeof document !== "undefined") {
		const root = document.documentElement;
		root.dataset.theme = resolved;
		root.dataset.themePreference = preference;
		root.style.colorScheme = resolved;
		document
			.querySelector('meta[name="color-scheme"]')
			?.setAttribute("content", resolved === "dark" ? "dark light" : "light dark");
	}
}

if (typeof window !== "undefined") {
	applyResolvedTheme();
	window.matchMedia(DARK_SCHEME_QUERY).addEventListener("change", () => {
		// System changes only move the needle while following the system.
		if (preference === "system") {
			applyResolvedTheme();
			emit();
		}
	});
}

export function setThemePreference(next: ThemePreference): void {
	preference = next;
	storeThemePreference(next);
	applyResolvedTheme();
	emit();
}

function subscribe(callback: () => void): () => void {
	listeners.add(callback);
	return () => listeners.delete(callback);
}

/** Reader for the active resolved theme. Reflects system default and overrides. */
export function useSystemTheme(): SystemTheme {
	return useSyncExternalStore(
		subscribe,
		() => resolved,
		() => "dark" as SystemTheme,
	);
}

/** Reader + writer for the theme preference (powers the toggle). */
export function useThemePreference(): {
	preference: ThemePreference;
	resolved: SystemTheme;
	setPreference: (next: ThemePreference) => void;
} {
	const pref = useSyncExternalStore(
		subscribe,
		() => preference,
		() => "system" as ThemePreference,
	);
	const res = useSyncExternalStore(
		subscribe,
		() => resolved,
		() => "dark" as SystemTheme,
	);
	return { preference: pref, resolved: res, setPreference: setThemePreference };
}
