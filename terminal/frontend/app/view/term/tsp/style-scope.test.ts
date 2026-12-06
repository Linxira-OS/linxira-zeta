// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
	TSP_MAX_STYLESHEET_BYTES,
	TSP_MAX_STYLESHEET_TOTAL_BYTES,
	isStylesheetName,
	scopeStylesheet,
	scopeStylesheets,
	utf8ByteLength,
} from "./style-scope";

const SCOPE = ":r0:";
const PREFIX = `[data-tsp-scope="${SCOPE}"]`;

/** A syntactically valid sheet of exactly `bytes` UTF-8 bytes. */
function paddedSheet(bytes: number): string {
	const rule = ".x{color:red}";
	return rule + " ".repeat(bytes - rule.length);
}

describe("utf8ByteLength", () => {
	it("counts UTF-8 bytes, including surrogate pairs", () => {
		expect(utf8ByteLength("abc")).toBe(3);
		expect(utf8ByteLength("界")).toBe(3);
		expect(utf8ByteLength("🧲")).toBe(4);
		expect(utf8ByteLength("a界🧲")).toBe(8);
		expect(utf8ByteLength("\ud800")).toBe(3);
	});
});

describe("stylesheet names", () => {
	it("accepts the wire grammar and rejects path-like names", () => {
		expect(isStylesheetName("theme")).toBe(true);
		expect(isStylesheetName("zeta-theme_2")).toBe(true);
		expect(isStylesheetName("")).toBe(false);
		expect(isStylesheetName("bad name")).toBe(false);
		expect(isStylesheetName("../theme")).toBe(false);
		expect(isStylesheetName("x".repeat(65))).toBe(false);
	});
});

describe("scopeStylesheet", () => {
	it("prefixes every selector and maps document roots onto the surface root", () => {
		const css = scopeStylesheet(
			".card{color:red}:root{--tone:red}html body .x{padding:1px}body.dark>.y{margin:0}",
			SCOPE,
		);
		expect(css).toContain(`${PREFIX} .card{color:red}`);
		expect(css).toContain(`${PREFIX}{--tone:red}`);
		expect(css).not.toContain("html body");
		expect(css).toContain(`${PREFIX}.dark>.y{margin:0}`);
	});

	it("lets a root rule theme the surface but not reposition the pane", () => {
		const css = scopeStylesheet(
			":root{position:fixed;inset:0;z-index:99999;color:red;--tone:blue}.card{position:fixed;inset:0}",
			SCOPE,
		);
		expect(css).toContain(`${PREFIX}{color:red;--tone:blue}`);
		expect(css).not.toContain(":root");
		expect(css).not.toContain("position:fixed;inset:0;z-index");
		// Descendants are contained by the surface's paint containment.
		expect(css).toContain(`${PREFIX} .card{position:fixed;inset:0}`);
	});

	it("keeps nested conditional and scope blocks", () => {
		const css = scopeStylesheet(
			"@media (min-width: 1px){.a{color:red}}@supports (display:grid){.b{display:grid}}@scope{:scope{--x:1}.c{color:blue}}",
			SCOPE,
		);
		expect(css).toContain(`@media (min-width: 1px){${PREFIX} .a{color:red}}`);
		expect(css).toContain(`@supports (display:grid){${PREFIX} .b{display:grid}}`);
		expect(css).toContain(`${PREFIX}{--x:1}`);
		expect(css).toContain(`${PREFIX} .c{color:blue}`);
	});

	it("unwraps cascade layers instead of registering a document-global name", () => {
		const css = scopeStylesheet("@layer guest{.a{color:red}}", SCOPE);
		expect(css).toContain(`${PREFIX} .a{color:red}`);
		expect(css).not.toContain("@layer");
	});

	it("keeps the native palette's @scope theme", () => {
		const css = scopeStylesheet(
			"@scope{:scope{color-scheme:dark;--tsp-theme-text:rgb(1,2,3)}.tsp-tok-text{color:var(--tsp-theme-text)}.tsp-tok-background{background-color:rgb(4,5,6)}}",
			SCOPE,
		);
		expect(css).toContain(`${PREFIX}{color-scheme:dark;--tsp-theme-text:rgb(1,2,3)}`);
		expect(css).toContain(`${PREFIX} .tsp-tok-text{color:var(--tsp-theme-text)}`);
		expect(css).toContain(`${PREFIX} .tsp-tok-background{background-color:rgb(4,5,6)}`);
	});

	it("drops document-global at-rules and resource loads", () => {
		const css = scopeStylesheet(
			[
				"@import url(https://example.com/x.css);",
				"@font-face{font-family:x;src:url(https://example.com/x.woff2)}",
				"@keyframes spin{from{opacity:0}to{opacity:1}}",
				"@page{margin:0}",
				"@property --x{syntax:'<length>';inherits:false;initial-value:0}",
				".remote{background:url(https://example.com/x.png)}",
				".local{background:url('data:image/png;base64,AA')}",
				".escaped{background:\\75 rl(https://example.com/x.png)}",
				".drag{-webkit-app-region:drag;app-region:drag;color:red}",
				".fn{background:image('https://example.com/x.png');color:green}",
				".attr{content:attr(data-x);color:orange}",
				".script{background:javascript:alert(1);color:purple}",
			].join(""),
			SCOPE,
		);
		expect(css).not.toContain("@import");
		expect(css).not.toContain("@font-face");
		expect(css).not.toContain("@keyframes");
		expect(css).not.toContain("@page");
		expect(css).not.toContain("@property");
		expect(css).not.toContain("https://example.com");
		expect(css).toContain(`.local{background:url('data:image/png;base64,AA')}`);
		expect(css).not.toContain(".escaped");
		expect(css).toContain(`${PREFIX} .drag{color:red}`);
		expect(css).not.toContain("app-region");
		expect(css).toContain(`${PREFIX} .fn{color:green}`);
		expect(css).toContain(`${PREFIX} .attr{color:orange}`);
		expect(css).toContain(`${PREFIX} .script{color:purple}`);
		expect(css).not.toContain("attr(");
		expect(css).not.toContain("javascript:");
	});

	it("does not let a selector reach a surface sibling", () => {
		const css = scopeStylesheet(
			[
				"+ .outside{color:red}",
				"~ .outside{color:red}",
				":root + .outside{color:red}",
				":root:has(+ .outside){color:red}",
				"| .outside{color:red}",
				">>> .outside{color:red}",
				".inside>.x{color:blue}",
			].join(""),
			SCOPE,
		);
		expect(css).not.toContain(".outside");
		expect(css).toContain(`${PREFIX} .inside>.x{color:blue}`);
	});

	it("drops a malformed header instead of emitting it unscoped", () => {
		const css = scopeStylesheet(
			".safe{color:red}@media x} .evil{background:url(https://example.com/x)} .later{color:blue}",
			SCOPE,
		);
		expect(css).toContain(`${PREFIX} .safe{color:red}`);
		expect(css).toContain(`${PREFIX} .later{color:blue}`);
		expect(css).not.toContain(".evil");
		expect(css).not.toContain("https://example.com");
	});

	it("keeps a selector list spread over lines", () => {
		const css = scopeStylesheet(".card,\n  .panel{color:red}", SCOPE);
		expect(css).toContain(`${PREFIX} .card,${PREFIX} .panel{color:red}`);
	});

	it("drops comments and malformed tails without losing earlier rules", () => {
		const css = scopeStylesheet(".a{color:red}/* a comment */ .b{color:blue} .tail{", SCOPE);
		expect(css).toContain(`${PREFIX} .a{color:red}`);
		expect(css).toContain(`${PREFIX} .b{color:blue}`);
		expect(css).not.toContain("comment");
	});
});

describe("scopeStylesheets", () => {
	it("enforces the per-sheet and per-surface byte budgets", () => {
		expect(TSP_MAX_STYLESHEET_BYTES * 4).toBe(TSP_MAX_STYLESHEET_TOTAL_BYTES);
		const sheet = paddedSheet(TSP_MAX_STYLESHEET_BYTES);
		const styles = new Map([
			["one", sheet],
			["two", sheet],
			["three", sheet],
			["four", sheet],
			["five", sheet],
			["huge", "b".repeat(TSP_MAX_STYLESHEET_BYTES + 1)],
			["bad name", ".x{}"],
		]);
		const scoped = scopeStylesheets(styles, SCOPE);
		expect(scoped.map(item => item.name)).toEqual(["one", "two", "three", "four"]);
	});

	it("lets a later small sheet through when the budget allows it", () => {
		const styles = new Map([
			["one", paddedSheet(60 * 1024)],
			["two", ".x{color:red}"],
		]);
		expect(scopeStylesheets(styles, SCOPE).map(item => item.name)).toEqual(["one", "two"]);
	});
});
