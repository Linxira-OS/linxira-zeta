/**
 * Batch task dependency DAG (`tasks[].dependsOn`).
 *
 * A batch item may name sibling tasks that must finish before it starts. The
 * plan is validated up front (unknown names, self/duplicate edges, and cycles
 * reject the whole call before any spawn) and the executor routes each
 * prerequisite's compact result into the dependent's `context`. A failed
 * prerequisite fails its dependents without starting them.
 */
import { oneLineLabel, type TaskItem } from "./task-details";

/** Cap for each prerequisite result routed into a dependent task's context. */
export const TASK_DEPENDENCY_RESULT_LIMIT = 8_000;

export interface TaskDependencyPlan {
	/** Index → direct prerequisite indexes. */
	readonly prerequisites: ReadonlyMap<number, readonly number[]>;
	/** Index → dependent indexes. */
	readonly dependents: ReadonlyMap<number, readonly number[]>;
	/** Deterministic topological order; declaration order breaks ties. */
	readonly order: readonly number[];
	/** One-line display label per item index. */
	readonly labels: ReadonlyMap<number, string>;
}

export interface TaskDependencyOutcome {
	readonly ok: boolean;
	readonly text: string;
}

export type TaskDependencyGate =
	| { readonly ok: true; readonly context: string | undefined }
	| { readonly ok: false; readonly message: string };

/**
 * Validate one batch's dependency edges and build its DAG. Returns a
 * model-facing error string before any spawn when an edge is invalid.
 */
export function planTaskDependencies(items: readonly TaskItem[]): TaskDependencyPlan | string {
	const byName = new Map<string, number>();
	const labels = new Map<number, string>();
	for (let index = 0; index < items.length; index++) {
		const item = items[index];
		const rawName = typeof item?.name === "string" ? item.name.trim() : "";
		labels.set(index, oneLineLabel(rawName || `#${index + 1}`));
		if (!rawName) continue;
		const key = rawName.toLowerCase();
		const existing = byName.get(key);
		if (existing !== undefined) {
			const existingName = items[existing]?.name?.trim() ?? rawName;
			return `Duplicate task name ${existingName === rawName ? `\`${rawName}\`` : `\`${existingName}\` / \`${rawName}\``}. Provided names must be unique within a call (case-insensitive).`;
		}
		byName.set(key, index);
	}

	const prerequisites = new Map<number, number[]>();
	const dependents = new Map<number, number[]>();
	for (let index = 0; index < items.length; index++) {
		const raw = items[index]?.dependsOn;
		if (raw === undefined) continue;
		const label = labels.get(index)!;
		if (!Array.isArray(raw)) {
			return `Task ${label} has invalid \`dependsOn\`; provide an array of sibling task names.`;
		}
		const deps: number[] = [];
		const seen = new Set<number>();
		for (const entry of raw) {
			if (typeof entry !== "string" || entry.trim() === "") {
				return `Task ${label} has invalid \`dependsOn\`; every entry must be a non-empty sibling task name.`;
			}
			const name = entry.trim();
			const target = byName.get(name.toLowerCase());
			if (target === undefined) {
				return `Task ${label} depends on unknown task "${oneLineLabel(name)}". Every \`dependsOn\` entry must match a sibling task's \`name\`.`;
			}
			if (target === index) return `Task ${label} cannot depend on itself.`;
			if (seen.has(target)) return `Task ${label} lists dependency "${oneLineLabel(name)}" more than once.`;
			seen.add(target);
			deps.push(target);
			const list = dependents.get(target) ?? [];
			list.push(index);
			dependents.set(target, list);
		}
		if (deps.length > 0) prerequisites.set(index, deps);
	}

	const inDegree = new Map<number, number>();
	for (let index = 0; index < items.length; index++) {
		inDegree.set(index, prerequisites.get(index)?.length ?? 0);
	}
	const queue: number[] = [];
	for (let index = 0; index < items.length; index++) {
		if ((inDegree.get(index) ?? 0) === 0) queue.push(index);
	}
	const order: number[] = [];
	while (queue.length > 0) {
		const current = queue.shift()!;
		order.push(current);
		for (const next of dependents.get(current) ?? []) {
			const remaining = (inDegree.get(next) ?? 0) - 1;
			inDegree.set(next, remaining);
			if (remaining === 0) queue.push(next);
		}
	}
	if (order.length !== items.length) {
		const cycle = items
			.map((_, index) => index)
			.filter(index => !order.includes(index))
			.map(index => labels.get(index) ?? `#${index + 1}`);
		return `Task dependencies contain a cycle among ${cycle.join(", ")}.`;
	}

	return { prerequisites, dependents, order, labels };
}

function abortError(signal: AbortSignal): Error {
	const reason: unknown = signal.reason;
	if (reason instanceof Error) return reason;
	return new Error(typeof reason === "string" ? reason : "Task cancelled while waiting for prerequisites");
}

function waitForOutcome(outcome: Promise<TaskDependencyOutcome>, signal?: AbortSignal): Promise<TaskDependencyOutcome> {
	if (!signal) return outcome;
	if (signal.aborted) return Promise.reject(abortError(signal));
	const { promise, resolve, reject } = Promise.withResolvers<TaskDependencyOutcome>();
	const onAbort = () => reject(abortError(signal));
	signal.addEventListener("abort", onAbort, { once: true });
	outcome.then(
		value => {
			signal.removeEventListener("abort", onAbort);
			resolve(value);
		},
		error => {
			signal.removeEventListener("abort", onAbort);
			reject(error);
		},
	);
	return promise;
}

/** Keep one prerequisite result compact while preserving its head. */
export function compactTaskDependencyResult(text: string, limit = TASK_DEPENDENCY_RESULT_LIMIT): string {
	const trimmed = text.trim();
	if (trimmed.length <= limit) return trimmed;
	return `${trimmed.slice(0, limit)}\n[truncated ${trimmed.length - limit} characters]`;
}

/** Append prerequisite results to a dependent item's shared context. */
export function formatTaskDependencyContext(
	baseContext: string | undefined,
	prerequisites: readonly { readonly name: string; readonly outcome: TaskDependencyOutcome }[],
): string | undefined {
	if (prerequisites.length === 0) return baseContext?.trim() || undefined;
	const blocks = prerequisites.map(({ name, outcome }) => {
		const status = outcome.ok ? "completed" : "failed";
		return `## ${oneLineLabel(name)} (${status})\n\n${compactTaskDependencyResult(outcome.text) || "(no output)"}`;
	});
	const section = `# Prerequisite results\n\n${blocks.join("\n\n")}`;
	const base = baseContext?.trim();
	return base ? `${base}\n\n${section}` : section;
}

/**
 * Resolves prerequisite outcomes across the sync and async spawn paths of one
 * batch. Every batch item index settles exactly once; waiting honors abort.
 */
export class TaskDependencyTracker {
	readonly plan: TaskDependencyPlan;
	readonly #pending = new Map<number, PromiseWithResolvers<TaskDependencyOutcome>>();
	readonly #settled = new Map<number, TaskDependencyOutcome>();

	constructor(plan: TaskDependencyPlan) {
		this.plan = plan;
	}

	hasPrerequisites(index: number): boolean {
		return (this.plan.prerequisites.get(index)?.length ?? 0) > 0;
	}

	outcome(index: number): Promise<TaskDependencyOutcome> {
		const settled = this.#settled.get(index);
		if (settled) return Promise.resolve(settled);
		let pending = this.#pending.get(index);
		if (!pending) {
			pending = Promise.withResolvers<TaskDependencyOutcome>();
			this.#pending.set(index, pending);
		}
		return pending.promise;
	}

	settle(index: number, outcome: TaskDependencyOutcome): void {
		if (this.#settled.has(index)) return;
		this.#settled.set(index, outcome);
		const pending = this.#pending.get(index);
		if (!pending) return;
		this.#pending.delete(index);
		pending.resolve(outcome);
	}

	/**
	 * Wait for `index`'s prerequisites, fail fast on the first failed one, or
	 * return the item's context with every prerequisite result appended.
	 */
	async resolveContext(
		index: number,
		baseContext: string | undefined,
		signal?: AbortSignal,
	): Promise<TaskDependencyGate> {
		const deps = this.plan.prerequisites.get(index) ?? [];
		if (deps.length === 0) return { ok: true, context: baseContext };
		const outcomes = await Promise.all(deps.map(dep => waitForOutcome(this.outcome(dep), signal)));
		for (const [position, outcome] of outcomes.entries()) {
			if (outcome.ok) continue;
			const depIndex = deps[position]!;
			const depLabel = this.plan.labels.get(depIndex) ?? `#${depIndex + 1}`;
			const ownLabel = this.plan.labels.get(index) ?? `#${index + 1}`;
			return {
				ok: false,
				message: `Prerequisite task "${depLabel}" failed; task "${ownLabel}" was not started.`,
			};
		}
		const context = formatTaskDependencyContext(
			baseContext,
			deps.map((dep, position) => ({
				name: this.plan.labels.get(dep) ?? `#${dep + 1}`,
				outcome: outcomes[position]!,
			})),
		);
		return { ok: true, context };
	}
}
