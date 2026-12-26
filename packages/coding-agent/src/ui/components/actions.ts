/**
 * The canonical action ids the shared controls and agent links emit
 * (ADR-0207 D8). No renderer may spell one inline: the page imports the
 * constant (or the builder) so every surface names the same target, and the
 * old divergent spellings (`subagents.*`, `agents.open`, `focus:<id>`) have
 * no aliases.
 */

/** A plain button's click when the page sets no more specific `actions.click`. */
export const CLICK_ACTION = "click";

/** Close a sheet or subpage through the one overlay close handler (ADR-0207 D9). */
export const OVERLAY_CLOSE_ACTION = "overlay.close";

/** Fold or unfold a `zeta.ui.card` from its header. */
export const CARD_TOGGLE_ACTION = "card.toggle";

/** Open the Agent Hub on its Agents section (header, pill, sidebar header). */
export const AGENTS_HUB_ACTION = "agents.hub.open";

/** Prefix of a specific agent's open action. */
const AGENTS_AGENT_PREFIX = "agents.agent.open:";

/** Open one agent's page in the Agent Hub. */
export function agentOpenAction(id: string): string {
	return `${AGENTS_AGENT_PREFIX}${id}`;
}

/** The agent id an `agents.agent.open:<id>` action names, else undefined. */
export function agentOpenActionId(action: string): string | undefined {
	return action.startsWith(AGENTS_AGENT_PREFIX) ? action.slice(AGENTS_AGENT_PREFIX.length) : undefined;
}
