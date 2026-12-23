import { afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import * as path from "node:path";
import { Agent } from "@linxiraos/pi-agent-core";
import { KeybindingsManager } from "@linxiraos/zeta/config/keybindings/keybindings";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import { CommandController } from "@linxiraos/zeta/modes/controllers/command-controller";
import { reportTextView } from "../../../src/modes/controllers/command-views";
import type { InteractiveModeContext } from "@linxiraos/zeta/modes/types";
import { AgentSession } from "@linxiraos/zeta/session/agent-session";
import { AuthStorage } from "@linxiraos/zeta/session/auth-storage";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { jsx, signal, type TextEdit } from "@linxiraos/pi-tui";
import { currentTheme } from "@linxiraos/pi-tui/theme/runtime";
import { TempDir } from "@linxiraos/pi-utils";
import type { TspTableProps } from "@linxiraos/pi-wire";
import { initTheme } from "../../../src/ui/theme/service";
import { pressKey } from "../../helpers/mode-terminal";
import { nativeShell } from "../../helpers/native-shell";

describe("command reports in Tern", () => {
	beforeAll(() => {
		initTheme();
	});

	/** A Tern shell whose composer editor holds the keys, as while a command is typed. */
	async function tern() {
		const ui = await nativeShell();
		const draft = signal("");
		ui.shell.dock.slot("composer").set(() =>
			jsx("editor", {
				text: draft,
				cursor: () => draft().length,
				onEdit: (edit: TextEdit) => draft.set(draft().slice(0, edit.from) + edit.text + draft().slice(edit.to)),
			}),
		);
		ui.send({ ev: "focus", sf: ui.sf, id: ui.node("editor").id });
		return {
			ui,
			/** The composer's text. */
			draft,
			controller(session: object = {}, overrides: Record<string, unknown> = {}): CommandController {
				return new CommandController({
					shell: ui.shell,
					keybindings: KeybindingsManager.inMemory(),
					commandReportRows: () => undefined,
					session,
					showWarning: () => {},
					...overrides,
				} as unknown as InteractiveModeContext);
			},
			/** The sheet in the layer and the column it wraps. */
			sheet() {
				const overlay = ui.node("overlay");
				expect(overlay.parent).toBe("layer");
				expect(overlay.c).toHaveLength(1);
				return { overlay, content: ui.get(overlay.c[0]!) };
			},
			[Symbol.asyncDispose]: () => ui[Symbol.asyncDispose](),
		};
	}

	it("mounts /tools as the report sheet titled by the report, and Close returns the keys to the composer", async () => {
		await using app = await tern();
		const { ui, draft } = app;
		app.controller({
			agent: { state: { tools: [{ name: "read", description: "Reads a file" }] } },
			getToolCommandEntries: () => [],
		}).handleToolsCommand();

		const { overlay, content } = app.sheet();
		expect(overlay.p).toEqual({
			role: "zeta.overlay.report",
			head: "Available Tools",
			anchor: "center",
			size: "lg",
			modal: true,
		});
		// The sheet is the frame: the panel inside carries no role of its own.
		expect(content.p).toEqual({ gap: "md" });
		const body = ui.node("col", "body");
		expect(body.parent).toBe(content.id);
		expect(body.p.role).toBe("zeta.report.body");
		const markdown = ui.get(body.c[0]!);
		expect(markdown.k).toBe("md");
		expect(String(markdown.p.text)).toContain("| `read` | Reads a file |");
		expect(ui.node("row", "actions").parent).toBe(content.id);

		ui.click("button", "close");
		expect(ui.shell.overlays.open()).toBe(false);
		ui.type("next");
		expect(draft()).toBe("next");
	});

	it("sends a styled text report as wrapped text whose spans carry theme colors, and Escape closes it", async () => {
		await using app = await tern();
		const { ui, draft } = app;
		const text = `Manage servers.\n\n${currentTheme().fg("accent", "Commands:")}\n  /mcp list`;
		app.controller().showCommandReport({ title: "MCP Server Management", body: () => reportTextView(text) });

		const { overlay } = app.sheet();
		expect(overlay.p).toMatchObject({ role: "zeta.overlay.report", head: "MCP Server Management" });
		const report = ui.get(ui.node("col", "body").c[0]!);
		expect(report.k).toBe("text");
		expect(report.p).toEqual({
			wrap: "word",
			spans: [{ t: "Manage servers.\n\n" }, { t: "Commands:", s: "accent" }, { t: "\n  /mcp list" }],
		});

		pressKey(ui.shell, "escape");
		expect(ui.shell.overlays.open()).toBe(false);
		ui.type("next");
		expect(draft()).toBe("next");
	});

	it("sends the /changelog markdown without the escapes of its closing hint", async () => {
		await using app = await tern();
		const { ui } = app;
		await app.controller().handleChangelogCommand("last");

		expect(app.sheet().overlay.p).toMatchObject({ role: "zeta.overlay.report", head: "Last Release" });
		const markdown = String(ui.get(ui.node("col", "body").c[0]!).p.text);
		expect(markdown).not.toContain("\x1b");
		expect(markdown.endsWith("Use /changelog full to view the complete changelog.")).toBe(true);
	});

	it("mounts /hotkeys as the keyboard-shortcuts sheet of grouped keycap tables, closed by Close or Escape", async () => {
		await using app = await tern();
		const { ui, draft } = app;
		const command = app.controller();
		command.handleHotkeysCommand();

		const { overlay, content } = app.sheet();
		// The peer is a narrow pane (under 100 columns): a centered sheet this tall fills it.
		expect(overlay.p).toEqual({
			role: "zeta.overlay.hotkeys",
			head: "Keyboard Shortcuts",
			anchor: "center",
			size: "full",
			modal: true,
		});
		expect(content.p).toEqual({ gap: "lg" });
		const groups = content.c.map(id => ui.get(id));
		expect(groups.map(group => [group.k, group.p.head ?? group.p.role])).toEqual([
			["section", "Navigation"],
			["section", "Editing"],
			["section", "Other"],
			["row", "zeta.actions"],
		]);
		const navigation = ui.get(groups[0]!.c[0]!);
		expect(navigation.k).toBe("table");
		expect(navigation.p).toMatchObject({
			role: "zeta.hotkeys.table",
			cols: [
				{ id: "keys", head: "Key" },
				{ id: "action", head: "Action", grow: 1 },
			],
		});
		const rows = navigation.p.rows as TspTableProps["rows"];
		// Key ids travel as `key` spans (Tern draws the keycaps); prose and code keep their own tokens.
		expect(rows[1]).toEqual({
			id: "1",
			cells: {
				keys: [
					{ t: "alt+left", s: "key" },
					{ t: " ", s: "dim" },
					{ t: "alt+right", s: "key" },
				],
				action: [{ t: "Move by word" }],
			},
		});
		const other = (ui.get(groups[2]!.c[0]!).p.rows as TspTableProps["rows"]).map(row => row.cells);
		expect(other).toContainEqual({
			keys: [{ t: "!!", s: "code" }],
			action: [{ t: "Run bash command (excluded from context)" }],
		});
		expect(other.find(cells => JSON.stringify(cells.action).includes("GitHub issue/PR reference"))?.action).toEqual([
			{ t: "GitHub issue/PR reference (e.g. " },
			{ t: "#3164", s: "code" },
			{ t: " → " },
			{ t: "pr://", s: "code" },
			{ t: "/" },
			{ t: "issue://", s: "code" },
			{ t: ")" },
		]);

		ui.click("button", "close");
		expect(ui.shell.overlays.open()).toBe(false);
		command.handleHotkeysCommand();
		expect(ui.node("overlay").p.role).toBe("zeta.overlay.hotkeys");
		pressKey(ui.shell, "escape");
		expect(ui.shell.overlays.open()).toBe(false);
		ui.type("next");
		expect(draft()).toBe("next");
	});

	describe("/context", () => {
		let authStorage: AuthStorage;
		let session: AgentSession;
		let tempDir: TempDir;

		beforeEach(async () => {
			resetSettingsForTest();
			tempDir = TempDir.createSync("@pi-context-native-");
			await Settings.init({ inMemory: true, cwd: tempDir.path() });
			authStorage = await AuthStorage.create(path.join(tempDir.path(), "testauth.db"));
			const modelRegistry = new ModelRegistry(authStorage);
			const model = modelRegistry.find("anthropic", "claude-sonnet-4-5");
			if (!model) throw new Error("Expected claude-sonnet-4-5 test model");
			session = new AgentSession({
				agent: new Agent({
					getApiKey: () => "test-key",
					initialState: { model, systemPrompt: ["one system block"], tools: [] },
				}),
				sessionManager: SessionManager.inMemory(tempDir.path()),
				settings: Settings.isolated({ "compaction.enabled": false, "todo.enabled": false }),
				modelRegistry,
				autoTitle: false,
			});
		});

		afterEach(async () => {
			await session?.dispose();
			authStorage?.close();
			tempDir?.removeSync();
			resetSettingsForTest();
		});

		it("opens the Inspect page on Context, and Escape steps back out to the composer", async () => {
			await using app = await tern();
			const { ui, draft } = app;
			app.controller(session).handleContextCommand();

			const page = ui.surface("screen")!;
			expect(page.role).toBe("zeta.inspect");
			const tabs = ui.node("tabs", "tabs");
			expect(tabs.p).toMatchObject({ role: "zeta.inspect.tabs", active: "context" });
			expect(ui.shell.overlays.open()).toBe(true);

			// The system prompt holds one block: activating it opens that entry in the same page.
			const categories = ui.node("list", "categories");
			ui.send({ ev: "activate", sf: ui.sf, id: categories.id, item: ui.node("item", "system-prompt").id });
			expect(ui.surface("screen")!.role).toBe("zeta.inspect");
			expect(ui.node("tabs", "tabs").p.active).toBe("context");
			expect(ui.node("col", "entry-system-prompt%2F0")).toBeDefined();

			pressKey(ui.shell, "escape");
			expect(ui.node("list", "categories")).toBeDefined();
			pressKey(ui.shell, "escape");
			expect(ui.shell.overlays.open()).toBe(false);
			ui.type("next");
			expect(draft()).toBe("next");
		});

		it("scopes Context and Trajectory to the focused view and keeps Rewind main-only", async () => {
			await using app = await tern();
			const { ui } = app;
			const focused = new AgentSession({
				agent: new Agent({
					getApiKey: () => "test-key",
					initialState: {
						model: session.model!,
						systemPrompt: ["focused system unique"],
						tools: [],
						messages: [{ role: "user", content: "focused prompt unique", timestamp: 1 }],
					},
				}),
				sessionManager: SessionManager.inMemory(tempDir.path()),
				settings: Settings.isolated({ "compaction.enabled": false, "todo.enabled": false }),
				modelRegistry: new ModelRegistry(authStorage),
				autoTitle: false,
			});
			try {
				focused.sessionManager.appendMessage({ role: "user", content: "focused prompt unique", timestamp: 1 });
				focused.sessionManager.appendMessage({
					role: "assistant",
					content: [{ type: "text", text: "focused reply" }],
					api: "anthropic-messages",
					provider: "anthropic",
					model: "claude-sonnet-4-5",
					stopReason: "stop",
					usage: {
						input: 3,
						output: 2,
						cacheRead: 0,
						cacheWrite: 0,
						totalTokens: 5,
						cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
					},
					timestamp: 2,
				});
				const warnings: string[] = [];
				const controller = app.controller(session, {
					focusedAgentId: "worker-1",
					viewSession: focused,
					showWarning: (message: string) => warnings.push(message),
				});
				controller.handleContextCommand();

				const page = ui.surface("screen")!;
				expect(page.role).toBe("zeta.inspect");
				let tabs = ui.node("tabs", "tabs");
				expect(tabs.p.active).toBe("context");
				expect(JSON.stringify(tabs.p.items)).toContain('"s":"muted"');
				const categories = ui.node("list", "categories");
				ui.send({ ev: "activate", sf: ui.sf, id: categories.id, item: ui.node("item", "system-prompt").id });
				let tree = JSON.stringify(ui.tree(page.id));
				expect(tree).toContain("focused system unique");
				expect(tree).not.toContain("one system block");

				// Tab cycles Context <-> Trajectory and skips the muted Rewind tab.
				ui.type("\t");
				tabs = ui.node("tabs", "tabs");
				expect(tabs.p.active).toBe("trajectory");
				tree = JSON.stringify(ui.tree(ui.surface("screen")!.id));
				expect(tree).toContain("focused prompt unique");
				ui.type("\t");
				expect(ui.node("tabs", "tabs").p.active).toBe("context");
				ui.send({ ev: "select", sf: ui.sf, id: ui.node("tabs", "tabs").id, item: "rewind" });
				expect(ui.node("tabs", "tabs").p.active).toBe("context");

				// Direct rewind entry from a focused view warns and keeps the current page.
				controller.openInspect("rewind");
				expect(warnings).toEqual([expect.stringContaining("main session only")]);
				expect(ui.surface("screen")!.role).toBe("zeta.inspect");
			} finally {
				await focused.dispose();
			}
		});
	});
});
