/** @jsxImportSource @linxiraos/pi-tui */
/**
 * Tool bodies grow downward: a collapsed body keeps its first rows and puts the
 * `… N more lines` marker below them. Nothing inserts rows above the head, and
 * an allocated card shows its head and first rows, never its tail.
 */
import { expect, test } from "bun:test";
import { createRoot } from "@linxiraos/pi-tui";
import { paintNode, staticEnvironment } from "@linxiraos/pi-tui/term/paint";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";
import "../../../src/ui/styles/tools";
import { capLines, headRows } from "../../../src/ui/styles/tools/frame";
import { defineToolLook } from "../../../src/ui/styles/tools/look";
import { ToolBlock, ToolCall } from "../../../src/ui/transcript/tool-block";
import { single } from "./messages/harness";

const THEME = loadThemeSync("dark");
const plain = (row: string): string => Bun.stripANSI(row);

test("a capped command keeps its first lines and puts the marker below", () => {
	const lines = Array.from({ length: 8 }, (_, i) => `command ${i}`);
	const rows = capLines(THEME, lines, 4);
	expect(rows.map(plain)).toEqual(["command 0", "command 1", "command 2", expect.stringContaining("5 more lines")]);
	expect(rows.map(plain).join("\n")).not.toContain("command 7");
});

test("a collapsed output pane keeps its first rows and puts the marker below", () => {
	const lines = Array.from({ length: 12 }, (_, i) => `output ${i}`);
	const rows = headRows(THEME, lines, 3, 40);
	expect(rows.map(plain).slice(0, 3)).toEqual(["output 0", "output 1", "output 2"]);
	expect(plain(rows.at(-1)!)).toContain("more lines");
	expect(rows.map(plain).join("\n")).not.toContain("output 11");
});

/** A look with a header and 20 body rows, so an allocation must cut it. */
defineToolLook("downwardprobe", {
	paint() {
		return {
			rows: ["DownwardProbe header", ...Array.from({ length: 20 }, (_, i) => `body ${i}`)],
			heading: 1,
		};
	},
});

function probeCall(): ToolCall {
	const call = new ToolCall({
		id: "downward",
		name: "downwardprobe",
		label: "Downward",
		now: () => 0,
		presenter: { call: () => ({ body: <text text="result" />, term: { look: "downwardprobe" } }) },
	});
	call.updateResult({ content: [{ type: "text", text: "result" }] }, false);
	call.setExpanded(true);
	call.seal();
	return call;
}

test("an allocated card shows its head and first rows, with the marker last", () => {
	createRoot(dispose => {
		try {
			const node = single(<ToolBlock call={probeCall()} />);
			const block = paintNode(staticEnvironment(THEME), node, 80, 6);
			const rows = block.rows.map(plain);
			expect(rows).toHaveLength(6);
			expect(rows[0]).toBe("DownwardProbe header");
			expect(rows[1]).toBe("body 0");
			expect(rows[4]).toBe("body 3");
			expect(rows[5]).toContain("more lines");
			expect(rows.join("\n")).not.toContain("body 19");
		} finally {
			dispose();
		}
	});
});
