/**
 * The canonical action ids the shared controls and agent links emit
 * (ADR-0207 D8). No renderer may spell one inline: the page imports the
 * constant (or the builder) so every surface names the same target, and the
 * old divergent spellings (`subagents.*`, `agents.open`, `focus:<id>`) have
 * no aliases.
 *
 * The closed-sidebar HUD also emits its own toggle ids; they share this one
 * vocabulary so the interactive-mode handler table stays the only router.
 */

/** A plain button's click when the page sets no more specific `actions.click`. */
export const CLICK_ACTION = "click";

/** Close a sheet or subpage through the one overlay close handler (ADR-0207 D9). */
export const OVERLAY_CLOSE_ACTION = "overlay.close";

/** Fold or unfold a `zeta.ui.card` from its header. */
export const CARD_TOGGLE_ACTION = "card.toggle";

/** Open the Agent Hub on its Agents section (header, pill, sidebar header). */
export const AGENTS_HUB_OPEN = "agents.hub.open";

/** Alias kept for the component contract's verb form. */
export const AGENTS_HUB_ACTION = AGENTS_HUB_OPEN;

/** Prefix of one agent's row: `agents.agent.open:<id>` opens its activity. */
export const AGENTS_AGENT_OPEN = "agents.agent.open:";

/** Alias kept for the component contract's prefix form. */
const AGENTS_AGENT_PREFIX = AGENTS_AGENT_OPEN;

/** The closed sidebar's TODO half: a click pins or unpins its stage window. */
export const HUD_BOTTOM_TODO_TOGGLE = "hud.bottom.todo.toggle";

/** The closed sidebar's agents half: a click pins or unpins the full agent list. */
export const HUD_BOTTOM_AGENTS_TOGGLE = "hud.bottom.agents.toggle";

/** The pinned-agents HUD's `… n more` expander. */
export const HUD_SUBAGENTS_TOGGLE = "hud.subagents.toggle";

/** Open one agent's page in the Agent Hub. */
export function agentOpenAction(id: string): string {
	return `${AGENTS_AGENT_PREFIX}${id}`;
}

/** The agent id an `agents.agent.open:<id>` action names, else undefined. */
export function agentOpenActionId(action: string): string | undefined {
	return action.startsWith(AGENTS_AGENT_PREFIX) ? action.slice(AGENTS_AGENT_PREFIX.length) : undefined;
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
