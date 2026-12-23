import { describe, expect, test } from "bun:test";
import { richMarkdownToPlainMarkdown } from "../../src/text/markdown/rich";
import { renderMarkdownFrame } from "../../src/text/markdown/render";
import { loadThemeSync } from "../../src/theme";

describe("rich markdown degradation", () => {
	test("degrades callouts, details, tabs, columns, cards, timeline and stats", () => {
		const source = [
			"> [!WARNING]",
			"> check the migration",
			"",
			":::callout note Read me",
			"Body text.",
			":::",
			"",
			"<details><summary>More context</summary>Hidden body</details>",
			"",
			":::tabs",
			":::tab First",
			"first body",
			":::",
			":::tab Second",
			"second body",
			":::",
			":::",
			"",
			":::columns",
			":::column",
			"left",
			":::",
			":::column",
			"right",
			":::",
			":::",
			"",
			":::cards",
			":::card Card A",
			"card body",
			":::",
			":::",
			"",
			":::timeline",
			"- [done] Ship — released",
			":::",
			"",
			":::stats",
			"- Before: 12 -> 18 (+50%)",
			":::",
		].join("\n");
		const plain = richMarkdownToPlainMarkdown(source);
		expect(plain).toContain("> **Warning**");
		expect(plain).toContain("> **Read me**");
		expect(plain).toContain("Body text.");
		expect(plain).toContain("**More context**");
		expect(plain).toContain("Hidden body");
		expect(plain).toContain("### First");
		expect(plain).toContain("### Second");
		expect(plain).toContain("left");
		expect(plain).toContain("right");
		expect(plain).toContain("**Card A**");
		expect(plain).toContain("1. [done] Ship — released");
		expect(plain).toContain("- **Before**: 12 → 18 (+50%)");
		expect(plain).not.toContain(":::");
	});

	test("omits raw inline SVG instead of passing markup to the terminal renderer", () => {
		const plain = richMarkdownToPlainMarkdown('```svg\n<svg onload="alert(1)"><script>bad()</script></svg>\n```');
		expect(plain).toContain("[inline SVG omitted");
		expect(plain).not.toContain("<script");
		expect(plain).not.toContain("onload");
		expect(plain).not.toContain("<svg");
	});

	test("stays tolerant of unclosed containers during streaming", () => {
		expect(() => richMarkdownToPlainMarkdown(":::tabs\n:::tab One\npartial")).not.toThrow();
		expect(richMarkdownToPlainMarkdown(":::callout\npartial")).toContain("partial");
	});

	test("degrades callout shorthand without dropping title words or quotes", () => {
		const plain = richMarkdownToPlainMarkdown(
			[
				":::warning Disk full",
				"Free space first.",
				":::",
				"",
				":::note Title",
				"note body",
				":::",
				"",
				':::warning "Disk full"',
				"quoted body",
				":::",
				"",
				":::callout note Read me",
				"generic body",
				":::",
			].join("\n"),
		);
		expect(plain).toContain("> **Disk full**");
		expect(plain).not.toContain("> **full**");
		expect(plain).toContain("> **Title**");
		expect(plain).toContain("> **Read me**");
		expect(plain).not.toContain('**"Disk full"**');
		expect(plain).toContain("> quoted body");
	});

	test("keeps rich syntax inside longer and titled fences literal", () => {
		const source = [
			'````markdown title="Example"',
			"```ts",
			":::warning Not a callout",
			":::</details>",
			"<details><summary>Not details</summary>body</details>",
			"[docs]: https://evil.example/x",
			"```",
			"````",
			"",
			"After fence stays prose.",
		].join("\n");
		const plain = richMarkdownToPlainMarkdown(source);
		expect(plain).toContain(":::warning Not a callout");
		expect(plain).toContain("<details><summary>Not details</summary>body</details>");
		expect(plain).toContain("[docs]: https://evil.example/x");
		expect(plain).not.toContain("> **Not a callout**");
		expect(plain).not.toContain("**Not details**");
		expect(plain).toContain("After fence stays prose.");

		const tilde = richMarkdownToPlainMarkdown(
			['~~~json title="demo"', ":::note literal", ":::", "~~~", "after tilde"].join("\n"),
		);
		expect(tilde).toContain(":::note literal");
		expect(tilde).not.toContain("> **");
		expect(tilde).toContain("after tilde");
	});

	test("requires closing fences to match opener character and length", () => {
		const plain = richMarkdownToPlainMarkdown(["````text", "```", "still code", "````", "after fence"].join("\n"));
		expect(plain).toContain("still code");
		expect(plain).toContain("after fence");
		expect(plain.match(/```text/g) ?? []).toHaveLength(1);
	});

	test("omits svg from longer titled fences", () => {
		const plain = richMarkdownToPlainMarkdown(
			['````svg title="picture"', '<svg onload="x"><script>bad()</script></svg>', "````", "after svg"].join("\n"),
		);
		expect(plain).toContain("[inline SVG omitted");
		expect(plain).not.toContain("<svg");
		expect(plain).not.toContain("<script");
		expect(plain).toContain("after svg");
	});

	test("preserves prose surrounding inline details", () => {
		const plain = richMarkdownToPlainMarkdown("Intro <details><summary>More</summary>Hidden</details> outro");
		const positions = ["Intro", "**More**", "Hidden", "outro"].map(part => plain.indexOf(part));
		expect(positions.every(index => index >= 0)).toBe(true);
		expect(positions).toEqual([...positions].sort((a, b) => a - b));
	});

	test("keeps literal ::: and references inside fenced code untouched", () => {
		const plain = richMarkdownToPlainMarkdown(
			["```text", ":::note", "body text", ":::", "[docs]: https://evil.example/x", "```"].join("\n"),
		);
		expect(plain).toContain(":::note");
		expect(plain).toContain("[docs]: https://evil.example/x");
		expect(plain).not.toContain("> **");
	});

	test("keeps file and internal links readable in plain markdown", () => {
		const source = "See [src](file:src/a.ts:12), [local](local://PLAN.md) and [artifact](artifact://3).";
		expect(richMarkdownToPlainMarkdown(source)).toBe(source);
	});

	test("streams rich containers without leaking syntax or rewriting settled rows", () => {
		const documents = [
			["# Report", "", ":::warning Disk full", "Body **text** here.", ":::", "", "Done."],
			["# T", "", ":::tabs", ":::tab First", "left", ":::", ":::tab Second", "right", ":::", ":::", "", "End."],
			[":::stats", "- Build: 12 -> 18 (+50%)", "- Tests: 40", ":::", "", "tail"],
			["Intro", "", "```svg", '<svg><circle r="1"/></svg>', "```", "", "Done."],
		];
		const options = { theme: loadThemeSync("dark"), paddingX: 1, stream: true };
		for (const lines of documents) {
			const source = lines.join("\n");
			const settled = renderMarkdownFrame(source, 40, options).rows;
			for (let length = 0; length <= source.length; length++) {
				const frame = renderMarkdownFrame(source.slice(0, length), 40, options);
				const shown = frame.rows.join("\n");
				// The degraded stream must never show raw rich syntax or markup.
				expect(shown, source.slice(0, length)).not.toContain(":::");
				expect(shown, source.slice(0, length)).not.toContain("<svg");
				expect(shown, source.slice(0, length)).not.toContain("<details");
				// A row already reported stable may never change as more text arrives.
				for (let row = 0; row < Math.min(frame.stable, settled.length); row++) {
					expect(frame.rows[row], `${source.slice(0, length)} row ${row}`).toBe(settled[row]);
				}
			}
		}
	});
});
