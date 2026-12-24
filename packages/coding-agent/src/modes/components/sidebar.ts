/**
 * Sidebar widget model: the ordered registry of sidebar panels (context gauge,
 * todo/plan progress, detached subagents, MCP server health and the cached Git
 * panel) plus any widgets a host registers at runtime.
 *
 * 19.2 has no gutter `Component`: a host places {@link SidebarComponent.build}'s
 * node tree in whatever slot it owns (a dock column, a panel). Every widget
 * reads synchronous getters per build (never IO) and is skipped when it renders
 * nothing; adjacent widgets are separated by a muted rule. The Model and Usage
 * rows stay owned by the status line.
 *
 * The todo widget draws the dock HUD's own stage window (`todoWindow` →
 * `todoTreeNodes`), so both surfaces show one hierarchy; the rail starts folded
 * on the active stage and a click on the tree (its `… n more` rows included) or
 * on its header opens every stage and task.
 */
import { type Accessor, type JSXNode, signal, UiNode } from "@linxiraos/pi-tui";
import { currentTheme } from "@linxiraos/pi-tui/theme/runtime";
import { toolIntentLabel, type TspAgentProps, type TspTone, type TspTreeNode } from "@linxiraos/pi-wire";
import { M } from "../../i18n";
import { settings } from "../../config/settings";
import { type TodoPhase } from "../../tools/details/todo";
import type { ObservableSession } from "../../task/session-observer-registry";
import { type TodoWindow, todoTreeNodes, todoWindow } from "../../ui/dock/todo";
import type { SegmentContext } from "../view-model/status-line/types";
import { cfgTuiSidebarWidgets } from "../settings";
import { btwQueueBadge, btwQueueUnread } from "../view-model/overlays/btw-queue-badge";
import type { SidebarGitSnapshot } from "./sidebar-git";

/** Fixed sidebar width in columns (v1: no drag resize). */
export const SIDEBAR_WIDTH = 36;

/** Session data the sidebar's built-in widgets read; structurally satisfied by AgentSession. */
export interface SidebarSessionSource {
	/** Current todo phases, synced by the todo tool. */
	getTodoPhases(): TodoPhase[];
}

/** Read-only MCP server health sets, filled by the interactive mode's event wiring. */
export interface SidebarMcpSource {
	pending: ReadonlySet<string>;
	connected: ReadonlySet<string>;
	failed: ReadonlyMap<string, unknown>;
}

/** Data sources injected at construction; every read is a synchronous getter. */
export interface SidebarSources {
	session: SidebarSessionSource;
	/** Detached-subagent registry snapshot provider. */
	subagents?: () => ObservableSession[];
	/** Show the selected subagent's activity page. */
	openSubagentActivity?: (id: string) => void;
	/** Live MCP server health sets. */
	mcp?: SidebarMcpSource;
	/** Cached Git snapshot provider; `null` hides the Git widget (no repo / error). */
	git?: () => SidebarGitSnapshot | null;
	/** Open the side-question queue (`/btw queue`); the unread entry's click action. */
	openBtwQueue?: () => void;
	/**
	 * Open the Git app pinned to a commit (its short sha); a commit row's click
	 * action. Omitted (or no snapshot) leaves the rows non-clickable.
	 */
	openCommit?: (shortSha: string) => void;
}

/**
 * One sidebar panel. `build` returns this frame's node tree, or `null` when the
 * widget has nothing to show. It runs synchronously on every frame, so it must
 * never perform IO.
 */
export interface SidebarWidget {
	readonly id: string;
	readonly title: string;
	/** Ordering among widgets; ties break by id. */
	readonly order: number;
	build(ctx: SegmentContext): JSXNode | null;
}

/** Subagent rows shown before a panel truncates (HUD-visible-limit precedent). */
const SUBAGENT_ROW_LIMIT = 8;
/** Click action of the unread side-question entry. */
const BTW_QUEUE_ACTION = "btw.queue";
/** Click action of the todo header and of every row of a folded todo tree. */
const TODOS_TOGGLE_ACTION = "sidebar.todos.toggle";
/** Click action of a commit row. */
const GIT_COMMIT_ACTION = "sidebar.git.commit";

/** A one-line panel row: native truncation handles the width. */
function row(text: string, tone: TspTone, role: string): UiNode {
	return new UiNode("text", { text, tone, role, truncate: "end" });
}

const agentStatus: Record<ObservableSession["status"], TspAgentProps["status"]> = {
	active: "running",
	completed: "done",
	failed: "failed",
	aborted: "aborted",
};

/** Descriptions of the subagents at work: a pending task they match reads as active. */
function activeSubagentDescriptions(provider: (() => ObservableSession[]) | undefined): string[] {
	const out: string[] = [];
	for (const session of provider?.() ?? []) {
		if (session.kind !== "subagent" || session.status !== "active" || (session.activity ?? "running") !== "running")
			continue;
		const candidate = session.description?.trim() || session.progress?.description?.trim() || session.label?.trim();
		if (candidate) out.push(candidate);
	}
	return out;
}

/** Whether opening the window would add a stage or a task row. */
function hasFoldedWork(view: TodoWindow): boolean {
	if (view.hiddenStages > 0) return true;
	return view.stages.some(stage => stage.tasks === undefined || stage.tasks.summary !== "");
}

/** The context widget's compact gauge line, or null while the context is unknown. */
function contextGaugeLine(ctx: SegmentContext): string | null {
	const pct = ctx.contextPercent;
	if (pct === null || !ctx.contextWindow) return null;
	const gaugeCells = 10;
	const filled = Math.max(0, Math.min(gaugeCells, Math.round((pct / 100) * gaugeCells)));
	const gauge = `${"▰".repeat(filled)}${"▱".repeat(gaugeCells - filled)}`;
	return `${currentTheme().symbols.icon("context")} ${gauge} ${Math.round(pct)}%`;
}

/**
 * The todo panel's frame data: the header (carrying its fold caret) and the
 * dock HUD's stage window as tree nodes. Both renderers build the window from
 * the same helper, so the rail's phase hierarchy can never drift from the
 * HUD's; the rail only decides whether the window is folded.
 */
function todoPanel(
	phases: readonly TodoPhase[],
	ctx: SegmentContext,
	expanded: boolean,
	subagents: (() => ObservableSession[]) | undefined,
): { header: string; nodes: readonly TspTreeNode[]; folded: boolean; planMode: boolean } | null {
	if (phases.length === 0) return null;
	const view = todoWindow(phases, expanded, activeSubagentDescriptions(subagents));
	if (!view) return null;
	// A fully closed plan is history. Keep it in the transcript/session, but do
	// not leave it in the live sidebar as if it were current work; `/todo` and
	// the transcript still show it.
	if (view.closed === view.total) return null;
	const planMode = ctx.planMode?.enabled === true;
	const symbols = currentTheme().symbols;
	const folded = !expanded && hasFoldedWork(view);
	const caret = expanded ? " ▾" : folded ? " ▸" : "";
	return {
		header: `${symbols.icon("plan")} ${planMode ? M.sidebarPlanMode : M.sidebarTodos} · ${view.closed}/${view.total}${caret}`,
		nodes: todoTreeNodes(view),
		folded,
		planMode,
	};
}

/** The subagent panel's frame data: the running/total header and the rows it shows. */
function subagentPanel(provider: (() => ObservableSession[]) | undefined): {
	header: string;
	rows: readonly ObservableSession[];
} | null {
	if (!provider) return null;
	const subs = provider().filter(session => session.kind === "subagent");
	if (subs.length === 0) return null;
	const running = subs.filter(session => session.status === "active").length;
	// Active work first so a long completed tail cannot hide it, then the
	// registry's spawn order for the rest, capped at the row limit.
	const ordered = [...subs.filter(s => s.status === "active"), ...subs.filter(s => s.status !== "active")];
	const symbols = currentTheme().symbols;
	return {
		header: `${symbols.icon("agents")} ${M.sidebarAgents} · ${running}/${subs.length} ${M.sidebarRunning}`,
		rows: ordered.slice(0, SUBAGENT_ROW_LIMIT),
	};
}

/** One MCP health count. */
interface McpCount {
	glyph: string;
	tone: TspTone;
	count: number;
}

/** The MCP panel's frame data: the server total and one count per health state. */
function mcpPanel(mcp: SidebarMcpSource | undefined): { header: string; counts: readonly McpCount[] } | null {
	if (!mcp) return null;
	const connected = mcp.connected.size;
	const pending = mcp.pending.size;
	const failed = mcp.failed.size;
	const total = connected + pending + failed;
	if (total === 0) return null;
	const symbols = currentTheme().symbols;
	const counts: McpCount[] = [];
	if (connected > 0) counts.push({ glyph: symbols.symbol("status.success"), tone: "success", count: connected });
	if (pending > 0) counts.push({ glyph: symbols.symbol("status.pending"), tone: "warning", count: pending });
	if (failed > 0) counts.push({ glyph: symbols.symbol("status.error"), tone: "error", count: failed });
	return {
		header: `${symbols.icon("extensionMcp")} ${M.sidebarMcp} · ${M.sidebarMcpServersFmt(total)}`,
		counts,
	};
}

/** One Git working-tree count (`+staged`, `*unstaged`, `?untracked`). */
interface GitCount {
	label: string;
	tone: TspTone;
}

/** The Git panel's frame data: branch header, working-tree counts and recent commits. */
function gitPanel(snapshot: SidebarGitSnapshot): {
	header: string;
	counts: readonly GitCount[];
	commits: SidebarGitSnapshot["commits"];
} {
	const header: string[] = [`${currentTheme().symbols.icon("branch")} ${snapshot.branch ?? M.sidebarDetached}`];
	if (snapshot.ahead > 0) header.push(`↑${snapshot.ahead}`);
	if (snapshot.behind > 0) header.push(`↓${snapshot.behind}`);
	const counts: GitCount[] = [];
	if (snapshot.staged > 0) counts.push({ label: `+${snapshot.staged}`, tone: "success" });
	if (snapshot.unstaged > 0) counts.push({ label: `*${snapshot.unstaged}`, tone: "warning" });
	if (snapshot.untracked > 0) counts.push({ label: `?${snapshot.untracked}`, tone: "muted" });
	return { header: header.join(" "), counts, commits: snapshot.commits };
}

/** The rail's plan fold: the dock's stage window until the user opens the whole plan. */
interface SidebarTodoFold {
	readonly expanded: Accessor<boolean>;
	toggle(): void;
}

/** The five built-in widgets, as nodes. */
function createBuiltinWidgets(sources: SidebarSources, todos: SidebarTodoFold): SidebarWidget[] {
	return [
		{
			id: "context",
			title: M.sidebarContext,
			order: 0,
			build: ctx => {
				const line = contextGaugeLine(ctx);
				return line === null ? null : row(line, "muted", "zeta.sidebar.context");
			},
		},
		{
			id: "todos",
			title: M.sidebarTodos,
			order: 10,
			build: ctx => {
				const panel = todoPanel(
					sources.session.getTodoPhases().filter(phase => phase.tasks.length > 0),
					ctx,
					todos.expanded(),
					sources.subagents,
				);
				if (!panel) return null;
				const toggle = (act: string): void => {
					if (act === TODOS_TOGGLE_ACTION) todos.toggle();
				};
				const header = new UiNode("text", {
					text: panel.header,
					tone: panel.planMode ? "accent" : "muted",
					role: "zeta.sidebar.todos.header",
					truncate: "end",
					actions: { click: TODOS_TOGGLE_ACTION },
					onAction: toggle,
				});
				// A tree carries no per-row hits, so while rows are folded the whole
				// tree is the "more" target: a click on the `… n more` row (or any
				// row) opens the plan. Expanded, the tree is plain text again.
				const tree = new UiNode("tree", {
					nodes: panel.nodes,
					role: "zeta.sidebar.todos.tree",
					...(panel.folded ? { actions: { click: TODOS_TOGGLE_ACTION }, onAction: toggle } : {}),
				});
				return new UiNode("col", { role: "zeta.sidebar.todos", children: [header, tree] });
			},
		},
		{
			id: "btw",
			title: M.btwQueueTitle,
			order: 15,
			build: () => {
				const count = btwQueueUnread();
				const badge = btwQueueBadge(count);
				// The entry appears with the first unread question and leaves once
				// the queue is read: it is a notification, not a permanent panel.
				if (!badge) return null;
				return new UiNode("text", {
					text: `${badge} ${M.btwQueueTitle} · ${M.btwQueueUnreadFmt(count)}`,
					tone: "accent",
					role: "zeta.sidebar.btw",
					truncate: "end",
					title: M.btwQueueTitle,
					actions: { click: BTW_QUEUE_ACTION },
					onAction: (act: string) => {
						if (act === BTW_QUEUE_ACTION) sources.openBtwQueue?.();
					},
				});
			},
		},
		{
			id: "subagents",
			title: M.sidebarSubagents,
			order: 20,
			build: () => {
				const panel = subagentPanel(sources.subagents);
				if (!panel) return null;
				return new UiNode("col", {
					role: "zeta.sidebar.subagents",
					children: [
						row(panel.header, "muted", "zeta.sidebar.subagents.header"),
						...panel.rows.map(session => {
							const progress = session.progress;
							const running = session.status === "active";
							return new UiNode("agent", {
								key: session.id,
								role: "zeta.sidebar.subagents.item",
								name: session.label,
								status: agentStatus[session.status],
								task: progress?.stage ?? session.description ?? progress?.assignment,
								tool:
									running && progress?.currentTool
										? {
												name: progress.currentTool,
												intent: progress.currentToolIntent
													? toolIntentLabel(progress.currentToolIntent)
													: undefined,
											}
										: undefined,
								stats:
									running && progress?.completionPercent !== undefined
										? { done: progress.completionPercent / 100 }
										: undefined,
								actions: sources.openSubagentActivity ? { click: "activity" } : undefined,
								onAction: (act: string) => {
									if (act === "activity") sources.openSubagentActivity?.(session.id);
								},
							});
						}),
					],
				});
			},
		},
		{
			id: "mcp",
			title: "MCP",
			order: 30,
			build: () => {
				const panel = mcpPanel(sources.mcp);
				if (!panel) return null;
				const counts = panel.counts.map(entry => `${entry.glyph}${entry.count}`).join("  ");
				return new UiNode("col", {
					role: "zeta.sidebar.mcp",
					children: [
						row(panel.header, "muted", "zeta.sidebar.mcp.header"),
						row(counts, "muted", "zeta.sidebar.mcp.counts"),
					],
				});
			},
		},
		{
			id: "git",
			title: "Git",
			order: 40,
			build: () => {
				const snapshot = sources.git?.();
				if (!snapshot) return null;
				const panel = gitPanel(snapshot);
				const children: JSXNode[] = [
					row(panel.header, "muted", "zeta.sidebar.git.header"),
					row(
						panel.counts.map(entry => entry.label).join(" ") || "clean",
						panel.counts.length > 0 ? "warning" : "muted",
						"zeta.sidebar.git.count",
					),
				];
				for (const commit of panel.commits) {
					const label = `${commit.shortSha} ${commit.age} ${commit.subject}`;
					children.push(
						new UiNode("text", {
							text: label,
							tone: "muted",
							role: "zeta.sidebar.git.commit",
							truncate: "end",
							// The rail is fixed-width: hover is where the untruncated
							// row (and its full subject) stays discoverable.
							title: label,
							...(sources.openCommit
								? {
										actions: { click: GIT_COMMIT_ACTION },
										onAction: (act: string) => {
											if (act === GIT_COMMIT_ACTION) sources.openCommit?.(commit.shortSha);
										},
									}
								: {}),
						}),
					);
				}
				return new UiNode("col", { role: "zeta.sidebar.git", children });
			},
		},
	];
}

interface RegisteredWidget {
	widget: SidebarWidget;
	/** Built-ins ignore the `tui.sidebarWidgets` gate. */
	builtin: boolean;
}

/**
 * The sidebar's widget registry and node builder. A host renders
 * {@link build} into its own slot; the tree is plain TSP nodes.
 */
export class SidebarComponent {
	#widgets = new Map<string, RegisteredWidget>();
	/**
	 * The rail's plan fold, held per session and read on every build: false
	 * shows the dock HUD's stage window, true every stage with every task.
	 */
	readonly #todosExpanded = signal(false);

	constructor(sources: SidebarSources) {
		const todos: SidebarTodoFold = {
			expanded: this.#todosExpanded,
			toggle: () => {
				this.#todosExpanded.update(expanded => !expanded);
			},
		};
		for (const widget of createBuiltinWidgets(sources, todos)) {
			this.#widgets.set(widget.id, { widget, builtin: true });
		}
	}

	/**
	 * Register a widget. Registration is synchronous and re-registering an id
	 * replaces the previous widget; `build` runs synchronously on every frame,
	 * so it must never perform IO. Third-party widgets render only while the
	 * `tui.sidebar.widgets` setting is on; the built-ins are unaffected.
	 */
	registerWidget(widget: SidebarWidget): void {
		this.#widgets.set(widget.id, { widget, builtin: false });
	}

	/** Remove a previously registered widget; unknown ids are ignored. */
	unregisterWidget(id: string): void {
		this.#widgets.delete(id);
	}

	/** Widgets drawn this frame, ordered: built-ins always, third-party by setting. */
	#sortedWidgets(): SidebarWidget[] {
		const thirdPartyAllowed = cfgTuiSidebarWidgets.get(settings);
		return [...this.#widgets.values()]
			.filter(entry => entry.builtin || thirdPartyAllowed)
			.map(entry => entry.widget)
			.sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
	}

	/**
	 * The sidebar's node tree for this frame: each visible widget's node, a
	 * muted rule between adjacent widgets, or `null` when nothing is visible.
	 */
	build(ctx: SegmentContext): UiNode | null {
		const children: JSXNode[] = [];
		for (const widget of this.#sortedWidgets()) {
			let built: JSXNode | null;
			try {
				built = widget.build(ctx);
			} catch {
				// A throwing third-party widget must not take down the frame;
				// skip its node for this build.
				continue;
			}
			if (built === null || built === undefined) continue;
			if (children.length > 0) {
				children.push(new UiNode("rule", { role: "zeta.sidebar.separator", tone: "muted" }));
			}
			children.push(built);
		}
		if (children.length === 0) return null;
		return new UiNode("col", { role: "zeta.sidebar", gap: "xs", children });
	}
}
