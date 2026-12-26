/**
 * Canonical control action ids (ADR-0207 D8): one vocabulary every surface
 * emits, the terminal and TSP alike. Renderers never invent an action string;
 * the interactive mode reads them through one table.
 */

/** The Agent Hub's title, pill and sidebar header: open the roster. */
export const AGENTS_HUB_OPEN = "agents.hub.open";

/** Prefix of one agent's row: `agents.agent.open:<id>` opens its activity. */
export const AGENTS_AGENT_OPEN = "agents.agent.open:";

/** The closed sidebar's TODO half: a click pins or unpins its stage window. */
export const HUD_BOTTOM_TODO_TOGGLE = "hud.bottom.todo.toggle";

/** The closed sidebar's agents half: a click pins or unpins the full agent list. */
export const HUD_BOTTOM_AGENTS_TOGGLE = "hud.bottom.agents.toggle";

/** The pinned-agents HUD's `… n more` expander. */
export const HUD_SUBAGENTS_TOGGLE = "hud.subagents.toggle";

/** The act a row for `id` emits. */
export function agentOpenAction(id: string): string {
	return `${AGENTS_AGENT_OPEN}${id}`;
}

/** What an agent-link action names, or undefined for any other action. */
export function parseAgentAction(act: string): { readonly hub: true } | { readonly agentId: string } | undefined {
	if (act === AGENTS_HUB_OPEN) return { hub: true };
	if (act.startsWith(AGENTS_AGENT_OPEN)) {
		const agentId = act.slice(AGENTS_AGENT_OPEN.length);
		return agentId === "" ? undefined : { agentId };
	}
	return undefined;
}
