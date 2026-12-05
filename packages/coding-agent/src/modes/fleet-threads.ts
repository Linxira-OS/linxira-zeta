/**
 * The fleet's live view for transcript surfaces (see `ui/fleet`): a job's run as the session's
 * job manager holds it, so a wait card's console follows its tail.
 */
import { type Signal, signal } from "@linxiraos/pi-tui";
import type { AsyncJob, AsyncJobManagerApi } from "../async/job-manager";
import type { FleetView, JobRun } from "../ui/fleet/types";

/** What the fleet view needs from the interactive mode. */
export interface FleetThreadsHost {
	/** The main session's job manager, when it has one. */
	jobs(): AsyncJobManagerApi | undefined;
	now(): number;
}

/** See the module docs. */
export class FleetThreads implements FleetView {
	readonly #host: FleetThreadsHost;
	/** Bumped on every job manager change: {@link FleetThreads.job} reads live jobs. */
	readonly #jobsTick: Signal<number> = signal(0);
	#unsubscribe: (() => void) | undefined;

	constructor(host: FleetThreadsHost) {
		this.#host = host;
		const jobs = host.jobs();
		if (jobs) this.#unsubscribe = jobs.onJobsChanged(() => this.#jobsTick.update(n => n + 1));
	}

	dispose(): void {
		this.#unsubscribe?.();
		this.#unsubscribe = undefined;
	}

	job(id: string): JobRun | undefined {
		this.#jobsTick();
		const job = this.#host.jobs()?.getJob(id);
		if (!job) return undefined;
		return jobRun(job, this.#host.now());
	}
}

/** A job's run as the console reads it: output so far while it runs, then its result (a failure's error). */
export function jobRun(job: AsyncJob, now: number): JobRun {
	const output =
		job.status === "running" ? job.progressText : (job.resultText ?? job.errorText ?? job.progressText);
	const exitCode = job.latestDetails?.exitCode;
	return {
		status: job.status,
		output: output ?? "",
		...(typeof exitCode === "number" ? { exitCode } : {}),
		durationMs: Math.max(0, (job.endTime ?? now) - job.startTime),
	};
}
