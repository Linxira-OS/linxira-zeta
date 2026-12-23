/**
 * The composer in the terminal (`col` nodes with role `zeta.editor` and
 * `zeta.editor.<state>`): its text field inside the chrome of the composer's
 * shape, the completion popup under it.
 *
 * The field (`line` row → `editor`) is painted at the wrap width the shape
 * leaves, plus the padding cell an end-of-row caret may take; each of its
 * rows goes through the shape's row renderer with its padding and gutter.
 * The status bar facts, mode chip and send/stop controls are native-only: the
 * terminal shows them in the status line. `term.faint` dims every cell (the
 * keys are away at an ask above).
 */
import type { UiNode } from "@linxiraos/pi-tui";
import {
	type Block,
	type Cell,
	defineRolePainter,
	EMPTY_BLOCK,
	type Hit,
	type PaintContext,
} from "@linxiraos/pi-tui/term/paint";
import { truncate, visibleWidth } from "@linxiraos/pi-tui/text/width";
import { fgSgr } from "@linxiraos/pi-tui/theme/color";
import {
	type ComposerChromeContext,
	type ComposerStatus,
	caretOverflow,
	composerContinuationGutter,
	composerGutter,
	composerShape,
} from "./shapes";

/** Terminal-only facts of the composer node (its `term` prop). */
export type ComposerTerm = {
	/** Registered shape id (`box` when unknown). */
	readonly shape?: string;
	/** Padding inside the side chrome (the shape's default otherwise). */
	readonly paddingX?: number;
	/** Status content for shapes that show one in their top chrome. */
	readonly status?: ComposerStatus;
	/** The border's color: a theme color key or a `#rrggbb` hex (a session accent). */
	readonly border?: string;
	/** Dim the border (the view is proxied at a focused subagent). */
	readonly borderFaint?: boolean;
	/** Dim every cell. */
	readonly faint?: boolean;
	/** Move the box bottom border to its own row while the hardware cursor is active (macOS IME preedit). */
	readonly imeSafeCursor?: boolean;
};

/** Background and text color over `text`, reopened after the resets inside it. */
function surface(cx: PaintContext, text: string): string {
	return cx.theme.bgFill("userMessageBg", text);
}

/** Dim a row, reopening faint after every reset that ends it. */
function faint(row: string): string {
	return `\x1b[2m${row.replace(/\x1b\[(?:0|22)?m/g, reset => `${reset}\x1b[2m`)}\x1b[22m`;
}

/** The composer's field node (`line` row → `editor`). */
export function composerField(node: UiNode): UiNode | undefined {
	const line = node.children().find(child => child.key() === "line");
	return line?.children().find(child => child.kind === "editor" || child.kind === "input");
}

function paintComposer(node: UiNode, cx: PaintContext): Block {
	const term = ((node.props() as { term?: ComposerTerm }).term ?? {}) as ComposerTerm;
	const theme = cx.theme;
	const shape = composerShape(term.shape);
	const paddingX = term.paddingX ?? shape.paddingX;
	const side = shape.sideWidth(paddingX);
	const box = theme.symbols.box;
	const gutterText = composerGutter(shape, theme, box);
	const multilineGutterText = shape.multilineGutterFor?.(theme, box) ?? gutterText;
	const gutterWidth = Math.min(
		Math.max(visibleWidth(gutterText), visibleWidth(multilineGutterText)),
		Math.max(0, cx.width - 2 * side),
	);
	const contentWidth = Math.max(0, cx.width - 2 * side - gutterWidth);
	// A side-bordered shape without padding keeps a column for the end-of-row caret.
	const reserve = shape.sideBorders && paddingX === 0 ? 1 : 0;
	const wrapWidth = Math.max(1, contentWidth - reserve);
	const field = composerField(node);
	const block = field ? cx.paint(field, wrapWidth + caretOverflow(shape, paddingX)) : EMPTY_BLOCK;

	// A status source draws for the shape's attachment at the cells inside its side chrome.
	const status =
		typeof term.status === "function"
			? shape.statusAttachment && term.status(cx, shape.statusAttachment, Math.max(0, cx.width - 2 * side))
			: term.status;
	const chrome: ComposerChromeContext = {
		width: cx.width,
		paddingX,
		theme,
		border: text => {
			const color = term.border ?? "borderMuted";
			const drawn = color.startsWith("#") ? `${fgSgr(color, theme.depth)}${text}\x1b[39m` : theme.fg(color, text);
			return term.borderFaint ? `\x1b[2m${drawn}\x1b[22m` : drawn;
		},
		accent: text => theme.fg("accent", text),
		surface: text => surface(cx, text),
		box,
		...(status ? { status } : {}),
	};
	const gutter = truncate(gutterText, gutterWidth, "", false);
	const multilineGutter = truncate(multilineGutterText, gutterWidth, "", false);
	const continuationGutter = truncate(
		composerContinuationGutter(shape, theme, box, gutterText),
		gutterWidth,
		"",
		false,
	);
	const rows: string[] = [];
	const hits: Hit[] = [];
	const top = shape.top?.(chrome);
	const topRow = rows.length;
	if (top !== undefined) rows.push(top);
	if (top !== undefined && status && shape.statusAttachment) {
		// The status attachment embeds the same segment nodes painted in the
		// panel; map their content-relative hits onto the composer's top row.
		let offsetCol = 0;
		if (shape.statusAttachment === "top-border") offsetCol = side;
		else if (shape.statusAttachment === "top-rule-chip") {
			const chipWidth = Math.min(status.width, Math.max(0, cx.width - 2));
			offsetCol = Math.max(0, cx.width - chipWidth - 1);
		}
		for (const hit of status.hits ?? []) {
			if (hit.row !== 0) continue;
			const col = offsetCol + hit.col;
			const width = Math.min(hit.width, Math.max(0, cx.width - col));
			if (col >= 0 && col < cx.width && width > 0) hits.push({ ...hit, row: topRow + hit.row, col, width });
		}
	}
	let cursor: Cell | undefined;
	const fieldRows = block.rows.length > 0 ? block.rows : [""];
	const firstGutter = fieldRows.length > 1 ? multilineGutter : gutter;
	const imeSafeCursorTail = term.imeSafeCursor === true && shape.sideBorders;
	for (let i = 0; i < fieldRows.length; i++) {
		const text = fieldRows[i]!;
		const width = visibleWidth(text);
		const rendered = shape.row({
			...chrome,
			text,
			pad: " ".repeat(Math.max(0, contentWidth - width)),
			first: i === 0,
			last: i === fieldRows.length - 1,
			imeSafeCursorTail: i === fieldRows.length - 1 && imeSafeCursorTail,
			gutter: i === 0 ? firstGutter : continuationGutter,
			overflow: Math.max(0, width - contentWidth),
		});
		const textFirst = Array.isArray(rendered);
		if (block.cursor?.row === i) {
			cursor = {
				row: rows.length + (textFirst ? 0 : rendered.textRow),
				col: side + gutterWidth + block.cursor.col,
			};
		}
		rows.push(...(textFirst ? rendered : rendered.rows));
	}
	const bottom = shape.bottom?.(chrome);
	if (bottom !== undefined) rows.push(bottom);

	// The telemetry info row sits under the shape, outside its chrome: text
	// only, never a hit target and never the field's caret.
	const info = node.children().find(child => child.key() === "info");
	if (info) rows.push(...cx.paint(info, cx.width).rows);

	// The popup covers the transcript above the composer rather than taking room from it.
	const popup = node.children().find(child => {
		if (child.kind === "overlay") return true;
		if (child.kind !== "picker") return false;
		const childProps = child.props();
		return "modal" in childProps && childProps.modal === false;
	});
	const covering = popup ? cx.paint(popup, cx.width).rows : [];
	rows.push(...covering);
	return {
		rows: term.faint ? rows.map(faint) : rows,
		...(covering.length > 0 ? { covering: covering.length } : {}),
		...(hits.length > 0 ? { hits } : {}),
		...(cursor ? { cursor } : {}),
	};
}

defineRolePainter("col", "zeta.editor", paintComposer);
defineRolePainter("col", "zeta.editor", paintComposer, { prefix: true });
