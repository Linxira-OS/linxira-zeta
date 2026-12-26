/**
 * The rewind page and the session resets as Tern receives them: the page is a
 * screen surface of the branch's own blocks with the bar docked under them,
 * and a reset leaves the welcome card over the new session's first line.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import * as path from "node:path";
import { Agent } from "@linxiraos/pi-agent-core";
import type { AssistantMessage, ToolResultMessage, UserMessage } from "@linxiraos/pi-ai";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import { InteractiveMode } from "@linxiraos/zeta/modes/interactive-mode";
import { AgentSession } from "@linxiraos/zeta/session/agent-session";
import { AuthStorage } from "@linxiraos/zeta/session/auth-storage";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import type { CustomMessage } from "@linxiraos/zeta/session/transcript/messages";
import { TempDir } from "@linxiraos/pi-utils";
import { initTheme } from "../src/ui/theme/service";
import { createModeTerminal } from "./helpers/mode-terminal";
import { type NativeNode, type NativeSurface, nativeShell } from "./helpers/native-shell";

const UP = "\x1b[A";
const ESCAPE = "\x1b";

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

/** A reply that only calls `bash`: the run goes on. */
function bashCall(callId: string): AssistantMessage {
	return {
		...assistant(""),
		content: [{ type: "toolCall", id: callId, name: "bash", arguments: { command: "ls" } }],
		stopReason: "toolUse",
	};
}

function bashResult(callId: string): ToolResultMessage {
	return {
		role: "toolResult",
		toolCallId: callId,
		toolName: "bash",
		content: [{ type: "text", text: "file.txt" }],
		isError: false,
		timestamp: 3,
	};
}

type Ui = Awaited<ReturnType<typeof nativeShell>>;

/** `kind:role` of a node, with its mark when it carries one. */
function sig(node: NativeNode): string {
	const { role, mark } = node.p;
	return `${node.k}${typeof role === "string" ? `:${role}` : ""}${typeof mark === "string" ? ` [${mark}]` : ""}`;
}

/** The text a node shows: its spans or plain text, and its children's. */
function textOf(ui: Ui, node: NativeNode): string {
	const { text, spans } = node.p;
	const own = Array.isArray(spans)
		? spans.map((span: { t: string }) => span.t).join("")
		: typeof text === "string"
			? text
			: "";
	return [own, ...node.c.map(id => textOf(ui, ui.get(id)))].filter(Boolean).join(" ");
}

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

/** Whether `node` or a node under it has role `role`. */
function hasRole(ui: Ui, node: NativeNode, role: string): boolean {
	return node.p.role === role || node.c.some(id => hasRole(ui, ui.get(id), role));
}

/** The active tab's top-level blocks in the native Inspect main wrapper. */
function mainContent(ui: Ui, page: NativeSurface): NativeNode[] {
	const wrapper = page.main[0]!;
	const all = wrapper.c.map(id => ui.get(id)).filter(n => n.p.hidden !== true);
	const panel =
		all.find(n => ["zeta.context", "zeta.rewind.body", "zeta.trajectory.body"].includes(String(n.p.role ?? ""))) ??
		all.at(-1);
	if (!panel) return [];
	const nodes = panel.c.map(id => ui.get(id));
	if (nodes.length === 1 && nodes[0]!.p.role === "zeta.rewind.body") {
		return nodes[0]!.c.map(id => ui.get(id));
	}
	return nodes;
}

/** The active tab's dock row in the native Inspect dock wrapper. */
function dockContent(ui: Ui, page: NativeSurface): NativeNode[] {
	const wrapper = page.dock[0]!;
	const active = wrapper.c.map(id => ui.get(id)).find(n => n.p.hidden !== true);
	return active ? active.c.map(id => ui.get(id)) : [];
}

describe("native rewind page and session reset", () => {
	let tempDir: TempDir;
	let authStorage: AuthStorage;
	let session: AgentSession;
	let mode: InteractiveMode;

	beforeAll(() => {
		initTheme();
	});

	beforeEach(async () => {
		resetSettingsForTest();
		tempDir = TempDir.createSync("@pi-rewind-page-");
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
		resetSettingsForTest();
	});

	it("opens a screen surface of the branch's blocks with the latest turn picked and the bar docked", async () => {
		await using ui = await nativeShell(mode.shell);
		await mode.showUserMessageSelector();

		const page = ui.surface("screen");
		expect(page?.role).toBe("zeta.inspect");
		const main = mainContent(ui, page!);
		expect(main.map(sig)).toEqual([
			"card:zeta.user",
			"col:zeta.assistant",
			"card:zeta.user",
			"text:zeta.rewind.here",
			"col:zeta.assistant [pick]",
		]);
		expect(textOf(ui, main[3]!)).toContain("Continue from here · nothing below to drop");
		const dock = dockContent(ui, page!);
		expect(dock.map(sig)).toEqual(["row:zeta.rewind.bar"]);
		expect(textOf(ui, dock[0]!)).toContain("4/4");
		// The page is no sheet of the session.
		expect(ui.surface("inline")?.layer).toEqual([]);
	});

	it("switches between Context, Trajectory and Rewind tabs by key and tab click", async () => {
		await using ui = await nativeShell(mode.shell);
		await mode.handleContextCommand();
		let page = ui.surface("screen")!;
		expect(page.role).toBe("zeta.inspect");
		let tabs = find(ui, page.main, "tabs")!;
		expect(tabs.p).toMatchObject({ role: "zeta.inspect.tabs", active: "context" });
		expect(mainContent(ui, page)[0]!.p.role).toBe("zeta.context");
		expect(dockContent(ui, page).map(sig)).toEqual(["buttons:zeta.ui.actions"]);

		ui.type("\t");
		page = ui.surface("screen")!;
		tabs = find(ui, page.main, "tabs")!;
		expect(tabs.p.active).toBe("trajectory");
		expect(mainContent(ui, page)[0]!.p.role).toBe("zeta.trajectory");
		expect(dockContent(ui, page).map(sig)).toEqual(["buttons:zeta.ui.actions"]);

		ui.send({ ev: "select", sf: ui.sf, id: tabs.id, item: "rewind" });
		page = ui.surface("screen")!;
		expect(find(ui, page.main, "tabs")!.p.active).toBe("rewind");
		expect(dockContent(ui, page).map(sig)).toEqual(["row:zeta.rewind.bar"]);
		expect(mainContent(ui, page).some(node => node.p.role === "zeta.turn.usage" || node.k === "card")).toBe(true);
		ui.type(UP);
		expect(textOf(ui, dockContent(ui, page)[0]!)).toContain("3/4");

		ui.send({ ev: "select", sf: ui.sf, id: find(ui, page.main, "tabs")!.id, item: "context" });
		page = ui.surface("screen")!;
		expect(find(ui, page.main, "tabs")!.p.active).toBe("context");
		expect(mainContent(ui, page)[0]!.p.role).toBe("zeta.context");
		expect(dockContent(ui, page).map(sig)).toEqual(["buttons:zeta.ui.actions"]);

		ui.send({ ev: "select", sf: ui.sf, id: find(ui, page.main, "tabs")!.id, item: "rewind" });
		page = ui.surface("screen")!;
		expect(find(ui, page.main, "tabs")!.p.active).toBe("rewind");
		expect(textOf(ui, dockContent(ui, page)[0]!)).toContain("3/4");
	});

	it("moves the outline with the keys: the turns a rewind drops are marked", async () => {
		await using ui = await nativeShell(mode.shell);
		await mode.showUserMessageSelector();
		ui.type(UP);

		const page = ui.surface("screen")!;
		const main = mainContent(ui, page);
		expect(main.map(sig)).toEqual([
			"card:zeta.user",
			"col:zeta.assistant",
			"text:zeta.rewind.here",
			"card:zeta.user [pick]",
			"col:zeta.assistant [drop]",
		]);
		expect(textOf(ui, main[2]!)).toContain(
			"Rewind to here · the prompt returns to the editor · 1 turn below dropped",
		);
		expect(textOf(ui, dockContent(ui, page)[0]!)).toContain("3/4");
	});

	it("outlines the turn Tern clicks", async () => {
		await using ui = await nativeShell(mode.shell);
		await mode.showUserMessageSelector();
		const first = mainContent(ui, ui.surface("screen")!)[0]!;
		expect(first.p).toMatchObject({ actions: { click: "rewind-pick" } });
		ui.send({ ev: "action", sf: ui.sf, id: first.id, act: "rewind-pick" });

		const page = ui.surface("screen")!;
		expect(mainContent(ui, page).map(sig)).toEqual([
			"text:zeta.rewind.here",
			"card:zeta.user [pick]",
			"col:zeta.assistant [drop]",
			"card:zeta.user [drop]",
			"col:zeta.assistant [drop]",
		]);
		expect(textOf(ui, dockContent(ui, page)[0]!)).toContain("1/4");
	});

	it("closes the page from its native close control and restores focus", async () => {
		await using ui = await nativeShell(mode.shell);
		const before = mode.shell.focused();
		await mode.showUserMessageSelector();
		const page = ui.surface("screen")!;
		expect(page.role).toBe("zeta.inspect");

		ui.send({ ev: "gone", sf: page.id, ids: [page.id] });
		expect(ui.surface("screen")).toBeUndefined();
		expect(mode.shell.overlays.open()).toBe(false);
		expect(mode.shell.focused()).toBe(before);
	});

	it("filters the page to the matching turns and Escape leaves the filter, then the page", async () => {
		await using ui = await nativeShell(mode.shell);
		await mode.showUserMessageSelector();
		ui.type("f");
		const field = find(ui, dockContent(ui, ui.surface("screen")!), "input")!;
		expect(field.p).toMatchObject({ text: "", prompt: "filter: ", sendable: false });
		ui.send({ ev: "edit", sf: ui.sf, id: field.id, from: 0, to: 0, text: "second", cursor: 6, len: 0 });

		let page = ui.surface("screen")!;
		expect(mainContent(ui, page).map(sig)).toEqual([
			"card:zeta.user",
			"text:zeta.rewind.here",
			"col:zeta.assistant [pick]",
		]);
		expect(textOf(ui, dockContent(ui, page)[0]!)).toContain("2/2");
		expect(textOf(ui, dockContent(ui, page)[0]!)).toContain("Show all");

		ui.send({ ev: "edit", sf: ui.sf, id: field.id, from: 6, to: 6, text: " zzz", cursor: 10, len: 6 });
		page = ui.surface("screen")!;
		const empty = mainContent(ui, page);
		expect(empty.map(sig)).toEqual(["text:zeta.rewind.empty"]);
		expect(textOf(ui, empty[0]!)).toBe('No turns match "second zzz"');
		expect(textOf(ui, dockContent(ui, page)[0]!)).toContain("no matches");

		ui.type(ESCAPE);
		page = ui.surface("screen")!;
		expect(find(ui, dockContent(ui, page), "input")).toBeUndefined();
		expect(mainContent(ui, page)).toHaveLength(5);

		ui.type(ESCAPE);
		expect(ui.surface("screen")).toBeUndefined();
		expect(mode.shell.overlays.open()).toBe(false);
	});

	it("replays a long branch's tail first and loads the rest on `a`", async () => {
		const manager = session.sessionManager;
		for (let index = 0; index < 640; index++) manager.appendMessage(user(`prompt ${index}`));
		await using ui = await nativeShell(mode.shell);
		await mode.showUserMessageSelector();

		let page = ui.surface("screen")!;
		let main = mainContent(ui, page);
		expect(sig(main[0]!)).toBe("row:zeta.rewind.earlier");
		expect(textOf(ui, main[0]!)).toBe("load earlier turns");
		expect(textOf(ui, dockContent(ui, page)[0]!)).toContain("600/600");
		expect(textOf(ui, dockContent(ui, page)[0]!)).toContain("earlier turns");

		ui.type("a");
		page = ui.surface("screen")!;
		main = mainContent(ui, page);
		expect(sig(main[0]!)).toBe("card:zeta.user");
		expect(textOf(ui, main[0]!)).toContain("first prompt");
		// The outline stays on the turn it was on.
		expect(textOf(ui, dockContent(ui, page)[0]!)).toContain("644/644");
		expect(sig(main.at(-1)!)).toBe("card:zeta.user [pick]");
	});

	it("shows the totals of the branch's first run, however that run started", async () => {
		// A run an extension starts (`sendCustomMessage(…, { triggerTurn: true })`) opens with no prompt.
		const manager = session.sessionManager;
		manager.resetLeaf();
		const trigger: CustomMessage = {
			role: "custom",
			customType: "test-trigger",
			content: "check the build",
			display: true,
			attribution: "agent",
			timestamp: 1,
		};
		manager.appendMessage(trigger);
		manager.appendMessage(assistant("the build passes"));
		await using ui = await nativeShell(mode.shell);
		await mode.showUserMessageSelector();

		const reply = mainContent(ui, ui.surface("screen")!).at(-1)!;
		expect(sig(reply)).toBe("col:zeta.assistant [pick]");
		expect(hasRole(ui, reply, "zeta.turn.usage")).toBe(true);
	});

	it("leaves out the totals of a run the tail opens partway through, until `a` loads its start", async () => {
		const manager = session.sessionManager;
		manager.appendMessage(user("run the sweep"));
		for (let index = 0; index < 330; index++) {
			manager.appendMessage(bashCall(`call-${index}`));
			manager.appendMessage(bashResult(`call-${index}`));
		}
		manager.appendMessage(assistant("swept"));
		await using ui = await nativeShell(mode.shell);
		await mode.showUserMessageSelector();

		// The tail's totals would count only its part of the run.
		let reply = mainContent(ui, ui.surface("screen")!).at(-1)!;
		expect(sig(reply)).toBe("col:zeta.assistant [pick]");
		expect(hasRole(ui, reply, "zeta.turn.usage")).toBe(false);

		ui.type("a");
		reply = mainContent(ui, ui.surface("screen")!).at(-1)!;
		expect(sig(reply)).toBe("col:zeta.assistant [pick]");
		expect(hasRole(ui, reply, "zeta.turn.usage")).toBe(true);
	});

	it("shows the welcome card again over the first line of a new session", async () => {
		// The mode's own frame: it shows the welcome card (the shared test frame starts quiet).
		mode.stop();
		mode = new InteractiveMode(session, "test");
		await using ui = await nativeShell(mode.shell);
		mode.present(() => "an old line");
		expect(ui.surface("inline")?.main.map(sig)).toEqual(["spacer", "card:zeta.welcome", "spacer", "text"]);
		await mode.handleClearCommand();

		const main = ui.surface("inline")!.main;
		expect(main.map(sig)).toEqual(["spacer", "card:zeta.welcome", "spacer", "spacer", "text"]);
		expect(textOf(ui, main[4]!)).toContain("New session started");
	});
});
