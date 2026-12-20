/**
 * Session liveness mapping shared by the Resume picker and the host listing.
 *
 * Historical transcript outcome (`status`) never doubles as liveness. A row
 * carries `liveness` (live/dead/unknown), optional `activity` (running/waiting/
 * idle), and the source of the fact. Lease probes are tri-state: an unknown
 * probe never becomes dead.
 */
import type { BackendLiveAgent, BackendLiveSession, BackendSessionInfo } from "../../../backend/client";
import type { LiveAgentInfo, SessionActivity, SessionLiveness, SessionSelectorEntry } from "./session-selector";

/** The subset of a lease probe report used for liveness. */
export interface LeaseReportLike {
	readonly held: readonly string[];
	readonly unknown: readonly string[];
}

/** Apply local lease facts to picker rows; current-session activity is optional. */
export function applyLocalLeaseLiveness(
	entries: readonly SessionSelectorEntry[],
	report: LeaseReportLike,
	options: { readonly currentSessionFile?: string | null; readonly currentRunning?: boolean } = {},
): SessionSelectorEntry[] {
	const held = new Set(report.held);
	const unknown = new Set(report.unknown);
	return entries.map(entry => {
		const key = entry.segmentId ?? entry.id;
		const liveness: SessionLiveness = held.has(key) ? "live" : unknown.has(key) ? "unknown" : "dead";
		const current =
			options.currentSessionFile !== undefined &&
			options.currentSessionFile !== null &&
			entry.path === options.currentSessionFile &&
			held.has(key);
		const activity: SessionActivity | undefined = current ? (options.currentRunning ? "running" : "idle") : undefined;
		return {
			...entry,
			liveness,
			liveSource: liveness === "dead" ? "none" : "local-lease",
			...(activity ? { activity } : {}),
		};
	});
}

/** Liveness fields for a backend listing row, merging host wrapper, busy set, and lease flag. */
export function backendRowLiveness(
	info: Pick<BackendSessionInfo, "ownedExternally">,
	live: BackendLiveSession | undefined,
	running: boolean,
): Pick<SessionSelectorEntry, "liveness" | "activity" | "liveSource" | "liveClientCount" | "status"> {
	const activity = live?.activity ?? (running ? "running" : undefined);
	const source: NonNullable<SessionSelectorEntry["liveSource"]> = live
		? "host"
		: running
			? "host"
			: info.ownedExternally
				? "local-lease"
				: "none";
	const liveness: SessionLiveness = live || running || info.ownedExternally ? "live" : "dead";
	return {
		liveness,
		liveSource: source,
		status: activity === "running" ? "running" : undefined,
		...(activity ? { activity } : {}),
		...(live?.clientCount !== undefined ? { liveClientCount: live.clientCount } : {}),
	};
}

/** Merge a local lease fact into a backend row that otherwise looks dead/unknown. */
export function mergeLivenessFacts(
	primary: SessionSelectorEntry,
	fallback: SessionSelectorEntry,
): SessionSelectorEntry {
	const fallbackIsUseful = fallback.liveness === "live" || fallback.liveness === "unknown";
	const primaryIsAbsentOrDead = primary.liveness === undefined || primary.liveness === "dead";
	if (primaryIsAbsentOrDead && fallbackIsUseful) {
		return {
			...primary,
			liveness: fallback.liveness,
			liveSource: fallback.liveSource,
			...(primary.activity === undefined && fallback.activity !== undefined ? { activity: fallback.activity } : {}),
		};
	}
	if (primary.liveness === undefined && fallback.liveness !== undefined) {
		return { ...primary, liveness: fallback.liveness, liveSource: fallback.liveSource };
	}
	return primary;
}

/** Adapt a mesh/gateway agent record to the picker's live roster shape. */
export function toLiveAgentInfo(agent: BackendLiveAgent): LiveAgentInfo {
	return {
		id: agent.id,
		address: agent.address,
		role: agent.role,
		status: agent.status,
		local: agent.local,
		...(agent.workspaceId !== undefined ? { workspaceId: agent.workspaceId } : {}),
		...(agent.workspaceAlias !== undefined ? { workspaceAlias: agent.workspaceAlias } : {}),
		...(agent.workspaceRoot !== undefined ? { workspaceRoot: agent.workspaceRoot } : {}),
	};
}

/** Liveness dot semantics for the Resume UI. */
export function livenessGlyph(liveness: SessionLiveness | undefined): string {
	switch (liveness) {
		case "live":
			return "●";
		case "dead":
			return "○";
		case "unknown":
			return "·";
		default:
			return "";
	}
}

/** Liveness of a picker row, falling back to a legacy busy `status` only for older callers. */
export function selectorLiveness(
	session: Pick<SessionSelectorEntry, "liveness" | "status"> | undefined,
): SessionLiveness | undefined {
	if (!session) return undefined;
	return session.liveness ?? (session.status === "running" ? "live" : undefined);
}

/** Activity of a picker row, falling back to a legacy busy `status`. */
export function selectorActivity(
	session: Pick<SessionSelectorEntry, "activity" | "status"> | undefined,
): SessionActivity | undefined {
	if (!session) return undefined;
	return session.activity ?? (session.status === "running" ? "running" : undefined);
}

export function livenessLabel(liveness: SessionLiveness | undefined): string {
	switch (liveness) {
		case "live":
			return "live";
		case "dead":
			return "ended";
		case "unknown":
			return "unknown";
		default:
			return "";
	}
}

export function liveAgentActivity(agent: LiveAgentInfo): SessionActivity | undefined {
	switch (agent.status) {
		case "running":
			return "running";
		case "parked":
			return "waiting";
		case "idle":
			return "idle";
		default:
			return undefined;
	}
}

export function liveAgentLiveness(agent: LiveAgentInfo): SessionLiveness {
	return agent.status === "gone" ? "dead" : "live";
}
