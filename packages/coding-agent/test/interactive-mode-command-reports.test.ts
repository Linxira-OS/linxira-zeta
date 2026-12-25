import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "bun:test";
import * as path from "node:path";
import { Agent } from "@linxiraos/pi-agent-core";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import { InputController } from "@linxiraos/zeta/modes/controllers/input-controller";
import { InteractiveMode } from "@linxiraos/zeta/modes/interactive-mode";
import { AgentSession } from "@linxiraos/zeta/session/agent-session";
import { AuthStorage } from "@linxiraos/zeta/session/auth-storage";
import { HistoryStorage } from "@linxiraos/zeta/session/history-storage";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { type JSXNode, jsx, type UiNode } from "@linxiraos/pi-tui";
import { staticEnvironment } from "@linxiraos/pi-tui/term/paint";
import { describeTree } from "@linxiraos/pi-tui/testing/corpus";
import { currentTheme } from "@linxiraos/pi-tui/theme/runtime";
import { TempDir } from "@linxiraos/pi-utils";
import { initTheme } from "../src/ui/theme/service";
import { createModeTerminal, type ModeTerminal } from "./helpers/mode-terminal";

/** A plain transcript line. */
function line(text: string): () => JSXNode {
	return () => jsx("text", { text });
}

/** Whether `node` is `root` or inside it. */
function within(root: UiNode, node: UiNode | null): boolean {
	return node !== null && (root === node || root.children().some(child => within(child, node)));
}

/** A node as the native backend describes it. */
interface Described {
	readonly k: string;
	readonly p?: Readonly<Record<string, unknown>>;
	readonly scroll?: unknown;
	readonly c?: readonly Described[];
}

describe("InteractiveMode command reports", () => {
	let authStorage: AuthStorage;
	let mode: InteractiveMode;
	let session: AgentSession;
	let streaming = true;
	let tempDir: TempDir;
	let term: ModeTerminal;

	beforeAll(() => {
		initTheme();
	});

	beforeEach(async () => {
		resetSettingsForTest();
		tempDir = TempDir.createSync("@pi-command-reports-");
		await Settings.init({ inMemory: true, cwd: tempDir.path() });
		authStorage = await AuthStorage.create(path.join(tempDir.path(), "testauth.db"));
		const modelRegistry = new ModelRegistry(authStorage);
		const model = modelRegistry.find("anthropic", "claude-sonnet-4-5");
		if (!model) throw new Error("Expected claude-sonnet-4-5 test model");
		session = new AgentSession({
			agent: new Agent({ initialState: { model, systemPrompt: ["Test"], tools: [], messages: [] } }),
			sessionManager: SessionManager.create(tempDir.path(), tempDir.path()),
			settings: Settings.isolated(),
			modelRegistry,
		});
		streaming = true;
		Object.defineProperty(session, "isStreaming", { configurable: true, get: () => streaming });
		// Reports and sheets run on the shell: keys reach them through the terminal.
		term = createModeTerminal({ columns: 100, rows: 40 });
		await term.start();
		mode = new InteractiveMode(session, "test", undefined, undefined, undefined, undefined, term.frame);
		mode.isInitialized = true;
	});

	afterEach(async () => {
		mode?.stop();
		await mode?.shell.stop();
		term?.dispose();
		HistoryStorage.close();
		vi.restoreAllMocks();
		await session?.dispose();
		authStorage?.close();
		tempDir?.removeSync();
		resetSettingsForTest();
	});

	/** Natively, reports open as sheets (Tern). */
	const goNative = () => vi.spyOn(mode.shell, "native").mockReturnValue(true);
	const report = () => mode.shell.dock.slot("report");

	it("docks a short report above the editor without touching the streaming transcript; Esc removes it", async () => {
		const streamedReply = mode.present(line("agent is streaming"), { live: true });
		mode.shell.focus(mode.composer.field);
		new InputController(mode).setupKeyHandlers();
		const abort = vi.spyOn(session, "abort");

		mode.handleToolsCommand();

		expect(mode.shell.transcript.blocks()).toEqual([streamedReply]);
		await term.waitFor(screen => screen.some(row => row.includes("Available Tools")));
		// The editor keeps focus: typing still goes to the prompt.
		expect(mode.shell.focused()).toBe(mode.composer.field);

		// The editor's Esc closes the report before it would interrupt the streaming turn.
		term.press("escape");
		await term.waitFor(() => !report().occupied());
		expect(abort).not.toHaveBeenCalled();
		expect(mode.shell.transcript.blocks()).toEqual([streamedReply]);
	});

	it("natively opens reports as focused sheets like /usage whose long bodies scroll; Esc closes them", async () => {
		goNative();
		streaming = false;
		const sheet = () => mode.shell.overlays.top();
		const describe = (): Described | undefined => {
			const node = sheet()?.node;
			return node ? (describeTree(node, staticEnvironment(currentTheme())) as Described) : undefined;
		};
		const find = (root: Described | undefined, test: (node: Described) => boolean): Described | undefined => {
			if (!root) return undefined;
			if (test(root)) return root;
			for (const child of root.c ?? []) {
				const found = find(child, test);
				if (found) return found;
			}
			return undefined;
		};

		mode.handleToolsCommand();
		expect(describe()).toMatchObject({ k: "overlay", p: { size: "lg", modal: true } });
		expect(within(sheet()!.node, mode.shell.focused())).toBe(true);
		expect(mode.shell.transcript.blocks()).toHaveLength(0);
		expect(report().occupied()).toBe(false);

		// A second report replaces the first sheet instead of stacking.
		const first = sheet();
		await mode.handleChangelogCommand("full");
		expect(first?.closed).toBe(true);
		expect(mode.shell.overlays.nodes()).toHaveLength(1);
		// The sheet body is the terminal's scroller; Page Down reaches it as a scroll request.
		const bodyScroll = () => find(describe(), node => node.scroll !== undefined)?.scroll;
		expect(bodyScroll()).toBeUndefined();
		term.press("pagedown");
		await term.settle();
		expect(bodyScroll()).toEqual({ by: "page-down", n: 1 });
		term.press("pagedown");
		await term.settle();
		expect(bodyScroll()).toEqual({ by: "page-down", n: 2 });

		term.press("escape");
		await term.waitFor(() => !mode.shell.overlays.open());
		expect(mode.shell.focused()).toBe(mode.composer.field);
	});

	it("renders the Session history tabs in ANSI and cycles Sessions, Tree, Context, Trajectory and Rewind", async () => {
		mode.handleContextCommand();
		await term.waitFor(screen => screen.some(row => row.includes("Context")));
		const findTabs = (): Described | undefined => {
			const node = mode.shell.overlays.top()?.node;
			if (!node) return undefined;
			const root = describeTree(node, staticEnvironment(currentTheme())) as Described;
			const visit = (current: Described | undefined): Described | undefined => {
				if (!current) return undefined;
				if (current.k === "tabs") return current;
				for (const child of current.c ?? []) {
					const found = visit(child);
					if (found) return found;
				}
				return undefined;
			};
			return visit(root);
		};

		expect(findTabs()?.p).toMatchObject({ role: "zeta.inspect.tabs", active: "context" });
		term.press("tab");
		await term.waitFor(() => findTabs()?.p?.active === "trajectory");
		term.press("tab");
		await term.waitFor(() => findTabs()?.p?.active === "rewind");
		term.press("tab");
		await term.waitFor(() => findTabs()?.p?.active === "sessions");
		term.press("tab");
		await term.waitFor(() => findTabs()?.p?.active === "tree");
		term.press("tab");
		await term.waitFor(() => findTabs()?.p?.active === "context");

		mode.resetTranscript();
		expect(mode.shell.overlays.open()).toBe(false);
	});

	it("closes an open native report sheet when the transcript is reset for another session", () => {
		goNative();
		streaming = false;
		mode.handleContextCommand();
		expect(mode.shell.overlays.open()).toBe(true);

		mode.resetTranscript();

		expect(mode.shell.overlays.open()).toBe(false);
		expect(mode.shell.focused()).toBe(mode.composer.field);
	});
});
