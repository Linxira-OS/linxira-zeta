/**
 * The only look of the shared Card (`zeta.ui.card`, kind `card`): a framed or
 * bare card whose header is the only hit — hover bands the head and accents
 * its disclosure glyph, a press toggles the fold, `selected` rings the border
 * accent — while the body never intercepts pointer selection.
 */
import type { UiNode } from "@linxiraos/pi-tui";
import { type Block, defineRolePainter, EMPTY_BLOCK, type PaintContext } from "@linxiraos/pi-tui/term/paint";
import { cardBlock } from "@linxiraos/pi-tui/term/painters/card";

function paintCard(node: UiNode, cx: PaintContext): Block {
	return cx.width <= 0 ? EMPTY_BLOCK : cardBlock(node, cx);
}

defineRolePainter("card", "zeta.ui.card", paintCard);
