/**
 * `card` input: a press on a collapsible card's header emits the fold toggle
 * the page's `onToggle` receives; the body keeps pointer selection.
 */
import type { TspCardProps } from "@linxiraos/pi-wire";
import { CARD_TOGGLE_ACTION } from "../painters/card";
import { defineWidget } from "../widgets";

defineWidget("card", {
	mouse(node, mouse, _at, cx, hit) {
		if (hit.act !== CARD_TOGGLE_ACTION || mouse.action !== "press" || mouse.button !== "left") return false;
		const props = node.props() as TspCardProps;
		cx.emit({ type: "toggle", key: cx.keypath, collapsed: props.collapsed === true });
		return true;
	},
});
