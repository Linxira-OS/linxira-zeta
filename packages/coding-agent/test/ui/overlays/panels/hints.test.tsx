/** @jsxImportSource @linxiraos/pi-tui */
/** Shared hint strips: actionable hints click like their keys; informational hints stay inert. */
import { describe, expect, it } from "bun:test";
import { visibleWidth } from "@linxiraos/pi-tui/text/width";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";
import { createTestTerminal } from "@linxiraos/pi-tui/testing/terminal";
import { Hints, KeycapHints, type KeyHint, type KeycapHint } from "../../../../src/ui/overlays/panels/common";
import { nativeShell } from "../../../helpers/native-shell";

const DARK = loadThemeSync("dark");

const HINT_LIST: readonly KeyHint[] = [
	{ keys: ["r"], label: "refresh", act: "refresh" },
	{ keys: ["i"], label: "info" },
];

const KEYCAP_LIST: readonly KeycapHint[] = [
	{ keys: [["ctrl", "r"]], label: "reload", act: "reload" },
	{ keys: [["?"]], label: "help" },
];

function view(acts: string[]) {
	return (
		<col
			key="hints-root"
			gap="sm"
			onKey={key => {
				if (key.id === "r") {
					acts.push("refresh");
					return true;
				}
				return false;
			}}
			onAction={act => acts.push(act)}
		>
			<row key="outside" actions={{ click: "outside" }}>
				<text text="outside control" />
			</row>
			<Hints nodeKey="hints" hints={HINT_LIST} />
			<KeycapHints nodeKey="keycaps" hints={() => KEYCAP_LIST} />
		</col>
	);
}

function clickText(term: ReturnType<typeof createTestTerminal>, label: string): void {
	term.render();
	const rows = term.screen();
	const row = rows.findIndex(line => line.includes(label));
	if (row < 0) throw new Error(`No row contains ${JSON.stringify(label)}:\n${rows.join("\n")}`);
	const at = rows[row]!.indexOf(label);
	const col = visibleWidth(rows[row]!.slice(0, at));
	term.mouse({ row, col, button: "left", action: "press", mods: [] });
	term.render();
}

describe("shared overlay hints", () => {
	it("clicks actionable Hints and KeycapHints like their keys and keeps informational hints inert", () => {
		const acts: string[] = [];
		const term = createTestTerminal(() => ({ layer: view(acts) }), { columns: 80, rows: 12, theme: DARK });
		try {
			term.focus(term.surface.layer()[0]!);
			term.render();
			term.press("r");
			expect(acts).toEqual(["refresh"]);
			clickText(term, "refresh");
			expect(acts).toEqual(["refresh", "refresh"]);
			clickText(term, "reload");
			expect(acts).toEqual(["refresh", "refresh", "reload"]);
			clickText(term, "info");
			clickText(term, "help");
			expect(acts).toEqual(["refresh", "refresh", "reload"]);
			clickText(term, "outside control");
			expect(acts).toEqual(["refresh", "refresh", "reload", "outside"]);
		} finally {
			term.dispose();
		}
	});

	it("exposes actions only on actionable hint rows in Tern", async () => {
		const acts: string[] = [];
		await using ui = await nativeShell();
		ui.shell.dock.slot("ask").set(() => view(acts));
		const hints = ui.node("row", "hints");
		const hintRows = ui.children(hints);
		expect(hintRows.map(row => row.p.actions)).toEqual([{ click: "refresh" }, undefined]);
		const keycaps = ui.node("row", "keycaps");
		const keycapRows = ui.children(keycaps);
		expect(keycapRows.map(row => row.p.actions)).toEqual([{ click: "reload" }, undefined]);
		ui.send({ ev: "action", sf: ui.sf, id: hintRows[0]!.id, act: "refresh" });
		expect(acts).toEqual(["refresh"]);
	});
});
