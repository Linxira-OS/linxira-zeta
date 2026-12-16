import { formatDuration } from "@linxiraos/pi-utils";
import type { AsyncJob } from "./job-manager";

export const WAIT_TAIL_LIMITS = {
	linesPerJob: 11,
	linesPerWait: 110,
	bytesPerWait: 32 * 1024,
} as const;

export interface ElapsedJobTail {
	readonly jobId: string;
	readonly block?: string;
	readonly quietText?: string;
	readonly lastOutputAt?: number;
}

/** Per-wait reader offsets: job id → source id → next unread offset. */
export type WaitTailOffsets = Map<string, Map<string, number>>;

/** Output rows for running jobs collected by one elapsed wait. */
export type ElapsedTails = ReadonlyMap<string, ElapsedJobTail>;

/**
 * Collects output each running bash/eval job produced since the previous
 * elapsed wait. The returned block is bounded per job and per wait; offsets
 * advance only for text committed to a block, so a partial final line is read
 * again after more output arrives.
 */
export function collectElapsedTails(
	jobs: readonly AsyncJob[],
	offsets: WaitTailOffsets,
	now: number = Date.now(),
): ElapsedTails {
	const out = new Map<string, ElapsedJobTail>();
	let linesLeft: number = WAIT_TAIL_LIMITS.linesPerWait;
	let bytesLeft: number = WAIT_TAIL_LIMITS.bytesPerWait;
	const liveIds = new Set<string>();
	for (const job of jobs) {
		liveIds.add(job.id);
		if (job.status !== "running" || (job.type !== "bash" && job.type !== "eval")) continue;
		const modified = job.process?.outputModified?.();
		const row: { jobId: string; block?: string; quietText?: string; lastOutputAt?: number } = {
			jobId: job.id,
			...(modified !== undefined ? { lastOutputAt: modified } : {}),
		};
		const sources = job.widgetInputs?.sources?.() ?? [];
		const source = sources.find(item => item.id === "out") ?? sources[0];
		if (!source) {
			row.quietText =
				modified === undefined
					? "no output since launch"
					: `no new complete lines — last output ${formatDuration(Math.max(0, now - modified))} ago`;
			out.set(job.id, row);
			continue;
		}
		let byJob = offsets.get(job.id);
		if (!byJob) offsets.set(job.id, (byJob = new Map()));
		const from = byJob.get(source.id) ?? 0;
		const chunk = source.read(from);
		const text = chunk.text;
		if (!text) {
			row.quietText =
				modified === undefined
					? "no output since launch"
					: `no new complete lines — last output ${formatDuration(Math.max(0, now - modified))} ago`;
			out.set(job.id, row);
			continue;
		}
		// Keep an unfinished final line for the next read; its offset is not advanced.
		const lastNewline = text.lastIndexOf("\n");
		const committed = lastNewline >= 0 ? text.slice(0, lastNewline) : chunk.open ? "" : text;
		const committedBytes = Buffer.byteLength(committed, "utf8");
		const nextOffset =
			lastNewline >= 0 ? chunk.start + Buffer.byteLength(text.slice(0, lastNewline + 1), "utf8") : chunk.end;
		if (!committed) {
			row.quietText =
				modified === undefined
					? "partial line pending"
					: `partial line pending — last output ${formatDuration(Math.max(0, now - modified))} ago`;
			out.set(job.id, row);
			continue;
		}
		if (linesLeft <= 0 || bytesLeft <= 0) {
			row.quietText = "tail budget exhausted; wait again or read proc:// for output";
			out.set(job.id, row);
			continue;
		}
		let lines = committed.split(/\r?\n/);
		if (lines.length > WAIT_TAIL_LIMITS.linesPerJob) lines = lines.slice(-WAIT_TAIL_LIMITS.linesPerJob);
		if (lines.length > linesLeft) lines = lines.slice(-linesLeft);
		while (lines.length > 0 && Buffer.byteLength(lines.join("\n"), "utf8") > bytesLeft) lines = lines.slice(1);
		if (lines.length === 0) {
			row.quietText = "tail budget exhausted; wait again or read proc:// for output";
			out.set(job.id, row);
			continue;
		}
		const block = `Output tail (new lines):\n\`\`\`\n${lines.join("\n")}\n\`\`\``;
		const blockBytes = Buffer.byteLength(block, "utf8");
		byJob.set(source.id, nextOffset);
		linesLeft -= lines.length;
		bytesLeft -= Math.min(blockBytes, committedBytes);
		row.block = block;
		out.set(job.id, row);
	}
	// Forget cursors of jobs that already left the manager.
	for (const id of offsets.keys()) if (!liveIds.has(id)) offsets.delete(id);
	return out;
}
