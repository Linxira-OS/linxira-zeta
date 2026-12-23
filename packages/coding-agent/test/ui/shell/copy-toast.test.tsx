/** @jsxImportSource @linxiraos/pi-tui */
import { afterEach, describe, expect, it } from "bun:test";
import { createModeTerminal, type ModeTerminal } from "../../helpers/mode-terminal";

let term: ModeTerminal | undefined;

afterEach(async () => {
	if (term) {
		await term.frame.shell.stop().catch(() => undefined);
		term.dispose();
		term = undefined;
	}
});

describe("fullscreen transcript right-click copy", () => {
	it("shows a transient copied toast only when a selection exists", async () => {
		term = createModeTerminal({ columns: 80, rows: 16 });
		term.frame.screen.set("fullscreen");
		term.frame.copyOnSelect.set(false);
		term.frame.shell.transcript.append(() => <text>copy this text</text>);
		await term.start();
		await term.waitFor(rows => rows.some(row => row.includes("copy this text")));
		const rowIndex = term.screen().findIndex(row => row.includes("copy this text"));
		const col = term.screen()[rowIndex]!.indexOf("copy this text");

		term.mouse({ x: col + 2, y: rowIndex, button: "right" });
		await term.settle();
		expect(term.screen().some(row => row.includes("Copied to clipboard"))).toBe(false);

		term.mouse({ x: col, y: rowIndex });
		term.mouse({ x: col + 4, y: rowIndex, action: "move", button: "left" });
		term.mouse({ x: col + 4, y: rowIndex, action: "release", button: "left" });
		await term.settle();
		expect(term.screen().some(row => row.includes("Copied to clipboard"))).toBe(false);

		term.mouse({ x: col + 2, y: rowIndex, button: "right" });
		await term.waitFor(rows => rows.some(row => row.includes("Copied to clipboard")));
	});
});
