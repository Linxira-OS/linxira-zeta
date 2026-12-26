/**
 * Terminal look of the closed sidebar's bottom HUD (`row` `zeta.hud.bottom`):
 * the plan on the left, running agents on the right. Each half is an ordinary
 * `col` painted at `Math.floor((width - 1) / 2)` cells with a one-cell gap;
 * under 60 columns the halves stack, and under 40 only their header rows draw.
 * The half with nothing to show takes the whole width.
 *
 * The pointer bands a half's header (`selectedBg`) and peeks the plan's active
 * stage: the TODO half's own stage window is cropped to its summary row, to
 * the active stage plus up to five rows while hovered, and to the whole
 * window while a click pins it. Nothing here touches the transcript.
 */
import type { UiNode } from "@linxiraos/pi-tui";
import { type Block, defineRolePainter, EMPTY_BLOCK, type Hit, type PaintContext } from "@linxiraos/pi-tui/term/paint";
import { padTo } from "@linxiraos/pi-tui/text/width";
import type { BottomHudModel } from "../../dock/bottom-hud";
import { fillRow, termOf } from "../messages/fill";
import { terminalPaddingX } from "../terminal-padding";

/** Below this many columns the halves stack instead of splitting. */
export const BOTTOM_HUD_SPLIT_MIN = 60;
/** Below this many columns only the halves' headers draw. */
export const BOTTOM_HUD_HEADER_MIN = 40;
/** Stage-window rows a hover peek shows under the summary (title plus up to five tasks). */
export const BOTTOM_HUD_PEEK_ROWS = 6;

const TODO_ROLE = "zeta.hud.bottom.todo";
const AGENTS_ROLE = "zeta.hud.bottom.agents";

/** A node's wire role. */
function roleOf(node: UiNode): string | undefined {
	const role = node.props().role;
	return typeof role === "string" ? role : undefined;
}

/** `block` cut to `rows`, dropping hits that would land below the cut. */
function clipBlock(block: Block, rows: number): Block {
	const keep = Math.max(0, Math.min(rows, block.rows.length));
	if (keep === block.rows.length) return block;
	const hits = block.hits
		?.filter(hit => hit.row < keep)
		.map(hit => ({ ...hit, height: Math.min(hit.height, keep - hit.row) }));
	return { rows: block.rows.slice(0, keep), ...(hits && hits.length > 0 ? { hits } : {}) };
}

/** Whether the pointer is over `node` or one of its direct children (a row's own hit). */
function hoveredInside(cx: PaintContext, node: UiNode): boolean {
	if (cx.hovered(node)) return true;
	return node.children().some(child => cx.hovered(child) !== undefined);
}

/**
 * Paint one half at `width`, crop it to `visible` rows, band its header while
 * hovered and inset its cells by the terminal padding.
 */
function paintHalf(cx: PaintContext, node: UiNode, width: number, visible: number, hovered: boolean): Block {
	// A one-cell terminal still draws its own column: never let the inset push a row past `width`.
	const inset = Math.min(terminalPaddingX(), Math.max(0, width - 1));
	const pad = " ".repeat(inset);
	const content = Math.max(1, width - inset);
	const block = clipBlock(cx.paint(node, content), visible);
	const rows = block.rows.map(
		(row, index) => `${pad}${index === 0 && hovered ? fillRow(cx.theme, "selectedBg", row, content) : row}`,
	);
	const hits = block.hits?.map(hit => ({ ...hit, col: hit.col + inset }));
	return { rows, ...(hits && hits.length > 0 ? { hits } : {}) };
}

/** The rows a half shows: its header, a peek, or its whole window. */
function visibleRows(
	model: BottomHudModel,
	todo: boolean,
	natural: number,
	hovered: boolean,
	headersOnly: boolean,
): number {
	if (natural === 0) return 0;
	if (headersOnly) return 1;
	if (!todo) return natural;
	if (model.todoPinned()) return natural;
	return hovered ? Math.min(natural, 1 + BOTTOM_HUD_PEEK_ROWS) : 1;
}

/** Paint a half at its full width; the crop needs the half's natural height first. */
function paintSolo(cx: PaintContext, model: BottomHudModel, node: UiNode, todo: boolean, headersOnly: boolean): Block {
	const hovered = hoveredInside(cx, node);
	const natural = paintHalf(cx, node, cx.width, Number.MAX_SAFE_INTEGER, hovered).rows.length;
	return paintHalf(cx, node, cx.width, visibleRows(model, todo, natural, hovered, headersOnly), hovered);
}

/** Two halves side by side, one cell apart; hits shift to their columns. */
function joinHalves(left: Block, right: Block, width: number): Block {
	const half = Math.floor((width - 1) / 2);
	if (half < 1) return left.rows.length > 0 ? left : right;
	const height = Math.max(left.rows.length, right.rows.length);
	const rows: string[] = [];
	for (let row = 0; row < height; row++) {
		const line = `${padTo(left.rows[row] ?? "", half)} ${right.rows[row] ?? ""}`;
		rows.push(line.trimEnd() === "" ? "" : line.trimEnd());
	}
	const hits: Hit[] = [...(left.hits ?? []), ...(right.hits ?? []).map(hit => ({ ...hit, col: hit.col + half + 1 }))];
	return { rows, ...(hits.length > 0 ? { hits } : {}) };
}

/** The halves stacked with one blank row between; hits shift down. */
function stackHalves(top: Block, bottom: Block): Block {
	if (top.rows.length === 0) return bottom;
	if (bottom.rows.length === 0) return top;
	const offset = top.rows.length + 1;
	const hits: Hit[] = [...(top.hits ?? []), ...(bottom.hits ?? []).map(hit => ({ ...hit, row: hit.row + offset }))];
	return {
		rows: [...top.rows, "", ...bottom.rows],
		...(hits.length > 0 ? { hits } : {}),
	};
}

function paintBottomHud(node: UiNode, cx: PaintContext): Block {
	const model = termOf<{ bottomHud: BottomHudModel }>(node).bottomHud;
	if (!model) return EMPTY_BLOCK;
	const children = node.children();
	const todoNode = children.find(child => roleOf(child) === TODO_ROLE);
	const agentsNode = children.find(child => roleOf(child) === AGENTS_ROLE);
	if (!todoNode && !agentsNode) return EMPTY_BLOCK;
	const headersOnly = cx.width < BOTTOM_HUD_HEADER_MIN;
	const stacked = cx.width < BOTTOM_HUD_SPLIT_MIN;

	if (stacked) {
		const todo = todoNode ? paintSolo(cx, model, todoNode, true, headersOnly) : EMPTY_BLOCK;
		const agents = agentsNode ? paintSolo(cx, model, agentsNode, false, headersOnly) : EMPTY_BLOCK;
		return stackHalves(todo, agents);
	}

	const half = Math.floor((cx.width - 1) / 2);
	const paintSplit = (child: UiNode, todo: boolean): Block => {
		const hovered = hoveredInside(cx, child);
		const natural = paintHalf(cx, child, half, Number.MAX_SAFE_INTEGER, hovered).rows.length;
		return paintHalf(cx, child, half, visibleRows(model, todo, natural, hovered, headersOnly), hovered);
	};
	const todo = todoNode ? paintSplit(todoNode, true) : EMPTY_BLOCK;
	const agents = agentsNode ? paintSplit(agentsNode, false) : EMPTY_BLOCK;
	// A half with nothing to show leaves the whole row to the other one.
	if (todo.rows.length === 0 && agents.rows.length === 0) return EMPTY_BLOCK;
	if (todo.rows.length === 0) return paintSolo(cx, model, agentsNode!, false, headersOnly);
	if (agents.rows.length === 0) return paintSolo(cx, model, todoNode!, true, headersOnly);
	return joinHalves(todo, agents, cx.width);
}

defineRolePainter("row", "zeta.hud.bottom", paintBottomHud);
