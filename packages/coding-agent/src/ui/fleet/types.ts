/**
 * What transcript views read of the fleet (the session's subagents and background jobs, as the
 * tray sees them). `modes/fleet-threads.ts` implements it; reads are reactive.
 */
import type { JobSnapshot } from "../../tools/details/wait";

/** A background job's run as a wait card's console shows it. */
export interface JobRun {
	readonly status: JobSnapshot["status"];
	/** What it printed: its output so far while it runs, then its result (a failure's error). */
	readonly output: string;
	readonly exitCode?: number;
	readonly durationMs: number;
}

export interface FleetView {
	/** Job `id`'s run as the session's job manager holds it now (reactive); undefined once it is gone. */
	job(id: string): JobRun | undefined;
}
