// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarkdownView } from "./markdown";

function render(text: string): string {
    return renderToStaticMarkup(<MarkdownView text={text} />);
}

describe("markdown inline math", () => {
    it("renders $...$ as an escaped code fallback", () => {
        const markup = render("Mass-energy: $E=mc^2$ is famous.");
        expect(markup).toContain('<code class="tsp-md-code tsp-md-math">E=mc^2</code>');
        expect(markup).toContain("Mass-energy:");
    });

    it("escapes markup inside math instead of emitting HTML", () => {
        const markup = render("$<script>alert(1)</script>$");
        expect(markup).toContain("tsp-md-math");
        expect(markup).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
        expect(markup).not.toContain("<script>");
    });

    it("leaves currency amounts and escaped dollars alone", () => {
        const markup = render("Cost is $5 and $10, or \\$20.");
        expect(markup).not.toContain("tsp-md-math");
        expect(markup).toContain("$5 and $10");
        expect(markup).toContain("$20");
    });
});

describe("markdown task lists", () => {
    it("renders disabled checkboxes and strips the task markers", () => {
        const markup = render("- [x] shipped\n- [X] verified\n- [ ] pending\n- plain item");
        expect((markup.match(/type="checkbox"/g) ?? []).length).toBe(3);
        expect((markup.match(/checked=""/g) ?? []).length).toBe(2);
        expect((markup.match(/disabled=""/g) ?? []).length).toBe(3);
        expect(markup).toContain("shipped");
        expect(markup).toContain("pending");
        expect(markup).toContain("plain item");
        expect(markup).not.toContain("[x]");
        expect(markup).not.toContain("[ ]");
    });

    it("supports tasks in ordered lists", () => {
        const markup = render("1. [ ] first\n2. [x] second");
        expect(markup).toContain("<ol");
        expect((markup.match(/type="checkbox"/g) ?? []).length).toBe(2);
        expect((markup.match(/checked=""/g) ?? []).length).toBe(1);
    });
});

describe("markdown reference links", () => {
    it("resolves full, collapsed, case-insensitive and shortcut references", () => {
        const markup = render(
            [
                "[full][docs], [collapsed][], [shortcut], and [DOCS].",
                "",
                "[docs]: https://example.com/docs",
                "[collapsed]: https://example.com/collapsed",
                "[shortcut]: https://example.com/shortcut",
            ].join("\n")
        );
        expect(markup).toContain('href="https://example.com/docs"');
        expect(markup).toContain('href="https://example.com/collapsed"');
        expect(markup).toContain('href="https://example.com/shortcut"');
        expect((markup.match(/href="https:\/\/example\.com\/docs"/g) ?? []).length).toBe(2);
        expect(markup).not.toContain("[docs]:");
        expect(markup).not.toContain("[shortcut]:");
    });

    it("threads definitions into headings, lists and tables", () => {
        const markup = render(
            [
                "## See [docs]",
                "",
                "- item [docs]",
                "",
                "| Ref | Note |",
                "| --- | --- |",
                "| [docs] | ok |",
                "",
                "[docs]: https://example.com/docs",
            ].join("\n")
        );
        expect(markup).toContain('<h2 class="tsp-md-heading" data-level="2"');
        expect(markup).toContain("<li");
        expect(markup).toContain("<td");
        expect((markup.match(/href="https:\/\/example\.com\/docs"/g) ?? []).length).toBe(3);
    });

    it("does not extract definitions from fenced code", () => {
        const markup = render(["```text", "[docs]: https://evil.example/x", "```", "", "See [docs]."].join("\n"));
        expect(markup).toContain("[docs]: https://evil.example/x");
        expect(markup).not.toContain('href="https://evil.example/x"');
    });

    it("rejects unsafe reference destinations", () => {
        const markup = render(["[bad][risky]", "", "[risky]: javascript:alert(1)"].join("\n"));
        expect(markup).not.toContain('href="javascript:');
        expect(markup).not.toContain("<a");
        expect(markup).toContain("[bad][risky]");
    });
});

describe("markdown setext headings", () => {
    it("renders === and --- underlines as level 1 and 2 headings", () => {
        const markup = render(["Release notes", "=============", "", "Status", "------"].join("\n"));
        expect(markup).toContain('<h1 class="tsp-md-heading" data-level="1"');
        expect(markup).toContain("Release notes</h1>");
        expect(markup).toContain('<h2 class="tsp-md-heading" data-level="2"');
        expect(markup).toContain("Status</h2>");
        expect(markup).not.toContain("tsp-md-rule");
    });

    it("joins wrapped setext heading text and keeps a lone rule a rule", () => {
        const markup = render(["A long", "wrapped title", "=============", "", "---"].join("\n"));
        expect(markup).toContain('<h1 class="tsp-md-heading" data-level="1"');
        expect(markup).toContain("A long wrapped title");
        expect(markup).toContain("tsp-md-rule");
    });
});

describe("markdown nested list content", () => {
    it("keeps nested lists and renders indented fenced code inside an item", () => {
        const markup = render(
            ["- parent", "  - child", "- run the suite:", "  ```bash", "  bun test", "  ```"].join("\n")
        );
        expect(markup).toContain('<ul class="tsp-md-list" data-depth="1"');
        expect(markup).toContain("child");
        expect(markup).toContain('data-lang="bash"');
        expect(markup).toContain("bun test");
        const itemStart = markup.indexOf("run the suite:");
        const preStart = markup.indexOf('<pre class="tsp-md-pre" data-lang="bash"');
        const itemEnd = markup.indexOf("</li>", itemStart);
        expect(itemStart).toBeGreaterThan(-1);
        expect(preStart).toBeGreaterThan(itemStart);
        expect(preStart).toBeLessThan(itemEnd);
    });

    it("renders a loose paragraph nested in an item", () => {
        const markup = render(["- item", "", "  continued paragraph"].join("\n"));
        expect(markup).toContain("item");
        expect(markup).toContain('<p class="tsp-md-paragraph">continued paragraph</p>');
    });
});

describe("markdown mermaid fences", () => {
    it("falls back to a labeled code block without emitting SVG", () => {
        const markup = render(
            ["```mermaid", "graph TD", "  A-->B", "```", "", "```js", "const a = 1;", "```"].join("\n")
        );
        expect(markup).toContain('class="tsp-md-mermaid"');
        expect(markup).toContain('data-lang="mermaid"');
        expect(markup).toContain("Mermaid diagram");
        expect(markup).toContain("graph TD");
        expect(markup).toContain('data-lang="js"');
        expect(markup).not.toContain("<svg");
        expect((markup.match(/class="tsp-md-mermaid"/g) ?? []).length).toBe(1);
    });
});

describe("markdown images", () => {
    it("renders alt text and captions without fetching or emitting src", () => {
        const markup = render('![Architecture](https://example.com/diagram.png "A diagram")');
        expect(markup).toContain('class="tsp-md-image"');
        expect(markup).toContain('role="img"');
        expect(markup).toContain('aria-label="Architecture"');
        expect(markup).toContain("Architecture");
        expect(markup).toContain("A diagram");
        expect(markup).not.toContain("<img");
        expect(markup).not.toContain("src=");
        expect(markup).not.toContain("example.com");
    });

    it("never surfaces an unsafe image URL", () => {
        const markup = render("![bad](javascript:alert(1))");
        expect(markup).toContain("bad");
        expect(markup).not.toContain("<img");
        expect(markup).not.toContain("javascript:");
    });
});

describe("markdown unsafe link destinations", () => {
    it("rejects javascript and data URLs while keeping safe destinations", () => {
        const markup = render(
            [
                "[inline](javascript:alert(1)) [data](data:text/html,<script>x</script>)",
                "[ok](https://example.com) [local](/docs) [mail](mailto:dev@example.com)",
            ].join("\n")
        );
        expect(markup).not.toContain('href="javascript:');
        expect(markup).not.toContain('href="data:');
        expect(markup).not.toContain("<script>");
        expect(markup).toContain('href="https://example.com"');
        expect(markup).toContain('target="_blank"');
        expect(markup).toContain('href="/docs"');
        expect(markup).toContain('href="mailto:dev@example.com"');
    });
});
