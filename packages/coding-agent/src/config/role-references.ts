/**
 * Role-reference checks used before deleting/renaming a custom purpose role.
 *
 * A custom role is referenced by an agent definition's `model` list, by the
 * canonical `modelAgents` identity, or by the legacy `task.agentModelOverrides`
 * overlay. Deleting the role without clearing those leaves the agent pointing
 * at a missing role; the runtime must surface that explicitly instead of
 * silently falling back to `default`.
 */
import { isRecord } from "@linxiraos/pi-utils";

export interface AgentRoleReferenceRow {
	readonly name: string;
	/** Agent definition `model` selectors (`@role`, `pi/role`, or exact). */
	readonly model?: ReadonlyArray<string> | undefined;
}

/** Role alias selectors that name `roleId`, with an optional thinking suffix. */
export function roleAliasTokens(roleId: string): string[] {
	return [`@${roleId}`, `pi/${roleId}`];
}

/** Whether a selector is exactly this role alias (an optional `:thinking` suffix is allowed). */
export function selectorNamesRole(selector: string | undefined, roleId: string): boolean {
	const value = selector?.trim();
	if (!value) return false;
	for (const token of roleAliasTokens(roleId)) {
		if (value === token || value.startsWith(`${token}:`)) return true;
	}
	return false;
}

function overrideSelectors(raw: unknown): string[] {
	if (typeof raw === "string") return [raw];
	if (Array.isArray(raw)) {
		return raw.filter((entry): entry is string => typeof entry === "string");
	}
	if (!isRecord(raw)) return [];
	const selectors: string[] = [];
	if (typeof raw.model === "string") selectors.push(raw.model);
	if (Array.isArray(raw.fallback)) {
		for (const entry of raw.fallback) {
			if (typeof entry === "string") selectors.push(entry);
		}
	}
	return selectors;
}

/** Names of agents whose definition or per-agent override references `roleId`. */
export function findAgentRoleReferences(
	agents: ReadonlyArray<AgentRoleReferenceRow>,
	overrides: Readonly<Record<string, unknown>>,
	roleId: string,
	modelAgents: Readonly<Record<string, unknown>> = {},
): string[] {
	const names: string[] = [];
	for (const agent of agents) {
		const selectors = [
			...(agent.model ?? []),
			...overrideSelectors(overrides[agent.name]),
			...overrideSelectors(modelAgents[agent.name]),
		];
		if (selectors.some(selector => selectorNamesRole(selector, roleId))) {
			names.push(agent.name);
		}
	}
	return names.sort((left, right) => left.localeCompare(right));
}

/** Names of `modelRoles` keys whose selector delegates to this role alias. */
export function findRoleAssignmentReferences(roles: Readonly<Record<string, unknown>>, roleId: string): string[] {
	const names: string[] = [];
	for (const [name, value] of Object.entries(roles)) {
		if (typeof value === "string" && selectorNamesRole(value, roleId)) names.push(name);
	}
	return names.sort((left, right) => left.localeCompare(right));
}
