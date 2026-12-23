/**
 * Instance side of the agent mesh (see `mesh-protocol.ts`): joins the
 * daemon's global room, mirrors its roster, sends messages to agents of other
 * zetacode instances (any project) and hands theirs to the local {@link IrcBus}.
 *
 * The advertised state comes from an injectable {@link AgentMeshSource}:
 * {@link createSessionAgentMeshSource} for a standalone interactive session,
 * {@link createHostAgentMeshSource} for a `zetacode serve` host with multiple
 * top-level roots. Bound by {@link bindAgentMesh} and `bindHostAgentMesh`;
 * without a daemon (or one lacking the `agents` module) the mesh stays empty
 * and every remote send fails with a clear receipt.
 */
import type { IrcDeliveryReceipt } from "./irc-types";
import { isRecord, logger, toError } from "@linxiraos/pi-utils";
import type { AgentSession } from "../session/agent-session";
import { canonicalProjectDir, daemonClient } from "../daemon/client";
import { type DaemonClient, type DaemonTunnel, GLOBAL_SCOPE } from "../daemon/protocol";
import { AgentRegistry, isMainAgentAlias, MAIN_AGENT_ID } from "../registry/agent-registry";
import { sessionFileBelongsToRoot } from "../registry/persisted-agents";
import { IrcBus } from "./bus";
import {
	AGENT_MESH_KIND,
	AGENT_MESH_ROOM_KEY,
	AGENT_MESH_VERSION,
	compareMeshPeers,
	findMeshTarget,
	formatPeerAddress,
	lineReader,
	meshPeerMatchesProject,
	meshRoots,
	type MeshDown,
	type MeshPeer,
	type MeshRoot,
	type MeshState,
	type MeshSubagent,
	type MeshUp,
	type PeerAddress,
} from "./mesh-protocol";

/** Wakes one remote instance may cause here per {@link WAKE_WINDOW_MS}; beyond it, sends are refused. */
const WAKE_BUDGET = 20;
const WAKE_WINDOW_MS = 10 * 60_000;
const RECEIPT_TIMEOUT_MS = 40_000;
const REJOIN_DELAY_MS = 1_000;
/** Default periodic state refresh; catches title/project changes that emit no registry event. */
export const MESH_PUBLISH_INTERVAL_MS = 5_000;

/** Advertised state provider injected into {@link AgentMesh}. */
export interface AgentMeshSource {
	/** Current state of this instance's roots (including its legacy primary mirrors). */
	snapshot(): MeshState;
	/** Notify on state changes; the link republishes without marking activity. */
	subscribe?(listener: () => void): () => void;
	/** Canonical project directory listings default to; falls back to the primary root. */
	project?(): string | undefined;
}

/** Options for {@link AgentMesh}; the publish interval is a test-disablable knob. */
export interface AgentMeshOptions {
	/** Periodic state-refresh interval in ms; `0` disables it. Defaults to {@link MESH_PUBLISH_INTERVAL_MS}. */
	publishIntervalMs?: number;
}

/**
 * Advertised state of one standalone interactive session: a single `Main`
 * root carrying the session's title, session metadata, registry status and
 * the subagents belonging to its root transcript.
 */
export function createSessionAgentMeshSource(projectDir: string, session: AgentSession): AgentMeshSource {
	const listeners = new Set<() => void>();
	let currentDir = projectDir;
	let canonicalProject: string | undefined;
	let resolvingDir: string | undefined;
	let detach: (() => void) | undefined;
	const initialActivityAt = Date.now();

	const notify = () => {
		for (const listener of listeners) {
			try {
				listener();
			} catch {
				// listeners must not break state refresh
			}
		}
	};

	const resolveProject = (dir: string): void => {
		if (resolvingDir === dir) return;
		resolvingDir = dir;
		void canonicalProjectDir(dir)
			.then(project => {
				if (resolvingDir !== dir) return;
				resolvingDir = undefined;
				if (canonicalProject !== project) {
					canonicalProject = project;
					notify();
				}
			})
			.catch(error => {
				if (resolvingDir === dir) resolvingDir = undefined;
				logger.debug("agent mesh project resolution failed", { error: toError(error).message });
			});
	};

	const syncDir = (): string => {
		const cwd = session.sessionManager.getCwd?.() || currentDir;
		if (cwd !== currentDir) {
			currentDir = cwd;
			canonicalProject = undefined;
			resolveProject(cwd);
		} else if (canonicalProject === undefined) {
			resolveProject(cwd);
		}
		return cwd;
	};

	resolveProject(currentDir);

	const attach = (): (() => void) => {
		const offs: (() => void)[] = [];
		const manager = session.sessionManager;
		if (typeof manager.onSessionNameChanged === "function") {
			offs.push(manager.onSessionNameChanged(() => notify()));
		}
		if (typeof session.registerSessionChangeCallback === "function") {
			offs.push(
				session.registerSessionChangeCallback(() => {
					syncDir();
					notify();
				}),
			);
		}
		const registry = AgentRegistry.global();
		offs.push(
			registry.onChange(event => {
				if (event.ref.kind !== "advisor") notify();
			}),
		);
		return () => {
			for (const off of offs.splice(0)) off();
		};
	};

	return {
		project(): string | undefined {
			const cwd = syncDir();
			const project = canonicalProject ?? cwd;
			return project || undefined;
		},
		subscribe(listener: () => void): () => void {
			listeners.add(listener);
			if (listeners.size === 1) detach = attach();
			return () => {
				if (!listeners.delete(listener)) return;
				if (listeners.size === 0) {
					detach?.();
					detach = undefined;
				}
			};
		},
		snapshot(): MeshState {
			const cwd = syncDir();
			const project = canonicalProject ?? cwd;
			const registry = AgentRegistry.global();
			const main = registry.get(MAIN_AGENT_ID);
			const sessionFile = main?.sessionFile ?? session.sessionManager.getSessionFile?.() ?? null;
			const agents: MeshSubagent[] = [];
			if (sessionFile) {
				for (const ref of registry.list()) {
					if (ref.kind === "sub" && ref.sessionFile && sessionFileBelongsToRoot(ref.sessionFile, sessionFile)) {
						agents.push({ id: ref.id, status: ref.status, sessionFile: ref.sessionFile });
					}
				}
			}
			const title = session.sessionManager.getSessionName?.() ?? session.sessionName;
			const sessionId = session.sessionManager.getSessionId?.();
			const status = main?.status ?? "unknown";
			const lastActivityAt = Math.max(initialActivityAt, main?.lastActivity ?? 0);
			const root: MeshRoot = {
				id: MAIN_AGENT_ID,
				project,
				sessionFile,
				status,
				agents,
				...(title !== undefined ? { title } : {}),
				...(sessionId !== undefined ? { sessionId } : {}),
				lastActivityAt,
			};
			return {
				project,
				sessionFile,
				status,
				agents,
				...(title !== undefined ? { title } : {}),
				...(sessionId !== undefined ? { sessionId } : {}),
				lastActivityAt,
				roots: [root],
			};
		},
	};
}

/** Last known metadata of one host root, retained across transient/no-session states. */
interface HostRootCache {
	generation: number;
	rawCwd?: string;
	project?: string;
	title?: string;
	sessionId?: string;
}

/**
 * Advertised state of a `zetacode serve` host: every top-level root in the
 * process-global {@link AgentRegistry} (kind `main`, no parent), with its
 * subagents grouped by transcript root. A metadata cache keeps the last known
 * project/title/session id when a root's live session is transiently absent.
 */
export function createHostAgentMeshSource(projectDir?: string): AgentMeshSource {
	const listeners = new Set<() => void>();
	let detachRegistry: (() => void) | undefined;
	const metadata = new Map<string, HostRootCache>();
	const resolvingProjects = new Map<string, string>();
	const defaultProjectDir = projectDir;
	let defaultCanonical: string | undefined;
	let defaultResolving: string | undefined;

	const notify = () => {
		for (const listener of listeners) {
			try {
				listener();
			} catch {
				// listeners must not break state refresh
			}
		}
	};

	const resolveDefault = (dir: string): void => {
		if (defaultResolving === dir) return;
		defaultResolving = dir;
		void canonicalProjectDir(dir)
			.then(project => {
				if (defaultResolving !== dir) return;
				defaultResolving = undefined;
				if (defaultCanonical !== project) {
					defaultCanonical = project;
					notify();
				}
			})
			.catch(error => {
				if (defaultResolving === dir) defaultResolving = undefined;
				logger.debug("agent mesh project resolution failed", { error: toError(error).message });
			});
	};

	const ensureDefaultProject = (): void => {
		if (defaultProjectDir !== undefined && defaultCanonical === undefined && defaultResolving === undefined) {
			resolveDefault(defaultProjectDir);
		}
	};

	ensureDefaultProject();

	const resolveRootProject = (id: string, generation: number, rawDir: string): void => {
		const key = `${generation}:${rawDir}`;
		if (resolvingProjects.get(id) === key) return;
		resolvingProjects.set(id, key);
		void canonicalProjectDir(rawDir)
			.then(project => {
				if (resolvingProjects.get(id) !== key) return;
				resolvingProjects.delete(id);
				const entry = metadata.get(id);
				if (!entry || entry.generation !== generation || entry.rawCwd !== rawDir) return;
				if (entry.project !== project) {
					entry.project = project;
					notify();
				}
			})
			.catch(error => {
				if (resolvingProjects.get(id) === key) resolvingProjects.delete(id);
				logger.debug("agent mesh project resolution failed", { error: toError(error).message });
			});
	};

	const snapshot = (): MeshState => {
		ensureDefaultProject();
		const registry = AgentRegistry.global();
		const refs = registry.list();
		const rootRefs = refs.filter(ref => ref.kind === "main" && ref.parentId === undefined);
		const rootIds = new Set(rootRefs.map(ref => ref.id));
		for (const id of metadata.keys()) {
			if (!rootIds.has(id)) metadata.delete(id);
		}
		const subagents = refs.filter(ref => ref.kind === "sub");
		const roots: MeshRoot[] = rootRefs.map(ref => {
			let entry = metadata.get(ref.id);
			if (!entry || entry.generation !== ref.generation) {
				entry = { generation: ref.generation };
				metadata.set(ref.id, entry);
				resolvingProjects.delete(ref.id);
			}
			const rawCwd = ref.session?.sessionManager.getCwd?.();
			if (rawCwd) {
				if (entry.rawCwd !== rawCwd) {
					entry.rawCwd = rawCwd;
					entry.project = rawCwd;
					resolveRootProject(ref.id, ref.generation, rawCwd);
				} else if (entry.project === undefined) {
					entry.project = rawCwd;
					resolveRootProject(ref.id, ref.generation, rawCwd);
				}
			}
			const rawTitle = ref.session?.sessionName ?? ref.session?.sessionManager.getSessionName?.();
			if (rawTitle !== undefined) entry.title = rawTitle;
			const rawSessionId = ref.session?.sessionManager.getSessionId?.();
			if (rawSessionId !== undefined) entry.sessionId = rawSessionId;
			const sessionFile = ref.sessionFile ?? null;
			const agents: MeshSubagent[] = [];
			if (sessionFile) {
				for (const sub of subagents) {
					if (sub.sessionFile && sessionFileBelongsToRoot(sub.sessionFile, sessionFile)) {
						agents.push({ id: sub.id, status: sub.status, sessionFile: sub.sessionFile });
					}
				}
			}
			const project = entry.project ?? defaultCanonical ?? defaultProjectDir ?? "";
			return {
				id: ref.id,
				project,
				sessionFile,
				status: ref.status,
				agents,
				...(entry.title !== undefined ? { title: entry.title } : {}),
				...(entry.sessionId !== undefined ? { sessionId: entry.sessionId } : {}),
				lastActivityAt: ref.lastActivity,
			};
		});
		const primaryIndex = roots.findIndex(root => isMainAgentAlias(root.id));
		if (primaryIndex > 0) {
			const [primary] = roots.splice(primaryIndex, 1);
			roots.unshift(primary!);
		}
		const primary = roots[0];
		return {
			project: primary?.project ?? defaultCanonical ?? defaultProjectDir ?? "",
			sessionFile: primary?.sessionFile ?? null,
			status: primary?.status ?? "unknown",
			agents: primary?.agents ?? [],
			...(primary?.title !== undefined ? { title: primary.title } : {}),
			...(primary?.sessionId !== undefined ? { sessionId: primary.sessionId } : {}),
			...(primary?.lastActivityAt !== undefined ? { lastActivityAt: primary.lastActivityAt } : {}),
			roots,
		};
	};

	return {
		project(): string | undefined {
			if (defaultProjectDir !== undefined) {
				ensureDefaultProject();
				const project = defaultCanonical ?? defaultProjectDir;
				return project || undefined;
			}
			const state = snapshot();
			const primary = state.roots?.find(root => isMainAgentAlias(root.id)) ?? state.roots?.[0];
			const project = primary?.project ?? state.project;
			return project || undefined;
		},
		subscribe(listener: () => void): () => void {
			listeners.add(listener);
			if (listeners.size === 1) {
				detachRegistry = AgentRegistry.global().onChange(() => notify());
			}
			return () => {
				if (!listeners.delete(listener)) return;
				if (listeners.size === 0) {
					detachRegistry?.();
					detachRegistry = undefined;
				}
			};
		},
		snapshot,
	};
}

/** The mesh link of this process. */
export class AgentMesh {
	readonly #source: AgentMeshSource;
	#unsubscribeSource: (() => void) | undefined;
	#publishTimer: NodeJS.Timeout | undefined;
	readonly #lifetime = new AbortController();
	#unsubscribeReconnect?: () => void;
	#client: DaemonClient | undefined;
	#tunnel: DaemonTunnel | undefined;
	#lease: string | undefined;
	#joining: Promise<void> | undefined;
	#peers = new Map<number, MeshPeer>();
	readonly #pending = new Map<string, { resolve: (receipt: IrcDeliveryReceipt) => void; timer: NodeJS.Timeout }>();
	readonly #wakes = new Map<number, number[]>();
	#publishQueued = false;
	#lastActivityAt = Date.now();
	#lastPublished: string | undefined;

	constructor(source: AgentMeshSource, options?: AgentMeshOptions) {
		this.#source = source;
		this.#unsubscribeSource = source.subscribe?.(() => this.#schedulePublish());
		const publishIntervalMs = options?.publishIntervalMs ?? MESH_PUBLISH_INTERVAL_MS;
		if (publishIntervalMs > 0) {
			const timer = setInterval(() => this.#schedulePublish(), publishIntervalMs);
			timer.unref?.();
			this.#publishTimer = timer;
		}
		this.#rejoin();
	}

	/** Canonical project directory this instance advertises; undefined until it first resolves. */
	get project(): string | undefined {
		const declared = this.#source.project?.();
		if (declared) return declared;
		const snapshot = this.#source.snapshot();
		const primary = snapshot.roots?.find(root => isMainAgentAlias(root.id)) ?? snapshot.roots?.[0];
		const project = primary?.project ?? snapshot.project;
		return project || undefined;
	}

	/**
	 * Live instances with any root in this project (or in `options.project`),
	 * or in every project with `allProjects`; most recently active first.
	 */
	peers(options?: { allProjects?: boolean; project?: string }): MeshPeer[] {
		const project = options?.project ?? this.project;
		return [...this.#peers.values()]
			.filter(peer => {
				if (peer.pid === process.pid) return false;
				if (options?.allProjects) return true;
				return meshPeerMatchesProject(peer, project);
			})
			.sort(compareMeshPeers);
	}

	/** A live instance by pid, whatever its project. */
	peer(pid: number): MeshPeer | undefined {
		return pid === process.pid ? undefined : this.#peers.get(pid);
	}

	/**
	 * Display name of a remote agent: its root's session title for a root, or
	 * `<title>/<id>` for a subagent. Undefined while that root has no title;
	 * messages still address {@link formatPeerAddress}.
	 */
	label(address: PeerAddress): string | undefined {
		const peer = this.peer(address.pid);
		if (!peer) return undefined;
		const target = findMeshTarget(peer, address.id);
		if (!target) return undefined;
		const title = target.root.title ?? (isMainAgentAlias(target.root.id) ? peer.title : undefined);
		if (!title) return undefined;
		return target.subagent ? `${title}/${target.subagent.id}` : title;
	}

	/** Deliver `body` from local agent `from` to a remote agent; resolves with the recipient's receipt. */
	send(to: PeerAddress, from: string, body: string, progress?: boolean): Promise<IrcDeliveryReceipt> {
		const address = formatPeerAddress(to);
		const tunnel = this.#tunnel;
		if (!tunnel)
			return Promise.resolve({ to: address, outcome: "failed", error: "Not connected to the agent mesh." });
		const peer = this.#peers.get(to.pid);
		if (!peer) {
			return Promise.resolve({
				to: address,
				outcome: "failed",
				error: `No live zetacode instance with pid ${to.pid}. List peers with agent://peers?all.`,
			});
		}
		const target = findMeshTarget(peer, to.id);
		if (!target) {
			const missing = to.id ?? MAIN_AGENT_ID;
			const ids = meshRoots(peer)
				.flatMap(root => [root.id, ...root.agents.map(agent => agent.id)])
				.join(", ");
			return Promise.resolve({
				to: address,
				outcome: "failed",
				error: `No agent "${missing}" on zetacode instance ${to.pid}. It advertises: ${ids || "no roots"}. List agents with agent://${to.pid}.`,
			});
		}
		const targetId = target.subagent?.id ?? target.root.id;
		const wireTo = isMainAgentAlias(targetId) ? MAIN_AGENT_ID : targetId;
		const id = crypto.randomUUID();
		const { promise, resolve } = Promise.withResolvers<IrcDeliveryReceipt>();
		const timer = setTimeout(() => {
			if (this.#pending.delete(id))
				resolve({ to: address, outcome: "failed", error: "Delivery unconfirmed (timed out)." });
		}, RECEIPT_TIMEOUT_MS);
		timer.unref();
		this.#pending.set(id, {
			resolve: receipt => resolve({ ...receipt, to: address }),
			timer,
		});
		this.#touch();
		this.#emit({
			t: "send",
			id,
			toPid: to.pid,
			to: wireTo,
			from,
			body,
			...(progress ? { progress } : {}),
		});
		return promise;
	}

	/** Leave the room and dispose subscriptions and pending deliveries. */
	stop(): void {
		if (this.#lifetime.signal.aborted) return;
		this.#lifetime.abort();
		if (this.#publishTimer) {
			clearInterval(this.#publishTimer);
			this.#publishTimer = undefined;
		}
		this.#unsubscribeSource?.();
		this.#unsubscribeSource = undefined;
		this.#unsubscribeReconnect?.();
		this.#unsubscribeReconnect = undefined;
		this.#tunnel?.close();
		this.#clearConnection();
	}

	#clearConnection(): void {
		this.#tunnel = undefined;
		this.#peers.clear();
		this.#lastPublished = undefined;
		const lease = this.#lease;
		this.#lease = undefined;
		if (lease) void this.#client?.release(lease).catch(() => {});
		for (const pending of this.#pending.values()) {
			clearTimeout(pending.timer);
			pending.resolve({ to: "", outcome: "failed", error: "Agent mesh connection closed." });
		}
		this.#pending.clear();
	}

	#rejoin(): void {
		if (this.#lifetime.signal.aborted || this.#joining || this.#tunnel) return;
		this.#joining = this.#connect()
			.catch(error => {
				logger.debug("agent mesh unavailable", { error: toError(error).message });
			})
			.finally(() => {
				this.#joining = undefined;
			});
	}

	async #connect(): Promise<void> {
		const signal = this.#lifetime.signal;
		const client = await daemonClient();
		if (signal.aborted || client.welcome.caps[AGENT_MESH_KIND] !== AGENT_MESH_VERSION) return;
		if (!this.#client) {
			this.#client = client;
			// Leases and tunnels die with the daemon connection.
			this.#unsubscribeReconnect = client.onReconnect(() => {
				this.#tunnel?.close();
				this.#clearConnection();
				this.#rejoin();
			});
		}
		const opened = await client.open({
			kind: AGENT_MESH_KIND,
			scope: GLOBAL_SCOPE,
			key: AGENT_MESH_ROOM_KEY,
			label: "agent mesh",
		});
		this.#lease = opened.lease;
		if (signal.aborted) {
			this.#clearConnection();
			return;
		}
		let tunnel: DaemonTunnel;
		try {
			tunnel = await client.attach(opened.unit.id, undefined, signal);
		} catch (error) {
			this.#clearConnection();
			throw error;
		}
		if (signal.aborted) {
			tunnel.close();
			return;
		}
		this.#tunnel = tunnel;
		tunnel.start(
			lineReader(message => {
				if (this.#tunnel === tunnel && isRecord(message)) this.#onMessage(message as unknown as MeshDown);
			}),
			() => {
				if (this.#tunnel !== tunnel) return;
				this.#clearConnection();
				if (!signal.aborted) setTimeout(() => this.#rejoin(), REJOIN_DELAY_MS).unref();
			},
		);
		this.#publishState(true);
	}

	/** Mark this instance active and publish its updated state. */
	#touch(): void {
		this.#lastActivityAt = Date.now();
		this.#schedulePublish();
	}

	/** Publish state once per microtask, however many changes land in it. */
	#schedulePublish(): void {
		if (this.#publishQueued) return;
		this.#publishQueued = true;
		queueMicrotask(() => {
			this.#publishQueued = false;
			this.#publishState();
		});
	}

	/**
	 * Overlay this link's own activity on the snapshot's primary root and
	 * legacy fields. Source-driven metadata refreshes leave the timestamp
	 * untouched, so periodic publishes never fake recent activity.
	 */
	#withLocalActivity(state: MeshState): MeshState {
		const roots = state.roots;
		const primary =
			roots && roots.length > 0 ? (roots.find(root => isMainAgentAlias(root.id)) ?? roots[0]) : undefined;
		const activity = Math.max(primary?.lastActivityAt ?? state.lastActivityAt ?? 0, this.#lastActivityAt);
		const rootsWithActivity = roots?.map(root => {
			if (root !== primary) return root;
			return root.lastActivityAt === activity ? root : { ...root, lastActivityAt: activity };
		});
		return {
			...state,
			lastActivityAt: Math.max(state.lastActivityAt ?? 0, activity),
			...(rootsWithActivity ? { roots: rootsWithActivity } : {}),
		};
	}

	#publishState(force = false): void {
		const tunnel = this.#tunnel;
		if (!tunnel) return;
		const state = this.#withLocalActivity(this.#source.snapshot());
		const encoded = JSON.stringify(state);
		if (!force && encoded === this.#lastPublished) return;
		this.#lastPublished = encoded;
		this.#emit({ t: "state", state });
	}

	#emit(message: MeshUp): void {
		this.#tunnel?.send(`${JSON.stringify(message)}\n`);
	}

	#onMessage(message: MeshDown): void {
		switch (message.t) {
			case "roster":
				this.#peers = new Map(message.peers.map(peer => [peer.pid, peer]));
				return;
			case "peer":
				this.#peers.set(message.peer.pid, message.peer);
				return;
			case "receipt": {
				const pending = this.#pending.get(message.id);
				if (!pending) return;
				this.#pending.delete(message.id);
				clearTimeout(pending.timer);
				pending.resolve(message.receipt);
				return;
			}
			case "deliver":
				void this.#deliver(message);
				return;
		}
	}

	async #deliver(message: Extract<MeshDown, { t: "deliver" }>): Promise<void> {
		const to = isMainAgentAlias(message.to) ? MAIN_AGENT_ID : message.to;
		let receipt: IrcDeliveryReceipt;
		if (!message.progress && !this.#spendWake(message.fromPid)) {
			receipt = {
				to: message.to,
				outcome: "failed",
				error: `Refused: instance ${process.pid} accepts at most ${WAKE_BUDGET} messages per ${WAKE_WINDOW_MS / 60_000} minutes from one peer.`,
			};
		} else {
			const fromId = isMainAgentAlias(message.from) ? MAIN_AGENT_ID : message.from;
			const sender: PeerAddress = {
				pid: message.fromPid,
				...(fromId && !isMainAgentAlias(fromId) ? { id: fromId } : {}),
			};
			const fromLabel = this.label(sender);
			this.#touch();
			try {
				receipt = await IrcBus.global().send({
					from: formatPeerAddress(sender),
					...(fromLabel ? { fromLabel } : {}),
					to,
					body: message.body,
					localOnly: true,
					...(message.progress ? { progress: true } : {}),
				});
			} catch (error) {
				receipt = { to, outcome: "failed", error: toError(error).message };
			}
		}
		this.#emit({ t: "receipt", id: message.id, receipt });
	}

	/**
	 * Count one message from `pid` against its budget. Bounds how long two
	 * instances can keep waking each other unattended: ping-pong between
	 * models stops at the budget instead of running forever.
	 */
	#spendWake(pid: number): boolean {
		const now = Date.now();
		const recent = (this.#wakes.get(pid) ?? []).filter(at => now - at < WAKE_WINDOW_MS);
		if (recent.length >= WAKE_BUDGET) {
			this.#wakes.set(pid, recent);
			return false;
		}
		recent.push(now);
		this.#wakes.set(pid, recent);
		return true;
	}
}
