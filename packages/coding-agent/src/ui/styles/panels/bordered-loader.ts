/**
 * The bordered loader's terminal look: ruled top and bottom, the spinner
 * frame and the muted message wrapped beneath it, then the muted key hints.
 */
import { type Block, defineRolePainter } from "@linxiraos/pi-tui/term/paint";
import { wrap } from "@linxiraos/pi-tui/text/width";
import type { TspTextProps } from "@linxiraos/pi-wire";
import { terminalPaddingX } from "../terminal-padding";
import {
	activityFrame,
	findNode,
	hintEntries,
	hintHits,
	layoutHintSegments,
	plainText,
	propsOf,
	roleOf,
	rule,
} from "./common";

defineRolePainter("card", "zeta.hook.loader", (node, cx): Block => {
	const theme = cx.theme;
	const message = findNode(node, child => child.kind === "text" && child.key() === "message");
	const text = message ? plainText(propsOf<TspTextProps>(message).spans) : "";
	const hints = findNode(node, child => roleOf(child) === "zeta.overlay.hints");
	const paddingX = terminalPaddingX();
	const pad = " ".repeat(paddingX);
	const inner = Math.max(1, cx.width - 2 * paddingX);
	const head = `${theme.fg("accent", activityFrame(cx))} ${theme.fg("muted", text)}`;
	const rows = [rule(theme, "border", cx.width), ""];
	for (const row of wrap(head, inner)) rows.push(pad + row);
	let hintRow = -1;
	let hintRanges: ReturnType<typeof layoutHintSegments>["ranges"] = [];
	if (hints) {
		const layout = layoutHintSegments(
			hintEntries(hints).map(entry => ({
				text: entry.text,
				...(entry.act === undefined ? {} : { act: entry.act }),
			})),
			"  ",
		);
		rows.push("");
		const lines = wrap(theme.fg("muted", layout.text), inner);
		hintRow = rows.length;
		for (const row of lines) rows.push(pad + row);
		if (lines.length === 1) hintRanges = layout.ranges;
	}
	rows.push("", rule(theme, "border", cx.width));
	return {
		rows,
		hits: hintRow >= 0 ? hintHits(hintRanges, { row: hintRow, col: paddingX, width: inner, node }) : [],
	};
});
