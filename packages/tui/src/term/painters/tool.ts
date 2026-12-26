/**
 * The generic `tool` (any tool without a look of its own): a head line
 * (disclosure marker, status glyph, title, target, meta, badges, note, exit
 * code) over its body, boxed like a card for `frame:"card"`, indented under
 * the head for `frame:"inline"`; collapsed, the body keeps its `preview`
 * rows. A collapsible head is its only hit: a press folds the card through
 * the `tool` widget, and hovering it bands the head and accents the marker
 * (the same reaction as the app's `zeta.tool` look, for hosts without it).
 */
import type { TspCardStatus, TspPreview, TspTone, TspToolProps } from "@linxiraos/pi-wire";
import { truncate } from "../../text/width";
import { type Block, definePainter, EMPTY_BLOCK, type PaintContext } from "../paint";
import { bodyRows, borderOf, boxRows, disclosed, marker } from "./card";
import { styledText } from "./layout";
import { spinnerIndex } from "./spinner";

/** The action a click on a collapsible tool's header runs: fold or unfold the card. */
export const TOOL_TOGGLE_ACTION = "tool.toggle";

/** The status glyph of a tool head: the spinner while it works (still at a 0 spinner interval). */
function statusGlyph(cx: PaintContext, status: TspCardStatus, tone: TspTone | undefined): string {
	const theme = cx.theme;
	const symbol = (key: string, color: string): string => theme.style(color, theme.symbols.symbol(key));
	switch (status) {
		case "running":
		case "pending": {
			const frames = theme.symbols.spinnerFrames;
			if (cx.spinnerInterval === 0 || frames.length === 0) return symbol("status.pending", "muted");
			return theme.style("accent", frames[spinnerIndex(cx, frames.length)]!);
		}
		case "error":
			return symbol("status.error", "error");
		case "cancelled":
			return symbol("status.aborted", "muted");
		default:
			return tone === "warning" ? symbol("status.warning", "warning") : symbol("status.success", "success");
	}
}

/** The head line of a tool: marker, glyph, title, target, meta, badges, note, exit code. */
function toolHead(cx: PaintContext, props: TspToolProps & { tone?: TspTone }, hovered: boolean): string {
	const theme = cx.theme;
	const head = `${marker(theme, props.collapsible, props.collapsed, hovered)}${statusGlyph(cx, props.status, props.tone)} ${theme.style("accent", styledText(theme, props.title))}`;
	let line = head;
	const target = styledText(theme, props.target);
	if (target) line += ` ${theme.style("muted", target.replace(/[\r\n]+/g, " "))}`;
	const meta = (props.meta ?? []).map(item => styledText(theme, item)).filter(item => item.length > 0);
	if (meta.length > 0) line += ` ${theme.style("dim", meta.join(theme.symbols.symbol("sep.dot")))}`;
	for (const badge of props.badges ?? [])
		line += ` ${theme.style(badge.tone ?? "muted", `${theme.symbols.symbol("format.bracketLeft")}${badge.text}${theme.symbols.symbol("format.bracketRight")}`)}`;
	const note = styledText(theme, props.note);
	if (note) line += ` ${theme.style("dim", note)}`;
	if (props.exit !== undefined && props.exit !== null && props.exit !== 0)
		line += ` ${theme.style("error", `exit ${props.exit}`)}`;
	return hovered ? theme.bgFill("selectedBg", line) : line;
}

definePainter("tool", (node, cx): Block => {
	const props = node.props() as TspToolProps & {
		tone?: TspTone;
		preview?: TspPreview;
	};
	const theme = cx.theme;
	if (cx.width <= 0) return EMPTY_BLOCK;
	const hovered = cx.hovered(node) !== undefined;
	const head = toolHead(cx, props, hovered);
	const collapsed = props.collapsed === true;
	const hits =
		props.collapsible === true
			? [{ row: 0, col: 0, width: cx.width, height: 1, node, act: TOOL_TOGGLE_ACTION }]
			: undefined;
	if (props.frame === "inline") {
		const rows = [truncate(head, cx.width, theme.symbols.ellipsis)];
		for (const row of disclosed(theme, bodyRows(node, cx, cx.width - 2), collapsed, props.preview))
			rows.push(truncate(`  ${row}`, cx.width, ""));
		return hits === undefined ? { rows } : { rows, hits };
	}
	const body = disclosed(theme, bodyRows(node, cx, cx.width - 4), collapsed, props.preview);
	const rows = boxRows(theme, body, cx.width, head, borderOf(props.tone, props.status));
	return hits === undefined ? { rows } : { rows, hits };
});
