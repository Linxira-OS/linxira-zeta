/** @jsxImportSource @linxiraos/pi-tui */
import { afterEach, describe, expect, it } from "bun:test";
import { signal } from "@linxiraos/pi-tui";
import { createTestTerminal, type TestTerminal } from "@linxiraos/pi-tui/testing/terminal";

let term: TestTerminal | undefined;

afterEach(() => {
	term?.dispose();
	term = undefined;
});

describe("plain terminal side rail", () => {
	it("renders a fixed right rail beside the main column in inline mode", () => {
		term = createTestTerminal(
			() => ({
				main: <rows lines={["MAIN-ROW", "second"]} />,
				dock: <rows lines={["draft"]} />,
				side: (
					<col basis={12}>
						<rows lines={["RAIL", "RAIL2", "RAIL3", "RAIL4"]} />
					</col>
				),
			}),
			{ columns: 40, rows: 6 },
		);
		const screen = term.screen();
		expect(screen[0]!.indexOf("RAIL")).toBe(28);
		expect(screen[0]).toContain("MAIN-ROW");
		expect(screen[1]).toContain("RAIL2");
		expect(screen.some(row => row.includes("draft"))).toBe(true);
	});

	it("keeps the rail beside the fullscreen transcript window", () => {
		term = createTestTerminal(
			() => ({
				main: <rows lines={["FULL-MAIN"]} />,
				side: (
					<col basis={12}>
						<rows lines={["SIDE"]} />
					</col>
				),
			}),
			{ columns: 40, rows: 5, screen: () => "fullscreen" },
		);
		const rows = term.screen();
		expect(rows[0]!.indexOf("SIDE")).toBe(28);
		expect(rows[0]).toContain("FULL-MAIN");
	});

	it("does not let a centered sheet erase the rail beside the fullscreen session", () => {
		term = createTestTerminal(
			() => ({
				main: <rows lines={["MAIN"]} />,
				side: (
					<col basis={10}>
						<rows lines={Array.from({ length: 8 }, () => "RAIL")} />
					</col>
				),
				layer: () => (
					<overlay size="md">
						<text>Sheet</text>
					</overlay>
				),
			}),
			{ columns: 40, rows: 8, screen: () => "fullscreen" },
		);
		const rows = term.screen();
		// The sheet is centered inside the 30 content columns, so every rail row
		// keeps its glyphs at column 30 even where the sheet overlaps vertically.
		expect(rows.every(row => row.includes("RAIL"))).toBe(true);
	});

	it("routes a click on the rail and updates when the rail empties", () => {
		const show = signal(true);
		const actions: string[] = [];
		term = createTestTerminal(
			() => ({
				main: <rows lines={["MAIN"]} />,
				side: () =>
					show() ? (
						<col basis={10} onAction={act => actions.push(act)}>
							<button text="HIDE" actions={{ click: "side.hide" }} />
						</col>
					) : undefined,
			}),
			{ columns: 30, rows: 4 },
		);
		const row = term.screen()[0]!;
		expect(row.indexOf("[ HIDE ]")).toBe(20);
		const col = row.indexOf("HIDE");
		expect(col).toBe(22);
		term.mouse({ row: 0, col, button: "left", action: "press", mods: [] });
		expect(actions).toEqual(["side.hide"]);
		show.set(false);
		term.render();
		expect(term.screen()[0]).toBe("MAIN");
	});
});
