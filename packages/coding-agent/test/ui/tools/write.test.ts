import { expect, test } from "bun:test";
import { staticEnvironment } from "@linxiraos/pi-tui/term/paint";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";
import "../../../src/ui/styles/tools/write";
import type { ToolPresenter } from "../../../src/ui/tools/contract";
import { type WriteArgs, type WriteDetails, writePresenter } from "../../../src/ui/tools/write";
import { ToolCall } from "../../../src/ui/transcript/tool-block";
import { plainToolRows, type ToolScreen, toolScreenSuite } from "./screens";

// The screen capture fed the call a spinner frame until "spinner stopped", even after
// the args completed; the transcript spins the head only while args stream.
const capturePresenter: ToolPresenter<WriteArgs, WriteDetails> = {
	...writePresenter,
	call(args, state) {
		const view = writePresenter.call!(args, state);
		return view?.term?.call ? { ...view, term: { ...view.term, spinning: true } } : view;
	},
};

export const writeScreen: ToolScreen = {
	dir: "tools/write",
	name: "write",
	presenter: capturePresenter,
};

toolScreenSuite(writeScreen);

test("IRC writes paint the preset's direction arrow, receipt badge and error separator", () => {
	const env = staticEnvironment(loadThemeSync("dark", { symbolPreset: "nerd" }));
	const call = new ToolCall({
		id: "irc-1",
		name: "write",
		presenter: writePresenter,
		args: { path: "agent://Reviewer", content: "Take a look" },
	});
	call.setExecutionStarted();
	call.updateResult(
		{
			content: [],
			details: {
				message: { to: "Reviewer", receipts: [{ to: "Reviewer", outcome: "failed", error: "not running" }] },
			},
		},
		false,
	);
	const rows = plainToolRows(call, env);
	expect(rows.some(row => row.includes("IRC  Reviewer"))).toBe(true);
	expect(rows.some(row => row.includes("└─ Reviewer ⟨failed⟩ – not running"))).toBe(true);
	// Outgoing IRC messages draw as a small window, matching incoming IRC cards.
	const boxed = rows.filter(row => row.length > 0);
	expect(boxed[0]).toMatch(/^╭─/);
	expect(boxed.at(-1)).toMatch(/^╰─/);
});

test("outgoing IRC writes stay visible when tool activity is hidden", () => {
	const env = staticEnvironment(loadThemeSync("dark"));
	const call = new ToolCall({
		id: "irc-hidden",
		name: "write",
		presenter: writePresenter,
		args: { path: "agent://Reviewer", content: "Still visible" },
	});
	call.setExecutionStarted();
	call.updateResult(
		{ content: [], details: { message: { to: "Reviewer", receipts: [{ to: "Reviewer", outcome: "delivered" }] } } },
		false,
	);
	call.setActivityVisible(false);
	call.setPresentation("concise");
	const rows = plainToolRows(call, env);
	expect(rows.some(row => row.includes("IRC ➤ Reviewer"))).toBe(true);
	expect(rows.some(row => row.includes("Still visible"))).toBe(true);
	const boxed = rows.filter(row => row.length > 0);
	expect(boxed[0]).toMatch(/^╭─/);
	expect(boxed.at(-1)).toMatch(/^╰─/);
});

test("default-preset broadcasts run the quote rail into the receipt branches", () => {
	const env = staticEnvironment(loadThemeSync("dark"));
	const call = new ToolCall({
		id: "irc-all",
		name: "write",
		presenter: writePresenter,
		args: { path: "agent://all", content: "Toolchain bug\nKeep proofs admitted" },
	});
	call.setExecutionStarted();
	const receipts = Array.from({ length: 9 }, (_, index) => ({ to: `Fixer${index}`, outcome: "injected" }));
	call.updateResult({ content: [], details: { message: { to: "all", receipts } } }, false);
	const rows = plainToolRows(call, env);
	const row = (text: string): string => rows.find(line => line.includes(text)) ?? "";

	const spine = row("Fixer0").indexOf("├─");
	expect(spine).not.toBe(-1);
	expect(row("Toolchain bug")[spine]).toBe("│");
	expect(row("Keep proofs admitted")[spine]).toBe("│");
	expect(row("1 more recipients").indexOf("└─")).toBe(spine);
	const boxed = rows.filter(line => line.length > 0);
	expect(boxed[0]).toMatch(/^╭─/);
	expect(boxed.at(-1)).toMatch(/^╰─/);
});

test("default-preset messages without receipt branches keep the quote border", () => {
	const env = staticEnvironment(loadThemeSync("dark"));
	const call = new ToolCall({
		id: "irc-one",
		name: "write",
		presenter: writePresenter,
		args: { path: "agent://Reviewer", content: "Take a look" },
	});
	call.setExecutionStarted();
	call.updateResult(
		{ content: [], details: { message: { to: "Reviewer", receipts: [{ to: "Reviewer", outcome: "injected" }] } } },
		false,
	);
	const rows = plainToolRows(call, env);
	expect(rows.some(row => row.includes("▏ Take a look"))).toBe(true);
	const boxed = rows.filter(row => row.length > 0);
	expect(boxed[0]).toMatch(/^╭─/);
	expect(boxed.at(-1)).toMatch(/^╰─/);
});
