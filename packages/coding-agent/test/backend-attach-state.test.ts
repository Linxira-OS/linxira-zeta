/**
 * Attached TUI state hydration and resync contract.
 *
 * The local replica is not the owner: model/thinking/todos/modes/loop/queue
 * and the streaming flag come from the backend's `get_state`, and durable
 * entries arrive as sequenced `session_entry` frames. These tests drive a
 * fake backend through `BackendAttachLink` and assert the UI-facing replica
 * and context reflect the backend before `join` returns and after a resync.
 */
import { afterEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import type { AgentMessage } from "@linxiraos/pi-agent-core";
import { TempDir } from "@linxiraos/pi-utils";
import { BackendAttachLink } from "../src/backend/attach-link";
import type { BackendEvent } from "../src/backend/client";
import type { ResolvedBackendTarget } from "../src/backend/attach-intent";
import type { SessionEntry } from "../src/session/session-entries";
import { EventBus } from "../src/utils/event-bus";

type QueueSnapshot = { steering: string[]; followUp: string[]; liveSteered: number };
type StateSnapshot = Record<string, unknown> & { queuedMessages: QueueSnapshot };

interface Feed {
	push(event: BackendEvent): void;
	close(): void;
	fail(error: Error): void;
	next(): Promise<IteratorResult<BackendEvent>>;
	return(): Promise<IteratorResult<BackendEvent>>;
	throw(error?: unknown): Promise<IteratorResult<BackendEvent>>;
	[Symbol.asyncIterator](): Feed;
}

/** Controllable async iterator standing in for the gateway SSE stream. */
function makeFeed(): Feed {
	const queue: BackendEvent[] = [];
	const waiters: Array<(result: IteratorResult<BackendEvent>) => void> = [];
	let closed = false;
	let failure: Error | undefined;
	const feed: Feed = {
		push(event: BackendEvent): void {
			if (closed) return;
			const waiter = waiters.shift();
			if (waiter) waiter({ value: event, done: false });
			else queue.push(event);
		},
		close(): void {
			if (closed) return;
			closed = true;
			for (const waiter of waiters.splice(0)) waiter({ value: undefined, done: true });
		},
		fail(error: Error): void {
			failure = error;
			feed.close();
		},
		async next(): Promise<IteratorResult<BackendEvent>> {
			const queued = queue.shift();
			if (queued) return { value: queued, done: false };
			if (failure) throw failure;
			if (closed) return { value: undefined, done: true };
			const { promise, resolve } = Promise.withResolvers<IteratorResult<BackendEvent>>();
			waiters.push(resolve);
			const result = await promise;
			if (failure) throw failure;
			return result;
		},
		async return(): Promise<IteratorResult<BackendEvent>> {
			feed.close();
			return { value: undefined, done: true };
		},
		async throw(error?: unknown): Promise<IteratorResult<BackendEvent>> {
			feed.close();
			throw error;
		},
		[Symbol.asyncIterator]() {
			return feed;
		},
	};
	return feed;
}

const tempDirs: TempDir[] = [];

afterEach(() => {
	for (const dir of tempDirs.splice(0)) dir.removeSync();
});

function harness(
	options: {
		state?: StateSnapshot;
		messages?: AgentMessage[];
		subagentSnapshotGate?: Promise<void>;
		resolvedSessionId?: string;
		canonicalSessionId?: string;
		detailSessionId?: string;
	} = {},
) {
	const temp = TempDir.createSync("@pi-attach-state-");
	tempDirs.push(temp);
	const resolvedSessionId = options.resolvedSessionId ?? "backend-session";
	const canonicalSessionId = options.canonicalSessionId ?? "backend-session";
	const detailSessionId = options.detailSessionId ?? "backend-session";
	let cwd = temp.path();
	const appliedCwds: string[] = [];
	const messages: AgentMessage[] = [...(options.messages ?? [])];
	const ingested: SessionEntry[] = [];
	const switched: string[] = [];
	const statuses: string[] = [];
	const renderReplays: Array<{ clearTerminalHistory?: boolean } | undefined> = [];
	const changeWaiters: Array<() => void> = [];
	const replayWaiters: Array<() => void> = [];
	const conditionWaiters: Array<{ predicate: () => boolean; resolve: () => void }> = [];
	const statusWaiters: Array<{ match: RegExp; resolve: () => void }> = [];
	let model: unknown;
	let thinkingLevel: unknown;
	const restoredThinkingLevels: unknown[] = [];
	const warnings: string[] = [];
	let localListener: ((event: { type: string }) => void) | undefined;
	let setModelCalls = 0;
	let modelReloads = 0;
	let staleModel: { provider: string; id: string } | undefined;
	let staleModelLoaded = false;
	let todos: unknown;
	let todoSyncs = 0;
	let loopStatus: unknown;
	let autoCompaction = true;
	let autoRetry = true;
	let compactionCount = 0;
	let appliedUsage: unknown;
	let displayCalls = 0;

	function changed(): void {
		for (const resolve of changeWaiters.splice(0)) resolve();
		for (const [index, waiter] of [...conditionWaiters.entries()].reverse()) {
			if (!waiter.predicate()) continue;
			conditionWaiters.splice(index, 1);
			waiter.resolve();
		}
	}
	function waitFor(predicate: () => boolean): Promise<void> {
		if (predicate()) return Promise.resolve();
		const { promise, resolve } = Promise.withResolvers<void>();
		conditionWaiters.push({ predicate, resolve });
		return promise;
	}
	function nextChange(): Promise<void> {
		const { promise, resolve } = Promise.withResolvers<void>();
		changeWaiters.push(resolve);
		return promise;
	}
	function nextReplay(): Promise<void> {
		const { promise, resolve } = Promise.withResolvers<void>();
		replayWaiters.push(resolve);
		return promise;
	}
	function waitForStatus(match: RegExp): Promise<void> {
		const { promise, resolve } = Promise.withResolvers<void>();
		statusWaiters.push({ match, resolve });
		return promise;
	}
	function showStatus(message: string): void {
		statuses.push(message);
		const index = statusWaiters.findIndex(waiter => waiter.match.test(message));
		if (index >= 0) statusWaiters.splice(index, 1)[0]!.resolve();
	}

	const state = {
		value: (options.state ?? {
			model: { provider: "test", modelId: "model-1" },
			thinkingLevel: "high",
			isStreaming: true,
			todos: [{ id: "1", status: "in_progress", content: "hydrate" }],
			queuedMessages: { steering: ["live"], followUp: ["after"], liveSteered: 1 },
			modes: {
				plan: { enabled: true, planFilePath: "/tmp/plan.md" },
				goal: { enabled: false },
				vibe: { enabled: false },
				team: { enabled: false },
			},
			guidedGoalInterview: false,
			loop: { enabled: true, paused: false, prompt: "loop" },
			autoCompactionEnabled: false,
			autoRetryEnabled: false,
			compactionCount: 2,
		}) as StateSnapshot,
	};
	const detail = {
		value: {
			sessionId: detailSessionId,
			info: { id: "backend-session", cwd: temp.path(), name: "Backend session" },
			context: {
				messages: [...(options.messages ?? [])],
				entryIds: (options.messages ?? []).map((_message, index) => `entry-${index + 1}`),
				model: { provider: "test", modelId: "model-1" },
				thinkingLevel: "high",
				compactionCount: 2,
			},
		},
	};

	const session = {
		agent: {
			state: { model: undefined as unknown, thinkingLevel: undefined as unknown },
			setModel: (value: unknown) => {
				model = value;
				session.agent.state.model = value;
			},
			setThinkingLevel: (value: unknown) => {
				thinkingLevel = value;
				session.agent.state.thinkingLevel = value;
			},
			replaceMessages: (next: AgentMessage[]) => {
				messages.splice(0, messages.length, ...next);
				changed();
			},
		},
		get messages(): AgentMessage[] {
			return messages;
		},
		restoreThinkingLevel: (value: unknown) => {
			restoredThinkingLevels.push(value);
			thinkingLevel = value;
			session.agent.state.thinkingLevel = value;
			changed();
		},
		get autoCompactionEnabled() {
			return autoCompaction;
		},
		setAutoCompactionEnabled: (enabled: boolean) => {
			autoCompaction = enabled;
		},
		get autoRetryEnabled() {
			return autoRetry;
		},
		setAutoRetryEnabled: (enabled: boolean) => {
			autoRetry = enabled;
		},
		modelRegistry: {
			find: (provider: string, modelId: string) => {
				if (staleModel && provider === staleModel.provider && modelId === staleModel.id && !staleModelLoaded) {
					return undefined;
				}
				return { provider, id: modelId };
			},
			reloadModelsConfigIfChanged: async () => {
				modelReloads += 1;
				if (staleModel) staleModelLoaded = true;
				return true;
			},
		},
		get model() {
			return session.agent.state.model;
		},
		subscribe: (listener: (event: { type: string }) => void) => {
			localListener = listener;
			return () => {
				localListener = undefined;
			};
		},
		getPlanModeState: () => undefined,
		getGoalModeState: () => undefined,
		getVibeModeState: () => undefined,
		getTeamModeState: () => undefined,
		setTodoPhases: (phases: unknown) => {
			todos = phases;
			changed();
		},
		syncTodoPhasesFromBranch: () => {
			todoSyncs++;
			todos = [{ id: "from-branch", status: "completed", content: "synced" }];
			changed();
		},
		switchSession: async (replicaPath: string) => {
			switched.push(replicaPath);
			// The real session reloads the replica it just switched to; parse the
			// file the link wrote so assertions see the authoritative snapshot.
			const lines = (await fs.readFile(replicaPath, "utf8")).split("\n").filter(Boolean).slice(1);
			const next = lines
				.map(line => JSON.parse(line) as SessionEntry)
				.flatMap(entry => (entry.type === "message" ? [entry.message as AgentMessage] : []));
			messages.splice(0, messages.length, ...next);
			changed();
			return true;
		},
	};

	const ctx = {
		session,
		sessionManager: {
			getCwd: () => cwd,
			setCwdWithoutRelocation: (next: string) => {
				cwd = next;
				changed();
			},
			getSessionName: () => "Local replica",
			getCompactionCount: () => compactionCount,
			setCompactionCountOverride: (count: number | undefined) => {
				compactionCount = count ?? compactionCount;
			},
			applyUsageStatistics: (stats: unknown) => {
				appliedUsage = stats;
			},
			ingestReplicatedEntry: (entry: SessionEntry) => ingested.push(entry),
		},
		statusLine: {
			refresh: () => changed(),
			setTeamMode: () => {},
		},
		eventBus: new EventBus(),
		subagentEventBus: new EventBus(),
		applyCwdChange: async (next: string) => {
			cwd = next;
			appliedCwds.push(next);
			changed();
			return true;
		},
		reloadTodos: async () => changed(),
		showStatus,
		showWarning: (message: string) => warnings.push(message),
		showError: () => {},
		clearTransientSessionUi: () => {},
		resetObserverRegistry: () => {},
		renderInitialMessages: async (opts?: { clearTerminalHistory?: boolean }) => {
			renderReplays.push(opts);
			for (const resolve of replayWaiters.splice(0)) resolve();
			changed();
		},
		updatePendingMessagesDisplay: () => {
			displayCalls += 1;
			changed();
		},
		setGuidedGoalInterviewActive: () => {},
		setBackendLoopStatus: (value: unknown) => {
			loopStatus = value;
		},
		syncRunningSubagentBadge: () => {},
		updateEditorBorderColor: () => {},
		planModeEnabled: false,
		planModePlanFilePath: undefined as string | undefined,
		goalModeEnabled: false,
		goalModePaused: false,
		vibeModeEnabled: false,
		teamModeEnabled: false,
		backendQueue: undefined as QueueSnapshot | undefined,
		optimisticUserMessageSignature: undefined,
		eventController: { dispatchSessionEvent: async () => {} },
	};

	let backendIdentity = {
		app: "zeta",
		version: "0.0.0-test",
		pid: 1,
		startedAt: new Date().toISOString(),
	};

	const target = {
		backend: {
			baseUrl: "http://127.0.0.1:1",
			identity: {
				...backendIdentity,
				webUrl: "http://127.0.0.1:1",
				gatewayUrl: "http://127.0.0.1:1",
			},
		},
		newSession: false,
		explicit: true,
	} as unknown as ResolvedBackendTarget;

	const link = new BackendAttachLink(ctx as never, target, { replicaDir: temp.path() });
	// The link owns a real client; replacing its transport methods is the test
	// seam for the gateway HTTP/SSE surface (no local server needed).
	const client = link.client as unknown as Record<string, unknown>;
	client.serverIdentity = async () => backendIdentity;
	const feeds: Feed[] = [];
	let stateRequests = 0;
	client.resolveSession = async () => ({ sessionId: resolvedSessionId });
	client.events = (_sessionId: string, opts?: { signal?: AbortSignal }) => {
		const feed = makeFeed();
		feed.push({ type: "connected", sessionId: canonicalSessionId });
		opts?.signal?.addEventListener("abort", () => feed.close(), { once: true });
		feeds.push(feed);
		return feed as unknown as AsyncGenerator<BackendEvent>;
	};
	client.subagentEvents = (_sessionId: string, opts?: { signal?: AbortSignal }) => {
		const feed = makeFeed();
		const publishSnapshot = () => {
			feed.push({ type: "subagent_snapshot", subagents: [] });
		};
		if (options.subagentSnapshotGate) void options.subagentSnapshotGate.then(publishSnapshot);
		else publishSnapshot();
		opts?.signal?.addEventListener("abort", () => feed.close(), { once: true });
		return feed as unknown as AsyncGenerator<BackendEvent>;
	};
	client.getSession = async () => detail.value;
	client.send = async (_sessionId: string, command: { type: string }) => {
		if (command.type === "get_state") {
			stateRequests += 1;
			return state.value;
		}
		if (command.type === "set_model") {
			setModelCalls += 1;
			throw new Error("Model not found");
		}
		throw new Error(`unexpected backend command: ${command.type}`);
	};

	return {
		link,
		ctx,
		state,
		detail,
		messages,
		ingested,
		switched,
		statuses,
		renderReplays,
		feeds,
		nextChange,
		nextReplay,
		waitFor,
		waitForStatus,
		get model() {
			return model;
		},
		get thinkingLevel() {
			return thinkingLevel;
		},
		get restoredThinkingLevels() {
			return restoredThinkingLevels;
		},
		get todos() {
			return todos;
		},
		get todoSyncs() {
			return todoSyncs;
		},
		get loopStatus() {
			return loopStatus;
		},
		get autoCompaction() {
			return autoCompaction;
		},
		get autoRetry() {
			return autoRetry;
		},
		get compactionCount() {
			return compactionCount;
		},
		get appliedUsage() {
			return appliedUsage;
		},
		get displayCalls() {
			return displayCalls;
		},
		get stateRequests() {
			return stateRequests;
		},
		get setModelCalls() {
			return setModelCalls;
		},
		get warnings() {
			return warnings;
		},
		get cwd() {
			return cwd;
		},
		get appliedCwds() {
			return appliedCwds;
		},
		get modelReloads() {
			return modelReloads;
		},
		stageModel(provider: string, id: string) {
			staleModel = { provider, id };
			staleModelLoaded = false;
		},
		setBackendIdentity(next: typeof backendIdentity) {
			backendIdentity = next;
		},
		emitLocal(event: { type: string }) {
			localListener?.(event);
		},
	};
}

function userMessage(text: string, timestamp = Date.now()): AgentMessage {
	return { role: "user", content: text, timestamp };
}

describe("backend attach state", () => {
	it("hydrates model, thinking, streaming, todos, queue, modes and loop before join returns", async () => {
		const h = harness({ messages: [userMessage("hello")] });

		await h.link.join();

		expect(h.model).toEqual({ provider: "test", id: "model-1" });
		expect(h.thinkingLevel).toBe("high");
		expect(h.restoredThinkingLevels).toContain("high");
		expect(h.link.streaming).toBe(true);
		expect(h.todos).toEqual([{ id: "1", status: "in_progress", content: "hydrate" }]);
		expect(h.link.queuedMessages).toEqual({ steering: ["live"], followUp: ["after"], liveSteered: 1 });
		expect(h.ctx.backendQueue).toEqual({ steering: ["live"], followUp: ["after"], liveSteered: 1 });
		expect(h.ctx.planModeEnabled).toBe(true);
		expect(h.ctx.goalModeEnabled).toBe(false);
		expect(h.loopStatus).toMatchObject({ state: "running" });
		expect(h.autoCompaction).toBe(false);
		expect(h.autoRetry).toBe(false);
		expect(h.displayCalls).toBeGreaterThan(0);
		expect(h.stateRequests).toBe(1);
		expect(h.compactionCount).toBe(2);

		await h.link.detach();
	});

	it("applies cumulative backend usage and compaction count before state hydration", async () => {
		const h = harness();
		const usage = {
			input: 30,
			output: 15,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 45,
			orchestrationInput: 0,
			orchestrationOutput: 0,
			orchestrationCacheRead: 0,
			premiumRequests: 0,
			cost: 16,
			subagentCost: 0,
			aiuNano: 0,
			aiuUnknownCalls: 0,
		};
		(h.detail.value as Record<string, unknown>).usageStatistics = usage;
		(h.detail.value as Record<string, unknown>).usageBase = { ...usage, cost: 0 };
		await h.link.join();

		expect(h.appliedUsage).toEqual(usage);
		expect(h.compactionCount).toBe(2);
		await h.link.detach();
	});

	it("forwards promote and abort-and-deliver queue commands over HTTP", async () => {
		const h = harness();
		const commands: Array<{ type?: unknown; message?: unknown }> = [];
		const client = h.link.client as unknown as {
			send: (id: string, command: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>;
		};
		const original = client.send.bind(client);
		client.send = async (id, command, signal) => {
			commands.push(command);
			if (command.type === "promote_queued_message") return { promoted: true };
			if (command.type === "abort_and_deliver_queue") return { aborted: true };
			return original(id, command, signal);
		};
		await h.link.join();

		expect(await h.link.promoteQueuedMessage("later")).toBe(true);
		expect(await h.link.abortAndDeliverQueue()).toBe(true);
		expect(commands).toContainEqual({ type: "promote_queued_message", message: "later" });
		expect(commands).toContainEqual({ type: "abort_and_deliver_queue" });
		await h.link.detach();
	});

	it("consumes the pushed liveSteered count instead of retaining the stale one", async () => {
		const h = harness();
		await h.link.join();
		const feed = h.feeds.at(-1)!;

		let waiting = h.nextChange();
		feed.push({ type: "queue_update", steering: ["taken"], followUp: [], liveSteered: 0 });
		await waiting;
		expect(h.link.queuedMessages).toEqual({ steering: ["taken"], followUp: [], liveSteered: 0 });

		waiting = h.nextChange();
		feed.push({ type: "queue_update", steering: ["next"], followUp: ["later"], liveSteered: 1 });
		await waiting;
		expect(h.link.queuedMessages).toEqual({ steering: ["next"], followUp: ["later"], liveSteered: 1 });

		// A pre-v2 frame without the field falls back to the last snapshot.
		waiting = h.nextChange();
		feed.push({ type: "queue_update", steering: ["legacy"], followUp: [] });
		await waiting;
		expect(h.link.queuedMessages).toEqual({ steering: ["legacy"], followUp: [], liveSteered: 1 });

		await h.link.detach();
	});

	it("ingests durable entries once, in order", async () => {
		const h = harness();
		await h.link.join();
		const feed = h.feeds.at(-1)!;

		const first = {
			type: "message",
			id: "entry-1",
			parentId: null,
			timestamp: "2026-01-01T00:00:00.000Z",
			message: userMessage("first", 1767225600000),
		};
		const second = {
			type: "message",
			id: "entry-2",
			parentId: "entry-1",
			timestamp: "2026-01-01T00:00:01.000Z",
			message: userMessage("second", 1767225601000),
		};
		const third = {
			type: "message",
			id: "entry-3",
			parentId: "entry-2",
			timestamp: "2026-01-01T00:00:02.000Z",
			message: userMessage("third", 1767225602000),
		};

		let waiting = h.nextChange();
		feed.push({ type: "session_entry", seq: 1, entry: first });
		await waiting;

		// A repeated id (reconnect replay) is skipped while the following entry
		// still appends in backend order.
		waiting = h.nextChange();
		feed.push({ type: "session_entry", seq: 1, entry: first });
		feed.push({ type: "session_entry", seq: 2, entry: second });
		await waiting;

		waiting = h.nextChange();
		feed.push({ type: "session_entry", seq: 1, entry: first });
		feed.push({ type: "session_entry", seq: 2, entry: second });
		feed.push({ type: "session_entry", seq: 3, entry: third });
		await waiting;

		expect(
			h.messages.map(message =>
				"content" in message && typeof message.content === "string" ? message.content : "",
			),
		).toEqual(["first", "second", "third"]);
		expect(h.ingested.map(entry => entry.id)).toEqual(["entry-1", "entry-2", "entry-3"]);

		await h.link.detach();
	});

	it("waits for the initial subagent roster snapshot before join returns", async () => {
		const gate = Promise.withResolvers<void>();
		const h = harness({ subagentSnapshotGate: gate.promise });
		const joined = h.link.join().then(() => true);
		expect(await Promise.race([joined, Bun.sleep(30).then(() => false)])).toBe(false);
		gate.resolve();
		await h.link.join();
		expect(h.link.attached).toBe(true);
		await h.link.detach();
	});

	it("re-reads the todo tracker when a replicated todo entry arrives", async () => {
		const h = harness();
		await h.link.join();
		const feed = h.feeds.at(-1)!;
		const before = h.todoSyncs;
		const todoEntry = {
			type: "message",
			id: "todo-entry",
			parentId: null,
			timestamp: "2026-01-01T00:00:03.000Z",
			message: {
				role: "toolResult",
				toolCallId: "todo-call",
				toolName: "todo",
				content: [{ type: "text", text: "updated" }],
				isError: false,
				timestamp: 1767225603000,
			},
		};
		const waiting = h.nextChange();
		feed.push({ type: "session_entry", seq: 1, entry: todoEntry as never });
		await waiting;
		expect(h.todoSyncs).toBeGreaterThan(before);
		expect(h.todos).toEqual([{ id: "from-branch", status: "completed", content: "synced" }]);
		await h.link.detach();
	});

	it("rebuilds from a fresh snapshot on resync instead of showing the stale replica", async () => {
		const h = harness({ messages: [userMessage("before")] });
		await h.link.join();
		const feed = h.feeds.at(-1)!;

		// The backend advanced while this client's replay buffer was discarded.
		const after = [userMessage("before"), userMessage("missed one"), userMessage("missed two")];
		h.detail.value = {
			...h.detail.value,
			context: {
				...h.detail.value.context,
				messages: after,
				entryIds: ["entry-1", "entry-2", "entry-3"],
			},
		};

		// The rebuilt transcript is replayed before the resync handler returns.
		const replayed = h.nextReplay();
		feed.push({ type: "resync", sessionId: "backend-session" });
		await replayed;

		expect(h.switched).toHaveLength(2);
		expect(
			h.messages.map(message =>
				"content" in message && typeof message.content === "string" ? message.content : "",
			),
		).toEqual(["before", "missed one", "missed two"]);
		// The replay path is forbidden from presenting the old transcript as live.
		expect(h.renderReplays.some(options => options?.clearTerminalHistory === true)).toBe(true);
		expect(h.link.attached).toBe(true);

		await h.link.detach();
	});

	it("runs another refresh when a state_changed lands while one is in flight", async () => {
		const h = harness();
		await h.link.join();
		const feed = h.feeds.at(-1)!;
		const client = h.link.client as unknown as {
			send: (sessionId: string, command: { type: string }) => Promise<unknown>;
		};
		const firstStarted = Promise.withResolvers<void>();
		const gate = Promise.withResolvers<unknown>();
		let refreshCalls = 0;
		client.send = async (_sessionId, command) => {
			if (command.type !== "get_state") throw new Error(`unexpected backend command: ${command.type}`);
			refreshCalls += 1;
			if (refreshCalls === 1) {
				firstStarted.resolve();
				return await gate.promise;
			}
			return h.state.value;
		};

		feed.push({ type: "state_changed", stateVersion: 1 });
		await firstStarted.promise;

		// The second change arrives before the first snapshot resolves. A
		// coalescing-only refresh would keep the first (already stale) result.
		h.state.value = {
			...h.state.value,
			queuedMessages: { steering: ["B"], followUp: [], liveSteered: 0 },
		};
		const sentinel = h.nextChange();
		const sawB = h.waitFor(() => h.link.queuedMessages?.steering[0] === "B");
		feed.push({ type: "state_changed", stateVersion: 2 });
		feed.push({ type: "queue_update", steering: ["sentinel"], followUp: [], liveSteered: 0 });
		await sentinel;

		gate.resolve({
			...h.state.value,
			queuedMessages: { steering: ["A"], followUp: [], liveSteered: 0 },
		});
		await sawB;

		expect(refreshCalls).toBe(2);
		expect(h.link.queuedMessages).toEqual({ steering: ["B"], followUp: [], liveSteered: 0 });

		await h.link.detach();
	});

	it("refreshes derived state before announcing a reconnected backend", async () => {
		const h = harness();
		await h.link.join();
		const initialRequests = h.stateRequests;

		// While offline the backend ran a turn to completion; the snapshot now
		// says idle with an empty queue.
		h.state.value = {
			...h.state.value,
			isStreaming: false,
			todos: [],
			queuedMessages: { steering: [], followUp: [], liveSteered: 0 },
		};
		const feedsBefore = h.feeds.length;
		const reconnected = h.waitForStatus(/Backend reconnected\./);
		h.feeds.at(-1)!.fail(new Error("stream dropped"));
		await reconnected;

		expect(h.feeds).toHaveLength(feedsBefore + 1);
		expect(h.stateRequests).toBeGreaterThan(initialRequests);
		expect(h.link.streaming).toBe(false);
		expect(h.link.queuedMessages).toEqual({ steering: [], followUp: [], liveSteered: 0 });
		expect(h.statuses.indexOf("Backend connection lost; reconnecting…")).toBeLessThan(
			h.statuses.indexOf("Backend reconnected."),
		);

		await h.link.detach();
	});

	it("full-resyncs and clears history when the serving process was replaced", async () => {
		const h = harness();
		await h.link.join();
		const replaysBefore = h.renderReplays.length;
		h.setBackendIdentity({
			app: "zeta",
			pid: 2,
			version: "0.0.0-next",
			startedAt: new Date(Date.now() + 1_000).toISOString(),
		});
		const replaced = h.waitForStatus(/Backend replaced \(v0\.0\.0-next\); view refreshed\./);

		h.feeds.at(-1)!.fail(new Error("handoff replaced the serving process"));
		await replaced;

		expect(h.renderReplays.length).toBeGreaterThan(replaysBefore);
		expect(h.renderReplays.at(-1)).toEqual({ clearTerminalHistory: true });
		expect(h.statuses.some(status => status.includes("Backend replaced"))).toBe(true);

		await h.link.detach();
	});

	it("reloads models.yml before hydrating a backend model on join", async () => {
		const h = harness();
		h.stageModel("join-provider", "join-model");
		h.detail.value.context.model = { provider: "join-provider", modelId: "join-model" };
		h.state.value = { ...h.state.value, model: { provider: "join-provider", modelId: "join-model" } };

		await h.link.join();

		expect(h.model).toMatchObject({ provider: "join-provider", id: "join-model" });
		expect(h.modelReloads).toBe(1);
		await h.link.detach();
	});

	it("reloads models.yml before applying a model the backend added after attach", async () => {
		const h = harness();
		await h.link.join();
		h.stageModel("new-provider", "new-model");
		h.state.value = {
			...h.state.value,
			model: { provider: "new-provider", modelId: "new-model" },
		};

		h.feeds.at(-1)!.push({ type: "state_changed", stateVersion: 2 });
		await h.waitFor(() => (h.model as { provider?: string } | undefined)?.provider === "new-provider");

		expect(h.model).toMatchObject({ provider: "new-provider", id: "new-model" });
		expect(h.modelReloads).toBe(1);
		await h.link.detach();
	});

	it("a rejected model switch refreshes authority once and does not loop", async () => {
		const h = harness();
		await h.link.join();
		const before = h.stateRequests;
		h.ctx.session.agent.state.model = { provider: "bad", id: "bad" };

		h.emitLocal({ type: "model_changed" });
		await h.waitFor(() => h.warnings.length > 0);
		await h.waitFor(() => h.stateRequests > before);

		expect(h.setModelCalls).toBe(1);
		expect(h.stateRequests).toBe(before + 1);
		expect(h.ctx.session.agent.state.model).toMatchObject({ provider: "test", id: "model-1" });

		await h.link.detach();
	});
});

describe("backend attach compaction marker", () => {
	it("advances the count when a live compaction entry arrives", async () => {
		const h = harness();
		await h.link.join();
		expect(h.compactionCount).toBe(2);
		h.feeds.at(-1)!.push({
			type: "session_entry",
			seq: 1,
			entry: {
				type: "compaction",
				id: "compaction-live",
				parentId: null,
				timestamp: "2026-12-12T00:00:00.000Z",
				summary: "live",
				firstKeptEntryId: "entry-1",
				tokensBefore: 10,
			},
		});
		await h.waitFor(() => h.compactionCount === 3);
		expect(h.compactionCount).toBe(3);
		await h.link.detach();
	});
	it("converges an alias id to the gateway canonical id from the connected frame", async () => {
		const h = harness({
			resolvedSessionId: "alias-session",
			canonicalSessionId: "canonical-session",
			detailSessionId: "canonical-session",
		});
		await h.link.join();

		expect(h.link.sessionId).toBe("canonical-session");
		expect(h.statuses).toContain("Attached to backend session canonical-session");
		await h.link.detach();
	});

	it("applies a backend cwd_changed push without echoing change_cwd back", async () => {
		const h = harness();
		await h.link.join();
		const target = TempDir.createSync("@pi-attach-cwd-");
		tempDirs.push(target);
		const feed = h.feeds.at(-1)!;

		const statusWait = h.waitForStatus(/Backend session moved to/);
		feed.push({ type: "cwd_changed", cwd: target.path(), sessionId: "backend-session" });
		await h.waitFor(() => h.appliedCwds.includes(target.path()));
		await statusWait;

		expect(h.cwd).toBe(target.path());
		expect(h.appliedCwds).toEqual([target.path()]);
		expect(h.statuses.some(status => status.includes("Backend session moved to"))).toBe(true);
		await h.link.detach();
	});
});
