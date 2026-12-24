/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The sidebar rail's chrome, shared by a future left rail and today's right
 * one: the panel background, the drag divider that separates the rail from
 * the transcript, and the corner toggle that closes and reopens it.
 *
 * The rail is one node of the shell's `side` region: a `row` whose `basis` is
 * the rail's whole width, holding the divider on its inner edge and the body.
 * The terminal painter draws that whole rectangle on {@link SIDEBAR_BG} and
 * pads it to the height the side region offers, so the rail reads as a panel
 * rather than as bare text over the transcript's background.
 *
 * The divider carries a `drag` hit: the terminal backend captures the pointer
 * while the button is down and forwards its screen column with
 * {@link SIDEBAR_RESIZE_ACTION}, so a drag resizes the rail well past the
 * divider's one-cell rect without becoming a modal grab (clicks, the wheel
 * and the transcript's own selection keep working elsewhere).
 */
import type { Accessor, JSXNode, UiNode } from "@linxiraos/pi-tui";
import type { UiEvent } from "@linxiraos/pi-tui/events";
import {
	type Block,
	defineRolePainter,
	EMPTY_BLOCK,
	type Hit,
	type PaintContext,
	roleOf,
} from "@linxiraos/pi-tui/term/paint";
import { stack } from "@linxiraos/pi-tui/term/painters/layout";
import { padTo, truncate } from "@linxiraos/pi-tui/text/width";
import type { Theme } from "@linxiraos/pi-tui/theme/contract";

/** Which edge of the transcript the rail occupies. */
export type SidebarSide = "left" | "right";

/** Narrowest a rail may be dragged to. */
export const SIDEBAR_MIN_WIDTH = 24;

/** Widest a rail may be dragged to. */
export const SIDEBAR_MAX_WIDTH = 60;

/** Transcript columns the rail must leave on screen. */
export const SIDEBAR_MIN_MAIN = 64;

/** The background the rail's whole rectangle is painted on (`Theme.bgFill` key). */
export const SIDEBAR_BG = "selectedBg";

/** Role of the divider cell; the rail painter finds it among the rail's children by it. */
export const SIDEBAR_DIVIDER_ROLE = "zeta.sidebar.divider";

/** The action a divider drag raises; its value is the pointer's screen column. */
export const SIDEBAR_RESIZE_ACTION = "sidebar.resize";

/** The action the corner toggles raise (both close and reopen the rail). */
export const SIDEBAR_TOGGLE_ACTION = "sidebar.toggle";

/** Role of the top-left toggle (a mirror of the rail's own corner control). */
export const SIDEBAR_TOGGLE_LEFT_ROLE = "zeta.sidebar.toggle.left";

/** Role of the top-right toggle. */
export const SIDEBAR_TOGGLE_RIGHT_ROLE = "zeta.sidebar.toggle.right";

/** `width` clamped to the range a rail may take, ignoring the terminal. */
export function clampConfiguredWidth(width: number): number {
	return Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, Math.round(width)));
}

/** `width` clamped so the transcript keeps {@link SIDEBAR_MIN_MAIN} columns of `columns`. */
export function clampSidebarWidth(width: number, columns: number): number {
	return clampConfiguredWidth(Math.min(width, columns - SIDEBAR_MIN_MAIN));
}

/** Whether a rail `width` columns wide keeps the transcript usable on `columns`. */
export function sidebarFits(width: number, columns: number): boolean {
	return columns >= width + SIDEBAR_MIN_MAIN;
}

/** The rail width a divider dragged to `column` asks for on `side`. */
export function sidebarWidthAt(side: SidebarSide, column: number, columns: number): number {
	return side === "right" ? columns - column : column + 1;
}

/** `text` on the rail's panel background (foreground/background resets inside it resume the fill). */
function onPanel(theme: Theme, text: string): string {
	return theme.bgFill(SIDEBAR_BG, text);
}

export interface SidebarRailProps {
	/** Which edge of the transcript the rail occupies; the divider sits on the inner edge. */
	readonly side: SidebarSide;
	/** The rail's whole width in columns, divider included (reactive: a drag never remounts the rail). */
	readonly width: Accessor<number>;
	/** Actions the rail's own controls raise (`sidebar.resize` with the pointer's column). */
	readonly onAction?: (act: string, value: string | undefined) => void;
	readonly children?: JSXNode;
}

/** A rail on `side`: its divider on the inner edge, then its body. */
export function SidebarRail(props: SidebarRailProps): JSXNode {
	const divider = <col key="sidebar.divider" role={SIDEBAR_DIVIDER_ROLE} basis={1} shrink={0} />;
	return (
		<row
			role="zeta.sidebar.rail"
			basis={props.width}
			shrink={0}
			onAction={(act: string, event: UiEvent) =>
				props.onAction?.(act, event.type === "action" ? event.value : undefined)
			}
		>
			{props.side === "right" ? divider : undefined}
			<col key="sidebar.body" grow={1} shrink={1}>
				{props.children}
			</col>
			{props.side === "left" ? divider : undefined}
		</row>
	);
}

export interface SidebarCornersProps {
	/** Whether the rail is on screen; the toggles then offer to hide it, and to show it when it is not. */
	readonly shown: Accessor<boolean>;
	readonly onAction: (act: string) => void;
}

/** One corner toggle: `×` while the rail is open, a panel glyph while it is closed. */
function SidebarToggle(props: { readonly role: string; readonly shown: Accessor<boolean> }): JSXNode {
	return (
		<button
			role={props.role}
			text={() => (props.shown() ? "×" : "◫")}
			variant="quiet"
			size="sm"
			title={() => (props.shown() ? "Hide sidebar" : "Show sidebar")}
			actions={{ click: SIDEBAR_TOGGLE_ACTION }}
		/>
	);
}

/**
 * The top corner toggles: the left one mirrors the right one, and both close
 * and reopen the rail. A `side` parameter (not a second rail) is what a left
 * rail will add, so the mirror control is already in place.
 */
export function SidebarCorners(props: SidebarCornersProps): JSXNode {
	return (
		<row role="zeta.sidebar.corners" gap="sm" onAction={(act: string) => props.onAction(act)}>
			<SidebarToggle key="sidebar.toggle.left" role={SIDEBAR_TOGGLE_LEFT_ROLE} shown={props.shown} />
			<row key="sidebar.corners.gap" grow={1} />
			<SidebarToggle key="sidebar.toggle.right" role={SIDEBAR_TOGGLE_RIGHT_ROLE} shown={props.shown} />
		</row>
	);
}

/** The divider: one column of the box's vertical glyph, draggable over its whole height. */
defineRolePainter("col", SIDEBAR_DIVIDER_ROLE, (node: UiNode, cx: PaintContext): Block => {
	const theme = cx.theme;
	const ink = theme.fg(cx.hovered(node) === undefined ? "border" : "accent", theme.symbols.box.vertical);
	const cell = onPanel(theme, ink);
	const height = Math.max(1, cx.height ?? 1);
	return {
		rows: Array.from({ length: height }, () => cell),
		hits: [{ node, row: 0, col: 0, width: 1, height, drag: SIDEBAR_RESIZE_ACTION }],
	};
});

/** The rail: the divider column plus the body, every row filled to the pane's width and height. */
defineRolePainter("row", "zeta.sidebar.rail", (node: UiNode, cx: PaintContext): Block => {
	const children = node.children();
	const dividerAt = children.findIndex(child => roleOf(child) === SIDEBAR_DIVIDER_ROLE);
	const divider = dividerAt === -1 ? undefined : children[dividerAt];
	const body = children.filter(child => child !== divider);
	if (body.length === 0) return EMPTY_BLOCK;
	const bodyWidth = Math.max(0, cx.width - (divider === undefined ? 0 : 1));
	const bodyBlock = stack(
		body.map(child => cx.paint(child, bodyWidth)),
		0,
	);
	const dividerBlock = divider === undefined ? undefined : cx.paint(divider, 1, cx.height);
	const height = Math.max(cx.height ?? 0, bodyBlock.rows.length, dividerBlock?.rows.length ?? 0);
	const theme = cx.theme;
	const dividerLeft = dividerAt === 0;
	const blank = onPanel(theme, " ");
	const rows: string[] = [];
	for (let row = 0; row < height; row++) {
		const inner = onPanel(theme, padTo(truncate(bodyBlock.rows[row] ?? "", bodyWidth, ""), bodyWidth));
		if (dividerBlock === undefined) rows.push(inner);
		else {
			const edge = dividerBlock.rows[row] ?? blank;
			rows.push(dividerLeft ? `${edge}${inner}` : `${inner}${edge}`);
		}
	}
	const hits: Hit[] = bodyBlock.hits?.map(hit => ({ ...hit, col: hit.col + (dividerLeft ? 1 : 0) })) ?? [];
	if (dividerBlock?.hits !== undefined)
		for (const hit of dividerBlock.hits)
			hits.push({ ...hit, col: hit.col + (dividerLeft ? 0 : Math.max(0, cx.width - 1)) });
	return { rows, ...(hits.length > 0 ? { hits } : {}) };
});
