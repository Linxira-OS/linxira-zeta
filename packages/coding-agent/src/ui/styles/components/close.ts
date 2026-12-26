/**
 * The only look of the shared Close (`zeta.ui.close`, kind `button`): the
 * quiet `×` control a page puts in its top-right cell. It shares Button's
 * hover band, pressed frame and inert states; its action is the page's cancel
 * action, and Escape always runs the same one.
 */
import type { UiNode } from "@linxiraos/pi-tui";
import { type Block, defineRolePainter, EMPTY_BLOCK, type PaintContext } from "@linxiraos/pi-tui/term/paint";
import { buttonBlock } from "@linxiraos/pi-tui/term/painters/button";

function paintClose(node: UiNode, cx: PaintContext): Block {
	return cx.width <= 0 ? EMPTY_BLOCK : buttonBlock(node, cx);
}

defineRolePainter("button", "zeta.ui.close", paintClose);
