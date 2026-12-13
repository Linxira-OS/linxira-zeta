/**
 * Backend work-state: the single answer to "may this backend stop right now?"
 *
 * The handoff/restart paths must never interrupt work. Everything that can
 * hold a turn, a dialog, or a child session is surfaced as a reason instead of
 * a boolean so the caller can print exactly what is busy.
 *
 * The session registry is the source of truth for turns, approvals, queued
 * input, and subagents. IM ingress and MCP calls always run inside a session
 * turn, and the gateway drain gate refuses new prompts while a handoff is
 * prepared, so no separate adapter counters are needed here. Subsystems that
 * own a machine-wide lease or listener can still register an extra probe.
 */
import { sessions } from "./web-gateway/agents";

export interface BackendWorkState {
	/** True when no turn, dialog, queue, subagent, or registered probe is busy. */
	idle: boolean;
	/** Human-readable reasons; empty when idle. */
	reasons: string[];
	/** Live sessions (attached clients or loaded transcripts). */
	liveSessions: number;
	/** Sessions that themselves reported work. */
	busySessions: number;
	/** Attached UI transports (SSE listeners and protocol clients). */
	clients: number;
}

/** Extra, subsystem-owned blockers (leases, listeners, deliveries). */
type WorkProbe = () => string[];

const probes = new Set<WorkProbe>();

/** Register a work probe; returns its disposer. */
export function registerWorkProbe(probe: WorkProbe): () => void {
	probes.add(probe);
	return () => probes.delete(probe);
}

/** Test isolation: drop every registered probe. */
export function resetWorkProbesForTests(): void {
	probes.clear();
}

/** Assess the backend's live work without mutating anything. */
export function backendWorkState(): BackendWorkState {
	const reasons: string[] = [];
	let liveSessions = 0;
	let busySessions = 0;
	let clients = 0;
	for (const wrapper of sessions.values()) {
		if (!wrapper.isAlive()) continue;
		liveSessions++;
		clients += wrapper.clientCount();
		const sessionReasons = wrapper.idleReasons();
		if (sessionReasons.length > 0) busySessions++;
		reasons.push(...sessionReasons);
	}
	for (const probe of probes) {
		try {
			const extra = probe();
			if (extra.length > 0) reasons.push(...extra);
		} catch {
			// A broken probe must never make a busy backend look idle.
			reasons.push("a work probe failed");
		}
	}
	return { idle: reasons.length === 0, reasons, liveSessions, busySessions, clients };
}

/**
 * Drain active work without interrupting it: wait until the backend reports
 * idle, then let the caller swap the process. A timeout returns the latest
 * blockers so the caller can refuse instead of killing a turn.
 */
export async function waitForBackendIdle(options: {
	timeoutMs: number;
	now?: () => number;
	sleep?: (ms: number) => Promise<unknown>;
	state?: () => BackendWorkState;
}): Promise<{ idle: true } | { idle: false; reasons: string[] }> {
	const state = options.state ?? backendWorkState;
	const now = options.now ?? Date.now;
	const sleep = options.sleep ?? ((ms: number) => Bun.sleep(ms));
	const deadline = now() + Math.max(0, options.timeoutMs);
	let current = state();
	while (!current.idle) {
		if (now() >= deadline) {
			return {
				idle: false,
				reasons: [...current.reasons, `handoff drain timed out after ${options.timeoutMs}ms`],
			};
		}
		await sleep(250);
		current = state();
	}
	return { idle: true };
}

/** Flush every live session transcript before stopping the process. */
export async function flushBackendSessions(): Promise<{ flushed: number; failed: string[] }> {
	let flushed = 0;
	const failed: string[] = [];
	for (const wrapper of sessions.values()) {
		if (!wrapper.isAlive()) continue;
		try {
			await wrapper.flushToDisk();
			flushed++;
		} catch (error) {
			failed.push(`${wrapper.realSessionId}: ${error instanceof Error ? error.message : String(error)}`);
		}
	}
	return { flushed, failed };
}
