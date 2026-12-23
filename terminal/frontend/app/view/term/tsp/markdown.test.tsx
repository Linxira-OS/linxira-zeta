// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openLinkDestination, resolveMarkdownLink } from "../../../../../emain/emain-link-router";
import { activateMarkdownLink, classifyMarkdownHref, MarkdownView } from "./markdown";

function render(text: string): string {
    return renderToStaticMarkup(
        <MarkdownView
            text={text}
            mermaid={{ label: "Mermaid diagram", loading: "Rendering diagram…", error: "Diagram failed." }}
        />
    );
}

describe("markdown inline math", () => {
    it("renders $...$ with KaTeX", () => {
        const markup = render("Mass-energy: $E=mc^2$ is famous.");
        expect(markup).toContain('class="tsp-math"');
        expect(markup).toContain('class="katex"');
        expect(markup).toContain(">E=mc^2</annotation>");
        expect(markup).toContain("Mass-energy:");
        expect(markup).not.toContain("tsp-md-math");
    });

    it("escapes markup inside math instead of emitting HTML", () => {
        const markup = render("$<script>alert(1)</script>$");
        expect(markup).toContain('class="tsp-math"');
        expect(markup).not.toContain("<script>");
    });

    it("leaves currency amounts and escaped dollars alone", () => {
        const markup = render("Cost is $5 and $10, or \\$20.");
        expect(markup).not.toContain("tsp-math");
        expect(markup).toContain("$5 and $10");
        expect(markup).toContain("$20");
    });

    it("does not emit trusted links from math", () => {
        const markup = render("$\\href{javascript:alert(1)}{x}$");
        expect(markup).not.toContain("href=\"javascript:");
        expect(markup).not.toContain("<a ");
    });

    it("typesets math and latex fences as display math", () => {
        const markup = render(["```math", "\\frac{1}{2}", "```", "", "```latex", "x^2", "```"].join("\n"));
        expect((markup.match(/class="tsp-math tsp-math-display"/g) ?? []).length).toBe(2);
        expect(markup).toContain('data-math="display"');
        expect(markup).toContain("x^2");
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
    it("keeps an escaped source fallback until the lazy renderer runs", () => {
        const markup = render(
            ["```mermaid", "graph TD", "  A-->B", "```", "", "```js", "const a = 1;", "```"].join("\n")
        );
        expect(markup).toContain('class="tsp-md-mermaid"');
        expect(markup).toContain('data-lang="mermaid"');
        expect(markup).toContain('data-state="loading"');
        expect(markup).toContain("Mermaid diagram");
        expect(markup).toContain("graph TD");
        expect(markup).toContain('data-lang="js"');
        expect(markup).not.toContain("<svg");
        expect((markup.match(/class="tsp-md-mermaid"/g) ?? []).length).toBe(1);
    });
});

describe("markdown images", () => {
    it("renders a safe image source with alt text and caption", () => {
        const markup = render('![Architecture](https://example.com/diagram.png "A diagram")');
        expect(markup).toContain('class="tsp-md-image"');
        expect(markup).toContain("<img");
        expect(markup).toContain('src="https://example.com/diagram.png"');
        expect(markup).toContain('alt="Architecture"');
        expect(markup).toContain("A diagram");
        expect(markup).toContain("no-referrer");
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

describe("rich markdown blocks", () => {
    it("renders GitHub alerts and ::: callouts including inference badges", () => {
        const markup = render(
            [
                "> [!WARNING]",
                "> check the migration",
                "",
                ":::note Read me",
                "Callout body with `code`.",
                ":::",
                "",
                ":::inference",
                "This is inferred from the stack trace.",
                ":::",
            ].join("\n")
        );
        expect(markup).toContain('data-kind="warning"');
        expect(markup).toContain("check the migration");
        expect(markup).toContain('data-kind="note"');
        expect(markup).toContain("Read me");
        expect(markup).toContain('class="tsp-md-badge tsp-md-inference"');
        expect(markup).toContain("INFERENCE");
    });

    it("renders details, tabs, columns, cards, timeline and stats blocks", () => {
        const markup = render(
            [
                "<details>",
                "<summary>More context</summary>",
                "Hidden body",
                "</details>",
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
                "- [done] Ship — already released",
                "- [active] Verify — in progress",
                ":::",
                "",
                ":::stats",
                "- Before: 12 -> 18 (+50%)",
                "- Coverage: 91%",
                ":::",
            ].join("\n")
        );
        expect(markup).toContain('class="tsp-md-details"');
        expect(markup).toContain("More context");
        expect(markup).toContain('class="tsp-md-tabs"');
        expect(markup).toContain("First");
        expect(markup).toContain('class="tsp-md-columns"');
        expect(markup).toContain("left");
        expect(markup).toContain('class="tsp-md-cards"');
        expect(markup).toContain("Card A");
        expect(markup).toContain('data-status="done"');
        expect(markup).toContain('data-status="active"');
        expect(markup).toContain('class="tsp-md-stats"');
        expect(markup).toContain("→");
        expect(markup).toContain("+50%");
    });

    it("sanitizes inline SVG and falls back when executable markup is present", () => {
        const safe = render("```svg\n<svg viewBox=\"0 0 10 10\"><circle cx=\"5\" cy=\"5\" r=\"4\"/></svg>\n```");
        expect(safe).toContain('class="tsp-md-svg"');
        expect(safe).toContain("<circle");
        expect(safe).not.toContain("onload");

        const malicious = render(
            [
                "```svg",
                '<svg onload="alert(1)"><script>alert(2)</script><foreignObject><body xmlns="http://www.w3.org/1999/xhtml">x</body></foreignObject><a href="https://evil.example/x"><text>bad</text></a></svg>',
                "```",
            ].join("\n")
        );
        expect(malicious).not.toContain("<script>");
        expect(malicious).not.toContain("onload=");
        expect(malicious).not.toContain("foreignObject");
        expect(malicious).not.toContain("evil.example");
        expect(malicious).not.toContain('href="https://evil.example');

        const slashEvent = render('```svg\n<svg/onload="alert(1)"><rect width="1" height="1"/></svg>\n```');
        expect(slashEvent).toContain('data-svg-rejected="true"');
        expect(slashEvent).not.toContain("<svg");
        const animation = render(
            '```svg\n<svg><a href="#safe"><animate attributeName="href" values="javascript:alert(1)"/><text>safe</text></a></svg>\n```',
        );
        expect(animation).not.toContain("<animate");
        expect(animation).not.toContain("javascript:");
        const entity = render('```svg\n<svg><!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><text>x</text></svg>\n```');
        expect(entity).toContain('data-svg-rejected="true"');
        expect(entity).not.toContain("<svg");
    });

    it("rejects unclosed, self-closing and attribute-borne SVG escape hatches", () => {
        // A rejected figure falls back to inert source text: the payload may stay
        // readable, but it must never become markup.
        const inert = (markup: string) => {
            expect(markup).toContain('data-svg-rejected="true"');
            expect(markup).not.toContain("<svg");
            expect(markup).not.toContain("<img");
            expect(markup).not.toContain('src="https://evil.example');
        };

        // An unclosed <foreignObject> used to swallow the figure and hand the
        // HTML inside it back to the DOM as live markup.
        inert(render('```svg\n<svg><foreignObject><img src="https://evil.example/x.png"></svg>\n```'));

        // A self-closing <foreignObject> used to leave the trailing HTML live.
        const selfClosingForeignObject = render(
            '```svg\n<svg><foreignObject/><img src="https://evil.example/x.png"/></svg>\n```'
        );
        expect(selfClosingForeignObject).not.toContain("<img");
        expect(selfClosingForeignObject).not.toContain('src="https://evil.example');

        // `<img src>` is not an SVG element, so it leaves no trace at all.
        const svgImg = render('```svg\n<svg><img src="https://evil.example/x.png"/></svg>\n```');
        expect(svgImg).not.toContain("<img");
        expect(svgImg).not.toContain('src="https://evil.example');

        // <style> carries CSS `url()` and `@import`, so it is dropped with its body.
        const styleElement = render(
            '```svg\n<svg><style>.a{fill:url(https://evil.example/x.png)}</style><rect class="a"/></svg>\n```'
        );
        expect(styleElement).not.toContain("evil.example");
        expect(styleElement).not.toContain("<style");
        expect(styleElement).toContain("<rect");

        // Paint-server references on presentation attributes obey the same
        // same-document rule as an inline `style` value.
        const paintServer = render(
            '```svg\n<svg><rect fill="url(https://evil.example/x.png#a)" filter="url(//evil.example/x.svg#f)"/></svg>\n```'
        );
        expect(paintServer).not.toContain("evil.example");

        // Mismatched close tags mean the figure is malformed, not silently repaired.
        const mismatched = render("```svg\n<svg><g><rect/></svg>\n```");
        expect(mismatched).toContain('data-svg-rejected="true"');

        // An unknown attribute is dropped rather than forwarded to the DOM.
        const unknownAttribute = render(
            '```svg\n<svg><rect data-shell="rm -rf /" width="1" height="1"/></svg>\n```'
        );
        expect(unknownAttribute).not.toContain("data-shell");
        expect(unknownAttribute).toContain("<rect");

        const safeSameDocument = render('```svg\n<svg><rect style="fill:url(#g)" width="1"/></svg>\n```');
        expect(safeSameDocument).toContain('style="fill:url(#g)"');
        expect(safeSameDocument).toContain("<rect");
    });

    it("highlights diff lines, renders media tags and links file:line references", () => {
        const markup = render(
            [
                "```diff",
                "@@ -1 +1 @@",
                "-old",
                "+new",
                "```",
                "",
                "See packages/coding-agent/src/session/agent-session.ts:3287:12 and ![shot](https://example.com/a.png).",
                "",
                "![clip](https://example.com/demo.mp4)",
            ].join("\n")
        );
        expect(markup).toContain('data-diff="remove"');
        expect(markup).toContain('data-diff="add"');
        expect(markup).toContain('class="tsp-md-file-link"');
        expect(markup).toContain('data-file="packages/coding-agent/src/session/agent-session.ts"');
        expect(markup).toContain('data-line="3287"');
        expect(markup).toContain("<img");
        expect(markup).toContain("<video");
    });

    it("stays tolerant of unclosed rich containers while streaming", () => {
        expect(() => render(":::tabs\n:::tab One\npartial")).not.toThrow();
        expect(render(":::callout\npartial")).toContain("partial");
    });

    it("accepts tagged callouts, quoted titles and generic callout syntax", () => {
        const markup = render(
            [
                ":::warning Disk full",
                "Free space first.",
                ":::",
                "",
                ':::note "Quoted title"',
                "Body",
                ":::",
                "",
                ":::callout note Read me",
                "generic body",
                ":::",
            ].join("\n")
        );
        expect(markup).toContain('data-kind="warning"');
        expect(markup).toContain("Disk full");
        expect(markup).not.toContain(">full<");
        expect(markup).toContain("Quoted title");
        expect(markup).not.toContain("&quot;Quoted title&quot;");
        expect(markup).toContain('data-kind="note"');
        expect(markup).toContain("Read me");
    });

    it("renders one inference badge without a duplicate default title", () => {
        const markup = render(":::inference\nReasoning.\n:::");
        expect((markup.match(/class="tsp-md-badge tsp-md-inference"/g) ?? []).length).toBe(1);
        expect(markup).not.toContain("tsp-md-callout-title");
        expect(markup).toContain("Reasoning.");

        const custom = render(":::inference Likely cause\nReasoning.\n:::");
        expect(custom).toContain("Likely cause");
        expect((custom.match(/tsp-md-badge tsp-md-inference/g) ?? []).length).toBe(1);

        const alert = render("> [!INFERENCE]\n> Reasoning.");
        expect(alert).not.toContain("tsp-md-callout-title");
        expect((alert.match(/tsp-md-badge tsp-md-inference/g) ?? []).length).toBe(1);
    });

    it("preserves prose surrounding inline details", () => {
        const markup = render("Before <details><summary>More</summary>Hidden</details> after");
        const before = markup.indexOf("Before");
        const details = markup.indexOf('class="tsp-md-details"');
        const after = markup.indexOf("after");
        expect(before).toBeGreaterThan(-1);
        expect(details).toBeGreaterThan(before);
        expect(after).toBeGreaterThan(details);
        expect(markup).toContain("More");
        expect(markup).toContain("Hidden");
    });

    it("renders nested lists, code and tables inside blockquotes as blocks", () => {
        const markup = render(
            [
                "> Intro",
                ">",
                "> - one",
                "> - two",
                ">",
                "> ```js",
                "> const x = 1;",
                "> ```",
                ">",
                "> | A | B |",
                "> | --- | --- |",
                "> | 1 | 2 |",
            ].join("\n")
        );
        const quoteStart = markup.indexOf('<blockquote class="tsp-md-quote">');
        const quoteEnd = markup.indexOf("</blockquote>", quoteStart);
        expect(quoteStart).toBeGreaterThan(-1);
        const quote = markup.slice(quoteStart, quoteEnd);
        expect(quote).toContain("<p");
        expect(quote).toContain("<ul");
        expect(quote).toContain("<li");
        expect(quote).toContain('data-lang="js"');
        expect(quote).toContain("const x = 1;");
        expect(quote).toContain("<table");
        expect(quote).toContain(">1<");
    });

    it("uses each nested list level's ordered/unordered kind", () => {
        const markup = render(
            ["- bullet", "  1. first", "  2. second", "- other", "", "1. numbered", "  - child"].join("\n")
        );
        expect(markup).toContain('<ul class="tsp-md-list" data-depth="0"');
        expect(markup).toContain('<ol class="tsp-md-list" data-depth="1"');
        expect(markup).toContain('<ol class="tsp-md-list" data-depth="0"');
        expect(markup).toContain('<ul class="tsp-md-list" data-depth="1"');
        expect(markup).toContain("first");
        expect(markup).toContain("child");
    });

    it("renders local and artifact images as readable attachment fallbacks", () => {
        const markup = render(
            "![plan](local://plans/v2.png) and ![log](artifact://3) and ![shot](file:///C:/shots/a.png)"
        );
        expect(markup).not.toMatch(/ src="local:/);
        expect(markup).not.toMatch(/ src="artifact:/);
        expect(markup).toContain('data-src="local://plans/v2.png"');
        expect(markup).toContain("plan");
        expect(markup).toContain('data-src="artifact://3"');
        expect(markup).toContain('src="file:///C:/shots/a.png"');
    });
});

describe("rich markdown fences and link routing", () => {
    it("parses variable fences and does not interpret syntax or references inside code", () => {
        const markup = render(
            [
                '````ts title="Example"',
                "```inner",
                ":::warning Not a callout",
                "[docs]: https://evil.example/x",
                "<details><summary>Not details</summary>x</details>",
                "```",
                "````",
                "",
                "After fence",
                "",
                "[link][docs]",
            ].join("\n")
        );
        expect(markup).toContain('data-lang="ts"');
        expect(markup).toContain(":::warning Not a callout");
        expect(markup).toContain("[docs]: https://evil.example/x");
        expect(markup).toContain("&lt;details&gt;");
        expect(markup).not.toContain('data-kind="warning"');
        expect(markup).not.toContain("tsp-md-details");
        expect(markup).not.toContain('href="https://evil.example/x"');
        expect(markup).toContain("[link][docs]");
        expect(markup).toContain("After fence");
    });

    it("requires closing fences to match opener character and length", () => {
        const markup = render(["````text", "```", "still code", "````", "after"].join("\n"));
        expect(markup).toContain("still code");
        expect(markup).toContain("after");
        expect((markup.match(/class="tsp-md-pre"/g) ?? []).length).toBe(1);
        expect(markup).toContain("tsp-md-paragraph");
    });

    it("keeps literal ::: inside tilde and backtick fences", () => {
        for (const source of [
            ["~~~text", ":::note Not callout", ":::", "~~~"].join("\n"),
            ["```text", ":::warning Not callout", ":::", "```"].join("\n"),
        ]) {
            const markup = render(source);
            expect(markup).toContain("Not callout");
            expect(markup).not.toContain("tsp-md-callout");
            expect(markup).not.toContain("data-kind=");
        }
    });

    it("renders safe file, local, artifact and relative hrefs and rejects unsafe schemes", () => {
        const markup = render(
            [
                "[ref](file:src/a.ts:12:3)",
                "[abs](file:///C:/repo/a.ts:10)",
                "[local](local://plans/v2.md)",
                "[artifact](artifact://3)",
                "[rel](docs/plan.md)",
                "[js](javascript:alert(1))",
                "[data](data:text/html,<script>x</script>)",
                "[proto](//evil.example/x)",
                "See src/file.ts:9:4.",
            ].join(" ")
        );
        expect(markup).toContain('href="file:src/a.ts:12:3"');
        expect(markup).toContain('href="file:///C:/repo/a.ts:10"');
        expect(markup).toContain('href="local://plans/v2.md"');
        expect(markup).toContain('href="artifact://3"');
        expect(markup).toContain('href="docs/plan.md"');
        expect(markup).not.toContain('href="javascript:');
        expect(markup).not.toContain('href="data:');
        expect(markup).not.toContain('href="//evil');
        expect(markup).toContain('data-file="src/file.ts"');
        expect(markup).toContain('data-line="9"');
        expect(markup).toContain('data-column="4"');
    });

    it("routes safe clicks through the bridge and rejects unsafe destinations", () => {
        const opened: string[] = [];
        const env = {
            openExternal: (url: string) => opened.push(`external:${url}`),
            openMarkdownLink: (href: string) => opened.push(`markdown:${href}`),
        };
        expect(classifyMarkdownHref("javascript:alert(1)")).toBeUndefined();
        expect(classifyMarkdownHref("data:text/html,<script>")).toBeUndefined();
        expect(classifyMarkdownHref("data:image/png;base64,AA")).toBeUndefined();
        expect(classifyMarkdownHref("//evil.example/x")).toBeUndefined();
        expect(classifyMarkdownHref("file:src/a.ts:12:3")).toMatchObject({
            kind: "file",
            path: "src/a.ts",
            line: 12,
            column: 3,
            relative: true,
        });
        expect(classifyMarkdownHref("local://notes/plan.md")).toMatchObject({
            kind: "internal",
            scheme: "local",
            path: "notes/plan.md",
        });
        expect(classifyMarkdownHref("artifact://3")).toMatchObject({
            kind: "internal",
            scheme: "artifact",
            path: "3",
        });
        expect(classifyMarkdownHref("docs/plan.md")).toMatchObject({ kind: "relative", path: "docs/plan.md" });

        expect(activateMarkdownLink("https://example.com/a", env)).toBe(true);
        expect(activateMarkdownLink("file:src/a.ts:12:3", env)).toBe(true);
        expect(activateMarkdownLink("local://notes/plan.md", env)).toBe(true);
        expect(activateMarkdownLink("artifact://3", env)).toBe(true);
        expect(activateMarkdownLink("docs/plan.md", env)).toBe(true);
        expect(activateMarkdownLink("javascript:alert(1)", env)).toBe(false);
        expect(activateMarkdownLink("data:image/png;base64,AA", env)).toBe(false);
        expect(activateMarkdownLink("#section", env)).toBe(false);
        expect(opened).toEqual([
            "external:https://example.com/a",
            "markdown:file:src/a.ts:12:3",
            "markdown:local://notes/plan.md",
            "markdown:artifact://3",
            "markdown:docs/plan.md",
        ]);
    });

    it("keeps unsafe link destinations readable as plain text", () => {
        const markup = render("[bad](javascript:alert(1))");
        expect(markup).toContain("[bad](javascript:alert(1))");
        expect(markup).not.toContain("<a");
    });
});

describe("electron markdown link router", () => {
    let root = "";
    let options: Parameters<typeof resolveMarkdownLink>[1];
    let workspace = "";

    beforeAll(async () => {
        root = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-md-link-"));
        workspace = path.join(root, "workspace");
        const home = path.join(root, "home");
        const zeta = path.join(home, ".zeta");
        const session = path.join(zeta, "agent", "sessions", "project", "session-1");
        await fs.mkdir(path.join(workspace, "docs"), { recursive: true });
        await fs.mkdir(path.join(session, "local"), { recursive: true });
        await fs.writeFile(path.join(workspace, "docs", "plan.md"), "# Plan\n");
        await fs.writeFile(path.join(session, "local", "PLAN.md"), "# Local plan\n");
        await fs.writeFile(path.join(session, "3.bash.log"), "artifact\n");
        await fs.writeFile(path.join(root, "outside.txt"), "outside\n");
        options = {
            cwd: workspace,
            homeDir: home,
            dataDir: path.join(root, "data"),
            configDir: path.join(root, "config"),
            tempDir: path.join(root, "temp"),
            zetaDir: zeta,
        };
    });

    afterAll(async () => {
        if (root) await fs.rm(root, { recursive: true, force: true });
    });

    it("resolves safe file, relative, local and artifact links to contained files", async () => {
        const relative = await resolveMarkdownLink("docs/plan.md:12:3", options);
        expect(relative).toEqual({ kind: "file", path: await fs.realpath(path.join(workspace, "docs", "plan.md")) });

        const fileUrl = await resolveMarkdownLink("file:docs/plan.md:12", options);
        expect(fileUrl).toEqual(relative);

        const local = await resolveMarkdownLink("local://PLAN.md", options);
        expect(local).toEqual({
            kind: "file",
            path: await fs.realpath(path.join(root, "home", ".zeta", "agent", "sessions", "project", "session-1", "local", "PLAN.md")),
        });

        const artifact = await resolveMarkdownLink("artifact://3", options);
        expect(artifact).toEqual({
            kind: "file",
            path: await fs.realpath(path.join(root, "home", ".zeta", "agent", "sessions", "project", "session-1", "3.bash.log")),
        });

        const external = await resolveMarkdownLink("https://example.com/docs", options);
        expect(external).toEqual({ kind: "external", url: "https://example.com/docs" });
    });

    it("rejects traversal, unsafe schemes and paths outside containment roots", async () => {
        expect(await resolveMarkdownLink("../outside.txt", options)).toBeUndefined();
        expect(await resolveMarkdownLink("file:../outside.txt", options)).toBeUndefined();
        expect(await resolveMarkdownLink("file:local://note", options)).toBeUndefined();
        expect(await resolveMarkdownLink("javascript:alert(1)", options)).toBeUndefined();
        expect(await resolveMarkdownLink("data:text/html,<script>x</script>", options)).toBeUndefined();
        expect(await resolveMarkdownLink("//evil.example/x", options)).toBeUndefined();
        expect(await resolveMarkdownLink("local://../outside.txt", options)).toBeUndefined();
        const outsideUrl = `file:///${path.join(root, "outside.txt").replace(/\\/g, "/")}`;
        expect(await resolveMarkdownLink(outsideUrl, options)).toBeUndefined();
    });

    it("opens external and contained file destinations through the shell bridge", async () => {
        const calls: string[] = [];
        const shell = {
            openExternal: (url: string) => {
                calls.push(`external:${url}`);
            },
            openPath: (filePath: string) => {
                calls.push(`path:${filePath}`);
            },
        };
        expect(await openLinkDestination(shell, "https://example.com/a", options)).toBe(true);
        expect(await openLinkDestination(shell, "docs/plan.md", options)).toBe(true);
        expect(await openLinkDestination(shell, "javascript:alert(1)", options)).toBe(false);
        expect(calls).toEqual([
            "external:https://example.com/a",
            `path:${await fs.realpath(path.join(workspace, "docs", "plan.md"))}`,
        ]);
    });
});
