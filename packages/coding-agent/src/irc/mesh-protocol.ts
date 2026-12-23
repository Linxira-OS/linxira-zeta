/**
 * Wire protocol of the agent mesh: omp instances on one machine messaging
 * each other's agents through the daemon's `agents` room unit.
 *
 * Each instance attaches one tunnel (LF-delimited JSON) to the daemon's single
 * global room and advertises its project directory; listings default to the
 * instance's own project, while addressing by pid works across projects.
 * An instance is addressed by its pid: `agent://<pid>` is its primary root
 * agent, `agent://<pid>/<id>` one of its other roots or subagents. The room
 * only forwards; delivery semantics (inject, wake, revive) stay with the
 * recipient's local IrcBus.
 *
 * Implementations: `daemon/modules/agents.ts` (room), `irc/mesh.ts` (instance).
 */
import { type AgentStatus, MAIN_AGENT_ID } from "../registry/agent-hub-types";
import type { IrcDeliveryReceipt } from "./irc-types";

/** Daemon module kind and `caps` key. */
export const AGENT_MESH_KIND = "agents";
/** Bumped on incompatible changes to the messages below. */
export const AGENT_MESH_VERSION = 4;
/** Key of the one room unit, in the global scope. */
export const AGENT_MESH_ROOM_KEY = "room";

/** Status and transcript location published by a subagent's owning process. */
export interface MeshSubagent {
	id: string;
	status: AgentStatus;
	sessionFile: string;
}

/** One top-level agent root advertised by an instance (a serve host can run several). */
export interface MeshRoot {
	/** Agent id of the root in its owning process (`Main` or the root's session id). */
	id: string;
	/** Canonical project directory (`canonicalProjectDir`) the root runs in. */
	project: string;
	/** Root transcript; its artifact directory holds the published outputs. */
	sessionFile: string | null;
	status: AgentStatus | "unknown";
	agents: MeshSubagent[];
	/** Title of the root session; peers show it in place of the id. */
	title?: string;
	/** Stable root session id; lets callers correlate with local session metadata. */
	sessionId?: string;
	/** Last observed activity (epoch ms), used to prefer the most recently active root. */
	lastActivityAt?: number;
}

/** Current registry state advertised by an instance. */
export interface MeshState {
	/**
	 * Canonical project directory (`canonicalProjectDir`) the instance's
	 * primary root runs in. Mirrors {@link roots} primary root for legacy peers.
	 */
	project: string;
	/** Root transcript of the primary root; legacy mirror of `roots[0]`. */
	sessionFile: string | null;
	status: AgentStatus | "unknown";
	agents: MeshSubagent[];
	/** Title of the primary root session; peers show it in place of the pid. */
	title?: string;
	/** Stable root session id of the primary root; legacy mirror of `roots[0]`. */
	sessionId?: string;
	/** Last observed activity (epoch ms) of the primary root. */
	lastActivityAt?: number;
	/**
	 * Every live top-level root of the instance. The primary root (the `Main`
	 * root, else the first) mirrors the legacy top-level fields above.
	 */
	roots?: MeshRoot[];
}

/** One instance in the room, as the roster shows it. */
export interface MeshPeer extends MeshState {
	pid: number;
}

/** Instance → room. */
export type MeshUp =
	| { t: "state"; state: MeshState }
	| { t: "send"; id: string; toPid: number; to: string; from: string; body: string; progress?: boolean }
	| { t: "receipt"; id: string; receipt: IrcDeliveryReceipt };

/** Room → instance. */
export type MeshDown =
	| { t: "roster"; peers: MeshPeer[] }
	| { t: "peer"; peer: MeshPeer }
	| { t: "deliver"; id: string; fromPid: number; from: string; to: string; body: string; progress?: boolean }
	| { t: "receipt"; id: string; receipt: IrcDeliveryReceipt };

/** Split LF-delimited JSON from a tunnel's byte stream. */
export function lineReader(onMessage: (message: unknown) => void): (chunk: Uint8Array) => void {
	const decoder = new TextDecoder();
	let buffered = "";
	return chunk => {
		buffered += decoder.decode(chunk, { stream: true });
		for (let newline = buffered.indexOf("\n"); newline >= 0; newline = buffered.indexOf("\n")) {
			const line = buffered.slice(0, newline).trim();
			buffered = buffered.slice(newline + 1);
			if (!line) continue;
			try {
				onMessage(JSON.parse(line));
			} catch {
				// Malformed line from a mismatched build: skip it.
			}
		}
	};
}

/** A remote mesh address: `<pid>` (its primary root) or `<pid>/<id>`. */
export interface PeerAddress {
	pid: number;
	/** Root or subagent id inside that instance; undefined means its primary root. */
	id?: string;
}

/** Parse `<pid>` / `<pid>/<id>`; undefined for a local id. */
export function parsePeerAddress(address: string): PeerAddress | undefined {
	const match = /^(\d+)(?:\/([A-Za-z0-9_.-]+))?$/.exec(address);
	if (!match) return undefined;
	return { pid: Number(match[1]), ...(match[2] ? { id: match[2] } : {}) };
}

/** Text form of a {@link PeerAddress}, as used for `IrcMessage.from`/`to`. */
export function formatPeerAddress(address: PeerAddress): string {
	return address.id ? `${address.pid}/${address.id}` : String(address.pid);
}

/** Whether `id` is the case-insensitive `Main` main-agent alias. */
function isMainRootId(id: string): boolean {
	return id.toLowerCase() === MAIN_AGENT_ID.toLowerCase();
}

/**
 * Every top-level root a peer advertised. Older peers without `roots` get one
 * synthetic legacy root built from their top-level fields.
 */
export function meshRoots(peer: MeshPeer): MeshRoot[] {
	if (peer.roots && peer.roots.length > 0) return peer.roots;
	return [
		{
			id: MAIN_AGENT_ID,
			project: peer.project,
			sessionFile: peer.sessionFile,
			status: peer.status,
			agents: peer.agents,
			...(peer.title !== undefined ? { title: peer.title } : {}),
			...(peer.sessionId !== undefined ? { sessionId: peer.sessionId } : {}),
			...(peer.lastActivityAt !== undefined ? { lastActivityAt: peer.lastActivityAt } : {}),
		},
	];
}

/** The peer's primary root: its `Main` root when present, else its first root. */
export function primaryMeshRoot(peer: MeshPeer): MeshRoot {
	const roots = meshRoots(peer);
	return roots.find(root => isMainRootId(root.id)) ?? roots[0]!;
}

/** Resolved address target inside a peer: a root, and optionally one of its subagents. */
export interface MeshTarget {
	root: MeshRoot;
	subagent?: MeshSubagent;
}

/**
 * Resolve an agent id inside a peer: `undefined` is the primary root, a
 * case-insensitive `Main` alias is the Main root (falling back to the primary
 * root), otherwise the exact root id or any root's subagent id.
 */
export function findMeshTarget(peer: MeshPeer, id?: string): MeshTarget | undefined {
	const roots = meshRoots(peer);
	if (id === undefined) return { root: primaryMeshRoot(peer) };
	if (isMainRootId(id)) {
		return { root: roots.find(root => isMainRootId(root.id)) ?? primaryMeshRoot(peer) };
	}
	const root = roots.find(candidate => candidate.id === id);
	if (root) return { root };
	for (const candidate of roots) {
		const subagent = candidate.agents.find(agent => agent.id === id);
		if (subagent) return { root: candidate, subagent };
	}
	return undefined;
}

/** `agent://<pid>` for the Main root, else `agent://<pid>/<root.id>`. */
export function meshRootAddress(pid: number, root: Pick<MeshRoot, "id">): string {
	return isMainRootId(root.id) ? `agent://${pid}` : `agent://${pid}/${root.id}`;
}

/** Whether any root of `peer` runs in `project` (legacy peers match their primary project). */
export function meshPeerMatchesProject(peer: MeshPeer, project: string | undefined): boolean {
	if (project === undefined) return false;
	return meshRoots(peer).some(root => root.project === project);
}

const PEER_STATUS_RANK: Readonly<Record<MeshPeer["status"], number>> = {
	running: 0,
	idle: 1,
	parked: 2,
	aborted: 3,
	unknown: 4,
};

/** Most active root timestamp across a peer's roots (undefined activity counts as 0). */
function peerLastActivity(peer: MeshPeer): number {
	let latest = 0;
	for (const root of meshRoots(peer)) {
		const activity = root.lastActivityAt ?? 0;
		if (activity > latest) latest = activity;
	}
	return latest;
}

/** Best (most live) status across a peer's roots. */
function peerBestStatus(peer: MeshPeer): MeshState["status"] {
	let best: MeshState["status"] = "unknown";
	let bestRank = PEER_STATUS_RANK.unknown;
	for (const root of meshRoots(peer)) {
		const rank = PEER_STATUS_RANK[root.status] ?? PEER_STATUS_RANK.unknown;
		if (rank < bestRank) {
			bestRank = rank;
			best = root.status;
		}
	}
	return best;
}

/**
 * Order peers for selection: most recently active root first, then best status
 * across roots, primary title, and pid so the result is stable across roster
 * updates.
 */
export function compareMeshPeers(a: MeshPeer, b: MeshPeer): number {
	const activity = peerLastActivity(b) - peerLastActivity(a);
	if (activity !== 0) return activity;
	const status =
		(PEER_STATUS_RANK[peerBestStatus(a)] ?? PEER_STATUS_RANK.unknown) -
		(PEER_STATUS_RANK[peerBestStatus(b)] ?? PEER_STATUS_RANK.unknown);
	if (status !== 0) return status;
	const title = (primaryMeshRoot(a).title ?? a.title ?? "").localeCompare(primaryMeshRoot(b).title ?? b.title ?? "");
	return title !== 0 ? title : a.pid - b.pid;
}
