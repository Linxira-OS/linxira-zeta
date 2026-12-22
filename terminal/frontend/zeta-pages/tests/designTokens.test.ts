/**
 * Single-source design tokens and honest page styling: page CSS must consume
 * the shared tokens from styles/tokens.css instead of declaring its own
 * palette or hardcoded colors.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const pagesDir = fileURLToPath(new URL("..", import.meta.url));
const read = (relative: string): string => fs.readFileSync(path.join(pagesDir, relative), "utf8");
const readOutside = (relative: string): string => fs.readFileSync(path.resolve(pagesDir, relative), "utf8");

function cssTokens(source: string): Map<string, string> {
	const map = new Map<string, string>();
	for (const match of source.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(--[a-zA-Z0-9-]+)\s*:\s*([^;]+);/g)) {
		map.set(match[1]!, match[2]!.replace(/\s+/g, ""));
	}
	return map;
}

function pxScale(value: string | undefined): number | undefined {
	if (!value) return undefined;
	const match = /^(?:calc\()?(\d+)px/.exec(value);
	return match ? Number(match[1]) : undefined;
}

function allPageCss(): string[] {
	const files = ["app.css", "models.css", "plugins.css", "TeamImChatPane.css"];
	const stylesDir = path.join(pagesDir, "styles");
	for (const name of fs.readdirSync(stylesDir)) {
		if (name.endsWith(".css")) files.push(`styles/${name}`);
	}
	return files;
}

describe("shared design tokens", () => {
	test("tokens.css defines the page semantic aliases and both theme blocks", () => {
		const tokens = read("styles/tokens.css");
		for (const name of [
			"input",
			"muted",
			"panel",
			"selected",
			"yellow",
			"surface-raised",
			"fs-20",
			"radius-md",
			"red-border",
			"tab-height",
			"mono",
			"overlay",
		]) {
			expect(tokens).toMatch(new RegExp(`--${name}\\s*:`));
		}
		const lightStart = tokens.indexOf(":root,\n:root[data-theme=\"light\"]");
		const darkStart = tokens.indexOf(":root[data-theme=\"dark\"]");
		expect(lightStart).toBeGreaterThan(-1);
		expect(darkStart).toBeGreaterThan(lightStart);
		const light = tokens.slice(lightStart, darkStart);
		const dark = tokens.slice(darkStart);
		const core = [
			"--bg",
			"--bg-inset",
			"--surface",
			"--surface-2",
			"--surface-3",
			"--surface-hover",
			"--surface-active",
			"--overlay",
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
		];
		for (const block of [light, dark]) {
			for (const token of core) {
				expect(block).toContain(`${token}:`);
			}
		}
	});

	test("tokens.css defines the shared semantic vocabulary and numeric scale", () => {
		const tokens = read("styles/tokens.css");
		for (const name of [
			"muted",
			"r-4",
			"r-6",
			"r-8",
			"r-10",
			"r-full",
			"sp-2",
			"sp-4",
			"sp-6",
			"sp-8",
			"sp-10",
			"sp-12",
			"sp-14",
			"sp-16",
			"sp-20",
			"sp-24",
			"sp-32",
			"fs-11",
			"fs-12",
			"fs-14",
			"fs-16",
			"fs-18",
			"fs-22",
			"dur-tactile",
			"dur-fast",
			"dur",
			"dur-slow",
			"dur-slower",
			"dur-hero",
			"ease",
			"ease-out",
			"ease-in",
			"ease-nav",
			"ease-emphasis",
			"ease-loop",
			"stagger",
			"tip-delay",
		]) {
			expect(tokens).toMatch(new RegExp(`--${name}\\s*:`));
		}
		const values = cssTokens(tokens);
		expect(values.get("--muted")).toBe("var(--text-3)");
		const radius = Object.fromEntries(
			["r-4", "r-6", "r-8", "r-10", "r-full"].map(name => [name, values.get(`--${name}`)]),
		);
		expect(radius).toEqual({
			"r-4": "6px",
			"r-6": "9px",
			"r-8": "12px",
			"r-10": "16px",
			"r-full": "999px",
		});
		for (const size of [2, 4, 6, 8, 10, 12, 14, 16, 20, 24, 32]) {
			const name = `--sp-${size}`;
			expect(pxScale(values.get(name)), `${name} value`).toBe(size);
			expect(values.get(name), `${name} density calc`).toContain(`var(--density-scale)`);
		}
		expect(values.get("--dur-tactile")).toBe("80ms");
		expect(values.get("--dur-fast")).toBe("120ms");
		expect(values.get("--dur")).toBe("180ms");
		expect(values.get("--dur-slow")).toBe("250ms");
		expect(values.get("--dur-slower")).toBe("320ms");
		expect(values.get("--dur-hero")).toBe("480ms");
		expect(values.get("--ease")).toBe("cubic-bezier(0.25,0.1,0.25,1)");
		expect(values.get("--ease-out")).toBe("cubic-bezier(0.16,0.84,0.44,1)");
		expect(values.get("--stagger")).toBe("40ms");
		expect(values.get("--tip-delay")).toBe("500ms");
		for (const size of [11, 12, 14, 16, 18, 22]) {
			expect(pxScale(values.get(`--ui-fs-${size}`)), `--ui-fs-${size} value`).toBe(size);
			expect(values.get(`--fs-${size}`), `--fs-${size} alias`).toBe(`var(--ui-fs-${size})`);
		}
	});

	test("TSP host CSS mirrors the shared numeric scale without changing its terminal palette", () => {
		const tailwind = cssTokens(readOutside("../tailwindsetup.css"));
		const theme = cssTokens(readOutside("../app/theme.scss"));
		for (const source of [tailwind, theme]) {
			expect(source.get("--r-4")).toBe("6px");
			expect(source.get("--r-6")).toBe("9px");
			expect(source.get("--r-8")).toBe("12px");
			expect(source.get("--r-10")).toBe("16px");
			expect(source.get("--r-full")).toBe("999px");
			for (const size of [2, 4, 6, 8, 10, 12, 14, 16, 20, 24, 32]) {
				expect(pxScale(source.get(`--sp-${size}`)), `--sp-${size}`).toBe(size);
			}
			for (const size of [11, 12, 14, 16, 18, 22]) {
				expect(pxScale(source.get(`--fs-${size}`)), `--fs-${size}`).toBe(size);
			}
		}
		expect(tailwind.get("--radius")).toBe("9px");
		expect(tailwind.get("--text-default")).toBe("14px");
		expect(tailwind.get("--text-title")).toBe("18px");
		expect(theme.get("--block-border-radius")).toBe("var(--r-6)");
		expect(theme.get("--modal-border-radius")).toBe("var(--r-4)");
		expect(theme.get("--title-font-size")).toBe("var(--fs-18)");
		expect(theme.get("--markdown-font-size")).toBe("var(--fs-14)");
		expect(theme.get("--markdown-fixed-font-size")).toBe("var(--fs-12)");
		// Terminal palette stays surface-specific (TSP cyan chrome / ANSI colors).
		expect(theme.get("--accent-color")).toBe("#2ac9c1");
		expect(tailwind.get("--ansi-green")).toBe("#76c266");
	});

	test("MyGo native theme constants mirror the shared spacing, radius and type scale", () => {
		const source = readOutside("../../mygo-trial/native/theme/tokens.go");
		const constant = (name: string): number => {
			const match = new RegExp(`\\b${name}\\s*=\\s*(\\d+)`).exec(source);
			expect(match, `${name} constant`).not.toBeNull();
			return Number(match![1]);
		};
		for (const size of [2, 4, 6, 8, 10, 12, 14, 16, 20, 24, 32]) {
			expect(constant(`Space${size}`), `Space${size}`).toBe(size);
		}
		expect(constant("RadiusSM")).toBe(6);
		expect(constant("RadiusMD")).toBe(9);
		expect(constant("RadiusLG")).toBe(12);
		expect(constant("RadiusXL")).toBe(16);
		expect(constant("RadiusPill")).toBe(999);
		expect(constant("FontXS")).toBe(11);
		expect(constant("FontSM")).toBe(12);
		expect(constant("FontMD")).toBe(14);
		expect(constant("FontLG")).toBe(16);
		expect(constant("FontXL")).toBe(18);
		expect(constant("Font2XL")).toBe(22);
		// MyGo keeps its selectable terminal palette (Light+ / Dark+) in app_theme.go.
		const appTheme = readOutside("../../mygo-trial/native/theme/app_theme.go");
		expect(appTheme).toContain('t.Background = s.Hex("#ffffff")');
		expect(appTheme).toContain('t.Background = s.Hex("#1e1e1e")');
	});

	test("page stylesheets consume the shared tokens and do not redeclare the palette", () => {
		const tokens = read("styles/tokens.css");
		const definitions = new Set<string>();
		for (const match of tokens.matchAll(/--([a-zA-Z0-9-]+)\s*:/g)) definitions.add(match[1]!);
		for (const file of allPageCss()) {
			for (const match of read(file).matchAll(/--([a-zA-Z0-9-]+)\s*:/g)) definitions.add(match[1]!);
		}
		// Tokens written by scripts at runtime (avatar crop, heatmap columns, pointer tracking).
		const runtimeTokens = new Set([
			"avatar-crop-circle",
			"weeks",
			"mx",
			"my",
			"x",
			"window-tint",
			"lux-tint",
			"team-home-agent-dark",
			"team-home-agent-light",
		]);
		const missing: string[] = [];
		for (const file of allPageCss()) {
			const css = read(file).replace(/\/\*[\s\S]*?\*\//gu, "");
			for (const match of css.matchAll(/var\(--([a-zA-Z0-9-]+)/g)) {
				const token = match[1]!;
				if (!definitions.has(token) && !runtimeTokens.has(token)) missing.push(`${file}:--${token}`);
			}
		}
		expect([...new Set(missing)]).toEqual([]);
	});

	test("models, rooms, IM chat, settings and tabs use no page-local palette or color-scheme override", () => {
		for (const file of [
			"models.css",
			"styles/rooms.css",
			"TeamImChatPane.css",
			"styles/settings.css",
			"styles/tabs.css",
		]) {
			const text = read(file);
			expect(text, `${file} must not override color-scheme`).not.toMatch(/color-scheme\s*:/);
			expect(text, `${file} must not hardcode hex colors`).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
			expect(text, `${file} must not hardcode rgb colors`).not.toMatch(/\brgba?\(/);
			expect(text, `${file} must not redeclare core theme tokens`).not.toMatch(
				/--(?:bg|bg-inset|surface|surface-2|surface-3|border|border-strong|text|text-2|text-3|accent|green|amber|red|blue)\s*:/,
			);
		}
	});
});
