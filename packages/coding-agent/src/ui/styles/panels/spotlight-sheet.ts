/** The Spotlight sheet in the terminal: its head line and how to close it (the sheet itself is native). */
import { type Block, defineRolePainter } from "@linxiraos/pi-tui/term/paint";
import { truncate } from "@linxiraos/pi-tui/text/width";
import { hintHits, layoutHintSegments, termOf } from "./common";

defineRolePainter("col", "zeta.spotlight", (node, cx): Block => {
	const head = termOf<{ head: string }>(node).head ?? "";
	const ellipsis = cx.theme.symbols.ellipsis;
	const close = layoutHintSegments([{ text: "Esc closes", act: "close" }]);
	return {
		rows: [truncate(head, cx.width, ellipsis), truncate(close.text, cx.width, ellipsis)],
		hits: hintHits(close.ranges, { row: 1, col: 0, width: cx.width, node }),
	};
});
