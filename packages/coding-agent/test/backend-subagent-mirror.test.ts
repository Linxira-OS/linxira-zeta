import { describe, expect, test } from "bun:test";
import { applySubagentFrame, lifecycleFromRow, lifecycleStatus, mirrorSubagents } from "../src/backend/subagent-mirror";
import { createAgentHubRuntime } from "../src/modes/agent-hub-runtime";
import { AgentRegistry } from "../src/registry/agent-registry";
import { EventBus } from "../src/utils/event-bus";
import { TASK_SUBAGENT_LIFECYCLE_CHANNEL, TASK_SUBAGENT_PROGRESS_CHANNEL } from "../src/task/session-observer-registry";
import type { ObservableSession } from "../src/task/session-observer-registry";
import { subagentEntries } from "../src/ui/dock/subagents";

function row(status: "running" | "idle" | "parked" | "aborted") {
	return {
		id: "Worker",
		status,
		agent: "task",
		index: 0,
		detached: true,
	};
}

describe("backend subagent mirror", () => {
	test("reports idle and parked agents without counting them as running", () => {
		expect(lifecycleFromRow(row("running"))).toMatchObject({ status: "started", activity: "running" });
		expect(lifecycleFromRow(row("idle"))).toMatchObject({ status: "started", activity: "idle" });
		expect(lifecycleFromRow(row("parked"))).toMatchObject({ status: "started", activity: "parked" });
		expect(lifecycleFromRow(row("aborted"))).not.toHaveProperty("activity");
	});

	test("the running HUD omits idle and parked workers", () => {
		const sessions: ObservableSession[] = [
			{ id: "running", kind: "subagent", label: "running", status: "active", activity: "running", lastUpdate: 1 },
			{ id: "idle", kind: "subagent", label: "idle", status: "active", activity: "idle", lastUpdate: 1 },
			{ id: "parked", kind: "subagent", label: "parked", status: "active", activity: "parked", lastUpdate: 1 },
		];
		expect(subagentEntries(sessions).map(entry => [entry.id, entry.activity])).toEqual([["running", "running"]]);
	});
});

describe("backend subagent mirror lifecycle", () => {
	test("an aborted roster stream releases its refs instead of leaving stale running rows", async () => {
		const registry = new AgentRegistry();
		const abort = new AbortController();
		const client = {
			async *subagentEvents() {
				yield {
					type: "subagent_snapshot",
					subagents: [
						{
							id: "Worker",
							status: "running",
							agent: "task",
							index: 0,
							detached: true,
							parentId: "main",
							sessionFile: "/root/Worker.jsonl",
							progress: {},
						},
					],
				};
				await new Promise<void>(resolve => abort.signal.addEventListener("abort", () => resolve(), { once: true }));
			},
		};
		const task = mirrorSubagents({
			client: client as never,
			sessionId: "root",
			signal: abort.signal,
			registry,
		});
		await Bun.sleep(0);
		expect(registry.get("Worker")?.status).toBe("running");
		abort.abort();
		await task;
		expect(registry.get("Worker")).toBeUndefined();
	});
});

describe("backend subagent terminal status", () => {
	test("a terminal task status wins over parked/idle", () => {
		expect(lifecycleStatus({ status: "parked", taskStatus: "completed" })).toBe("completed");
		expect(lifecycleStatus({ status: "parked", persisted: true })).toBe("completed");
		expect(lifecycleStatus({ status: "idle", persisted: true })).toBe("completed");
		expect(lifecycleStatus({ status: "parked" })).toBe("started");
		expect(lifecycleStatus({ status: "idle", taskStatus: "failed" })).toBe("failed");
		expect(lifecycleStatus({ status: "parked", taskStatus: "aborted" })).toBe("aborted");
	});

	test("a snapshot registers the row for the Agent Hub and retires it on removal", () => {
		const bus = new EventBus();
		const registry = new AgentRegistry();
		registry.register({ id: "main", displayName: "main", kind: "main", session: null, sessionFile: "/root.jsonl" });
		const known = new Map<string, ReturnType<typeof row>>();
		applySubagentFrame(
			{
				type: "subagent_snapshot",
				subagents: [
					{
						id: "Worker",
						status: "running",
						agent: "task",
						index: 0,
						detached: true,
						parentId: "main",
						sessionFile: "/root/Worker.jsonl",
						progress: {},
					},
				],
			},
			bus,
			bus,
			known,
			registry,
		);
		expect(registry.get("Worker")).toMatchObject({
			kind: "sub",
			status: "running",
			parentId: "main",
			sessionFile: "/root/Worker.jsonl",
		});

		applySubagentFrame(
			{ type: "subagent_status", subagent: { id: "Worker", status: "idle", taskStatus: "completed" } },
			bus,
			bus,
			known,
			registry,
		);
		expect(registry.get("Worker")?.status).toBe("idle");
		expect(
			subagentEntries([{ id: "Worker", kind: "subagent", label: "", status: "completed", lastUpdate: 0 }]),
		).toEqual([]);

		applySubagentFrame({ type: "subagent_removed", id: "Worker" }, bus, bus, known, registry);
		expect(registry.get("Worker")).toBeUndefined();
	});

	test("the Agent Hub scopes a mirrored row by the canonical root or its observer", () => {
		const root = "/sessions/root.jsonl";
		const registry = new AgentRegistry();
		registry.register({
			id: "Worker",
			displayName: "Worker",
			kind: "sub",
			session: null,
			sessionFile: "/sessions/root/Worker.jsonl",
		});
		const runtime = createAgentHubRuntime({ registry, sessionFile: root });
		expect(runtime.inSession?.(registry.get("Worker")!)).toBe(true);

		// Remote backends have no local transcript under the root; the mirrored
		// observer session still scopes the row to this hub.
		const foreign = new AgentRegistry();
		foreign.register({
			id: "Foreign",
			displayName: "Foreign",
			kind: "sub",
			session: null,
			sessionFile: "/remote/Foreign.jsonl",
		});
		const observers = {
			getSession: (id: string) => (id === "Foreign" ? ({ id, kind: "subagent" } as never) : undefined),
		};
		const remoteRuntime = createAgentHubRuntime({
			registry: foreign,
			sessionFile: root,
			observers: observers as never,
		});
		expect(remoteRuntime.inSession?.(foreign.get("Foreign")!)).toBe(true);
	});

	test("a terminal stamp keeps a row finished through the later idle status frame", () => {
		const bus = new EventBus();
		const lifecycles: { status?: string }[] = [];
		bus.on(TASK_SUBAGENT_LIFECYCLE_CHANNEL, event => lifecycles.push(event as { status?: string }));
		const known = new Map<string, { id: string; status: "running" }>();
		applySubagentFrame(
			{
				type: "subagent_snapshot",
				subagents: [{ id: "Worker", status: "running", agent: "task", index: 0, detached: true, progress: {} }],
			},
			bus,
			bus,
			known,
			new AgentRegistry(),
		);
		applySubagentFrame(
			{
				type: "subagent_status",
				subagent: { id: "Worker", status: "idle", lifecycle: { terminalAt: 123 } },
			},
			bus,
			bus,
			known,
			new AgentRegistry(),
		);
		expect(lifecycles.at(-1)?.status).toBe("completed");
		expect(lifecycleStatus({ status: "idle", lifecycle: { terminalAt: 123 } })).toBe("completed");
	});

	test("a snapshot retires a previously live row and emits no progress for it", () => {
		const bus = new EventBus();
		const lifecycles: unknown[] = [];
		const progresses: unknown[] = [];
		bus.on(TASK_SUBAGENT_LIFECYCLE_CHANNEL, event => lifecycles.push(event));
		bus.on(TASK_SUBAGENT_PROGRESS_CHANNEL, event => progresses.push(event));
		const known = new Map([["Worker", { id: "Worker", status: "running" as const }]]);
		applySubagentFrame(
			{
				type: "subagent_snapshot",
				subagents: [
					{
						id: "Worker",
						status: "parked",
						taskStatus: "completed",
						agent: "task",
						index: 0,
						detached: true,
						progress: {},
					},
				],
			},
			bus,
			undefined,
			known,
		);
		expect(lifecycles).toHaveLength(1);
		expect(lifecycles[0]).toMatchObject({ id: "Worker", status: "completed" });
		expect(progresses).toHaveLength(0);
	});
});
