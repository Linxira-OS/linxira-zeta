import type { AssistantMessage, Usage } from "@linxiraos/pi-ai";

/**
 * Prompt→yield wall time for a turn, from pure local timestamps: the user
 * prompt's timestamp to the response's completion time (`completedAt`, stamped
 * by the session at `message_end`). No provider-reported duration is involved —
 * messages persisted before the stamp existed simply have no span.
 * Undefined when either end is unknown (mid-attach or unstamped message).
 */
export function turnElapsedMs(
	turnStartedAt: number | undefined,
	message: { completedAt?: number },
): number | undefined {
	if (turnStartedAt === undefined || message.completedAt === undefined) return undefined;
	const elapsed = message.completedAt - turnStartedAt;
	return elapsed > 0 ? Math.round(elapsed) : undefined;
}

/**
 * A finished turn's totals. The `zeta.turn.usage` row under its last answer
 * marks the turn's end and carries the OMP turn telemetry.
 */
export interface TurnUsageSummary {
	/** Prompt→yield wall time; undefined when either end is unknown. */
	readonly elapsedMs: number | undefined;
	/**
	 * Prompt tokens: input, cache writes and orchestration input. Cache reads
	 * re-read the context each request, so they stay out (as in the status
	 * line's total).
	 */
	readonly input: number;
	/** Output tokens, orchestration output included. */
	readonly output: number;
	/** Billed cost in dollars. */
	readonly cost: number;
	/** Assistant requests the turn made (tool-loop steps). */
	readonly requests: number;
	/** Final request's output tokens (the `⚡` numerator). */
	readonly requestOutput: number;
	/** Final request's generation rate: `requestOutput × 1000 / requestMs`, else 0. */
	readonly tokensPerSecond: number;
	/** Turn-average output rate: `output × 1000 / elapsedMs`, else 0. */
	readonly turnTokensPerSecond: number;
	/** The turn-ending message's completion time (epoch ms). */
	readonly completedAt?: number;
	/** Prompt tokens in the last request (input + cache read + cache write). */
	readonly contextTokens: number;
	/** The last request's duration (ms). */
	readonly requestMs: number;
}

/** Which `display.turnFooter.*` fields and actions the turn footer shows. */
export interface TurnFooterFields {
	/** Master switch (`display.turnFooter`); false hides the row outright. */
	readonly enabled: boolean;
	readonly time: boolean;
	readonly elapsed: boolean;
	readonly input: boolean;
	readonly output: boolean;
	readonly context: boolean;
	readonly requestTime: boolean;
	readonly throughput: boolean;
	readonly cost: boolean;
	readonly steps: boolean;
	readonly copy: boolean;
	readonly retry: boolean;
	readonly rewind: boolean;
	readonly fork: boolean;
}

/** This batch's defaults: every footer field and action on. */
export const DEFAULT_TURN_FOOTER_FIELDS: TurnFooterFields = {
	enabled: true,
	time: true,
	elapsed: true,
	input: true,
	output: true,
	context: true,
	requestTime: true,
	throughput: true,
	cost: true,
	steps: true,
	copy: true,
	retry: true,
	rewind: true,
	fork: true,
};

interface ToolResultUsageCarrier {
	readonly toolName?: string;
	readonly details?: unknown;
}

/** Task subagent usage is carried on the tool result, like session stats. */
function taskUsage(message: ToolResultUsageCarrier): Usage | undefined {
	if (message.toolName !== "task" || !message.details || typeof message.details !== "object") return undefined;
	const usage = Reflect.get(message.details, "usage");
	if (!usage || typeof usage !== "object") return undefined;
	const value = usage as Partial<Usage>;
	if (
		typeof value.input !== "number" ||
		typeof value.output !== "number" ||
		typeof value.cacheWrite !== "number" ||
		typeof value.cost?.total !== "number"
	)
		return undefined;
	return value as Usage;
}

/**
 * Sums the requests of a turn. {@link add} returns the turn's summary on the
 * message that ends the run (any stop but `toolUse`) and starts over.
 */
export class TurnUsageTally {
	#input = 0;
	#output = 0;
	#cost = 0;
	#requests = 0;
	#context = 0;
	#requestMs = 0;
	#requestOutput = 0;

	/** Drop a partial turn (a new prompt, a fresh run). */
	reset(): void {
		this.#input = 0;
		this.#output = 0;
		this.#cost = 0;
		this.#requests = 0;
		this.#context = 0;
		this.#requestMs = 0;
		this.#requestOutput = 0;
	}

	/** Billed subagent work routed through `task` belongs to the turn that spawned it. */
	addToolResult(message: ToolResultUsageCarrier): void {
		const usage = taskUsage(message);
		if (!usage) return;
		this.#input += usage.input + usage.cacheWrite + (usage.orchestration?.input ?? 0);
		this.#output += usage.output + (usage.orchestration?.output ?? 0);
		this.#cost += usage.cost.total;
	}

	add(message: AssistantMessage, turnStartedAt: number | undefined): TurnUsageSummary | undefined {
		const { usage } = message;
		this.#input += usage.input + usage.cacheWrite + (usage.orchestration?.input ?? 0);
		this.#output += usage.output + (usage.orchestration?.output ?? 0);
		this.#cost += usage.cost.total;
		this.#requests++;
		this.#context = usage.input + usage.cacheRead + usage.cacheWrite;
		this.#requestMs = Number.isFinite(message.duration) ? Math.max(0, message.duration!) : 0;
		this.#requestOutput = Number.isFinite(usage.output) ? Math.max(0, usage.output) : 0;
		if (message.stopReason === "toolUse") return undefined;
		const elapsedMs = turnElapsedMs(turnStartedAt, message);
		const summary =
			this.#input + this.#output > 0 || this.#cost > 0
				? {
						elapsedMs,
						input: this.#input,
						output: this.#output,
						cost: this.#cost,
						requests: this.#requests,
						contextTokens: this.#context,
						requestMs: this.#requestMs,
						requestOutput: this.#requestOutput,
						completedAt: message.completedAt,
						tokensPerSecond: this.#requestMs > 0 ? (this.#requestOutput * 1000) / this.#requestMs : 0,
						turnTokensPerSecond:
							elapsedMs !== undefined && elapsedMs > 0 && this.#output > 0
								? (this.#output * 1000) / elapsedMs
								: 0,
					}
				: undefined;
		this.reset();
		return summary;
	}
}
