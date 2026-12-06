/**
 * Shared row helpers of the transcript message looks: backgrounds that
 * survive nested resets, padded text blocks and hex foregrounds.
 */
import type { UiNode } from "@linxiraos/pi-tui";
import { padTo, replaceTabs, visibleWidth, wrap } from "@linxiraos/pi-tui/text/width";
import type { Theme } from "@linxiraos/pi-tui/theme/contract";
import { terminalPaddingX } from "../terminal-padding";

/**
 * A node's props as the look reads them. Message components build these
 * nodes, so the shape is the one their component writes (props and `term`).
 */
export function propsOf<P extends object>(node: UiNode): Partial<P> {
	// Unchecked: the look's component wrote these props.
	const props = node.props() as unknown as Partial<P>;
	return props;
}

/** A node's terminal-only look facts (`term`). */
export function termOf<T extends object>(node: UiNode): Partial<T> {
	const term = propsOf<{ term: Partial<T> }>(node).term;
	return term ?? {};
}

/** `row` padded to `width` on background `key`, the fill resuming after every nested reset. */
export function fillRow(theme: Theme, key: string, row: string, width: number): string {
	const padded = visibleWidth(row) < width ? padTo(row, width) : row;
	return theme.bgFill(key, padded);
}

/** Foreground `#rrggbb`, ending with a foreground reset. */
export function hexFg(hex: string, text: string): string {
	const value = Number.parseInt(hex.slice(1), 16);
	return `\x1b[38;2;${(value >> 16) & 255};${(value >> 8) & 255};${value & 255}m${text}\x1b[39m`;
}

/**
 * Styled text wrapped with the terminal's standard horizontal padding,
 * every row padded to the full width.
 */
export function paddedText(text: string, width: number): string[] {
	if (text === "") return [];
	const paddingX = terminalPaddingX();
	const inner = Math.max(1, width - paddingX * 2);
	const pad = " ".repeat(paddingX);
	return wrap(replaceTabs(text), inner).map(line => padTo(`${pad}${line}`, width));
}
