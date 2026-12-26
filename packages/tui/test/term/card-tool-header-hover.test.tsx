/** @jsxImportSource @linxiraos/pi-tui */
/**
 * A foldable card's header is its only hit (ADR-0207 D3): hovering bands the
 * head and accents the disclosure glyph, pressing folds it through the
 * `toggle` event, and the body stays untouched so pointer selection works.
 * The generic `tool` painter mirrors the same reaction for hosts without the
 * app's `zeta.tool` look.
 */
import { describe, expect, test } from "bun:test";
import type { UiNode } from "@linxiraos/pi-tui";
import { staticEnvironment } from "@linxiraos/pi-tui/term/paint";
import "@linxiraos/pi-tui/term/painters/index";
import { renderBlock } from "@linxiraos/pi-tui/term/render";
import { stripEscapes } from "@linxiraos/pi-tui/text/ansi";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";

const theme = loadThemeSync("dark");
const BAND = theme.bgSgr("selectedBg");
const ACCENT = theme.fgSgr("accent");

function hovered(node: UiNode) {
	const env = staticEnvironment(theme);
	env.setHover({ node });
	return env;
}

describe("card header", () => {
	function card(collapsed: boolean): UiNode {
		return (
			<card key="card" head="Plan" collapsible collapsed={collapsed}>
				<text key="body" text="detail" />
			</card>
		) as UiNode;
	}

	test("hits only the header and bands it on hover", () => {
		const node = card(true);
		const block = renderBlock(node, 26, { env: staticEnvironment(theme) });
		expect(block.hits).toEqual([{ row: 0, col: 0, width: 26, height: 1, node, act: "card.toggle" }]);
		expect(stripEscapes(block.rows[0]!)).toContain("Plan");
		expect(stripEscapes(block.rows[0]!)).toContain(theme.symbols.symbol("nav.expand"));

		const banded = renderBlock(node, 26, { env: hovered(node) }).rows[0]!;
		expect(banded).toContain(BAND);
		expect(banded).toContain(ACCENT);
	});

	test("shows its collapsed body never, its expanded body without a hover change", () => {
		const collapsed = card(true);
		expect(renderBlock(collapsed, 26, { env: staticEnvironment(theme) }).rows).toHaveLength(2);

		const expanded = card(false);
		const idle = renderBlock(expanded, 26, { env: staticEnvironment(theme) }).rows;
		const hov = renderBlock(expanded, 26, { env: hovered(expanded) }).rows;
		expect(idle).toHaveLength(3);
		expect(stripEscapes(idle[1]!)).toContain("detail");
		expect(hov[1]).toBe(idle[1]);
	});

	test("a card that cannot fold has no hit", () => {
		const fixed = (
			<card key="fixed" head="Plan">
				<text key="body" text="detail" />
			</card>
		) as UiNode;
		const block = renderBlock(fixed, 26, { env: staticEnvironment(theme) });
		expect(block.hits).toBeUndefined();
	});
});

describe("generic tool header", () => {
	function tool(collapsible: boolean): UiNode {
		return (
			<tool
				key="tool"
				name="bash"
				title="Bash"
				status="done"
				collapsible={collapsible}
				collapsed
				preview={{ lines: 1 }}
			>
				<text key="out" text="out" />
			</tool>
		) as UiNode;
	}

	test("hits only the header, bands it and accents the marker on hover", () => {
		const node = tool(true);
		const block = renderBlock(node, 30, { env: staticEnvironment(theme) });
		expect(block.hits).toEqual([{ row: 0, col: 0, width: 30, height: 1, node, act: "tool.toggle" }]);
		expect(stripEscapes(block.rows[0]!)).toContain(theme.symbols.symbol("nav.expand"));
		expect(block.rows).toHaveLength(3);

		const hov = renderBlock(node, 30, { env: hovered(node) });
		expect(hov.rows[0]).toContain(BAND);
		expect(hov.rows[0]).toContain(ACCENT);
		expect(hov.rows[1]).toBe(block.rows[1]);
	});

	test("an uncollapsible tool has no hit and no marker", () => {
		const node = tool(false);
		const block = renderBlock(node, 30, { env: staticEnvironment(theme) });
		expect(block.hits).toBeUndefined();
		expect(stripEscapes(block.rows[0]!)).not.toContain(theme.symbols.symbol("nav.expand"));
	});
});
