import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import { createRoot, resolveChildren } from "@linxiraos/pi-tui";
import { anchoredRows, RESERVED_ROW, reservedRows } from "@linxiraos/pi-tui/driver/images/anchor";
import { textSized } from "@linxiraos/pi-tui/text/osc";
import { defaultPresenter } from "../../src/ui/tools/default";
import { legacyPresenter } from "../../src/ui/tools/legacy";
import { type Block, type PaintImages, staticEnvironment } from "@linxiraos/pi-tui/term/paint";
import { renderBlock } from "@linxiraos/pi-tui/term/render";
import { currentTheme, setCurrentTheme } from "@linxiraos/pi-tui/theme/runtime";
import { ensureTheme } from "../../src/ui/theme/service";
import { ToolBlock, ToolCall } from "../../src/ui/transcript/tool-block";
import { toolCall } from "../helpers/tool-text";

const restoreTheme = currentTheme();
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

beforeAll(async () => {
	resetSettingsForTest();
	await Settings.init({ inMemory: true });
	ensureTheme();
});

afterAll(() => {
	setCurrentTheme(restoreTheme);
	resetSettingsForTest();
});

/** The block, painted at a fixed height (the transcript's viewport allocation) when given. */
function paint(call: ToolCall, height: number | undefined, images?: PaintImages): Block {
	const env = staticEnvironment(currentTheme(), images ? { images } : {});
	return createRoot(dispose => {
		try {
			const [node] = resolveChildren(() => ToolBlock({ call }))();
			return renderBlock(node!, 80, { env, height });
		} finally {
			dispose();
		}
	});
}

function text(rows: readonly string[]): string[] {
	return rows.map(row => Bun.stripANSI(row));
}

function lines(prefix: string, count: number): string {
	return Array.from({ length: count }, (_, i) => `${prefix} ${i}`).join("\n");
}

function taskCall(): ToolCall {
	return toolCall({
		name: "task",
		args: {
			context: lines("- Shared rule", 20),
			tasks: Array.from({ length: 3 }, (_, i) => ({ name: `Agent${i}`, task: `Task number ${i}` })),
		},
	});
}

describe("tool block viewport allocation", () => {
	it("fills a tall allocation with the card's head and first rows instead of a 2-row stub", () => {
		const full = text(paint(taskCall(), undefined).rows).filter(row => row.trim().length > 0);
		expect(full.length).toBeGreaterThan(10);

		const rows = text(paint(taskCall(), 8).rows);
		expect(rows).toHaveLength(8);
		expect(rows[0]).toBe(full[0]);
		expect(rows.slice(1, -1)).toEqual(full.slice(1, 7));
		expect(rows.at(-1)).toContain("more lines");
	});

	it("keeps a boxed look's title row, not just its blank pad row", () => {
		const call = toolCall({
			name: "mcp__demo_search",
			args: { query: "x" },
			result: { content: [{ type: "text", text: lines("line", 30) }] },
			expanded: true,
		});
		const rows = text(paint(call, 8).rows);
		expect(rows).toHaveLength(8);
		expect(rows[0]?.trim()).toBe("");
		expect(rows[1]).toContain("MCP");
	});

	it("keeps every row of a wrapped title", () => {
		const name = `inspect_${"very_long_segment_".repeat(5)}end`;
		const call = toolCall({
			name,
			args: { q: "x" },
			result: { content: [{ type: "text", text: lines("line", 30) }] },
			expanded: true,
		});
		const rows = text(paint(call, 8).rows);
		expect(rows).toHaveLength(8);
		// The title wraps past the first row; the head keeps every wrapped row and
		// reports the output below the window instead of drawing it.
		const title = rows.join("").replace(/\s+/g, "");
		expect(title).toContain(name);
		expect(rows.at(-1)).toContain("more lines");
		expect(rows.join("\n")).not.toContain("line 29");
	});

	it("drops a cut image whole instead of leaving its reserved rows behind", () => {
		// SIXEL-style rows: three reserved rows, the draw on the last one moving up over them.
		const images: PaintImages = {
			rows: () => ({ rows: anchoredRows("\x1bPq~\x1b\\", 4), columns: 8, state: "image" }),
			cell: () => ({ w: 10, h: 20 }),
		};
		const call = toolCall({
			name: "bash",
			args: { command: "echo hi" },
			result: {
				content: [
					{ type: "text", text: lines("out", 2) },
					{ type: "image", data: PNG, mimeType: "image/png" },
				],
			},
			expanded: true,
		});

		// The 4-row image sits below the head window; the pane closes before it and
		// the marker reports the hidden rows without leaving reserved rows behind.
		const { rows } = paint(call, 8, images);
		expect(rows).toHaveLength(8);
		const plain = text(rows);
		expect(plain[0]).toContain("╭");
		expect(plain[1]).toContain("hi");
		expect(plain.slice(2, 5).join("\n")).toMatch(/Output[\s\S]*out 0[\s\S]*out 1/);
		expect(plain[5]).toContain("╰");
		expect(plain[6].trim()).toBe("");
		expect(plain[7]).toContain("4 more lines");
		expect(rows.some(row => /\x1b\[\d+A/.test(row))).toBe(false);
		expect(rows.some(row => row.trim() === RESERVED_ROW)).toBe(false);
	});

	it("keeps an image fallback's label and skips the reserved rows that draw nothing", () => {
		// A demoted image on a graphics terminal: its fallback label, then reserved rows for its box.
		let label = "";
		const images: PaintImages = {
			rows: (_source, request) => {
				label = Bun.stripANSI(request.fallback);
				return { rows: [request.fallback, RESERVED_ROW, RESERVED_ROW], columns: 8, state: "fallback" };
			},
			cell: () => ({ w: 10, h: 20 }),
		};
		const call = toolCall({
			name: "bash",
			args: { command: "x" },
			result: {
				content: [
					{ type: "text", text: lines("out", 1) },
					{ type: "image", data: PNG, mimeType: "image/png" },
				],
			},
			expanded: true,
		});

		// The fallback label fits the window; the two reserved rows below it spend no room.
		const rows = paint(call, 8, images).rows;
		expect(rows).toHaveLength(8);
		expect(label).not.toBe("");
		const plain = text(rows);
		expect(plain.join("\n")).toContain(label);
		expect(plain.at(-1)).toContain("more lines");
		expect(rows.filter(row => row.trim() === RESERVED_ROW)).toEqual([]);
	});

	it("keeps a tinted image's reserved rows with its draw row in a boxed legacy card", () => {
		// An extension's rows: text, a SIXEL-style image (three reserved rows, the draw on the
		// last), then two more rows the viewport cuts off.
		const drawn = [...lines("text", 10).split("\n"), ...anchoredRows("\x1bPq~\x1b\\", 4), "after 0", "after 1"];
		const call = new ToolCall({
			id: "call-legacy",
			name: "ext_tool",
			args: {},
			presenter: legacyPresenter({ renderResult: () => ({ render: () => drawn }) }, defaultPresenter),
		});
		call.setArgsComplete();
		call.setExecutionStarted();
		call.updateResult({ content: [{ type: "text", text: "ok" }] }, false);

		// The box tints every row, the reserved ones too; the draw still moves up three rows.
		// Sixteen rows fit the whole image after the head; fifteen leave no room, so the image
		// is dropped whole and the rows after it fill the window.
		const drawMovesOver = (rows: readonly string[]): void =>
			rows.forEach((row, at) => {
				const up = Number(/\x1b\[(\d+)A/.exec(row)?.[1] ?? 0);
				for (let above = at - up; above < at; above++) expect(Bun.stripANSI(rows[above] ?? "x").trim()).toBe("");
			});
		const fits = paint(call, 16).rows;
		expect(fits).toHaveLength(16);
		expect(fits.some(row => /\x1b\[3A/.test(row))).toBe(true);
		expect(text(fits).join("\n")).not.toContain("after 0");
		drawMovesOver(fits);
		const tight = paint(call, 15).rows;
		expect(tight).toHaveLength(15);
		expect(tight.some(row => /\x1b\[\d+A/.test(row))).toBe(false);
		expect(text(tight).join("\n")).toContain("after 1");
		drawMovesOver(tight);
	});

	it("spends no room on a tinted pending image's reserved rows in a boxed legacy card", () => {
		const drawn = [...lines("text", 10).split("\n"), ...reservedRows(3)];
		const call = new ToolCall({
			id: "call-legacy-pending",
			name: "ext_tool",
			args: {},
			presenter: legacyPresenter({ renderResult: () => ({ render: () => drawn }) }, defaultPresenter),
		});
		call.setArgsComplete();
		call.setExecutionStarted();
		call.updateResult({ content: [{ type: "text", text: "ok" }] }, false);

		const rows = text(paint(call, 5).rows);
		expect(rows).toHaveLength(5);
		expect(rows[0]?.trim()).toBe("");
		expect(rows.slice(1, -1).map(row => row.trim())).toEqual(["text 0", "text 1", "text 2"]);
		expect(rows.at(-1)).toContain("more lines");
	});

	it("keeps a scaled heading's spacer row under it in a boxed legacy card", () => {
		// A 2x OSC 66 heading takes its own row and the blank one under it.
		const drawn = [...lines("text", 10).split("\n"), textSized("Title", { scale: 2, widthCells: 10 }), "", "after"];
		const call = new ToolCall({
			id: "call-legacy-sized",
			name: "ext_tool",
			args: {},
			presenter: legacyPresenter({ renderResult: () => ({ render: () => drawn }) }, defaultPresenter),
		});
		call.setArgsComplete();
		call.setExecutionStarted();
		call.updateResult({ content: [{ type: "text", text: "ok" }] }, false);

		const rows = paint(call, 14).rows;
		expect(rows).toHaveLength(14);
		expect(rows[11]).toContain("\x1b]66;");
		expect(Bun.stripANSI(rows[12]!).trim()).toBe("");
		expect(text(rows)[13]).toContain("more lines");
		expect(text(rows).join("\n")).not.toContain("after");
	});

	it("keeps every row of a wrapped search header", () => {
		const pattern = `needle_${"long_pattern_segment_".repeat(5)}end`;
		const call = toolCall({
			name: "grep",
			args: { pattern, path: "packages/coding-agent/src" },
			result: { content: [{ type: "text", text: lines("match.ts", 30) }] },
			expanded: true,
		});
		const full = text(paint(call, undefined).rows).filter(row => row.trim().length > 0);
		const head = full.findIndex(row => row.includes("match.ts"));
		expect(head).toBeGreaterThan(1);

		const rows = text(paint(call, head + 2).rows);
		expect(rows.slice(0, head)).toEqual(full.slice(0, head));
		expect(rows.slice(head, -1)).toEqual(full.slice(head, head + 1));
		expect(rows.at(-1)).toContain("more lines");
		expect(rows.join("\n")).not.toContain("match.ts 29");
	});

	it("clips a running task card's hits to the head rows it keeps", () => {
		const progress = {
			index: 0,
			id: "0-Alpha",
			agent: "task",
			agentSource: "bundled",
			status: "running",
			task: "Do it",
			recentTools: [],
			recentOutput: lines("output", 12).split("\n"),
			toolCount: 0,
			requests: 1,
			tokens: 10,
			durationMs: 1000,
		};
		const call = toolCall({
			name: "task",
			args: { context: lines("- rule", 10), tasks: [{ name: "Alpha", task: "Do it" }] },
			result: {
				content: [{ type: "text", text: "" }],
				details: { projectAgentsDir: null, results: [], totalDurationMs: 0, progress: [progress] },
			} as never,
			partial: true,
			expanded: true,
		});

		// The head keeps the title and opening rules; the agent's output rows stay below the cut.
		const { rows, hits } = paint(call, 8);
		expect(rows).toHaveLength(8);
		const plain = text(rows);
		expect(plain[0]).toContain("Task 1 agent");
		expect(plain.slice(1, -1).every(row => row.includes("rule"))).toBe(true);
		expect(plain.at(-1)).toContain("more lines");
		expect(hits?.map(({ row, height, item, act }) => ({ row, height, item, act }))).toEqual([
			{ row: 0, height: 1, item: undefined, act: "tool.toggle" },
		]);
	});

	it("keeps the 2-row frame edge when only two rows are allocated", () => {
		const rows = text(paint(taskCall(), 2).rows);
		expect(rows).toHaveLength(2);
		expect(rows[0]).toContain("╭─");
		expect(rows[1]?.trim()).toBe("╰");
	});
});
