/**
 * Theme preference model for the external pages.
 *
 * One resolved preference drives `html[data-theme]` (the single design-token
 * theme switch in `styles/tokens.css`), the `color-scheme` meta hint and the
 * persisted choice. English and Chinese share the same tokens; switching
 * language never changes the resolved theme.
 */
export type ThemePreference = "dark" | "light" | "system";
export type ResolvedTheme = "dark" | "light";

export const THEME_STORAGE_KEY = "zeta.theme";
export const LEGACY_THEME_STORAGE_KEY = "zeta.pages.theme";

export interface ThemeStorage {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem?(key: string): void;
}

export interface ThemeRoot {
	readonly dataset: { [key: string]: string | undefined };
	readonly style?: { colorScheme: string };
}

export interface ThemeMeta {
	setAttribute(name: string, value: string): void;
}

export interface ThemeEnvironment {
	readonly root?: ThemeRoot;
	readonly storage?: ThemeStorage;
	readonly meta?: ThemeMeta;
	readonly prefersDark?: () => boolean;
}

export function isThemePreference(value: unknown): value is ThemePreference {
	return value === "dark" || value === "light" || value === "system";
}

export function resolveTheme(preference: ThemePreference, prefersDark: boolean): ResolvedTheme {
	return preference === "system" ? (prefersDark ? "dark" : "light") : preference;
}

function browserStorage(): ThemeStorage | undefined {
	try {
		return typeof window !== "undefined" ? window.localStorage : undefined;
	} catch {
		return undefined;
	}
}

function systemPrefersDark(): boolean {
	try {
		return (
			typeof window !== "undefined" &&
			typeof window.matchMedia === "function" &&
			window.matchMedia("(prefers-color-scheme: dark)").matches
		);
	} catch {
		return false;
	}
}

function browserRoot(): ThemeRoot | undefined {
	return typeof document !== "undefined" ? document.documentElement : undefined;
}

function browserMeta(): ThemeMeta | undefined {
	if (typeof document === "undefined") return undefined;
	return document.querySelector('meta[name="color-scheme"]') ?? undefined;
}

/** Stored preference, defaulting to `system` (ADR-0183). Migrates the legacy
 *  same-origin key to `zeta.theme` once; never reads another origin's key. */
export function readThemePreference(storage: ThemeStorage | undefined = browserStorage()): ThemePreference {
	try {
		const stored = storage?.getItem(THEME_STORAGE_KEY);
		if (isThemePreference(stored)) return stored;
		const legacy = storage?.getItem(LEGACY_THEME_STORAGE_KEY);
		if (!isThemePreference(legacy)) return "system";
		try {
			storage?.setItem(THEME_STORAGE_KEY, legacy);
			storage?.removeItem?.(LEGACY_THEME_STORAGE_KEY);
		} catch {
			// Read-only storage: apply the legacy value for this page view only.
		}
		return legacy;
	} catch {
		return "system";
	}
}

/** Persist one preference (storage failures never break the page). */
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

/** Resolve and apply a preference to the root element and color-scheme meta. */
export function applyTheme(preference: ThemePreference, environment: ThemeEnvironment = {}): ResolvedTheme {
	const resolved = resolveTheme(preference, environment.prefersDark?.() ?? systemPrefersDark());
	const root = environment.root ?? browserRoot();
	if (root) {
		root.dataset.theme = resolved;
		root.dataset.themePreference = preference;
		if (root.style) root.style.colorScheme = resolved;
	}
	const meta = environment.meta ?? browserMeta();
	meta?.setAttribute("content", resolved === "dark" ? "dark light" : "light dark");
	return resolved;
}

/** Apply the stored preference at page startup (before React renders). */
export function applyStoredTheme(environment: ThemeEnvironment = {}): ResolvedTheme {
	const storage = environment.storage ?? browserStorage();
	const preference = readThemePreference(storage);
	return applyTheme(preference, { ...environment, storage });
}

/** Change, persist and apply a preference from the header control. */
export function setThemePreference(
	preference: ThemePreference,
	environment: ThemeEnvironment = {},
): ResolvedTheme {
	const storage = environment.storage ?? browserStorage();
	storeThemePreference(preference, storage);
	return applyTheme(preference, { ...environment, storage });
}
