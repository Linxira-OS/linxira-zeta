import { type AgentHubRegistry, MAIN_AGENT_ID } from "../../../registry/agent-hub-types";

/** A collab guest exposes its mirrored host roster under `agentRegistry`. */
interface AgentRegistryHolder {
	readonly agentRegistry: AgentHubRegistry;
}

function isAgentHubRegistry(value: unknown): value is AgentHubRegistry {
	return typeof value === "object" && value !== null && typeof (value as AgentHubRegistry).list === "function";
}

/**
 * The roster the badge reads: the guest's mirror registry while a guest is
 * connected, otherwise the local/global registry. `localRegistry` is either a
 * registry or a collab guest; `globalRegistry` is the local fallback.
 */
export function getRunningSubagentBadgeRegistry(
	localRegistry: AgentHubRegistry | AgentRegistryHolder | undefined,
	globalRegistry: AgentHubRegistry,
): AgentHubRegistry {
	if (isAgentHubRegistry(localRegistry)) return localRegistry;
	if (localRegistry && isAgentHubRegistry(localRegistry.agentRegistry)) return localRegistry.agentRegistry;
	return globalRegistry;
}

export function getRunningSubagentBadgeAgentIds(registry: AgentHubRegistry): string[] {
	return registry
		.list()
		.filter(ref => ref.kind === "sub" && ref.status === "running")
		.map(ref => ref.id);
}

/**
 * Agents the Agent Hub roster can show (every registry ref but the main
 * session), whatever their status: finished, parked and killed subagents
 * stay inspectable after the last one stops running.
 */
export function getInspectableSubagentCount(registry: AgentHubRegistry): number {
	let count = 0;
	for (const ref of registry.list()) if (ref.id !== MAIN_AGENT_ID) count++;
	return count;
}
