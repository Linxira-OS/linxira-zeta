/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The button and action-row painters' states (ADR-0207 D3): the hover band
 * on the clickable rect, the focus band, a one-frame pressed inversion, dim
 * and inert disabled/busy buttons, the `on` selection band with an accent
 * glyph, icon-only labels and narrow truncation.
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
const ACCENT = theme.fgSgr("accent");
const DIM = theme.fgSgr("dim");
const INVERSE = theme.style("inverse", "x").slice(0, theme.style("inverse", "x").indexOf("x"));

function node(jsx: unknown): UiNode {
	return jsx as UiNode;
}

describe("button states", () => {
	test("draws its label row and one click hit at idle", () => {
		const button = node(<button text="Go" actions={{ click: "go" }} />);
		const block = renderBlock(button, 20, { env: staticEnvironment(theme) });
		expect(block.rows.map(stripEscapes)).toEqual(["[ Go ]"]);
		expect(block.hits).toEqual([{ row: 0, col: 0, width: 6, height: 1, node: button, act: "go" }]);
	});

	test("bands the label on hover and focus, never when inert", () => {
		const button = node(<button text="Go" actions={{ click: "go" }} />);
		const idle = renderBlock(button, 20, { env: staticEnvironment(theme) }).rows[0]!;
		const hovered = staticEnvironment(theme);
		hovered.setHover({ node: button, act: "go" });
		const hover = renderBlock(button, 20, { env: hovered }).rows[0]!;
		const focused = renderBlock(button, 20, { env: staticEnvironment(theme, { focus: button }) }).rows[0]!;
		expect(hover).not.toBe(idle);
		expect(hover).toContain(BAND);
		expect(stripEscapes(hover)).toBe("[ Go ]");
		expect(focused).toContain(BAND);

		const disabled = node(<button text="Go" disabled="not now" actions={{ click: "go" }} />);
		const dimmed = staticEnvironment(theme);
		dimmed.setHover({ node: disabled, act: "go" });
		const inert = renderBlock(disabled, 20, { env: dimmed });
		expect(inert.rows[0]).toContain(DIM);
		expect(inert.rows[0]).not.toContain(BAND);
		expect(inert.hits).toBeUndefined();
	});

	test("inverts for one frame while pressed", () => {
		const button = node(<button text="Go" actions={{ click: "go" }} />);
		const pressed = staticEnvironment(theme);
		pressed.setPressed(button);
		const row = renderBlock(button, 20, { env: pressed }).rows[0]!;
		expect(INVERSE).not.toBe("");
		expect(row).toContain(INVERSE);
		expect(stripEscapes(row)).toBe("[ Go ]");

		const inert = node(<button text="Go" disabled="" actions={{ click: "go" }} />);
		const dimmedPressed = staticEnvironment(theme);
		dimmedPressed.setPressed(inert);
		expect(renderBlock(inert, 20, { env: dimmedPressed }).rows[0]).not.toContain(INVERSE);
	});

	test("shows a spinner and no hit while busy", () => {
		const button = node(<button text="Saving" busy actions={{ click: "save" }} />);
		const block = renderBlock(button, 24, { env: staticEnvironment(theme) });
		expect(stripEscapes(block.rows[0]!)).toBe(`[ ${theme.symbols.spinnerFrames[0]} Saving ]`);
		expect(block.hits).toBeUndefined();
	});

	test("bands an on toggle and tints its glyph accent", () => {
		const button = node(<button text="Wrap" icon="folder" on actions={{ click: "wrap" }} />);
		const row = renderBlock(button, 30, { env: staticEnvironment(theme) }).rows[0]!;
		expect(row).toContain(BAND);
		expect(row).toContain(ACCENT);
		expect(stripEscapes(row)).toBe(`[ ${theme.symbols.icon("folder")} Wrap ]`);
	});

	test("draws icon-only labels and cuts at the width", () => {
		const icon = node(<button icon="folder" title="Folder" actions={{ click: "open" }} />);
		const label = stripEscapes(renderBlock(icon, 20, { env: staticEnvironment(theme) }).rows[0]!);
		expect(label).toBe(`[ ${theme.symbols.icon("folder")} ]`);

		const long = node(<button text="A very long action label" actions={{ click: "long" }} />);
		const cut = renderBlock(long, 9, { env: staticEnvironment(theme) }).rows[0]!;
		expect(visibleWidth(cut)).toBeLessThanOrEqual(9);
	});
});

describe("action row", () => {
	function row(): UiNode {
		return node(
			<buttons role="zeta.ui.actions">
				<button key="a" text="A" actions={{ click: "a" }} />
				<button key="b" text="B" actions={{ click: "b" }} />
			</buttons>,
		);
	}

	test("lays children one cell apart with a hit each", () => {
		const actions = row();
		const block = renderBlock(actions, 20, { env: staticEnvironment(theme) });
		expect(block.rows.map(stripEscapes)).toEqual(["[ A ] [ B ]"]);
		expect(block.hits?.map(hit => ({ col: hit.col, act: hit.act }))).toEqual([
			{ col: 0, act: "a" },
			{ col: 6, act: "b" },
		]);
	});

	test("bands and presses only the pointed child", () => {
		const actions = row();
		const second = actions.children()[1]!;
		const hovered = staticEnvironment(theme);
		hovered.setHover({ node: second, act: "b" });
		const hoverRow = renderBlock(actions, 20, { env: hovered }).rows[0]!;
		expect(hoverRow.match(new RegExp(BAND.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"))).toHaveLength(1);
		expect(stripEscapes(hoverRow)).toBe("[ A ] [ B ]");

		const pressed = staticEnvironment(theme);
		pressed.setPressed(second);
		const pressedRow = renderBlock(actions, 20, { env: pressed }).rows[0]!;
		expect(pressedRow.match(new RegExp(INVERSE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"))).toHaveLength(1);
	});
});
