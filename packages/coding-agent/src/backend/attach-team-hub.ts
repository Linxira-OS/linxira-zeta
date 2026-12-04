/**
 * Attach-side Team Hub source.
 *
 * The full TUI attached to a backend renders the same active Team workspace a
 * local session does, but every read and post must travel to the backend that
 * owns the Team. This source never falls back to the local Super Team database.
 */

import type { ActiveTeamHubSnapshot, ActiveTeamHubSource } from "../modes/view-model/overlays/active-team-hub";
import type { BackendTeamHubRead } from "../server/web-gateway/team-hub";

export type { BackendTeamHubRead } from "../server/web-gateway/team-hub";

/** The backend calls an attached Team Hub needs; `BackendAttachLink` implements them. */
export interface BackendTeamHubLink {
	readTeamHub(): Promise<BackendTeamHubRead>;
	postTeamRoom(body: string, room: "team" | "mains"): Promise<{ readonly seq: number }>;
}

/** The user-facing reason an attached session has no active Team Hub. */
export function attachedTeamHubInactiveMessage(reason: string): string {
	if (reason === "not-in-team-mode") {
		return "The attached backend session is not in Team mode. Enter /team on to enable it there; the local Super Team database is not this backend's active Team.";
	}
	if (reason === "no-active-team") {
		return "The attached backend session has no active Team. Enter /team on there first; the local Super Team database is not this backend's active Team.";
	}
	return "The attached backend session reported no active Team. The local Super Team database is not this backend's active Team.";
}

/**
 * Wrap one backend link as the active Team workspace source. `initial` is the
 * snapshot the caller already proved active; re-reading it once is harmless
 * but redundant, so the first `load` reuses it.
 */
export function createAttachedTeamHubSource(
	link: BackendTeamHubLink,
	initial?: ActiveTeamHubSnapshot,
): ActiveTeamHubSource {
	let pending = initial;
	return {
		async load() {
			if (pending !== undefined) {
				const snapshot = pending;
				pending = undefined;
				return snapshot;
			}
			const result = await link.readTeamHub();
			if (!result.active) throw new Error(attachedTeamHubInactiveMessage(result.reason));
			return result.snapshot;
		},
		post: (body, room) => link.postTeamRoom(body, room),
	};
}
