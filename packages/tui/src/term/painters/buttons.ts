/**
 * `buttons`: its `button`/`menu` children side by side (one cell apart when
 * joined or split, two in a toolbar), cut at the width. The focused child
 * (keyboard, see the widget) is drawn on the selection band, a pressed child
 * inverts for one frame, and each child keeps its own hit.
 */
import type { TspButtonProps, TspButtonsProps } from "@linxiraos/pi-wire";
import type { UiNode } from "../../node";
import { truncate, visibleWidth } from "../../text/width";
import { type Block, definePainter, EMPTY_BLOCK, type Hit, type PaintContext } from "../paint";
import "../widgets/buttons";
import { buttonInert, buttonLabel, clickAction } from "./button";
import { nodeState } from "./state";

/** Widget state: index of the keyboard-focused child. */
export const BUTTONS_FOCUS = "focus";

/** An action row's children laid out at its variant's gap, with per-child hits. */
export function buttonsBlock(node: UiNode, cx: PaintContext): Block {
	if (cx.width <= 0) return EMPTY_BLOCK;
	const props = node.props() as TspButtonsProps;
	const gap = props.variant === "toolbar" ? "  " : " ";
	const focusIndex = cx.focused(node) ? nodeState(node, BUTTONS_FOCUS, () => 0)() : -1;
	let row = "";
	const hits: Hit[] = [];
	node.children().forEach((child, index) => {
		const childProps = child.kind === "button" ? (child.props() as TspButtonProps) : undefined;
		const inert = childProps !== undefined && buttonInert(childProps);
		const hovered = childProps !== undefined && !inert && cx.hovered(child) !== undefined;
		const pressed = childProps !== undefined && !inert && cx.pressed(child);
		const text = childProps
			? buttonLabel(cx.theme, childProps, index === focusIndex, hovered, pressed)
			: (cx.paint(child, Math.max(1, cx.width - visibleWidth(row))).rows[0] ?? "");
		if (text === "") return;
		if (row !== "") row += gap;
		const col = visibleWidth(row);
		row += text;
		if (childProps && !inert)
			hits.push({ row: 0, col, width: visibleWidth(text), height: 1, node: child, act: clickAction(child) });
	});
	const cut = truncate(row, cx.width);
	return { rows: [cut], hits: hits.filter(hit => hit.col < cx.width) };
}

definePainter("buttons", buttonsBlock);
