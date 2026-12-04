import { afterEach, describe, expect, it } from "bun:test";
import { memoryCacheStats, resetMemoryCaches } from "../src/memory-caches";
import { renderMarkdown } from "../src/text/markdown";
import { highlightCode } from "../src/text/highlight";
import { loadThemeSync } from "../src/theme/loader";

const theme = loadThemeSync("dark");

afterEach(() => {
	resetMemoryCaches();
});

describe("memory cache reset registry", () => {
	it("reports the real bounded render caches and clears them", () => {
		const source = [
			"## Section",
			"",
			"[docs]: https://example.com",
			"",
			"A paragraph that is long enough to become a settled block, [linked][docs]. ".repeat(8),
			"",
			"```mermaid",
			"graph TD",
			"  A-->B",
			"```",
			"",
			"```ts",
			"const value = 1;",
			"```",
			"",
			"- first item",
			"- second item",
			"",
			"Trailing paragraph that is still open.",
		].join("\n");
		const first = renderMarkdown(source, 80, { theme, stream: true });
		expect(first.length).toBeGreaterThan(0);

		const stats = memoryCacheStats();
		const render = stats.find(cache => cache.name === "markdown.render");
		expect(render).toBeDefined();
		expect(render!.entries).toBeGreaterThan(0);
		// Link definitions make the lexer retain blocks against them; the
		// mermaid fence fills the diagram cache.
		expect(stats.find(cache => cache.name === "markdown.lexer")?.entries).toBeGreaterThan(0);
		expect(stats.find(cache => cache.name === "markdown.mermaid")?.entries).toBeGreaterThan(0);

		const released = resetMemoryCaches();
		const releasedRender = released.find(cache => cache.name === "markdown.render");
		expect(releasedRender?.entries).toBeGreaterThan(0);
		expect(memoryCacheStats().every(cache => cache.entries === 0 && cache.bytes === 0)).toBe(true);

		// A reset drops derived rows only; the next render is identical.
		expect(renderMarkdown(source, 80, { theme, stream: true })).toEqual(first);
	});

	it("drops highlighted code rows", () => {
		const first = highlightCode("const answer = 42;\nconsole.log(answer);", "ts", theme);
		expect(first.length).toBeGreaterThan(0);
		const stats = memoryCacheStats();
		const highlight = stats.find(cache => cache.name === "highlight");
		expect(highlight).toBeDefined();
		expect(highlight!.entries).toBeGreaterThan(0);

		const released = resetMemoryCaches();
		expect(released.find(cache => cache.name === "highlight")?.entries).toBeGreaterThan(0);
		expect(memoryCacheStats().find(cache => cache.name === "highlight")?.entries).toBe(0);
		expect(highlightCode("const answer = 42;\nconsole.log(answer);", "ts", theme)).toEqual(first);
	});
});
