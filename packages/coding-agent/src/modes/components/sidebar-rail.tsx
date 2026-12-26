/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The sidebar rail's chrome for the agent panel on the right: the panel
 * background, the drag divider that separates it from the transcript, and the
 * corner toggle that closes and reopens it. The Terminal's left rail is
 * native host chrome, not a TSP side region.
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
import { M } from "../../i18n";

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

/** Role of the top-right toggle. */
export const SIDEBAR_TOGGLE_RIGHT_ROLE = "zeta.sidebar.toggle.right";

/** Role of the hosted rail's local title row (the TUI header is suppressed there). */
export const SIDEBAR_HEADER_ROLE = "zeta.sidebar.header";

/** Role of the hosted rail's title text. */
export const SIDEBAR_TITLE_ROLE = "zeta.sidebar.title";

/** Role of the rail-local close and reopen control (hosted mode). */
export const SIDEBAR_TOGGLE_RAIL_ROLE = "zeta.sidebar.toggle.rail";

/** Role of the closed hosted rail's gutter (the strip holding the reopen control). */
export const SIDEBAR_GUTTER_ROLE = "zeta.sidebar.gutter";

/** Width of the closed hosted rail's gutter: its edge column and the reopen glyph. */
export const SIDEBAR_GUTTER_WIDTH = 3;

/** Body padding between the hosted rail's content and its edges. */
export const SIDEBAR_BODY_GUTTER = 1;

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

/**
 * Terminal-only look facts the rail's root carries (the `term` node attribute):
 * the hosted body gutter and which side the gutter's edge sits on. The native
 * backend never sees them; absent or malformed facts are simply ignored.
 */
function railTerm(node: UiNode): { readonly gutter: number; readonly edge: "start" | "end" } {
	const props = node.props();
	const term = "term" in props ? props.term : undefined;
	const facts = term !== null && typeof term === "object" ? term : undefined;
	const gutter = facts !== undefined && "gutter" in facts && typeof facts.gutter === "number" ? facts.gutter : 0;
	const edge = facts !== undefined && "edge" in facts && facts.edge === "end" ? "end" : "start";
	return { gutter: Math.max(0, Math.floor(Number.isFinite(gutter) ? gutter : 0)), edge };
}

export interface SidebarRailProps {
	/** Which edge of the transcript the rail occupies; the divider sits on the inner edge. */
	readonly side: SidebarSide;
	/** The rail's whole width in columns, divider included (reactive: a drag never remounts the rail). */
	readonly width: Accessor<number>;
	/** Actions the rail's own controls raise (`sidebar.resize` with the pointer's column). */
	readonly onAction?: (act: string, value: string | undefined) => void;
	/**
	 * Hosted Terminal: the TUI header (and its corner toggle) is suppressed, so
	 * the rail draws its own title row, body gutters and close control.
	 */
	readonly hosted?: boolean;
	readonly children?: JSXNode;
}

/** A rail on `side`: its divider on the inner edge, then its body. */
export function SidebarRail(props: SidebarRailProps): JSXNode {
	const divider = <col key="sidebar.divider" role={SIDEBAR_DIVIDER_ROLE} basis={1} shrink={0} />;
	const hosted = props.hosted === true;
	return (
		<row
			role="zeta.sidebar.rail"
			basis={props.width}
			shrink={0}
			term={hosted ? { gutter: SIDEBAR_BODY_GUTTER } : undefined}
			onAction={(act: string, event: UiEvent) =>
				props.onAction?.(act, event.type === "action" ? event.value : undefined)
			}
		>
			{props.side === "right" ? divider : undefined}
			<col key="sidebar.body" grow={1} shrink={1}>
				{hosted ? <SidebarRailHeader /> : undefined}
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
			title={() => (props.shown() ? M.sidebarHide : M.sidebarShow)}
			actions={{ click: SIDEBAR_TOGGLE_ACTION }}
		/>
	);
}

/**
 * The top-right corner toggle for the agent panel. The Terminal owns the left
 * edge; its native rail toggle and the host-rail query are outside this TSP
 * surface, so no mirrored left control exists here.
 */
export function SidebarCorners(props: SidebarCornersProps): JSXNode {
	return (
		<row role="zeta.sidebar.corners" gap="sm" onAction={(act: string) => props.onAction(act)}>
			<row key="sidebar.corners.gap" grow={1} />
			<SidebarToggle key="sidebar.toggle.right" role={SIDEBAR_TOGGLE_RIGHT_ROLE} shown={props.shown} />
		</row>
	);
}

/**
 * The hosted rail's local title row: the panel's name and the close control.
 * The TUI header (and with it the standalone corner toggle) is suppressed in
 * a hosted Terminal, so this row is the panel's visible chrome there.
 */
export function SidebarRailHeader(): JSXNode {
	return (
		<col key="sidebar.header" role={SIDEBAR_HEADER_ROLE} gap="xs">
			<row role="zeta.sidebar.header.title" gap="sm">
				<text role={SIDEBAR_TITLE_ROLE} text={M.sidebarTitle} tone="muted" truncate="end" />
				<row key="sidebar.header.gap" grow={1} />
				<SidebarToggle key="sidebar.toggle.rail" role={SIDEBAR_TOGGLE_RAIL_ROLE} shown={() => true} />
			</row>
			<rule role="zeta.sidebar.header.rule" tone="muted" />
		</col>
	);
}

export interface SidebarGutterProps {
	/** Which edge of the transcript the rail occupies; the panel edge is on the inner side. */
	readonly side: SidebarSide;
	readonly onAction?: (act: string) => void;
}

/**
 * The rail while the hosted panel is closed: the TUI header (and its corner
 * toggle) is suppressed, so a slim rail-local gutter keeps the reopen control
 * on screen instead of leaving the panel unreachable.
 */
export function SidebarGutter(props: SidebarGutterProps): JSXNode {
	return (
		<row
			role={SIDEBAR_GUTTER_ROLE}
			basis={SIDEBAR_GUTTER_WIDTH}
			shrink={0}
			term={{ edge: props.side === "right" ? "start" : "end" }}
			onAction={(act: string) => props.onAction?.(act)}
		>
			<text
				key="sidebar.gutter.toggle"
				role={SIDEBAR_TOGGLE_RAIL_ROLE}
				text="◫"
				tone="muted"
				title={M.sidebarShow}
				actions={{ click: SIDEBAR_TOGGLE_ACTION }}
			/>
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
	// The hosted rail pads its body off the divider and the screen edge; the
	// standalone rail keeps its content flush (its corner toggle is the chrome).
	const { gutter } = railTerm(node);
	const bodyWidth = Math.max(0, cx.width - (divider === undefined ? 0 : 1));
	const innerWidth = Math.max(0, bodyWidth - 2 * gutter);
	const bodyBlock = stack(
		body.map(child => cx.paint(child, innerWidth)),
		0,
	);
	const dividerBlock = divider === undefined ? undefined : cx.paint(divider, 1, cx.height);
	const height = Math.max(cx.height ?? 0, bodyBlock.rows.length, dividerBlock?.rows.length ?? 0);
	const theme = cx.theme;
	const dividerLeft = dividerAt === 0;
	const blank = onPanel(theme, " ");
	const pad = gutter > 0 ? onPanel(theme, " ".repeat(gutter)) : "";
	const rows: string[] = [];
	for (let row = 0; row < height; row++) {
		const text = onPanel(theme, padTo(truncate(bodyBlock.rows[row] ?? "", innerWidth, ""), innerWidth));
		const inner = pad === "" ? text : `${pad}${text}${pad}`;
		if (dividerBlock === undefined) rows.push(inner);
		else {
			const edge = dividerBlock.rows[row] ?? blank;
			rows.push(dividerLeft ? `${edge}${inner}` : `${inner}${edge}`);
		}
	}
	const contentLeft = (dividerLeft ? 1 : 0) + gutter;
	const hits: Hit[] = bodyBlock.hits?.map(hit => ({ ...hit, col: hit.col + contentLeft })) ?? [];
	if (dividerBlock?.hits !== undefined)
		for (const hit of dividerBlock.hits)
			hits.push({ ...hit, col: hit.col + (dividerLeft ? 0 : Math.max(0, cx.width - 1)) });
	return { rows, ...(hits.length > 0 ? { hits } : {}) };
});

/** The closed hosted rail's gutter: its panel edge on the inner side plus the reopen control. */
defineRolePainter("row", SIDEBAR_GUTTER_ROLE, (node: UiNode, cx: PaintContext): Block => {
	const theme = cx.theme;
	const { edge: edgeAt } = railTerm(node);
	const bodyWidth = Math.max(0, cx.width - 1);
	const body = stack(
		node.children().map(child => cx.paint(child, bodyWidth)),
		0,
	);
	const height = Math.max(cx.height ?? 0, body.rows.length, 1);
	const edge = onPanel(theme, theme.fg("border", theme.symbols.box.vertical));
	const rows: string[] = [];
	for (let row = 0; row < height; row++) {
		const inner = onPanel(theme, padTo(truncate(body.rows[row] ?? "", bodyWidth, ""), bodyWidth));
		rows.push(edgeAt === "start" ? `${edge}${inner}` : `${inner}${edge}`);
	}
	const hits: Hit[] = body.hits?.map(hit => ({ ...hit, col: hit.col + (edgeAt === "start" ? 1 : 0) })) ?? [];
	return { rows, ...(hits.length > 0 ? { hits } : {}) };
});
