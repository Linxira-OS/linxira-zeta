/**
 * The active Team workspace overlay: one fullscreen surface per shell backed
 * by the live Vibe Team projection (`createActiveTeamHubSource`), not the
 * legacy Team database. `/team hub` uses this whenever Team mode is enabled;
 * the legacy DB Hub remains the Super Team surface.
 *
 * The page carries the `zeta.team.workspace` role so a native TSP terminal
 * opens it as its own screen, while a plain TUI draws the same three-column
 * tree as a fullscreen overlay.
 */
import { signal, type JSXNode } from "@linxiraos/pi-tui";
import {
	attachedTeamHubInactiveMessage,
	createAttachedTeamHubSource,
	type BackendTeamHubLink,
	type BackendTeamHubRead,
} from "../../backend/attach-team-hub";
import { createActiveTeamHubSource } from "../../vibe/team-hub-data";
import { resolveSessionOwnerScope } from "../../vibe/runtime";
import type { AgentSession } from "../../session/agent-session";
import {
	agentSessionToolSession,
	configureWorkerSession,
	parseTeamConfigureArgs,
	parseTeamSpawnArgs,
	spawnTeamWorkerFromAgentSession,
} from "../../team/worker-service";
import type { OverlayHandle } from "../../ui/shell";
import {
	ActiveTeamWorkspacePanel,
	type ActiveTeamWorkspacePanelProps,
} from "../../ui/overlays/panels/active-team-workspace-panel";
import type { InteractiveModeContext } from "../types";
import {
	ActiveTeamHubModel,
	type ActiveTeamAgentRow,
	type ActiveTeamHubSource,
	type ActiveTeamRepoRow,
} from "../view-model/overlays/active-team-hub";
import { fullscreenMenuView } from "./selector-views";

/** The host members the active workspace needs (InteractiveMode passes itself). */
export type ActiveTeamWorkspaceHost = Pick<InteractiveModeContext, "shell" | "focusAgentSession">;

export interface PresentActiveTeamWorkspaceOptions {
	/** Test seam; production reads the live Vibe Team projection. */
	readonly source?: ActiveTeamHubSource;
	/** Open Agent Hub; the workspace closes first. Omitted in a standalone mount. */
	readonly openAgentHub?: (agentId?: string) => void;
	/** Attached replicas hand Enter to Agent Hub; a local worker opens a direct chat. */
	readonly observeViaAgentHub?: boolean;
	/**
	 * Whether Enter may attach to the selected agent. An attached replica does
	 * not own the backend's worker sessions, so its workspace disables it.
	 */
	readonly canObserveAgents?: boolean;
	/** Open `/git` on a selected Team base/worktree; defaults to the real Git TUI. */
	readonly openGit?: (repo: ActiveTeamRepoRow) => void | Promise<void>;
}

export interface ActiveTeamWorkspacePresentation {
	readonly handle: OverlayHandle;
	readonly model: ActiveTeamHubModel;
	/** Resolves after the first snapshot settles. */
	readonly ready: Promise<void>;
}

/** An attached workspace either opens on the backend projection or explains why it cannot. */
export type AttachedTeamWorkspaceResult =
	| { readonly kind: "opened"; readonly presentation: ActiveTeamWorkspacePresentation }
	| { readonly kind: "unavailable"; readonly message: string };

/** The session fields the source captures: owner, parent session and its file. */
export interface ActiveTeamWorkspaceSession {
	getAgentId(): string | undefined;
	readonly sessionManager: {
		getSessionId(): string;
		getSessionFile(): string | null | undefined;
		/** Current project directory; resolves the Team marker for the repo pane. */
		getCwd?(): string;
	};
}

const openByShell = new WeakMap<object, ActiveTeamWorkspacePresentation>();

function workerTokenize(command: string): string[] {
	return command.trim().split(/\s+/u).filter(Boolean);
}

/**
 * Worker controls for a local Team owner session. The Team Hub prompt passes
 * the raw command line; parsing and dispatch stay in the shared worker
 * service so `/team spawn`, `vibe_spawn`, Pages and the Hub share validation.
 */
export function createAgentSessionWorkerControls(session: AgentSession): {
	readonly spawnWorker: NonNullable<ActiveTeamHubSource["spawnWorker"]>;
	readonly configureWorker: NonNullable<ActiveTeamHubSource["configureWorker"]>;
} {
	const assertTeamMode = (): void => {
		if (session.getTeamModeState?.()?.enabled !== true) {
			throw new Error("Enter Team mode first (/team on), then use Team Hub worker controls.");
		}
	};
	return {
		spawnWorker: async command => {
			assertTeamMode();
			const parsed = parseTeamSpawnArgs(workerTokenize(command));
			const worker = await spawnTeamWorkerFromAgentSession(session, parsed, { ensureTeacherTemplate: true });
			return {
				id: worker.id,
				role: worker.role,
				cli: worker.cli,
				...(worker.lifecycle === undefined ? {} : { lifecycle: worker.lifecycle }),
				...(worker.personaId === undefined ? {} : { personaId: worker.personaId }),
				...(worker.model === undefined ? {} : { model: worker.model }),
				...(worker.thinking === undefined ? {} : { thinking: worker.thinking }),
			};
		},
		configureWorker: async (workerId, command) => {
			assertTeamMode();
			const parsed = parseTeamConfigureArgs(workerTokenize(command));
			const outcome = await configureWorkerSession(agentSessionToolSession(session), {
				session: workerId,
				...(parsed.model === undefined ? {} : { model: parsed.model }),
				...(parsed.thinking === undefined ? {} : { thinking: parsed.thinking }),
			});
			return {
				id: outcome.id,
				...(outcome.model === undefined ? {} : { model: outcome.model }),
				...(outcome.thinking === undefined ? {} : { thinking: outcome.thinking }),
				liveUpdated: outcome.liveUpdated,
			};
		},
	};
}

function agentSessionForWorkerControls(session: ActiveTeamWorkspaceSession): AgentSession | undefined {
	const candidate = session as Partial<AgentSession>;
	return typeof candidate.getAgentId === "function" &&
		typeof candidate.getTeamModeState === "function" &&
		typeof candidate.getSessionAgents === "function" &&
		candidate.sessionManager !== undefined &&
		typeof candidate.sessionManager.getSessionId === "function" &&
		candidate.settings !== undefined &&
		candidate.modelRegistry !== undefined
		? (candidate as AgentSession)
		: undefined;
}

/** Real `/git` flow, loaded on demand so the workspace tree stays light. */
function openGitInShell(shell: ActiveTeamWorkspaceHost["shell"], repo: ActiveTeamRepoRow): Promise<void> {
	return import("../../cli/git-tui").then(module => module.showGitOverlay(shell, { cwd: repo.path }));
}

/**
 * The fullscreen view the workspace mounts: the page role stays on the overlay
 * (TSP title mapping), never on the panel node with the legacy painter.
 */
export function activeTeamWorkspaceView(props: ActiveTeamWorkspacePanelProps): JSXNode {
	return fullscreenMenuView("active-team-workspace", ActiveTeamWorkspacePanel(props), undefined, {
		role: "zeta.team.workspace",
		onClose: props.onClose,
	});
}

/** Mount the workspace, or raise the one already open on this shell. */
export function presentActiveTeamWorkspace(
	host: ActiveTeamWorkspaceHost,
	options: PresentActiveTeamWorkspaceOptions & { readonly source: ActiveTeamHubSource },
): ActiveTeamWorkspacePresentation {
	const previous = openByShell.get(host.shell);
	if (previous && !previous.handle.closed) {
		host.shell.overlays.raise(previous.handle);
		host.shell.focus(previous.handle.node.children()[0] ?? previous.handle.node);
		return previous;
	}
	const rev = signal(0);
	// Assigned once the overlay exists; model callbacks close it later.
	// oxlint-disable-next-line prefer-const
	let handle: OverlayHandle | undefined;
	const close = (): void => handle?.close();
	const model = new ActiveTeamHubModel({
		source: options.source,
		requestRender: () => rev.set(rev() + 1),
		onDone: close,
		...(options.canObserveAgents === false
			? {}
			: {
					observeAgent: async (agent: ActiveTeamAgentRow) => {
						// A local worker is a real chat: the composer steers that session.
						// An attached replica does not own the worker session, so its Enter
						// keeps the Agent Hub mirror path.
						if (options.observeViaAgentHub && options.openAgentHub) {
							close();
							options.openAgentHub(agent.id);
							return;
						}
						await host.focusAgentSession(agent.id);
						close();
					},
				}),
		openAgentHub: (agentId?: string) => {
			close();
			options.openAgentHub?.(agentId);
		},
		openGit: options.openGit ?? (repo => openGitInShell(host.shell, repo)),
	});
	handle = host.shell.overlays.show(
		() =>
			activeTeamWorkspaceView({
				model,
				rev,
				size: host.shell.size,
				onClose: close,
			}),
		{
			mouse: "any",
			focus: root => root.children()[0] ?? root,
			onClose: () => {
				model.dispose();
				openByShell.delete(host.shell);
				host.shell.focus(null);
			},
		},
	);
	const presentation = { handle, model, ready: model.ready };
	openByShell.set(host.shell, presentation);
	return presentation;
}

/**
 * Open the live Team workspace for an attached backend session. The backend
 * owns the Team; this client only renders its projection. An inactive backend
 * is reported instead of opening the local legacy Team database.
 */
export async function presentAttachedTeamWorkspace(
	host: ActiveTeamWorkspaceHost,
	link: BackendTeamHubLink,
	options: Omit<PresentActiveTeamWorkspaceOptions, "source" | "canObserveAgents"> = {},
): Promise<AttachedTeamWorkspaceResult> {
	let hub: BackendTeamHubRead;
	try {
		hub = await link.readTeamHub();
	} catch (error) {
		return {
			kind: "unavailable",
			message: `Could not read the attached backend Team Hub: ${error instanceof Error ? error.message : String(error)}.`,
		};
	}
	if (!hub.active) return { kind: "unavailable", message: attachedTeamHubInactiveMessage(hub.reason) };
	const presentation = presentActiveTeamWorkspace(host, {
		source: createAttachedTeamHubSource(link, hub.snapshot),
		// The backend owns the workers, so its mirrored roster opens Agent Hub;
		// only a local session can focus the worker and type into its chat.
		canObserveAgents: options.openAgentHub !== undefined,
		observeViaAgentHub: true,
		...(options.openAgentHub ? { openAgentHub: options.openAgentHub } : {}),
	});
	return { kind: "opened", presentation };
}

/** Open the active Team workspace for `session`; only valid while Team mode is on. */
export function presentActiveTeamWorkspaceFromSession(
	host: ActiveTeamWorkspaceHost,
	session: ActiveTeamWorkspaceSession,
	options: Omit<PresentActiveTeamWorkspaceOptions, "source"> = {},
): ActiveTeamWorkspacePresentation {
	const ownerScope = resolveSessionOwnerScope({
		getAgentId: () => session.getAgentId() ?? null,
		sessionManager: session.sessionManager,
	});
	if (!ownerScope) throw new Error("Team workspace requires a stable parent session id.");
	const workerSession = agentSessionForWorkerControls(session);
	const source = createActiveTeamHubSource(ownerScope, {
		cwd: session.sessionManager.getCwd?.(),
		...(workerSession ? createAgentSessionWorkerControls(workerSession) : {}),
	});
	return presentActiveTeamWorkspace(host, { ...options, source });
}
