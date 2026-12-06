import { afterEach, describe, expect, it, vi } from "bun:test";
import { Settings } from "@linxiraos/zeta/config/settings";
import * as evalIndex from "@linxiraos/zeta/eval";
import type { EvalDisplayOutput } from "@linxiraos/zeta/eval/types";
import * as pyKernel from "@linxiraos/zeta/eval/py/kernel";
import type { ToolSession } from "@linxiraos/zeta/tools";
import { EvalTool } from "@linxiraos/zeta/tools/eval";
import { MAX_STATUS_EVENTS, splitEvalOutput } from "@linxiraos/zeta/tools/details/eval";
import { DEFAULT_MAX_BYTES, OutputSink } from "@linxiraos/zeta/tools/streaming-output";

function makeSession(): ToolSession {
	return {
		cwd: "/tmp/eval-test",
		hasUI: false,
		getSessionFile: () => null,
		getSessionSpawns: () => null,
		settings: Settings.isolated(),
	};
}

function baseResult(
	output: string,
	displayOutputs: EvalDisplayOutput[] = [],
	overrides: Partial<{ exitCode: number | undefined; cancelled: boolean }> = {},
) {
	return {
		output,
		exitCode: 0,
		cancelled: false,
		truncated: false,
		artifactId: undefined,
		totalLines: 0,
		totalBytes: 0,
		outputLines: 0,
		outputBytes: 0,
		displayOutputs,
		...overrides,
	};
}

function modelText(result: { content: Array<{ type: string; text?: string }> }): string {
	return result.content.map(c => (c.type === "text" ? (c.text ?? "") : "")).join("\n");
}

const RED_1X1_PNG_BASE64 =
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC";

async function makeRedPng(width: number, height: number): Promise<string> {
	const seed = Buffer.from(RED_1X1_PNG_BASE64, "base64");
	const upscaled = await new Bun.Image(seed).resize(width, height, { filter: "nearest" }).png().bytes();
	return Buffer.from(upscaled).toString("base64");
}

describe("EvalTool printed views", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("gives the model exactly the printed text and puts the view on the cell", async () => {
		vi.spyOn(pyKernel, "checkPythonKernelAvailability").mockResolvedValue({ ok: true });
		const printed = "  a  b\n0  1  2";
		vi.spyOn(evalIndex.jsBackend, "execute").mockResolvedValue(
			baseResult(`before\n${printed}\n`, [
				{
					type: "view",
					text: `${printed}\n`,
					view: {
						kind: "table",
						columns: [{ head: "" }, { head: "a", numeric: true }, { head: "b", numeric: true }],
						rows: [["0", "1", "2"]],
					},
				},
			]) as never,
		);

		const result = await new EvalTool(makeSession()).execute("call-view", { language: "js", code: "print(df)" });

		expect(modelText(result)).toBe(`before\n${printed}`);
		const cell = result.details?.cells?.[0];
		expect(cell?.output).toBe(`before\n${printed}`);
		expect(cell?.views).toEqual([
			{
				// Stored text is trimmed; the renderer still finds it inside `output`.
				text: printed.trim(),
				view: {
					kind: "table",
					columns: [{ head: "" }, { head: "a", numeric: true }, { head: "b", numeric: true }],
					rows: [["0", "1", "2"]],
				},
			},
		]);
	});

	it("caps views at 16 per cell, drops oversized and empty ones, and leaves cells without views bare", async () => {
		vi.spyOn(pyKernel, "checkPythonKernelAvailability").mockResolvedValue({ ok: true });
		const views: EvalDisplayOutput[] = [
			{ type: "view", text: "huge", view: { kind: "markdown", text: "x".repeat(33 * 1024) } },
			{ type: "view", text: "  \n", view: { kind: "markdown", text: "blank" } },
		];
		for (let i = 0; i < 20; i++) views.push({ type: "view", text: `v${i}`, view: { kind: "json", value: [i] } });
		vi.spyOn(evalIndex.jsBackend, "execute").mockResolvedValue(baseResult("text\n", views) as never);

		const result = await new EvalTool(makeSession()).execute("call-caps", { language: "js", code: "print(x)" });

		const kept = result.details?.cells?.[0]?.views ?? [];
		expect(kept).toHaveLength(16);
		expect(kept.map(entry => entry.text)).toEqual(Array.from({ length: 16 }, (_, i) => `v${i}`));
		expect(modelText(result)).toBe("text");
	});

	it("places views whose printed lines the column cap cut", async () => {
		vi.spyOn(pyKernel, "checkPythonKernelAvailability").mockResolvedValue({ ok: true });
		const wide = JSON.stringify({ items: Array.from({ length: 30 }, (_, i) => i) });
		const tall = `{\n  "a": "${"x".repeat(40)}",\n  "b": 1\n}`;
		const sink = new OutputSink({ maxColumns: 32, spillThreshold: 100_000 });
		await sink.push(`rows: ${wide}\n${tall}\n`);
		const { output } = await sink.dump();
		const views: EvalDisplayOutput[] = [
			{ type: "view", text: wide, view: { kind: "json", value: JSON.parse(wide) } },
			{ type: "view", text: tall, view: { kind: "json", value: JSON.parse(tall) } },
		];
		vi.spyOn(evalIndex.jsBackend, "execute").mockResolvedValue(baseResult(output, views) as never);

		const result = await new EvalTool(makeSession()).execute("call-cut", { language: "js", code: "print(x)" });

		const cell = result.details?.cells?.[0];
		expect(splitEvalOutput(cell?.output ?? "", cell?.views)).toEqual([
			{ kind: "text", text: "rows: " },
			{ kind: "view", view: { kind: "json", value: JSON.parse(wide) } },
			{ kind: "view", view: { kind: "json", value: JSON.parse(tall) } },
		]);
	});

	it("omits views when nothing qualified", async () => {
		vi.spyOn(pyKernel, "checkPythonKernelAvailability").mockResolvedValue({ ok: true });
		vi.spyOn(evalIndex.jsBackend, "execute").mockResolvedValue(baseResult("plain\n") as never);

		const result = await new EvalTool(makeSession()).execute("call-plain", { language: "js", code: "print(1)" });

		expect(result.details?.cells?.[0]?.views).toBeUndefined();
	});

	it("surfaces printed images to the model as ImageContent blocks, not inlined base64", async () => {
		vi.spyOn(pyKernel, "checkPythonKernelAvailability").mockResolvedValue({ ok: true });
		const base64 = Buffer.from([0, 1, 2, 3]).toString("base64");
		vi.spyOn(evalIndex.jsBackend, "execute").mockResolvedValue(
			baseResult("", [{ type: "image", data: base64, mimeType: "image/png" }]) as never,
		);

		const result = await new EvalTool(makeSession()).execute("call-image", { language: "js", code: "print(img)" });

		const imageBlocks = result.content.filter(c => c.type === "image");
		expect(imageBlocks).toHaveLength(1);
		expect(imageBlocks[0]).toMatchObject({ type: "image", data: base64, mimeType: "image/png" });
		const text = modelText(result);
		expect(text).not.toContain(base64);
		expect(text).toMatch(/\(1 image; no text output\)/);
		expect(result.details?.images).toBeUndefined();
	});

	it("downscales printed images before returning ImageContent", async () => {
		vi.spyOn(pyKernel, "checkPythonKernelAvailability").mockResolvedValue({ ok: true });
		const base64 = await makeRedPng(2400, 1200);
		vi.spyOn(evalIndex.jsBackend, "execute").mockResolvedValue(
			baseResult("", [{ type: "image", data: base64, mimeType: "image/png" }]) as never,
		);

		const result = await new EvalTool(makeSession()).execute("call-large-image", {
			language: "js",
			code: "print(largePng)",
		});

		const image = result.content.find(c => c.type === "image");
		if (image?.type !== "image") throw new Error("Expected image content");
		expect(image.data).not.toBe(base64);
		const { width, height } = await new Bun.Image(Buffer.from(image.data, "base64")).metadata();
		expect(width).toBeLessThanOrEqual(1568);
		expect(height).toBeLessThanOrEqual(1568);
		const text = modelText(result);
		expect(text).toContain("original 2400x1200");
		expect(text).not.toContain(base64);
	});
});

const OMITTED = "… earlier log() lines not shown; print() to read them";

describe("EvalTool log() lines in model results", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	async function execute(
		output: string,
		displayOutputs: EvalDisplayOutput[] = [],
		overrides: Partial<{ exitCode: number | undefined; cancelled: boolean }> = {},
	) {
		vi.spyOn(pyKernel, "checkPythonKernelAvailability").mockResolvedValue({ ok: true });
		vi.spyOn(evalIndex.jsBackend, "execute").mockResolvedValue(
			baseResult(output, displayOutputs, overrides) as never,
		);
		return new EvalTool(makeSession()).execute("display", { language: "js", code: "print(value)" });
	}

	const logged: EvalDisplayOutput[] = [
		{ type: "status", event: { op: "log", message: "rows: 7" } },
		{ type: "status", event: { op: "phase", title: "Scan" } },
		{ type: "status", event: { op: "log", message: "done" } },
	];

	it("gives the model a cell's log() lines after its printed text", async () => {
		const silent = modelText(await execute("", logged));
		expect(silent).toMatch(/rows: 7\ndone$/);
		expect(silent).not.toContain("Scan");

		const printed = modelText(await execute("visible\n", logged));
		expect(printed.startsWith("visible\n")).toBe(true);
		expect(printed).toMatch(/rows: 7\ndone$/);

		const cancelled = modelText(await execute("", logged, { cancelled: true, exitCode: undefined }));
		expect(cancelled.startsWith("[aborted]\n")).toBe(true);
		expect(cancelled).toMatch(/rows: 7\ndone$/);
	});

	it("leaves the cell card's output free of log() lines", async () => {
		const result = await execute("visible\n", logged);
		expect(result.details?.cells?.[0]?.output).toBe("visible");
		expect(modelText(result)).toContain("rows: 7");
	});

	it("marks the log() lines the cell's bounded status log dropped", async () => {
		const many: EvalDisplayOutput[] = Array.from({ length: MAX_STATUS_EVENTS + 3 }, (_, i) => ({
			type: "status",
			event: { op: "log", message: `line ${i}` },
		}));
		const lines = modelText(await execute("", many)).split("\n");
		expect(lines[1]).toBe(OMITTED);
		expect(lines).not.toContain("line 2");
		expect(lines.at(-1)).toBe(`line ${MAX_STATUS_EVENTS + 2}`);
	});

	it("keeps the newest log() lines that fit the inline budget the printed text left", async () => {
		const printed = `${"p".repeat(DEFAULT_MAX_BYTES - 2048)}\n`;
		const huge: EvalDisplayOutput[] = [
			{ type: "status", event: { op: "log", message: "x".repeat(DEFAULT_MAX_BYTES) } },
			{ type: "status", event: { op: "log", message: "newest" } },
		];
		const text = modelText(await execute(printed, huge));
		expect(Buffer.byteLength(text)).toBeLessThanOrEqual(DEFAULT_MAX_BYTES);
		expect(text).toContain(`\nlog():\n${OMITTED}\nx`);
		expect(text.endsWith("x\nnewest")).toBe(true);

		// Printed whitespace the result trims away leaves the whole budget to the log lines.
		const blank = `${" ".repeat(DEFAULT_MAX_BYTES - 16)}\n`;
		expect(modelText(await execute(blank, [{ type: "status", event: { op: "log", message: "done" } }]))).toBe(
			"log():\ndone",
		);

		// A sole line that fills the budget exactly is shown whole.
		const exact = "x".repeat(DEFAULT_MAX_BYTES - "log():\n".length);
		expect(modelText(await execute("", [{ type: "status", event: { op: "log", message: exact } }]))).toBe(
			`log():\n${exact}`,
		);

		// Room for exactly the omission line keeps it, with no line after it.
		const marked = `log():\n${OMITTED}`;
		const tight = "p".repeat(DEFAULT_MAX_BYTES - 2 - Buffer.byteLength(marked));
		expect(modelText(await execute(`${tight}\n`, huge.slice(0, 1)))).toBe(`${tight}\n\n${marked}`);

		// Printed text and an exit notice that leave no room for the omission line leave the log lines out.
		const full = `${"p".repeat(DEFAULT_MAX_BYTES - 40)}\n`;
		const failed = modelText(await execute(full, huge, { exitCode: 1 }));
		expect(Buffer.byteLength(failed)).toBeLessThanOrEqual(DEFAULT_MAX_BYTES);
		expect(failed).not.toContain("log()");
	});

	it("still answers (no output) for a cell whose only events are not log() lines", async () => {
		const result = await execute("", [{ type: "status", event: { op: "phase", title: "Scan" } }]);
		expect(modelText(result)).toBe("(no output)");
	});
});
