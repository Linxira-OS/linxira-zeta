/**
 * The Agent Hub used to re-read every running agent's transcript on every
 * 100 ms registry heartbeat. A fan-out of N streaming agents therefore issued
 * N transcript probes per tick; at 128 agents that is 128 stats/reads every
 * 100 ms, and a slow read could overlap the next generation. The scheduler
 * budgets one probe per agent per window and never overlaps an agent's reads,
 * while the activity index keys the actual read on size/mtime.
 */
import { describe, expect, it } from "bun:test";
import { AgentTranscriptSyncScheduler } from "../src/activity";
import { hubTranscriptSyncTargets } from "../src/ui/overlays/pickers/agent-hub";

describe("AgentTranscriptSyncScheduler", () => {
	it("budgets one sync per agent per window across a 128-agent fan-out", async () => {
		let clock = 0;
		const attempts = new Map<string, number[]>();
		const scheduler = new AgentTranscriptSyncScheduler(
			(agentId: string) => {
				const times = attempts.get(agentId) ?? [];
				times.push(clock);
				attempts.set(agentId, times);
				return Promise.resolve();
			},
			{ minIntervalMs: 2_000, now: () => clock },
		);
		const targets = Array.from({ length: 128 }, (_, index) => ({
			id: `Agent${index}`,
			sessionFile: `/tmp/agent-${index}.jsonl`,
		}));

		// One hub refresh every 100 ms for ten seconds.
		for (let tick = 0; tick < 100; tick++) {
			clock = tick * 100;
			await Promise.all(scheduler.request(targets));
		}

		expect(attempts.size).toBe(128);
		for (const [agentId, times] of attempts) {
			expect(times, `${agentId} sync times`).toEqual([0, 2_000, 4_000, 6_000, 8_000]);
		}
	});

	it("never starts a second sync for an agent whose previous read is still running", async () => {
		let clock = 0;
		const gate = Promise.withResolvers<void>();
		const started: string[] = [];
		const scheduler = new AgentTranscriptSyncScheduler(
			async (agentId: string) => {
				started.push(agentId);
				await gate.promise;
			},
			{ minIntervalMs: 0, now: () => clock },
		);

		const first = scheduler.request([{ id: "A", sessionFile: "/tmp/a.jsonl" }]);
		await Promise.resolve();
		clock = 10_000;
		expect(scheduler.request([{ id: "A", sessionFile: "/tmp/a.jsonl" }])).toEqual([]);
		expect(started).toEqual(["A"]);
		expect(scheduler.inFlight).toBe(1);

		gate.resolve();
		await Promise.all(first);
		expect(scheduler.inFlight).toBe(0);

		const next = scheduler.request([{ id: "A", sessionFile: "/tmp/a.jsonl" }]);
		expect(next).toHaveLength(1);
		await Promise.all(next);
		expect(started).toEqual(["A", "A"]);
	});

	it("throttles per agent instead of globally", async () => {
		let clock = 0;
		const times = new Map<string, number[]>();
		const scheduler = new AgentTranscriptSyncScheduler(
			(agentId: string) => {
				const seen = times.get(agentId) ?? [];
				seen.push(clock);
				times.set(agentId, seen);
				return Promise.resolve();
			},
			{ minIntervalMs: 1_000, now: () => clock },
		);
		const targets = [
			{ id: "A", sessionFile: "/tmp/a.jsonl" },
			{ id: "B", sessionFile: "/tmp/b.jsonl" },
		];

		await Promise.all(scheduler.request(targets));
		clock = 500;
		expect(scheduler.request(targets)).toEqual([]);
		clock = 1_000;
		await Promise.all(scheduler.request([targets[0]!]));
		clock = 1_500;
		await Promise.all(scheduler.request([targets[1]!]));

		expect(times.get("A")).toEqual([0, 1_000]);
		expect(times.get("B")).toEqual([0, 1_500]);
	});
});

describe("hub transcript sync targets", () => {
	const refs = [{ id: "A" }, { id: "B" }, { id: "C" }];

	it("reads only the selected roster row", () => {
		expect(hubTranscriptSyncTargets("agents", refs, refs[1])).toEqual([refs[1]]);
		expect(hubTranscriptSyncTargets("agents", refs, undefined)).toEqual([]);
	});

	it("reads every scoped agent on the activity tab", () => {
		expect(hubTranscriptSyncTargets("activity", refs, refs[0])).toEqual(refs);
	});
});
