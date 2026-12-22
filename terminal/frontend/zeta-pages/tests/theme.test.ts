/**
 * Theme preference model: one resolved light/dark theme drives the shared
 * tokens, the color-scheme meta hint and persistence for every locale.
 */
import { describe, expect, test } from "vitest";
import {
	LEGACY_THEME_STORAGE_KEY,
	THEME_STORAGE_KEY,
	applyStoredTheme,
	applyTheme,
	isThemePreference,
	readThemePreference,
	resolveTheme,
	setThemePreference,
	type ThemeStorage,
} from "../theme";

function memoryStorage(initial: Record<string, string> = {}): ThemeStorage & { values: Map<string, string> } {
	const values = new Map(Object.entries(initial));
	return {
		values,
		getItem: key => values.get(key) ?? null,
		setItem: (key, value) => {
			values.set(key, value);
		},
		removeItem: key => {
			values.delete(key);
		},
	};
}

describe("theme preference", () => {
	test("defaults to system and rejects unknown values", () => {
		expect(isThemePreference("dark")).toBe(true);
		expect(isThemePreference("light")).toBe(true);
		expect(isThemePreference("system")).toBe(true);
		expect(isThemePreference("blue")).toBe(false);
		expect(readThemePreference(memoryStorage())).toBe("system");
		expect(readThemePreference(memoryStorage({ [THEME_STORAGE_KEY]: "bogus" }))).toBe("system");
	});

	test("stores the shared zeta.theme key and migrates the legacy pages key once", () => {
		expect(THEME_STORAGE_KEY).toBe("zeta.theme");
		expect(LEGACY_THEME_STORAGE_KEY).toBe("zeta.pages.theme");
		const storage = memoryStorage({ "zeta.pages.theme": "light" });
		expect(readThemePreference(storage)).toBe("light");
		expect(storage.values.get("zeta.theme")).toBe("light");
		expect(storage.values.has("zeta.pages.theme")).toBe(false);
		// Canonical wins; another surface's legacy key is never consulted.
		expect(readThemePreference(memoryStorage({ "zeta.theme": "system", "zeta.pages.theme": "light" }))).toBe(
			"system",
		);
		expect(readThemePreference(memoryStorage({ "zeta-stats-theme": "light" }))).toBe("system");
	});

	test("system preference follows prefers-color-scheme", () => {
		expect(resolveTheme("system", true)).toBe("dark");
		expect(resolveTheme("system", false)).toBe("light");
		expect(resolveTheme("light", true)).toBe("light");
		expect(resolveTheme("dark", false)).toBe("dark");
	});

	test("applyTheme updates the root dataset and color-scheme meta", () => {
		const root = { dataset: {} as Record<string, string | undefined>, style: { colorScheme: "" } };
		const meta = { content: "", setAttribute(name: string, value: string) { if (name === "content") this.content = value; } };
		const env = { root, meta, prefersDark: () => false };
		expect(applyTheme("system", env)).toBe("light");
		expect(root.dataset.theme).toBe("light");
		expect(root.dataset.themePreference).toBe("system");
		expect(root.style.colorScheme).toBe("light");
		expect(meta.content).toBe("light dark");
		expect(applyTheme("dark", env)).toBe("dark");
		expect(root.dataset.theme).toBe("dark");
		expect(root.dataset.themePreference).toBe("dark");
		expect(root.style.colorScheme).toBe("dark");
		expect(meta.content).toBe("dark light");
	});

	test("setThemePreference persists and storage failures never throw", () => {
		const storage = memoryStorage();
		const root = { dataset: {} as Record<string, string | undefined> };
		expect(setThemePreference("light", { root, storage, prefersDark: () => true })).toBe("light");
		expect(storage.values.get(THEME_STORAGE_KEY)).toBe("light");
		expect(storage.values.get("zeta.theme")).toBe("light");
		expect(applyStoredTheme({ root, storage, prefersDark: () => true })).toBe("light");
		expect(root.dataset.theme).toBe("light");

		const broken: ThemeStorage = {
			getItem() {
				throw new Error("storage disabled");
			},
			setItem() {
				throw new Error("storage disabled");
			},
		};
		expect(readThemePreference(broken)).toBe("system");
		expect(() => setThemePreference("system", { root, storage: broken, prefersDark: () => false })).not.toThrow();
		expect(root.dataset.theme).toBe("light");
	});
});
