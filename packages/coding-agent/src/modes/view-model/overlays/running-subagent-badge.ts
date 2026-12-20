import { type AgentHubRegistry, type AgentRecordLike, MAIN_AGENT_ID } from "../../../registry/agent-hub-types";
import { sessionFileBelongsToRoot } from "../../../registry/persisted-agents";

/** A collab guest exposes its mirrored host roster under `agentRegistry`. */
interface AgentRegistryHolder {
	readonly agentRegistry: AgentHubRegistry;
}

function isAgentHubRegistry(value: unknown): value is AgentHubRegistry {
	return typeof value === "object" && value !== null && typeof (value as AgentHubRegistry).list === "function";
}

/** Local-session scope for the HUD/tray roster; omitted for a collab guest's host mirror. */
export interface RunningSubagentScope {
	/** Root transcript file of the open session. Undefined disables local root filtering. */
	rootSessionFile?: string;
	/** Root agent id of the open session (`Main` or its session id), when known. */
	rootAgentId?: string;
	/** This session's observer registry: file-less refs belong while observed here. */
	observers?: { getSession(id: string): unknown };
	/** Registry lookup used to trace file-less refs to the root that owns them. */
	getRef?: (id: string) => Pick<AgentRecordLike, "kind" | "parentId" | "sessionFile"> | undefined;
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

/**
 * The badge registry plus the scope that keeps a multi-root process honest: the
 * local/global registry is filtered to the open session's transcript tree and
 * its observed file-less agents, while a collab guest's mirror (the host's
 * full roster, whose transcript paths never sit under the guest's replica
 * session) is returned unfiltered.
 */
export function getRunningSubagentBadgeView(
	localRegistry: AgentHubRegistry | AgentRegistryHolder | undefined,
	globalRegistry: AgentHubRegistry,
	scope: RunningSubagentScope,
): { registry: AgentHubRegistry; scope: RunningSubagentScope } {
	const registry = getRunningSubagentBadgeRegistry(localRegistry, globalRegistry);
	const isGuestMirror =
		registry !== globalRegistry && localRegistry !== undefined && !isAgentHubRegistry(localRegistry);
	return { registry, scope: isGuestMirror ? {} : scope };
}

function normalizeRunningSubagentScope(
	scopeOrRoot: RunningSubagentScope | string | undefined,
	observers?: RunningSubagentScope["observers"],
): RunningSubagentScope {
	if (typeof scopeOrRoot === "string") {
		return { rootSessionFile: scopeOrRoot, ...(observers ? { observers } : {}) };
	}
	if (!scopeOrRoot) return observers ? { observers } : {};
	return observers && !scopeOrRoot.observers ? { ...scopeOrRoot, observers } : scopeOrRoot;
}

/** Whether `ref` belongs to the session scope: transcript under the root, or a file-less ref owned/observed here. */
export function isSubagentRefInScope(
	ref: Pick<AgentRecordLike, "id" | "sessionFile"> & { parentId?: string },
	scopeOrRoot: RunningSubagentScope | string = {},
	observers?: RunningSubagentScope["observers"],
): boolean {
	const scope = normalizeRunningSubagentScope(scopeOrRoot, observers);
	if (!scope.rootSessionFile) return true;
	if (ref.sessionFile) return sessionFileBelongsToRoot(ref.sessionFile, scope.rootSessionFile);
	if (scope.observers?.getSession(ref.id) !== undefined) return true;
	// File-less refs have no transcript path: trace their parent chain to the
	// root that owns them (an unregistered `Main` is the conventional local root;
	// a parentless synthetic ref has no foreign root claim).
	const seen = new Set<string>([ref.id]);
	let parentId = ref.parentId;
	while (parentId && !seen.has(parentId)) {
		seen.add(parentId);
		if (scope.rootAgentId !== undefined && parentId === scope.rootAgentId) return true;
		const parent = scope.getRef?.(parentId);
		if (!parent) return parentId === MAIN_AGENT_ID;
		if (parent.sessionFile) return sessionFileBelongsToRoot(parent.sessionFile, scope.rootSessionFile);
		if (parent.kind === "main") return false;
		parentId = parent.parentId;
	}
	return ref.parentId === undefined || ref.parentId === MAIN_AGENT_ID;
}

export function getRunningSubagentBadgeAgentIds(
	registry: AgentHubRegistry,
	scopeOrRoot?: RunningSubagentScope | string,
	observers?: RunningSubagentScope["observers"],
): string[] {
	const scope = normalizeRunningSubagentScope(scopeOrRoot, observers);
	return registry
		.list()
		.filter(ref => ref.kind === "sub" && ref.status === "running" && isSubagentRefInScope(ref, scope))
		.map(ref => ref.id);
}

/**
 * Agents the Agent Hub roster can show (every in-session registry ref but the
 * main session), whatever their status: finished, parked and killed subagents
 * stay inspectable after the last one stops running.
 */
export function getInspectableSubagentCount(
	registry: AgentHubRegistry,
	scopeOrRoot?: RunningSubagentScope | string,
	observers?: RunningSubagentScope["observers"],
): number {
	const scope = normalizeRunningSubagentScope(scopeOrRoot, observers);
	let count = 0;
	for (const ref of registry.list()) {
		if (ref.kind === "main" || ref.id === MAIN_AGENT_ID) continue;
		if (!isSubagentRefInScope(ref, scope)) continue;
		count++;
	}
	return count;
}
