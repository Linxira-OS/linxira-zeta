/** @jsxImportSource @linxiraos/pi-tui */
import { afterEach, describe, expect, it } from "bun:test";
import { signal, type UiNode } from "@linxiraos/pi-tui";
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

	it("scrolls a tall rail as one surface with the wheel and shows a scrollbar", () => {
		const lines = Array.from({ length: 20 }, (_, index) => `R${index}`);
		term = createTestTerminal(
			() => ({
				main: <rows lines={["MAIN"]} />,
				side: (
					<col basis={10}>
						<rows lines={lines} />
					</col>
				),
			}),
			{ columns: 30, rows: 6, screen: () => "fullscreen" },
		);
		expect(term.screen()[0]).toContain("R0");
		// The rail's last column carries the track.
		expect(term.screen()[0]).toMatch(/[│┃]$/);
		term.mouse({ row: 2, col: 25, button: "wheel-down", action: "press", mods: [] });
		term.render();
		const rows = term.screen();
		expect(rows[0]).toContain("R3");
		expect(rows[0]!.indexOf("R3")).toBe(20);
		expect(rows[0]).toMatch(/[│┃]$/);
		term.mouse({ row: 2, col: 25, button: "wheel-up", action: "press", mods: [] });
		term.render();
		expect(term.screen()[0]).toContain("R0");
	});

	it("scrolls the rail from the page keys while the pointer is over it, and leaves the transcript alone", () => {
		const lines = Array.from({ length: 20 }, (_, index) => `R${index}`);
		term = createTestTerminal(
			() => ({
				main: <rows lines={["MAIN"]} />,
				side: (
					<col basis={10}>
						<rows lines={lines} />
					</col>
				),
			}),
			{ columns: 30, rows: 6, screen: () => "fullscreen" },
		);
		term.mouse({ row: 2, col: 25, button: "none", action: "move", mods: [] });
		term.press("pageDown");
		term.render();
		expect(term.screen()[0]).toContain("R5");
		term.press("pageUp");
		term.render();
		expect(term.screen()[0]).toContain("R0");
		// A wheel over the transcript keeps its own scroll: the rail does not move.
		term.mouse({ row: 1, col: 2, button: "wheel-down", action: "press", mods: [] });
		term.render();
		expect(term.screen()[0]).toContain("R0");
	});

	it("scrolls the rail from the page keys while focus is inside it", () => {
		let button: UiNode | undefined;
		term = createTestTerminal(
			() => ({
				main: <rows lines={["MAIN"]} />,
				side: (
					<col basis={10}>
						<rows lines={Array.from({ length: 20 }, (_, index) => `R${index}`)} />
						<button
							ref={node => {
								button = node;
							}}
							text="FOCUS"
						/>
					</col>
				),
			}),
			{ columns: 30, rows: 6, screen: () => "fullscreen" },
		);
		expect(button).toBeDefined();
		term.focus(button!);
		term.press("pageDown");
		term.render();
		expect(term.screen()[0]).toContain("R5");
	});

	it("scrolls a tall rail in inline mode too", () => {
		term = createTestTerminal(
			() => ({
				main: <rows lines={["M0", "M1", "M2", "M3", "M4", "M5"]} />,
				side: (
					<col basis={10}>
						<rows lines={Array.from({ length: 20 }, (_, index) => `R${index}`)} />
					</col>
				),
			}),
			{ columns: 30, rows: 6, screen: () => "inline" },
		);
		expect(term.screen()[0]).toContain("R0");
		term.mouse({ row: 2, col: 25, button: "wheel-down", action: "press", mods: [] });
		term.render();
		expect(term.screen()[0]).toContain("R3");
		expect(term.screen()[0]).toMatch(/[│┃]$/);
		expect(term.screen()[5]).toContain("M5");
	});

	it("keeps a short rail on the pane's background without a scroll lane", () => {
		term = createTestTerminal(
			() => ({
				main: <rows lines={["MAIN"]} />,
				side: (
					<col basis={10}>
						<rows lines={["SHORT", "RAIL"]} />
					</col>
				),
			}),
			{ columns: 30, rows: 6 },
		);
		expect(term.screen()[0]!.endsWith("SHORT")).toBe(true);
		expect(term.screen()[0]).not.toMatch(/[│┃]$/);
	});
});
