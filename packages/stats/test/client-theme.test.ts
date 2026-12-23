import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
	LEGACY_THEME_STORAGE_KEY,
	THEME_STORAGE_KEY,
	isThemePreference,
	readThemePreference,
	storeThemePreference,
	type ThemeStorage,
} from "../src/client/useSystemTheme";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "../../..");
const statsCss = fs.readFileSync(path.resolve(testDir, "../src/client/styles.css"), "utf8");
const pagesTokens = fs.readFileSync(path.resolve(repoRoot, "terminal/frontend/zeta-pages/styles/tokens.css"), "utf8");

interface CssRule {
	selectors: string;
	body: string;
}

function cssRules(css: string): CssRule[] {
	const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
	const rules: CssRule[] = [];
	for (const match of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
		rules.push({ selectors: match[1]!.trim(), body: match[2]! });
	}
	return rules;
}

function declarations(body: string): Map<string, string> {
	const map = new Map<string, string>();
	for (const match of body.matchAll(/(--[a-zA-Z0-9-]+)\s*:\s*([^;]+);/g)) {
		map.set(match[1]!, normalize(match[2]!));
	}
	return map;
}

function normalize(value: string): string {
	return value.replace(/\s+/g, "");
}

function allDeclarations(css: string): Map<string, string> {
	const map = new Map<string, string>();
	for (const rule of cssRules(css)) {
		for (const [token, value] of declarations(rule.body)) map.set(token, value);
	}
	return map;
}

function themeDeclarations(css: string, theme: "light" | "dark"): Map<string, string> {
	const matches = cssRules(css).filter(
		rule => rule.selectors.includes(`data-theme="${theme}"`) && declarations(rule.body).has("--bg"),
	);
	expect(matches.length, `${theme} theme block`).toBeGreaterThan(0);
	return declarations(matches[0]!.body);
}

function memoryStorage(
	initial: Record<string, string> = {},
): ThemeStorage & { values: Map<string, string>; removed: string[] } {
	const values = new Map(Object.entries(initial));
	const removed: string[] = [];
	return {
		values,
		removed,
		getItem: key => values.get(key) ?? null,
		setItem: (key, value) => {
			values.set(key, value);
		},
		removeItem: key => {
			removed.push(key);
			values.delete(key);
		},
	};
}

const CORE_PALETTE = [
	"--bg",
	"--bg-inset",
	"--surface",
	"--surface-2",
	"--surface-3",
	"--surface-hover",
	"--surface-active",
	"--border",
	"--border-strong",
	"--text",
	"--text-2",
	"--text-3",
	"--text-faint",
	"--text-on-accent",
	"--accent",
	"--accent-hover",
	"--accent-soft",
	"--accent-softer",
	"--accent-border",
	"--green",
	"--green-soft",
	"--amber",
	"--amber-soft",
	"--red",
	"--red-soft",
	"--blue",
	"--blue-soft",
] as const;

const SHARED_SCALE_TOKENS = [
	"--r-4",
	"--r-6",
	"--r-8",
	"--r-10",
	"--r-full",
	"--sp-2",
	"--sp-4",
	"--sp-6",
	"--sp-8",
	"--sp-10",
	"--sp-12",
	"--sp-14",
	"--sp-16",
	"--sp-20",
	"--sp-24",
	"--sp-32",
	"--ui-fs-11",
	"--fs-11",
	"--ui-fs-12",
	"--fs-12",
	"--ui-fs-14",
	"--fs-14",
	"--ui-fs-16",
	"--fs-16",
	"--ui-fs-18",
	"--fs-18",
	"--ui-fs-22",
	"--fs-22",
	"--dur-tactile",
	"--dur-fast",
	"--dur",
	"--dur-slow",
	"--dur-slower",
	"--dur-hero",
	"--loop-spin",
	"--loop-pulse",
	"--loop-drift",
	"--ease",
	"--ease-out",
	"--ease-in",
	"--ease-nav",
	"--ease-ios",
	"--ease-emphasis",
	"--ease-loop",
	"--shift-xs",
	"--shift-sm",
	"--shift-md",
	"--shift-lg",
	"--stagger",
	"--tip-delay",
] as const;

describe("stats shared design-token parity", () => {
	it("mirrors the zeta-pages core palette in light and dark themes", () => {
		for (const theme of ["light", "dark"] as const) {
			const stats = themeDeclarations(statsCss, theme);
			const pages = themeDeclarations(pagesTokens, theme);
			for (const token of CORE_PALETTE) {
				expect(stats.get(token), `stats ${theme} ${token}`).toBeDefined();
				expect(pages.get(token), `pages ${theme} ${token}`).toBeDefined();
				expect(stats.get(token), `stats ${theme} ${token} parity`).toBe(pages.get(token));
			}
			// Stats keeps its own frosted-sheet alpha, but the token name exists in both themes.
			expect(stats.get("--overlay"), `stats ${theme} --overlay`).toBeDefined();
		}
	});

	it("mirrors the shared radius, spacing, type and motion scales", () => {
		const stats = allDeclarations(statsCss);
		const pages = allDeclarations(pagesTokens);
		for (const token of SHARED_SCALE_TOKENS) {
			expect(pages.get(token), `pages ${token}`).toBeDefined();
			expect(stats.get(token), `stats ${token}`).toBeDefined();
			expect(stats.get(token), `stats ${token} parity`).toBe(pages.get(token));
		}
	});

	it("forwards legacy Stats tokens to shared semantics without redeclaring core values", () => {
		const stats = allDeclarations(statsCss);
		const aliases: Record<string, string> = {
			"--panel": "var(--surface)",
			"--card": "var(--surface)",
			"--raised": "var(--surface-2)",
			"--hover": "var(--surface-hover)",
			"--press": "var(--surface-active)",
			"--selected": "var(--accent-soft)",
			"--line-1": "var(--border)",
			"--line-2": "var(--border)",
			"--line-3": "var(--border-strong)",
			"--line-4": "var(--border-strong)",
			"--ink-1": "var(--text)",
			"--ink-2": "var(--text-2)",
			"--ink-3": "var(--text-3)",
			"--ink-4": "var(--text-faint)",
			"--ink-inverse": "var(--text-on-accent)",
			"--muted": "var(--text-3)",
			"--focus": "var(--accent)",
			"--accent-line": "var(--accent-border)",
			"--ok": "var(--green)",
			"--ok-soft": "var(--green-soft)",
			"--warn": "var(--amber)",
			"--warn-soft": "var(--amber-soft)",
			"--bad": "var(--red)",
			"--bad-soft": "var(--red-soft)",
			"--live": "var(--green)",
			"--r-chip": "var(--r-4)",
			"--r-control": "var(--r-6)",
			"--r-card": "var(--r-8)",
			"--r-panel": "var(--r-10)",
			"--r-pill": "var(--r-full)",
			"--dur-1": "var(--dur-fast)",
			"--dur-2": "var(--dur)",
			"--dur-3": "var(--dur-slower)",
		};
		for (const [token, expected] of Object.entries(aliases)) {
			expect(stats.get(token), `stats alias ${token}`).toBe(expected);
		}
		// Core palette tokens are declared only in the two theme blocks.
		for (const rule of cssRules(statsCss)) {
			const isThemeBlock =
				rule.selectors.includes('data-theme="light"') || rule.selectors.includes('data-theme="dark"');
			const declaresCore = CORE_PALETTE.some(token => declarations(rule.body).has(token));
			if (declaresCore) expect(isThemeBlock, `core palette outside theme block: ${rule.selectors}`).toBe(true);
		}
		// Chart/status surface tokens stay available.
		for (const token of [
			"--chart-grid",
			"--chart-axis",
			"--chart-cursor",
			"--chart-primary",
			"--chart-secondary",
			"--accent-a",
			"--accent-b",
			"--shadow-1",
			"--shadow-2",
			"--shadow-3",
		]) {
			expect(stats.get(token), `stats surface token ${token}`).toBeDefined();
		}
	});
});

describe("stats shared theme storage behavior", () => {
	it("uses zeta.theme and migrates the legacy Stats key once", () => {
		expect(THEME_STORAGE_KEY).toBe("zeta.theme");
		expect(LEGACY_THEME_STORAGE_KEY).toBe("zeta-stats-theme");
		expect(isThemePreference("system")).toBe(true);
		expect(isThemePreference("bogus")).toBe(false);

		const storage = memoryStorage({ "zeta-stats-theme": "light" });
		expect(readThemePreference(storage)).toBe("light");
		expect(storage.values.get("zeta.theme")).toBe("light");
		expect(storage.values.has("zeta-stats-theme")).toBe(false);
		expect(storage.removed).toEqual(["zeta-stats-theme"]);

		// The canonical key always wins and is not rewritten.
		const canonical = memoryStorage({ "zeta.theme": "dark", "zeta-stats-theme": "light" });
		expect(readThemePreference(canonical)).toBe("dark");
		expect(canonical.values.get("zeta-stats-theme")).toBe("light");
		expect(canonical.removed).toEqual([]);
	});

	it("ignores other origins' keys and invalid values, and survives broken storage", () => {
		// zeta-pages lives on a different origin; Stats never reads its key.
		expect(readThemePreference(memoryStorage({ "zeta.pages.theme": "light" }))).toBe("system");
		const other = memoryStorage({ "zeta.pages.theme": "light" });
		expect(other.values.has("zeta.theme")).toBe(false);
		expect(readThemePreference(memoryStorage({ "zeta.theme": "bogus" }))).toBe("system");
		expect(readThemePreference(memoryStorage({ "zeta-stats-theme": "bogus" }))).toBe("system");

		const stored = memoryStorage();
		storeThemePreference("light", stored);
		expect(stored.values.get("zeta.theme")).toBe("light");

		const brokenRead: ThemeStorage = {
			getItem() {
				throw new Error("storage disabled");
			},
			setItem() {
				throw new Error("storage disabled");
			},
		};
		expect(readThemePreference(brokenRead)).toBe("system");

		const readonly = {
			getItem: (key: string) => (key === "zeta-stats-theme" ? "dark" : null),
			setItem() {
				throw new Error("read-only");
			},
		};
		expect(readThemePreference(readonly)).toBe("dark");
		expect(() => storeThemePreference("light", readonly)).not.toThrow();
	});

	it("keeps the build pre-paint script on the same key and apply contract", () => {
		const buildSource = fs.readFileSync(path.resolve(testDir, "../build.ts"), "utf8");
		expect(buildSource).toContain('const THEME_STORAGE_KEY = "zeta.theme"');
		expect(buildSource).toContain('const LEGACY_THEME_STORAGE_KEY = "zeta-stats-theme"');
		expect(buildSource).toContain("localStorage.removeItem");
		expect(buildSource).toContain("root.dataset.themePreference");
		expect(buildSource).toContain('meta[name="color-scheme"]');

		const themeSource = fs.readFileSync(path.resolve(testDir, "../src/client/useSystemTheme.ts"), "utf8");
		expect(themeSource).toContain("root.dataset.themePreference");
		expect(themeSource).toContain("root.style.colorScheme");
		expect(themeSource).toContain('meta[name="color-scheme"]');
	});
});
