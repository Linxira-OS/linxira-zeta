/**
 * The side-question drawer in the terminal: a box titled `Side questions`
 * with the unread/recent summary, one row per question (unread dot, time,
 * status, answer preview) kept in view around the selection, and the key
 * hints. Short terminals drop the frame.
 */
import type { UiNode } from "@linxiraos/pi-tui";
import { type Block, defineRolePainter, EMPTY_BLOCK } from "@linxiraos/pi-tui/term/paint";
import { padTo, truncate } from "@linxiraos/pi-tui/text/width";
import type { Theme } from "@linxiraos/pi-tui/theme/contract";
import { sanitizeDisplayLine } from "../../../extensibility/inventory/display-text";
import { BTW_STATUS } from "../../overlays/panels/btw-history-panel-model";
import { type BtwQueueModel, answerPreview, queueItemLabel } from "../../overlays/panels/btw-queue-panel-model";
import { bindingGlyph, boxRows, hintHits, layoutHintSegments, termOf } from "./common";

function rowText(theme: Theme, model: BtwQueueModel, index: number, width: number): string {
	const item = model.items[index]!;
	const selected = item.id === model.selectedId;
	const status = BTW_STATUS[item.status];
	const cursor = selected ? theme.fg("accent", theme.symbols.symbol("nav.cursor")) : " ";
	const dot = item.unread ? theme.fg("accent", "● ") : "";
	const head = sanitizeDisplayLine(queueItemLabel(item));
	const stamp = theme.fg("dim", model.stamp(item));
	const line = `${cursor} ${dot}${theme.style("strong", head)}  ${stamp} ${theme.fg(status.color, status.label)}`;
	if (width < 44)
		return selected ? theme.bg("selectedBg", padTo(truncate(line, width), width)) : truncate(line, width);
	const preview = theme.fg("muted", answerPreview(item, Math.max(8, width - 4)));
	const full = `${line}  ${preview}`;
	return selected ? theme.bg("selectedBg", padTo(truncate(full, width), width)) : truncate(full, width);
}

defineRolePainter("col", "zeta.btwQueue.sheet", (node: UiNode, cx): Block => {
	const { model } = termOf<{ model?: BtwQueueModel }>(node);
	const theme = cx.theme;
	if (!model || cx.width < 8) return EMPTY_BLOCK;
	const height = Math.max(0, Math.floor(model.options.terminalRows()));
	if (height === 0) return EMPTY_BLOCK;
	const inner = Math.max(1, cx.width - 4);
	const unread = model.unread();
	const summary = `${theme.style("strong", unread > 0 ? `${unread} unread` : "No unread questions")}${theme.fg("dim", ` · ${model.items.length} recent`)}`;
	const hintParts = [
		{ text: `${bindingGlyph("tui.select.confirm", "enter", theme)} open`, act: "open" },
		{ text: `${theme.fg("accent", "i")} add to draft`, act: "inject" },
		{ text: `${theme.fg("accent", "x")} dismiss`, act: "dismiss" },
		{ text: `${bindingGlyph("tui.select.cancel", "escape", theme)} close`, act: "close" },
	];
	const hintLayout = layoutHintSegments(hintParts, " · ");
	const hints = hintParts.map(part => theme.fg("dim", part.text)).join(theme.fg("dim", " · "));
	if (height < 5) {
		const rows = [summary, ...model.items.map((_, index) => rowText(theme, model, index, inner)), hints];
		const shown = rows.slice(0, height);
		const hintRow = rows.length - 1;
		return {
			rows: shown.map(row => truncate(row, cx.width)),
			hits:
				hintRow < shown.length ? hintHits(hintLayout.ranges, { row: hintRow, col: 0, width: cx.width, node }) : [],
		};
	}
	// Two border rows, one summary and one hint row; the rest is the list window.
	const listRows = Math.max(1, height - 4);
	model.height = listRows;
	const selected = model.selectedIndex();
	const start =
		model.items.length <= listRows
			? 0
			: Math.max(0, Math.min(selected < listRows ? 0 : selected - listRows + 1, model.items.length - listRows));
	const rows: string[] = [truncate(summary, inner)];
	for (let offset = 0; offset < listRows; offset++) {
		const index = start + offset;
		rows.push(index < model.items.length ? rowText(theme, model, index, inner) : "");
	}
	rows.push(truncate(hints, inner));
	return {
		rows: boxRows(theme, "Side questions", rows, cx.width),
		hits: hintHits(hintLayout.ranges, { row: rows.length, col: 2, width: inner, node }),
	};
});
