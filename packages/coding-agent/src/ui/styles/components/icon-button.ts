/**
 * The only look of the shared IconButton (`zeta.ui.icon`, kind `button`,
 * `.set` while its toggle is on): an icon-only quiet button with the same
 * hover band, pressed frame and inert states as Button. The prefix
 * registration covers the `on` role suffix.
 */
import type { UiNode } from "@linxiraos/pi-tui";
import { type Block, defineRolePainter, EMPTY_BLOCK, type PaintContext } from "@linxiraos/pi-tui/term/paint";
import { buttonBlock } from "@linxiraos/pi-tui/term/painters/button";

function paintIconButton(node: UiNode, cx: PaintContext): Block {
	return cx.width <= 0 ? EMPTY_BLOCK : buttonBlock(node, cx);
}

defineRolePainter("button", "zeta.ui.icon", paintIconButton, { prefix: true });
