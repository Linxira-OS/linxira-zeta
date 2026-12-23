/**
 * The active branch's compaction count rides the context window: `context_pct`
 * formats `25.0%/1M ×2`, the canonical `context_total` keeps `1M ×2` when no
 * percentage segment is configured, and the terminal gauge and native composer
 * meter put the mark after the window label.
 */
import { describe, expect, test } from "bun:test";
import { createRoot, isUiNode, signal } from "@linxiraos/pi-tui";
import { paintNode, staticEnvironment } from "@linxiraos/pi-tui/term/paint";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";
import type { TspSpan } from "@linxiraos/pi-wire";
import { composerFacts } from "../../../src/ui/status/composer-facts";
import type { StatusContext, StatusFacts, StatusLineSettings } from "../../../src/ui/status/facts";
import { compactionMark, formatContextUsage } from "../../../src/ui/status/format";
import { effectiveStatusSettings, segmentView } from "../../../src/ui/status/segments";
import { createStatusLine } from "../../../src/ui/status/status-line";
import { segmentText, statusFacts } from "../../helpers/session-status-line";

const context = (patch: Partial<StatusContext> = {}): StatusContext => ({
	tokens: 250_000,
	window: 1_000_000,
	percent: 25,
	...patch,
});

describe("compactionMark", () => {
	test("is empty at zero and after the active branch's compactions otherwise", () => {
		expect(compactionMark(context())).toBe("");
		expect(compactionMark(context({ compactions: 0 }))).toBe("");
		expect(compactionMark(context({ compactions: 1 }))).toBe(" ×1");
		expect(compactionMark(context({ compactions: 12 }))).toBe(" ×12");
	});
});

describe("formatContextUsage", () => {
	test("puts the count after the window and stays plain at zero", () => {
		expect(formatContextUsage(25, 1_000_000, 250_000)).toBe("25.0%/1M");
		expect(formatContextUsage(25, 1_000_000, 250_000, 0)).toBe("25.0%/1M");
		expect(formatContextUsage(25, 1_000_000, 250_000, 2)).toBe("25.0%/1M ×2");
	});

	test("handles an unknown percentage or window cleanly", () => {
		expect(formatContextUsage(null, 1_000_000, 250_000)).toBe("?/1M");
		expect(formatContextUsage(null, 1_000_000, 250_000, 2)).toBe("?/1M ×2");
		expect(formatContextUsage(null, 0, 5_000)).toBe("5K/?");
		expect(formatContextUsage(null, 0, 5_000, 2)).toBe("5K/? ×2");
	});
});

describe("context_pct segment", () => {
	test("puts the count after the context window", () => {
		expect(segmentText("context_pct", statusFacts({ context: context({ compactions: 2 }) }))).toBe("25.0%/1M ×2");
		expect(segmentText("context_pct", statusFacts({ context: context() }))).toBe("25.0%/1M");
	});

	test("falls back to the window when the percentage is unknown", () => {
		expect(segmentText("context_pct", statusFacts({ context: context({ percent: null, compactions: 2 }) }))).toBe(
			"1M ×2",
		);
		expect(segmentText("context_pct", statusFacts({ context: context({ percent: null }) }))).toBe("1M");
	});
});

describe("context_total segment", () => {
	test("appends the count as a dim mark and keeps the plain window at zero", () => {
		const facts: StatusFacts = statusFacts({ context: context({ compactions: 2 }) });
		const settings: StatusLineSettings = { preset: "custom", leftSegments: ["context_total"], rightSegments: [] };
		expect(segmentText("context_total", facts, settings)).toBe("1M ×2");
		const view = segmentView("context_total", facts, effectiveStatusSettings(settings));
		expect(view?.spans.at(-1)).toEqual({ t: " ×2", s: "dim" } as TspSpan);
		expect(view?.look.pieces.at(-1)).toEqual({ t: " ×2", s: "dim" });

		expect(segmentText("context_total", statusFacts({ context: context() }), settings)).toBe("1M");
	});

	test("leaves the mark to context_pct when both context segments are configured", () => {
		const facts = statusFacts({ context: context({ compactions: 2 }) });
		const settings: StatusLineSettings = {
			preset: "custom",
			leftSegments: ["context_pct", "context_total"],
			rightSegments: [],
		};
		expect(segmentText("context_pct", facts, settings)).toBe("25.0%/1M ×2");
		expect(segmentText("context_total", facts, settings)).toBe("1M");
	});
});

describe("native composer meter", () => {
	function meter(context: StatusContext): Record<string, unknown> {
		return createRoot(dispose => {
			try {
				const slots = composerFacts({
					settings: () => ({ preset: "custom", leftSegments: ["context_total"], rightSegments: [] }),
					facts: signal(statusFacts({ context })),
					click: action => ({ click: action }),
				});
				if (!isUiNode(slots.context)) throw new Error("Expected the composer context meter");
				return slots.context.props() as Record<string, unknown>;
			} finally {
				dispose();
			}
		});
	}

	test("sends a dim ×N after the window total and names the count on hover", () => {
		const props = meter(context({ compactions: 2 }));
		expect(props.label).toBe("25%");
		expect(props.total).toEqual([{ t: "1M" }, { t: " ×2", s: "dim" }]);
		expect(props.title).toBe("Context 25% used\n250K of 1M tokens\nCompacted 2 times");
	});

	test("sends the plain percentage and window and no hover line at zero", () => {
		const props = meter(context());
		expect(props.label).toBe("25%");
		expect(props.total).toBe("1M");
		expect(String(props.title)).not.toContain("Compacted");
	});

	test("puts the mark on the window when the percentage is unknown", () => {
		const props = meter(context({ percent: null, compactions: 2 }));
		expect(props.label).toBeUndefined();
		expect(props.total).toEqual([{ t: "1M" }, { t: " ×2", s: "dim" }]);
		expect(props.title).toBe("Context usage unknown\n250K of 1M tokens\nCompacted 2 times");
		expect(meter(context({ percent: null })).total).toBe("1M");
	});
});

describe("composer top gauge", () => {
	const settings: StatusLineSettings = {
		preset: "custom",
		leftSegments: ["time"],
		rightSegments: ["context_total"],
		contextLine: "embedded",
	};
	const env = staticEnvironment(loadThemeSync("dark", { symbolPreset: "nerd" }));

	function row(context: StatusContext, width: number): string {
		return createRoot(dispose => {
			try {
				const { preview } = createStatusLine({
					settings: () => settings,
					facts: () => statusFacts({ context }),
					placement: () => ({ bar: "none", gap: false, autocomplete: false }),
				});
				return Bun.stripANSI(paintNode(env, preview("top-border"), width).rows[0] ?? "");
			} finally {
				dispose();
			}
		});
	}

	test("prints the count after the context window and keeps the row at its width", () => {
		const text = row(context({ compactions: 2 }), 22);
		expect(text).toContain("1M ×2");
		expect(text).toContain("25%");
		expect(text).not.toContain("25% ×2");
		expect(text.lastIndexOf("×2")).toBeGreaterThan(text.lastIndexOf("1M"));
		expect(Bun.stringWidth(text)).toBeLessThanOrEqual(22);
		const plain = row(context(), 22);
		expect(plain).toContain("25%");
		expect(plain).toContain("1M");
		expect(plain).not.toContain("×");
		const screenshot = row(context({ percent: 45, compactions: 189 }), 30);
		expect(screenshot).toContain("1M ×189");
		expect(screenshot).not.toContain("45% ×189");
	});

	test("puts the count on the window when the percentage is unknown", () => {
		const text = row(context({ percent: null, compactions: 2 }), 22);
		expect(text).toContain("1M ×2");
		expect(text).not.toContain("25%");
		expect(Bun.stringWidth(text)).toBeLessThanOrEqual(22);
		expect(row(context({ percent: null }), 22)).not.toContain("×");
	});

	test("sizes the gauge for the mark instead of clipping the window", () => {
		// Ten cells fit `25%` and `1M`; the extra ` ×2` pushes the labels out whole.
		expect(row(context(), 20)).toContain("25%");
		expect(row(context(), 20)).toContain("1M");
		const marked = row(context({ compactions: 2 }), 20);
		expect(marked).not.toContain("25%");
		expect(marked).not.toContain("1M");
	});
});
