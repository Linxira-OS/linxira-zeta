/**
 * Web Gateway — the active Team Hub a backend-owned session exposes.
 *
 * The attached TUI cannot project its own Team: Vibe workers, room membership
 * and the room log live in the backend process. This module is the backend
 * half of the attach `get_team_hub` / `post_team_room` commands. It reads the
 * same `projectActiveTeamHub` projection the local Team workspace uses and
 * posts only as the session's captured owner, never as a named worker.
 *
 * This is the active Team product; it has no legacy database fallback.
 */

import type { ActiveTeamHubSnapshot } from "../../modes/view-model/overlays/active-team-hub";
import { AgentRegistry, MAIN_AGENT_ID } from "../../registry/agent-registry";
import { VibeSessionRegistry, type VibeOwnerScope } from "../../vibe/runtime";
import { projectActiveTeamHub } from "../../vibe/team-hub-data";
import { ensureLeader, isActiveTeamScope, post, snapshot } from "../../vibe/team-rooms";

/** The `AgentSession` surface the Team Hub needs; tests use a plain stub. */
export interface TeamHubSession {
	getAgentId(): string | undefined;
	getTeamModeState(): { enabled: boolean } | undefined;
	readonly sessionManager: {
		getSessionId(): string;
		getSessionFile(): string | null | undefined;
	};
}

/** Why the backend has no projection to send; the client renders this verbatim. */
export type BackendTeamHubInactiveReason = "not-in-team-mode" | "no-active-team";

/** One backend Team Hub read: a live projection or an explicit absence. */
export type BackendTeamHubRead =
	| { readonly active: true; readonly snapshot: ActiveTeamHubSnapshot }
	| { readonly active: false; readonly reason: BackendTeamHubInactiveReason };

/** The Team scope this session entered; never inferred from cwd or the legacy DB. */
function ownerScope(session: TeamHubSession): VibeOwnerScope | undefined {
	const parentSessionId = session.sessionManager.getSessionId();
	if (!parentSessionId) return undefined;
	const source = {
		getAgentId: () => session.getAgentId() ?? MAIN_AGENT_ID,
		getSessionId: () => parentSessionId,
		getSessionFile: () => session.sessionManager.getSessionFile() ?? null,
	};
	const registry = VibeSessionRegistry.global();
	let scope: VibeOwnerScope;
	try {
		scope = registry.ownerScope(source);
	} catch {
		return undefined;
	}
	return registry.ownsScope(source, scope) ? scope : undefined;
}

/**
 * Project this backend session's active Team. An inactive session returns an
 * explicit reason instead of an empty projection, so the attached client can
 * say why it has no Hub rather than substitute a local database.
 */
export function readBackendTeamHub(session: TeamHubSession): BackendTeamHubRead {
	if (session.getTeamModeState()?.enabled !== true) return { active: false, reason: "not-in-team-mode" };
	const scope = ownerScope(session);
	if (scope === undefined || !isActiveTeamScope(scope)) return { active: false, reason: "no-active-team" };
	try {
		ensureLeader(scope);
	} catch {
		// The snapshot below still exposes the existing rooms; the next Hub read retries.
	}
	const rooms = snapshot(scope, { limit: 100 });
	const activeOwnerSessionId = VibeSessionRegistry.global().activeTeamHolder(scope);
	return {
		active: true,
		snapshot: projectActiveTeamHub(
			rooms,
			VibeSessionRegistry.global().view(scope),
			AgentRegistry.global(),
			activeOwnerSessionId === undefined ? {} : { activeOwnerSessionId },
		),
	};
}

/** Post as the session's owner into one of its live Team rooms. */
export async function postBackendTeamRoom(
	session: TeamHubSession,
	body: string,
	room: "team" | "mains" | "leader",
	targets?: readonly string[],
): Promise<{ readonly seq: number }> {
	if (session.getTeamModeState()?.enabled !== true) {
		throw new Error("Team mode is not active on this backend session.");
	}
	const scope = ownerScope(session);
	if (scope === undefined || !isActiveTeamScope(scope)) {
		throw new Error("This backend session has no active Team.");
	}
	const result = await post(scope, scope.ownerId, body, room, targets);
	return { seq: result.event.seq };
}
