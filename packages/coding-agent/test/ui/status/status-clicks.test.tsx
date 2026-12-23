/** @jsxImportSource @linxiraos/pi-tui */
import { afterEach, describe, expect, test } from "bun:test";
import { createRoot, signal } from "@linxiraos/pi-tui";
import { paintNode, staticEnvironment } from "@linxiraos/pi-tui/term/paint";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";
import { ensureTheme } from "../../../src/ui/theme/service";
import type { ComposerBarAction, ComposerBarRoutes } from "../../../src/ui/status/composer-facts";
import { createStatusLine } from "../../../src/ui/status/status-line";
import type { StatusFacts } from "../../../src/ui/status/facts";
import type { StatusLineSettings } from "../../../src/modes/view-model/status-line/types";
import { Settings, resetSettingsForTest } from "../../../src/config/settings";
import { createModeTerminal, type ModeTerminal } from "../../helpers/mode-terminal";
import { corpusStatusFacts } from "./fixture";

const actions: ComposerBarRoutes = {
	"status.model": () => {},
	"status.context": () => {},
	"status.git": () => {},
	"status.cost": () => {},
	"status.usage": () => {},
	"status.cache": () => {},
	"status.path": () => {},
	"status.tree": () => {},
	"thinking.cycle": () => {},
	"thinking.set": () => {},
	"dictation.toggle": () => {},
};

const ACTIONS: Partial<Record<string, ComposerBarAction>> = {
	model: "status.model",
	path: "status.path",
	git: "status.git",
	cost: "status.cost",
	context_pct: "status.context",
};

function facts(): StatusFacts {
	return {
		...corpusStatusFacts(),
		model: { id: "model-x", name: "Test Model", provider: "test", thinking: true, contextWindow: 200_000 },
		cwd: "/work/repo",
		home: "/home/me",
		git: { branch: "main", status: { staged: 1, unstaged: 2, untracked: 1 }, pr: null },
	};
}

describe("clickable status segments in the plain TUI", () => {
	afterEach(() => {
		resetSettingsForTest();
	});

	test("top attachment advertises segment hits, the context gauge, and hover highlighting", () => {
		ensureTheme();
		const env = staticEnvironment(loadThemeSync("dark"));
		createRoot(dispose => {
			const line = createStatusLine({
				settings: signal({
					preset: "custom",
					leftSegments: ["model", "path", "git", "context_pct"],
					rightSegments: [],
				} satisfies StatusLineSettings),
				facts: signal(facts()),
				placement: signal({ bar: "none", gap: false, autocomplete: false }),
				click: segment => {
					const action = ACTIONS[segment];
					return action ? { click: action } : undefined;
				},
				onAction: () => {},
			});
			const top = line.preview("top-band");
			const painted = paintNode(env, top, 100);
			const hits = painted.hits ?? [];
			const byAct = new Map(hits.flatMap(hit => (hit.act ? [[hit.act, hit] as const] : [])));
			expect(byAct.get("status.model")).toBeDefined();
			expect(byAct.get("status.path")).toBeDefined();
			expect(byAct.get("status.git")).toBeDefined();
			expect(byAct.get("status.context")).toBeDefined();
			const model = byAct.get("status.model")!;
			expect(model.width).toBeGreaterThan(0);
			// Hovering the model hit changes the painted row (selectedBg fill).
			env.setHover({ node: model.node, act: "status.model" });
			const hovered = paintNode(env, top, 100).rows[0] ?? "";
			expect(hovered).toContain("\x1b[48;");
			env.setHover(null);
			dispose();
		});
	});

	test("composer band routes model/path/git clicks in normal conversation", async () => {
		await Settings.init({
			inMemory: true,
			overrides: { "startup.quiet": true, "composer.shape": "band", "tui.mouse": true },
		});
		let term: ModeTerminal | undefined;
		try {
			term = createModeTerminal({
				columns: 120,
				rows: 24,
				settings: Settings.isolated({ "startup.quiet": true, "composer.shape": "band", "tui.mouse": true }),
			});
			const seen: string[] = [];
			const routed: ComposerBarRoutes = {
				"status.model": () => void seen.push("status.model"),
				"status.context": () => void seen.push("status.context"),
				"status.git": () => void seen.push("status.git"),
				"status.cost": () => void seen.push("status.cost"),
				"status.usage": () => void seen.push("status.usage"),
				"status.cache": () => void seen.push("status.cache"),
				"status.path": () => void seen.push("status.path"),
				"status.tree": () => void seen.push("status.tree"),
				"thinking.cycle": () => void seen.push("thinking.cycle"),
				"thinking.set": () => void seen.push("thinking.set"),
				"dictation.toggle": () => void seen.push("dictation.toggle"),
			};
			term.frame.setStatusLine(
				{
					settings: signal({
						preset: "custom",
						leftSegments: ["model", "path", "git"],
						rightSegments: [],
					} satisfies StatusLineSettings),
					facts: signal(facts()),
				},
				{ actions: routed },
			);
			await term.start();
			term.frame.shell.setInlineMouse("any");
			await term.settle();
			const rows = term.screen();
			const row = rows.findIndex(line => line.includes("Test Model"));
			expect(row).toBeGreaterThanOrEqual(0);
			const modelCol = rows[row]!.indexOf("Test Model") + 2;
			term.mouse({ x: modelCol, y: row });
			await term.waitFor(() => seen.includes("status.model"));
			const gitCol = rows[row]!.indexOf("main");
			expect(gitCol).toBeGreaterThan(0);
			term.mouse({ x: gitCol, y: row });
			await term.waitFor(() => seen.includes("status.git"));
		} finally {
			await term?.frame.shell.stop();
			term?.dispose();
		}
	});
});
