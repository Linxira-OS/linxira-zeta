/**
 * The only look of the shared ActionRow (`zeta.ui.actions`, kind `buttons`):
 * its children side by side at the variant's gap (joined/split one cell,
 * toolbar two), each child keeping its own hit, hover band and pressed frame.
 */
import type { UiNode } from "@linxiraos/pi-tui";
import { type Block, defineRolePainter, EMPTY_BLOCK, type PaintContext } from "@linxiraos/pi-tui/term/paint";
import { buttonsBlock } from "@linxiraos/pi-tui/term/painters/buttons";

function paintActionRow(node: UiNode, cx: PaintContext): Block {
	return cx.width <= 0 ? EMPTY_BLOCK : buttonsBlock(node, cx);
}

defineRolePainter("buttons", "zeta.ui.actions", paintActionRow);
