import { describe, expect, it } from "bun:test";
import { jsx } from "@linxiraos/pi-tui";
import { currentTheme } from "@linxiraos/pi-tui/theme/runtime";
import "../src/ui/styles/messages";
import { printRows } from "../src/ui/print-rows";
import { AsyncResult, type AsyncResultDetails, asyncResultRows } from "../src/ui/transcript/messages/async-cards";
import type { FrameRenderer } from "../src/ui/transcript/messages/frame";

const BUILT_IN = "Background job completed";

function renderCard(renderer: FrameRenderer): string {
	const message = {
		role: "custom",
		customType: "async-result",
		content: "<system-notice>Background job bg_1 has completed.</system-notice>",
		display: true,
		timestamp: 0,
		details: {
			jobId: "bg_1",
			type: "bash",
			label: "npm test",
			durationMs: 1234,
		},
	} as Parameters<typeof AsyncResult>[0]["message"];
	return Bun.stripANSI(
		printRows(() => AsyncResult({ message, expanded: false, visible: true, renderer }), 120).join("\n"),
	);
}

/** The built-in card for `details`, as text. */
function renderDetails(details: AsyncResultDetails): string {
	const message = {
		role: "custom",
		customType: "async-result",
		content: "<system-notice>result body</system-notice>",
		display: true,
		timestamp: 0,
		details,
	} as Parameters<typeof AsyncResult>[0]["message"];
	return Bun.stripANSI(printRows(() => AsyncResult({ message, expanded: false, visible: true }), 120).join("\n"));
}

describe("async-result message renderer (#14131)", () => {
	it("lets a registered renderer own the card", () => {
		const rendered = renderCard(() => jsx("text", { spans: [{ t: "EXTENSION CARD" }] }));
		expect(rendered).toContain("EXTENSION CARD");
		expect(rendered).not.toContain(BUILT_IN);
	});

	it("keeps the built-in card when the renderer throws", () => {
		const rendered = renderCard(() => {
			throw new Error("boom");
		});
		expect(rendered).toContain(BUILT_IN);
		expect(rendered).not.toContain("<system-notice>");
	});
});

describe("async-result outcome rows (#339)", () => {
	it("draws completed, failed and cancelled with distinct text, glyph and tone", () => {
		const symbols = currentTheme().symbols;
		const rows = asyncResultRows({
			jobs: [
				{ jobId: "bg_16", type: "bash", status: "completed", durationMs: 1_000 },
				{ jobId: "bg_17", type: "bash", status: "failed", durationMs: 600_000 },
				{ jobId: "bg_18", type: "bash", status: "cancelled", durationMs: 2_000 },
			],
		});
		const heads = rows.map(row => row.parts[0]!);
		expect(heads.map(head => head.text)).toEqual([
			`${symbols.symbol("status.success")} Background job completed`,
			`${symbols.symbol("status.error")} Background job failed`,
			`${symbols.symbol("status.warning")} Background job cancelled`,
		]);
		expect(heads.map(head => head.color)).toEqual(["success", "error", "warning"]);
		expect(rows.map(row => row.native.tone)).toEqual(["success", "error", "warning"]);
	});

	it("never draws a failed or cancelled job as completed", () => {
		const failed = renderDetails({ jobs: [{ jobId: "bg_failed", type: "bash", status: "failed" }] });
		expect(failed).toContain("Background job failed");
		expect(failed).not.toContain("Background job completed");

		const cancelled = renderDetails({ jobs: [{ jobId: "bg_cancelled", type: "bash", status: "cancelled" }] });
		expect(cancelled).toContain("Background job cancelled");
		expect(cancelled).not.toContain("Background job completed");
	});

	it("reads a legacy delivery without a status as completed", () => {
		const details: AsyncResultDetails = { jobId: "bg_legacy", type: "bash", durationMs: 1_000 };
		const row = asyncResultRows(details)[0]!;
		expect(row.parts[0]?.text).toContain("Background job completed");
		expect(row.native.tone).toBe("success");
		expect(renderDetails(details)).toContain("Background job completed");
	});

	it("shows a sanitized single-line intent and a non-zero exit code", () => {
		const details: AsyncResultDetails = {
			jobs: [
				{
					jobId: "bg_failed",
					type: "bash",
					status: "failed",
					exitCode: 1,
					intent: "Checking retry\tflags\u0007\nbefore the run",
				},
			],
		};
		const rendered = renderDetails(details);
		expect(rendered).toContain("Checking retry flags before the run");
		expect(rendered).not.toContain("\t");
		expect(rendered).not.toContain("\u0007");
		expect(rendered).toContain("(exit 1)");
		expect(asyncResultRows(details)[0]?.parts.map(part => part?.text)).toContain(
			"Checking retry flags before the run",
		);
	});

	it("omits a zero exit code", () => {
		const row = asyncResultRows({ jobs: [{ jobId: "bg_ok", type: "bash", status: "completed", exitCode: 0 }] })[0]!;
		expect(row.parts.some(part => part?.text.includes("exit"))).toBe(false);
		expect(row.native.message.some(span => span.t.includes("exit"))).toBe(false);
	});

	it("keeps notes under their job", () => {
		const rows = asyncResultRows({
			jobs: [
				{
					jobId: "bg_failed",
					type: "bash",
					status: "failed",
					meta: {
						minimized: { filter: "head", inputBytes: 2_048, outputBytes: 1_024, artifactId: "art_1" },
					},
				},
				{ jobId: "bg_ok", type: "bash", status: "completed" },
			],
		});
		expect(rows[0]?.parts[0]?.text).toContain("Background job failed");
		expect(rows[1]?.parts[0]?.text).toStartWith("Minimized:");
		expect(rows[2]?.parts[0]?.text).toContain("Background job completed");
	});
});
