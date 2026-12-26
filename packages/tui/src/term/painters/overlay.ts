/**
 * `overlay`: a floating sheet — a rounded frame with `head` set into its top
 * border and its children stacked inside, one column of inset each side.
 * The backend sizes and places it (a `full` overlay gets the screen's height
 * and its body is padded to fill it).
 *
 * When the sheet names a `closeAction`, the top border reserves its right
 * cells for a close glyph: hovering bands it, a press inverts it for one
 * frame, and a click runs the sheet's own cancel action. The head is cut to
 * leave those cells and one border cell free.
 *
 * Every cell of the sheet belongs to the sheet: a child row is closed (open
 * attributes and an open OSC 8 hyperlink) before its padding is added, so the
 * cells the row leaves blank cannot pick up the underline or link of text the
 * sheet is composited over.
 */
import type { TspOverlayProps } from "@linxiraos/pi-wire";
import { HYPERLINK_CLOSE, SGR_RESET } from "../../driver/output/ansi";
import { hasOpenHyperlink } from "../../text/osc";
import { padTo, truncate, visibleWidth } from "../../text/width";
import { type Block, definePainter, EMPTY_BLOCK, type Hit } from "../paint";
import { styledText } from "./layout";

/** Cells the top border reserves for the close control (` × `). */
const CLOSE_CELLS = 3;
/** Below this width the close control is left out (there is no room for a head beside it). */
const CLOSE_MIN_WIDTH = 8;

/** `row` with its styles and links closed, so everything after it on the line is plain. */
function closedRow(row: string): string {
	if (!row.includes("\x1b")) return row;
	return `${row}${SGR_RESET}${hasOpenHyperlink(row) ? HYPERLINK_CLOSE : ""}`;
}

definePainter("overlay", (node, cx): Block => {
	const width = cx.width;
	if (width < 4) return EMPTY_BLOCK;
	const theme = cx.theme;
	const props = node.props() as TspOverlayProps & { closeAction?: string };
	const box = theme.symbols.box;
	const inner = width - 4;
	const border = (text: string): string => theme.fg("border", text);
	const closeAction = props.closeAction !== undefined && width >= CLOSE_MIN_WIDTH ? props.closeAction : undefined;
	const closeCells = closeAction === undefined ? 0 : CLOSE_CELLS;
	const head = styledText(theme, props.head);
	const shown = head ? truncate(` ${head} `, Math.max(0, width - 4 - closeCells), theme.symbols.ellipsis) : "";
	const fill = Math.max(0, width - 3 - visibleWidth(shown) - closeCells);
	const headPart = shown ? theme.style("strong", theme.fg("accent", shown)) : "";
	let top = border(box.topLeft + box.horizontal) + headPart + border(box.horizontal.repeat(fill));
	const hits: Hit[] = [];
	if (closeAction !== undefined) {
		const hovered = cx.hovered(node) !== undefined;
		const mark = theme.symbols.icon("x") || "×";
		const glyph = hovered ? theme.bgFill("selectedBg", theme.fg("accent", mark)) : theme.fg("muted", mark);
		const cell = ` ${cx.pressed(node) ? theme.style("inverse", glyph) : glyph} `;
		top += cell;
		hits.push({ row: 0, col: width - 4, width: CLOSE_CELLS, height: 1, node, act: closeAction });
	}
	top += border(box.topRight);
	const rows = [top];
	let cursor: Block["cursor"];
	for (const child of node.children()) {
		const block = cx.paint(child, inner);
		const at = rows.length;
		if (block.cursor) cursor = { row: block.cursor.row + at, col: block.cursor.col + 2 };
		for (const hit of block.hits ?? []) hits.push({ ...hit, row: hit.row + at, col: hit.col + 2 });
		for (const line of block.rows)
			rows.push(`${border(box.vertical)} ${padTo(closedRow(line), inner)} ${border(box.vertical)}`);
	}
	if (cx.height !== undefined)
		while (rows.length < cx.height - 1)
			rows.push(`${border(box.vertical)} ${padTo("", inner)} ${border(box.vertical)}`);
	rows.push(border(box.bottomLeft + box.horizontal.repeat(width - 2) + box.bottomRight));
	return cursor ? { rows, hits, cursor } : { rows, hits };
});
