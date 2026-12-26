/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The overlay's close control (ADR-0207 D9): a `closeAction` reserves the
 * top-right cells of the top border for a `×`, emits a hit there that runs
 * the page's cancel action, bands on hover, inverts on press, and leaves the
 * head room; without a `closeAction` there is no control.
 */
import { describe, expect, test } from "bun:test";
import type { UiNode } from "@linxiraos/pi-tui";
import { staticEnvironment } from "@linxiraos/pi-tui/term/paint";
import "@linxiraos/pi-tui/term/painters/index";
import { renderBlock } from "@linxiraos/pi-tui/term/render";
import { stripEscapes } from "@linxiraos/pi-tui/text/ansi";
import { visibleWidth } from "@linxiraos/pi-tui/text/width";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";

const theme = loadThemeSync("dark");
const BAND = theme.bgSgr("selectedBg");
const INVERSE = theme.style("inverse", "x").slice(0, theme.style("inverse", "x").indexOf("x"));
const CLOSE = theme.symbols.icon("x") || "×";

function sheet(props: { head?: string; closeAction?: string; modal?: boolean }): UiNode {
	return (
		<overlay head={props.head ?? "Settings"} closeAction={props.closeAction} modal={props.modal ?? true} key="sheet">
			<text key="body" text="body" />
		</overlay>
	) as UiNode;
}

describe("overlay close", () => {
	test("draws a × in the top-right cells with a hit for the page's close action", () => {
		const overlay = sheet({ closeAction: "overlay.close" });
		const block = renderBlock(overlay, 30, { env: staticEnvironment(theme) });
		const top = stripEscapes(block.rows[0]!);
		expect(top).toContain("Settings");
		expect(top).toContain(CLOSE);
		expect(visibleWidth(top)).toBe(30);
		expect(block.hits).toEqual([{ row: 0, col: 26, width: 3, height: 1, node: overlay, act: "overlay.close" }]);
	});

	test("draws no control without a closeAction, modal or not", () => {
		for (const modal of [true, false]) {
			const overlay = sheet({ modal });
			const block = renderBlock(overlay, 30, { env: staticEnvironment(theme) });
			expect(stripEscapes(block.rows[0]!)).not.toContain(CLOSE);
			expect(block.hits).toEqual([]);
		}
	});

	test("cuts the head so it never reaches the close cells", () => {
		const overlay = sheet({ head: "H".repeat(80), closeAction: "overlay.close" });
		const top = stripEscapes(renderBlock(overlay, 30, { env: staticEnvironment(theme) }).rows[0]!);
		expect(visibleWidth(top)).toBe(30);
		// The close cell is ` × ` at columns width-4..width-1; the glyph sits one cell in.
		expect(top.indexOf(CLOSE)).toBe(30 - 3);
	});

	test("bands on hover, inverts on press and disappears when too narrow", () => {
		const overlay = sheet({ closeAction: "overlay.close" });
		const hovered = staticEnvironment(theme);
		hovered.setHover({ node: overlay, act: "overlay.close" });
		const hoverTop = renderBlock(overlay, 30, { env: hovered }).rows[0]!;
		expect(hoverTop).toContain(BAND);
		expect(stripEscapes(hoverTop)).toContain(CLOSE);

		const pressed = staticEnvironment(theme);
		pressed.setPressed(overlay);
		const pressedTop = renderBlock(overlay, 30, { env: pressed }).rows[0]!;
		expect(pressedTop).toContain(INVERSE);

		const narrow = renderBlock(overlay, 7, { env: staticEnvironment(theme) });
		expect(stripEscapes(narrow.rows[0]!)).not.toContain(CLOSE);
		expect(narrow.hits).toEqual([]);
	});
});
