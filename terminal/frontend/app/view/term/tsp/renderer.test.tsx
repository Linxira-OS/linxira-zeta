// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import zetaLogoUrl from "@/app/asset/logo.svg?url";
import type { TspHostNode, TspSurfaceSnapshot } from "./host";
import { toTspDocument } from "./mount";
import { imageAnnotatorTarget, TspAnnotatorOverlay, ANNOTATOR_FEATURE, canAnnotateNode } from "./annotator";
import { TSP_KINDS } from "./protocol";
import type { TspBlobData, TspDocument, TspNode, TspSurfaceEvent } from "./render-types";
import {
	TSP_RENDERED_KINDS,
	TspSurface,
	absoluteFileUrl,
	ansiSegments,
	applyScroll,
	buildAnnotatorChangeEvent,
	buildButtonActionEvent,
	buildEditorEvents,
	collectImageGalleries,
	contextMenuEntries,
	diffText,
	emitButtonAction,
	emitEditorChange,
	formatFileSize,
	propNodeToTspNode,
	revealElement,
	PICKER_ASIDE_MIN_WIDTH,
	pickerPreviewPlacement,
	planCites,
	citeSite,
	swipeActionEvent,
	swipeDirection,
	swipeDirections,
	scrollNodeIntoDirection,
	stepGalleryIndex,
	typeaheadHandoff,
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
	return { rootIds: roots.map(root => root.id), nodes };
}

function render(
	roots: TspNode[],
	blobs?: ReadonlyMap<string, TspBlobData>,
	features?: readonly string[],
): string {
	return renderToStaticMarkup(<TspSurface doc={makeDoc(roots)} blobs={blobs} features={features} />);
}

function blobMap(entries: Readonly<Record<string, TspBlobData>>): ReadonlyMap<string, TspBlobData> {
	return new Map(Object.entries(entries));
}

function surfacedStyles(styles: ReadonlyMap<string, string>, roots?: TspNode[]): string {
	return renderToStaticMarkup(
		<TspSurface
			doc={makeDoc(roots ?? [node("main", "col", {}, [node("card", "el", { tag: "div", class: "card" })])])}
			styles={styles}
		/>,
	);
}

function surfaceScope(markup: string, index = 0): string {
	return [...markup.matchAll(/data-tsp-surface="" data-tsp-scope="([^"]+)"/g)][index]?.[1] ?? "";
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

describe("TspSurface turn footer", () => {
	it("renders the turn footer row with its exact title, metrics and Copy action", () => {
		const markup = render([
			node("footer", "row", { role: "zeta.turn.usage", gap: "xs", align: "center", title: "This turn: 1m · 6,060 tokens (6,000 in · 60 out) · 3 steps" }, [
				node("copy", "icon", {
					name: "copy",
					role: "zeta.turn.copy",
					title: "Copy answer",
					aria: "Copy answer",
					actions: { click: "copy-answer" },
				}),
				node("dot", "text", { text: "·" }),
				node("text", "text", { spans: [{ s: "dim", t: "1m · 6.1K tok · 3 steps this turn" }] }),
			]),
		]);
		expect(markup).toContain('data-role="zeta.turn.usage"');
		expect(markup).toContain('title="This turn: 1m · 6,060 tokens (6,000 in · 60 out) · 3 steps"');
		expect(markup).toContain("6.1K tok");
		expect(markup).toContain("3 steps this turn");
		expect(markup).toContain('aria-label="Copy answer"');
	});

	it("draws the retry, rewind and fork turn actions as glyphs", () => {
		const markup = render([
			node("row", "row", { gap: "xs" }, [
				node("retry", "icon", { name: "retry", aria: "Retry" }),
				node("rewind", "icon", { name: "rewind", aria: "Rewind" }),
				node("fork", "icon", { name: "branch", aria: "Fork" }),
				node("fork2", "icon", { name: "fork" }),
			]),
		]);
		expect(markup).toContain('data-icon="retry"');
		expect(markup).toContain('data-icon="rewind"');
		expect(markup).toContain('data-icon="branch"');
		expect(markup).toContain("↻");
		expect(markup).toContain("↶");
		expect(markup).toContain("⑂");
	});

	it("renders a quiet footer (Copy only) when both metric settings are off", () => {
		const markup = render([
			node("footer", "row", { role: "zeta.turn.usage", gap: "xs", align: "center", title: "This turn: 6,060 tokens (6,000 in · 60 out) · 3 steps" }, [
				node("copy", "icon", {
					name: "copy",
					role: "zeta.turn.copy",
					title: "Copy answer",
					aria: "Copy answer",
					actions: { click: "copy-answer" },
				}),
			]),
		]);
		expect(markup).toContain('aria-label="Copy answer"');
		expect(markup).not.toContain("6.1K tok");
		expect(markup).not.toContain("steps this turn");
	});
});

describe("TspSurface el", () => {
	it("renders an allowed tag with guest classes, text, children and inert attrs", () => {
		const markup = render([
			node(
				"el-1",
				"el",
				{
					tag: "section",
					class: "panel ok tsp-button sf-x bad/class",
					text: "Hello <script>alert(1)</script>",
					attrs: {
						"data-testid": "panel",
						"aria-label": "Panel",
						role: "group",
						colspan: 2,
						onclick: "alert(1)",
						href: "javascript:alert(1)",
						style: "color:red",
						"data-actions-click": "evil",
						"data-tsp-id": "spoof",
					},
					actions: { click: "run" },
				},
				[node("el-child", "text", { text: " child" })],
			),
		]);
		expect(markup).toContain("<section");
		expect(markup).toContain('class="tsp-el panel ok"');
		expect(markup).toContain("Hello &lt;script&gt;alert(1)&lt;/script&gt;");
		expect(markup).not.toContain("<script");
		expect(markup).toContain(" child");
		expect(markup.indexOf("Hello")).toBeLessThan(markup.indexOf(" child"));
		expect(markup).toContain('data-testid="panel"');
		expect(markup).toContain('aria-label="Panel"');
		expect(markup).toContain('role="group"');
		expect(markup).toContain('data-actions-click="run"');
		expect(markup).toContain('tabindex="0"');
		expect(markup).not.toContain("onclick=");
		expect(markup).not.toContain("javascript:");
		expect(markup).not.toContain('style="color:red"');
		expect(markup).not.toContain("tsp-button");
		expect(markup).not.toContain("sf-x");
		expect(markup).not.toContain("data-tsp-id=\"spoof\"");
		expect(markup).not.toContain("colspan");
	});

	it("falls back to a div for tags outside the vocabulary", () => {
		const blocked = ["script", "style", "iframe", "object", "embed", "svg", "a", "img", "template"];
		const markup = render(
			blocked.map((tag, index) => node(`blocked-${index}`, "el", { tag, text: `<${tag}>` })),
		);
		for (const tag of blocked) {
			expect(markup).not.toContain(`<${tag}`);
		}
		expect(markup.match(/class="tsp-el"/g)).toHaveLength(blocked.length);
		expect(markup).toContain("&lt;script&gt;");
	});

	it("keeps only data, aria, role and table-span attributes", () => {
		const markup = render([
			node("cell", "el", {
				tag: "td",
				attrs: {
					colspan: 2,
					rowspan: "3",
					href: "javascript:alert(1)",
					src: "https://example.com/x",
					onclick: "alert(1)",
					formaction: "https://example.com",
					style: "background:url(https://example.com/x)",
					"data-role": "zeta.editor",
					"data-tsp-region": "dock",
					"data-actions-click": "evil",
					"data-ok": "yes",
					"aria-live": "polite",
					role: "cell",
					"data-big": "x".repeat(2048),
					"data-clean": "a\u0000b",
				},
			}),
		]);
		// React serializes `colSpan` as `colSpan`; an HTML parser lowercases it.
		expect(markup).toMatch(/colspan="2"/i);
		expect(markup).toMatch(/rowspan="3"/i);
		expect(markup).toContain('data-ok="yes"');
		expect(markup).toContain('aria-live="polite"');
		expect(markup).toContain('role="cell"');
		expect(markup).toContain('data-clean="ab"');
		expect(markup).not.toContain("href=");
		expect(markup).not.toContain("src=");
		expect(markup).not.toContain("onclick=");
		expect(markup).not.toContain("formaction=");
		expect(markup).not.toContain("background:");
		expect(markup).not.toContain("data-role=");
		expect(markup).not.toContain("data-tsp-region=");
		expect(markup).not.toContain("data-actions-click");
		expect(markup).not.toContain("data-big=");
	});

	it("routes action markers and renders native controls", () => {
		const markup = render([
			node("go", "el", {
				tag: "div",
				text: "Run",
				actions: {
					click: "run",
					dblclick: "twice",
					menu: ["copy", "-", { id: "delete", label: "Delete" }],
					hold: [{ id: "copy", label: "Copy" }],
					outside: "dismiss",
				},
			}),
			node("native", "el", { tag: "button", text: "Go", actions: { click: "native" } }),
			node("check", "el", {
				tag: "input",
				type: "checkbox",
				name: "pick",
				value: "a",
				checked: true,
				text: "Pick",
				actions: { click: "toggle" },
			}),
			node("fallback-type", "el", { tag: "input", type: "text", text: "Search" }),
		]);
		expect(markup).toContain('data-actions-click="run"');
		expect(markup).toContain('data-actions-menu="true"');
		expect(markup).toContain('data-actions-hold="true"');
		expect(markup).toContain('data-actions-outside="dismiss"');
		expect(markup.match(/data-actions-click=/g)).toHaveLength(1);
		expect(markup).toContain('type="button"');
		expect(markup).toContain('type="checkbox"');
		expect(markup).toContain('name="pick"');
		expect(markup).toContain('value="a"');
		expect(markup).toContain("checked");
		expect(markup).toContain('aria-label="Pick"');
		expect(markup).toContain('aria-label="Search"');
		expect(markup).not.toContain('type="text"');
		expect(markup).not.toContain(">Pick<");
	});
});

describe("TspSurface guest styling", () => {
	it("scopes selectors to the surface and preserves media, scope and data URLs", () => {
		const markup = surfacedStyles(
			new Map([
				[
					"theme",
					[
						".card{color:red}",
						":root{--tone:red}",
						"@media (min-width: 1px){.card{padding:2px}}",
						"@scope{:scope{--scoped:1}}",
						".icon{background:url(data:image/png;base64,AA)}",
						"@import url(https://evil.example/x.css);",
						"@font-face{font-family:x;src:url(https://evil.example/x.woff2)}",
						"@keyframes spin{from{opacity:0}to{opacity:1}}",
						".remote{background:url(https://evil.example/x.png)}",
						".escape{content:\\75 72l(https://evil.example/x)}",
					].join(""),
				],
			]),
		);
		const scope = surfaceScope(markup);
		expect(scope).not.toBe("");
		expect(markup).toContain(`[data-tsp-scope="${scope}"] .card{color:red}`);
		expect(markup).toContain(`[data-tsp-scope="${scope}"]{--tone:red}`);
		expect(markup).toContain(`@media (min-width: 1px){[data-tsp-scope="${scope}"] .card{padding:2px}}`);
		expect(markup).toContain(`[data-tsp-scope="${scope}"]{--scoped:1}`);
		expect(markup).toContain("url(data:image/png;base64,AA)");
		expect(markup).not.toContain("@import");
		expect(markup).not.toContain("@font-face");
		expect(markup).not.toContain("@keyframes");
		expect(markup).not.toContain("https://evil.example");
	});

	it("gives two surfaces different scopes so equal class names cannot leak", () => {
		const doc = makeDoc([node("main", "col", {}, [node("card", "el", { tag: "div", class: "card" })])]);
		const markup = renderToStaticMarkup(
			<>
				<TspSurface doc={doc} styles={new Map([["theme", ".card{color:red}"]])} />
				<TspSurface doc={doc} styles={new Map([["theme", ".card{color:blue}"]])} />
			</>,
		);
		const first = surfaceScope(markup, 0);
		const second = surfaceScope(markup, 1);
		expect(first).not.toBe("");
		expect(second).not.toBe("");
		expect(first).not.toBe(second);
		const split = markup.indexOf(`data-tsp-surface="" data-tsp-scope="${second}"`);
		const before = markup.slice(0, split);
		const after = markup.slice(split);
		expect(before).toContain(`[data-tsp-scope="${first}"] .card{color:red}`);
		expect(before).not.toContain(second);
		expect(after).toContain(`[data-tsp-scope="${second}"] .card{color:blue}`);
		expect(after).not.toContain(first);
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

describe("TspSurface docked and modal layers", () => {
	const prefs = (id: string) => node(id, "prefs", { title: "Settings", pages: [], sections: [] });
	const docWith = (main: TspNode[], dock: TspNode[], layer: TspNode[]) => [
		node("root", "col", {}, [
			node("main", "col", {}, main),
			node("dock", "col", {}, dock),
			node("layer", "col", {}, layer),
		]),
	];
	const tag = (markup: string, id: string) => markup.match(new RegExp(`<[^>]*data-tsp-id="${id}"[^>]*>`))?.[0] ?? "";

	it("lets a docked settings sheet keep the dock composer focusable", () => {
		const markup = renderToStaticMarkup(
			<TspSurface
				doc={makeDoc(
					docWith(
						[node("transcript", "text", { text: "old messages" }), prefs("settings")],
						[node("composer", "col", { role: "zeta.editor" }, [node("composer-input", "editor", { text: "draft" })])],
						[],
					),
				)}
				focusedId="settings"
			/>,
		);
		// The transcript under the sheet is inert; the dock (and its composer) is not.
		expect(tag(markup, "transcript")).toContain("inert");
		expect(tag(markup, "settings")).not.toContain("inert");
		expect(tag(markup, "composer")).not.toContain("inert");
		expect(tag(markup, "composer-input")).not.toContain("inert");
	});

	it("does not inert the dock when the sheet is docked beside the composer", () => {
		const markup = renderToStaticMarkup(
			<TspSurface
				doc={makeDoc(
					docWith(
						[node("transcript", "text", { text: "old messages" })],
						[prefs("settings"), node("composer", "col", { role: "zeta.editor" }, [node("composer-input", "editor", { text: "draft" })])],
						[],
					),
				)}
				focusedId="settings"
			/>,
		);
		expect(tag(markup, "settings")).not.toContain("inert");
		expect(tag(markup, "composer")).not.toContain("inert");
		expect(tag(markup, "transcript")).not.toContain("inert");
	});

	it("keeps a true modal layer inerting the composer", () => {
		const markup = renderToStaticMarkup(
			<TspSurface
				doc={makeDoc(
					docWith(
						[node("transcript", "text", { text: "old messages" })],
						[node("composer", "col", { role: "zeta.editor" }, [node("composer-input", "editor", { text: "draft" })])],
						[prefs("settings")],
					),
				)}
				focusedId="settings"
			/>,
		);
		expect(tag(markup, "settings")).not.toContain("inert");
		// Inert lands on the region root; descendants (the composer) inherit it.
		expect(tag(markup, "dock")).toContain("inert");
		expect(tag(markup, "composer")).not.toContain("inert");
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

	it("keeps a readable card only when no picture or page can be loaded", () => {
		const markup = render([
			node("img", "image", { alt: "Zeta mark", w: 128, h: 64 }),
			node("media", "media", { path: "C:\\shots\\before.png", rev: "HEAD" }),
			node("web", "web", { title: "Unsafe", url: "javascript:alert(1)" }),
		]);
		expect(markup).toContain("tsp-media-fallback");
		expect(markup).toContain("Zeta mark");
		expect(markup).toContain("128×64");
		expect(markup).toContain("before.png");
		expect(markup).toContain("C:\\shots\\before.png");
		expect(markup).toContain("@HEAD");
		expect(markup).not.toContain('src="javascript:');
		expect(markup).toContain("Unsafe");
	});

	it("renders elapsed clocks and unknown-kind payloads", () => {
		const markup = render([
			node("elapsed", "elapsed", { age: 1250, stopped: 1250 }),
			node("future", "quantum-json", { value: { alpha: 1 } }),
		]);
		expect(markup).toContain("1.3s");
		expect(markup).toContain("Unsupported content: quantum-json");
		expect(markup).toContain("&quot;alpha&quot;: 1");
	});
});

describe("TspSurface media bytes", () => {
	const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
	const blobs = blobMap({
		"img-1": { mime: "image/png", bytes: pngBytes },
		"media-1": { mime: "image/webp", bytes: new Uint8Array([82, 73, 70, 70]) },
	});

	it("draws an uploaded blob as a real image with its size and alt text", () => {
		const markup = render(
			[node("img", "image", { blob: "img-1", alt: "Screenshot", w: 320, h: 180 })],
			blobs,
		);
		expect(markup).toContain('class="tsp-media-real tsp-image"');
		expect(markup).toContain("<img");
		expect(markup).toContain('decoding="async"');
		expect(markup).toContain('alt="Screenshot"');
		expect(markup).toContain('width="320"');
		expect(markup).toContain('height="180"');
		expect(markup).not.toContain("tsp-media-fallback");
	});

	it("opens the annotator only for blob images on an annotate-capable surface", () => {
		const image = node("img", "image", { blob: "img-1", alt: "Screenshot" });
		const markup = render([image], blobs, [ANNOTATOR_FEATURE]);
		expect(markup).toContain('data-annotatable="true"');
		expect(markup).toContain('class="tsp-media-real tsp-image tsp-image-annotatable"');
		expect(markup).toContain('aria-label="Annotate image"');
		expect(markup).toContain("tsp-image-annotate-button");

		const withoutFeature = render([image], blobs);
		expect(withoutFeature).not.toContain('data-annotatable="true"');
		expect(withoutFeature).not.toContain("tsp-image-annotate-button");

		const builtin = node("logo", "image", { builtin: "zeta", blob: "img-1" });
		const builtinMarkup = render([builtin], blobs, [ANNOTATOR_FEATURE]);
		expect(builtinMarkup).not.toContain('data-annotatable="true"');

		const target = imageAnnotatorTarget(image, blobs, [ANNOTATOR_FEATURE]);
		expect(target?.nodeId).toBe("img");
		expect(target?.blobId).toBe("img-1");
		expect(imageAnnotatorTarget(image, blobs, [])).toBeUndefined();
		expect(imageAnnotatorTarget(node("missing", "image", { blob: "nope" }), blobs, [ANNOTATOR_FEATURE])).toBeUndefined();

		// An explicit click action keeps its own meaning unless it is annotate.
		const zoomImage = node("zoom", "image", { blob: "img-1", actions: { click: "zoom" } });
		expect(canAnnotateNode(zoomImage, [ANNOTATOR_FEATURE])).toBe(false);
		const annotateImage = node("annotate", "image", { blob: "img-1", actions: { click: "annotate" } });
		expect(canAnnotateNode(annotateImage, [ANNOTATOR_FEATURE])).toBe(true);
		const readThumb = node("thumb", "image", { blob: "img-1", role: "omp.reads.image" });
		expect(canAnnotateNode(readThumb, [ANNOTATOR_FEATURE])).toBe(false);
	});

	it("builds a change event carrying only the flattened picture", () => {
		const picture = { mime: "image/png" as const, data: "AQID", w: 40, h: 30 };
		const event = buildAnnotatorChangeEvent("img-1", picture);
		expect(event).toEqual({ ev: "change", id: "img-1", value: picture });
		expect(Object.keys(event).sort()).toEqual(["ev", "id", "value"]);
		const wire = JSON.stringify(event);
		expect(wire).not.toContain("original");
		expect(wire).not.toContain("blobId");
		expect(wire).not.toContain("redact");
	});

	it("renders the annotator dialog for a blob-image target", () => {
		const target = imageAnnotatorTarget(
			node("img", "image", { blob: "img-1", alt: "Pasted screenshot" }),
			blobs,
			[ANNOTATOR_FEATURE],
		);
		expect(target).toBeDefined();
		const markup = renderToStaticMarkup(
			<TspAnnotatorOverlay target={target!} onCancel={() => {}} onDone={() => {}} />,
		);
		expect(markup).toContain('role="dialog"');
		expect(markup).toContain("Annotate image");
		expect(markup).toContain("Pasted screenshot");
		expect(markup).toContain("Redact");
		expect(markup).toContain("Done");
		expect(markup).toContain("Only the flattened result is sent");
	});

	it("draws builtin zeta from the bundled Zeta mark, not a blob", () => {
		const markup = render(
			[node("img", "image", { builtin: "zeta", alt: "Zeta mark", w: 128, h: 64, blob: "img-1" })],
			blobs,
		);
		expect(zetaLogoUrl.startsWith("data:image/svg+xml,")).toBe(true);
		expect(zetaLogoUrl).toContain("Zeta%20Terminal");
		expect(markup).toContain('data-builtin="zeta"');
		expect(markup).toContain('src="data:image/svg+xml,');
		expect(markup).toContain('alt="Zeta mark"');
		expect(markup).not.toContain("data:image/png;base64,");
		expect(markup).not.toContain("wave-logo");
	});

	it("falls back when a referenced blob bytes are absent", () => {
		const markup = render([node("img", "image", { blob: "missing", alt: "Gone" })], blobs);
		expect(markup).toContain("tsp-media-fallback");
		expect(markup).toContain("Gone");
	});

	it("draws media from a blob or an absolute image path", () => {
		const fromBlob = render(
			[node("media", "media", { path: "before.webp", blob: "media-1" })],
			blobs,
		);
		expect(fromBlob).toContain('decoding="async"');
		expect(fromBlob).toContain("before.webp");

		const fromPath = render([node("media", "media", { path: "C:\\shots\\after.png" })]);
		expect(fromPath).toContain("<img");
		expect(fromPath).toContain('src="file:///C:/shots/after.png"');
		expect(fromPath).not.toContain("tsp-media-fallback");
	});

	it("draws a web URL in a sandboxed frame", () => {
		const markup = render([node("web", "web", { title: "Docs", url: "https://example.com/a", h: "320px" })]);
		expect(markup).toContain("<iframe");
		expect(markup).toContain('src="https://example.com/a"');
		expect(markup).toContain('sandbox="allow-scripts allow-forms allow-popups"');
		expect(markup).toContain('title="Docs"');
		expect(markup).toContain("height:320px");
		expect(markup).not.toContain("tsp-web-fallback");
	});
});

describe("TspSurface read gallery", () => {
	const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
	const blobs = blobMap({
		"read-1": { mime: "image/png", bytes: pngBytes },
		"read-2": { mime: "image/png", bytes: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 4, 5, 6]) },
	});

	const peek = (name: string, blob: string) => ({
		k: "col",
		p: { role: "omp.reads.peek" },
		c: [
			{ k: "image", p: { blob, alt: name } },
			{ k: "text", p: { text: `~/shots/${name}`, truncate: "middle" } },
		],
	});

	const thumb = (id: string, name: string, blob: string) =>
		node(id, "col", { role: "omp.reads.item", gap: "xs", align: "center" }, [
			node(`${id}-img`, "image", {
				role: "omp.reads.image",
				blob,
				alt: name,
				w: 320,
				h: 200,
				href: `file:///home/u/shots/${name}`,
				hovercard: peek(name, blob),
				max: { w: "18ch", h: "12lines" },
			}),
			node(`${id}-name`, "text", { text: name, truncate: "middle" }),
		]);

	const gallery = (images = [thumb("read-a", "a.png", "read-1"), thumb("read-b", "b.png", "read-2")]) =>
		node("reads", "col", { role: "omp.reads", gap: "sm" }, [
			node("reads-images", "row", { role: "omp.reads.images", wrap: true }, images),
			node("reads-files", "row", { role: "omp.reads.files", gap: "sm", wrap: true }, [
				node("reads-pdf", "attachment", { name: "report.pdf", path: "C:\\docs\\report.pdf", size: 2048 }),
			]),
		]);

	it("renders captioned thumbnails in a wrapping row with peek props and file chips", () => {
		const markup = render([gallery()], blobs, [ANNOTATOR_FEATURE]);
		for (const marker of [
			'data-role="omp.reads"',
			'data-role="omp.reads.images"',
			'data-role="omp.reads.files"',
			"tsp-wrap",
			'data-read-thumb="true"',
			"tsp-image-thumb",
			'data-hovercard="true"',
		]) {
			expect(markup).toContain(marker);
		}
		expect(markup.match(/<img/g)).toHaveLength(2);
		expect(markup).toContain('aria-label="a.png"');
		expect(markup).toContain("a.png");
		expect(markup).toContain("b.png");
		expect(markup).toContain("max-width:18ch");
		expect(markup).toContain('href="file:///C:/docs/report.pdf"');
		expect(markup).toContain("2 KB");
		// The gallery click belongs to the viewer, not the annotator.
		expect(markup).not.toContain("tsp-image-annotate-button");
		expect(markup).not.toContain("tsp-media-fallback");

		const card = propNodeToTspNode(peek("a.png", "read-1"));
		expect(card?.children.map(child => child.kind)).toEqual(["image", "text"]);
		expect(card?.children[1].props).toMatchObject({ text: "~/shots/a.png", truncate: "middle" });
	});

	it("groups a row's images in order and steps with wraparound", () => {
		const index = collectImageGalleries([gallery()]);
		expect(index.galleries.get("reads-images")?.map(image => image.id)).toEqual(["read-a-img", "read-b-img"]);
		expect(index.galleryOf.get("read-b-img")).toBe("reads-images");
		expect(stepGalleryIndex(0, 1, 2)).toBe(1);
		expect(stepGalleryIndex(1, 1, 2)).toBe(0);
		expect(stepGalleryIndex(0, -1, 2)).toBe(1);
		expect(stepGalleryIndex(0, 1, 1)).toBe(0);
		expect(stepGalleryIndex(0, 1, 0)).toBe(0);

		const stray = node("stray", "image", { role: "omp.reads.image", blob: "read-1", alt: "stray.png" });
		expect(collectImageGalleries([stray]).galleries.get("stray")?.map(image => image.id)).toEqual(["stray"]);
		const plain = node("plain", "image", { blob: "read-1" });
		expect(collectImageGalleries([plain]).galleryOf.has("plain")).toBe(false);
	});

	it("keeps missing thumbnails and single-image galleries from crashing", () => {
		const missing = node("missing", "col", { role: "omp.reads.item" }, [
			node("missing-img", "image", { role: "omp.reads.image", blob: "absent", alt: "gone.png" }),
			node("missing-name", "text", { text: "gone.png" }),
		]);
		const roots = [
			node("reads-one", "col", { role: "omp.reads" }, [
				node("reads-one-images", "row", { role: "omp.reads.images", wrap: true }, [missing]),
			]),
		];
		const markup = render(roots, blobs);
		expect(markup).toContain("tsp-media-fallback");
		expect(markup).toContain("gone.png");
		expect(markup).not.toContain("tsp-lightbox");
		expect(collectImageGalleries(roots).galleries.get("reads-one-images")).toHaveLength(1);
	});
});

describe("TspSurface attachment targets", () => {
	it("opens absolute paths, hrefs and HTTP URLs; a relative path stays a chip", () => {
		const markup = render([
			node("att-path", "attachment", { name: "report.pdf", path: "C:\\docs\\report.pdf", size: 1536 }),
			node("att-href", "attachment", { name: "notes.txt", href: "https://example.com/notes.txt", size: 12 }),
			node("att-local", "attachment", { name: "local.txt", path: "local.txt", size: 12 }),
		]);
		const tag = (id: string) => markup.match(new RegExp(`<[^>]*data-tsp-id="${id}"[^>]*>`))?.[0] ?? "";
		expect(markup).toContain('href="file:///C:/docs/report.pdf"');
		expect(markup).toContain("1.5 KB");
		expect(markup).toContain('href="https://example.com/notes.txt"');
		expect(markup).toContain('target="_blank"');
		expect(tag("att-local")).toContain('data-unavailable="true"');
		expect(markup.match(/<a[^>]*class="tsp-attachment-name"/g) ?? []).toHaveLength(2);
	});

	it("formats local file URLs and attachment sizes", () => {
		expect(absoluteFileUrl("C:\\shots\\a b.png")).toBe("file:///C:/shots/a%20b.png");
		expect(absoluteFileUrl("\\\\server\\share\\a.png")).toBe("file://server/share/a.png");
		expect(absoluteFileUrl("/tmp/a.png")).toBe("file:///tmp/a.png");
		expect(absoluteFileUrl("shots/a.png")).toBeUndefined();
		expect(absoluteFileUrl("file:///C:/x.png")).toBe("file:///C:/x.png");
		expect(formatFileSize(512)).toBe("512 B");
		expect(formatFileSize(1536)).toBe("1.5 KB");
		expect(formatFileSize(2 * 1024 * 1024)).toBe("2 MB");
		expect(formatFileSize(Number.NaN)).toBe("");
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
			node: Pick<TspHostNode, "id" | "parentId" | "children"> & Partial<TspHostNode>,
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
				["child", hostNode({ id: "child", parentId: "root", children: [], reveal: "end", scroll: "page-down" })],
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
		emitButtonAction(node("b1", "button", { text: "Run", actions: { click: "run" }, on: true }), event =>
			events.push(event),
		);
		expect(events).toEqual([{ ev: "action", id: "b1", act: "run", checked: false }]);

		const inert: TspSurfaceEvent[] = [];
		emitButtonAction(node("b2", "button", { text: "Run", disabled: "blocked" }), event => inert.push(event));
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
		expect(insertion).toHaveLength(3);
		expect(insertion[0]).toEqual({
			ev: "edit",
			id: "e1",
			from: 5,
			to: 5,
			text: " world",
			cursor: 11,
			len: 5,
		});
		expect(insertion[1]).toEqual({
			ev: "editor",
			id: "e1",
			text: "hello world",
			cursor: 11,
			anchor: null,
			mode: "NORMAL",
		});
		expect(insertion[2]).toEqual({
			ev: "change",
			id: "e1",
			text: "hello world",
			cursor: 11,
			anchor: null,
			mode: "NORMAL",
		});

		const replacement = buildEditorEvents(editor, "hello world", "hello brave world", 10);
		expect(replacement[0]).toMatchObject({ from: 6, to: 6, text: "brave ", len: 11 });
		expect(diffText("abcdef", "abef")).toEqual({ from: 2, to: 4, text: "", len: 6 });
		expect(diffText("abc", "abc")).toEqual({ from: 3, to: 3, text: "", len: 3 });

		const emitted: TspSurfaceEvent[] = [];
		emitEditorChange(editor, "hello", "hello!", 6, event => emitted.push(event));
		expect(emitted[0]).toMatchObject({ ev: "edit", id: "e1", from: 5, to: 5, text: "!", cursor: 6, len: 5 });
		expect(emitted[1]).toEqual({
			ev: "editor",
			id: "e1",
			text: "hello!",
			cursor: 6,
			anchor: null,
			mode: "NORMAL",
		});
		expect(emitted[2]).toMatchObject({ ev: "change", id: "e1", text: "hello!", cursor: 6 });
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
			node("future-text", "quantum-math", { text: "x < y" }),
			node("future-json", "mystery", { value: { alpha: 1 } }),
		]);
		expect(markup).toContain("x &lt; y");
		expect(markup).toContain("&quot;alpha&quot;: 1");
	});
});

describe("TspSurface math, tree, json, doc, shell and empty", () => {
	it("typesets math in a semantic math region", () => {
		const markup = render([node("m1", "math", { text: "E = mc^2", display: true })]);
		expect(markup).toContain("tsp-math");
		expect(markup).toContain("katex");
		expect(markup).toContain('role="math"');
		expect(markup).toContain('data-display="true"');
		expect(markup).toContain("E = mc^2");
		expect(markup).not.toContain("data-tsp-unknown");
	});

	it("renders open tree branches and hides folded children", () => {
		const markup = render([
			node("tree", "tree", {
				nodes: [
					{
						id: "root",
						label: "Root",
						open: true,
						children: [{ id: "child", label: "Child" }],
					},
					{
						id: "closed",
						label: "Closed",
						children: [{ id: "hidden", label: "Hidden" }],
					},
				],
			}),
		]);
		expect(markup).toContain('role="tree"');
		expect(markup).toContain('role="treeitem"');
		expect(markup).toContain("Root");
		expect(markup).toContain("Child");
		expect(markup).not.toContain("Hidden");
		expect(markup).toContain('aria-expanded="false"');
	});

	it("renders JSON values as an expandable tree", () => {
		const markup = render([
			node("json", "json", { value: { alpha: 1, nested: { beta: 2 } }, open: 1 }),
		]);
		expect(markup).toContain("tsp-json");
		expect(markup).toContain("alpha");
		expect(markup).toContain("nested");
		expect(markup).toContain("beta");
		expect(markup).toContain("<details open");
		expect(markup).not.toContain("data-tsp-unknown");
	});

	it("renders a Markdown doc with its comments", () => {
		const markup = render([
			node("doc", "doc", {
				text: "## Notes\n\nSome **bold** text.",
				comments: [{ id: "c1", quote: "Some", note: "Clarify this" }],
			}),
		]);
		expect(markup).toContain("tsp-doc");
		expect(markup).toContain("<h2");
		expect(markup).toContain("tsp-md-strong");
		expect(markup).toContain("Notes");
		expect(markup).toContain("Clarify this");
		expect(markup).not.toContain("data-tsp-unknown");
	});

	it("renders shell presentation rows and effect chips", () => {
		const markup = render([
			node("shell", "shell", {
				cwd: "/repo",
				presentation: {
					rows: [
						{
							id: "r1",
							segments: [{ text: "bun test", style: "accent" }],
							effects: [{ kind: "network", glyph: "⇅", label: "network", why: "fetches" }],
							meta: "1ms",
						},
					],
				},
			}),
		]);
		expect(markup).toContain("tsp-shell");
		expect(markup).toContain("bun test");
		expect(markup).toContain("network");
		expect(markup).toContain("1ms");
		expect(markup).not.toContain("data-tsp-unknown");
	});

	it("renders select as a picker and empty as a placeholder", () => {
		const markup = render([
			node("select", "select", { title: "Models", items: [{ id: "m1", label: "alpha" }], query: "" }),
			node("empty", "empty"),
		]);
		expect(markup).toContain("tsp-picker");
		expect(markup).toContain("alpha");
		expect(markup).toContain("tsp-empty-state");
		expect(markup).not.toContain("data-tsp-unknown");
	});
});

describe("kind coverage", () => {
	it("implements exactly the advertised hello vocabulary", () => {
		expect([...TSP_RENDERED_KINDS].sort()).toEqual([...TSP_KINDS].sort());
	});

	it("renders every advertised kind without the unknown fallback", () => {
		for (const kind of TSP_KINDS) {
			const markup = render([node(`kind-${kind}`, kind)]);
			expect(markup, kind).not.toContain(`data-tsp-unknown="${kind}"`);
			expect(markup, kind).not.toContain("tsp-unknown-label");
		}
	});
});

describe("ansiSegments", () => {
	it("keeps SGR styling and strips non-SGR escapes", () => {
		const segments = ansiSegments("\x1b[31mred\x1b[0m plain \x1b]0;title\x07ok \x1b[2J!");
		expect(segments.map(segment => segment.text).join("")).toBe("red plain ok !");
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

describe("overlay anchoring", () => {
	it("anchors the composer autocomplete at the caret instead of the screen center", () => {
		const markup = render([
			node("overlay", "overlay", { anchor: { caret: "composer-input" } }, [node("list", "list", {})]),
		]);
		expect(markup).toContain('data-anchor="caret"');
		expect(markup).toContain('data-anchor-node="composer-input"');
		expect(markup).not.toContain('data-anchor="center"');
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
					[node("tool-out", "ansi", { text: "ok" })],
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

describe("TspSurface extended conversation kinds", () => {
	it("renders block, message, attachment, trace, stacktrace, suggestions and questions", () => {
		const markup = render([
			node("block", "block", {}, [node("block-text", "text", { text: "inside block" })]),
			node("message", "message", { author: "Zeta", time: "now", status: "sent" }, [
				node("message-text", "text", { text: "hello" }),
			]),
			node("attachment", "attachment", {
				name: "report.txt",
				mime: "text/plain",
				size: "12 B",
				url: "https://example.com/report.txt",
			}),
			node("trace", "trace", {
				title: "Tool trace",
				status: "ok",
				lines: [{ id: "l1", title: "read", target: "a.ts", status: "done" }],
			}),
			node("stack", "stacktrace", {
				error: { type: "TypeError", message: "boom" },
				frames: [{ fn: "run", file: "a.ts", line: 3, col: 1 }],
			}),
			node("suggestions", "suggestions", { items: [{ id: "s1", text: "Try again" }] }),
			node("questions", "questions", { items: [{ id: "q1", question: "Continue?" }] }),
		]);
		for (const marker of [
			"tsp-block",
			"tsp-message",
			"tsp-attachment",
			"tsp-trace",
			"tsp-stacktrace",
			"tsp-suggestions",
			"tsp-questions",
		]) {
			expect(markup).toContain(marker);
		}
		expect(markup).not.toContain("tsp-unknown-label");
		expect(markup).toContain("Try again");
		expect(markup).toContain("Continue?");
		expect(markup).toContain("TypeError: boom");
	});
});

describe("TspSurface composer field", () => {
	it("draws decorations, the selection anchor, ghost text, sendable state and a caret", () => {
		const markup = render([
			node("composer", "editor", {
				text: "hello world",
				cursor: 8,
				anchor: 2,
				decor: [
					{ from: 0, to: 5, s: "accent strong", blob: "img-1" },
					{ from: 6, to: 11, s: "success", fx: "pulse" },
				],
				ghost: " everyone",
				sendable: true,
				typeahead: true,
			}),
		]);
		expect(markup).toContain('data-sendable="true"');
		expect(markup).toContain('data-typeahead="true"');
		expect(markup).toContain('data-cursor="8"');
		expect(markup).toContain('data-anchor="2"');
		expect(markup).toContain("tsp-field-rich");
		expect(markup).toContain("tsp-field-caret");
		expect(markup).toContain("tsp-field-ghost");
		expect(markup).toContain("everyone");
		expect(markup).toContain("tsp-tok-accent");
		expect(markup).toContain("tsp-tok-strong");
		expect(markup).toContain("tsp-tok-success");
		expect(markup).toContain("tsp-fx-pulse");
		expect(markup).toContain("tsp-field-selection");
		expect(markup).toContain('data-decor-blob="img-1"');
		expect(markup).toContain("hello");
		expect(markup).toContain("world");
	});

	it("keeps sendable independent of editability and marks a non-ready field", () => {
		const markup = render([
			node("readonly", "editor", { text: "locked", readonly: true, sendable: true }),
			node("not-ready", "editor", { text: "draft", sendable: false }),
		]);
		expect(markup).toContain('data-sendable="true"');
		expect(markup).toContain('data-sendable="false"');
		expect(markup).toContain("readonly");
	});

	it("folds a composer col to its compact line", () => {
		const markup = render([
			node("composer", "col", { role: "zeta.editor", folded: true }, [
				node("context", "col", { role: "zeta.composer.context" }, [
					node("context-text", "text", { text: "context line" }),
				]),
				node("line", "row", { role: "zeta.composer.line" }, [
					node("input", "editor", { text: "draft prompt", cursor: 12 }),
				]),
				node("bar", "row", { role: "zeta.composer.bar" }, [
					node("bar-text", "text", { text: "status bar" }),
				]),
			]),
		]);
		expect(markup).toContain('data-folded="true"');
		expect(markup).toContain("tsp-composer tsp-composer-folded");
		expect(markup).toContain("draft prompt");
		expect(markup).not.toContain("context line");
		expect(markup).not.toContain("status bar");
	});

	it("sends the whole buffered run once a typeahead field clears", () => {
		const composer = node("composer", "editor", { text: "hi", mode: "NORMAL" });
		expect(typeaheadHandoff(composer, "hi", null)).toEqual([]);
		expect(typeaheadHandoff(composer, "hi", { text: "hi", cursor: 2 })).toEqual([]);
		expect(typeaheadHandoff(composer, "hi", { text: "hi there", cursor: 8 })).toEqual([
			{ ev: "edit", id: "composer", from: 2, to: 2, text: " there", cursor: 8, len: 2 },
			{ ev: "editor", id: "composer", text: "hi there", cursor: 8, anchor: null, mode: "NORMAL" },
			{
				ev: "change",
				id: "composer",
				text: "hi there",
				cursor: 8,
				anchor: null,
				mode: "NORMAL",
			},
		]);
	});

	it("leaves a bar picker's query range and caret out of the editor drawing", () => {
		const markup = render([
			node("root", "col", {}, [
				node("dock", "col", {}, [
					node("composer-input", "editor", { text: "hello world", cursor: 8 }),
				]),
				node("layer", "col", {}, [
					node("picker", "picker", {
						search: "bar",
						anchor: { caret: "composer-input", query: [0, 5] },
						query: "hello",
						scopes: [{ id: "all", label: "All" }],
						items: [{ id: "m1", label: "alpha" }],
						order: ["m1"],
					}),
				]),
			]),
		]);
		expect(markup).toContain("tsp-picker-search-bar");
		expect(markup).toContain("tsp-picker-search-scope");
		expect(markup).toContain('data-search="bar"');
		expect(markup).toContain('data-anchor-node="composer-input"');
		expect(markup).toContain("tsp-field-query");
		expect(markup).not.toContain("tsp-field-caret");
		expect(markup).toContain("hello");
	});
});

describe("TspSurface dialogs, pickers and interaction props", () => {
	it("gives movable panels a drag grip inside the terminal", () => {
		const picker = render([
			node("picker", "picker", { title: "Models", query: "", items: [], order: [] }),
		]);
		expect(picker).toContain('class="tsp-drag-grip"');
		const overlay = render([node("app", "overlay", { role: "zeta.app.screen", size: "full" }, [])]);
		expect(overlay).toContain('class="tsp-drag-grip"');
		const page = renderToStaticMarkup(
			<TspSurface doc={makeDoc([node("page", "col")])} closable onClose={() => {}} />,
		);
		expect(page).toContain('class="tsp-drag-grip"');
		expect(page).toContain('class="tsp-button tsp-surface-close"');
	});

	it("draws provider marks as initials instead of a fallback glyph", () => {
		const markup = render([
			node("picker", "picker", {
				title: "Models",
				query: "",
				selected: "m1",
				scopeStyle: "rail",
				scopes: [
					{ id: "all", label: "All" },
					{ id: "local", label: "Local provider", mark: { text: "An", icon: "provider:anthropic", seed: "anthropic" } },
				],
				items: [
					{ id: "m1", label: "Claude", mark: { text: "An", icon: "provider:anthropic", seed: "anthropic" } },
				],
				order: ["m1"],
			}),
		]);
		expect(markup).toContain('class="tsp-avatar"');
		expect(markup).toContain(">AN<");
		expect(markup).not.toContain("◦");
		expect(markup).not.toContain('data-icon="provider:');
	});

	it("records the side an anchored overlay was asked to sit on", () => {
		const above = render([
			node("anchor", "text", { text: "anchor" }),
			node("dialog", "overlay", { anchor: { node: "anchor", side: "above" }, head: "Above" }, []),
		]);
		expect(above).toContain('data-anchor="node"');
		expect(above).toContain('data-anchor-side="above"');
		const below = render([
			node("anchor", "text", { text: "anchor" }),
			node("dialog", "overlay", { anchor: { node: "anchor", side: "below" } }, []),
		]);
		expect(below).toContain('data-anchor-side="below"');
	});

	it("renders the tiles layout with a short fact and the selected detail line", () => {
		const markup = render([
			node("picker", "picker", {
				title: "Models",
				layout: "tiles",
				density: "snug",
				query: "",
				selected: "m1",
				columns: [
					{ id: "name", head: "Name" },
					{ id: "ctx", head: "Context", format: "num" },
				],
				items: [
					{ id: "m1", label: "alpha", detail: "Fast model", facts: { name: "a-1", ctx: 200000 } },
					{ id: "m2", label: "beta", facts: { name: "b-2", ctx: 100000 } },
				],
				order: ["m1", "m2"],
			}),
		]);
		expect(markup).toContain('data-layout="tiles"');
		expect(markup).toContain("tsp-picker-snug");
		expect(markup).toContain("tsp-picker-tiles");
		expect(markup).toContain("tsp-picker-tile");
		expect(markup).toContain("tsp-picker-tile-short");
		expect(markup).toContain("a-1");
		expect(markup).toContain("tsp-picker-tile-detail");
		expect(markup).toContain("Fast model");
	});

	it("renders cards, timeline and tree layouts without collapsing to rows", () => {
		const base = {
			title: "Sessions",
			query: "",
			items: [
				{ id: "s1", label: "one", detail: "first", open: true, depth: 0 },
				{ id: "s2", label: "two", depth: 1 },
			],
			order: ["s1", "s2"],
		};
		const cards = render([node("cards", "picker", { ...base, layout: "cards" })]);
		expect(cards).toContain('data-layout="cards"');
		expect(cards).toContain("tsp-picker-cards");
		expect(cards).toContain("tsp-picker-card-item");
		expect(cards).toContain("first");

		const timeline = render([node("timeline", "picker", { ...base, layout: "timeline" })]);
		expect(timeline).toContain('data-layout="timeline"');
		expect(timeline).toContain("tsp-picker-timeline");
		expect(timeline).toContain("tsp-picker-timeline-mark");

		const tree = render([node("tree", "picker", { ...base, layout: "tree" })]);
		expect(tree).toContain('data-layout="tree"');
		expect(tree).toContain("tsp-picker-tree");
		expect(tree).toContain('role="treeitem"');
		expect(tree).toContain('aria-level="2"');
		expect(tree).toContain("padding-left:24px");
	});

	it("renders hovercard, action menu/hold/outside and layout motion props", () => {
		const markup = render([
			node("thing", "card", {
				hovercard: { k: "md", p: { text: "More detail" } },
				actions: {
					menu: ["copy", "-", { header: "Danger" }, { id: "delete", label: "Delete", danger: true }],
					hold: [{ id: "copy", label: "Copy" }],
					outside: "dismiss",
				},
				transition: "layout",
				transitionMs: 300,
				motionKey: "thing-1",
			}),
		]);
		expect(markup).toContain('data-hovercard="true"');
		expect(markup).toContain('data-actions-menu="true"');
		expect(markup).toContain('data-actions-hold="true"');
		expect(markup).toContain('data-actions-outside="dismiss"');
		expect(markup).toContain('data-transition="layout"');
		expect(markup).toContain('data-transition-ms="300"');
		expect(markup).toContain('data-motion-key="thing-1"');
	});

	it("decodes action menus and hovercard prop nodes", () => {
		expect(contextMenuEntries(["copy", "-", { header: "Danger" }, { id: "delete", label: "Delete", danger: true }])).toEqual([
			{ kind: "action", id: "copy", label: "Copy" },
			{ kind: "separator" },
			{ kind: "header", label: "Danger" },
			{ kind: "action", id: "delete", label: "Delete", danger: true },
		]);
		const card = propNodeToTspNode({
			k: "col",
			p: { gap: "sm" },
			c: [{ k: "text", p: { text: "inside" } }],
		});
		expect(card?.kind).toBe("col");
		expect(card?.props.gap).toBe("sm");
		expect(card?.children[0]).toMatchObject({ kind: "text", props: { text: "inside" } });
	});
});

describe("TspSurface swipe gestures", () => {
	it("names the configured sides and reports the throw on its node", () => {
		const card = node("card", "card", { actions: { swipe: { left: "archive", right: "star" } } });
		expect(swipeDirections(card.props)).toEqual(["left", "right"]);
		expect(swipeActionEvent(card, "left")).toEqual({ ev: "action", id: "card", act: "archive" });
		expect(swipeActionEvent(card, "right")).toEqual({ ev: "action", id: "card", act: "star" });
		expect(swipeActionEvent(card, "up")).toBeUndefined();
		const markup = render([card]);
		expect(markup).toContain('data-actions-swipe="left right"');
	});

	it("fires only past the threshold with a dominant axis; clicks, scrolling and diagonals never throw", () => {
		const start = { x: 100, y: 100, at: 1_000, id: "card" };
		// A click and a small jitter never throw.
		expect(swipeDirection(start, { x: 100, y: 100 }, 1_050)).toBeUndefined();
		expect(swipeDirection(start, { x: 106, y: 103 }, 1_900)).toBeUndefined();
		// A slow short drag stays below the distance threshold.
		expect(swipeDirection(start, { x: 140, y: 100 }, 2_500)).toBeUndefined();
		// A quick flick past the flick distance throws, a slow drag past the drag distance too.
		expect(swipeDirection(start, { x: 76, y: 102 }, 1_100)).toBe("left");
		expect(swipeDirection(start, { x: 170, y: 98 }, 2_500)).toBe("right");
		// A diagonal without a dominant axis never throws, however long.
		expect(swipeDirection(start, { x: 220, y: 190 }, 1_100)).toBeUndefined();
	});
});

describe("TspSurface picker preview placement", () => {
	it("draws the aside card only where the pane has room, else falls back to side", () => {
		expect(PICKER_ASIDE_MIN_WIDTH).toBe(900);
		expect(pickerPreviewPlacement("aside", undefined)).toBe("aside");
		expect(pickerPreviewPlacement("aside", 1200)).toBe("aside");
		expect(pickerPreviewPlacement("aside", PICKER_ASIDE_MIN_WIDTH - 1)).toBe("side");
		expect(pickerPreviewPlacement("side", 1200)).toBe("side");
		expect(pickerPreviewPlacement("below", 1200)).toBe("below");
		expect(pickerPreviewPlacement("none", 1200)).toBe("none");
	});

	it("marks the sheet with the resolved placement", () => {
		const markup = render([
			node("aside", "picker", { title: "Models", query: "", items: [], order: [], preview: "aside" }, [
				node("aside-preview", "text", { text: "preview body" }),
			]),
			node("below", "picker", { title: "Models", query: "", items: [], order: [], preview: "below" }, [
				node("below-preview", "text", { text: "below body" }),
			]),
		]);
		expect(markup).toContain('data-preview="aside"');
		expect(markup).toContain("tsp-picker-preview-aside");
		expect(markup).toContain('data-preview="below"');
		expect(markup.match(/tsp-picker-preview-aside/g) ?? []).toHaveLength(1);
	});
});

describe("TspSurface citations", () => {
	it("numbers cites per href, keeps an explicit number, and drops unsafe or repeated ones", () => {
		const spans = [
			{ t: "first", cite: { href: "https://a.example/x", title: "A" } },
			{ t: "second", cite: { href: "https://b.example/y", n: 7 } },
			{ t: "again", cite: { href: "https://a.example/x", title: "A" } },
			{ t: "bad", cite: { href: "javascript:alert(1)" } },
		];
		const planned = planCites(spans);
		expect(planned[0]!.map(cite => cite.n)).toEqual([1]);
		expect(planned[1]!.map(cite => cite.n)).toEqual([7]);
		expect(planned[2]!.map(cite => cite.n)).toEqual([1]);
		expect(planned[3]).toEqual([]);
		expect(citeSite({ href: "https://www.example.com/a" })).toBe("example.com");
		expect(citeSite({ href: "https://example.com/a", site: "Example" })).toBe("Example");
	});

	it("draws a chip with the tooltip and keeps the status extension on the same span", () => {
		const markup = render([
			node("a", "text", {
				spans: [
					{ t: "cited run", s: "strong", status: "running", cite: { href: "https://example.com/a", title: "Source A", snippet: "quote" } },
				],
			}),
		]);
		expect(markup).toContain("tsp-cite");
		expect(markup).toContain('data-n="1"');
		expect(markup).toContain('href="https://example.com/a"');
		expect(markup).toContain("Source A");
		expect(markup).toContain("quote");
		expect(markup).toContain("tsp-tok-strong");
	});
});

describe("TspSurface chart variants", () => {
	it("draws line, area, donut and scatter with the series tokens", () => {
		const line = render([
			node("line", "chart", { kind: "line", series: [{ label: "one", values: [1, 2, null, 4] }], labels: ["a", "b", "c", "d"] }),
		]);
		expect(line).toContain('data-kind="line"');
		expect(line).toContain("tsp-chart-line");
		const area = render([node("area", "chart", { kind: "area", series: [1, 2, 3] })]);
		expect(area).toContain('data-kind="area"');
		expect(area).toContain("tsp-chart-area");
		const donut = render([
			node("donut", "chart", {
				kind: "donut",
				unit: "%",
				series: [
					{ label: "a", value: 30 },
					{ label: "b", value: 70 },
				],
			}),
		]);
		expect(donut).toContain('data-kind="donut"');
		expect(donut).toContain("tsp-chart-donut-segment");
		expect(donut).toContain("tsp-chart-donut-total");
		const scatter = render([
			node("scatter", "chart", {
				kind: "scatter",
				points: [
					{ x: 1, y: 2, label: "p1" },
					{ x: 2, y: 3, label: "p2" },
				],
				frontier: "up-right",
				xUnit: "ms",
				yUnit: "$",
			}),
		]);
		expect(scatter).toContain('data-kind="scatter"');
		expect(scatter).toContain("tsp-chart-dot");
		expect(scatter).toContain('data-frontier="true"');
	});

	it("draws an empty variant as the empty note, and skips ragged or non-finite points", () => {
		const empty = render([node("empty", "chart", { kind: "line", series: [] })]);
		expect(empty).toContain('data-empty="true"');
		const ragged = render([
			node("ragged", "chart", {
				kind: "line",
				series: [
					{ values: [1, 2, 3] },
					{ values: [4] },
				],
			}),
		]);
		expect(ragged).toContain('data-kind="line"');
		expect(ragged).not.toContain('data-empty="true"');
		const scatter = render([
			node("dots", "chart", {
				kind: "scatter",
				xLog: true,
				points: [
					{ x: -1, y: 1 },
					{ x: 0, y: 2 },
					{ x: 10, y: 3 },
				],
			}),
		]);
		expect(scatter.match(/class="tsp-chart-dot"/g) ?? []).toHaveLength(1);
	});
});

describe("TspSurface attachment completeness", () => {
	it("renders the variant, meta line, removable × and ordered actions", () => {
		const markup = render([
			node("att", "attachment", {
				name: "notes.txt",
				variant: "tile",
				meta: "TXT · 12 B",
				removable: true,
				actions: [
					{ act: "open", icon: "open", title: "Open" },
					{ act: "copy", icon: "copy" },
				],
				href: "https://example.com/notes.txt",
			}),
		]);
		expect(markup).toContain('data-variant="tile"');
		expect(markup).toContain("TXT · 12 B");
		expect(markup).toContain('aria-label="Open"');
		expect(markup).toContain('aria-label="copy"');
		expect(markup).toContain('aria-label="Delete"');
		expect(markup).toContain("tsp-attachment-remove");
		expect(markup).toContain("tsp-attachment-action");
	});

	it("shows the upload state: a progress line while busy, the error line in the error state", () => {
		const busy = render([
			node("up", "attachment", { name: "shot.png", state: "uploading", progress: 0.4 }),
			node("busy", "attachment", { name: "waiting.png", state: "processing" }),
		]);
		expect(busy).toContain('data-state="uploading"');
		expect(busy).toContain('data-busy="true"');
		expect(busy).toContain("width:40%");
		expect(busy).toContain('data-indeterminate="true"');
		const failed = render([
			node("bad", "attachment", { name: "gone.png", state: "error", error: "Upload failed" }),
		]);
		expect(failed).toContain('data-state="error"');
		expect(failed).toContain("Upload failed");
	});

	it("falls back to the file glyph when the blob thumbnail is missing", () => {
		// The thumbnail URL is made in an effect, so a host with no blob (and the
		// static render) draw the file glyph instead of a broken <img>.
		const markup = render([node("thumb", "attachment", { name: "shot.png", blob: "missing-blob" })]);
		expect(markup).toContain("tsp-attachment-icon");
		expect(markup).not.toContain("<img");
		expect(markup).toContain('data-icon="file"');
	});
});

describe("TspSurface team workspace", () => {
	it("keeps the workspace tree, conversation and inspector as three ordered columns", () => {
		const markup = render([
			node("workspace", "col", { role: "zeta.team.workspace", gap: "sm" }, [
				node("columns", "row", { gap: "md" }, [
					node("nav", "col", { role: "zeta.team.workspace.sidebar", basis: 30 }, [
						node("nav-text", "text", { text: "workspace tree" }),
					]),
					node("center", "col", { role: "zeta.team.workspace.main", grow: 1 }, [
						node("message", "text", { text: "room conversation" }),
					]),
					node("inspector", "col", { role: "zeta.team.workspace.inspector", basis: 28 }, [
						node("inspector-text", "text", { text: "agent detail" }),
					]),
				]),
			]),
		]);
		expect(markup).toContain('data-role="zeta.team.workspace"');
		expect(markup).toContain('data-role="zeta.team.workspace.sidebar"');
		expect(markup).toContain('data-role="zeta.team.workspace.main"');
		expect(markup).toContain('data-role="zeta.team.workspace.inspector"');
		expect(markup).toContain("width:30ch");
		expect(markup).toContain("width:28ch");
		expect(markup).toContain("flex-grow:1");
		expect(markup.indexOf("workspace tree")).toBeLessThan(markup.indexOf("room conversation"));
		expect(markup.indexOf("room conversation")).toBeLessThan(markup.indexOf("agent detail"));
	});
});

describe("TspSurface side rail", () => {
	it("treats a side region's numeric basis as terminal cells", () => {
		const markup = render([
			node("root", "col", {}, [
				node("main", "col", {}, [node("transcript", "text", { text: "transcript" })]),
				node("side", "col", {}, [
					node("rail", "col", { role: "zeta.sidebar.rail", basis: 36, shrink: 0 }, [
						node("sidebar", "col", { role: "zeta.sidebar" }, [
							node("sidebar-text", "text", { text: "context gauge" }),
						]),
					]),
				]),
			]),
		]);
		expect(markup).toContain('data-tsp-region="side"');
		expect(markup).toContain('data-role="zeta.sidebar.rail"');
		expect(markup).toContain("width:36ch");
		expect(markup).toContain("36ch");
		expect(markup).not.toContain("3600%");
	});

	it("drops a side region whose content is entirely hidden", () => {
		const markup = render([
			node("root", "col", {}, [
				node("main", "col", {}, [node("t1", "text", { text: "transcript" })]),
				node("side", "col", {}, [
					node("rail", "col", { role: "zeta.sidebar.rail", basis: 36 }, [
						node("hidden-text", "text", { text: "hidden sidebar", hidden: true }),
						node("hidden-col", "col", {}, [
							node("nested-hidden", "text", { text: "also hidden", hidden: true }),
						]),
					]),
				]),
			]),
		]);
		expect(markup).toContain('data-tsp-region="main"');
		expect(markup).not.toContain('data-tsp-region="side"');
		expect(markup).not.toContain("hidden sidebar");
		expect(markup).not.toContain("also hidden");
	});

	it("renders IRC cards with semantic role and tone hooks for message-window styling", () => {
		const markup = render([
			node("irc", "card", { role: "zeta.irc.incoming", tone: "info", head: "IRC ⟵ Anna", collapsible: true }, [
				node("irc-md", "md", { text: "Review the parser" }),
			]),
		]);
		expect(markup).toContain('data-role="zeta.irc.incoming"');
		expect(markup).toContain('data-tone="info"');
		expect(markup).toContain("IRC ⟵ Anna");
		expect(markup).toContain("tsp-card");

		const outgoing = render([
			node("irc-out", "tool", {
				role: "zeta.tool.write",
				name: "write",
				title: "IRC",
				target: "➤ Reviewer",
				status: "done",
			}),
		]);
		expect(outgoing).toContain("tsp-irc-message");
		expect(outgoing).toContain("➤ Reviewer");
	});

	it("keeps the first screen composed: cards, composer and a cell-sized rail", () => {
		const markup = render([
			node("root", "col", {}, [
				node("main", "col", {}, [
					node("summary", "card", { head: "Summary" }, [
						node("summary-md", "md", { text: "All **checks** passed." }),
					]),
					node("composer", "col", { role: "zeta.editor" }, [
						node("composer-context", "col", { role: "zeta.composer.context" }, [
							node("context-text", "text", { text: "context" }),
						]),
						node("composer-line", "row", { role: "zeta.composer.line" }, [
							node("composer-input", "editor", {
								text: "ask zeta",
								cursor: 8,
								sendable: true,
							}),
						]),
					]),
				]),
				node("side", "col", {}, [
					node("rail", "col", { role: "zeta.sidebar.rail", basis: 36, shrink: 0 }, [
						node("sidebar", "col", { role: "zeta.sidebar" }, [
							node("sidebar-tree", "tree", {
								nodes: [{ id: "n1", label: "context", open: true }],
							}),
						]),
					]),
				]),
				node("layer", "col", {}, []),
			]),
		]);
		expect(markup).toContain('data-tsp-region="main"');
		expect(markup).toContain('data-tsp-region="side"');
		expect(markup).toContain("tsp-card");
		expect(markup).toContain("checks");
		expect(markup).toContain("tsp-md-strong");
		expect(markup).toContain("ask zeta");
		expect(markup).toContain("tsp-field-caret");
		expect(markup).toContain("width:36ch");
		expect(markup).not.toContain("3600%");
		expect(markup).not.toContain("data-tsp-unknown");
	});
});
