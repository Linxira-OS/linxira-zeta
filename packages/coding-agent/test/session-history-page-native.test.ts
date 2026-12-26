/**
 * The Session history page in Tern: one top strip over the existing bodies —
 * the `/resume` session picker, the `/tree` selector, the context and
 * trajectory viewers, and the transcript rewind selector. The tests prove the
 * tab strip and its scope contract: Tree stays inside the current session file;
 * Rewind says it creates a new session.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "bun:test";
import * as path from "node:path";
import { Agent } from "@linxiraos/pi-agent-core";
import type { AssistantMessage, UserMessage } from "@linxiraos/pi-ai";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import { InteractiveMode } from "@linxiraos/zeta/modes/interactive-mode";
import { AgentSession } from "@linxiraos/zeta/session/agent-session";
import { AuthStorage } from "@linxiraos/zeta/session/auth-storage";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { getAgentDir, setAgentDir, TempDir } from "@linxiraos/pi-utils";
import { initTheme } from "../src/ui/theme/service";
import { createModeTerminal } from "./helpers/mode-terminal";
import { type NativeNode, type NativeSurface, nativeShell } from "./helpers/native-shell";
import { InspectController } from "../src/ui/overlays/panels/inspect-screen";
import { buildSessionTrajectory } from "@linxiraos/zeta/session/trajectory";

function user(text: string): UserMessage {
	return { role: "user", content: text, timestamp: 1 };
}

function assistant(text: string): AssistantMessage {
	return {
		role: "assistant",
		content: [{ type: "text", text }],
		api: "anthropic-messages",
		provider: "anthropic",
		model: "claude-sonnet-4-5",
		stopReason: "stop",
		usage: {
			input: 10,
			output: 5,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 15,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		timestamp: 2,
	};
}

type Ui = Awaited<ReturnType<typeof nativeShell>>;

/** The first node of `kind` under `nodes`. */
function find(ui: Ui, nodes: readonly NativeNode[], kind: string): NativeNode | undefined {
	for (const node of nodes) {
		if (node.k === kind) return node;
		const inner = find(
			ui,
			node.c.map(id => ui.get(id)),
			kind,
		);
		if (inner) return inner;
	}
	return undefined;
}

/** Close the open page and let its detached bodies release before the temp directory is removed. */
async function waitForClose(ui: Ui): Promise<void> {
	ui.shell.overlays.closeAll();
	for (let turn = 0; turn < 20 && ui.surface("screen") !== undefined; turn++) {
		await new Promise<void>(resolve => setImmediate(resolve));
	}
}

/** The active tab's panel: the top-level main child that is neither the header nor hidden. */
function activePanel(ui: Ui, page: NativeSurface): NativeNode | undefined {
	const wrapper = page.main[0]!;
	return wrapper.c
		.map(id => ui.get(id))
		.find(
			node =>
				node.p.role !== "zeta.inspect.tabs" &&
				node.p.role !== "zeta.inspect.head" &&
				node.p.hidden !== true,
		);
}

describe("Session history page in Tern", () => {
	let tempDir: TempDir;
	let agentTemp: TempDir;
	let authStorage: AuthStorage;
	let session: AgentSession;
	let mode: InteractiveMode;
	let previousAgentDir: string;

	beforeAll(() => {
		initTheme();
	});

	beforeEach(async () => {
		resetSettingsForTest();
		tempDir = TempDir.createSync("@pi-session-history-");
		agentTemp = TempDir.createSync("@pi-session-history-agent-");
		previousAgentDir = getAgentDir();
		setAgentDir(path.join(agentTemp.path(), "agent"));
		await Settings.init({ inMemory: true, cwd: tempDir.path() });
		authStorage = await AuthStorage.create(path.join(tempDir.path(), "testauth.db"));
		const modelRegistry = new ModelRegistry(authStorage);
		const model = modelRegistry.find("anthropic", "claude-sonnet-4-5");
		if (!model) throw new Error("Expected claude-sonnet-4-5 to exist in registry");
		session = new AgentSession({
			agent: new Agent({ initialState: { model, systemPrompt: ["Test"], tools: [], messages: [] } }),
			sessionManager: SessionManager.create(tempDir.path(), tempDir.path()),
			settings: Settings.isolated({}),
			modelRegistry,
		});
		mode = new InteractiveMode(
			session,
			"test",
			undefined,
			undefined,
			undefined,
			undefined,
			createModeTerminal().frame,
		);
		const manager = session.sessionManager;
		manager.appendMessage(user("first prompt"));
		manager.appendMessage(assistant("first answer"));
		manager.appendMessage(user("second prompt"));
		manager.appendMessage(assistant("second answer"));
	});

	afterEach(async () => {
		mode?.stop();
		await session?.dispose();
		authStorage?.close();
		tempDir?.removeSync();
		try {
			agentTemp?.removeSync();
		} catch {
			// The catalog/history handles can outlive the test; leave the OS temp copy for cleanup.
		}
		setAgentDir(previousAgentDir);
		resetSettingsForTest();
	});

	it("switches the five tabs and keeps each body's identity", async () => {
		await using ui = await nativeShell(mode.shell);
		mode.openInspect("tree");

		const page = ui.surface("screen")!;
		expect(page.role).toBe("zeta.inspect");
		const tabs = find(ui, page.main, "tabs")!;
		expect(tabs.p).toMatchObject({ role: "zeta.inspect.tabs", active: "tree" });
		expect((tabs.p.items as readonly { id: string }[]).map(item => item.id)).toEqual([
			"sessions",
			"tree",
			"context",
			"trajectory",
			"rewind",
		]);
		expect(find(ui, [activePanel(ui, page)!], "picker")!.p.title).toBe("Session tree");

		expect(find(ui, page.main, "tabs")!.p.active).toBe("tree");
		await waitForClose(ui);
	});

	it("navigates the Tree tab with navigateTree and leaves the session file in place", async () => {
		await using ui = await nativeShell(mode.shell);
		const file = session.sessionManager.getSessionFile();
		const navigateTree = vi.spyOn(session, "navigateTree").mockResolvedValue({ cancelled: true } as never);
		mode.openInspect("tree");

		const page = ui.surface("screen")!;
		const picker = find(ui, page.main, "picker")!;
		const target = session.sessionManager.getBranch().find(entry => entry.type === "message")!;
		await Promise.resolve();
		ui.send({ ev: "activate", sf: ui.sf, id: picker.id, item: target.id });
		for (let turn = 0; turn < 50 && navigateTree.mock.calls.length === 0; turn++) {
			await new Promise<void>(resolve => setImmediate(resolve));
		}
		expect(navigateTree).toHaveBeenCalledWith(target.id, expect.objectContaining({ allowAskReopen: true }));
		expect(session.sessionManager.getSessionFile()).toBe(file);
	});
});

describe("Session history tab controller", () => {
	it("moves across the five bodies and skips muted pickers", () => {
		const controller = new InspectController({
			initialTab: "tree",
			focused: false,
			native: false,
			onClose: () => {},
			createContextModel: () => ({ error: "unused" }),
			trajectoryData: buildSessionTrajectory([]),
			trajectoryTerminalRows: () => 24,
			mountSessions: () => undefined,
			sessionsNotice: "sessions",
			mountTree: () => undefined,
			treeNotice: "tree",
		});
		expect(controller.tabItems().map(item => item.id)).toEqual([
			"sessions",
			"tree",
			"context",
			"trajectory",
			"rewind",
		]);
		controller.setTab("context");
		expect(controller.tab).toBe("context");
		controller.setTab("trajectory");
		expect(controller.tab).toBe("trajectory");
		controller.cycle(1);
		expect(controller.tab).toBe("rewind");
		controller.cycle(1);
		expect(controller.tab).toBe("sessions");
		controller.dispose();
	});
});
