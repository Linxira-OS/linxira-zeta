/**
 * Contract: `vibe_send` and `vibe_kill` accept a `sessions` batch as well as a
 * single `session`; each target runs the same per-target path concurrently,
 * settles independently, and is reported in the tool receipt. Batch-only
 * fields (`outputSchema`, `handoffTo`) stay single-target. `vibe_broadcast`
 * accepts a `sessions` subset and never widens it to a room fallback.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { AsyncJobManager } from "../../src/async/job-manager";
import { AgentRegistry } from "../../src/registry/agent-registry";
import type { ToolSession } from "../../src/tools";
import { ToolError } from "../../src/tools/tool-errors";
import { VibeBroadcastTool, VibeKillTool, VibeSendTool } from "../../src/tools/vibe";
import { VibeSessionRegistry } from "../../src/vibe/runtime";

const OWNER = "batch-owner";
const PARENT = "batch-parent";

let manager: AsyncJobManager;
let parent: ToolSession;

const textOf = (result: { content: Array<{ type: string; text?: string }> }): string =>
	result.content.map(part => part.text ?? "").join("\n");

beforeEach(() => {
	VibeSessionRegistry.resetGlobalForTests();
	AgentRegistry.resetGlobalForTests();
	manager = new AsyncJobManager({});
	parent = {
		getAgentId: () => OWNER,
		getSessionId: () => PARENT,
		getSessionFile: () => null,
		getArtifactsDir: () => null,
		asyncJobManager: manager,
	} as unknown as ToolSession;
});

afterEach(async () => {
	vi.restoreAllMocks();
	await manager.dispose({ timeoutMs: 100 });
	VibeSessionRegistry.resetGlobalForTests();
	AgentRegistry.resetGlobalForTests();
});

function register(id: string, state: "idle" | "running" | "dead" = "idle"): void {
	VibeSessionRegistry.global().registerRecordForTests({ id, ownerId: OWNER, parentSessionId: PARENT, state });
}

describe("vibe_send batch", () => {
	it("reports steered, queued, and failed targets in one receipt", async () => {
		register("Steer");
		register("Queue");
		register("Dead", "dead");
		const registry = VibeSessionRegistry.global();
		const send = vi.spyOn(registry, "send").mockImplementation(async (_session, args) => {
			if (args.session === "Steer") return { id: "Steer", mode: "steered" };
			if (args.session === "Queue") return { id: "Queue", mode: "queued" };
			throw new ToolError(`Vibe session "${args.session}" is dead. Spawn a new one with vibe_spawn.`);
		});

		const result = await new VibeSendTool(parent).execute("call", {
			sessions: ["Steer", "Queue", "Dead"],
			message: "new constraint",
		});
		const text = textOf(result);

		expect(send).toHaveBeenCalledTimes(3);
		expect(send.mock.calls.map(call => call[1])).toEqual([
			{ session: "Steer", message: "new constraint" },
			{ session: "Queue", message: "new constraint" },
			{ session: "Dead", message: "new constraint" },
		]);
		expect(result.details?.sendBatch?.delivered).toEqual([
			{ id: "Steer", mode: "steered" },
			{ id: "Queue", mode: "queued" },
		]);
		expect(result.details?.sendBatch?.failed.map(failure => failure.id)).toEqual(["Dead"]);
		expect(result.details?.send).toBeUndefined();
		expect(text).toContain("Sent to 2/3 workers: 1 steered, 1 queued, 1 failed");
		expect(text).toContain("- `Steer`: steered");
		expect(text).toContain("- `Queue`: queued");
		expect(text).toContain('- `Dead`: failed — Vibe session "Dead" is dead.');
	});

	it("reports a started turn with its job id per target", async () => {
		register("TurnA");
		const registry = VibeSessionRegistry.global();
		vi.spyOn(registry, "send").mockImplementation(async (_session, args) => ({
			id: args.session,
			mode: "turn",
			jobId: `${args.session}-job`,
		}));

		const result = await new VibeSendTool(parent).execute("call", { sessions: ["TurnA"], message: "go" });

		expect(result.details?.sendBatch?.delivered).toEqual([{ id: "TurnA", mode: "turn", jobId: "TurnA-job" }]);
		expect(textOf(result)).toContain("Sent to 1/1 workers: 1 turn.");
		expect(textOf(result)).toContain("- `TurnA`: new turn (job `TurnA-job`)");
	});

	it("rejects outputSchema, schemaMode, and handoffTo in batch mode", async () => {
		register("One");
		const send = vi.spyOn(VibeSessionRegistry.global(), "send");
		const tool = new VibeSendTool(parent);
		const schema = { type: "object", properties: { verdict: { type: "string" } } };

		await expect(tool.execute("call", { sessions: ["One"], message: "go", outputSchema: schema })).rejects.toThrow(
			/outputSchema\/schemaMode apply to one new turn/,
		);
		await expect(
			tool.execute("call", { sessions: ["One"], message: "go", outputSchema: schema, schemaMode: "strict" }),
		).rejects.toThrow(/outputSchema\/schemaMode apply to one new turn/);
		await expect(tool.execute("call", { sessions: ["One"], message: "go", handoffTo: "Verifier" })).rejects.toThrow(
			/handoffTo names one verifier for one turn/,
		);
		expect(send).not.toHaveBeenCalled();
	});

	it("requires exactly one of session or sessions", async () => {
		register("One");
		const tool = new VibeSendTool(parent);

		await expect(tool.execute("call", { session: "One", sessions: ["One"], message: "go" })).rejects.toThrow(
			/vibe_send takes either session \(one worker\) or sessions \(many\), not both/,
		);
		await expect(tool.execute("call", { sessions: [], message: "go" })).rejects.toThrow(
			/vibe_send sessions must name at least one worker/,
		);
		await expect(tool.execute("call", { message: "go" })).rejects.toThrow(
			/vibe_send requires session \(one worker\) or sessions \(many\)/,
		);
	});

	it("keeps the single-target receipt unchanged", async () => {
		register("Solo");
		const registry = VibeSessionRegistry.global();
		vi.spyOn(registry, "send").mockImplementation(async (_session, args) => ({
			id: args.session,
			mode: "turn",
			jobId: "Solo-job",
		}));

		const result = await new VibeSendTool(parent).execute("call", { session: "Solo", message: "go" });

		expect(result.details?.send).toEqual({ id: "Solo", mode: "turn", jobId: "Solo-job" });
		expect(result.details?.sendBatch).toBeUndefined();
		expect(textOf(result)).toBe(
			"Started a new turn on `Solo` (job `Solo-job`). Its result will be delivered when the turn finishes.",
		);
	});

	it("fans the real per-target path out across steered, queued, and dead workers", async () => {
		const steer = vi.fn(async () => {});
		const idleSteer = vi.fn(async () => {});
		VibeSessionRegistry.global().registerRecordForTests({
			id: "Streaming",
			ownerId: OWNER,
			parentSessionId: PARENT,
			state: "running",
			jobId: "Streaming-job",
		});
		VibeSessionRegistry.global().registerRecordForTests({
			id: "Queueing",
			ownerId: OWNER,
			parentSessionId: PARENT,
			state: "running",
			jobId: "Queueing-job",
		});
		register("Gone", "dead");
		AgentRegistry.global().register({
			id: "Streaming",
			displayName: "Streaming",
			kind: "sub",
			parentId: OWNER,
			status: "running",
			session: { isStreaming: true, steer, getGoalModeState: () => undefined } as never,
		});
		AgentRegistry.global().register({
			id: "Queueing",
			displayName: "Queueing",
			kind: "sub",
			parentId: OWNER,
			status: "running",
			session: { isStreaming: false, steer: idleSteer, getGoalModeState: () => undefined } as never,
		});

		const result = await new VibeSendTool(parent).execute("call", {
			sessions: ["Streaming", "Queueing", "Gone"],
			message: "hold the shared constraint",
		});

		expect(steer).toHaveBeenCalledWith("hold the shared constraint", undefined, { attribution: "agent" });
		expect(idleSteer).not.toHaveBeenCalled();
		expect(result.details?.sendBatch?.delivered).toEqual([
			{ id: "Streaming", mode: "steered" },
			{ id: "Queueing", mode: "queued" },
		]);
		expect(result.details?.sendBatch?.failed.map(failure => failure.id)).toEqual(["Gone"]);
		expect(textOf(result)).toContain("Sent to 2/3 workers: 1 steered, 1 queued, 1 failed");
	});
});

describe("vibe_kill batch", () => {
	it("kills each target and reports per-target outcomes", async () => {
		register("Alpha");
		register("Beta");
		register("Gamma");
		const registry = VibeSessionRegistry.global();
		const kill = vi.spyOn(registry, "kill").mockImplementation(async (_session, id) => {
			if (id === "Gamma")
				throw new ToolError(`Unknown vibe session "${id}". No sessions — spawn one with vibe_spawn.`);
			return { id, cancelledTurn: id === "Beta" };
		});

		const result = await new VibeKillTool(parent).execute("call", { sessions: ["Alpha", "Beta", "Gamma"] });
		const text = textOf(result);

		expect(kill).toHaveBeenCalledTimes(3);
		expect(result.details?.killBatch?.killed).toEqual([
			{ id: "Alpha", cancelledTurn: false },
			{ id: "Beta", cancelledTurn: true },
		]);
		expect(result.details?.killBatch?.failed.map(failure => failure.id)).toEqual(["Gamma"]);
		expect(result.details?.killed).toBeUndefined();
		expect(text).toContain("Killed 2/3 sessions");
		expect(text).toContain("- `Alpha`: killed — transcript at history://Alpha");
		expect(text).toContain("- `Beta`: killed (in-flight turn cancelled) — transcript at history://Beta");
		expect(text).toContain('- `Gamma`: failed — Unknown vibe session "Gamma".');
	});

	it("keeps the single-target receipt unchanged", async () => {
		register("Solo");
		const registry = VibeSessionRegistry.global();
		vi.spyOn(registry, "kill").mockImplementation(async (_session, id) => ({ id, cancelledTurn: true }));

		const result = await new VibeKillTool(parent).execute("call", { session: "Solo" });

		expect(result.details?.killed).toEqual({ id: "Solo", cancelledTurn: true });
		expect(result.details?.killBatch).toBeUndefined();
		expect(textOf(result)).toBe(
			"Killed session `Solo`. Its in-flight turn was cancelled. Transcript remains at history://Solo.",
		);
	});

	it("requires exactly one of session or sessions", async () => {
		register("Solo");
		const tool = new VibeKillTool(parent);

		await expect(tool.execute("call", { session: "Solo", sessions: ["Solo"] })).rejects.toThrow(
			/vibe_kill takes either session \(one worker\) or sessions \(many\), not both/,
		);
		await expect(tool.execute("call", {})).rejects.toThrow(
			/vibe_kill requires session \(one worker\) or sessions \(many\)/,
		);
	});

	it("terminates the named live workers through the real kill path", async () => {
		register("First");
		register("Second");
		register("Bystander");
		const registry = VibeSessionRegistry.global();

		const result = await new VibeKillTool(parent).execute("call", {
			sessions: ["First", "Second", "Missing"],
		});
		const text = textOf(result);

		expect(result.details?.killBatch?.killed.map(item => item.id)).toEqual(["First", "Second"]);
		expect(result.details?.killBatch?.failed.map(item => item.id)).toEqual(["Missing"]);
		expect(
			registry
				.screens(parent)
				.map(screen => `${screen.id}:${screen.state}`)
				.sort(),
		).toEqual(["Bystander:idle", "First:dead", "Second:dead"]);
		expect(text).toContain("Killed 2/3 sessions");
		expect(text).toContain('- `Missing`: failed — Unknown vibe session "Missing"');
	});
});

describe("vibe_broadcast subset", () => {
	it("targets only the named sessions", async () => {
		register("Picked");
		register("Skipped");
		const registry = VibeSessionRegistry.global();
		const send = vi.spyOn(registry, "send").mockImplementation(async (_session, args) => ({
			id: args.session,
			mode: "queued",
		}));

		const result = await new VibeBroadcastTool(parent).execute("call", {
			message: "shared constraint",
			sessions: ["Picked"],
		});

		expect(send).toHaveBeenCalledTimes(1);
		expect(send.mock.calls[0]?.[1]).toEqual({ session: "Picked", message: "shared constraint" });
		expect(result.details?.broadcast?.delivered.map(item => item.id)).toEqual(["Picked"]);
		expect(textOf(result)).toContain("Broadcast delivered to 1 worker(s): Picked (queued).");
	});

	it("reports an unknown named id without falling back to the room", async () => {
		register("Known");
		const registry = VibeSessionRegistry.global();
		vi.spyOn(registry, "send").mockImplementation(async (_session, args) => ({
			id: args.session,
			mode: "turn",
			jobId: `${args.session}-job`,
		}));

		const result = await new VibeBroadcastTool(parent).execute("call", {
			message: "shared constraint",
			sessions: ["Known", "Missing"],
		});

		expect(result.details?.broadcast?.delivered.map(item => item.id)).toEqual(["Known"]);
		expect(result.details?.broadcast?.failed.map(item => item.id)).toEqual(["Missing"]);
		expect(result.details?.broadcast?.roomEventSeq).toBeUndefined();
		expect(textOf(result)).toContain('- `Missing`: failed — Unknown vibe session "Missing".');
	});

	it("still reaches every live worker when sessions is omitted", async () => {
		register("WorkerA");
		register("WorkerB");
		const registry = VibeSessionRegistry.global();
		const send = vi.spyOn(registry, "send").mockImplementation(async (_session, args) => ({
			id: args.session,
			mode: "turn",
			jobId: `${args.session}-job`,
		}));

		const result = await new VibeBroadcastTool(parent).execute("call", { message: "everyone" });

		expect(send).toHaveBeenCalledTimes(2);
		expect(result.details?.broadcast?.delivered.map(item => item.id)).toEqual(["WorkerA", "WorkerB"]);
	});
});
