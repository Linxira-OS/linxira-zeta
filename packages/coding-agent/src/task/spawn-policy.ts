import { $env } from "@linxiraos/pi-utils";
import { AgentRegistry, MAIN_AGENT_ID } from "../registry/agent-registry";
import type { ToolSession } from "../tools";
import { throwIfAborted } from "../tools/tool-errors";
import { isReadOnlyAgent } from "./read-only-policy";
import { cfgTaskMaxRecursionDepth } from "./settings";
import { canSpawnAtDepth, type AgentDefinition } from "./types";

/** Default agent used when a session has unrestricted spawning. */
export const DEFAULT_SPAWN_AGENT = "task";

/** Spawn policy derived from a parent agent's `spawns` frontmatter. */
export interface ResolvedSpawnPolicy {
	/** True when at least one subagent may be spawned. */
	enabled: boolean;
	/** Agent used when the caller omits the agent field. */
	defaultAgent: string;
	/** Explicitly allowed agents, or `null` when the policy is unrestricted. */
	allowedAgents: readonly string[] | null;
	/** Text used in spawn rejection messages. */
	allowedErrorText: string;
	/** Backtick-quoted explicit agents for prompt descriptions. */
	allowedPromptText?: string;
}

/** Resolves spawn frontmatter into the default and prompt/error surfaces. */
export function resolveSpawnPolicy(parentSpawns: string | boolean | null | undefined): ResolvedSpawnPolicy {
	let normalized: string;
	if (parentSpawns === false) {
		normalized = "";
	} else if (parentSpawns === true || parentSpawns === null || parentSpawns === undefined) {
		normalized = "*";
	} else {
		normalized = parentSpawns.trim();
	}

	if (normalized === "*") {
		return {
			enabled: true,
			defaultAgent: DEFAULT_SPAWN_AGENT,
			allowedAgents: null,
			allowedErrorText: "*",
		};
	}

	const allowedAgents = normalized
		.split(",")
		.map(spawn => spawn.trim())
		.filter(Boolean);
	if (allowedAgents.length === 0) {
		return {
			enabled: false,
			defaultAgent: DEFAULT_SPAWN_AGENT,
			allowedAgents,
			allowedErrorText: "none (spawns disabled for this agent)",
		};
	}

	return {
		enabled: true,
		defaultAgent: allowedAgents[0] ?? DEFAULT_SPAWN_AGENT,
		allowedAgents,
		allowedErrorText: allowedAgents.join(","),
		allowedPromptText: allowedAgents.map(agent => `\`${agent}\``).join(", "),
	};
}

/** Why a session cannot use an agent kind under its depth, recursion, and spawn policy. */
export function spawnDenial(
	session: Pick<ToolSession, "settings" | "taskDepth" | "getSessionSpawns">,
	agent: string,
	blockedAgent = $env.PI_BLOCKED_AGENT,
): string | undefined {
	const depth = session.taskDepth ?? 0;
	const maxDepth = cfgTaskMaxRecursionDepth.get(session.settings);
	if (!canSpawnAtDepth(maxDepth, depth)) {
		return `Cannot spawn another agent at task depth ${depth}; maximum depth is ${maxDepth}.`;
	}
	if (blockedAgent && blockedAgent === agent) {
		return `Cannot spawn ${blockedAgent} agent from within itself (recursion prevention). Use a different agent type.`;
	}
	const policy = resolveSpawnPolicy(session.getSessionSpawns());
	if (!policy.enabled || (policy.allowedAgents !== null && !policy.allowedAgents.includes(agent))) {
		return `Cannot spawn '${agent}'. Allowed: ${policy.allowedErrorText}`;
	}
}

/**
 * Whether the `scout` agent is spawnable in a session: not disabled via
 * `task.disabledAgents`, and permitted by the session spawn policy.
 */
export function isScoutSpawnable(
	disabledAgents: readonly string[] | undefined,
	spawns: string | boolean | null | undefined,
): boolean {
	if (disabledAgents?.includes("scout")) return false;
	const policy = resolveSpawnPolicy(spawns);
	if (!policy.enabled) return false;
	return policy.allowedAgents === null || policy.allowedAgents.includes("scout");
}

/** Conservative root-wide ceiling on live descendants when no limit is injected. */
export const DEFAULT_ROOT_DESCENDANT_CAP = 32;
/** Conservative cap on spawns waiting for a descendant slot. */
export const DEFAULT_PENDING_SPAWN_CAP = 64;
/** One `tasks[]` batch never opens more than this many spawns. */
export const DEFAULT_TASK_BATCH_ITEM_CAP = 32;

/**
 * One admitted spawn's share of the root budget. Idempotent `release` so a
 * caller that unwinds twice cannot free another run's slot.
 */
export interface RootSpawnLease {
	readonly agentId: string;
	release(): void;
}

interface RootSpawnWaiter {
	readonly agentId: string;
	readonly parentAgentId: string | undefined;
	readonly signal: AbortSignal | undefined;
	readonly resolve: (lease: RootSpawnLease) => void;
	readonly reject: (error: unknown) => void;
	/** Installed only while queued, so an abort stops occupying a pending slot. */
	onAbort: (() => void) | undefined;
}

interface RootLeaseState {
	parentAgentId: string | undefined;
	/** True while the run is waiting for a child and must not count against the cap. */
	suspended: boolean;
}

/**
 * Root-wide admission budget for one spawn tree, distinct from the per-session
 * `task.maxConcurrency` semaphore.
 *
 * `task.maxConcurrency` bounds how many spawns *one session's tool instance*
 * admits; a tree of nested sessions each getting the same cap can still grow
 * without bound and exhaust memory. This budget lives above the session: one
 * instance per root agent, shared by every depth of that tree.
 *
 * A spawn that finds the descendant cap full waits as *pending* (also capped)
 * instead of being dropped. Before it waits, it may suspend an ancestor's
 * slot: a parent blocked inside a `task` call is not doing model work, so its
 * own slot is transferred to the child it is waiting for. That is the
 * "never hold a parent permit while waiting for children" rule — the lineage
 * resumes the parent's slot when capacity returns.
 */
export class RootSpawnBudget {
	readonly descendantLimit: number;
	readonly pendingLimit: number;
	readonly #leases = new Map<string, RootLeaseState>();
	readonly #waiters: RootSpawnWaiter[] = [];
	#pending = 0;

	constructor(descendantLimit = DEFAULT_ROOT_DESCENDANT_CAP, pendingLimit = DEFAULT_PENDING_SPAWN_CAP) {
		this.descendantLimit = Math.max(1, Math.trunc(descendantLimit));
		this.pendingLimit = Math.max(1, Math.trunc(pendingLimit));
	}

	/** Live (non-suspended) admissions. */
	get active(): number {
		let count = 0;
		for (const state of this.#leases.values()) if (!state.suspended) count++;
		return count;
	}

	/** Spawns queued for a slot. */
	get pending(): number {
		return this.#pending;
	}

	/** Suspended admissions, i.e. ancestors parked while their children run. */
	get suspended(): number {
		let count = 0;
		for (const state of this.#leases.values()) if (state.suspended) count++;
		return count;
	}

	/**
	 * Reserve one descendant slot. Rejects when the pending queue is already at
	 * its cap (backpressure, not an unbounded wait) or when `signal` aborts.
	 */
	async acquire(options: { agentId: string; parentAgentId?: string; signal?: AbortSignal }): Promise<RootSpawnLease> {
		const { agentId, parentAgentId, signal } = options;
		throwIfAborted(signal);
		const existing = this.#leases.get(agentId);
		if (existing && !existing.suspended) return this.#leaseFor(agentId);
		if (existing) existing.suspended = false;
		if (!existing && this.#hasCapacity()) {
			this.#leases.set(agentId, { parentAgentId, suspended: false });
			return this.#leaseFor(agentId);
		}
		// A waiting parent's slot is free capacity for the child it waits for.
		if (!existing && this.#suspendLineage(parentAgentId)) {
			this.#leases.set(agentId, { parentAgentId, suspended: false });
			return this.#leaseFor(agentId);
		}
		if (this.#pending >= this.pendingLimit) {
			throw new Error(
				`Subagent spawn budget exhausted for this spawn tree: ${this.#pending} spawns are already waiting ` +
					`(limit ${this.pendingLimit}) and ${this.active} descendants are live (limit ${this.descendantLimit}). ` +
					"Wait for running agents to settle before spawning more.",
			);
		}
		const { promise, resolve, reject } = Promise.withResolvers<RootSpawnLease>();
		const entry: RootSpawnWaiter = { agentId, parentAgentId, signal, resolve, reject, onAbort: undefined };
		if (signal) {
			entry.onAbort = () => {
				const index = this.#waiters.indexOf(entry);
				if (index >= 0) {
					this.#waiters.splice(index, 1);
					this.#pending--;
					reject(signal.reason ?? new Error("Subagent spawn budget acquisition aborted"));
					this.#admit();
				}
			};
			signal.addEventListener("abort", entry.onAbort, { once: true });
		}
		this.#waiters.push(entry);
		this.#pending++;
		// A concurrent release may have freed capacity between the check and the
		// push; admit ourselves rather than waiting for the next release.
		this.#admit();
		return promise;
	}

	#hasCapacity(): boolean {
		return this.active < this.descendantLimit;
	}

	/** Park the nearest live ancestor of `parentAgentId`, freeing its slot for a child. */
	#suspendLineage(parentAgentId: string | undefined): boolean {
		let current = parentAgentId;
		const seen = new Set<string>();
		while (current && !seen.has(current)) {
			seen.add(current);
			const state = this.#leases.get(current);
			if (!state) break;
			if (!state.suspended) {
				state.suspended = true;
				return true;
			}
			current = state.parentAgentId;
		}
		return false;
	}

	#leaseFor(agentId: string): RootSpawnLease {
		let released = false;
		return {
			agentId,
			release: () => {
				if (released) return;
				released = true;
				const state = this.#leases.get(agentId);
				if (!state) return;
				this.#leases.delete(agentId);
				this.#admit();
			},
		};
	}

	/** Resume suspended parents, then hand freed slots to waiters (and their lineages). */
	#admit(): void {
		for (const state of this.#leases.values()) {
			if (state.suspended && this.#hasCapacity()) state.suspended = false;
		}
		while (this.#waiters.length > 0) {
			const waiter = this.#waiters[0]!;
			const granted = this.#hasCapacity() || this.#suspendLineage(waiter.parentAgentId);
			if (!granted) break;
			this.#waiters.shift();
			this.#pending--;
			if (waiter.onAbort && waiter.signal) waiter.signal.removeEventListener("abort", waiter.onAbort);
			this.#leases.set(waiter.agentId, { parentAgentId: waiter.parentAgentId, suspended: false });
			waiter.resolve(this.#leaseFor(waiter.agentId));
		}
	}
}

const rootSpawnBudgets = new Map<string, RootSpawnBudget>();

/** The process's budget for one root agent's spawn tree. */
export function rootSpawnBudgetFor(rootAgentId: string): RootSpawnBudget {
	let budget = rootSpawnBudgets.get(rootAgentId);
	if (!budget) {
		budget = new RootSpawnBudget();
		rootSpawnBudgets.set(rootAgentId, budget);
	}
	return budget;
}

/** Test-only: drop every root budget so a test starts from an empty tree. */
export function resetRootSpawnBudgetsForTests(): void {
	rootSpawnBudgets.clear();
}

/**
 * The root of `session`'s spawn tree: walk the registry's parent chain up from
 * the caller. A caller whose ref is not registered yet (or a plain in-memory
 * session) is its own root, which still bounds its own spawns.
 */
export function resolveRootAgentId(session: Pick<ToolSession, "getAgentId">): string {
	const registry = AgentRegistry.global();
	let id = session.getAgentId?.() ?? MAIN_AGENT_ID;
	const seen = new Set<string>();
	while (!seen.has(id)) {
		seen.add(id);
		const parent = registry.get(id)?.parentId;
		if (!parent) break;
		id = parent;
	}
	return id;
}

/** Result of the per-batch write/apply safety check. */
export interface BatchWriteBarrier {
	/** Spawns that can mutate the checkout. */
	writerCount: number;
	/** Writers that run in their own isolated checkout. */
	isolatedWriterCount: number;
	/** Non-isolated writers sharing the parent checkout (serialized by writer leases). */
	sharedWriterCount: number;
	/**
	 * Multiple writers plus at least one isolated writer: auto-applying an
	 * isolated patch while siblings still run would race the shared checkout.
	 * These runs capture their changes and report artifacts instead.
	 */
	deferIsolatedApply: boolean;
}

/** Write-capable = anything the read-only policy cannot prove safe. */
export function isWriteCapableAgent(agent: AgentDefinition): boolean {
	return !isReadOnlyAgent(agent);
}

/**
 * Decide the batch-wide integration barrier. `isolated[i]` is the item's
 * effective isolation request. The barrier never changes a single-spawn call;
 * it only keeps a multi-writer batch from auto-integrating one child's
 * checkout into the parent while another child is still working in it.
 */
export function resolveBatchWriteBarrier(
	agents: readonly AgentDefinition[],
	isolated: readonly boolean[],
): BatchWriteBarrier {
	let writerCount = 0;
	let isolatedWriterCount = 0;
	for (let index = 0; index < agents.length; index++) {
		if (!isWriteCapableAgent(agents[index]!)) continue;
		writerCount++;
		if (isolated[index] === true) isolatedWriterCount++;
	}
	return {
		writerCount,
		isolatedWriterCount,
		sharedWriterCount: writerCount - isolatedWriterCount,
		deferIsolatedApply: writerCount > 1 && isolatedWriterCount > 0,
	};
}

/** Refusal for a batch larger than the root-wide item cap, or `undefined`. */
export function taskBatchLimitError(count: number): string | undefined {
	if (count <= DEFAULT_TASK_BATCH_ITEM_CAP) return undefined;
	return (
		`Task batch has ${count} items; one call may open at most ${DEFAULT_TASK_BATCH_ITEM_CAP}. ` +
		"Split the work into smaller batches."
	);
}

/** Parent chain of `agentId`, nearest first, from the process/proxy registry. */
export function agentAncestorIds(agentId: string | undefined): string[] {
	if (!agentId) return [];
	const registry = AgentRegistry.global();
	const chain: string[] = [];
	let current = registry.get(agentId)?.parentId;
	const seen = new Set<string>([agentId]);
	while (current && !seen.has(current) && chain.length < 64) {
		seen.add(current);
		chain.push(current);
		current = registry.get(current)?.parentId;
	}
	return chain;
}
