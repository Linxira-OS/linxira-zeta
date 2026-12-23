/**
 * ADR-0147 ↔ ADR-0128 bridge: which bundled capability preset serves a Team
 * catalog role.
 *
 * A catalog role id and a bundled preset slug share one grammar
 * (`[a-z][a-z0-9-]{0,31}`), so the mapping is an exact slug match. A worker
 * spawned for a role that names a bundled preset receives that preset's task
 * contract, tool allowlist, spawn policy, and `requires-host-grants`
 * declarations. Without this, a `release-manager` role would silently run as an
 * unrestricted generic worker and the read-only default would not apply.
 *
 * Boundaries this mapping does not move:
 *
 * - Write authority and module scope stay in `.zeta/team.json`; the preset never
 *   widens a role's `write` flag or its project/module scopes. The lease guard
 *   enforces the catalog, and a `write: false` role stays read-only whatever
 *   tools its preset lists.
 * - `requires-host-grants` frontmatter only says which grants a preset *may*
 *   use. The concrete grants come from the host session, so a prompt or a
 *   catalog entry can never grant a remote push, tag, publish, or external send.
 * - Roles without a bundled preset keep the CLI tier agent (`sonic`/`task`).
 *
 * A per-group functional `coordinator` is deliberately absent: it depends on the
 * ADR-0091/0112 TeamPlan user-confirmation flow, and this module must not invent
 * a ranked manager role ahead of that surface.
 */
import { loadBundledAgents } from "../task/agents";
import type { AgentDefinition } from "../task/types";
import { isTeamSlug } from "./catalog";

/**
 * Bundled preset serving a Team catalog role id, or `undefined` when the role is
 * project-defined and must fall back to the CLI tier agent.
 */
export function presetForTeamRole(roleId: string | undefined): AgentDefinition | undefined {
	const slug = roleId?.trim().toLowerCase();
	if (!slug || !isTeamSlug(slug)) return undefined;
	return loadBundledAgents().find(agent => agent.name === slug);
}

/** Whether a catalog role id is served by a bundled capability preset. */
export function isPresetBackedRole(roleId: string | undefined): boolean {
	return presetForTeamRole(roleId) !== undefined;
}
