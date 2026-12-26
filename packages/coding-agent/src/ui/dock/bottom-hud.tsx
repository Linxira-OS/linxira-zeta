/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The closed sidebar's bottom HUD (`bottomHud` slot): the plan on the left,
 * running agents on the right, in one composite row. The terminal look paints
 * the two halves 50/50 with a one-cell gap, stacks them under 60 columns and
 * keeps only their headers under 40 (`src/ui/styles/dock/bottom-hud.ts`).
 *
 * - Left, `zeta.hud.bottom.todo`: the plan as a summary, `TODO 2/5 · current
 *   task`, over the dock's stage window (`todoWindow`). Folded it is the
 *   summary row; the pointer peeks the active stage's tasks without replaying
 *   the transcript, and a click pins the window open. A short terminal folds
 *   the plan into the status row instead (`TodoHudModel.compact`).
 * - Right, `zeta.hud.bottom.agents`: `Subagents · 2 running` over one row per
 *   running agent (the dock's agent tree). Folded it lists three; a click on
 *   the half pins the whole list. The header sends `agents.hub.open`; a row
 *   sends `agents.agent.open:<id>`.
 *
 * Both halves are ordinary `col` children with standard `row`/`tree`/`agent`
 * nodes, so TSP renders the same tree and loses nothing.
 */
import { type JSXNode, nativeRendering, signal } from "@linxiraos/pi-tui";
import type { TspPropNode } from "@linxiraos/pi-wire";
import { M } from "../../i18n";
import {
	AGENTS_HUB_OPEN,
	agentOpenAction,
	HUD_BOTTOM_AGENTS_TOGGLE,
	HUD_BOTTOM_TODO_TOGGLE,
	parseAgentAction,
} from "../components/actions";
import { type SubagentHudModel, subagentLayout } from "./subagents";
import { nextTodo, type TodoHudModel, todoTreeNodes } from "./todo";
import "../styles/dock";

/** The composite HUD's state: both source models plus one fold pin per half. */
export class BottomHudModel {
	/** The plan's half. */
	readonly todo: TodoHudModel;
	/** The agents' half. */
	readonly agents: SubagentHudModel;
	/** A click on the TODO half pins its stage window open. */
	readonly todoPinned = signal(false);
	/** A click on the agents half pins the whole agent list. */
	readonly agentsPinned = signal(false);

	constructor(todo: TodoHudModel, agents: SubagentHudModel) {
		this.todo = todo;
		this.agents = agents;
	}

	toggleTodo(): void {
		this.todoPinned.update(pinned => !pinned);
	}

	toggleAgents(): void {
		this.agentsPinned.update(pinned => !pinned);
	}
}

/** The plan's half: the summary row over the stage window the composite crops. */
function TodoHalf(model: BottomHudModel): JSXNode {
	return () => {
		const view = model.todo.window();
		if (!view || model.todo.compact()) return undefined;
		const next = nextTodo(view.phases);
		const owner = model.todo.ownerLabel();
		const native = nativeRendering();
		const pinned = model.todoPinned();
		// The terminal look crops its own painted rows for the peek; a native host
		// folds the tree and shows the same window on the half's hover card.
		const peek: TspPropNode | undefined = native ? { k: "tree", p: { nodes: todoTreeNodes(view) } } : undefined;
		return (
			<col
				key="todo"
				role="zeta.hud.bottom.todo"
				actions={{ click: HUD_BOTTOM_TODO_TOGGLE }}
				title={next ? `${view.closed}/${view.total} ${next.content}` : `${view.closed}/${view.total}`}
				hovercard={peek}
			>
				<row key="header" role="zeta.hud.bottom.todo.header" gap="xs" align="center">
					<text key="title" spans={[{ t: "TODO", s: "accent strong" }]} wrap="none" />
					<text key="count" spans={[{ t: `${view.closed}/${view.total}`, s: "dim" }]} wrap="none" />
					{owner && <text key="owner" spans={[{ t: `· ${owner}`, s: "dim" }]} wrap="none" />}
					{next && <text key="dot" spans={[{ t: "·", s: "dim" }]} wrap="none" />}
					{next && (
						<text
							key="task"
							spans={[{ t: next.content, s: next.status === "in_progress" ? "accent" : "dim" }]}
							wrap="none"
							truncate="end"
						/>
					)}
				</row>
				<tree
					key="tree"
					role="zeta.hud.bottom.todo.tree"
					hidden={native && !pinned ? true : undefined}
					nodes={todoTreeNodes(view)}
				/>
			</col>
		);
	};
}

/** The agents' half: a hub header over the running agents, folded to three. */
function AgentsHalf(model: BottomHudModel): JSXNode {
	return () => {
		const entries = model.agents.entries();
		if (entries.length === 0) return undefined;
		const layout = subagentLayout(entries.length, model.agents.expanded() || model.agentsPinned());
		return (
			<col key="agents" role="zeta.hud.bottom.agents" actions={{ click: HUD_BOTTOM_AGENTS_TOGGLE }}>
				<row
					key="header"
					role="zeta.hud.bottom.agents.header"
					gap="xs"
					align="center"
					actions={{ click: AGENTS_HUB_OPEN }}
					title={M.agentHubTitle}
					aria={M.agentHubTitle}
				>
					<text key="title" spans={[{ t: M.sidebarSubagents, s: "accent strong" }]} wrap="none" />
					<text key="count" spans={[{ t: `· ${entries.length} ${M.sidebarRunning}`, s: "dim" }]} wrap="none" />
				</row>
				{entries.slice(0, layout.items).map(entry => (
					<agent
						key={entry.id}
						name={entry.displayId}
						status={entry.activity ?? "running"}
						task={entry.stage ?? entry.description ?? entry.preview}
						tool={entry.call?.live ? { name: entry.call.tool, intent: entry.call.detail } : undefined}
						stats={entry.completionPercent === undefined ? undefined : { done: entry.completionPercent / 100 }}
						actions={{ click: agentOpenAction(entry.id) }}
						aria={`Open ${entry.displayId}`}
					/>
				))}
				{layout.toggle && (
					<button
						key="more"
						text={
							layout.toggle === "expand"
								? M.sidebarMoreAgentsFmt(entries.length - layout.items)
								: M.sidebarFewerAgents
						}
						actions={{ click: HUD_BOTTOM_AGENTS_TOGGLE }}
					/>
				)}
			</col>
		);
	};
}

/** See the module docs. */
export function BottomHud(props: { readonly todo: TodoHudModel; readonly agents: SubagentHudModel }): JSXNode {
	const model = new BottomHudModel(props.todo, props.agents);
	const todo = TodoHalf(model);
	const agents = AgentsHalf(model);
	return () => (
		<row
			role="zeta.hud.bottom"
			term={{ bottomHud: model }}
			onAction={(act: string) => {
				const target = parseAgentAction(act);
				if (target) {
					if ("hub" in target) props.agents.onHub?.();
					else props.agents.onOpenAgent?.(target.agentId);
					return;
				}
				if (act === HUD_BOTTOM_TODO_TOGGLE) model.toggleTodo();
				else if (act === HUD_BOTTOM_AGENTS_TOGGLE) model.toggleAgents();
			}}
		>
			{todo}
			{agents}
		</row>
	);
}
