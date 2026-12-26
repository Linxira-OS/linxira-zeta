/**
 * The only look of the shared Button (`zeta.ui.button`, kind `button`):
 * `[ label ]` in the chosen variant, the selection band while hovered or
 * focused, an inverted frame while pressed, dim and inert when disabled or
 * busy, and the selection band with an accent glyph while `on`. The core
 * `button` painter draws the same block for hosts without this registration.
 */
import type { UiNode } from "@linxiraos/pi-tui";
import { type Block, defineRolePainter, EMPTY_BLOCK, type PaintContext } from "@linxiraos/pi-tui/term/paint";
import { buttonBlock } from "@linxiraos/pi-tui/term/painters/button";

function paintButton(node: UiNode, cx: PaintContext): Block {
	return cx.width <= 0 ? EMPTY_BLOCK : buttonBlock(node, cx);
}

defineRolePainter("button", "zeta.ui.button", paintButton);
