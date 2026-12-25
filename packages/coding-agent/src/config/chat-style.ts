/**
 * How the agent's chat is composed (`display.chatStyle`).
 *
 * - `reader`: a centered reading column (the default): narrow transcript and
 *   composer, generous side margins.
 * - `main`: the main column: a slightly narrower centered column whose content
 *   starts at its left edge.
 * - `console`: the terminal-native console: the narrowest column, with plain,
 *   full-width rows inside it.
 *
 * The same vocabulary and column widths are rendered by the terminal painter
 * and by TSP hosts, so they live outside both.
 */
export const CHAT_STYLES = ["reader", "main", "console"] as const;

export type ChatStyle = (typeof CHAT_STYLES)[number];

/** The conversation column of each style, in terminal cells. */
export const CHAT_COLUMN_CELLS: Readonly<Record<ChatStyle, number>> = {
	reader: 88,
	main: 76,
	console: 68,
};

/** The semantic role of the conversation column (transcript blocks and the composer). */
export const CHAT_COLUMN_ROLE = "zeta.chat.column";

/** How content inside the column aligns: the main column starts at its edge, the other two center. */
export type ChatColumnAlign = "start" | "center";

/** A conversation column as the surface tree describes it: a `max.w` extent and a content alignment. */
export interface ChatColumn {
	readonly max: { readonly w: `${number}ch` };
	readonly align: ChatColumnAlign;
}

/** The content alignment of `style`'s column. */
export function chatColumnAlign(style: ChatStyle): ChatColumnAlign {
	return style === "main" ? "start" : "center";
}

/**
 * The column width for `style` where the surface has `columns` cells: the
 * style's own width, never wider than the surface leaves beside its margins,
 * and the full usable width (minus the two edge cells) below 48 cells.
 */
export function chatColumnWidth(style: ChatStyle, columns: number): number {
	const usable = Math.max(1, Math.floor(Number.isFinite(columns) ? columns : CHAT_COLUMN_CELLS[style]) - 2);
	return Math.max(1, Math.min(CHAT_COLUMN_CELLS[style], usable));
}

/** The conversation column for `style` in a surface `columns` cells wide. */
export function chatColumn(style: ChatStyle, columns: number): ChatColumn {
	return { max: { w: `${chatColumnWidth(style, columns)}ch` }, align: chatColumnAlign(style) };
}
