/** @jsxImportSource @linxiraos/pi-tui */
/**
 * A folded card's header bands under the pointer: the same surface that opens
 * it says so before the click. An expanded card's body is not a fold surface.
 */
import { expect, test } from "bun:test";
import { createRoot } from "@linxiraos/pi-tui";
import { paintNode, staticEnvironment } from "@linxiraos/pi-tui/term/paint";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";
import "../../../src/ui/styles/tools";
import { defineToolLook } from "../../../src/ui/styles/tools/look";
import { ToolBlock, ToolCall } from "../../../src/ui/transcript/tool-block";
import { single } from "./messages/harness";

const THEME = loadThemeSync("dark");
const BAND = THEME.bgSgr("selectedBg");

defineToolLook("hoverprobe", {
	paint() {
		return { rows: ["HoverProbe header", "body row"], heading: 1 };
	},
});

function probeCall(): ToolCall {
	return new ToolCall({
		id: "hover",
		name: "hoverprobe",
		label: "HoverProbe",
		now: () => 0,
		presenter: { call: () => ({ body: <text text="body" />, term: { look: "hoverprobe" } }) },
	});
}

test("a folded header bands under the pointer", () => {
	createRoot(dispose => {
		try {
			const call = probeCall();
			call.toggle(true);
			const node = single(<ToolBlock call={call} />);
			const env = staticEnvironment(THEME);
			const plain = paintNode(env, node, 80).rows[0]!;
			expect(plain).not.toContain(BAND);
			env.setHover({ node });
			const hovered = paintNode(env, node, 80).rows[0]!;
			expect(hovered).toContain(BAND);
			expect(Bun.stripANSI(hovered).trimEnd()).toBe("HoverProbe header");
		} finally {
			dispose();
		}
	});
});

test("an expanded card's body does not band", () => {
	createRoot(dispose => {
		try {
			const call = probeCall();
			call.toggle(false);
			const node = single(<ToolBlock call={call} />);
			const env = staticEnvironment(THEME);
			env.setHover({ node });
			expect(paintNode(env, node, 80).rows.join("\n")).not.toContain(BAND);
		} finally {
			dispose();
		}
	});
});
