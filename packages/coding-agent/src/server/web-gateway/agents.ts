/**
 * Web Gateway — live agent session RPC handlers.
 *
 * Semantic port of `web-ui/lib/rpc-manager.ts`: keeps one live
 * `AgentSessionWrapper` per persistent session id and translates between the
 * web-ui RPC protocol (commands, SSE events, extension UI dialogs) and the
 * runtime `AgentSession` API. The wrapper owns extension-UI request/response
 * correlation and synthesizes the `queue_update` / `running` events the
 * runtime does not emit natively.
 *
 * DTO contract mirrors `web-ui/lib/types.ts` and the web-ui route handlers
 * byte-compatibly: responses are `{ success, data }` / `{ error }`, and the
 * SSE streams send `data: <json>\n\n` frames.
 */

import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import { unlink } from "node:fs/promises";
import type { ImageContent } from "@linxiraos/pi-ai";
import { modelsAreEqual } from "@linxiraos/pi-catalog/models";
import { logger, Snowflake } from "@linxiraos/pi-utils";
import { getAgentDir } from "@linxiraos/pi-utils/dirs";
import type { AgentProfileOptions } from "../../agent-profile";
import type { ChannelSendRequest } from "../../channels/channel-send-target";
import type { ImControlParams, ImControlResult } from "../../channels/im-control";
import { approveRemotePlan } from "../../channels/plan-approval";
import { Settings } from "../../config/settings";
import type { BashResult } from "../../exec/bash-executor";
import { type AskDialogAnswer, parseAskDialogResponse } from "../../extensibility/extensions/ask-dialog-response";
import { getSessionSlashCommands } from "../../extensibility/extensions/get-commands-handler";
import {
	type ContextUsage,
	type ExtensionAskDialogQuestion,
	type ExtensionAskDialogResult,
	type ExtensionUIContext,
	type ExtensionUIDialogOptions,
	getExtensionUISelectOptionLabel,
	timedOutAskDialogResult,
} from "../../extensibility/extensions/types";
import { RpcGoalController, type RpcGoalOp } from "../../goals/continuation-controller";
import { RpcLiveBridge } from "../../modes/rpc/rpc-live";
import { executeAcpBuiltinSlashCommand } from "../../slash-commands/acp-builtins";
import { type BackendLoopState, LoopContinuationController } from "../../loop/continuation-controller";
import type { GoalModeState } from "../../goals/state";
import type { LocalProtocolOptions } from "../../internal-urls";
import type { PlanModeState } from "../../plan-mode/state";
import { sameResumePath } from "../../resume/paths";
import { createAgentSession } from "../../sdk";
import { type AgentSession, type ModeId } from "../../session/agent-session";
import { attachPagesTimeTravel } from "../pages-host/services/time-travel-boundary";
import type { AgentSessionEvent } from "../../session/agent-session-events";
import type { SessionClient } from "../../session/session-entries";
import { SESSION_CLIENT_HEADER, clientFromHeaderValue } from "../../session/session-client";
import { rescopeSessionToCwd } from "../../session/cwd-rescope";
import { SessionManager } from "../../session/session-manager";
import { FileSessionStorage } from "../../session/session-storage";
import type { SessionOrigin } from "../../session/session-origin";
import { type TodoPhase } from "../../tools/details/todo";
import { USER_INTERRUPT_LABEL } from "../../session/messages";
import { resolveShellDirectory, stripOuterDoubleQuotes } from "../../tools/path-utils";
import { PROPOSE_DEVICE_NAME } from "../../tools/xd-url";
import type { ConfiguredThinkingLevel } from "../../thinking";
import { writeDeviceDispatch } from "../../tools/resolve";
import { EventBus } from "../../utils/event-bus";
import type { VibeModeState } from "../../vibe/state";
import { isGatewayDraining } from "./draining";
import {
	addRunningSession,
	getRunningSessionIds,
	removeRunningSession,
	subscribeRunningSessions,
} from "./running-sessions";
import { cacheSessionPath, invalidateSessionListCache, resolveSessionIdByPath, resolveSessionPath } from "./sessions";
import { SubagentSink } from "./subagents";
import { postBackendTeamRoom, readBackendTeamHub } from "./team-hub";

// ---------------------------------------------------------------------------
// DTO types (web-ui contract; see web-ui/lib/types.ts + useAgentSession.ts)
// ---------------------------------------------------------------------------

export interface AgentEvent {
	type: string;
	[key: string]: unknown;
}

type EventListener = (event: AgentEvent) => void;

/** Commands that start or extend a turn are refused while draining. */
const DRAIN_BLOCKED_COMMANDS = new Set<AgentCommand["type"]>([
	"prompt",
	"steer",
	"follow_up",
	"continue",
	"compact",
	"guided_goal",
]);
/** Goal ops that arm or resume continuations are new work; get/pause/drop/budget are not. */
const GOAL_CONTINUATION_MODE_WEB = "web";
const DRAIN_BLOCKED_GOAL_OPS = new Set<RpcGoalOp>(["create", "resume"]);

export type AgentCommand =
	| {
			type: "prompt";
			message: string;
			images?: unknown[];
			chain?: string;
			thinkingLevel?: string;
			streamingBehavior?: "steer" | "followUp";
			language?: "en" | "zh";
			/** False when the host is forwarding a slash command, not a user body. */
			loopBody?: boolean;
	  }
	| { type: "guided_goal"; message?: string; images?: unknown[] }
	| { type: "goal"; op: RpcGoalOp; objective?: string; token_budget?: number }
	| { type: "remove_queued_message"; message: string; queue: "steering" | "followUp" }
	| { type: "promote_queued_message"; message: string }
	| { type: "abort_and_restore_queue" }
	| { type: "abort_and_deliver_queue" }
	| { type: "steer"; text: string; images?: unknown[]; language?: "en" | "zh" }
	| { type: "follow_up"; text: string; images?: unknown[]; language?: "en" | "zh" }
	| { type: "abort" }
	| { type: "continue" }
	| { type: "get_state" }
	| { type: "get_team_hub" }
	| { type: "post_team_room"; body: string; room: "team" | "mains" | "leader"; targets?: string[] }
	| { type: "set_model"; provider: string; modelId: string }
	| { type: "fork"; entryId: string }
	| { type: "navigate_tree"; entryId: string }
	| { type: "reset_context" }
	| { type: "delete_session" }
	| { type: "change_cwd"; cwd: string }
	| { type: "set_thinking_level"; level: string }
	| { type: "compact"; customInstructions?: string }
	| { type: "set_session_name"; name: string }
	| { type: "get_session_stats" }
	| { type: "get_last_assistant_text" }
	| { type: "set_auto_compaction"; enabled: boolean }
	| { type: "clear_queue" }
	| { type: "get_tools" }
	| { type: "get_commands" }
	| { type: "set_tools"; toolNames: string[] }
	| { type: "reload" }
	| { type: "abort_compaction" }
	| {
			type: "extension_ui_response";
			id: string;
			value?: string;
			confirmed?: boolean;
			cancelled?: boolean;
			timedOut?: boolean;
			/** Answers to an `ask` request, one per question in request order. */
			answers?: AskDialogAnswer[];
			/** Approval decision; reserved for the approval channel (no consumer yet). */
			decision?: string;
	  }
	| { type: "extension_ui_input"; id: string; data: string }
	| { type: "set_auto_retry"; enabled: boolean }
	| { type: "bash"; command: string; excludeFromContext?: boolean }
	| { type: "python"; code: string; excludeFromContext?: boolean }
	| { type: "abort_bash" }
	| { type: "enter_plan_mode"; initialPrompt?: string }
	| { type: "plan_approve"; planFilePath: string; mode: "preserve" | "compact" | "fresh" | "cancel" }
	| { type: "mode_enter"; mode: ModeId; options?: unknown }
	| { type: "mode_exit"; mode: ModeId; options?: unknown }
	| { type: "loop_start"; args?: string }
	| { type: "loop_stop" }
	| { type: "loop_pause" }
	| { type: "loop_resume" }
	| { type: "loop_status" }
	| { type: "set_model_role"; role: string };

export type ExtensionUiRequest =
	| {
			type: "extension_ui_request";
			id: string;
			method: "select";
			title: string;
			options: string[];
			timeout?: number;
			expiresAt?: number;
	  }
	| {
			type: "extension_ui_request";
			id: string;
			method: "confirm";
			title: string;
			message: string;
			timeout?: number;
			expiresAt?: number;
	  }
	| {
			type: "extension_ui_request";
			id: string;
			method: "input";
			title: string;
			placeholder?: string;
			timeout?: number;
			expiresAt?: number;
	  }
	| {
			type: "extension_ui_request";
			id: string;
			method: "editor";
			title: string;
			prefill?: string;
			timeout?: number;
			expiresAt?: number;
	  }
	| {
			type: "extension_ui_request";
			id: string;
			method: "ask";
			questions: ExtensionAskDialogQuestion[];
			timeout?: number;
			expiresAt?: number;
	  }
	| { type: "extension_ui_request"; id: string; method: "cancel"; targetId: string }
	| {
			type: "extension_ui_request";
			id: string;
			method: "notify";
			message: string;
			notifyType?: "info" | "warning" | "error";
	  }
	| { type: "extension_ui_request"; id: string; method: "setStatus"; statusKey: string; statusText?: string }
	| {
			type: "extension_ui_request";
			id: string;
			method: "setWidget";
			widgetKey: string;
			widgetLines?: string[];
			widgetPlacement?: "aboveEditor" | "belowEditor";
	  }
	| { type: "extension_ui_request"; id: string; method: "setTitle"; title: string }
	| { type: "extension_ui_request"; id: string; method: "set_editor_text"; text: string }
	| { type: "extension_ui_request"; id: string; method: "custom"; closed?: boolean };

type ExtensionUiResponse =
	| { value: string }
	| { confirmed: boolean }
	| { cancelled: true; timedOut?: boolean }
	/** Answers to an `ask` request (validated against the questions before use). */
	| { answers: AskDialogAnswer[] }
	/** Approval decision; reserved for the approval channel (no pending consumer yet). */
	| { decision: string };

export interface AgentState {
	sessionId: string;
	sessionName: string;
	model: { provider: string; modelId: string } | null;
	systemPrompt: string;
	thinkingLevel: string;
	isStreaming: boolean;
	isPromptRunning: boolean;
	isBashRunning: boolean;
	isCompacting: boolean;
	extensionStatuses: { key: string; text: string }[];
	extensionWidgets: { key: string; lines: string[]; placement: "aboveEditor" | "belowEditor" }[];
	/** Pending input; `liveSteered` counts the leading `steering` entries the streaming response already took. */
	queuedMessages: { steering: string[]; followUp: string[]; liveSteered: number };
	planModeEnabled: boolean;
	/** True while `/guided-goal` is interviewing; the client must treat bare "c" as text. */
	guidedGoalInterview: boolean;
	planFilePath: string | null;
	/** Plan file body when plan mode is active (web-ui PlanApproval preview). */
	planContent?: string;
	/** Runtime `/loop` state owned by this session (null when off). */
	loop?: BackendLoopState | null;
	/** Live todo-phase mirror for the web execution progress panel. */
	todos: TodoPhase[];
	// --- AgentState v2 (shared session state bridge) ---
	/** Active mode states, keyed by mode id (only present when active). */
	modes: { plan?: PlanModeState; goal?: GoalModeState; vibe?: VibeModeState; team?: { enabled: boolean } };
	/** The session's current resolved model role (e.g. "default", "plan"), or null. */
	modelRole: string | null;
	/** Names of tools currently exposed at the top level. */
	activeToolNames: string[];
	/** Whether automatic compaction is enabled. */
	autoCompactionEnabled: boolean;
	/** Whether auto-retry is enabled. */
	autoRetryEnabled: boolean;
	/** Live context usage for the active model (tokens / window / percent). */
	contextUsage: ContextUsage | null;
	/** Compactions on the active branch; the attached status line prints it as `1M ×N`. */
	compactionCount: number;
	/** Monotonic counter bumped whenever mode or model state changes. */
	stateVersion: number;
}

/**
 * Normalize a runtime queue snapshot to the `get_state` / `queue_update` wire
 * shape. Both surfaces must carry the live-steered count the runtime reports,
 * so clients never have to infer it from an older push.
 */
export function queueState(queued: {
	steering: readonly string[];
	followUp: readonly string[];
	liveSteered: number;
}): AgentState["queuedMessages"] {
	return { steering: [...queued.steering], followUp: [...queued.followUp], liveSteered: queued.liveSteered };
}

export interface ToolEntry {
	name: string;
	description: string;
	active: boolean;
}

export interface SlashCommandInfo {
	name: string;
	description?: string;
	source: "extension" | "prompt" | "skill";
}

type PendingUiResponse = {
	resolve: (response: ExtensionUiResponse) => void;
	cancel: () => void;
};

// ---------------------------------------------------------------------------
// Registry (module-level: the gateway is a long-lived Bun process)
// ---------------------------------------------------------------------------

/** Keyed by the persistent (file-header) session id. Exported for the
 * session-sync tests; runtime code must use startRpcSession/getRpcSession. */
export const sessions = new Map<string, AgentSessionWrapper>();
/** Per-start-key coalescing promise, mirroring web-ui's `globalThis.__piStartLocks`. */
const startLocks = new Map<string, Promise<{ session: AgentSessionWrapper; realSessionId: string }>>();
/**
 * Pending extension UI dialogs, keyed by request id → owning session id.
 *
 * Registered by `AgentSessionWrapper.dispatchUiRequest` — the point every
 * dialog request is actually emitted — so the session-less
 * `/api/extension-ui/response` route can forward a reply to the right
 * session's command channel even when no client is subscribed to that
 * session's `/events`. Entries are dropped when the dialog settles (or its
 * wrapper is destroyed).
 */
const uiRequestOwners = new Map<string, string>();

/** Extension UI methods a client answers with an `ExtensionUiResponse`. */
const ANSWERABLE_UI_METHODS: Record<"select" | "confirm" | "input" | "editor" | "ask", true> = {
	select: true,
	confirm: true,
	input: true,
	editor: true,
	ask: true,
};
export function getRpcSession(sessionId: string): AgentSessionWrapper | undefined {
	return sessions.get(sessionId);
}

export function getRunningRpcSessionIds(): string[] {
	return [...sessions.values()]
		.filter(wrapper => wrapper.isAlive() && wrapper.isRunning())
		.map(wrapper => wrapper.realSessionId);
}

/** Refusal when another local process owns the session's file/segment lease. */
export class SessionOwnedElsewhereError extends Error {
	readonly code = "session-owned-elsewhere";
	constructor(readonly sessionFile: string) {
		super(
			`Session file ${sessionFile} is owned by another live Zeta process; refusing to open a second writer. ` +
				"Close that process or fork the conversation instead.",
		);
		this.name = "SessionOwnedElsewhereError";
	}
}

// ---------------------------------------------------------------------------
// AgentSessionWrapper
// ---------------------------------------------------------------------------

/**
 * Wraps a live AgentSession, translating between the session API and the
 * web-ui RPC protocol. One wrapper per persistent session id; a wrapper is
 * destroyed when its session is deleted or superseded (e.g. after a fork).
 */
export class AgentSessionWrapper {
	/** Mutable: after a fork the wrapper follows the inner session's new id/file. */
	realSessionId: string;
	sessionFile: string | null;

	/**
	 * Root-scoped subagent roster sink (see `./subagents.ts`), assigned by
	 * `startRpcSession`. Null after disposal, when only the persisted roster
	 * remains readable.
	 */
	subagentSink: SubagentSink | null = null;

	#inner: AgentSession;
	/**
	 * Goal mode outside the TUI: owns the goal tool's place in the active set,
	 * completion/drop exit, reattach across session changes, and the opt-in
	 * continuation turn (`goal.continuationModes: ["web"]`).
	 */
	#goalController: RpcGoalController;
	/** Backend-owned `/loop`; one instance per wrapper, so a loop never crosses sessions. */
	#loopController: LoopContinuationController;
	/** Backend-owned live voice; one bridge per wrapper, shared by every attached client. */
	#liveBridge: RpcLiveBridge;
	#destroyed = false;
	#listeners = new Set<EventListener>();
	#pendingUiRequests = new Map<string, PendingUiResponse>();
	/** Attached protocol clients (RPC over WebSocket) that receive dialog frames. */
	#protocolListeners = new Set<(frame: unknown) => void>();
	#lastRunningEvent: "running" | "not-running" | null = null;
	#toolsDisabled = false;
	#extensionStatuses = new Map<string, string>();
	#extensionWidgets = new Map<string, { lines: string[]; placement: "aboveEditor" | "belowEditor" }>();
	/** Serialized last-seen mode states, used to emit `mode_changed` diffs. */
	#lastModeStates: Record<ModeId, string> = { plan: "null", goal: "null", vibe: "null", team: "null" };

	// -- Multi-end session sync (durable-entry replication) ------------------
	/** Monotonic sequence for durable-entry events; cursor for SSE replay. */
	#entrySeq = 0;
	/** Ring buffer of recent `{seq, entry}` frames for `?since=` replay. */
	#entryBuffer: Array<{ seq: number; entry: unknown }> = [];
	static #ENTRY_BUFFER_LIMIT = 512;

	constructor(inner: AgentSession, realSessionId: string, sessionFile: string | null) {
		this.#inner = inner;
		this.realSessionId = realSessionId;
		this.sessionFile = sessionFile;
		attachPagesTimeTravel(inner);
		this.#loopController = new LoopContinuationController(inner, {
			onChange: state => {
				if (!this.#destroyed) this.#emit({ type: "loop_state", state });
			},
			onStopped: reason => {
				if (!this.#destroyed) this.#emit({ type: "command_output", text: reason });
			},
		});
		this.#goalController = new RpcGoalController(inner, undefined, {
			continuationMode: GOAL_CONTINUATION_MODE_WEB,
			continuationSuppressed: () => this.#loopController.active,
		});
		// Live voice is session state: one microphone/voice session for the
		// backend, with its transcript/levels fanned out to every client. A
		// per-socket bridge would let two attached UIs start two live sessions
		// against one AgentSession.
		this.#liveBridge = new RpcLiveBridge(inner, frame => this.#emit(frame as unknown as AgentEvent));
		// Restore goal mode once per session, not once per attached socket: a
		// second host's reconcile resets the continuation generation and can
		// cancel a pending goal turn while another client is attached.
		void this.#goalController.reconcile().catch(error => {
			logger.error("web-gateway: goal reconcile failed", { error: String(error) });
		});

		inner.subscribe(event => this.#onInnerEvent(event));

		// Durable-entry replication: every entry persisted by the session
		// manager fans out to SSE listeners as a sequenced `session_entry`
		// event. `#notifyDurableEntries` batch-flushes after atomic writes /
		// restore; per-entry delivery here keeps consumers ordering-safe.
		inner.sessionManager.onEntryAppended = (entry): void => {
			this.#entrySeq += 1;
			const frame = { seq: this.#entrySeq, entry };
			this.#entryBuffer.push(frame);
			if (this.#entryBuffer.length > AgentSessionWrapper.#ENTRY_BUFFER_LIMIT) {
				this.#entryBuffer.shift();
			}
			this.#emit({ type: "session_entry", seq: frame.seq, entry: frame.entry } as unknown as AgentEvent);
		};
	}

	isAlive(): boolean {
		return !this.#destroyed;
	}

	/** The underlying runtime session (channels/coordinators need the raw API). */
	getSession(): AgentSession {
		return this.#inner;
	}

	/** Shared loop controller; hosted RPC sockets must drive this instance. */
	getLoopController(): LoopContinuationController {
		return this.#loopController;
	}

	/** Shared goal controller; hosted RPC sockets must not create a second one. */
	getGoalController(): RpcGoalController {
		return this.#goalController;
	}

	/** Shared live-voice bridge; every attached client drives the same session. */
	getLiveBridge(): RpcLiveBridge {
		return this.#liveBridge;
	}

	/** Streams events to a single SSE listener; returns an unsubscribe function. */
	onEvent(listener: EventListener): () => void {
		this.#listeners.add(listener);
		return () => {
			this.#listeners.delete(listener);
		};
	}

	#emit(event: AgentEvent): void {
		for (const listener of this.#listeners) {
			try {
				listener(event);
			} catch (error) {
				logger.error("web-gateway: event listener failed", { error: String(error) });
			}
		}
		// Protocol clients (attached TUI, SDK consumers) see the same dialog
		// lifecycle the SSE listeners do, including a request settled by another
		// surface; whichever answers first closes the card everywhere.
		if (event.type === "extension_ui_request" || event.type === "extension_ui_resolved") {
			for (const listener of this.#protocolListeners) listener(event);
		}
	}

	isRunning(): boolean {
		return this.#inner.isStreaming || this.#inner.isCompacting || this.#inner.isBashRunning;
	}

	/** Live UI transports attached to this session (SSE listeners + protocol clients). */
	clientCount(): number {
		return this.#listeners.size + this.#protocolListeners.size;
	}

	/** True while this session holds an unattended dialog or queued input. */
	hasPendingWork(): boolean {
		return (
			this.#pendingUiRequests.size > 0 || this.#inner.hasAdmittedSubmission || this.#inner.agent.hasQueuedMessages()
		);
	}

	activeSubagentCount(): number {
		const snapshots = this.subagentSink?.snapshots();
		if (!snapshots) return 0;
		let active = 0;
		for (const snapshot of snapshots.values()) {
			if (snapshot.status === "pending" || snapshot.status === "running") active++;
		}
		return active;
	}

	/** Why this live session blocks an idle handoff; empty when it is idle. */
	idleReasons(): string[] {
		const reasons: string[] = [];
		if (this.isRunning()) reasons.push(`session ${this.realSessionId} is running`);
		if (this.#inner.hasAdmittedSubmission) reasons.push(`session ${this.realSessionId} has an admitted submission`);
		if (this.#inner.agent.hasQueuedMessages()) reasons.push(`session ${this.realSessionId} has queued input`);
		if (this.#pendingUiRequests.size > 0) {
			reasons.push(`session ${this.realSessionId} is waiting on ${this.#pendingUiRequests.size} approval(s)`);
		}
		const subagents = this.activeSubagentCount();
		if (subagents > 0) reasons.push(`session ${this.realSessionId} has ${subagents} active subagent(s)`);
		return reasons;
	}

	/** Flush the session transcript before a handoff/restart. */
	async flushToDisk(): Promise<void> {
		await this.#inner.flushToDisk();
	}

	/**
	 * Durable-entry frames with `seq > since`, oldest first. Returns `null`
	 * when the cursor predates the ring buffer (replay impossible → the SSE
	 * route emits `resync` and the client refetches the full session).
	 */
	getEntryFramesSince(since: number): Array<{ seq: number; entry: unknown }> | null {
		if (this.#entryBuffer.length === 0) {
			// Nothing buffered at all: only satisfiable if since >= last seq.
			return since < this.#entrySeq ? null : [];
		}
		const oldest = this.#entryBuffer[0]!.seq;
		if (since < oldest - 1) return null;
		return this.#entryBuffer.filter(frame => frame.seq > since);
	}

	/** Emit `running`/`not-running` when the busy state flips, and mirror it to the registry. */
	updateRunningState(): void {
		const running = this.isRunning();
		const current = running ? "running" : "not-running";
		if (current === this.#lastRunningEvent) return;
		this.#lastRunningEvent = current;
		this.#emit({ type: current });
		if (running) {
			addRunningSession(this.realSessionId);
		} else {
			removeRunningSession(this.realSessionId);
		}
	}

	/** Keep native branch promotion and the resident registry on the same identity. */
	async branchSession<T>(branch: () => Promise<T>): Promise<T> {
		this.#loopController.stopForSessionChange();
		await this.#goalController.beginSessionChange();
		try {
			return await branch();
		} finally {
			const id = this.#inner.sessionId;
			const file = this.#inner.sessionFile;
			if (id !== this.realSessionId && file) {
				sessions.delete(this.realSessionId);
				cacheSessionPath(id, file);
				this.#rekey(id, file);
				invalidateSessionListCache();
			}
			await this.#goalController.endSessionChange();
		}
	}

	/** Change only this hosted session's workspace. Existing jobs retain their launch directory. */
	async changeCwd(target: string): Promise<string> {
		const session = this.#inner;
		const manager = session.sessionManager;
		const input = stripOuterDoubleQuotes(target.trim());
		if (!input) throw new Error("Usage: /cd <path>");
		const cwd = resolveShellDirectory(input, manager.getCwd());
		if (sameResumePath(cwd, manager.getCwd())) return manager.getCwd();
		if (session.isStreaming) throw new Error("Wait for the current response to finish before changing directory.");
		if (!statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) {
			throw new Error(`Not an existing directory: ${cwd}`);
		}
		await session.settings.flush();
		const previous = manager.captureState();
		await session.moveSession(cwd);
		try {
			const warning = await rescopeSessionToCwd(session, session.settings, manager.getCwd());
			if (warning) this.#emit({ type: "command_output", text: warning });
		} catch (error) {
			await manager.rollbackMove(previous);
			await rescopeSessionToCwd(session, session.settings, manager.getCwd(), { restore: true });
			throw error;
		} finally {
			this.sessionFile = manager.getSessionFile() ?? null;
			if (this.sessionFile) cacheSessionPath(this.realSessionId, this.sessionFile);
			invalidateSessionListCache();
		}
		const nextCwd = manager.getCwd();
		// Every attached client mirrors the same canonical workspace; without a
		// push the others keep painting the launch directory as the session cwd.
		this.#emit({ type: "cwd_changed", cwd: nextCwd, sessionId: this.realSessionId } as unknown as AgentEvent);
		return nextCwd;
	}

	#emitQueuedMessages(): void {
		// `get_state` and this synthesized push share one shape: `liveSteered`
		// is the current count, never a client-side carry-over.
		this.#emit({ type: "queue_update", ...queueState(this.#inner.getQueuedMessages()) });
	}

	#onInnerEvent(event: AgentSessionEvent): void {
		// Compaction moves the conversation to a new segment without changing
		// its canonical id, so the wrapper's id-keyed rekey never fires. Keep the
		// canonical id -> current file mapping fresh instead (ADR-0142).
		const file = this.#inner.sessionFile;
		if (file && file !== this.sessionFile) {
			this.sessionFile = file;
			cacheSessionPath(this.realSessionId, file);
			invalidateSessionListCache();
		}
		// Before every emit below: a goal continuation decided at this `agent_end`
		// is claimed here, so the idle transition that follows reports the session
		// with the pending turn already accounted for.
		this.#loopController.observe(event);
		this.#goalController.observe(event);
		if (event.type === "auto_compaction_end") {
			// The runtime CompactionResult has no `estimatedTokensAfter`; the
			// client reads it off the event, so synthesize it from context usage.
			this.#emit({
				type: "auto_compaction_end",
				result: event.result
					? {
							tokensBefore: event.result.tokensBefore,
							estimatedTokensAfter: this.#inner.getContextUsage()?.tokens ?? undefined,
						}
					: undefined,
			});
			queueMicrotask(() => this.updateRunningState());
			return;
		}
		if (event.type === "state_version_changed") {
			// External-state bridge: re-derive mode diffs and broadcast the new
			// version. Clients use `state_changed` to re-fetch get_state and
			// `mode_changed` to update mode banners without a full poll.
			for (const mode of ["plan", "goal", "vibe", "team"] as const) {
				const state = this.#inner.getModeState(mode);
				const serialized = JSON.stringify(state ?? null);
				if (serialized !== this.#lastModeStates[mode]) {
					this.#lastModeStates[mode] = serialized;
					this.#emit({ type: "mode_changed", mode, state: state ?? null });
				}
			}
			this.#emit({ type: "state_changed", stateVersion: event.stateVersion });
			return;
		}
		if (event.type === "tool_execution_end" && !event.isError) {
			// `xd://propose` submitted: the plan artifact is final and the state
			// writeback in the proposal handler already promoted its real path.
			// Surface a dedicated event so the web-ui shows the approval card
			// only on a submitted plan (not for every plan-mode state change).
			const dispatch = writeDeviceDispatch(event.toolName, event.result);
			if (dispatch?.tool === PROPOSE_DEVICE_NAME) {
				const details = dispatch.inner as { planFilePath?: unknown; title?: unknown } | undefined;
				this.#emit({
					type: "plan_proposed",
					planFilePath:
						typeof details?.planFilePath === "string"
							? details.planFilePath
							: (this.#inner.getPlanModeState()?.planFilePath ?? null),
					title: typeof details?.title === "string" ? details.title : null,
				});
			}
		}
		this.#emit(event as unknown as AgentEvent);
		if (event.type === "agent_end") {
			// The queue drains as turns unwind; surface the final state and the
			// idle transition. agent_end is terminal, so drop the stale
			// not-running fallback that would otherwise double-fire.
			this.#emitQueuedMessages();
			invalidateSessionListCache();
			this.#lastRunningEvent = null;
			this.updateRunningState();
		} else if (
			event.type === "message_start" ||
			event.type === "turn_start" ||
			event.type === "turn_end" ||
			event.type === "auto_compaction_start" ||
			event.type === "auto_retry_start" ||
			event.type === "auto_retry_end" ||
			event.type === "tool_execution_start" ||
			event.type === "tool_execution_end"
		) {
			// Busy-state transitions can happen without an explicit event
			// listener on every path; re-derive after a microtask so all
			// streaming listeners see the current state.
			queueMicrotask(() => this.updateRunningState());
		}
	}

	/**
	 * Keep the client's "is streaming" contract honest even though the runtime
	 * streams its own events: the runtime session's isStreaming flag tracks
	 * provider streaming, which covers the web-ui's isPromptRunning intent.
	 */
	async #getState(): Promise<AgentState> {
		const inner = this.#inner;
		const model = inner.model;
		const state = inner.agent.state;
		const queued = inner.getQueuedMessages();
		const planState = inner.getPlanModeState();
		const planEnabled = planState?.enabled === true;
		const planFilePath = planState?.planFilePath ?? null;
		let planContent: string | undefined;
		if (planEnabled && planFilePath) {
			planContent = (await inner.getPlanFileContent(planFilePath)) ?? undefined;
		}
		const modes = {
			...(inner.getPlanModeState() ? { plan: inner.getPlanModeState() } : {}),
			...(inner.getGoalModeState() ? { goal: inner.getGoalModeState() } : {}),
			...(inner.getVibeModeState() ? { vibe: inner.getVibeModeState() } : {}),
			...(inner.getTeamModeState() ? { team: inner.getTeamModeState() } : {}),
		};
		return {
			sessionId: this.realSessionId,
			sessionName: inner.sessionManager.getSessionName() ?? "",
			model: model ? { provider: model.provider, modelId: model.id } : null,
			systemPrompt: state.systemPrompt.join("\n\n"),
			thinkingLevel: state.thinkingLevel === undefined ? "" : String(state.thinkingLevel),
			isStreaming: inner.isStreaming,
			isPromptRunning: inner.isStreaming,
			isBashRunning: inner.isBashRunning,
			isCompacting: inner.isCompacting,
			extensionStatuses: [...this.#extensionStatuses].map(([key, text]) => ({ key, text })),
			extensionWidgets: [...this.#extensionWidgets].map(([key, widget]) => ({
				key,
				lines: widget.lines,
				placement: widget.placement,
			})),
			queuedMessages: queueState(queued),
			planModeEnabled: planEnabled,
			guidedGoalInterview: inner.isGuidedGoalInterviewActive(),
			planFilePath,
			planContent,
			loop: this.#loopController.snapshot(),
			todos: inner.getTodoPhases(),
			modes,
			modelRole: this.#currentModelRole(),
			activeToolNames: inner.getActiveToolNames(),
			autoCompactionEnabled: inner.autoCompactionEnabled,
			autoRetryEnabled: inner.autoRetryEnabled,
			contextUsage: inner.getContextUsage() ?? null,
			compactionCount: inner.sessionManager.getCompactionCount?.() ?? 0,
			stateVersion: inner.getStateVersion(),
		};
	}

	/**
	 * Resolve the session's current model role: the first configured role whose
	 * resolved model matches the active model. Returns null when the active
	 * model belongs to no configured role.
	 */
	#currentModelRole(): string | null {
		const model = this.#inner.model;
		if (!model) return null;
		const roles = this.#inner.settings.getModelRoles();
		for (const role of Object.keys(roles)) {
			const resolved = this.#inner.resolveRoleModelWithThinking(role);
			if (resolved.model && modelsAreEqual(model, resolved.model)) return role;
		}
		return null;
	}

	async send(command: AgentCommand, client?: SessionClient): Promise<unknown> {
		if (this.#destroyed) {
			throw new Error("Agent session is not available");
		}
		const result = await this.#processCommand(command, client);
		this.updateRunningState();
		return result;
	}

	async #processCommand(command: AgentCommand, client?: SessionClient): Promise<unknown> {
		switch (command.type) {
			case "prompt": {
				// The runtime owns steer/followUp queueing via `streamingBehavior`;
				// the legacy `chain`/`thinkingLevel` hints have no runtime
				// PromptOptions equivalent and are ignored (the web-ui client
				// never sends them; thinkingLevel goes through set_thinking_level).
				const { message, images, streamingBehavior, loopBody, language } = command;
				if (loopBody !== false) this.#loopController.noteUserPrompt(message);
				// A slash command is not model text. `AgentSession.prompt` expands
				// extension/custom/file commands but not builtins with an ACP handler,
				// so the HTTP surface must dispatch those here just like RPC/ACP do.
				// Without this, `zetacode attach` and the no-WebSocket fallback sent
				// `/compact`, `/fast`, `/rename`, `/goal`, … to the model verbatim.
				const builtin = await executeAcpBuiltinSlashCommand(message, {
					session: this.#inner,
					sessionManager: this.#inner.sessionManager,
					settings: this.#inner.settings,
					cwd: this.#inner.sessionManager.getCwd(),
					changeCwd: target => this.changeCwd(target),
					images: images as ImageContent[] | undefined,
					...(language === undefined ? {} : { language }),
					output: text => this.#emit({ type: "command_output", text }),
					refreshCommands: () => {},
					reloadPlugins: async () => {
						await this.#inner.reload();
					},
					notifyTitleChanged: async () => {
						this.#emit({
							type: "session_info_update",
							title: this.#inner.sessionName,
							sessionId: this.#inner.sessionId,
						});
					},
					notifyConfigChanged: async () => {
						this.#emit({
							type: "config_update",
							model: this.#inner.model,
							thinkingLevel: this.#inner.thinkingLevel,
						});
					},
				});
				if (builtin !== false) {
					if ("prompt" in builtin) {
						await this.#inner.prompt(builtin.prompt, {
							...(client ? { client } : {}),
							...(images?.length ? { images: images as ImageContent[] } : {}),
							...(streamingBehavior ? { streamingBehavior } : {}),
							...(language === undefined ? {} : { language }),
							promptOrigin: "command",
						});
					}
					return { ok: true };
				}
				await this.#inner.prompt(message, {
					...(client ? { client } : {}),
					...(images?.length ? { images: images as ImageContent[] } : {}),
					...(streamingBehavior ? { streamingBehavior } : {}),
					...(language === undefined ? {} : { language }),
				});
				return { ok: true };
			}
			case "guided_goal":
				await this.#inner.startGuidedGoal({
					initial: command.message,
					images: command.images as ImageContent[] | undefined,
				});
				return { ok: true };
			case "goal":
				return this.#goalController.handle(command);
			case "remove_queued_message": {
				const removed = this.#inner.takeQueuedMessage(command.message, command.queue);
				return { removed: removed !== undefined, ...(removed?.images?.length ? { images: removed.images } : {}) };
			}
			case "promote_queued_message":
				return { promoted: this.#inner.promoteQueuedMessage(command.message) };
			case "abort_and_restore_queue": {
				const restored = this.#inner.clearQueue({ forInterrupt: true });
				this.#loopController.pause();
				this.#goalController.stopForHostAbort();
				this.#inner.abort();
				return restored;
			}
			case "abort_and_deliver_queue": {
				if (!this.#inner.isStreaming || !this.#inner.hasInterruptibleInput) return { aborted: false };
				await this.#inner.abort({
					reason: USER_INTERRUPT_LABEL,
					deliverQueuedMessages: true,
					detachTools: true,
				});
				return { aborted: true };
			}
			case "steer":
				this.#loopController.noteUserPrompt(command.text);
				await this.#inner.steer(command.text, command.images as ImageContent[] | undefined, {
					...(client ? { client } : {}),
					...(command.language === undefined ? {} : { language: command.language }),
				});
				this.#emitQueuedMessages();
				return { ok: true };
			case "follow_up":
				this.#loopController.noteUserPrompt(command.text);
				await this.#inner.followUp(command.text, command.images as ImageContent[] | undefined, {
					...(client ? { client } : {}),
					...(command.language === undefined ? {} : { language: command.language }),
				});
				this.#emitQueuedMessages();
				return { ok: true };
			case "abort":
				// Esc/stop cancels the loop's pending re-submit too; the TUI drops
				// the captured body and waits for a new manual prompt.
				this.#loopController.pause();
				// Before the abort: the aborted run's own `agent_end` must not re-arm
				// the goal continuation. Only a later host prompt (or a goal
				// resume/create) starts turns again.
				this.#goalController.stopForHostAbort();
				this.#inner.abort();
				return { ok: true };
			case "continue": {
				// Resume the turn that stopped without a final report (an operator
				// abort, a provider failure, or a turn recovery still owes an answer).
				// `resume()` is the operator's `.`/`c` shortcut: it re-runs an
				// unanswered prompt ("restored") or injects the hidden synthetic
				// continue ("continue"), so no user message enters the transcript.
				try {
					const mode = await this.#inner.resume();
					return { started: true, mode };
				} catch (error) {
					if (error instanceof Error && error.message === "Nothing to resume") {
						return { started: false, mode: "none" };
					}
					throw error;
				}
			}
			case "change_cwd":
				return { cwd: await this.changeCwd(command.cwd) };
			case "python": {
				if (command.excludeFromContext !== undefined && typeof command.excludeFromContext !== "boolean") {
					throw new Error("excludeFromContext must be a boolean");
				}
				return await this.#inner.executePython(command.code, undefined, {
					excludeFromContext: command.excludeFromContext,
				});
			}
			case "get_state":
				return this.#getState();
			case "get_team_hub":
				return readBackendTeamHub(this.#inner);
			case "post_team_room":
				if (command.room !== "team" && command.room !== "mains" && command.room !== "leader") {
					throw new Error('room must be "team", "mains", or "leader"');
				}
				if (typeof command.body !== "string") throw new Error("body must be a string");
				if (
					command.targets !== undefined &&
					(!Array.isArray(command.targets) ||
						command.targets.some(target => typeof target !== "string" || target === ""))
				) {
					throw new Error("targets must be an array of non-empty strings");
				}
				return await postBackendTeamRoom(this.#inner, command.body, command.room, command.targets);
			case "set_model": {
				const models = this.#inner.getAvailableModels();
				const model = models.find(m => m.provider === command.provider && m.id === command.modelId);
				if (!model) throw new Error(`Model not found: ${command.provider}/${command.modelId}`);
				const { switched } = await this.#inner.setModel(model);
				return { ok: switched };
			}
			case "fork":
				return this.branchSession(async () => {
					const result = await this.#inner.branch(command.entryId);
					return result.cancelled
						? { cancelled: true }
						: { cancelled: false, newSessionId: this.#inner.sessionId };
				});
			case "navigate_tree": {
				this.#loopController.stopForSessionChange();
				await this.#goalController.beginSessionChange();
				try {
					// Navigation leaves a live run streaming to its normal end.
					const result = await this.#inner.navigateTree(command.entryId, {});
					return { cancelled: result.cancelled };
				} finally {
					await this.#goalController.endSessionChange();
				}
			}
			case "reset_context": {
				// Local `/clear`: drop the model context, keep id/title/file.
				this.#loopController.stopForSessionChange();
				await this.#goalController.beginSessionChange();
				try {
					const result = await this.#inner.resetSessionContext();
					return result ? { cancelled: false, dropped: result.droppedCount } : { cancelled: true, dropped: 0 };
				} finally {
					await this.#goalController.endSessionChange();
				}
			}
			case "delete_session": {
				// Local `/delete yes`: switch to a fresh session, then drop the old
				// transcript. The wrapper must rekey before the file disappears so an
				// old id never resolves to a missing path.
				const oldFile = this.#inner.sessionFile;
				this.#loopController.stopForSessionChange();
				await this.#goalController.beginSessionChange();
				try {
					const created = await this.#inner.newSession();
					if (!created) return { cancelled: true };
					const newSessionId = this.#inner.sessionId;
					const newFile = this.#inner.sessionFile;
					if (newSessionId && newFile) {
						sessions.delete(this.realSessionId);
						cacheSessionPath(newSessionId, newFile);
						this.#rekey(newSessionId, newFile);
					}
					if (oldFile) await unlink(oldFile).catch(() => undefined);
					invalidateSessionListCache();
					return { cancelled: false, newSessionId };
				} finally {
					await this.#goalController.endSessionChange({ detachedRun: true });
				}
			}
			case "set_thinking_level":
				this.#inner.setThinkingLevel(command.level as ConfiguredThinkingLevel);
				return { ok: true };
			case "compact": {
				// The runtime has no manual-compaction events; the web-ui
				// contract drives its compacting modal off them. Emit
				// compaction_end on BOTH success and failure so the front-end
				// isCompacting state can never pin to true (a start without a
				// matching end leaves the button stuck on "Compacting…").
				this.#emit({ type: "compaction_start" });
				try {
					const result = await this.#inner.compact(command.customInstructions);
					const contextUsage = this.#inner.getContextUsage();
					const payload = {
						tokensBefore: result.tokensBefore,
						estimatedTokensAfter: contextUsage?.tokens ?? undefined,
						reason: "manual",
					};
					this.#emit({
						type: "compaction_end",
						result: { tokensBefore: payload.tokensBefore, estimatedTokensAfter: payload.estimatedTokensAfter },
						reason: "manual",
					});
					return payload;
				} catch (err) {
					this.#emit({
						type: "compaction_end",
						errorMessage: err instanceof Error ? err.message : String(err),
						reason: "manual",
					});
					throw err;
				}
			}
			case "set_session_name":
				await this.#inner.setSessionName(command.name.trim(), "user");
				invalidateSessionListCache();
				return { ok: true };
			case "get_session_stats": {
				const stats = this.#inner.getSessionStats();
				return { ...stats, sessionName: this.#inner.sessionManager.getSessionName() ?? "" };
			}
			case "get_last_assistant_text":
				return { text: this.#inner.getLastAssistantText() };
			case "set_auto_compaction":
				this.#inner.setAutoCompactionEnabled(command.enabled);
				return { ok: true };
			case "clear_queue":
				this.#inner.clearQueue();
				this.#emitQueuedMessages();
				return { ok: true };
			case "get_tools": {
				const active = new Set(this.#inner.getActiveToolNames());
				return this.#inner.getAllToolInfos().map(tool => ({
					name: tool.name,
					description: tool.description,
					active: active.has(tool.name),
				}));
			}
			case "get_commands":
				return getSessionSlashCommands(this.#inner);
			case "set_tools": {
				await this.#inner.setActiveToolsByName(command.toolNames);
				this.#applyToolsDisabledHack(command.toolNames.length === 0);
				return { ok: true };
			}
			case "reload":
				// Reload is a session change: it detaches the running agent, so a
				// pending goal continuation will never reach its terminal `agent_end`.
				this.#loopController.stopForSessionChange();
				await this.#goalController.beginSessionChange();
				try {
					await this.#inner.reload();
					this.#applyToolsDisabledHack(this.#toolsDisabled);
					return { ok: true };
				} finally {
					await this.#goalController.endSessionChange({ detachedRun: true });
				}
			case "abort_compaction":
				this.#inner.abortCompaction();
				// Pair the compaction_start emitted by the original compact
				// command: without an end event the web-ui isCompacting flag
				// sticks and the button stays on "Compacting…".
				this.#emit({ type: "compaction_end", aborted: true, reason: "manual" });
				return { ok: true };
			case "extension_ui_response": {
				const response: ExtensionUiResponse = command.cancelled
					? { cancelled: true, timedOut: command.timedOut }
					: command.confirmed !== undefined
						? { confirmed: command.confirmed }
						: command.answers !== undefined
							? { answers: command.answers }
							: command.decision !== undefined
								? { decision: command.decision }
								: { value: command.value ?? "" };
				// Settles the pending dialog and tells SSE listeners the dialog
				// closed, so web clients can drop the pending question/permission
				// card even when the reply came from a different tab than the one
				// showing it. Unknown ids stay a no-op (replies are idempotent).
				this.resolveUiRequest(command.id, response);
				return { ok: true };
			}
			case "extension_ui_input":
				// Custom UI components are not supported by the web gateway; the
				// client only sends input for custom components, which never
				// appear, so acknowledging keeps the protocol well-formed.
				return { ok: true };
			case "set_auto_retry":
				this.#inner.setAutoRetryEnabled(command.enabled);
				return { ok: true };
			case "bash": {
				const result = await this.#inner.executeBash(
					command.command,
					chunk => this.#emit({ type: "bash_chunk", text: chunk }),
					{ excludeFromContext: command.excludeFromContext ?? false },
				);
				return mapBashResult(result);
			}
			case "abort_bash":
				this.#inner.abortBash();
				return { ok: true };
			case "enter_plan_mode":
				await this.#inner.enterPlanMode(command.initialPrompt);
				return { ok: true };
			case "mode_enter":
				await this.#inner.enterMode(command.mode, command.options);
				return { ok: true };
			case "mode_exit":
				await this.#inner.exitMode(command.mode, command.options);
				return { ok: true };
			case "loop_start":
				return { state: this.#loopController.start(command.args ?? "") };
			case "loop_stop":
				this.#loopController.stop();
				return { state: this.#loopController.snapshot() };
			case "loop_pause":
				this.#loopController.pause();
				return { state: this.#loopController.snapshot() };
			case "loop_resume":
				this.#loopController.resume();
				return { state: this.#loopController.snapshot() };
			case "loop_status":
				return { state: this.#loopController.snapshot() };
			case "set_model_role": {
				// Reuse the CLI role-switch semantics: resolve the role's model
				// (+ explicit thinking suffix) and apply it as a temporary model
				// selection without persisting model settings.
				const resolved = this.#inner.resolveRoleModelWithThinking(command.role);
				if (!resolved.model) throw new Error(`No model resolved for role: ${command.role}`);
				await this.#inner.setModelTemporary(
					resolved.model,
					resolved.explicitThinkingLevel ? resolved.thinkingLevel : undefined,
				);
				return { ok: true };
			}
			case "plan_approve": {
				// Remote (web-ui PlanApproval / IM @plan) plan-approval execution.
				// Mirrors interactive-mode's approvePlan branches without TUI state.
				const localProtocolOptions: LocalProtocolOptions = {
					getArtifactsDir: () => this.#inner.sessionManager.getArtifactsDir(),
					getSessionId: () => this.#inner.sessionManager.getSessionId(),
				};
				const result = await approveRemotePlan(this.#inner, command, localProtocolOptions);
				return result;
			}
			default:
				throw new Error(`Unsupported command: ${(command as { type: string }).type}`);
		}
	}

	#rekey(newSessionId: string, newFile: string): void {
		const oldId = this.realSessionId;
		// The wrapper object identity must keep working for callers holding a
		// reference; swap the registry entry and let the mutable id fields
		// follow the inner session.
		this.realSessionId = newSessionId;
		this.sessionFile = newFile;
		sessions.set(newSessionId, this);
		removeRunningSession(oldId);
		// Registry was keyed under the old id; a request for the old id must
		// reload the original file cleanly (web-ui: destroy + reload).
	}

	/** The web-ui empty-tools contract: fully disabled tools force an empty system prompt. */
	#applyToolsDisabledHack(disabled: boolean): void {
		this.#toolsDisabled = disabled;
		if (disabled) {
			this.#inner.agent.state.systemPrompt = [];
		}
	}

	/**
	 * Route an extension UI request into the SSE stream and record its owning
	 * session, so `POST /api/extension-ui/response` can answer a dialog even
	 * when no client is subscribed to `/events` and the caller does not know
	 * which session asked. Only request/response dialogs get an owner;
	 * fire-and-forget frames (`notify`, `setStatus`, …, `cancel`) are not
	 * answerable and must not claim an owner slot.
	 */
	dispatchUiRequest(request: ExtensionUiRequest): void {
		if (request.method in ANSWERABLE_UI_METHODS) uiRequestOwners.set(request.id, this.realSessionId);
		this.#emit(request as unknown as AgentEvent);
	}

	/**
	 * Attach a protocol client to this session's dialogs. Returns the detach
	 * function. The client answers through [`resolveUiRequest`], so a reply from
	 * any surface closes the same pending request.
	 */
	subscribeProtocolUi(listener: (frame: unknown) => void): () => void {
		this.#protocolListeners.add(listener);
		return () => {
			this.#protocolListeners.delete(listener);
		};
	}

	/** Register a pending extension UI dialog; resolved by extension_ui_response. */
	registerUiRequest(id: string, resolve: (response: ExtensionUiResponse) => void, cancel: () => void): void {
		this.#pendingUiRequests.set(id, { resolve, cancel });
	}

	/** Settle a pending extension UI dialog by request id. Returns false if unknown. */
	resolveUiRequest(id: string, response: ExtensionUiResponse): boolean {
		const pending = this.#pendingUiRequests.get(id);
		if (!pending) return false;
		this.#pendingUiRequests.delete(id);
		uiRequestOwners.delete(id);
		pending.resolve(response);
		this.#emit({ type: "extension_ui_resolved", id });
		return true;
	}

	/** Track extension status/widget state for the get_state contract. */
	trackExtensionStatus(key: string, text: string | undefined): void {
		if (text === undefined) {
			this.#extensionStatuses.delete(key);
		} else {
			this.#extensionStatuses.set(key, text);
		}
	}

	trackExtensionWidget(
		key: string,
		lines: string[] | undefined,
		placement: "aboveEditor" | "belowEditor" | undefined,
	): void {
		if (lines === undefined) {
			this.#extensionWidgets.delete(key);
		} else {
			this.#extensionWidgets.set(key, { lines, placement: placement ?? "aboveEditor" });
		}
	}

	/** Reload the runtime's current thinking level etc. into the client contract. */
	destroy(): void {
		if (this.#destroyed) return;
		this.#loopController.stop();
		void this.#liveBridge.stop().catch(() => undefined);
		this.subagentSink?.dispose();
		this.subagentSink = null;
		for (const [id, pending] of this.#pendingUiRequests) {
			uiRequestOwners.delete(id);
			try {
				pending.cancel();
			} catch {
				// best-effort cancel
			}
		}
		this.#pendingUiRequests.clear();
		sessions.delete(this.realSessionId);
	}
}

function mapBashResult(result: BashResult): {
	result: "success" | "error" | "cancelled";
	output: string;
	error: string | undefined;
	exitCode: number | undefined;
} {
	return {
		result: result.cancelled ? "cancelled" : result.exitCode === 0 ? "success" : "error",
		output: result.output,
		error: result.exitCode === 0 ? undefined : `Command failed with exit code ${result.exitCode ?? "unknown"}`,
		exitCode: result.exitCode,
	};
}

/** Pending dialog owner; callers must verify it before scoped responses. */
export function extensionUiRequestSessionId(id: string): string | undefined {
	return uiRequestOwners.get(id);
}

/** Resolve a pending extension UI dialog without addressing a session. */
export async function handleGlobalExtensionUiResponse(req: Request): Promise<Response> {
	let body: {
		id?: string;
		value?: string;
		confirmed?: boolean;
		cancelled?: boolean;
		timedOut?: boolean;
		answers?: unknown;
		decision?: unknown;
	};
	try {
		body = (await req.json()) as typeof body;
	} catch {
		return json({ error: "Invalid JSON body" }, 400);
	}
	const id = typeof body.id === "string" ? body.id : "";
	if (!id) return json({ error: "id is required" }, 400);
	// Shallow shape checks only; the pending dialog validates `answers` against
	// the questions it asked and rejects the extension's await on any mismatch.
	if (body.answers !== undefined && !Array.isArray(body.answers)) {
		return json({ error: "answers must be an array" }, 400);
	}
	if (body.decision !== undefined && typeof body.decision !== "string") {
		return json({ error: "decision must be a string" }, 400);
	}
	const ownerSessionId = uiRequestOwners.get(id);
	if (!ownerSessionId) return json({ error: "Unknown extension UI request id" }, 404);
	uiRequestOwners.delete(id);
	// Forward through the owning session's command channel.
	const command: Record<string, unknown> = { type: "extension_ui_response", id };
	if (body.cancelled) {
		command.cancelled = true;
		command.timedOut = body.timedOut;
	} else if (body.confirmed !== undefined) {
		command.confirmed = body.confirmed;
	} else if (body.answers !== undefined) {
		command.answers = body.answers;
	} else if (body.decision !== undefined) {
		command.decision = body.decision;
	} else {
		command.value = body.value ?? "";
	}
	return handleAgentCommand(
		new Request("http://local/forward", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(command),
		}),
		ownerSessionId,
	);
}

// ---------------------------------------------------------------------------
// Extension UI context (port of rpc-mode's RpcExtensionUIContext, routed
// through the SSE event stream and the wrapper's pending-response map)
// ---------------------------------------------------------------------------

function requestUiDialog<T>(
	wrapper: AgentSessionWrapper,
	emit: (request: ExtensionUiRequest) => void,
	request: ExtensionUiRequest,
	parse: (response: ExtensionUiResponse) => T,
	/** Invoked when the safety-net timeout fires (e.g. to close the client dialog). */
	onTimeout?: () => void,
): Promise<T> {
	const id = request.id;
	const { promise, resolve, reject } = Promise.withResolvers<T>();
	// A rejected parse (malformed answer) must reject the extension's await
	// rather than leave it hanging: fail-closed, never a silently empty answer.
	const settle = (response: ExtensionUiResponse) => {
		try {
			resolve(parse(response));
		} catch (error) {
			reject(error);
		}
	};
	wrapper.registerUiRequest(id, settle, () => settle({ cancelled: true }));
	if ("timeout" in request && typeof request.timeout === "number") {
		// Client-side dialogs own the timeout UX (they respond with
		// `cancelled: true, timedOut: true`); this timer is only a safety net
		// for a dropped SSE connection so the extension's await never hangs.
		setTimeout(() => {
			onTimeout?.();
			wrapper.resolveUiRequest(id, { cancelled: true, timedOut: true });
		}, request.timeout);
	}
	emit(request);
	return promise;
}

/**
 * Rich multi-question `ask` dialog over SSE — the gateway port of
 * `requestRpcAskDialog`, sharing its answer validator.
 *
 * One frame carries every question; one `answers` array brings every answer
 * back (see `handleGlobalExtensionUiResponse`). Outcome contract:
 * - all questions answered and valid → `{ kind: "submit", results }`;
 * - host deadline elapsed (client `timedOut`, or the gateway's safety-net
 *   timer firing) → each question resolved to its recommended option, marked
 *   `timedOut` — never a blank answer;
 * - user cancel / abort → `undefined`, which AskTool reports as "cancelled by
 *   the user";
 * - malformed answers → the ask call rejects (the validator throws).
 */
function requestAskDialog(
	wrapper: AgentSessionWrapper,
	emit: (request: ExtensionUiRequest) => void,
	questions: ExtensionAskDialogQuestion[],
	dialogOptions?: ExtensionUIDialogOptions,
): Promise<ExtensionAskDialogResult | undefined> {
	if (dialogOptions?.signal?.aborted) return Promise.resolve(undefined);

	const id = Snowflake.next() as string;
	const request: ExtensionUiRequest = {
		type: "extension_ui_request",
		id,
		method: "ask",
		questions,
		...(dialogOptions?.timeout !== undefined ? { timeout: dialogOptions.timeout } : {}),
	};
	let timedOut = false;
	const options: ExtensionUIDialogOptions = {
		...dialogOptions,
		onTimeout: () => {
			timedOut = true;
			dialogOptions?.onTimeout?.();
		},
	};
	// Tell the client to drop a dialog this side already settled (timeout or
	// abort); a late answer to it is ignored by both sides.
	const closeRemoteDialog = () =>
		emit({ type: "extension_ui_request", id: Snowflake.next() as string, method: "cancel", targetId: id });
	dialogOptions?.signal?.addEventListener(
		"abort",
		() => {
			closeRemoteDialog();
			wrapper.resolveUiRequest(id, { cancelled: true });
		},
		{ once: true },
	);

	return requestUiDialog(
		wrapper,
		emit,
		request,
		response => parseAskDialogResponse(response, questions, options),
		closeRemoteDialog,
	).then(result => (timedOut ? timedOutAskDialogResult(questions) : result));
}

/** Build the ExtensionUIContext used by all sessions (web-ui event shapes). */
export function createGatewayUiContext(
	wrapper: AgentSessionWrapper,
	emit: (request: ExtensionUiRequest) => void,
): ExtensionUIContext {
	return {
		// The gateway client owns the dialog UI and answers on cancel with
		// `cancelled: true` — treat that as user cancellation, not a timeout,
		// so the ask tool reports "cancelled by the user" instead of aborting.
		timeoutStartsOnPresentation: false,
		// `custom()` throws below; a tool must not create a PTY it cannot show.
		supportsCustomView: false,
		rerenderMessage: () => {},
		// The gateway streams transcript updates itself; extension-driven refreshes are a no-op.
		refreshTranscript: () => {},
		getLinkClicksAvailable: () => false,
		select(title, options, dialogOptions) {
			return sendDialog(
				"select",
				{
					title,
					options: options.map(option => getExtensionUISelectOptionLabel(option)),
					timeout: dialogOptions?.timeout,
				},
				response => ("value" in response ? response.value : undefined),
			);
		},
		confirm(title, message, dialogOptions) {
			return sendDialog("confirm", { title, message, timeout: dialogOptions?.timeout }, response =>
				"confirmed" in response ? response.confirmed : false,
			);
		},
		input(title, placeholder, dialogOptions) {
			return sendDialog("input", { title, placeholder, timeout: dialogOptions?.timeout }, response =>
				"value" in response ? response.value : undefined,
			);
		},
		editor(title, prefill, dialogOptions) {
			return sendDialog("editor", { title, prefill, timeout: dialogOptions?.timeout }, response =>
				"value" in response ? response.value : undefined,
			);
		},
		notify(message, type) {
			emit({
				type: "extension_ui_request",
				id: Snowflake.next() as string,
				method: "notify",
				message,
				notifyType: type,
			});
		},
		setStatus(key, text) {
			wrapper.trackExtensionStatus(key, text);
			emit({
				type: "extension_ui_request",
				id: Snowflake.next() as string,
				method: "setStatus",
				statusKey: key,
				...(text !== undefined ? { statusText: text } : {}),
			});
		},
		setWidget(key, content, options) {
			wrapper.trackExtensionWidget(key, Array.isArray(content) ? content : undefined, options?.placement);
			emit({
				type: "extension_ui_request",
				id: Snowflake.next() as string,
				method: "setWidget",
				widgetKey: key,
				...(Array.isArray(content) ? { widgetLines: content } : {}),
				widgetPlacement: options?.placement,
			});
		},
		setTitle(title) {
			emit({ type: "extension_ui_request", id: Snowflake.next() as string, method: "setTitle", title });
		},
		setEditorText(text) {
			emit({ type: "extension_ui_request", id: Snowflake.next() as string, method: "set_editor_text", text });
		},
		pasteToEditor(text) {
			this.setEditorText(text);
		},
		getEditorText() {
			return "";
		},
		async custom(): Promise<never> {
			throw new Error("Custom UI is not supported by the web gateway");
		},
		onTerminalInput() {
			return () => {};
		},
		setWorkingMessage() {},
		setFooter() {},
		setHeader() {},
		addAutocompleteProvider() {},
		// The rich multi-question `ask` dialog rides the same SSE channel as the
		// other dialogs: one `extension_ui_request(method="ask")` frame carrying
		// every question (the stdio-RPC wire shape) answered by one `answers`
		// array. AskTool prefers this path whenever the context exposes it, so
		// the `select` fallback below only runs for hosts that omit it.
		askDialog(questions, dialogOptions) {
			return requestAskDialog(wrapper, emit, questions, dialogOptions);
		},
		get theme(): never {
			throw new Error("Theme access is not supported by the web gateway");
		},
		getAllThemes() {
			return Promise.resolve([]);
		},
		getTheme() {
			return Promise.resolve(undefined);
		},
		setTheme() {
			return Promise.resolve({ success: false, error: "Theme switching is not supported by the web gateway" });
		},
		getToolsExpanded() {
			return false;
		},
		setToolsExpanded() {},
	};

	function sendDialog<T>(
		method: "select" | "confirm" | "input" | "editor",
		payload: Record<string, unknown>,
		parse: (response: ExtensionUiResponse) => T,
	): Promise<T> {
		const id = Snowflake.next() as string;
		const request = { type: "extension_ui_request", id, method, ...payload } as ExtensionUiRequest;
		return requestUiDialog(wrapper, emit, request, parse);
	}
}

// ---------------------------------------------------------------------------
// Session lifecycle
// ---------------------------------------------------------------------------

async function openSessionManagerForAgent(
	filePath: string,
	cwd?: string,
	origin?: SessionOrigin,
): Promise<SessionManager> {
	// `cwd` is the project, not the session directory: a fresh/headerless
	// transcript (bot sessions are created before their first write) must record
	// the project as its cwd instead of falling back to the process cwd.
	return SessionManager.open(filePath, undefined, undefined, {
		suppressBreadcrumb: true,
		initialCwd: cwd,
		...(origin === undefined ? {} : { origin: origin as any }),
	});
}

/**
 * Get or start the live wrapper for a session. Mirrors web-ui
 * `startRpcSession`: concurrent callers sharing `key` coalesce onto one start
 * promise. `sessionFile` empty means a brand-new session rooted at `cwd`.
 * `channelHooks` wire the IM channel tools (`channel_send` / `workspace_run`)
 * into the session's ToolSession — only the coordinator session (web/desktop
 * mode) supplies them. `client` stamps provenance on a session created here
 * (the default covers the gateway's own browser callers; the serve coordinator
 * passes what its process is). `origin` stamps an IM/bot conversation so
 * Pages and the resume picker keep it out of personal lists; personal
 * sessions omit it.
 */
export interface SessionChannelHooks {
	channelSend?: (opts: ChannelSendRequest) => Promise<void>;
	workspaceRun?: (opts: { workspace: string; task: string }) => Promise<{ reply: string }>;
	/** Natural-language IM control (`im_control` tool) bound to this session. */
	imControl?: (params: ImControlParams) => Promise<ImControlResult>;
}

export async function startRpcSession(
	key: string,
	sessionFile: string,
	cwd?: string,
	toolNames?: string[],
	channelHooks?: SessionChannelHooks,
	client: SessionClient = "web",
	origin?: SessionOrigin,
	agentProfile?: AgentProfileOptions,
	startupModel?: { provider: string; modelId: string },
): Promise<{ session: AgentSessionWrapper; realSessionId: string }> {
	const existingLock = startLocks.get(key);
	if (existingLock) return existingLock;

	const start = (async () => {
		if (sessionFile && new FileSessionStorage().isSessionOwnedElsewhere(sessionFile)) {
			throw new SessionOwnedElsewhereError(sessionFile);
		}
		let manager: SessionManager;
		if (sessionFile) {
			manager = await openSessionManagerForAgent(sessionFile, cwd, origin);
		} else {
			manager = SessionManager.create(cwd ?? process.cwd(), undefined, undefined, {
				client,
				...(origin === undefined ? {} : { origin: origin as any }),
			});
		}

		const realSessionId = manager.getSessionId();
		const existing = sessions.get(realSessionId);
		if (existing?.isAlive()) {
			return { session: existing, realSessionId };
		}

		const agentDir = getAgentDir();
		// Root-scoped observability bus for `task:subagent:*` frames. The gateway
		// is a second consumer next to the TUI: the subagent roster sink below
		// reads it for live progress, and every nested spawn publishes here too.
		const subagentEventBus = new EventBus();
		const { session, setToolUIContext } = await createAgentSession({
			cwd: manager.getCwd(),
			agentDir,
			settings: await (await Settings.init({ cwd: manager.getCwd(), agentDir })).cloneForCwd(manager.getCwd()),
			sessionManager: manager,
			subagentEventBus,
			channelSend: channelHooks?.channelSend,
			workspaceRun: channelHooks?.workspaceRun,
			imControl: channelHooks?.imControl,
			...(agentProfile === undefined ? {} : { agentProfile }),
			...(startupModel === undefined ? {} : { modelPattern: `${startupModel.provider}/${startupModel.modelId}` }),
			// Serve-hosted sessions own a real UI backend: createGatewayUiContext
			// below routes select/editor over SSE (`extension_ui_request`) and
			// resolves them via the `extension_ui_response` command. Declaring
			// hasUI here lets UI-gated tools (AskTool) register at all.
			hasUI: true,
			// Every session this entry point creates is read in the web UI's chat
			// surface, which draws ```svg figures.
			chatSvgRendering: true,
		});
		if (
			startupModel !== undefined &&
			(session.model?.provider !== startupModel.provider || session.model.id !== startupModel.modelId)
		) {
			await session.dispose();
			throw new Error(`Model not found: ${startupModel.provider}/${startupModel.modelId}`);
		}

		const wrapper = new AgentSessionWrapper(session, realSessionId, sessionFile || manager.getSessionFile() || null);
		// The sink binds to the wrapper, not to a fixed path: a session gets its
		// file only on the first write, and a fork re-keys the wrapper later.
		wrapper.subagentSink = new SubagentSink(subagentEventBus, () => wrapper.sessionFile);
		const uiContext = createGatewayUiContext(wrapper, request => wrapper.dispatchUiRequest(request));
		setToolUIContext(uiContext, true);
		sessions.set(realSessionId, wrapper);
		// New sessions have a session file on disk only after the first save,
		// but the id->path mapping is needed immediately (resolveSessionPath).
		if (sessionFile || manager.getSessionFile())
			cacheSessionPath(realSessionId, sessionFile || manager.getSessionFile()!);

		if (toolNames) {
			await session.setActiveToolsByName(toolNames);
			if (toolNames.length === 0) {
				session.agent.state.systemPrompt = [];
			}
		}
		wrapper.updateRunningState();
		return { session: wrapper, realSessionId };
	})();

	startLocks.set(key, start);
	try {
		return await start;
	} finally {
		startLocks.delete(key);
	}
}

// ---------------------------------------------------------------------------
// Route handlers
// ---------------------------------------------------------------------------

function json(data: unknown, status = 200): Response {
	return Response.json(data, { status });
}

export async function handleAgentNew(req: Request): Promise<Response> {
	if (isGatewayDraining()) return json({ error: "backend is draining; no new sessions" }, 503);
	// Transport metadata only, never authorization. An absent/unknown header
	// keeps the web gateway's own client kind; it never guesses CLI.
	const runClient = clientFromHeaderValue(req.headers.get(SESSION_CLIENT_HEADER)) ?? "web";
	try {
		const body = (await req.json()) as { cwd?: string; type?: string; [key: string]: unknown };
		const { cwd, ...command } = body;
		if (!cwd || typeof cwd !== "string") {
			return json({ error: "cwd is required" }, 400);
		}
		try {
			const stat = statSync(cwd);
			if (!stat.isDirectory()) {
				return json({ error: `Not a directory: ${cwd}` }, 400);
			}
		} catch {
			return json({ error: `Directory does not exist: ${cwd}` }, 400);
		}

		const { provider, modelId, toolNames, thinkingLevel, ...promptCommand } = command as {
			provider?: string;
			modelId?: string;
			toolNames?: string[];
			thinkingLevel?: string;
			type: string;
			[key: string]: unknown;
		};

		const tempKey = `__new__${randomUUID()}`;
		const { session, realSessionId } = await startRpcSession(
			tempKey,
			"",
			cwd,
			toolNames,
			undefined,
			runClient,
			undefined,
			undefined,
			provider && modelId ? { provider, modelId } : undefined,
		);
		if (thinkingLevel) {
			await session.send({ type: "set_thinking_level", level: thinkingLevel });
		}

		if (promptCommand.type === "ensure_session") {
			return json({ success: true, sessionId: realSessionId, data: null });
		}

		const result = await session.send(promptCommand as AgentCommand, runClient);
		return json({ success: true, sessionId: realSessionId, data: result });
	} catch (error) {
		logger.error("web-gateway: agent new failed", { error: String(error) });
		return json({ error: String(error) }, 500);
	}
}

export async function handleAgentCommand(req: Request, sessionId: string): Promise<Response> {
	// Metadata only: a resume/attach run records the transport's real client
	// kind on a run_init entry; the creator's header is never rewritten.
	const runClient = clientFromHeaderValue(req.headers.get(SESSION_CLIENT_HEADER)) ?? "web";
	try {
		const body = (await req.json()) as AgentCommand;
		if (
			(body.type === "prompt" || body.type === "steer" || body.type === "follow_up") &&
			body.language !== undefined &&
			body.language !== "en" &&
			body.language !== "zh"
		)
			return json({ error: "language must be en or zh" }, 400);
		if (
			isGatewayDraining() &&
			(DRAIN_BLOCKED_COMMANDS.has(body.type) || (body.type === "goal" && DRAIN_BLOCKED_GOAL_OPS.has(body.op)))
		) {
			return json({ error: "backend is draining; new work is not accepted" }, 503);
		}
		const filePath = await resolveSessionPath(sessionId);
		const canonicalId = filePath ? ((await resolveSessionIdByPath(filePath)) ?? sessionId) : sessionId;
		const existing = sessions.get(canonicalId);
		if (existing?.isAlive()) {
			const result = await existing.send(body, runClient);
			return json({ success: true, data: result });
		}

		if (!filePath) {
			return json({ error: "Session not found" }, 404);
		}

		const { session } = await startRpcSession(canonicalId, filePath, undefined, undefined, undefined, runClient);
		const result = await session.send(body, runClient);
		return json({ success: true, data: result });
	} catch (error) {
		if (error instanceof SessionOwnedElsewhereError) {
			return json({ error: error.message, code: error.code }, 409);
		}
		logger.error("web-gateway: agent command failed", { sessionId, error: String(error) });
		return json({ error: String(error) }, 500);
	}
}

export async function handleAgentState(sessionId: string): Promise<Response> {
	try {
		const session = sessions.get(sessionId);
		if (!session?.isAlive()) {
			return json({ running: false });
		}
		const state = await session.send({ type: "get_state" });
		return json({ running: true, state });
	} catch (error) {
		logger.error("web-gateway: agent state failed", { sessionId, error: String(error) });
		return json({ error: String(error) }, 500);
	}
}

export async function handleAgentEvents(req: Request, sessionId: string): Promise<Response> {
	const runClient = clientFromHeaderValue(req.headers.get(SESSION_CLIENT_HEADER)) ?? "web";
	let session = sessions.get(sessionId);
	if (!session?.isAlive()) {
		const filePath = await resolveSessionPath(sessionId);
		if (!filePath) {
			return new Response("Session not found", { status: 404 });
		}
		const canonicalId = (await resolveSessionIdByPath(filePath)) ?? sessionId;
		try {
			({ session } = await startRpcSession(canonicalId, filePath, undefined, undefined, undefined, runClient));
		} catch (error) {
			if (error instanceof SessionOwnedElsewhereError) {
				return json({ error: error.message, code: error.code }, 409);
			}
			return new Response(`Failed to start agent: ${String(error)}`, { status: 500 });
		}
	}

	// Multi-end sync cursor: `?since=<seq>` replays buffered durable-entry
	// frames after that sequence before going live. seq missing/0 → live only.
	// Buffer miss (seq older than the ring) → `resync` frame; the client
	// refetches the full session like a reconnect.
	const since = Number(new URL(req.url).searchParams.get("since") ?? 0);
	const live = session;

	const stream = new ReadableStream({
		start(controller) {
			// A drain/restart closes the stream while an event callback can still
			// be in flight. Treat a closed controller as a dropped SSE frame, not
			// an unhandled rejection that can take down the backend replacement.
			let closed = false;
			let cleaned = false;
			const send = (bytes: Uint8Array): void => {
				if (closed) return;
				try {
					controller.enqueue(bytes);
				} catch {
					closed = true;
				}
			};
			const encode = (data: unknown) => {
				send(new TextEncoder().encode(`data: ${JSON.stringify(data)}\n\n`));
			};
			const encodeSeq = (data: { seq?: number } & Record<string, unknown>) => {
				const seq = data.seq;
				send(
					new TextEncoder().encode(`${seq !== undefined ? `id: ${seq}\n` : ""}data: ${JSON.stringify(data)}\n\n`),
				);
			};

			const canonicalId = live.realSessionId || sessionId;
			encode({ type: "connected", sessionId: canonicalId });

			if (Number.isFinite(since) && since > 0) {
				const buffered = live.getEntryFramesSince(since);
				if (buffered === null) {
					encode({ type: "resync", sessionId: canonicalId });
				} else {
					for (const frame of buffered) encodeSeq({ type: "session_entry", seq: frame.seq, entry: frame.entry });
				}
			}

			// Dialog ownership is registered by `dispatchUiRequest` (the emit
			// point), not here: this stream only relays frames.
			const unsubscribe = live.onEvent(event => {
				encode(event);
			});

			const heartbeat = setInterval(() => {
				send(new TextEncoder().encode(":\n\n"));
			}, 30_000);

			const cleanup = () => {
				if (cleaned) return;
				cleaned = true;
				closed = true;
				clearInterval(heartbeat);
				unsubscribe();
				try {
					controller.close();
				} catch {
					// already closed by the peer
				}
			};
			req.signal?.addEventListener("abort", cleanup);
		},
	});

	return new Response(stream, {
		headers: {
			"Content-Type": "text/event-stream",
			"Cache-Control": "no-cache",
			Connection: "keep-alive",
		},
	});
}

export async function handleRunningEvents(req: Request): Promise<Response> {
	const stream = new ReadableStream({
		start(controller) {
			const encode = (data: unknown) => {
				controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(data)}\n\n`));
			};

			const unsubscribe = subscribeRunningSessions(ids => {
				try {
					encode({ type: "running", runningSessionIds: ids });
				} catch {
					// controller already closed
				}
			});

			encode({ type: "running", runningSessionIds: getRunningSessionIds() });

			const heartbeat = setInterval(() => {
				try {
					controller.enqueue(new TextEncoder().encode(":\n\n"));
				} catch {
					// controller already closed
				}
			}, 30_000);

			const cleanup = () => {
				clearInterval(heartbeat);
				unsubscribe();
				try {
					controller.close();
				} catch {
					// already closed
				}
			};
			req.signal?.addEventListener("abort", cleanup);
		},
	});

	return new Response(stream, {
		headers: {
			"Content-Type": "text/event-stream",
			"Cache-Control": "no-cache",
			Connection: "keep-alive",
		},
	});
}
