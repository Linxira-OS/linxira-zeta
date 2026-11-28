// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TspHostNode, TspSurfaceSnapshot } from "./host";
import { toTspDocument } from "./mount";
import type { TspDocument, TspNode, TspSurfaceEvent } from "./render-types";
import {
    TspSurface,
    ansiSegments,
    applyScroll,
    buildButtonActionEvent,
    buildEditorEvents,
    diffText,
    emitButtonAction,
    emitEditorChange,
    revealElement,
    scrollNodeIntoDirection,
} from "./renderer";

function node(id: string, kind: string, props: Record<string, unknown> = {}, children: TspNode[] = []): TspNode {
    return { id, kind, props, children };
}

function makeDoc(roots: TspNode[]): TspDocument {
    const nodes = new Map<string, TspNode>();
    const visit = (item: TspNode) => {
        nodes.set(item.id, item);
        item.children.forEach(visit);
    };
    roots.forEach(visit);
    return { rootIds: roots.map((root) => root.id), nodes };
}

function render(roots: TspNode[]): string {
    return renderToStaticMarkup(<TspSurface doc={makeDoc(roots)} />);
}

describe("TspSurface text and spans", () => {
    it("renders semantic span tokens and escapes untrusted text", () => {
        const markup = render([
            node("t1", "text", {
                spans: [
                    { t: "muted run", s: "muted strong" },
                    { t: "<script>alert(1)</script>", s: "error" },
                    { t: "docs", href: "https://example.com/a?b=<c>" },
                    { t: "bad", href: "javascript:alert(1)" },
                ],
            }),
        ]);
        expect(markup).toContain("tsp-tok-muted");
        expect(markup).toContain("tsp-tok-strong");
        expect(markup).toContain("tsp-tok-error");
        expect(markup).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
        expect(markup).not.toContain("<script>");
        expect(markup).toContain('href="https://example.com/a?b=&lt;c&gt;"');
        expect(markup).not.toContain("javascript:");
    });

    it("renders a plain text node with its wrapping policy and line clamp", () => {
        const markup = render([node("t2", "text", { text: "hello", wrap: "char", lines: 2, truncate: "end" })]);
        expect(markup).toContain("tsp-wrap-char");
        expect(markup).toContain("tsp-truncate-end");
        expect(markup).toContain("-webkit-line-clamp:2");
        expect(markup).toContain("hello");
    });
});

describe("TspSurface layout", () => {
    it("marks the main/dock/layer/side regions and flattens the document root", () => {
        const markup = render([
            node("root", "col", {}, [
                node("main", "col", {}, [node("t1", "text", { text: "transcript" })]),
                node("dock", "col", {}, [node("t2", "text", { text: "composer" })]),
                node("side", "col", {}, [node("t3", "text", { text: "sidebar" })]),
                node("layer", "col", {}, []),
            ]),
        ]);
        expect(markup).toContain('data-tsp-region="main"');
        expect(markup).toContain('data-tsp-region="dock"');
        expect(markup).toContain('data-tsp-region="side"');
        expect(markup).toContain('data-tsp-region="layer"');
        expect(markup).toContain("sidebar");
        // The synthetic document root is not a layout box of its own.
        expect(markup).not.toContain('data-tsp-id="root"');
    });

    it("leaves a document without a side region in the single-column layout", () => {
        const markup = render([
            node("root", "col", {}, [
                node("main", "col", {}, [node("t1", "text", { text: "transcript" })]),
                node("dock", "col", {}, [node("t2", "text", { text: "composer" })]),
                node("layer", "col", {}, []),
            ]),
        ]);
        expect(markup).toContain('data-tsp-region="main"');
        expect(markup).not.toContain('data-tsp-region="side"');
    });

    it("drops an empty side region so a hidden sidebar does not reserve a column", () => {
        const markup = render([
            node("root", "col", {}, [
                node("main", "col", {}, [node("t1", "text", { text: "transcript" })]),
                node("dock", "col", {}, [node("t2", "text", { text: "composer" })]),
                node("side", "col", {}, []),
                node("layer", "col", {}, []),
            ]),
        ]);
        expect(markup).toContain('data-tsp-region="main"');
        expect(markup).not.toContain('data-tsp-region="side"');
    });

    it("keeps nested rows and columns with TSP spacing and growth", () => {
        const markup = render([
            node("col", "col", { gap: "md", grow: 1, align: "stretch" }, [
                node("row", "row", { gap: "sm", justify: "between", wrap: true }, [
                    node("a", "text", { text: "left" }),
                    node("b", "text", { text: "right" }),
                ]),
            ]),
        ]);
        expect(markup).toContain("tsp-col tsp-gap-md tsp-align-stretch");
        expect(markup).toContain("tsp-row tsp-gap-sm tsp-justify-between tsp-wrap");
        expect(markup).toContain("flex-grow:1");
        expect(markup.indexOf("left")).toBeLessThan(markup.indexOf("right"));
    });

    it("skips hidden nodes", () => {
        const markup = render([node("hidden", "text", { text: "invisible", hidden: true })]);
        expect(markup).not.toContain("invisible");
    });
});

describe("TspSurface markdown", () => {
    it("renders headings, code, tables, lists and safe links", () => {
        const md = [
            "## Release notes",
            "",
            "A **bold** sentence with `code` and a [link](https://example.com).",
            "",
            "```bash",
            "bun test",
            "```",
            "",
            "| Name | Status |",
            "| :--- | ---: |",
            "| build | ok |",
            "",
            "- one",
            "- two",
            "",
            "<script>alert(1)</script>",
        ].join("\n");
        const markup = render([node("md", "md", { text: md })]);
        expect(markup).toContain("<h2");
        expect(markup).toContain("Release notes");
        expect(markup).toContain("tsp-md-strong");
        expect(markup).toContain("tsp-md-code");
        expect(markup).toContain('href="https://example.com"');
        expect(markup).toContain("tsp-md-pre");
        expect(markup).toContain("bun test");
        expect(markup).toContain("tsp-md-table");
        expect(markup).toContain("<ul");
        expect(markup).toContain("&lt;script&gt;");
        expect(markup).not.toContain("<script>");
    });
});

describe("TspSurface data kinds", () => {
    it("renders table headers, cells and alignment", () => {
        const markup = render([
            node("table", "table", {
                cols: [
                    { id: "name", head: "Name", align: "start" },
                    { id: "status", head: "Status", align: "end" },
                ],
                rows: [
                    { id: "r1", cells: { name: "build", status: "ok" } },
                    { id: "r2", cells: { name: "lint", status: "warn" } },
                ],
            }),
        ]);
        expect(markup).toContain('role="table"');
        expect(markup).toContain("<th");
        expect(markup).toContain("Name");
        expect(markup).toContain("build");
        expect(markup).toContain('data-align="end"');
        expect(markup).toContain("warn");
    });

    it("renders list options, selected state and empty state", () => {
        const markup = render([
            node("list", "list", { selected: "i2" }, [
                node("i1", "item", { label: "first", detail: "one" }),
                node("i2", "item", { label: "second", detail: "two" }),
            ]),
            node("empty-list", "list", { empty: "No sessions" }),
        ]);
        expect(markup).toContain('role="listbox"');
        expect(markup).toContain('role="option"');
        expect(markup).toContain('aria-selected="true"');
        expect(markup).toContain("first");
        expect(markup).toContain("No sessions");
    });

    it("keeps the guest-filtered picker order and shows disabled scopes", () => {
        const markup = render([
            node("picker", "picker", {
                query: "zzz",
                items: [{ id: "m1", label: "alpha" }],
                order: ["m1"],
                scopes: [{ id: "all", label: "All", disabled: "Unavailable" }],
                scopeStyle: "rail",
                actions: [{ id: "close", label: "Close" }],
            }),
        ]);
        expect(markup).toContain("alpha");
        expect(markup).toContain("tsp-picker-rail-item");
        expect(markup).toContain('title="Unavailable"');
        expect(markup).toContain("disabled");
    });

    it("marks only the checked radio row in a menu", () => {
        const markup = render([
            node("menu", "menu", {
                text: "More",
                open: true,
                items: [
                    { id: "a", label: "A", radio: "g", checked: true },
                    { id: "b", label: "B", radio: "g" },
                ],
            }),
        ]);
        expect(markup).toContain('data-checked="true"');
        expect(markup).toContain('data-checked="false"');
    });

    it("shows the reason a prefs control is inert", () => {
        const markup = render([
            node("prefs", "prefs", {
                title: "Settings",
                pages: [{ id: "general", label: "General" }],
                page: "general",
                sections: [
                    {
                        id: "s",
                        title: "S",
                        rows: [
                            {
                                id: "managed",
                                label: "Theme",
                                disabled: "Managed by policy",
                                control: { k: "switch", on: true },
                            },
                        ],
                    },
                ],
            }),
        ]);
        expect(markup).toContain('title="Managed by policy"');
        expect(markup).toContain('data-disabled="Managed by policy"');
        expect(markup).toContain('aria-disabled="true"');
    });
});

describe("TspSurface data-first fallbacks", () => {
    it("renders key/value pairs in both layouts", () => {
        const markup = render([
            node("kv", "kv", {
                layout: "grid",
                items: [
                    { k: "Branch", v: "main" },
                    { k: "Changes", v: [{ t: "+3", s: "success" }] },
                ],
            }),
        ]);
        expect(markup).toContain('class="tsp-kv"');
        expect(markup).toContain('data-layout="grid"');
        expect(markup).toContain("tsp-kv-key");
        expect(markup).toContain("Branch");
        expect(markup).toContain("tsp-tok-success");
    });

    it("renders image, media and web nodes readably without their native viewers", () => {
        const markup = render([
            node("img", "image", { alt: "Zeta mark", builtin: "zeta", w: 128, h: 64 }),
            node("media", "media", { path: "C:\\shots\\before.png", rev: "HEAD" }),
            node("web", "web", { title: "Docs", url: "https://example.com/a" }),
        ]);
        expect(markup).toContain("tsp-media-fallback");
        expect(markup).toContain("Zeta mark");
        expect(markup).toContain("128×64");
        expect(markup).toContain("before.png");
        expect(markup).toContain("C:\\shots\\before.png");
        expect(markup).toContain("@HEAD");
        expect(markup).toContain('href="https://example.com/a"');
        expect(markup).toContain("Docs");
    });

    it("renders elapsed clocks and unknown-kind payloads", () => {
        const markup = render([
            node("elapsed", "elapsed", { age: 1250, stopped: 1250 }),
            node("future", "json", { value: { alpha: 1 } }),
        ]);
        expect(markup).toContain("1.3s");
        expect(markup).toContain("Unsupported content: json");
        expect(markup).toContain("&quot;alpha&quot;: 1");
    });
});

describe("TspSurface scroll and reveal directives", () => {
    it("moves a scroller by lines, pages and ends", () => {
        const host = { scrollHeight: 500, clientHeight: 100, scrollTop: 100 };
        applyScroll(host, "line-down", 20);
        expect(host.scrollTop).toBe(120);
        applyScroll(host, "line-up", 20);
        expect(host.scrollTop).toBe(100);
        applyScroll(host, "page-down", 20);
        expect(host.scrollTop).toBe(200);
        applyScroll(host, "page-up", 20);
        expect(host.scrollTop).toBe(100);
        applyScroll(host, "end", 20);
        expect(host.scrollTop).toBe(400);
        applyScroll(host, "start", 20);
        expect(host.scrollTop).toBe(0);
        applyScroll(host, "page-up", 20);
        expect(host.scrollTop).toBe(0);
    });

    it("moves the scroller that holds a directive node", () => {
        // A duck-typed stand-in for the parts findScrollContainer/applyScroll read.
        const scroller = {
            scrollTop: 100,
            scrollHeight: 500,
            clientHeight: 100,
            matches: () => false,
            querySelector: () => null,
            parentElement: null,
        } as unknown as Element & { scrollTop: number };
        scrollNodeIntoDirection(scroller, "page-down");
        expect(scroller.scrollTop).toBe(200);
        scrollNodeIntoDirection(scroller, "end");
        expect(scroller.scrollTop).toBe(400);
    });

    it("carries the host's reveal and scroll directives into the view document", () => {
        const hostNode = (
            node: Pick<TspHostNode, "id" | "parentId" | "children"> & Partial<TspHostNode>
        ): TspHostNode => ({
            k: "col",
            p: {},
            settled: true,
            ...node,
        });
        const surface: TspSurfaceSnapshot = {
            id: "s1",
            rootId: "root",
            mode: "inline",
            seq: 1,
            focusedId: null,
            revision: 2,
            suspended: false,
            kept: false,
            nodes: new Map([
                ["root", hostNode({ id: "root", parentId: null, children: ["child"] })],
                [
                    "child",
                    hostNode({ id: "child", parentId: "root", children: [], reveal: "end", scroll: "page-down" }),
                ],
            ]),
        };
        const doc = toTspDocument(surface);
        expect(doc.nodes.get("child")?.reveal).toBe("end");
        expect(doc.nodes.get("child")?.scroll).toBe("page-down");
    });

    it("reveals a node at the requested block position", () => {
        const calls: unknown[] = [];
        const target = {
            scrollIntoView: (options: unknown) => calls.push(options),
        } as unknown as Element;
        revealElement(target, "start");
        revealElement(target, "end");
        revealElement(target, "nearest");
        expect(calls).toEqual([
            { block: "start", inline: "nearest", behavior: "auto" },
            { block: "end", inline: "nearest", behavior: "auto" },
            { block: "nearest", inline: "nearest", behavior: "auto" },
        ]);
    });
});

describe("TspSurface events", () => {
    it("reports a button activation through the emitter", () => {
        const events: TspSurfaceEvent[] = [];
        emitButtonAction(node("b1", "button", { text: "Run", actions: { click: "run" }, on: true }), (event) =>
            events.push(event)
        );
        expect(events).toEqual([{ ev: "action", id: "b1", act: "run", checked: false }]);

        const inert: TspSurfaceEvent[] = [];
        emitButtonAction(node("b2", "button", { text: "Run", disabled: "blocked" }), (event) => inert.push(event));
        expect(inert).toEqual([]);
    });

    it("builds the action a button click reports", () => {
        const button = node("b1", "button", { text: "Run", actions: { click: "run" }, on: true });
        expect(buildButtonActionEvent(button)).toEqual({ ev: "action", id: "b1", act: "run", checked: false });
        expect(buildButtonActionEvent(node("b2", "button", { text: "Run" }))).toEqual({
            ev: "action",
            id: "b2",
            act: "click",
        });
        expect(buildButtonActionEvent(node("b3", "button", { text: "Run", disabled: true }))).toBeUndefined();
        expect(buildButtonActionEvent(node("b4", "button", { text: "Run", busy: true }))).toBeUndefined();
    });

    it("renders an inert disabled button with its reason", () => {
        const markup = render([
            node("b1", "button", {
                text: "Deploy",
                disabled: "Not ready",
                variant: "primary",
                keys: ["ctrl", "enter"],
            }),
        ]);
        expect(markup).toContain("tsp-button-primary");
        expect(markup).toContain("disabled");
        expect(markup).toContain('title="Not ready"');
        expect(markup).toContain("<kbd");
    });

    it("diffs editor text into range and full-value events", () => {
        const editor = node("e1", "editor", { text: "hello", mode: "NORMAL", cursor: 5 });
        const insertion = buildEditorEvents(editor, "hello", "hello world", 11);
        expect(insertion).toHaveLength(2);
        expect(insertion[0]).toEqual({
            ev: "edit",
            id: "e1",
            from: 5,
            to: 5,
            text: " world",
            cursor: 11,
            len: 5,
        });
        expect(insertion[1]).toEqual({ ev: "editor", id: "e1", text: "hello world", cursor: 11, mode: "NORMAL" });

        const replacement = buildEditorEvents(editor, "hello world", "hello brave world", 10);
        expect(replacement[0]).toMatchObject({ from: 6, to: 6, text: "brave ", len: 11 });
        expect(diffText("abcdef", "abef")).toEqual({ from: 2, to: 4, text: "", len: 6 });
        expect(diffText("abc", "abc")).toEqual({ from: 3, to: 3, text: "", len: 3 });

        const emitted: TspSurfaceEvent[] = [];
        emitEditorChange(editor, "hello", "hello!", 6, (event) => emitted.push(event));
        expect(emitted[0]).toMatchObject({ ev: "edit", id: "e1", from: 5, to: 5, text: "!", cursor: 6, len: 5 });
        expect(emitted[1]).toEqual({ ev: "editor", id: "e1", text: "hello!", cursor: 6, mode: "NORMAL" });
    });

    it("renders an editor with its value, mode and accessible name", () => {
        const markup = render([node("e1", "editor", { text: "draft text", mode: "INSERT", prompt: "ζ", maxLines: 4 })]);
        expect(markup).toContain("<textarea");
        expect(markup).toContain("draft text");
        expect(markup).toContain("tsp-field-mode");
        expect(markup).toContain("INSERT");
        expect(markup).toContain("ζ");
    });

    it("renders list options as keyboard-focusable controls", () => {
        const markup = render([node("l1", "list", {}, [node("i1", "item", { label: "row" })])]);
        expect(markup).toContain('tabindex="0"');
        expect(markup).toContain('role="option"');
    });
});

describe("TspSurface fallback", () => {
    it("keeps unknown kinds and their known children visible", () => {
        const markup = render([
            node("future", "quantum-tabs", { title: "Future" }, [node("child", "text", { text: "known child" })]),
        ]);
        expect(markup).toContain('data-tsp-unknown="quantum-tabs"');
        expect(markup).toContain("Unsupported content: quantum-tabs");
        expect(markup).toContain("known child");
    });

    it("shows a text or JSON payload in an unknown kind instead of a blank box", () => {
        const markup = render([
            node("future-text", "math", { text: "x < y" }),
            node("future-json", "mystery", { value: { alpha: 1 } }),
        ]);
        expect(markup).toContain("x &lt; y");
        expect(markup).toContain("&quot;alpha&quot;: 1");
    });
});

describe("ansiSegments", () => {
    it("keeps SGR styling and strips non-SGR escapes", () => {
        const segments = ansiSegments("\x1b[31mred\x1b[0m plain \x1b]0;title\x07ok \x1b[2J!");
        expect(segments.map((segment) => segment.text).join("")).toBe("red plain ok !");
        expect(segments[0].className).toContain("tsp-ansi-fg-red");
        expect(segments[0].text).toBe("red");
    });
});

describe("sample surface", () => {
    it("paints the zetacode-shaped document end to end", () => {
        const spans: readonly { t: string; s?: string }[] = [
            { t: "Build", s: "strong" },
            { t: " finished", s: "muted" },
        ];
        const markup = render([
            node("root", "col", { gap: "md" }, [
                node("md", "md", { text: "## Summary\n\nAll **checks** passed." }),
                node("table", "table", {
                    cols: [
                        { id: "check", head: "Check" },
                        { id: "result", head: "Result" },
                    ],
                    rows: [{ id: "r", cells: { check: "typecheck", result: "pass" } }],
                }),
                node("list", "list", { selected: "done" }, [
                    node("done", "item", { label: "tests" }),
                    node("pending", "item", { label: "release" }),
                ]),
                node("actions", "row", { gap: "sm" }, [
                    node("approve", "button", { text: "Approve", variant: "primary", actions: { click: "approve" } }),
                    node("reject", "button", { text: "Reject", actions: { click: "reject" } }),
                ]),
                node("composer", "editor", { text: "describe the next step", mode: "NORMAL", spans }),
            ]),
        ]);
        expect(markup).toContain("tsp-surface");
        expect(markup).toContain("tsp-md-strong");
        expect(markup).toContain("typecheck");
        expect(markup).toContain('aria-selected="true"');
        expect(markup).toContain("Approve");
        expect(markup).toContain("<textarea");
        expect(markup).toContain("describe the next step");
    });
});

describe("kind coverage", () => {
    it("renders every supported kind without throwing", () => {
        const doc: TspNode[] = [
            node("col", "col", { gap: "sm" }, [
                node("row", "row", { gap: "xs" }, [
                    node("text", "text", { text: "text", spans: [{ t: "span", s: "accent" }] }),
                    node("md", "md", { text: "**md**" }),
                    node("badge", "badge", { text: "badge", tone: "success" }),
                    node("kbd", "kbd", { keys: ["ctrl", "c"] }),
                    node("icon", "icon", { name: "check", aria: "done" }),
                    node("spinner", "spinner", { style: "dots", label: "working" }),
                    node("progress", "progress", { value: 0.4, label: "40%" }),
                    node("seg", "seg", { spans: [{ t: "seg", s: "muted" }], icon: "terminal" }),
                    node("meter", "meter", { value: 0.6, style: "bar", label: "60%" }),
                    node("effort", "effort", { level: "high" }),
                ]),
                node("card", "card", { head: "Card", status: "running", collapsible: true }, [
                    node("section", "section", { head: "Section", collapsible: true, took: 1200 }, [
                        node("rule", "rule", { label: "rule" }),
                        node("spacer", "spacer", { size: "sm" }),
                    ]),
                ]),
                node("tabs", "tabs", {
                    items: [
                        { id: "a", label: "A" },
                        { id: "b", label: "B" },
                    ],
                    active: "a",
                }),
                node("table", "table", {
                    cols: [{ id: "c", head: "C" }],
                    rows: [{ id: "r", cells: { c: "cell" } }],
                }),
                node("list", "list", { selected: "i1" }, [node("i1", "item", { label: "item" })]),
                node("code", "code", {
                    text: "const a = 1;\nconst b = 2;",
                    lang: "ts",
                    numbers: true,
                    marks: [{ line: 1, tone: "accent", heat: 0.4 }],
                }),
                node("diff", "diff", { text: "-old\n+new", path: "a.ts" }),
                node("ansi", "ansi", { text: "\u001b[32mok\u001b[0m" }),
                node("buttons", "buttons", { variant: "joined" }, [
                    node("btn", "button", { text: "Go", actions: { click: "go" } }),
                    node("menu", "menu", {
                        text: "More",
                        open: true,
                        items: [
                            "copy",
                            "-",
                            { header: "Danger" },
                            { id: "del", label: "Delete", checked: true },
                            { id: "more", label: "More", items: ["sub"] },
                        ],
                    }),
                ]),
                node("editor", "editor", { text: "draft", cursor: 5, mode: "NORMAL", prompt: ">" }),
                node("input", "input", { text: "query", placeholder: "Search" }),
                node("picker", "picker", {
                    title: "Models",
                    items: [{ id: "m1", label: "alpha" }],
                    scopes: [{ id: "all", label: "All", count: 1 }],
                    actions: [{ id: "close", label: "Close", keys: ["esc"] }],
                    query: "",
                }),
                node("prefs", "prefs", {
                    title: "Settings",
                    pages: [{ id: "general", label: "General" }],
                    page: "general",
                    sections: [
                        {
                            id: "s",
                            title: "S",
                            rows: [
                                { id: "theme", label: "Theme", control: { k: "switch", on: true } },
                                {
                                    id: "mode",
                                    label: "Mode",
                                    control: {
                                        k: "choice",
                                        value: "a",
                                        options: [
                                            { value: "a", label: "A" },
                                            { value: "b", label: "B" },
                                        ],
                                    },
                                },
                            ],
                        },
                    ],
                }),
                node(
                    "tool",
                    "tool",
                    {
                        name: "bash",
                        title: "Bash",
                        target: "bun test",
                        status: "done",
                        took: 800,
                        exit: 0,
                    },
                    [node("tool-out", "ansi", { text: "ok" })]
                ),
                node("checklist", "checklist", {
                    phases: [{ id: "p", title: "Phase", items: [{ id: "i", text: "task", status: "done" }] }],
                }),
                node("agent", "agent", { name: "Scout", status: "running", stats: { tools: 2, context: 0.3 } }),
                node("chart", "chart", { kind: "bars", series: [{ label: "a", value: 2 }], summary: "2" }),
                node("rows", "rows", { cols: 20, lines: ["row"] }),
                node("toast", "toast", { text: "Saved", action: "undo", ttl: 5000 }),
                node("overlay", "overlay", { anchor: "center", modal: true, head: "Dialog" }, [
                    node("overlay-text", "text", { text: "body" }),
                ]),
            ]),
        ];
        const markup = render(doc);
        for (const marker of [
            "tsp-column",
            "tsp-code",
            "tsp-diff",
            "tsp-tabs",
            "tsp-picker",
            "tsp-prefs",
            "tsp-tool",
            "tsp-checklist",
            "tsp-agent",
            "tsp-chart",
            "tsp-rows",
            "tsp-toast",
            "tsp-overlay",
        ]) {
            if (marker === "tsp-column") {
                expect(markup).toContain("tsp-col");
            } else {
                expect(markup).toContain(marker);
            }
        }
    });
});
