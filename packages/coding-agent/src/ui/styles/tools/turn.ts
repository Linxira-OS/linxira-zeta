/**
 * `turn`: one completed turn's folded steps as a single header row
 * (`▸ 4 steps · 2 tools · 12.4s · click to expand`). The tool block owns the
 * header hit, the toggle event and the hover band; the look only draws it.
 */
import type { UiNode } from "@linxiraos/pi-tui";
import type { Block, PaintContext } from "@linxiraos/pi-tui/term/paint";
import { styledText } from "@linxiraos/pi-tui/term/painters/layout";
import { truncate } from "@linxiraos/pi-tui/text/width";
import { defineToolLook, isExpanded, toolProps } from "./look";

function paintTurn(node: UiNode, cx: PaintContext): Block {
	const props = toolProps(node);
	const theme = cx.theme;
	const folded = !isExpanded(props);
	const chevron = theme.fg("accent", folded ? "▸" : "▾");
	const label = styledText(theme, props.title);
	const hint = theme.fg("dim", folded ? "click to expand" : "click to collapse");
	const sep = theme.fg("dim", theme.symbols.symbol("sep.dot"));
	return { rows: [truncate(`${chevron} ${label} ${sep} ${hint}`, cx.width)], heading: 1 };
}

defineToolLook("turn", { paint: paintTurn });
