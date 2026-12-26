/**
 * `button`: a bracketed label (icon, text, keycaps) in the variant's color:
 * primary bold accent, danger red, quiet muted, the selection band and an
 * accent glyph while a toggle is `on`; hovered or focused it takes the
 * selection band, a pointer press inverts it for one frame, and disabled or
 * busy buttons are dim and inert. A click runs its `actions.click` (else
 * `click`) through the backend's hit routing.
 */
import type { TspButtonProps, TspCommonProps } from "@linxiraos/pi-wire";
import type { UiNode } from "../../node";
import type { Theme } from "../../theme/contract";
import { truncate, visibleWidth } from "../../text/width";
import { type Block, definePainter, EMPTY_BLOCK, type PaintContext } from "../paint";
import "../widgets/button";

/** Display names of keycaps. */
const KEY_GLYPHS: Readonly<Record<string, string>> = {
	enter: "⏎",
	escape: "⎋",
	esc: "⎋",
	tab: "⇥",
	space: "␣",
	backspace: "⌫",
	up: "↑",
	down: "↓",
	left: "←",
	right: "→",
	ctrl: "^",
	alt: "⌥",
	shift: "⇧",
	super: "⌘",
};

/** A key chord as keycaps (`["ctrl","g"]` → `^G`). */
export function keycaps(keys: readonly string[]): string {
	return keys.map(key => KEY_GLYPHS[key] ?? (key.length === 1 ? key.toUpperCase() : key)).join("");
}

/** The action a click on `node` runs. */
export function clickAction(node: UiNode): string {
	return (node.props() as TspCommonProps).actions?.click ?? "click";
}

/** Whether a button takes no input (disabled, even with an empty reason string, or busy). */
export function buttonInert(props: TspButtonProps): boolean {
	return props.busy === true || (props.disabled !== undefined && props.disabled !== false);
}

/**
 * One button's styled label, without the backend's hit: `[ icon text keys ]`.
 * Inert buttons are dim; `on` bands the label and tints its glyph accent,
 * hover/focus adds the band, and a press inverts the whole control.
 */
export function buttonLabel(
	theme: Theme,
	props: TspButtonProps,
	focused = false,
	hovered = false,
	pressed = false,
): string {
	const glyph = props.busy ? (theme.symbols.spinnerFrames[0] ?? "") : props.icon ? theme.symbols.icon(props.icon) : "";
	const icon = props.on && glyph !== "" ? theme.fg("accent", glyph) : glyph;
	const parts = [icon, props.text ?? "", props.keys && props.keys.length > 0 ? keycaps(props.keys) : ""].filter(
		part => part !== "",
	);
	const text = `[ ${parts.join(" ")} ]`;
	if (buttonInert(props)) return theme.fg("dim", text);
	let styled: string;
	switch (props.variant) {
		case "primary":
			styled = theme.style("strong", theme.fg("accent", text));
			break;
		case "danger":
			styled = theme.fg("error", text);
			break;
		case "quiet":
			styled = theme.fg("muted", text);
			break;
		default:
			styled = text;
	}
	if (props.on || hovered || focused) styled = theme.bgFill("selectedBg", styled);
	if (pressed) styled = theme.style("inverse", styled);
	return styled;
}

/** A button's block at its states: its label row and, unless inert, one hit over the label. */
export function buttonBlock(node: UiNode, cx: PaintContext): Block {
	const props = node.props() as TspButtonProps;
	const inert = buttonInert(props);
	const hovered = !inert && cx.hovered(node) !== undefined;
	const pressed = !inert && cx.pressed(node);
	const row = truncate(buttonLabel(cx.theme, props, cx.focused(node), hovered, pressed), cx.width);
	if (inert) return { rows: [row] };
	return {
		rows: [row],
		hits: [
			{
				row: 0,
				col: 0,
				width: Math.min(visibleWidth(row), cx.width),
				height: 1,
				node,
				act: clickAction(node),
			},
		],
	};
}

definePainter("button", (node, cx): Block => {
	if (cx.width <= 0) return EMPTY_BLOCK;
	return buttonBlock(node, cx);
});
