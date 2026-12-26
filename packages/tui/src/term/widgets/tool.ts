/**
 * `tool` input: a press on a collapsible tool's header emits the fold toggle
 * the page's `onToggle` receives; the body keeps pointer selection.
 */
import type { TspToolProps } from "@linxiraos/pi-wire";
import { TOOL_TOGGLE_ACTION } from "../painters/tool";
import { defineWidget } from "../widgets";

defineWidget("tool", {
	mouse(node, mouse, _at, cx, hit) {
		if (hit.act !== TOOL_TOGGLE_ACTION || mouse.action !== "press" || mouse.button !== "left") return false;
		const props = node.props() as TspToolProps;
		cx.emit({ type: "toggle", key: cx.keypath, collapsed: props.collapsed === true });
		return true;
	},
});
