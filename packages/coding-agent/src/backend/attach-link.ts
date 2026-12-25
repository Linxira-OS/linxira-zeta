/**
 * TUI transport for a session owned by a running `zetacode serve` backend.
 *
 * The renderer does not change: this link mirrors the backend session into the
 * local `AgentSession` replica file (so `renderInitialMessages`, `/tree`,
 * context math and the status line all read native session state), feeds the
 * backend's SSE events through `EventController` exactly like a local turn,
 * and forwards prompts/aborts/dialog answers over the gateway RPC surface.
 *
 * The backend remains the owner: detaching closes the stream only, never the
 * backend or its session. The client keeps a local replica of the backend
 * session while forwarding prompts and control actions over the gateway.
 */

import * as fsSync from "node:fs";
import * as fs from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { AgentMessage } from "@linxiraos/pi-agent-core";
import type { ImageContent } from "@linxiraos/pi-ai";
import { getConfigRootDir, getSessionsDir, isRecord, logger, pathIsWithin } from "@linxiraos/pi-utils";
import { toReasoningEffort } from "../thinking";
import type { ExtensionAskDialogQuestion } from "../extensibility/extensions/types";
import type { InteractiveModeContext } from "../modes/types";
import { mintSessionId } from "../session/session-manager";
import { TODO_HUD_STATE_CUSTOM_TYPE, createTodoHudStateData, getTodoHudVisibility } from "../tools/todo";
import { visitEntriesFromFile } from "../session/session-loader";
import {
	CURRENT_SESSION_VERSION,
	type SessionEntry,
	type SessionHeader,
	type SessionMessageEntry,
} from "../session/session-entries";
import type { BackendLoopState } from "../loop/continuation-controller";
import { SESSION_CLIENT_HEADER } from "../session/session-client";
import { sessionIdentityHash } from "../session/session-identity";
import { FileSessionStorage, tryAcquireSessionLease } from "../session/session-storage";
import { computeDefaultSessionDir } from "../session/session-paths";
import { setSessionTerminalTitle } from "../utils/title-generator";
import { ATTACH_SESSION_CLIENT, AttachWire } from "./attach-wire";
import { attachmentCloseAction } from "./attach-close";
import { BackendTabsController } from "./attach-tabs";
import { type AttachedWorkspaceSwitch, switchAttachedWorkspace } from "./attach-workspace";
import { mirrorSubagents } from "./subagent-mirror";
import { workspaceBranch } from "../session/workspace-branch";
import {
	BackendClient,
	BackendHttpError,
	normalizeCwdForCompare,
	type BackendEvent,
	type BackendSessionDetail,
	type BackendSessionInfo,
} from "./client";
import type { ResolvedBackendTarget } from "./attach-intent";
import type { ActiveTeamHubSnapshot } from "../modes/view-model/overlays/active-team-hub";
import type { BackendTeamHubRead } from "../server/web-gateway/team-hub";
import type { ServeIdentity } from "../server/web-gateway/identity";

/** Gateway plan approval modes (`plan_approve` command). */
type PlanApproveMode = "preserve" | "compact" | "fresh" | "cancel";

interface PendingDialog {
	abort: AbortController;
}

/** A tool-call block as the web gateway projects it (runtime fields dropped). */
interface ProjectedToolCallBlock {
	toolCallId?: string;
	toolName?: string;
	input?: Readonly<Record<string, unknown>>;
	id?: string;
	name?: string;
	arguments?: Readonly<Record<string, unknown>>;
}

/**
 * The gateway's conversation DTO rewrites runtime tool calls to the web shape
 * (`toolCallId`/`toolName`/`input`). A replica is a native session, so restore
 * the runtime fields; otherwise `buildSessionContext` cannot pair the call
 * with its `toolResult` and the whole history renders as elided calls.
 */
function normalizeAttachToolCalls(message: AgentMessage): AgentMessage {
	if (message.role !== "assistant") return message;
	let changed = false;
	const content = message.content.map(block => {
		if (block.type !== "toolCall") return block;
		if (typeof block.id === "string" && typeof block.name === "string") return block;
		const projected = block as unknown as ProjectedToolCallBlock;
		changed = true;
		return {
			type: "toolCall" as const,
			id: projected.toolCallId ?? projected.id ?? "",
			name: projected.toolName ?? projected.name ?? "",
			arguments: projected.input ?? projected.arguments ?? {},
		};
	});
	return changed ? { ...message, content } : message;
}

/** Whether a replicated entry can change the todo projection. */
function isTodoSessionEntry(entry: SessionEntry): boolean {
	if (entry.type === "compaction") return true;
	if (entry.type === "custom") {
		return entry.customType === "user_todo_edit" || entry.customType === "todo_hud_state";
	}
	if (entry.type === "message") {
		const message = entry.message;
		return message.role === "toolResult" && message.toolName === "todo" && message.isError !== true;
	}
	return false;
}

/** Replica ids currently leased by this process, used to keep the sweep from deleting a live mirror. */
const ATTACH_ACTIVE_REPLICA_IDS = new Set<string>();

/**
 * The REST fallback is the same CLI transport as the wire handshake, so it
 * declares the same client on every request. Otherwise a backend session this
 * attach creates, or the run it resumes, is stamped with the gateway's own
 * web default while its prompts come from the terminal.
 */
const attachClientFetch = Object.assign(
	(input: string | URL | Request, init?: RequestInit): Promise<Response> => {
		const headers = new Headers(init?.headers);
		headers.set(SESSION_CLIENT_HEADER, ATTACH_SESSION_CLIENT);
		return fetch(input, { ...init, headers });
	},
	{ preconnect: fetch.preconnect },
) satisfies typeof fetch;

/**
 * A 409 from the attach data plane is a terminal ownership/conflict refusal
 * (for example `session-owned-elsewhere`), not a transient drop: retrying it
 * would spin forever, so the link stops reconnecting and reports the refusal.
 */
export function isTerminalAttachConflict(error: unknown): error is BackendHttpError {
	return error instanceof BackendHttpError && error.status === 409;
}

/** Whether this backend is reached over a loopback URL (same-machine `serve`). */
function backendIsLoopback(baseUrl: string): boolean {
	try {
		const host = new URL(baseUrl).hostname.replace(/^\[|\]$/g, "").toLowerCase();
		return host === "localhost" || host === "::1" || host.startsWith("127.");
	} catch {
		return false;
	}
}

/**
 * Whether the serving process runs on this machine. A Remote SSH tunnel is a
 * loopback URL to another computer, so the URL alone cannot answer; the
 * identity's hostname can (an older server without it keeps the URL's answer).
 */
function backendIsThisMachine(identity: { hostname?: string }): boolean {
	const hostname = identity.hostname?.trim();
	return hostname === undefined || hostname === "" || hostname === os.hostname();
}

/** Read the session header id without loading the whole replica. */
async function readReplicaHeaderId(file: string): Promise<string | undefined> {
	let handle: FileHandle | undefined;
	try {
		handle = await fs.open(file, "r");
		const buffer = Buffer.alloc(64 * 1024);
		const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
		const firstLine = buffer.subarray(0, bytesRead).toString("utf8").split("\n", 1)[0];
		const header: unknown = JSON.parse(firstLine);
		return isRecord(header) && header.type === "session" && typeof header.id === "string" ? header.id : undefined;
	} catch {
		return undefined;
	} finally {
		await handle?.close().catch(() => undefined);
	}
}

/** Runtime messages persist an ISO timestamp; unknown payloads do not. */
function messageTimestamp(message: unknown): string | undefined {
	if (message && typeof message === "object" && "timestamp" in message) {
		const timestamp = message.timestamp;
		if (typeof timestamp === "string") return timestamp;
		if (typeof timestamp === "number") return new Date(timestamp).toISOString();
	}
	return undefined;
}

export interface BackendAttachJoinOptions {
	/**
	 * Fallback mirror directory for a same-machine backend whose canonical
	 * transcript already lives under the standard sessions root. Remote/other
	 * backends ignore this and mirror into the standard sessions tree so
	 * `/resume` can recover them.
	 */
	replicaDir?: string;
	/**
	 * Called after the stream has been down long enough that a restart is more
	 * likely than a transient drop. Returns true when a host now answers the
	 * same address; the normal reconnect loop then resumes.
	 */
	recoverHost?: () => Promise<boolean>;
}

/**
 * Live client link for the interactive TUI. Construct once per attach; `join`
 * resolves the target, writes the replica and starts the event stream.
 */
export class BackendAttachLink {
	readonly client: BackendClient;
	/** Backend-owned global session tabs (all projects) mirrored for the TUI. */
	readonly tabs: BackendTabsController;
	#target: ResolvedBackendTarget;
	/** Identity of the serving process this replica mirrors. */
	#backendIdentity: ServeIdentity;
	#ctx: InteractiveModeContext;
	#abort = new AbortController();
	#applyChain: Promise<unknown> = Promise.resolve();
	#closed = false;
	#joined = false;
	#switching = false;
	/** Bumped on every attach/re-attach; a delayed snapshot from an older generation is discarded. */
	#sessionGeneration = 0;
	#sessionId = "";
	#knownEntryIds = new Set<string>();
	#pendingDialogs = new Map<string, PendingDialog>();
	#assistantStreamSynced = false;
	#replicaLease: (() => void) | undefined;
	#lastSeq = 0;
	#streaming = false;
	/** In-flight `state_changed` refresh (coalesces bursts). */
	#stateRefresh: Promise<void> | undefined;
	/** A refresh was requested while one was running; run once more afterwards. */
	#stateRefreshPending = false;
	/** Bumped whenever a pushed frame can change `get_state`; a stale snapshot is discarded. */
	#stateRevision = 0;
	/** A `resync` frame is already rebuilding the replica. */
	#resyncing = false;
	/** Protocol control plane; absent when the backend predates the WS plane. */
	#wire: AttachWire | undefined;
	/** Mirrors the replica's own model/thinking switches to the backend. */
	#unsubscribeLocal: (() => void) | undefined;
	/** Last mode enablement mirrored from the replica (null before the first read). */
	#lastModes: Record<"plan" | "goal" | "vibe" | "team", boolean | null> = {
		plan: null,
		goal: null,
		vibe: null,
		team: null,
	};
	/** Replica goal id last seen paused; a re-enable of that id is a resume. */
	#pausedGoalId: string | undefined;
	/** Backend-owned loop snapshot (`null` when off). */
	#loopState: BackendLoopState | null = null;
	/** Bumped by every pushed `loop_state`; a stale `get_state` must not clobber it. */
	#loopStateSeq = 0;
	/** Backend-owned pending input, mirrored for the composer's queue chips. */
	#queue: { steering: string[]; followUp: string[]; liveSteered: number } | undefined;
	/** Roster tail; aborted with the attach socket. */
	#subagentAbort: AbortController | undefined;
	/** Completion of the roster tail; awaited before a new session's roster starts. */
	#subagentTask: Promise<void> | undefined;
	/** Backend canonical transcript path, when the gateway reported one. */
	#canonicalSessionPath: string | undefined;
	/** Backoff state for an unexpected stream drop (backend restart included). */
	#reconnectTimer: NodeJS.Timeout | undefined;
	#reconnectAttempts = 0;
	/** ADR-0204: the single reattach after a 4009 redirect is in flight or spent. */
	#movedReattachUsed = false;
	#pumping = false;
	#reconnectNoticeShown = false;
	/** A 409 attach refusal is terminal: stop reconnecting and keep the error visible. */
	#terminalConflict: string | undefined;
	/** The first `join` restores the persisted strip; later joins just reconcile the current tab. */
	#tabsBootstrapped = false;
	/** An explicit `--attach-session` / `--attach-new` wins over the persisted active tab on first connect. */
	readonly #initialExplicitTarget: boolean;
	#tabKeysDispose: (() => void) | undefined;
	replicaPath: string | undefined;

	constructor(ctx: InteractiveModeContext, target: ResolvedBackendTarget, options: BackendAttachJoinOptions = {}) {
		this.#ctx = ctx;
		this.#target = target;
		this.#backendIdentity = target.backend.identity;
		this.#initialExplicitTarget = target.sessionId !== undefined || target.newSession === true;
		this.client = new BackendClient(target.backend.baseUrl, attachClientFetch, { enableDevPlugins: true });
		this.tabs = new BackendTabsController({
			client: this.client,
			currentSessionId: () => this.#sessionId,
			currentSessionContext: () => ({
				cwd: this.#ctx.sessionManager.getCwd(),
				sessionFile: this.#canonicalSessionPath ?? this.#ctx.sessionManager.getSessionFile() ?? null,
				title: this.#ctx.sessionManager.getSessionName?.(),
			}),
			reattach: sessionId => this.reattach(sessionId),
			newSession: cwd => this.newSession(cwd),
			showSessionSelector: options => this.#ctx.showSessionSelector(undefined, undefined, options),
			showWarning: message => this.#ctx.showWarning(message),
			showError: message => this.#ctx.showError(message),
		});
		this.#ctx.setBackendTabs?.(this.tabs);
		this.#installTabKeys();
		this.#replicaDir = options.replicaDir ?? path.join(getConfigRootDir(), "backend");
		this.#replicaDirExplicit = options.replicaDir !== undefined;
		this.#recoverHost = options.recoverHost;
	}

	readonly #replicaDir: string;
	readonly #replicaDirExplicit: boolean;
	readonly #recoverHost: (() => Promise<boolean>) | undefined;
	#recovering = false;

	get sessionId(): string {
		return this.#sessionId;
	}

	get isLocal(): boolean {
		return backendIsLoopback(this.client.baseUrl) && backendIsThisMachine(this.#target.backend.identity);
	}

	/** Whether this launch started and will stop the serving backend. */
	get launchOwned(): boolean {
		return this.#target.own === true;
	}

	/** The backend loop state last mirrored; `null` when no loop is active. */
	get loopState(): BackendLoopState | null {
		return this.#loopState;
	}

	/** Backend-owned pending input, or `undefined` before the first snapshot. */
	get queuedMessages(): { steering: string[]; followUp: string[]; liveSteered: number } | undefined {
		return this.#queue;
	}

	get attached(): boolean {
		return this.#joined && !this.#closed;
	}

	/** The backend's canonical transcript path; the Agent Hub scopes its roster by this, not the replica. */
	get canonicalSessionPath(): string | undefined {
		return this.#canonicalSessionPath;
	}

	get switching(): boolean {
		return this.#switching;
	}

	/** Backend turn activity (drives Esc/loading decisions; the replica is idle). */
	get streaming(): boolean {
		return this.#streaming;
	}

	/**
	 * (Re)start the backend roster tail for `sessionId`. A reconnect or resync
	 * must re-open this stream too: its snapshot is the only source that
	 * re-registers rows and retires stale observer sessions.
	 */
	async #restartSubagentMirror(sessionId: string): Promise<void> {
		this.#subagentAbort?.abort();
		this.#subagentAbort = undefined;
		await this.#subagentTask?.catch(() => undefined);
		this.#subagentTask = undefined;
		this.#ctx.resetObserverRegistry();
		const abort = new AbortController();
		const firstSnapshot = Promise.withResolvers<void>();
		this.#subagentAbort = abort;
		this.#subagentTask = mirrorSubagents({
			client: this.client,
			sessionId,
			eventBus: this.#ctx.eventBus,
			subagentEventBus: this.#ctx.subagentEventBus,
			signal: abort.signal,
			onSnapshot: () => firstSnapshot.resolve(),
		});
		// The roster snapshot is the only source that can paint the first frame's
		// rows. Wait for it (bounded): a join or reconnect must not claim its
		// derived state is ready while the HUD is still empty.
		await Promise.race([
			firstSnapshot.promise,
			new Promise<void>(resolve => {
				const timer = setTimeout(resolve, 2_000);
				timer.unref?.();
			}),
		]);
	}

	/** Resolve/create the backend session, mirror it, and start the event stream. */
	async join(): Promise<void> {
		if (this.#joined) return;
		this.#terminalConflict = undefined;

		// A switch/rejoin must retire the previous session's roster before the
		// new snapshot arrives. Its terminal rows would otherwise stay in the
		// process-global registry and the HUD/hub would mix two sessions.
		this.#subagentAbort?.abort();
		this.#subagentAbort = undefined;
		await this.#subagentTask?.catch(() => undefined);
		this.#subagentTask = undefined;

		const cwd = this.#ctx.sessionManager.getCwd();
		const branch = workspaceBranch(cwd);
		// On the first connect, prefer the backend's persisted active tab over
		// creating/attaching a workspace-local session: the global strip owns
		// which conversation this client restores. Explicit flags still win.
		let requestedSessionId = this.#target.sessionId;
		if (!this.#tabsBootstrapped && !this.#switching && !this.#initialExplicitTarget) {
			requestedSessionId = (await this.tabs.initialActiveSession()) ?? requestedSessionId;
		}
		let { sessionId } = await this.client.resolveSession({
			cwd,
			branch,
			sessionId: requestedSessionId,
			newSession: this.#target.newSession,
			signal: this.#abort.signal,
		});
		this.#sessionId = sessionId;
		// Open the stream before the snapshot: this activates saved sessions for RPC
		// and queues durable entries that arrive while the replica loads.
		const events = this.client.events(sessionId, { signal: this.#abort.signal });
		const adoptCanonical = (candidate: unknown): void => {
			if (typeof candidate !== "string" || candidate.length === 0 || candidate === sessionId) return;
			sessionId = candidate;
			this.#sessionId = candidate;
			this.#target = { ...this.#target, sessionId: candidate };
		};
		const detail = await (async () => {
			try {
				const first = await events.next();
				if (!first.done && first.value.type === "connected") adoptCanonical(first.value.sessionId);
				const snapshot = await this.client.getSession(sessionId, this.#abort.signal);
				adoptCanonical(snapshot.sessionId);
				await this.#activateReplica(snapshot);
				return snapshot;
			} catch (error) {
				await events.return(undefined);
				throw error;
			}
		})();
		// A session belongs to the workspace and branch it was created on. An
		// explicit id can name another one; say so instead of silently editing a
		// transcript from a different checkout.
		const sessionBranch = detail.info?.branch ?? null;
		const sessionCwd = detail.info?.cwd?.trim() || "(unknown)";
		if (sessionBranch && branch && sessionBranch !== branch) {
			this.#ctx.showWarning(
				`Attached session runs on ${sessionBranch}, this workspace is on ${branch}; prompts still go to the session's ${sessionCwd}.`,
			);
		}
		await this.#connectWire(sessionId);
		if (this.#switching) {
			this.#ctx.clearTransientSessionUi();
			this.#ctx.resetObserverRegistry();
			this.#ctx.statusLine.refresh();
			await this.#ctx.renderInitialMessages({ clearTerminalHistory: true });
		}
		// The replica's tracker can already hold the backend's todo state while
		// the HUD projection still holds the previous view. Attach must refresh
		// both, not only the switching path.
		this.#ctx.session.syncTodoPhasesFromBranch?.();
		await this.#ctx.reloadTodos();
		if (this.#closed) {
			await events.return(undefined);
			return;
		}

		void this.#pumpEvents(events);
		// The Agent Hub reads the local observer bus. Tail the backend roster and
		// re-emit its frames there, so /agents, /hub, the subagent HUD and the
		// running badge all describe the backend session rather than the replica.
		await this.#restartSubagentMirror(sessionId);
		this.#joined = true;
		this.#ctx.backendAttach = this;
		// Host paths are not local ones: the status bar and file actions must say so.
		this.#ctx.statusLine.setRemotePath?.(!this.isLocal);
		// Pick up state that is not part of the transcript snapshot (an active
		// loop, todos, the backend model, the queue) before `join` returns and
		// the UI presents the attached session as live.
		await this.#scheduleStateRefreshNow();
		// The replica is a real session: `/model` and `/thinking` switch it. When
		// a control plane is attached, the backend owns the turn, so the same
		// switches must reach it; otherwise the UI and the run disagree.
		this.#mirrorLocalSession();

		setSessionTerminalTitle(
			detail.info?.name ?? detail.info?.firstMessage ?? this.#ctx.sessionManager.getSessionName(),
			detail.info?.cwd ?? this.#ctx.sessionManager.getCwd(),
		);
		const where = sessionBranch ? ` · ${sessionBranch}` : "";
		this.#ctx.showStatus(`Attached to backend session ${sessionId}${where}`, { dim: true });
		if (!this.#tabsBootstrapped) {
			this.#tabsBootstrapped = true;
			// Restore the shared strip and its active conversation before the
			// launch path paints the resumed view. An explicit session flag wins.
			await this.tabs.bootstrap({ explicitTarget: this.#initialExplicitTarget });
		} else if (this.#switching) {
			// `/resume`, `/new`, a selector pick, or a tab click: ensure this
			// session has a tab and is the shared active one.
			await this.tabs.syncCurrentSession();
		}
	}

	/** Global keyboard shortcuts for the connected-mode strip: switch, open, close. */
	#installTabKeys(): void {
		const intercept = this.#ctx.interceptInput;
		if (typeof intercept !== "function") return;
		this.#tabKeysDispose = intercept.call(this.#ctx, event => {
			if (event.type !== "key" || event.key.kind === "release") return false;
			if (!this.tabs.active) return false;
			const id = event.key.id;
			if (id === "ctrl+tab" || id === "alt+]") {
				void this.tabs.cycleTab(1);
				return true;
			}
			if (id === "ctrl+shift+tab" || id === "alt+[") {
				void this.tabs.cycleTab(-1);
				return true;
			}
			if (id === "alt+t") {
				this.tabs.openResumePage();
				return true;
			}
			if (id === "alt+w") {
				const active = this.tabs.state.activeTabId;
				if (active) {
					void this.tabs.closeTab(active);
					return true;
				}
			}
			return false;
		});
	}

	/**
	 * Mirror the replica's own model/thinking/mode switches to the backend.
	 * The replica is a real session (`/model`, `/thinking`, mode keys all act on
	 * it); when a control plane is attached the backend owns the turn, so the
	 * same switches must reach it or the UI and the run disagree.
	 */
	#mirrorLocalSession(): void {
		this.#unsubscribeLocal?.();
		const session = this.#ctx.session;
		this.#lastModes.plan = Boolean(session.getPlanModeState()?.enabled);
		this.#lastModes.goal = Boolean(session.getGoalModeState()?.enabled);
		this.#lastModes.vibe = Boolean(session.getVibeModeState()?.enabled);
		this.#lastModes.team = Boolean(session.getTeamModeState()?.enabled);
		this.#pausedGoalId =
			session.getGoalModeState()?.goal?.status === "paused" ? session.getGoalModeState()?.goal?.id : undefined;
		this.#unsubscribeLocal = session.subscribe(event => {
			if (event.type === "state_version_changed") {
				// Plan/goal/vibe live on the replica until the run does; every
				// transition emits this event, so diffing is lossless. The entry
				// options travel with the command: without them a goal loses its
				// objective/budget and a plan loses its file/workflow.
				const warn = (mode: string) => (error: unknown) =>
					this.#ctx.showWarning(`Backend ${mode} mode switch failed: ${String(error)}`);

				const planState = session.getPlanModeState();
				const planOn = Boolean(planState?.enabled);
				if (this.#lastModes.plan !== planOn) {
					this.#lastModes.plan = planOn;
					void (
						planOn
							? this.enterMode("plan", {
									planFilePath: planState?.planFilePath,
									workflow: planState?.workflow,
									reentry: planState?.reentry,
									enteredBy: planState?.enteredBy,
									objective: planState?.objective,
								})
							: this.exitMode("plan")
					).catch(warn("plan"));
				}

				const goalState = session.getGoalModeState();
				const goalOn = Boolean(goalState?.enabled);
				if (this.#lastModes.goal !== goalOn) {
					this.#lastModes.goal = goalOn;
					if (goalOn) {
						const resuming = goalState?.goal?.id !== undefined && goalState.goal.id === this.#pausedGoalId;
						this.#pausedGoalId = undefined;
						void (
							resuming
								? this.goal("resume")
								: this.enterMode("goal", {
										objective: goalState?.goal?.objective,
										tokenBudget: goalState?.goal?.tokenBudget,
									})
						).catch(warn("goal"));
					} else if (goalState?.goal?.status === "paused") {
						// A paused goal keeps its state entry and stays resumable.
						this.#pausedGoalId = goalState.goal.id;
						void this.goal("pause").catch(warn("goal"));
					} else {
						this.#pausedGoalId = undefined;
						void this.goal("drop").catch(warn("goal"));
					}
				}

				const vibeOn = Boolean(session.getVibeModeState()?.enabled);
				if (this.#lastModes.vibe !== vibeOn) {
					this.#lastModes.vibe = vibeOn;
					void (vibeOn ? this.enterMode("vibe") : this.exitMode("vibe")).catch(warn("vibe"));
				}

				const teamOn = Boolean(session.getTeamModeState()?.enabled);
				if (this.#lastModes.team !== teamOn) {
					this.#lastModes.team = teamOn;
					void (teamOn ? this.enterMode("team") : this.exitMode("team")).catch(warn("team"));
				}
			}
			if (event.type === "model_changed") {
				const model = this.#ctx.session.model;
				if (!model) return;
				const fail = (error: unknown) => {
					this.#ctx.showWarning(`Backend model switch failed: ${String(error)}`);
					// The replica already changed its own model; pull the backend's
					// authoritative state back so the UI cannot claim a model the
					// backend rejected.
					this.#scheduleStateRefresh();
				};
				if (this.#wire) {
					void this.#wire.setModel(model.provider, model.id).catch(fail);
				} else {
					void this.client
						.send(this.#sessionId, { type: "set_model", provider: model.provider, modelId: model.id })
						.catch(fail);
				}
			} else if (event.type === "thinking_level_changed" && event.thinkingLevel) {
				const fail = (error: unknown) => {
					this.#ctx.showWarning(`Backend thinking switch failed: ${String(error)}`);
					this.#scheduleStateRefresh();
				};
				if (this.#wire) {
					void this.#wire.setThinking(event.thinkingLevel).catch(fail);
				} else {
					void this.client
						.send(this.#sessionId, {
							type: "set_thinking_level",
							level: String(event.thinkingLevel),
						})
						.catch(fail);
				}
			}
		});
	}

	/** Start the backend session's `/guided-goal` interview. */
	async startGuidedGoal(message?: string, images?: ImageContent[]): Promise<void> {
		if (this.#closed) throw new Error("Backend attachment is closed");
		if (this.#wire) {
			await this.#wire.startGuidedGoal(message, images);
			return;
		}
		await this.client.send(this.#sessionId, {
			type: "guided_goal",
			...(message ? { message } : {}),
			...(images && images.length > 0 ? { images } : {}),
		});
	}

	/**
	 * Send user input to the backend. Enter steers a live turn (matching the
	 * TUI's streaming semantics); the follow-up key queues a follow-up.
	 */
	sendPrompt(
		text: string,
		images?: ImageContent[],
		behavior?: "steer" | "followUp",
		onError?: (error: unknown) => void,
	): void {
		if (this.#closed) throw new Error("Backend attachment is closed");
		if (this.#wire) {
			const effective = behavior ?? (this.#streaming ? "steer" : undefined);
			void this.#wire.sendPrompt(text, { images, behavior: effective }).catch(error => {
				onError?.(error);
				this.#ctx.showError(`Backend prompt failed: ${error instanceof Error ? error.message : String(error)}`);
			});
			return;
		}
		const payload = images && images.length > 0 ? { images } : {};
		const command = behavior
			? behavior === "steer"
				? { type: "steer", text, ...payload }
				: { type: "follow_up", text, ...payload }
			: this.#streaming
				? { type: "steer", text, ...payload }
				: { type: "prompt", message: text, ...payload };
		void this.client.send(this.#sessionId, command).catch(error => {
			onError?.(error);
			this.#ctx.showError(`Backend prompt failed: ${error instanceof Error ? error.message : String(error)}`);
		});
	}

	/**
	 * Send a slash command to the backend for execution. Unlike {@link sendPrompt}
	 * this never steers: a builtin forwarded mid-turn must run in the backend's
	 * session, not be injected as text into the running turn.
	 */
	sendCommand(text: string, images?: ImageContent[]): void {
		if (this.#closed) throw new Error("Backend attachment is closed");
		// A forwarded builtin is not a loop body: a waiting loop must keep
		// waiting for the user's next real prompt.
		if (this.#wire) {
			void this.#wire.sendPrompt(text, { images, loopBody: false }).catch(error => {
				this.#ctx.showError(`Backend command failed: ${error instanceof Error ? error.message : String(error)}`);
			});
			return;
		}
		const payload = images && images.length > 0 ? { images } : {};
		void this.client
			.send(this.#sessionId, { type: "prompt", message: text, loopBody: false, ...payload })
			.catch(error => {
				this.#ctx.showError(`Backend command failed: ${error instanceof Error ? error.message : String(error)}`);
			});
	}

	/**
	 * Restart the serve process from any attached client. The gateway asks its
	 * host to re-exec the original argv; this link will drop and discovery
	 * reconnects once the new instance publishes its identity.
	 */
	async restartBackend(): Promise<void> {
		if (this.#closed) return;
		const result = await this.client.restartServer();
		if (!result.accepted) {
			const reasons = result.reasons?.length ? ` (${result.reasons.join("; ")})` : "";
			this.#ctx.showError(`Backend restart refused: ${result.reason ?? "unknown reason"}${reasons}`);
			return;
		}
		this.#ctx.showStatus("Backend restarting; reconnecting when it is back…", { dim: true });
	}

	/**
	 * Ask a side question in the backend's side context (`/btw`). Needs the
	 * protocol link: the HTTP command surface has no side-context command.
	 */
	sendBtw(question: string): void {
		if (this.#closed) return;
		if (!this.#wire) {
			this.#ctx.showError("Side questions need the backend protocol link; reconnect and retry.");
			return;
		}
		void this.#wire.btw(question).catch(error => {
			this.#ctx.showError(`/btw failed: ${error instanceof Error ? error.message : String(error)}`);
		});
	}

	/**
	 * Messages with their backend entry ids, oldest first. `/branch` and `/tree`
	 * pick one of these and rewind the backend transcript to it.
	 */
	async userMessages(): Promise<{ entryId: string; role: string; label: string }[]> {
		const detail = await this.client.getSession(this.#sessionId, this.#abort.signal);
		const messages = detail.context?.messages ?? [];
		const entryIds = detail.context?.entryIds ?? [];
		const out: { entryId: string; role: string; label: string }[] = [];
		for (const [index, raw] of messages.entries()) {
			const entryId = entryIds[index];
			if (!entryId || !raw || typeof raw !== "object") continue;
			const message = raw as { role?: unknown; content?: unknown };
			const role = typeof message.role === "string" ? message.role : "message";
			const text = messageText(message.content).replace(/\s+/g, " ").trim();
			if (!text) continue;
			out.push({ entryId, role, label: `${role}: ${text.length > 90 ? `${text.slice(0, 87)}…` : text}` });
		}
		return out;
	}

	/**
	 * Create a fresh backend session and move this client to it (local `/new`).
	 * The previous session keeps running; nothing is aborted or cancelled.
	 */
	async newSession(cwd = this.#ctx.sessionManager.getCwd()): Promise<string> {
		const id = await this.client.createSession(cwd, workspaceBranch(cwd));
		await this.reattach(id);
		return id;
	}

	/** Fork the backend session at its current leaf (local `/fork`). */
	async forkSession(): Promise<string> {
		const detail = await this.client.getSession(this.#sessionId, this.#abort.signal);
		// `branch()` takes a message entry id (the same id the web-ui sends);
		// `leafId` may name a non-message tree node and is only a fallback.
		const entryId = detail.context?.entryIds?.at(-1) ?? detail.leafId;
		if (!entryId) throw new Error("Backend session has no entry to fork from");
		const result = (await this.client.send(this.#sessionId, { type: "fork", entryId })) as {
			cancelled?: boolean;
			newSessionId?: string;
		};
		if (result.cancelled || !result.newSessionId) throw new Error("Backend refused to fork this session");
		await this.reattach(result.newSessionId);
		return result.newSessionId;
	}

	/** Rewind the backend transcript to an entry (local `/branch` and `/tree`). */
	async navigateTree(entryId: string): Promise<void> {
		const result = (await this.client.send(this.#sessionId, { type: "navigate_tree", entryId })) as {
			cancelled?: boolean;
		};
		if (result.cancelled) throw new Error("Backend refused to navigate the tree");
		await this.reattach(this.#sessionId);
	}

	/** Drop the model context but keep the session id/file (local `/clear`). */
	async clearContext(): Promise<number> {
		const result = (await this.client.send(this.#sessionId, { type: "reset_context" })) as {
			cancelled?: boolean;
			dropped?: number;
		};
		if (result.cancelled) throw new Error("Wait for the current turn to finish before clearing the context");
		await this.reattach(this.#sessionId);
		return typeof result.dropped === "number" ? result.dropped : 0;
	}

	/**
	 * Delete this backend session and move to a fresh one (local `/delete yes`).
	 * `purgeUsage` is the explicit advanced variant that also erases the
	 * session's retained usage rows on the backend.
	 */
	async deleteSession(purgeUsage = false): Promise<string> {
		const result = (await this.client.send(this.#sessionId, {
			type: "delete_session",
			...(purgeUsage ? { purgeUsage: true } : {}),
		})) as {
			cancelled?: boolean;
			newSessionId?: string;
		};
		if (result.cancelled || !result.newSessionId) throw new Error("Backend refused to delete this session");
		await this.reattach(result.newSessionId);
		return result.newSessionId;
	}

	/** Run the same `!` shell cell on the backend session. */
	async runBash(
		command: string,
		excludeFromContext: boolean,
	): Promise<{ output: string; exitCode?: number; cancelled: boolean; truncated: boolean }> {
		if (!this.#wire) throw new Error("The backend has no protocol link; cannot run a shell command.");
		return await this.#wire.bash(command, excludeFromContext);
	}

	/** Run the same Python cell on the backend session. */
	async runPython(
		code: string,
		excludeFromContext: boolean,
	): Promise<{ output: string; exitCode?: number; cancelled: boolean; truncated: boolean }> {
		return (await this.client.send(this.#sessionId, { type: "python", code, excludeFromContext })) as {
			output: string;
			exitCode?: number;
			cancelled: boolean;
			truncated: boolean;
		};
	}

	/**
	 * The active Team Hub projection owned by this backend session. An inactive
	 * session returns `active: false`; the caller must say so explicitly and
	 * never substitute the local Super Team database.
	 */
	async readTeamHub(): Promise<BackendTeamHubRead> {
		const result = await this.client.send(this.#sessionId, { type: "get_team_hub" }, this.#abort.signal);
		if (!isRecord(result)) throw new Error("Backend returned no Team Hub state");
		if (result.active === false) {
			if (result.reason === "not-in-team-mode" || result.reason === "no-active-team") {
				return { active: false, reason: result.reason };
			}
			throw new Error("Backend returned an invalid Team Hub response");
		}
		if (result.active !== true || !isRecord(result.snapshot)) {
			throw new Error("Backend returned an invalid Team Hub response");
		}
		const snapshot = result.snapshot as unknown as ActiveTeamHubSnapshot;
		if (!Array.isArray(snapshot.agents) || !Array.isArray(snapshot.rooms)) {
			throw new Error("Backend returned an invalid Team Hub snapshot");
		}
		return { active: true, snapshot };
	}

	/** Post into the backend session's active Team room as its captured owner. */
	async postTeamRoom(
		body: string,
		room: "team" | "mains" | "leader",
		targets?: readonly string[],
	): Promise<{ readonly seq: number }> {
		const result = await this.client.send(
			this.#sessionId,
			{ type: "post_team_room", body, room, ...(targets === undefined ? {} : { targets: [...targets] }) },
			this.#abort.signal,
		);
		if (!isRecord(result) || typeof result.seq !== "number" || !Number.isSafeInteger(result.seq)) {
			throw new Error("Backend returned an invalid Team room post response");
		}
		return { seq: result.seq };
	}

	/**
	 * Explicitly relocate the host session (ADR-0198): `/move` only. `/cd` and
	 * path clicks switch the connected session instead and never reach this.
	 */
	async changeCwd(cwd: string): Promise<void> {
		await this.client.send(this.#sessionId, { type: "change_cwd", cwd });
		await this.reattach(this.#sessionId);
	}

	/**
	 * Switch this client's workspace (ADR-0198): reattach the host session bound
	 * to `target`, or create one there and attach it. The previously displayed
	 * host session keeps running. This never relocates a session — `/move` and
	 * `changeCwd` own that.
	 */
	async switchWorkspace(target: string): Promise<AttachedWorkspaceSwitch> {
		const switched = await switchAttachedWorkspace(
			{
				client: this.client,
				currentSessionId: () => this.#sessionId,
				currentWorkspace: () => this.#ctx.sessionManager.getCwd(),
				reattach: sessionId => this.reattach(sessionId),
			},
			target,
		);
		return switched;
	}

	/** Resolve a listed id prefix before disconnecting from the visible session. */
	async resumeSession(input: string): Promise<void> {
		const { sessions } = await this.client.listSessions();
		const addresses = (session: BackendSessionInfo): string[] => [session.id, ...(session.aliases ?? [])];
		const exact = sessions.find(session => addresses(session).includes(input));
		const matches = exact ? [exact] : sessions.filter(session => addresses(session).some(id => id.startsWith(input)));
		if (matches.length > 1) throw new Error(`Session prefix "${input}" is ambiguous`);
		await this.reattach(matches[0]?.id ?? input);
	}

	/** Cancel the backend's in-flight turn. */
	sendAbort(): void {
		if (this.#closed) return;
		if (this.#wire) {
			void this.#wire.abort().catch(error => {
				logger.warn("backend attach abort failed", { error: String(error) });
			});
			return;
		}
		void this.client.send(this.#sessionId, { type: "abort" }).catch(error => {
			logger.warn("backend attach abort failed", { error: String(error) });
		});
	}

	/**
	 * Move this client to another backend session (`/new`, `/resume <id>`). The
	 * replica is rebuilt and the event stream follows the new id; the previous
	 * backend session keeps running.
	 */
	async reattach(sessionId: string): Promise<void> {
		if (this.#switching) throw new Error("A backend session switch is already in progress");
		this.#switching = true;
		const previous = this.#sessionId;
		try {
			// Validate the destination before releasing the current subscription.
			await this.client.getSession(sessionId, this.#abort.signal);
			await this.#ctx.settings.flush();
			await this.#ctx.prepareSessionSwitch();
			try {
				await this.#switchAttachment(sessionId);
			} catch (error) {
				await this.#switchAttachment(previous);
				throw error;
			}
		} finally {
			this.#switching = false;
		}
	}

	async #switchAttachment(sessionId: string): Promise<void> {
		await this.detach();
		this.#sessionGeneration += 1;
		this.#closed = false;
		this.#joined = false;
		this.#terminalConflict = undefined;
		this.#movedReattachUsed = false;
		this.#abort = new AbortController();
		this.#knownEntryIds.clear();
		this.#pendingDialogs.clear();
		this.#lastSeq = 0;
		this.#streaming = false;
		this.#stateRevision = 0;
		this.#stateRefreshPending = false;
		this.#assistantStreamSynced = false;
		this.#lastModes = { plan: null, goal: null, vibe: null, team: null };
		this.#pausedGoalId = undefined;
		this.#loopState = null;
		this.#loopStateSeq += 1;
		this.#ctx.setBackendLoopStatus?.(undefined);
		this.#target = { ...this.#target, sessionId, newSession: false, explicit: true };
		await this.join();
	}

	/** Stop mirroring. The backend session keeps running. */
	async detach(): Promise<void> {
		if (this.#closed) return;
		this.#closed = true;
		this.#abort.abort();
		this.#wire?.close();
		this.#wire = undefined;
		this.#unsubscribeLocal?.();
		this.#unsubscribeLocal = undefined;
		if (this.#reconnectTimer) {
			clearTimeout(this.#reconnectTimer);
			this.#reconnectTimer = undefined;
		}
		this.#reconnectAttempts = 0;
		this.#pumping = false;
		this.#reconnectNoticeShown = false;
		this.#subagentAbort?.abort();
		this.#subagentAbort = undefined;
		await this.#subagentTask?.catch(() => undefined);
		this.#subagentTask = undefined;
		for (const dialog of this.#pendingDialogs.values()) dialog.abort.abort();
		this.#pendingDialogs.clear();
		await this.#applyChain.catch(() => undefined);
		await this.#stateRefresh;
		this.#replicaLease?.();
		this.#replicaLease = undefined;
		this.#ctx.setGuidedGoalInterviewActive?.(false);
		if (!this.#switching) {
			this.#ctx.backendAttach = undefined;
			this.#ctx.setBackendTabs?.(undefined);
			this.#ctx.statusLine.setRemotePath?.(false);
			this.#tabKeysDispose?.();
			this.#tabKeysDispose = undefined;
			this.#canonicalSessionPath = undefined;
		}
		this.#queue = undefined;
		this.#ctx.backendQueue = undefined;
		this.#ctx.updatePendingMessagesDisplay();
		// Backend subagents must not linger in the local hub after the client
		// returns to the replica/in-process session.
		this.#ctx.resetObserverRegistry();
		this.#loopState = null;
		this.#ctx.setBackendLoopStatus?.(undefined);
		this.#ctx.syncRunningSubagentBadge();
		// The replica file is a valid standalone session outside the sessions
		// dir; leave it on disk (same contract as a collab replica).
	}

	/**
	 * Seed a replica from the backend's canonical journal when it is on this
	 * machine. The gateway's `context` is a compaction window in web-DTO shapes;
	 * copying the journal preserves the full tree, compaction entries and the
	 * runtime tool-call fields the local transcript reader pairs on.
	 */
	async #seedReplicaFromFile(sourcePath: string, header: SessionHeader, tempPath: string): Promise<boolean> {
		let fd: number | undefined;
		let buffer = "";
		try {
			const out = fsSync.openSync(tempPath, "w");
			fd = out;
			// Batch writes: a large canonical journal has tens of thousands of
			// entries, and one synchronous syscall per entry stalls the UI during
			// attach. The buffer bounds memory while keeping the seed I/O local.
			const flush = (): void => {
				if (buffer.length === 0) return;
				fsSync.writeSync(out, buffer);
				buffer = "";
			};
			buffer = `${JSON.stringify(header)}\n`;
			await visitEntriesFromFile(sourcePath, entry => {
				if (entry.type === "session") return;
				if ("id" in entry && typeof entry.id === "string") this.#knownEntryIds.add(entry.id);
				buffer += `${JSON.stringify(entry)}\n`;
				if (buffer.length >= 1_048_576) flush();
			});
			flush();
			return true;
		} catch (error) {
			logger.warn("attach replica journal seed failed; using projected context", {
				path: sourcePath,
				error: String(error),
			});
			return false;
		} finally {
			if (fd !== undefined) fsSync.closeSync(fd);
		}
	}

	async #activateReplica(detail: BackendSessionDetail): Promise<void> {
		const now = new Date().toISOString();
		const messages = detail.context?.messages ?? [];
		const entryIds = detail.context?.entryIds ?? [];
		// The backend session's workspace is the only authority for an explicit
		// attach: falling back to this client's launch cwd silently records a
		// different repository as the replica's cwd (and later resurrects that
		// wrong path through replica recovery). Refuse instead of guessing.
		const backendCwd = detail.info?.cwd?.trim();
		if (!backendCwd) {
			throw new Error(
				`Backend session ${this.#sessionId} did not report its working directory; refusing to attach with the client launch directory.`,
			);
		}
		const backendPath = (detail.filePath ?? detail.info?.path) || undefined;
		this.#canonicalSessionPath = backendPath;
		// A loopback backend writes the canonical transcript into the same
		// sessions tree. Do not require the file to exist yet: `resolveSession`
		// can return the id before the first save, and the old check then put the
		// mirror in the picker's scan, leaving two rows for one conversation
		// after the canonical file appeared.
		const canonicalLocal =
			backendIsLoopback(this.#target.backend.baseUrl) &&
			backendPath !== undefined &&
			// The file is intentionally absent at first attach; resolve through
			// the deepest existing ancestor so a symlinked sessions root compares
			// equal before and after the first save.
			pathIsWithin(getSessionsDir(), backendPath, { throughMissing: true });
		const replicaDir =
			this.#replicaDirExplicit || canonicalLocal
				? this.#replicaDir
				: computeDefaultSessionDir(backendCwd, new FileSessionStorage());

		// Fallback: the gateway's compaction-window projection. Tool calls are
		// converted back to the runtime shape so results still pair locally.
		const entries: SessionEntry[] = [];
		let parentId: string | null = null;
		for (let index = 0; index < messages.length; index++) {
			const message = normalizeAttachToolCalls(messages[index] as AgentMessage);
			const id = entryIds[index] ?? mintSessionId();
			const entry: SessionMessageEntry = {
				type: "message",
				id,
				parentId,
				timestamp: messageTimestamp(message) ?? now,
				message,
			};
			entries.push(entry);
			this.#knownEntryIds.add(id);
			parentId = id;
		}

		const snapshot = detail.context?.messages?.length ?? 0;
		await fs.mkdir(replicaDir, { recursive: true });
		const replicaId = mintSessionId();
		const header: SessionHeader = {
			type: "session",
			version: CURRENT_SESSION_VERSION,
			id: replicaId,
			segmentId: replicaId,
			conversationId: replicaId,
			createdAt: now,
			identityHash: sessionIdentityHash({ conversationId: replicaId, createdAt: now }),
			timestamp: now,
			cwd: backendCwd,
			client: ATTACH_SESSION_CLIENT,
			...(detail.usageBase !== undefined ? { usageBase: detail.usageBase } : {}),
		};
		const replicaPath = path.join(replicaDir, `${this.#sessionId}-${header.id}.jsonl`);
		const storage = new FileSessionStorage();
		const lease = storage.claimSession(header.id, replicaPath, { failClosed: true });
		if (!lease) {
			throw new Error("Backend attach replica is owned by another client; detach it before re-attaching");
		}
		ATTACH_ACTIVE_REPLICA_IDS.add(header.id);
		let released = false;
		this.#replicaLease = () => {
			if (released) return;
			released = true;
			ATTACH_ACTIVE_REPLICA_IDS.delete(header.id);
			lease();
		};
		const tempPath = `${replicaPath}.${mintSessionId()}.tmp`;
		try {
			const seeded =
				canonicalLocal && backendPath !== undefined
					? await this.#seedReplicaFromFile(backendPath, header, tempPath)
					: false;
			if (!seeded) {
				await Bun.write(tempPath, `${[header, ...entries].map(entry => JSON.stringify(entry)).join("\n")}\n`);
			}
			await fs.rename(tempPath, replicaPath);
		} catch (error) {
			await fs.unlink(tempPath).catch(() => undefined);
			this.#replicaLease?.();
			this.#replicaLease = undefined;
			throw error;
		}
		this.replicaPath = replicaPath;

		// The backend session's workspace is authoritative: a client launched from
		// another directory must adopt it (local dashboards then read the same
		// checkout the prompts edit). Without this callback switchSession throws
		// SESSION_CWD_CHANGE_REJECTED and every cross-directory attach degrades to
		// an in-process session.
		const switched = await this.#ctx.session.switchSession(replicaPath, {
			keepModel: true,
			onCwdChange: async newCwd => this.#ctx.applyCwdChange(newCwd),
		});
		if (switched === false) {
			logger.warn("attach replica switch rejected", {
				target: replicaPath,
				currentCwd: this.#ctx.sessionManager.getCwd(),
				targetCwd: detail.info?.cwd,
			});
			throw new Error("Backend attach was cancelled while switching sessions");
		}
		// The old replica is no longer the local session; remove abandoned
		// mirrors for this backend session unless another live process owns one.
		await this.#sweepStaleReplicas(replicaDir, replicaPath);
		if (canonicalLocal && !this.#replicaDirExplicit) {
			// A backend that had no file at attach time got a standard-store
			// mirror; once its canonical file exists, drop that duplicate so
			// `/resume` lists the conversation once.
			const standardMirrorDir = computeDefaultSessionDir(backendCwd, new FileSessionStorage());
			await this.#sweepStaleReplicas(standardMirrorDir, "");
		}
		// The replica holds only the latest compaction's context window (or the
		// latest segment), not one entry per historical compaction; keep the
		// backend's count and cumulative usage before any async state setup so
		// the status line never flashes a partial total.
		this.#ctx.sessionManager.setCompactionCountOverride(detail.context?.compactionCount);
		if (detail.usageStatistics) this.#ctx.sessionManager.applyUsageStatistics(detail.usageStatistics);
		await this.#applyContextState(detail);
		this.#ctx.statusLine.refresh();
		this.#ctx.showStatus(
			snapshot > 0
				? `Attached to backend session (${snapshot} message${snapshot === 1 ? "" : "s"})`
				: "Attached to backend session",
			{ dim: true },
		);
	}

	/** Remove abandoned replica files for this backend session. Live leases win. */
	async #sweepStaleReplicas(replicaDir: string, currentPath: string): Promise<void> {
		const currentName = path.basename(currentPath);
		const prefix = `${this.#sessionId}-`;
		let names: string[];
		try {
			names = await fs.readdir(replicaDir);
		} catch {
			return;
		}
		for (const name of names) {
			if (name === currentName || !name.startsWith(prefix)) continue;
			const file = path.join(replicaDir, name);
			if (name.endsWith(".tmp")) {
				// A crashed writer can leave a temp behind. Age-gate the sweep so a
				// concurrent writer's in-flight temp is never deleted.
				const info = await fs.stat(file).catch(() => undefined);
				if (info && Date.now() - info.mtimeMs > 60_000) {
					await fs.unlink(file).catch(() => undefined);
				}
				continue;
			}
			if (!name.endsWith(".jsonl")) continue;
			const id = await readReplicaHeaderId(file);
			if (id && ATTACH_ACTIVE_REPLICA_IDS.has(id)) continue;
			if (!id) {
				await fs.unlink(file).catch(() => undefined);
				continue;
			}
			try {
				const lease = tryAcquireSessionLease(id);
				if (!lease) continue;
				try {
					await fs.unlink(file).catch(() => undefined);
				} finally {
					lease.release();
				}
			} catch {
				// Lock probe unavailable: keep the file rather than risk a live client.
			}
		}
	}

	/**
	 * The backend's catalog is authoritative. A model added to `models.yml`
	 * after this client started must be reloaded before a backend state shows
	 * it, or the replica silently keeps the previous model and `/model` lists
	 * stale providers.
	 */
	async #findBackendModel(session: InteractiveModeContext["session"], provider: string, modelId: string) {
		let model = session.modelRegistry.find(provider, modelId);
		if (!model) {
			await session.modelRegistry.reloadModelsConfigIfChanged();
			model = session.modelRegistry.find(provider, modelId);
		}
		return model;
	}

	/** Mirror model/thinking state without writing local session entries. */
	async #applyContextState(detail: BackendSessionDetail): Promise<void> {
		const session = this.#ctx.session;
		// An empty backend session (created by ensure_session but without its
		// first save) reports `model: {}`; a truthiness-only check would call
		// `find(undefined, undefined)` and throw a minified `.trim` TypeError,
		// degrading the whole attach to in-process.
		const contextModel = detail.context?.model;
		const provider = contextModel?.provider;
		const modelId = contextModel?.modelId;
		if (typeof provider === "string" && provider.length > 0 && typeof modelId === "string" && modelId.length > 0) {
			const model = await this.#findBackendModel(session, provider, modelId);
			if (
				model &&
				(session.agent.state.model?.id !== model.id || session.agent.state.model?.provider !== model.provider)
			) {
				session.agent.setModel(model);
			}
		}
		const thinkingLevel = detail.context?.thinkingLevel;
		if (thinkingLevel) {
			session.restoreThinkingLevel(toReasoningEffort(thinkingLevel as never));
		}
	}

	/** Open the protocol control plane; absent sockets fall back to HTTP. */
	async #connectWire(sessionId: string): Promise<void> {
		if (this.#closed || this.#wire) return;
		const { signal } = this.#abort;
		try {
			const wire = await AttachWire.connect({
				baseUrl: this.#target.backend.baseUrl,
				sessionId,
				onDialog: event => {
					if (!signal.aborted) void this.#presentUiRequest(event);
				},
				onDialogResolved: id => {
					if (signal.aborted) return;
					this.#pendingDialogs.get(id)?.abort.abort();
					this.#pendingDialogs.delete(id);
				},
				onCommandOutput: text => {
					if (signal.aborted) return;
					this.#ctx.showStatus(text, { dim: true });
				},
				onClose: (reason, code) => {
					if (signal.aborted) return;
					this.#wire = undefined;
					logger.warn("backend attach protocol link closed", { reason, code });
					const action = attachmentCloseAction(code, this.#movedReattachUsed);
					if (action === "stop") {
						this.#ctx.showStatus("Session moved again; not reattaching.", { dim: true });
						return;
					}
					if (action === "reattach-once") {
						this.#reconnectAttempts = 0;
						// Schedule while the guard is open, then close it: from here
						// only this one attempt may run until it succeeds.
						this.#scheduleReconnect(true);
						this.#movedReattachUsed = true;
						this.#ctx.showStatus("Session moved; reattaching once…", { dim: true });
						return;
					}
					// Do not announce the HTTP fallback during a backend restart:
					// the reconnect loop restores the socket in a moment.
					if (this.#joined) this.#scheduleReconnect();
				},
			});
			if (signal.aborted) wire.close();
			else this.#wire = wire;
		} catch (error) {
			logger.debug("backend attach: protocol link unavailable", { error: String(error) });
			// The initial join reports a missing socket to its caller; only an
			// established link retries in the background. A spent 4009 reattach
			// attempt must not fall back into the backoff loop.
			if (!signal.aborted && !this.#movedReattachUsed && (this.#joined || this.#pumping)) this.#scheduleReconnect();
		}
	}

	async #pumpEvents(events?: AsyncGenerator<BackendEvent>): Promise<void> {
		if (this.#pumping || this.#closed) return;
		const { signal } = this.#abort;
		this.#pumping = true;
		let dropped: unknown;
		try {
			for await (const event of events ?? this.client.events(this.#sessionId, { since: this.#lastSeq, signal })) {
				if (signal.aborted) return;
				this.#applyChain = this.#applyChain
					.then(() => this.#applyEvent(event))
					.catch(error => {
						logger.warn("backend attach event failed", { type: event.type, error: String(error) });
					});
			}
		} catch (error) {
			dropped = error;
		} finally {
			if (!signal.aborted) this.#pumping = false;
		}
		if (signal.aborted) return;
		if (dropped !== undefined) {
			logger.warn("backend attach stream dropped", {
				error: dropped instanceof Error ? dropped.message : String(dropped),
			});
			if (isTerminalAttachConflict(dropped)) {
				this.#terminalConflict = dropped.message;
				this.#ctx.showError(`Backend refused the session: ${dropped.message}`);
				return;
			}
			if (!this.#reconnectNoticeShown) {
				this.#reconnectNoticeShown = true;
				this.#ctx.showStatus("Backend connection lost; reconnecting…", { dim: true });
			}
		}
		this.#scheduleReconnect();
	}

	/** Retry discovery/health with bounded backoff after a dropped stream. */
	#scheduleReconnect(immediate = false): void {
		if (this.#closed || this.#abort.signal.aborted || this.#terminalConflict) return;
		// After a 4009 the single reattach attempt is the budget; later stream
		// drops must not resurrect the backoff loop (ADR-0204).
		if (this.#movedReattachUsed) return;
		if (this.#reconnectTimer) {
			if (!immediate) return;
			clearTimeout(this.#reconnectTimer);
		}
		const delay = immediate ? 0 : Math.min(500 * 2 ** Math.min(this.#reconnectAttempts, 4), 8_000);
		this.#reconnectTimer = setTimeout(() => {
			this.#reconnectTimer = undefined;
			void this.#attemptReconnect();
		}, delay);
		this.#reconnectTimer.unref?.();
	}

	async #attemptReconnect(): Promise<void> {
		if (this.#closed || this.#abort.signal.aborted || this.#terminalConflict) return;
		const { signal } = this.#abort;
		try {
			// The session must still exist on the restarted instance; a fresh
			// process that lost its store must report that rather than silently
			// showing a frozen transcript as if it were live.
			await this.client.getSession(this.#sessionId, signal);
			if (signal.aborted) return;
			const identity = await this.client.serverIdentity(signal);
			if (signal.aborted) return;
			const replaced =
				identity !== null &&
				(identity.pid !== this.#backendIdentity.pid || identity.version !== this.#backendIdentity.version);
			this.#reconnectAttempts = 0;
			await this.#connectWire(this.#sessionId);
			if (signal.aborted) return;
			await this.#restartSubagentMirror(this.#sessionId);
			if (signal.aborted) return;
			// A replacement process starts its event sequence over. Drain frames
			// already queued from the old stream before resetting the cursor; a late
			// old frame must not write its sequence back over the new stream.
			if (replaced) {
				await this.#applyChain.catch(() => undefined);
				this.#lastSeq = 0;
			}
			// Resume the stream first so transitions that happen during the
			// snapshot request are queued, not lost; the revision guard keeps a
			// late snapshot from overwriting them.
			void this.#pumpEvents();
			if (replaced) {
				// A handoff/replacement can change transcript, todo, model, queue and
				// status in ways incremental state refresh cannot express. Rebuild the
				// replica and repaint it from the new backend before saying reconnected.
				const rebuilt = await (this.#applyChain = this.#applyChain.then(() => this.#resyncFromSnapshot()));
				if (!rebuilt) return;
			} else {
				// Reconnected is only honest once the derived state is refreshed:
				// otherwise the first frame paints the replica's stale model, queue
				// and streaming flag as if it were the backend's live state.
				await this.#scheduleStateRefreshNow();
			}
			if (signal.aborted || this.#closed) return;
			// The single reattach after a 4009 completed: normal reconnect
			// behavior applies again.
			this.#movedReattachUsed = false;
			// Commit the generation only after the full rebuild succeeded. If the
			// resync failed, the next reconnect must still see the replacement and
			// retry, instead of falling back to a stale incremental refresh.
			if (identity) {
				this.#backendIdentity = identity;
				this.#target = { ...this.#target, backend: { ...this.#target.backend, identity } };
			}
			if (this.#reconnectNoticeShown) {
				this.#reconnectNoticeShown = false;
				this.#ctx.showStatus(
					replaced && identity
						? `Backend replaced (v${identity.version}); view refreshed.`
						: "Backend reconnected.",
					{ dim: true },
				);
			}
			if (replaced) {
				// The replacement host serves the persisted global strip: re-read it
				// and restore the active conversation (skip missing tabs with a warning).
				void this.tabs.restoreAfterReconnect().catch(error => {
					logger.debug("backend attach tab restore after restart failed", { error: String(error) });
				});
			}
		} catch (error) {
			if (signal.aborted) return;
			if (isTerminalAttachConflict(error)) {
				this.#terminalConflict = error.message;
				this.#ctx.showError(`Backend refused the session: ${error.message}`);
				return;
			}
			if (this.#movedReattachUsed) {
				// The session moved and this was the one reattach (ADR-0204);
				// scheduling another attempt would be the blind retry loop.
				logger.debug("backend attach reattach after session move failed", { error: String(error) });
				this.#ctx.showStatus("Session moved; could not reattach.", { dim: true });
				return;
			}
			this.#reconnectAttempts += 1;
			logger.debug("backend attach reconnect failed", { error: String(error) });
			// A backend that died and did not come back needs a replacement, not
			// an infinite retry against a closed port. Try once per outage after
			// a short grace period; reconnect continues while it runs.
			if (this.#reconnectAttempts === 3) void this.#attemptHostRecovery();
			this.#scheduleReconnect();
		}
	}

	async #attemptHostRecovery(): Promise<void> {
		if (this.#closed || this.#recovering || !this.#recoverHost) return;
		this.#recovering = true;
		try {
			const recovered = await this.#recoverHost();
			if (recovered && !this.#closed) {
				this.#reconnectAttempts = 0;
				this.#scheduleReconnect();
			}
		} catch (error) {
			logger.debug("backend attach host recovery failed", { error: String(error) });
		} finally {
			this.#recovering = false;
		}
	}

	/**
	 * The backend discarded its durable-entry replay buffer: the replica is
	 * missing entries the stream can no longer replay. Replace the local
	 * transcript with the authoritative snapshot and replay it, instead of
	 * leaving the stale replica painted as live. Runs inside the apply chain
	 * so no live frame lands halfway through the rebuild.
	 */
	async #resyncFromSnapshot(): Promise<boolean> {
		if (this.#closed || this.#resyncing) return false;
		this.#resyncing = true;
		this.#ctx.showStatus("Backend stream fell behind; rebuilding the local view…", { dim: true });
		try {
			const detail = await this.client.getSession(this.#sessionId, this.#abort.signal);
			if (this.#closed) return false;
			const hudVisibility = getTodoHudVisibility(
				this.#ctx.sessionManager.getBranch?.() ?? [],
				this.#ctx.todoPhases ?? [],
			);
			// The superseded replica is replaced wholesale; keep its lease while
			// `#activateReplica` switches (it may still flush the old file) and
			// drop it only after the switch. The local mirror is detached for the
			// switch so replacing the transcript cannot be mistaken for the
			// operator switching modes off.
			this.#unsubscribeLocal?.();
			this.#unsubscribeLocal = undefined;
			const previousLease = this.#replicaLease;
			const previousReplicaPath = this.replicaPath;
			this.#knownEntryIds.clear();
			try {
				await this.#activateReplica(detail);
			} catch (error) {
				// Activation may have installed a lease for a replica it could not
				// switch to; the old session is still current, so restore its lease.
				if (this.#replicaLease !== previousLease) {
					this.#replicaLease?.();
					this.#replicaLease = previousLease;
				}
				throw error;
			}
			// Remove the superseded mirror while this client still holds its
			// lease, so no other process can adopt it mid-delete.
			if (previousReplicaPath && previousReplicaPath !== this.replicaPath) {
				await fs.unlink(previousReplicaPath).catch(() => undefined);
			}
			previousLease?.();
			if (this.#closed) return false;
			this.#ctx.clearTransientSessionUi();
			this.#ctx.resetObserverRegistry();
			await this.#restartSubagentMirror(this.#sessionId);
			this.#ctx.statusLine.refresh();
			await this.#ctx.renderInitialMessages({ clearTerminalHistory: true });
			await this.#ctx.reloadTodos();
			// A reveal/dismissal is a client-only replica entry; the canonical
			// backend journal does not carry it. Re-bind it when the fresh branch
			// still has the same TODO snapshot.
			if (hudVisibility) {
				const branch = this.#ctx.sessionManager.getBranch?.() ?? [];
				if (!getTodoHudVisibility(branch, this.#ctx.todoPhases ?? [])) {
					const data = createTodoHudStateData(branch, this.#ctx.todoPhases ?? [], hudVisibility);
					if (data) this.#ctx.sessionManager.appendCustomEntry(TODO_HUD_STATE_CUSTOM_TYPE, data);
				}
			}
			await this.#scheduleStateRefreshNow();
			this.#mirrorLocalSession();
			return true;
		} catch (error) {
			logger.warn("backend attach resync failed", { error: String(error) });
			if (!this.#closed) {
				this.#ctx.showWarning("Backend stream fell behind; reconnecting to the live view.");
				this.#scheduleReconnect();
			}
			return false;
		} finally {
			this.#resyncing = false;
			if (!this.#closed && this.#joined && !this.#unsubscribeLocal) this.#mirrorLocalSession();
		}
	}

	async #applyEvent(event: BackendEvent): Promise<void> {
		// A detach/resync may win the race against an already-queued frame; a
		// closed link must never paint another session's state.
		if (this.#closed) return;
		// Mark state-bearing pushes so a `get_state` snapshot that started
		// before them cannot overwrite their newer values.
		if (
			event.type === "agent_start" ||
			event.type === "agent_end" ||
			event.type === "running" ||
			event.type === "not-running" ||
			event.type === "queue_update" ||
			event.type === "mode_changed" ||
			event.type === "loop_state" ||
			event.type === "model_changed" ||
			event.type === "thinking_level_changed" ||
			event.type === "tool_execution_end" ||
			event.type === "message_end" ||
			event.type === "state_changed"
		) {
			this.#stateRevision += 1;
		}
		if (event.type === "agent_start" || event.type === "running") this.#streaming = true;
		if (event.type === "agent_end" || event.type === "not-running") this.#streaming = false;
		switch (event.type) {
			case "connected": {
				const canonical = typeof event.sessionId === "string" ? event.sessionId : "";
				if (canonical.length > 0 && canonical !== this.#sessionId) {
					this.#sessionId = canonical;
					this.#target = { ...this.#target, sessionId: canonical };
				}
				return;
			}
			case "cwd_changed": {
				const cwd = typeof event.cwd === "string" ? event.cwd.trim() : "";
				if (cwd.length > 0) await this.#applyRemoteCwdChange(cwd);
				return;
			}
			case "resync":
				// A user-driven session switch is already rebuilding the replica.
				if (this.#switching) return;
				// The backend dropped its replay buffer, so entries missing from the
				// replica cannot be recovered from this stream. Rebuild from a fresh
				// snapshot; never keep showing the stale replica as live.
				await this.#resyncFromSnapshot();
				return;
			case "session_entry": {
				const seq = typeof event.seq === "number" ? event.seq : undefined;
				if (seq !== undefined) this.#lastSeq = Math.max(this.#lastSeq, seq);
				const entry = event.entry;
				if (!isRecord(entry) || typeof entry.id !== "string") return;
				if (this.#knownEntryIds.has(entry.id)) return;
				this.#knownEntryIds.add(entry.id);
				const sessionEntry = entry as unknown as SessionEntry;
				// A TODO/compaction entry can change the HUD while a `get_state`
				// snapshot is in flight; invalidate that snapshot before ingesting.
				if (isTodoSessionEntry(sessionEntry)) this.#stateRevision += 1;
				// Capture before ingest: the replica override may already report N,
				// while its index has no historical compaction entries.
				const priorCompactionCount =
					sessionEntry.type === "compaction" ? this.#ctx.sessionManager.getCompactionCount() : undefined;
				this.#ctx.sessionManager.ingestReplicatedEntry(sessionEntry);
				if (priorCompactionCount !== undefined) {
					// The backend's count is authoritative, but a live compaction can
					// arrive before the next state refresh; keep the marker moving.
					this.#ctx.sessionManager.setCompactionCountOverride(priorCompactionCount + 1);
					this.#ctx.statusLine.refresh();
				}
				if (entry.type === "message" && isRecord(entry.message)) {
					// A durable backend write carries the runtime AgentMessage shape.
					const message = entry.message as unknown as SessionMessageEntry["message"];
					this.#ctx.session.agent.replaceMessages([...this.#ctx.session.messages, message]);
					// The backend persists the canonical user row, but only a local
					// optimistic submission needs it painted before the next turn event.
					if (message.role === "user" && this.#ctx.optimisticUserMessageSignature !== undefined) {
						await this.#ctx.eventController.dispatchSessionEvent({ type: "message_start", message } as never);
					}
				}
				if (isTodoSessionEntry(sessionEntry)) {
					// `ingestReplicatedEntry` records the branch entry but does not
					// advance the replica's TodoTracker; re-read it before painting.
					this.#ctx.session.syncTodoPhasesFromBranch?.();
					await this.#ctx.reloadTodos();
				}
				return;
			}
			case "extension_ui_request":
				// With a protocol link the socket delivers dialogs directly.
				if (!this.#wire) await this.#presentUiRequest(event);
				return;
			case "extension_ui_resolved": {
				if (this.#wire) return;
				const id = typeof event.id === "string" ? event.id : undefined;
				if (id) {
					this.#pendingDialogs.get(id)?.abort.abort();
					this.#pendingDialogs.delete(id);
				}
				return;
			}
			case "plan_proposed":
				// Do not await: the plan review overlay stays up while the operator
				// decides, and holding the serialized apply chain would freeze every
				// later streamed frame (the local TUI detaches the same dispatch).
				void this.#presentPlanApproval(event);
				return;
			case "mode_changed":
				this.#applyModeEvent(event);
				return;
			case "state_changed":
				this.#scheduleStateRefresh();
				return;
			case "loop_state":
				this.#loopStateSeq += 1;
				this.#applyLoopSnapshot(event.state);
				return;
			case "command_output": {
				if (typeof event.text === "string" && event.text.length > 0)
					this.#ctx.showStatus(event.text, { dim: true });
				return;
			}
			case "running":
				this.#streaming = true;
				return;
			case "not-running":
				this.#streaming = false;
				return;
			case "queue_update":
				// The push carries the backend's current live-steered count. Only a
				// pre-v2 backend omits it, and then the last snapshot is the best
				// fallback rather than a fabricated zero.
				this.#applyQueue(event);
				return;
			case "connected_state":
				return;
			default:
				break;
		}

		// Turn/tool/message frames use the runtime event vocabulary; the local
		// controller is transport-agnostic once it receives them.
		if (event.type === "message_start" && isRecord(event.message) && event.message.role === "assistant") {
			this.#assistantStreamSynced = true;
		} else if (
			event.type === "message_update" &&
			isRecord(event.message) &&
			event.message.role === "assistant" &&
			!this.#assistantStreamSynced
		) {
			this.#assistantStreamSynced = true;
			await this.#ctx.eventController.dispatchSessionEvent({
				type: "message_start",
				message: event.message,
			} as never);
		}
		await this.#ctx.eventController.dispatchSessionEvent(event as never);
	}

	/**
	 * Apply a backend-initiated workspace move (`/cd` from another attached
	 * client) to this client's derived state. Never sends `change_cwd` back to
	 * the backend: the backend already moved the canonical session file.
	 */
	async #applyRemoteCwdChange(nextCwd: string): Promise<void> {
		if (this.#closed || this.#switching) return;
		const manager = this.#ctx.sessionManager;
		const current = manager.getCwd();
		if (normalizeCwdForCompare(current) === normalizeCwdForCompare(nextCwd)) return;
		// Keep the local replica's persisted cwd in step too: if the backend stops
		// later, replica recovery must not resurrect the previous workspace.
		const header = manager.getHeader?.();
		const previousHeaderCwd = header?.cwd;
		if (header) header.cwd = nextCwd;
		manager.setCwdWithoutRelocation(nextCwd);
		const applied = await this.#ctx.applyCwdChange(nextCwd);
		if (!applied) {
			if (header && previousHeaderCwd !== undefined) header.cwd = previousHeaderCwd;
			manager.setCwdWithoutRelocation(current);
			return;
		}
		await this.#rewriteReplicaHeaderCwd(nextCwd);
		this.#ctx.showStatus(`Backend session moved to ${nextCwd}`, { dim: true });
	}

	/** Rewrite only the leading session header's `cwd` in the replica file. */
	async #rewriteReplicaHeaderCwd(nextCwd: string): Promise<void> {
		const replicaPath = this.replicaPath;
		if (!replicaPath) return;
		try {
			const text = await fs.readFile(replicaPath, "utf8");
			const newline = text.indexOf("\n");
			if (newline < 0) return;
			const header = JSON.parse(text.slice(0, newline)) as Record<string, unknown>;
			if (!header || header.type !== "session") return;
			header.cwd = nextCwd;
			const tempPath = `${replicaPath}.${mintSessionId()}.tmp`;
			await fs.writeFile(tempPath, `${JSON.stringify(header)}${text.slice(newline)}`, "utf8");
			await fs.rename(tempPath, replicaPath);
		} catch (error) {
			logger.warn("attach replica cwd header update failed", { path: replicaPath, error: String(error) });
		}
	}

	#applyModeEvent(event: BackendEvent): void {
		const mode = event.mode;
		if (mode !== "plan" && mode !== "goal" && mode !== "vibe" && mode !== "team") return;
		const state = event.state;
		const enabled = isRecord(state) && state.enabled === true;
		if (mode === "plan") {
			this.#ctx.planModeEnabled = enabled;
			const planFilePath =
				isRecord(state) && typeof state.planFilePath === "string" ? state.planFilePath : undefined;
			this.#ctx.planModePlanFilePath = enabled ? planFilePath : undefined;
		}
		if (mode === "goal") {
			this.#ctx.goalModeEnabled = enabled;
			const goal = isRecord(state) && isRecord(state.goal) ? state.goal : undefined;
			this.#ctx.goalModePaused = !enabled && goal?.status === "paused";
		}
		if (mode === "vibe") this.#ctx.vibeModeEnabled = enabled;
		if (mode === "team") {
			this.#ctx.teamModeEnabled = enabled;
			this.#ctx.statusLine.setTeamMode?.(enabled);
		}
		this.#ctx.updateEditorBorderColor();
	}

	/** Answer a backend extension dialog through the same TUI primitives. */
	async #presentUiRequest(event: BackendEvent): Promise<void> {
		const id = typeof event.id === "string" ? event.id : undefined;
		const method = typeof event.method === "string" ? event.method : undefined;
		if (!id || !method) return;
		if (method === "cancel") {
			const targetId = typeof event.targetId === "string" ? event.targetId : undefined;
			if (targetId) {
				this.#pendingDialogs.get(targetId)?.abort.abort();
				this.#pendingDialogs.delete(targetId);
			}
			return;
		}
		if (method === "notify") {
			const notifyType = event.notifyType === "warning" || event.notifyType === "error" ? event.notifyType : "info";
			this.#ctx.showHookNotify(String(event.message ?? ""), notifyType);
			return;
		}
		if (method === "setStatus") {
			this.#ctx.setHookStatus(
				String(event.statusKey ?? ""),
				event.statusText === undefined ? undefined : String(event.statusText),
			);
			return;
		}
		if (method === "setWidget") {
			const lines = Array.isArray(event.widgetLines) ? event.widgetLines.map(String) : undefined;
			this.#ctx.setHookWidget(String(event.widgetKey ?? ""), lines ?? [], {
				placement: event.widgetPlacement === "belowEditor" ? "belowEditor" : "aboveEditor",
			});
			return;
		}
		if (method === "setTitle") {
			this.#ctx.showStatus(String(event.title ?? ""));
			return;
		}
		if (method === "set_editor_text") {
			this.#ctx.composer.setText(String(event.text ?? ""));
			return;
		}
		if (method === "open_url") {
			// Fire-and-forget OAuth instruction: show the URL (and the local
			// shortcut when the provider offers one); the pasted code arrives on a
			// following `input` request.
			const url = typeof event.url === "string" ? event.url : "";
			const launchUrl = typeof event.launchUrl === "string" ? event.launchUrl : undefined;
			const instructions = typeof event.instructions === "string" ? event.instructions : undefined;
			const lines = [instructions, url, launchUrl && launchUrl !== url ? `Local shortcut: ${launchUrl}` : undefined]
				.filter((line): line is string => Boolean(line))
				.join("\n");
			this.#ctx.showHookNotify(lines || "Complete sign-in in your browser.", "info");
			return;
		}
		if (method === "custom") return; // custom UI components are not part of the TUI client

		const abort = new AbortController();
		this.#pendingDialogs.set(id, { abort });
		const signal = abort.signal;
		try {
			if (method === "select") {
				const options = Array.isArray(event.options) ? event.options.map(String) : [];
				const value = await this.#ctx.showHookSelector(String(event.title ?? ""), options, { signal });
				await this.#respond(id, value === undefined ? { cancelled: true } : { value });
			} else if (method === "confirm") {
				const title = `${String(event.title ?? "")}\n${String(event.message ?? "")}`;
				const value = await this.#ctx.showHookSelector(title, ["Yes", "No"], { signal });
				await this.#respond(id, value === undefined ? { cancelled: true } : { confirmed: value === "Yes" });
			} else if (method === "input") {
				const placeholder = typeof event.placeholder === "string" ? event.placeholder : undefined;
				const value = await this.#ctx.showHookInput(String(event.title ?? ""), placeholder);
				await this.#respond(id, value === undefined ? { cancelled: true } : { value });
			} else if (method === "editor") {
				const prefill = typeof event.prefill === "string" ? event.prefill : undefined;
				const value = await this.#ctx.showHookEditor(String(event.title ?? ""), prefill, { signal });
				await this.#respond(id, value === undefined ? { cancelled: true } : { value });
			} else if (method === "ask") {
				const questions = Array.isArray(event.questions) ? (event.questions as ExtensionAskDialogQuestion[]) : [];
				const result = await this.#ctx.showAskDialog?.(questions, { signal });
				if (!result || result.kind !== "submit") {
					await this.#respond(id, { cancelled: true });
				} else {
					await this.#respond(id, {
						answers: result.results.map(item => ({
							id: item.id,
							selectedOptions: item.selectedOptions,
							...(item.customInput !== undefined ? { customInput: item.customInput } : {}),
							...(item.note !== undefined ? { note: item.note } : {}),
						})),
					});
				}
			} else {
				await this.#respond(id, { cancelled: true });
			}
		} catch (error) {
			logger.warn("backend attach dialog failed", { method, error: String(error) });
			await this.#respond(id, { cancelled: true }).catch(() => undefined);
		} finally {
			this.#pendingDialogs.delete(id);
		}
	}

	async #respond(id: string, body: Record<string, unknown>): Promise<void> {
		if (this.#wire) {
			this.#wire.respond(id, body);
			return;
		}
		await this.client.respondExtensionUi({ id, ...body }, this.#abort.signal);
	}

	/**
	 * Plan review: render the plan itself (the same overlay a local session
	 * shows) and send the approval over the HTTP command plane, which is the
	 * only transport that implements `plan_approve`. The RPC socket has no such
	 * command — sending it there returned "Unknown command" and the operator's
	 * choice was silently dropped.
	 */
	async #presentPlanApproval(event: BackendEvent): Promise<void> {
		if (this.#closed) return;
		const planFilePath = typeof event.planFilePath === "string" ? event.planFilePath : undefined;
		const title = typeof event.title === "string" && event.title ? event.title : "Plan mode - next step";
		let planContent = "";
		try {
			const state = (await this.client.send(this.#sessionId, { type: "get_state" })) as {
				planContent?: unknown;
			};
			if (typeof state.planContent === "string") planContent = state.planContent;
		} catch (error) {
			logger.warn("backend attach plan content unavailable", { error: String(error) });
		}
		const options = ["Approve and execute", "Approve and compact context", "Refine plan", "Cancel"].map(label => ({
			id: label,
			label,
		}));
		const choice = await this.#ctx.showPlanReview?.(planContent, title, options, {
			helpText: "Esc cancel · edit the plan inline before approving",
		});
		if (choice === undefined || choice === "Refine plan") return;
		if (!planFilePath) {
			this.#ctx.showError("Backend did not report a plan file path; nothing to approve.");
			return;
		}
		const mode: PlanApproveMode =
			choice === "Approve and execute"
				? "preserve"
				: choice === "Approve and compact context"
					? "compact"
					: "cancel";
		try {
			await this.client.send(this.#sessionId, { type: "plan_approve", planFilePath, mode });
		} catch (error) {
			this.#ctx.showError(`Backend plan approval failed: ${error instanceof Error ? error.message : String(error)}`);
		}
	}

	/**
	 * Pull the backend's derived state after `state_changed`: model, thinking,
	 * todos and the streaming flag are owned by the running session and the
	 * replica does not learn them from transcript entries alone.
	 */
	#scheduleStateRefresh(): void {
		if (this.#closed) return;
		if (this.#stateRefresh) {
			// Do not drop a refresh requested mid-flight: the snapshot in flight
			// predates whatever `state_changed` announced. Run one more pass after.
			this.#stateRefreshPending = true;
			return;
		}
		this.#stateRefresh = (async () => {
			do {
				this.#stateRefreshPending = false;
				await this.#refreshStateOnce();
			} while (this.#stateRefreshPending && !this.#closed);
		})().finally(() => {
			this.#stateRefresh = undefined;
		});
	}

	async #refreshStateOnce(): Promise<void> {
		const generation = this.#sessionGeneration;
		const loopSeq = this.#loopStateSeq;
		const stateRevision = this.#stateRevision;
		try {
			const state = (await this.client.send(this.#sessionId, { type: "get_state" }, this.#abort.signal)) as {
				model?: { provider?: string; modelId?: string } | null;
				thinkingLevel?: string | null;
				isStreaming?: unknown;
				todoPhases?: unknown;
				todos?: unknown;
				queuedMessages?: unknown;
				modes?: unknown;
				guidedGoalInterview?: unknown;
				loop?: unknown;
				autoCompactionEnabled?: unknown;
				autoRetryEnabled?: unknown;
				compactionCount?: unknown;
			};
			if (this.#closed || generation !== this.#sessionGeneration) return;
			// Any state-bearing push that landed while the request was in flight
			// is newer than this snapshot: discard it and run one more pass
			// rather than presenting a partially stale state as live.
			if (stateRevision !== this.#stateRevision) {
				this.#stateRefreshPending = true;
				return;
			}
			if (typeof state.isStreaming === "boolean") this.#streaming = state.isStreaming;
			const session = this.#ctx.session;
			const modelState = state.model;
			if (modelState?.provider && modelState.modelId) {
				const model = await this.#findBackendModel(session, modelState.provider, modelState.modelId);
				const current = session.agent.state.model;
				if (model && (current?.id !== model.id || current?.provider !== model.provider)) {
					session.agent.setModel(model);
				}
			}
			if (typeof state.thinkingLevel === "string") {
				session.restoreThinkingLevel(toReasoningEffort(state.thinkingLevel as never));
			}
			// `get_state` names the todo mirror `todos`; accept the legacy
			// `todoPhases` spelling too, then repaint the HUD from either.
			const todoPhases = Array.isArray(state.todos) ? state.todos : state.todoPhases;
			if (Array.isArray(todoPhases)) {
				session.setTodoPhases(todoPhases as never);
				await this.#ctx.reloadTodos();
			}
			this.#applyQueue(state.queuedMessages);
			// Status flags the backend owns; the TUI reads them off the replica.
			if (typeof state.autoCompactionEnabled === "boolean") {
				session.setAutoCompactionEnabled(state.autoCompactionEnabled);
			}
			if (typeof state.autoRetryEnabled === "boolean") {
				session.setAutoRetryEnabled(state.autoRetryEnabled);
			}
			if (typeof state.compactionCount === "number" && Number.isFinite(state.compactionCount)) {
				this.#ctx.sessionManager.setCompactionCountOverride(Math.max(0, Math.trunc(state.compactionCount)));
				this.#ctx.statusLine.refresh();
			}
			this.#ctx.setGuidedGoalInterviewActive?.(state.guidedGoalInterview === true);
			if (isRecord(state.modes)) {
				for (const mode of ["plan", "goal", "vibe", "team"] as const) {
					const modeState = state.modes[mode];
					if (isRecord(modeState)) this.#applyModeEvent({ type: "mode_changed", mode, state: modeState });
				}
			}
			// A reconnect misses the transition events that produced the loop;
			// the snapshot is authoritative unless a pushed frame landed while
			// the request was in flight.
			if (loopSeq === this.#loopStateSeq) this.#applyLoopSnapshot(state.loop);
		} catch (error) {
			logger.debug("backend attach state refresh failed", { error: String(error) });
		}
	}

	/** Enter a mode on the backend (the same switch the replica mirrors). */
	async enterMode(mode: "plan" | "goal" | "vibe" | "team", options?: unknown): Promise<void> {
		await this.client.send(this.#sessionId, {
			type: "mode_enter",
			mode,
			...(options === undefined ? {} : { options }),
		});
	}

	/** Exit a mode on the backend. */
	async exitMode(mode: "plan" | "goal" | "vibe" | "team"): Promise<void> {
		await this.client.send(this.#sessionId, { type: "mode_exit", mode });
	}

	/** Run one `/goal` lifecycle operation on the backend session. */
	async goal(
		op: "get" | "create" | "resume" | "pause" | "drop" | "budget",
		options: { objective?: string; tokenBudget?: number } = {},
	): Promise<{
		goal?: { objective?: string; status?: string; tokenBudget?: number; tokensUsed?: number } | null;
		state?: unknown;
	}> {
		if (this.#wire) {
			return (await this.#wire.goal(op, options)) as {
				goal?: { objective?: string; status?: string; tokenBudget?: number; tokensUsed?: number } | null;
				state?: unknown;
			};
		}
		return (await this.client.send(this.#sessionId, {
			type: "goal",
			op,
			...(options.objective === undefined ? {} : { objective: options.objective }),
			...(options.tokenBudget === undefined ? {} : { token_budget: options.tokenBudget }),
		})) as {
			goal?: { objective?: string; status?: string; tokenBudget?: number; tokensUsed?: number } | null;
			state?: unknown;
		};
	}

	/** Apply `/loop <args>` on the backend, or stop the loop when one is active. */
	async toggleLoop(args = ""): Promise<void> {
		if (this.#loopState?.enabled) {
			await this.#loopCall("loop_stop", undefined);
			return;
		}
		await this.#loopCall("loop_start", { args });
	}

	async pauseLoop(): Promise<void> {
		if (!this.#loopState?.enabled) return;
		await this.#loopCall("loop_pause", undefined);
	}

	async resumeLoop(): Promise<void> {
		await this.#loopCall("loop_resume", undefined);
	}

	async #loopCall(
		type: "loop_start" | "loop_stop" | "loop_pause" | "loop_resume",
		extra: { args: string } | undefined,
	): Promise<void> {
		const response = (await this.client.send(this.#sessionId, {
			type,
			...(extra ? extra : {}),
		})) as { state?: unknown };
		this.#applyLoopSnapshot(response?.state);
	}

	/** Mirror a backend loop snapshot into the status line (no local scheduler). */
	#applyLoopSnapshot(value: unknown): void {
		const state = isRecord(value) && value.enabled === true ? (value as unknown as BackendLoopState) : null;
		this.#loopState = state;
		if (!state) {
			this.#ctx.setBackendLoopStatus?.(undefined);
			return;
		}
		this.#ctx.setBackendLoopStatus?.({
			state: state.paused ? "paused" : state.prompt ? "running" : "waiting",
			...(state.limit ? { limit: state.limit } : {}),
			...(state.condition ? { condition: state.condition } : {}),
		});
	}

	/** Mirror the backend's pending queue into the composer chips. */
	#applyQueue(value: unknown): void {
		const record = isRecord(value) ? value : undefined;
		const strings = (candidate: unknown): string[] =>
			Array.isArray(candidate) ? candidate.filter((item): item is string => typeof item === "string") : [];
		const liveSteered =
			record && typeof record.liveSteered === "number" && Number.isFinite(record.liveSteered)
				? Math.max(0, Math.trunc(record.liveSteered))
				: undefined;
		this.#queue = {
			steering: strings(record?.steering),
			followUp: strings(record?.followUp),
			liveSteered: liveSteered ?? this.#queue?.liveSteered ?? 0,
		};
		this.#ctx.backendQueue = this.#queue;
		this.#ctx.updatePendingMessagesDisplay();
	}

	/** Withdraw the newest backend queued message so the composer can edit it. */
	async removeQueuedMessage(
		queue: "steering" | "followUp",
	): Promise<{ removed: boolean; text?: string; images?: ImageContent[] }> {
		const current = this.#queue ?? { steering: [], followUp: [], liveSteered: 0 };
		const list = queue === "steering" ? current.steering : current.followUp;
		const text = list[list.length - 1];
		if (text === undefined) return { removed: false };
		const result = this.#wire
			? await this.#wire.removeQueuedMessage(text, queue)
			: ((await this.client.send(this.#sessionId, {
					type: "remove_queued_message",
					message: text,
					queue,
				})) as { removed?: unknown; images?: ImageContent[] } | undefined);
		await this.#scheduleStateRefreshNow();
		return { removed: result?.removed === true, text, images: result?.images as ImageContent[] | undefined };
	}

	/** Promote the first matching backend queued follow-up into steering. */
	async promoteQueuedMessage(text: string): Promise<boolean> {
		const result = this.#wire
			? await this.#wire.promoteQueuedMessage(text)
			: ((await this.client.send(this.#sessionId, { type: "promote_queued_message", message: text })) as
					| { promoted?: unknown }
					| undefined);
		await this.#scheduleStateRefreshNow();
		return result?.promoted === true;
	}

	/** Empty Enter on a backend-owned turn: abort and let the backend deliver its queued input. */
	async abortAndDeliverQueue(): Promise<boolean> {
		const result = this.#wire
			? await this.#wire.abortAndDeliverQueue()
			: ((await this.client.send(this.#sessionId, { type: "abort_and_deliver_queue" })) as
					| { aborted?: unknown }
					| undefined);
		const aborted = result?.aborted === true;
		if (aborted) this.#streaming = false;
		await this.#scheduleStateRefreshNow();
		return aborted;
	}

	/** Esc on a backend-owned turn: withdraw all queued input, then abort. */
	async abortAndRestoreQueue(): Promise<{
		steering: Array<{ text: string; images?: ImageContent[] }>;
		followUp: Array<{ text: string; images?: ImageContent[] }>;
	}> {
		const result = this.#wire
			? ((await this.#wire.abortAndRestoreQueue()) as {
					steering?: Array<{ text?: unknown; images?: ImageContent[] }>;
					followUp?: Array<{ text?: unknown; images?: ImageContent[] }>;
				})
			: ((await this.client.send(this.#sessionId, { type: "abort_and_restore_queue" })) as
					| {
							steering?: Array<{ text?: unknown; images?: ImageContent[] }>;
							followUp?: Array<{ text?: unknown; images?: ImageContent[] }>;
					  }
					| undefined);
		const entries = (
			list: Array<{ text?: unknown; images?: ImageContent[] }> | undefined,
		): Array<{ text: string; images?: ImageContent[] }> =>
			(list ?? []).flatMap(item =>
				typeof item.text === "string" ? [{ text: item.text, ...(item.images ? { images: item.images } : {}) }] : [],
			);
		this.#streaming = false;
		await this.#scheduleStateRefreshNow();
		return { steering: entries(result?.steering), followUp: entries(result?.followUp) };
	}

	/** Await a fresh state snapshot instead of returning before the queued refresh runs. */
	async #scheduleStateRefreshNow(): Promise<void> {
		this.#scheduleStateRefresh();
		await this.#stateRefresh?.catch(() => undefined);
	}

	/** Review the backend's current plan and offer the approval choices. */
	async reviewPlan(): Promise<void> {
		const state = (await this.client.send(this.#sessionId, { type: "get_state" })) as {
			planContent?: unknown;
			planFilePath?: unknown;
		};
		const content = typeof state.planContent === "string" ? state.planContent : "";
		const planFilePath = typeof state.planFilePath === "string" ? state.planFilePath : undefined;
		if (!content.trim()) {
			this.#ctx.showStatus("The backend session has no plan to review.");
			return;
		}
		const options = ["Approve and execute", "Approve and compact context", "Refine plan", "Cancel"].map(label => ({
			id: label,
			label,
		}));
		const choice = await this.#ctx.showPlanReview?.(content, "Plan mode - next step", options, {
			helpText: "Esc cancel",
		});
		if (choice === undefined || choice === "Refine plan") return;
		if (!planFilePath) {
			this.#ctx.showError("Backend did not report a plan file path; nothing to approve.");
			return;
		}
		const mode: PlanApproveMode =
			choice === "Approve and execute"
				? "preserve"
				: choice === "Approve and compact context"
					? "compact"
					: "cancel";
		try {
			await this.client.send(this.#sessionId, { type: "plan_approve", planFilePath, mode });
		} catch (error) {
			this.#ctx.showError(`Backend plan approval failed: ${error instanceof Error ? error.message : String(error)}`);
		}
	}

	/** OAuth providers the backend can sign into. */
	async getLoginProviders(): Promise<{ id: string; name: string; available: boolean; authenticated: boolean }[]> {
		if (!this.#wire) throw new Error("The backend has no protocol link; cannot list login providers.");
		return await this.#wire.getLoginProviders();
	}

	/** Sign in through the backend (dialogs arrive on the wire). */
	async login(providerId: string): Promise<void> {
		if (!this.#wire) throw new Error("The backend has no protocol link; cannot sign in.");
		await this.#wire.login(providerId);
	}

	async getLogoutAccounts(providerId: string): Promise<{ credentialId: number; label: string }[]> {
		if (!this.#wire) throw new Error("The backend has no protocol link; cannot list accounts.");
		return await this.#wire.getLogoutAccounts(providerId);
	}

	async logout(providerId: string, credentialId: number): Promise<void> {
		if (!this.#wire) throw new Error("The backend has no protocol link; cannot sign out.");
		await this.#wire.logout(providerId, credentialId);
	}

	/** Cancel the backend's in-flight turn. */

	/** Look up a session by id for addressing (`--attach-session`). */
	static async findSession(client: BackendClient, sessionId: string): Promise<BackendSessionInfo | undefined> {
		const { sessions } = await client.listSessions();
		// A historical segment id addresses the same conversation.
		return (
			sessions.find(session => session.id === sessionId) ??
			sessions.find(session => session.aliases?.includes(sessionId))
		);
	}
}

/** Plain text of a transcript message content (string or text blocks). */
function messageText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.filter(
			(block): block is { type: string; text: string } =>
				typeof block === "object" && block !== null && (block as { type?: unknown }).type === "text",
		)
		.map(block => block.text)
		.join("\n");
}
