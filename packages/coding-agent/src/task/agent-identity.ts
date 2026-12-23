/**
 * Task-boundary model identity resolution.
 *
 * A subagent gets its model from `modelAgents` when that setting names it,
 * with an optional effort and fallback chain. Absent fields fall through to
 * the legacy `task.agentModelOverrides` map, the agent definition, and then
 * the parent/role fallback so existing configuration keeps working.
 * Vibe/Team target names (`worker`, `reviewer`) use the same surface.
 */

import { isRecord } from "@linxiraos/pi-utils";
import { normalizeModelPatternList, resolveConfiguredModelPatterns } from "../config/model-resolver";
import { formatModelRoleAlias } from "../config/model-roles";
import type { ModelAgentConfig, ModelAgentIdentity } from "../config/model-settings";
import type { Settings } from "../config/settings";
import {
	type ModelTargetResolutionOptions,
	type ResolvedModelTarget,
	resolveModelTargetIdentity,
} from "../session/model-controls";
import type { ConfiguredThinkingLevel } from "../utils/render-utils";
import type { ToolSession } from "../tools";
import { cfgTaskAgentModelOverrides } from "./settings";

/** Machine-readable task refusal raised when a deployment scenario cannot be satisfied. */
export const SCENARIO_BOUNDARY_ERROR = "scenario_boundary";

/** A scenario boundary refusal with the details a task result should surface. */
export class TaskScenarioBoundaryError extends Error {
	readonly code = SCENARIO_BOUNDARY_ERROR;

	constructor(
		agentName: string,
		refusal: { readonly scenario: string; readonly boundary: string; readonly reason?: string },
	) {
		const reason = refusal.reason ?? "no candidate model fits the boundary";
		super(
			`${SCENARIO_BOUNDARY_ERROR}: agent "${agentName}" has no model within the "${refusal.boundary}" data boundary required by scenario "${refusal.scenario}" (${reason}). Configure an in-boundary model, remove the agent from modelScenarios.${refusal.scenario}.allowedAgents, or set failClosed: false.`,
		);
		this.name = "TaskScenarioBoundaryError";
	}
}

/** Which per-target configuration supplied an effective agent's primary model. */
export type AgentModelOverrideSource = "modelAgents" | "task.agentModelOverrides";

export interface TaskAgentIdentity {
	/** Explicit `modelAgents` model; absent keeps the legacy source. */
	readonly model?: string;
	/** Mapped role selector for a Vibe/Team target, used only when no legacy override exists. */
	readonly teamModel?: string;
	/** Legacy `task.agentModelOverrides` selector when non-empty and resolvable. */
	readonly legacyModel?: string;
	/** Explicit effort from `modelAgents`; absent keeps the agent/default effort. */
	readonly thinkingLevel?: ConfiguredThinkingLevel;
	/** Presence replaces inherited role/default fallbacks; an empty array disables them. */
	readonly fallback?: readonly string[];
}

/** Active Vibe mode from a ToolSession, used for `fallbackScopes.mode`. */
export function taskAgentMode(session: ToolSession): string | undefined {
	const host = session as ToolSession & { getVibeModeState?: () => { enabled?: boolean } | undefined };
	return host.getVibeModeState?.()?.enabled === true ? "vibe" : undefined;
}

/** Bundled definition a Vibe/Team target reuses when no agent of that name exists. */
export const TEAM_TARGET_BASE_AGENTS = {
	worker: "task",
	reviewer: "reviewer",
} as const;
export type TaskTeamTarget = keyof typeof TEAM_TARGET_BASE_AGENTS;

/** Base agent definition for a Vibe/Team target, or undefined for a normal agent name. */
export function teamTargetBaseAgent(agentName: string): string | undefined {
	const lowered = agentName.trim().toLowerCase();
	return Object.hasOwn(TEAM_TARGET_BASE_AGENTS, lowered)
		? TEAM_TARGET_BASE_AGENTS[lowered as TaskTeamTarget]
		: undefined;
}

function rawLegacyPatterns(value: unknown): string[] | undefined {
	if (typeof value === "string") {
		const patterns = normalizeModelPatternList(value);
		return patterns.length > 0 ? patterns : undefined;
	}
	if (Array.isArray(value)) {
		const strings = value.filter((entry): entry is string => typeof entry === "string");
		const patterns = normalizeModelPatternList(strings);
		return patterns.length > 0 ? patterns : undefined;
	}
	return undefined;
}

/** Legacy override selector text, or undefined when empty or expanding to no pattern. */
function legacyModelSelector(settings: Settings, value: unknown): string | undefined {
	const patterns = rawLegacyPatterns(value);
	if (!patterns) return undefined;
	if (resolveConfiguredModelPatterns(patterns, settings).length === 0) return undefined;
	return patterns.join(",");
}

/** Resolve the config-plane identity overlay for one task/Vibe spawn. */
export function resolveTaskAgentIdentity(
	settings: Settings,
	agentName: string,
	mode?: string,
	options: { useTeamRole?: boolean; role?: string } = {},
): TaskAgentIdentity {
	const target = resolveModelTargetIdentity(settings, agentName, {
		...(mode === undefined ? {} : { mode }),
		...(options.role === undefined ? {} : { role: options.role }),
	});
	// Only a virtual Vibe/Team target borrows its mapped role. A real agent
	// definition keeps its own model source, so adding these targets never
	// reinterprets an existing agent.
	const model = target.source === "agent" ? target.selector : undefined;
	// Resolve through the alias so the child's fallback chain is keyed off the
	// role, even when `modelRoles` assigned that role a concrete selector.
	const teamModel = options.useTeamRole === true ? formatModelRoleAlias(target.role) : undefined;
	// The legacy retry chain stays with the executor's existing inheritance path;
	// every explicitly scoped chain here replaces it for this agent.
	const fallback =
		target.fallbackSource === undefined || target.fallbackSource === "legacy-retry" ? undefined : target.fallback;
	const overrides = cfgTaskAgentModelOverrides.get(settings);
	const name = agentName.trim();
	const legacyRaw = Object.hasOwn(overrides, name) ? overrides[name] : undefined;
	const legacyModel = legacyModelSelector(settings, legacyRaw);
	return {
		...(model === undefined ? {} : { model }),
		...(teamModel === undefined ? {} : { teamModel }),
		...(legacyModel === undefined ? {} : { legacyModel }),
		...(target.thinkingLevel === undefined ? {} : { thinkingLevel: target.thinkingLevel }),
		...(fallback === undefined ? {} : { fallback }),
	};
}

/** An already-resolved target with the legacy compatibility overlay applied. */
export interface EffectiveAgentModelTarget extends ResolvedModelTarget {
	/** Which per-target setting supplied the primary model, when either did. */
	readonly overrideSource?: AgentModelOverrideSource;
}

/**
 * Resolve an agent or Vibe/Team target the way task dispatch does: canonical
 * `modelAgents` first, then the legacy `task.agentModelOverrides` map, then
 * the mapped role selector/alias.
 */
export function resolveEffectiveAgentModelTarget(
	settings: Settings,
	target: string,
	options: ModelTargetResolutionOptions = {},
): EffectiveAgentModelTarget {
	const base = resolveModelTargetIdentity(settings, target, options);
	if (base.source === "agent") return { ...base, overrideSource: "modelAgents" };
	const overrides = cfgTaskAgentModelOverrides.get(settings);
	const name = base.target;
	const legacyRaw = Object.hasOwn(overrides, name) ? overrides[name] : undefined;
	const selector = legacyModelSelector(settings, legacyRaw);
	if (selector === undefined) return base;
	return {
		...base,
		selector,
		source: "agent",
		overrideSource: "task.agentModelOverrides",
	};
}

function readConfiguredModelAgents(
	modelAgents: Readonly<Record<string, unknown>> | undefined,
	target: string,
): unknown {
	if (modelAgents === undefined) return undefined;
	if (Object.hasOwn(modelAgents, target)) return modelAgents[target];
	const lowered = target.toLowerCase();
	return lowered !== target && Object.hasOwn(modelAgents, lowered) ? modelAgents[lowered] : undefined;
}

function modelSelectorFromConfig(value: unknown): string | undefined {
	if (typeof value === "string") return value.trim() || undefined;
	if (!isRecord(value) || typeof value.model !== "string") return undefined;
	return value.model.trim() || undefined;
}

/**
 * Effective per-agent model override text for read-only surfaces (Agents Hub
 * and pages). Mirrors task precedence: canonical `modelAgents` model, then
 * the legacy `task.agentModelOverrides` entry. Empty values are ignored.
 */
export function effectiveAgentModelOverride(
	modelAgents: Readonly<Record<string, unknown>> | undefined,
	legacyOverrides: Readonly<Record<string, unknown>> | undefined,
	target: string,
): string | undefined {
	const name = target.trim();
	if (name === "") return undefined;
	const canonical = modelSelectorFromConfig(readConfiguredModelAgents(modelAgents, name));
	if (canonical !== undefined) return canonical;
	if (legacyOverrides === undefined) return undefined;
	const raw = Object.hasOwn(legacyOverrides, name) ? legacyOverrides[name] : undefined;
	const patterns = rawLegacyPatterns(raw);
	return patterns?.join(",");
}

/**
 * Apply a UI model-override write to the canonical `modelAgents` entry,
 * preserving its other identity fields and migrating/removing the agent's
 * legacy `task.agentModelOverrides` entry. `null` clears the model field while
 * keeping thinking/fallback configuration.
 */
export function updateModelAgentEntry(current: unknown, value: string | undefined): ModelAgentConfig | undefined {
	if (value === undefined) {
		if (!isRecord(current)) return undefined;
		const { model: _removed, ...rest } = current;
		return Object.keys(rest).length > 0 ? (rest as ModelAgentIdentity) : undefined;
	}
	const trimmed = value.trim();
	if (trimmed === "") return updateModelAgentEntry(current, undefined);
	if (isRecord(current)) return { ...(current as ModelAgentIdentity), model: trimmed };
	return trimmed;
}

export interface AgentModelOverrideWriteResult {
	readonly modelAgents: Record<string, unknown>;
	readonly legacyOverrides: Record<string, unknown>;
	readonly changed: boolean;
}

/** Pure map edit shared by pages operations for one `overrideModel` write. */
export function applyAgentModelOverrideWrite(
	modelAgents: Readonly<Record<string, unknown>>,
	legacyOverrides: Readonly<Record<string, unknown>>,
	agentName: string,
	value: string | null,
): AgentModelOverrideWriteResult {
	const nextModelAgents = { ...modelAgents };
	const nextLegacy = { ...legacyOverrides };
	const hadModelAgent = Object.hasOwn(nextModelAgents, agentName);
	const current = hadModelAgent ? nextModelAgents[agentName] : undefined;
	const nextEntry = updateModelAgentEntry(current, value ?? undefined);
	if (nextEntry === undefined) delete nextModelAgents[agentName];
	else nextModelAgents[agentName] = nextEntry;
	const hadLegacy = Object.hasOwn(nextLegacy, agentName);
	if (hadLegacy) delete nextLegacy[agentName];
	const hasModelAgent = Object.hasOwn(nextModelAgents, agentName);
	const changed =
		hadLegacy ||
		hadModelAgent !== hasModelAgent ||
		JSON.stringify(current) !== JSON.stringify(nextModelAgents[agentName]);
	return { modelAgents: nextModelAgents, legacyOverrides: nextLegacy, changed };
}
