import * as path from "node:path";
import type {
	ActiveTeamAgentRow,
	ActiveTeamHubSnapshot,
	ActiveTeamHubSource,
	ActiveTeamRepoRow,
	ActiveTeamRepoSnapshot,
} from "../modes/view-model/overlays/active-team-hub";
import { AgentRegistry, type AgentRegistryApi } from "../registry/agent-registry";
import { type GitCatalogCache, type GitTarget, type GitTargetRow, loadTeamGitCatalog } from "../team/git-catalog";
import { VibeSessionRegistry, type VibeOwnerScope, type VibeWorkerView } from "./runtime";
import { ensureLeader, post, snapshot, type TeamRoomSnapshot } from "./team-rooms";

export interface ProjectActiveTeamHubOptions {
	/**
	 * Live session id currently holding the Team scope. An attached session
	 * observes the stored source transcript from a different session id/file;
	 * its live main row must still resolve instead of appearing offline.
	 */
	readonly activeOwnerSessionId?: string;
}

/** Join durable room membership with actual runtime/registry observations. */
export function projectActiveTeamHub(
	rooms: TeamRoomSnapshot,
	workers: readonly VibeWorkerView[],
	registry: AgentRegistryApi,
	options: ProjectActiveTeamHubOptions = {},
): ActiveTeamHubSnapshot {
	const candidate = registry.get(rooms.owner.agentId);
	const currentFile = candidate?.session?.sessionManager.getSessionFile();
	const sourceFile = rooms.ownerScope.parentSessionFile;
	const sameFile = currentFile
		? sourceFile !== null && path.resolve(currentFile) === path.resolve(sourceFile)
		: sourceFile === null;
	const candidateSessionId = candidate?.session?.sessionManager.getSessionId();
	const attachedOwner =
		options.activeOwnerSessionId !== undefined &&
		options.activeOwnerSessionId !== rooms.ownerScope.parentSessionId &&
		candidateSessionId === options.activeOwnerSessionId;
	const ownerRef =
		attachedOwner || (sameFile && candidateSessionId === rooms.ownerScope.parentSessionId) ? candidate : undefined;
	const agents: ActiveTeamAgentRow[] = [
		{
			id: rooms.owner.agentId,
			label: ownerRef?.displayName ?? rooms.owner.label,
			kind: "main",
			status: ownerRef?.session
				? ownerRef.status
				: ownerRef?.status === "parked" || ownerRef?.status === "aborted"
					? ownerRef.status
					: "offline",
			...(ownerRef ? { createdAt: ownerRef.createdAt, lastActivityAt: ownerRef.lastActivity } : {}),
			...(ownerRef?.activity ? { activity: ownerRef.activity } : {}),
			...(ownerRef ? { registryGeneration: ownerRef.generation } : {}),
			canObserve: Boolean(ownerRef?.session || ownerRef?.sessionFile),
		},
	];
	const members = new Map(rooms.team.members.map(member => [member.agentId, member]));
	const byId = new Map(workers.map(worker => [worker.id, worker]));
	// Include a live direct worker even if the room membership sync has not
	// caught up yet; durable members still project their aborted tombstones.
	const workerIds = new Set<string>([
		...rooms.team.members.filter(member => member.role === "worker").map(member => member.agentId),
		...workers.filter(worker => worker.state !== "dead").map(worker => worker.id),
	]);
	for (const memberId of workerIds) {
		const member = members.get(memberId);
		const worker = byId.get(memberId);
		const candidate = registry.get(memberId);
		const sameFile = worker?.sessionFile === undefined || candidate?.sessionFile === worker.sessionFile;
		const ref =
			candidate?.kind === "sub" && candidate.parentId === rooms.ownerScope.ownerId && sameFile
				? candidate
				: undefined;
		const status: ActiveTeamAgentRow["status"] =
			worker?.state === "dead"
				? "aborted"
				: worker?.state === "running" || worker?.state === "starting"
					? "running"
					: ref?.session
						? ref.status
						: ref?.status === "parked" || ref?.status === "aborted"
							? ref.status
							: worker?.state === "idle"
								? "idle"
								: "offline";
		agents.push({
			id: memberId,
			label: ref?.displayName ?? member?.label ?? worker?.id ?? memberId,
			kind: "worker",
			parentId: rooms.ownerScope.ownerId,
			status,
			...(worker
				? { createdAt: worker.createdAt, lastActivityAt: worker.lastActivityAt }
				: ref
					? { createdAt: ref.createdAt, lastActivityAt: ref.lastActivity }
					: {}),
			role: worker?.identity.role ?? member?.moduleRole,
			generation: worker?.identity.generation ?? member?.generation,
			lifecycle: worker?.identity.lifecycle ?? member?.lifecycle,
			...(worker?.projectId ? { projectId: worker.projectId } : {}),
			...(worker?.modules?.length ? { modules: worker.modules } : {}),
			...(worker?.lease ? { lease: worker.lease } : {}),
			...(worker?.lastSummary ? { lastSummary: worker.lastSummary } : {}),
			...(worker?.violations?.length ? { violations: worker.violations } : {}),
			...(worker?.cli ? { cli: worker.cli } : {}),
			...(worker?.model ? { model: worker.model } : {}),
			...(worker?.thinking ? { thinking: worker.thinking } : {}),
			...(worker?.personaId ? { personaId: worker.personaId } : {}),
			...(worker?.turnMessage ? { assignment: worker.turnMessage } : {}),
			...(worker?.queued ? { queued: worker.queued } : {}),
			...(ref?.activity || worker?.currentTool || worker?.lastActivity
				? { activity: ref?.activity ?? worker?.currentTool ?? worker?.lastActivity }
				: {}),
			...(ref ? { registryGeneration: ref.generation } : {}),
			canObserve: Boolean(ref?.session || ref?.sessionFile),
		});
	}
	return {
		teamKey: rooms.teamKey,
		label: rooms.owner.label,
		ownerId: rooms.owner.agentId,
		agents,
		rooms: [rooms.team, rooms.mains, ...(rooms.leader ? [rooms.leader] : [])].map(room => ({
			id: room.roomId,
			room: room.room,
			name: room.name,
			members: room.members,
			createdAt: room.createdAt,
			updatedAt: room.updatedAt,
			events: room.events.map(event => {
				const targets = Array.isArray(event.metadata?.targets)
					? event.metadata.targets.filter((id): id is string => typeof id === "string" && id !== "")
					: undefined;
				return {
					seq: event.seq,
					sentAt: event.sentAt,
					senderId: event.senderId,
					senderName: event.senderName,
					body: event.body,
					...(targets && targets.length > 0 ? { targets } : {}),
				};
			}),
			lastSeq: room.lastSeq,
		})),
	};
}

/** Host facts the bounded Team repository pane needs; omitted cwd means no Team layout. */
export interface ActiveTeamHubSourceOptions {
	/** Resolves `.zeta/team.json` upward from here without any recursive scan. */
	readonly cwd?: string;
	/** Row cap; the catalog clamps it to its own maximum. */
	readonly repoLimit?: number;
	readonly repoCache?: GitCatalogCache;
	/** Local owner worker controls; attached mirrors omit them. */
	readonly spawnWorker?: ActiveTeamHubSource["spawnWorker"];
	readonly configureWorker?: ActiveTeamHubSource["configureWorker"];
}

function repoSnapshot(rows: readonly (GitTarget | GitTargetRow)[], truncated: boolean): ActiveTeamRepoSnapshot {
	const repos: ActiveTeamRepoRow[] = [];
	for (const row of rows) {
		if (row.kind === "checkout") continue;
		repos.push({
			path: row.path,
			name: row.name,
			kind: row.kind,
			readOnly: row.readOnly,
			summary: "staged" in row ? row : null,
			...(row.detail ? { detail: row.detail } : {}),
		});
	}
	return { repos, truncated };
}

/** Captures the source scope once: /resume never retargets this open Hub to another Team. */
export function createActiveTeamHubSource(
	owner: VibeOwnerScope,
	options: ActiveTeamHubSourceOptions = {},
): ActiveTeamHubSource {
	const source = { ...owner };
	const cwd = options.cwd;
	return {
		load: async () => {
			try {
				ensureLeader(source);
			} catch {
				// A transient registry change (a main leaving while the Hub opens)
				// must not take down the whole Team view; the next refresh retries.
			}
			const activeOwnerSessionId = VibeSessionRegistry.global().activeTeamHolder(source);
			return projectActiveTeamHub(
				snapshot(source, { limit: 100 }),
				VibeSessionRegistry.global().view(source),
				AgentRegistry.global(),
				activeOwnerSessionId === undefined ? {} : { activeOwnerSessionId },
			);
		},
		...(cwd
			? {
					loadRepos: async (publishTargets): Promise<ActiveTeamRepoSnapshot> => {
						const catalog = await loadTeamGitCatalog({
							cwd,
							maxTargets: options.repoLimit,
							cache: options.repoCache,
							onTargets: ({ targets, truncated }) => publishTargets(repoSnapshot(targets, truncated)),
						});
						return repoSnapshot(catalog.rows, catalog.truncated);
					},
				}
			: {}),
		post: (body, room, targets) =>
			post(source, source.ownerId, body, room, targets).then(result => ({ seq: result.event.seq })),
		...(options.spawnWorker ? { spawnWorker: options.spawnWorker } : {}),
		...(options.configureWorker ? { configureWorker: options.configureWorker } : {}),
		subscribe: listener => {
			const offRegistry = AgentRegistry.global().onChange(listener);
			const offVibe = VibeSessionRegistry.global().onChange(listener);
			return () => {
				offRegistry();
				offVibe();
			};
		},
	};
}
