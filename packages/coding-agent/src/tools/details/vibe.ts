import type { Goal } from "./goal";

/** Operation represented by a worker-session tool result. */
export type VibeOp = "spawn" | "send" | "broadcast" | "wait" | "kill" | "list" | "goal";

/** Details payload shared by every vibe tool for TUI rendering. */
export interface VibeToolDetails {
	op: VibeOp;
	/** Wall-clock time this result's screen snapshot was captured, freezing historical cards. */
	capturedAt?: number;
	/** Live TV-wall snapshot of the owner's worker sessions at (or during) the call. */
	screens: VibeScreenSnapshot[];
	/** Sessions the director killed, left off `screens`; shown as a count. */
	hiddenKilled?: string[];
	spawned?: { id: string; cli: VibeCli; jobId: string };
	send?: VibeSendOutcome;
	/** Per-target results of a `vibe_send` batch (`sessions`); single-target sends use `send`. */
	sendBatch?: VibeBatchSendOutcome;
	broadcast?: VibeBroadcastOutcome;
	wait?: {
		settled: Array<{ id: string; jobId: string; status: "completed" | "failed" | "cancelled" }>;
		stillRunning: string[];
		timedOut: boolean;
		/** True on interim progress emissions while the wait is still blocking. */
		waiting?: boolean;
	};
	killed?: VibeKillOutcome;
	/** Per-target results of a `vibe_kill` batch (`sessions`); single-target kills use `killed`. */
	killBatch?: VibeBatchKillOutcome;
	goal?: VibeGoalOutcome;
}

/** Worker session lifecycle as shown to the director. */
export type VibeSessionState = "starting" | "running" | "idle" | "dead";

/**
 * Live per-session "screen" for rich rendering: what the worker is doing right
 * now (tool trace, current tool, streamed text tail) plus roster metadata.
 * Every string is already one-line sanitized.
 */
export interface VibeScreenSnapshot {
	id: string;
	cli: VibeCli;
	state: VibeSessionState;
	/** Terminated by the director (`vibe_kill`) or mode teardown; unset for workers that died on their own. */
	killed?: boolean;
	model?: string;
	turns: number;
	queued: number;
	/** Start of the in-flight turn, when running. */
	turnStartedAt?: number;
	/** Gist of the message that started the in-flight turn. */
	turnMessage?: string;
	currentTool?: string;
	currentToolArgs?: string;
	lastIntent?: string;
	/** Completed tool calls of the in-flight turn, oldest first (tail). */
	trace: string[];
	/** Latest streamed worker text lines, oldest first. */
	outputTail: string[];
	/** Team catalog/role identity facts (ADR-0128). */
	role?: string;
	generation?: number;
	lifecycle?: "resident" | "ephemeral";
	projectId?: string;
	modules?: readonly string[];
	lease?: string;
	lastSummary?: string;
	violations?: readonly string[];
	lastActivity?: string;
	lastActivityAt: number;
	/** Worker goal mode, when a goal record exists; lets the director observe active/complete from the roster. */
	goal?: { status: Goal["status"]; enabled: boolean };
}

/** Worker identity and job handle returned by a spawn. */
export interface VibeSpawnOutcome {
	id: string;
	jobId: string;
}

/** Delivery mode and optional turn job for a worker message. */
export interface VibeSendOutcome {
	id: string;
	/**
	 * - `turn`: a new background turn was started (`jobId` set).
	 * - `steered`: worker was mid-turn and streaming; delivered as steering.
	 * - `queued`: worker was mid-turn but not steerable; drained into the next turn.
	 */
	mode: "turn" | "steered" | "queued";
	jobId?: string;
}

/** One target's outcome inside a multi-target call (`delivered` or `failed`). */
export interface VibeTargetFailure {
	readonly id: string;
	readonly error: string;
}

/** Per-target results of a `vibe_send` batch: one delivery per named session. */
export interface VibeBatchSendOutcome {
	/** Sessions that accepted the message, in requested order. */
	readonly delivered: readonly VibeSendOutcome[];
	/** Requested sessions that could not be reached, in requested order. */
	readonly failed: readonly VibeTargetFailure[];
}

/** Per-target results of a `vibe_kill` batch: one termination per named session. */
export interface VibeBatchKillOutcome {
	/** Sessions that terminated, in requested order. */
	readonly killed: readonly VibeKillOutcome[];
	/** Requested sessions that could not be terminated, in requested order. */
	readonly failed: readonly VibeTargetFailure[];
}

/** One-call broadcast results: direct worker deliveries plus an optional room-only fallback. */
export interface VibeBroadcastOutcome {
	/** Workers that accepted the message directly. */
	readonly delivered: readonly VibeSendOutcome[];
	/** Live workers that could not be reached directly. */
	readonly failed: readonly { readonly id: string; readonly error: string }[];
	/** Team room event seq when the room-only fallback recorded the broadcast. */
	readonly roomEventSeq?: number;
}

/** Explicit goal control on a direct first-level worker. */
export type VibeGoalOp = "set" | "get" | "clear";

/** Worker goal state after a set/get/clear, detached from the child session. */
export interface VibeGoalOutcome {
	id: string;
	op: VibeGoalOp;
	goal: Goal | null;
	/** Goal mode is armed on the worker session. */
	enabled: boolean;
	/** The goal is `active` and being pursued across turns. */
	active: boolean;
	complete: boolean;
	mode?: "active" | "exiting";
	remainingTokens: number | null;
	/** True when the goal operation was applied while a worker turn was in flight. */
	turnInFlight: boolean;
}

/** Worker shutdown outcome including any cancelled turn. */
export interface VibeKillOutcome {
	id: string;
	/** True when an in-flight turn job was cancelled along the way. */
	cancelledTurn: boolean;
}

/** Settled and still-running worker turns observed by a wait. */
export interface VibeWaitOutcome {
	/** Watched sessions whose snapshotted turn settled during (or before) the wait.
	 * May overlap `stillRunning` when a queued follow-up turn already started. */
	settled: Array<{ id: string; jobId: string; status: "completed" | "failed" | "cancelled"; resultText: string }>;
	/** Watched sessions with a turn in flight when the wait returned. */
	stillRunning: string[];
	timedOut: boolean;
}

/** The two worker CLI flavors the director drives. */
export type VibeCli = "fast" | "good";
