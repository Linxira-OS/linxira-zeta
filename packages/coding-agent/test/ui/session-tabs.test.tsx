/** @jsxImportSource @linxiraos/pi-tui */
/**
 * Connected-mode session tab strip: repo/path labels, active indicator,
 * click/keyboard action routing (add/switch/close), width-aware overflow,
 * and rendering through both Tern's native header region and the plain
 * terminal renderer.
 */
import { afterEach, describe, expect, it } from "bun:test";
import { resolveChildren, signal, type UiNode } from "@linxiraos/pi-tui";
import type { BackendTab, BackendTabsState } from "../../src/backend/client";
import type { BackendTabsController } from "../../src/backend/attach-tabs";
import { SessionTabs } from "../../src/ui/components/session-tabs";
import { createModeTerminal, renderRows, type ModeTerminal } from "../helpers/mode-terminal";
import { nativeShell } from "../helpers/native-shell";

function tab(overrides: Partial<BackendTab> & { id: string; sessionId: string }): BackendTab {
	return {
		sessionFile: `/sessions/${overrides.sessionId}.jsonl`,
		cwd: "/work/zeta",
		workspace: "/work/zeta",
		projectRoot: "/work/zeta",
		repoName: "zeta",
		order: 0,
		title: `Title ${overrides.id}`,
		createdAt: "2026-12-20T00:00:00.000Z",
		updatedAt: "2026-12-20T00:00:00.000Z",
		active: false,
		available: true,
		live: true,
		...overrides,
	};
}

function state(tabs: BackendTab[]): BackendTabsState {
	return {
		revision: 1,
		tabs,
		activeTabId: tabs.find(entry => entry.active)?.id ?? null,
		activeSessionId: tabs.find(entry => entry.active)?.sessionId ?? null,
		updatedAt: "2026-12-20T00:00:00.000Z",
		warnings: [],
	};
}

function tabsController(initial: BackendTabsState) {
	let current = initial;
	let opened = 0;
	const listeners = new Set<(next: BackendTabsState) => void>();
	const controller = {
		active: false,
		get state() {
			return current;
		},
		subscribe(listener: (next: BackendTabsState) => void) {
			listeners.add(listener);
			listener(current);
			return () => listeners.delete(listener);
		},
		async activateTab() {
			return true;
		},
		async closeTab() {},
		openResumePage() {
			opened++;
		},
	} as unknown as BackendTabsController;
	return {
		controller,
		emit(next: BackendTabsState) {
			current = next;
			for (const listener of listeners) listener(next);
		},
		opened: () => opened,
	};
}

function buttons(node: UiNode, out: UiNode[] = []): UiNode[] {
	if (node.kind === "button") out.push(node);
	for (const child of node.children()) buttons(child, out);
	return out;
}

/** A tab whose repository name alone exceeds the label cap. */
function longTab(index: number, active = false): BackendTab {
	return tab({
		id: `tab-${index}`,
		sessionId: `s-${index}`,
		active,
		repoName: `repo-${index}-${"long-".repeat(10)}`,
		projectRoot: `/work/repo-${index}`,
		cwd: `/work/repo-${index}`,
	});
}

describe("SessionTabs component", () => {
	let term: ModeTerminal | undefined;

	afterEach(async () => {
		if (term) {
			await term.frame.shell.stop().catch(() => undefined);
			term.dispose();
			term = undefined;
		}
	});

	it("shows repo name + path, active indicator, close and add controls and routes actions", () => {
		const tabs = signal(
			state([
				tab({ id: "tab-a", sessionId: "s-a", active: true, projectRoot: "/work/zeta" }),
				tab({
					id: "tab-b",
					sessionId: "s-b",
					active: false,
					projectRoot: "/work/other",
					repoName: "other",
					cwd: "/work/other",
					activity: "running",
				}),
			]),
		);
		const actions: string[] = [];
		const root = resolveChildren(
			<SessionTabs
				state={tabs}
				columns={() => 80}
				onActivate={id => actions.push(`activate:${id}`)}
				onClose={id => actions.push(`close:${id}`)}
				onAdd={() => actions.push("add")}
			/>,
		)()[0]!;
		const items = buttons(root);
		expect(items.map(node => (node.props() as { text?: string }).text)).toEqual([
			"▸ zeta /work/zeta",
			"×",
			"○ other /work/other",
			"×",
			"+",
		]);
		const activeButton = items[0]!;
		expect((activeButton.props() as { variant?: string; on?: boolean }).variant).toBe("primary");
		expect((activeButton.props() as { on?: boolean }).on).toBe(true);

		const fire = (act: string) => root.handlers.onAction?.(act, { type: "action", key: "", act, mods: [] });
		fire("session-tabs.activate:tab-b");
		fire("session-tabs.close:tab-a");
		fire("session-tabs.add");
		expect(actions).toEqual(["activate:tab-b", "close:tab-a", "add"]);

		tabs.set(
			state([
				tab({ id: "tab-a", sessionId: "s-a", active: true }),
				tab({ id: "tab-b", sessionId: "s-b", active: false }),
			]),
		);
		const updated = resolveChildren(
			<SessionTabs state={tabs} columns={() => 80} onActivate={() => {}} onClose={() => {}} onAdd={() => {}} />,
		)()[0]!;
		expect(buttons(updated).map(node => (node.props() as { text?: string }).text)).toContain("▸ zeta /work/zeta");
	});

	it("renders in Tern's native header region and routes clicks", async () => {
		await using ui = await nativeShell();
		const tabs = signal(
			state([
				tab({ id: "tab-a", sessionId: "s-a", active: true }),
				tab({ id: "tab-b", sessionId: "s-b", active: false }),
			]),
		);
		const actions: string[] = [];
		ui.shell.setHeader(() => (
			<SessionTabs
				state={tabs}
				columns={() => 120}
				onActivate={id => actions.push(`activate:${id}`)}
				onClose={id => actions.push(`close:${id}`)}
				onAdd={() => actions.push("add")}
			/>
		));
		expect(ui.shell.surface.header?.().length ?? 0).toBeGreaterThan(0);
		expect(ui.node("button", "open-tab-a").p).toMatchObject({ role: "zeta.session.tab", on: true });
		expect(ui.node("button", "add").p).toMatchObject({ role: "zeta.session.tab.add", text: "+" });
		ui.click("button", "open-tab-b");
		ui.click("button", "close-tab-a");
		ui.click("button", "add");
		expect(actions).toEqual(["activate:tab-b", "close:tab-a", "add"]);
	});

	it("pins the tab strip at the top of the fullscreen transcript window", async () => {
		term = createModeTerminal({ columns: 80, rows: 14 });
		term.frame.screen.set("fullscreen");
		const tabs = signal(state([tab({ id: "tab-a", sessionId: "s-a", active: true })]));
		term.frame.shell.setHeader(() => (
			<SessionTabs state={tabs} columns={() => 80} onActivate={() => {}} onClose={() => {}} onAdd={() => {}} />
		));
		await term.start();
		for (let i = 0; i < 30; i++) {
			const line = `line ${i}`;
			term.frame.shell.transcript.append(() => <text>{line}</text>);
		}
		await term.waitFor(rows => rows.some(row => row.includes("line 29")));
		expect(term.screen()[0]).toContain("zeta");
		term.press("pageup");
		await term.waitFor(rows => !rows.some(row => row.includes("line 29")));
		expect(term.screen()[0]).toContain("zeta");
	});

	it("folds tabs that do not fit behind an overflow control and keeps + pinned", () => {
		const tabs = signal(state([0, 1, 2, 3, 4, 5].map(index => longTab(index, index === 5))));
		const actions: string[] = [];
		const build = (columns: number) =>
			resolveChildren(
				<SessionTabs
					state={tabs}
					columns={() => columns}
					onActivate={id => actions.push(`activate:${id}`)}
					onClose={id => actions.push(`close:${id}`)}
					onAdd={() => actions.push("add")}
				/>,
			)()[0]!;
		const labels = (root: UiNode) =>
			buttons(root).map(node => {
				const props = node.props();
				return "text" in props && typeof props.text === "string" ? props.text : "";
			});

		const narrow = build(60);
		const texts = labels(narrow);
		expect(texts).toHaveLength(4);
		// The window slides to end at the active tab; its label is capped with `…`.
		expect(texts[0]!.startsWith("▸ repo-5-")).toBe(true);
		expect(texts[0]!.length).toBe(32);
		expect(texts.slice(1)).toEqual(["×", "…5", "+"]);
		narrow.handlers.onAction?.("session-tabs.overflow", {
			type: "action",
			key: "",
			act: "session-tabs.overflow",
			mods: [],
		});
		expect(actions).toEqual(["add"]);

		// Too narrow even for `…N`: the pinned + still renders.
		expect(labels(build(8))).toEqual(["+"]);
		// Wide enough for every tab: no overflow control.
		const wide = labels(build(400));
		expect(wide).toHaveLength(13);
		expect(wide.some(text => text.startsWith("…"))).toBe(false);
		expect(wide.at(-1)).toBe("+");
	});

	it("renders the narrow strip inside the width with the + reachable", () => {
		const tabs = state([0, 1, 2, 3, 4, 5].map(index => longTab(index, index === 5)));
		const rows = renderRows(
			() => (
				<SessionTabs
					state={() => tabs}
					columns={() => 60}
					onActivate={() => {}}
					onClose={() => {}}
					onAdd={() => {}}
				/>
			),
			60,
		);
		expect(rows).toHaveLength(1);
		expect(rows[0]!.length).toBeLessThanOrEqual(60);
		expect(rows[0]).toContain("…5");
		expect(rows[0]!.trimEnd().endsWith("]")).toBe(true);
		expect(rows[0]).toContain("+");
	});

	it("reflows the visible tabs when the terminal width changes", () => {
		const tabs = signal(state([0, 1, 2, 3, 4, 5].map(index => longTab(index, index === 5))));
		const columns = signal(60);
		const root = resolveChildren(
			<SessionTabs state={tabs} columns={columns} onActivate={() => {}} onClose={() => {}} onAdd={() => {}} />,
		)()[0]!;
		const labels = () =>
			buttons(root).map(node => {
				const props = node.props();
				return "text" in props && typeof props.text === "string" ? props.text : "";
			});
		expect(labels()).toContain("…5");
		columns.set(400);
		expect(labels()).not.toContain("…5");
		expect(labels()).toHaveLength(13);
	});

	it("routes the overflow control to the session picker", async () => {
		await using ui = await nativeShell();
		const tabs = signal(state([0, 1, 2, 3, 4, 5].map(index => longTab(index, index === 5))));
		const actions: string[] = [];
		ui.shell.setHeader(() => (
			<SessionTabs
				state={tabs}
				columns={() => 60}
				onActivate={id => actions.push(`activate:${id}`)}
				onClose={id => actions.push(`close:${id}`)}
				onAdd={() => actions.push("add")}
			/>
		));
		expect(ui.node("button", "overflow").p).toMatchObject({
			role: "zeta.session.tab.overflow",
			text: "…5",
		});
		ui.click("button", "overflow");
		expect(actions).toEqual(["add"]);
	});

	it("renders a default current-session tab plus + with zero tabs", () => {
		const tabs = signal(state([]));
		const actions: string[] = [];
		const build = () =>
			resolveChildren(
				<SessionTabs
					state={tabs}
					columns={() => 80}
					current={() => ({ repoName: "zeta", path: "/work/zeta" })}
					onActivate={id => actions.push(`activate:${id}`)}
					onClose={id => actions.push(`close:${id}`)}
					onAdd={() => actions.push("add")}
				/>,
			)()[0]!;
		const root = build();
		expect(buttons(root).map(node => (node.props() as { text?: string }).text)).toEqual(["▸ zeta /work/zeta", "+"]);
		root.handlers.onAction?.("session-tabs.add", { type: "action", key: "", act: "session-tabs.add", mods: [] });
		expect(actions).toEqual(["add"]);

		tabs.set(state([tab({ id: "tab-a", sessionId: "s-a", active: true })]));
		const updated = build();
		expect(buttons(updated).map(node => (node.props() as { text?: string }).text)).toContain("▸ zeta /work/zeta");
		expect(buttons(updated).map(node => (node.props() as { text?: string }).text)).toContain("×");
	});

	it("mounts and keeps the connected header reactive with zero tabs or active false", () => {
		term = createModeTerminal({ columns: 100, rows: 16 });
		const frame = term.frame;
		frame.startScreen.setCwd("/work/zeta");
		const currentLabel = `▸ zeta ${frame.startScreen.cwd()}`;
		const fake = tabsController(state([]));
		frame.setSessionTabs(fake.controller);
		const header = () => frame.shell.surface.header?.() ?? [];
		const texts = () => buttons(header()[0]!).map(node => (node.props() as { text?: string }).text);
		expect(header()).toHaveLength(1);
		expect(texts()).toEqual([currentLabel, "+"]);
		header()[0]!.handlers.onAction?.("session-tabs.add", {
			type: "action",
			key: "",
			act: "session-tabs.add",
			mods: [],
		});
		expect(fake.opened()).toBe(1);

		fake.emit(
			state([
				tab({
					id: "tab-x",
					sessionId: "s-x",
					active: true,
					projectRoot: "/work/other",
					repoName: "other",
					cwd: "/work/other",
				}),
			]),
		);
		expect(texts()).toContain("▸ other /work/other");
		fake.emit(state([]));
		expect(texts()).toEqual([currentLabel, "+"]);

		frame.setSessionTabs(undefined);
		expect(header()).toHaveLength(0);
	});

	it("renders the header strip in the plain terminal renderer", async () => {
		term = createModeTerminal({ columns: 90, rows: 16 });
		const tabs = signal(
			state([
				tab({ id: "tab-a", sessionId: "s-a", active: true }),
				tab({
					id: "tab-b",
					sessionId: "s-b",
					active: false,
					projectRoot: "/work/other",
					repoName: "other",
					cwd: "/work/other",
				}),
			]),
		);
		term.frame.shell.setHeader(() => (
			<SessionTabs state={tabs} columns={() => 90} onActivate={() => {}} onClose={() => {}} onAdd={() => {}} />
		));
		await term.start();
		await term.waitFor(rows => rows.some(row => row.includes("zeta") && row.includes("/work/zeta")));
		expect(term.screen().some(row => row.includes("other") && row.includes("/work/other"))).toBe(true);
		expect(term.screen().some(row => row.includes("+"))).toBe(true);
	});
});
