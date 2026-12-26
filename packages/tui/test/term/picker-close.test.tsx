/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The close control of picker and prefs sheets (ADR-0207 D9): a `closeAction`
 * turns the frame's top-right cells into the shared `×`, with a hit that runs
 * the page's own cancel action, a hover band and a pressed frame; a sheet
 * without one keeps its border.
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

function picker(closeAction?: string): UiNode {
	return (
		<picker
			key="picker"
			title="Models"
			items={[{ id: "a", label: "A" }]}
			selected="a"
			closeAction={closeAction}
		/>
	) as UiNode;
}

function prefs(closeAction?: string): UiNode {
	return (
		<prefs
			key="prefs"
			title="Settings"
			closeAction={closeAction}
			pages={[{ id: "appearance", label: "Appearance" }]}
			page="appearance"
			sections={[
				{
					id: "appearance",
					title: "Appearance",
					rows: [{ id: "row", label: "Row", control: { k: "switch", on: true } }],
				},
			]}
		/>
	) as UiNode;
}

describe("picker and prefs close", () => {
	test("draws the shared × and a hit for the page's close action", () => {
		for (const node of [picker("overlay.close"), prefs("overlay.close")]) {
			const block = renderBlock(node, 30, { env: staticEnvironment(theme) });
			const top = stripEscapes(block.rows[0]!);
			expect(top).toContain(CLOSE);
			expect(visibleWidth(top)).toBe(30);
			expect((block.hits ?? []).at(-1)).toEqual({
				row: 0,
				col: 26,
				width: 3,
				height: 1,
				node,
				act: "overlay.close",
			});
		}
	});

	test("keeps the border without a closeAction", () => {
		for (const node of [picker(), prefs()]) {
			const block = renderBlock(node, 30, { env: staticEnvironment(theme) });
			expect(stripEscapes(block.rows[0]!)).not.toContain(CLOSE);
			expect((block.hits ?? []).every(hit => hit.act !== "overlay.close")).toBe(true);
		}
	});

	test("bands on hover, inverts on press and leaves narrow sheets alone", () => {
		const node = picker("overlay.close");
		const hovered = staticEnvironment(theme);
		hovered.setHover({ node, act: "overlay.close" });
		expect(renderBlock(node, 30, { env: hovered }).rows[0]!).toContain(BAND);

		const pressed = staticEnvironment(theme);
		pressed.setPressed(node);
		expect(renderBlock(node, 30, { env: pressed }).rows[0]!).toContain(INVERSE);

		const narrow = renderBlock(node, 7, { env: staticEnvironment(theme) });
		expect(stripEscapes(narrow.rows[0]!)).not.toContain(CLOSE);
		expect((narrow.hits ?? []).some(hit => hit.act === "overlay.close")).toBe(false);
	});
});
