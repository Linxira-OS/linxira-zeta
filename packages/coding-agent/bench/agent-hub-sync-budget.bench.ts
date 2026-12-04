/**
 * Benchmark: Agent Hub transcript sync budget.
 *
 * A hub refresh lands every 100 ms while agents stream. The naive path probes
 * every agent on every refresh; the scheduler probes each agent once per
 * window and never overlaps its reads. Reports probe counts and scheduler
 * overhead at fan-out sizes that actually saturate a TUI.
 *
 * Run: bun packages/coding-agent/bench/agent-hub-sync-budget.bench.ts
 */
import { AgentTranscriptSyncScheduler } from "../src/activity";

const REFRESH_MS = 100;
const WINDOW_MS = 2_000;
const REFRESHES = 300; // 30 s at the hub's change cadence.

async function run(agents: number): Promise<void> {
	const targets = Array.from({ length: agents }, (_, index) => ({
		id: `Agent${index}`,
		sessionFile: `/tmp/agent-${index}.jsonl`,
	}));
	let clock = 0;
	let probes = 0;
	const scheduler = new AgentTranscriptSyncScheduler(
		async () => {
			probes += 1;
		},
		{ minIntervalMs: WINDOW_MS, now: () => clock },
	);
	const startedAt = Bun.nanoseconds();
	for (let tick = 0; tick < REFRESHES; tick++) {
		clock = tick * REFRESH_MS;
		await Promise.all(scheduler.request(targets));
	}
	const cpuMs = (Bun.nanoseconds() - startedAt) / 1e6;
	const naiveProbes = agents * REFRESHES;
	console.log(
		`${agents} agents x ${REFRESHES} refreshes: naive=${naiveProbes} probes, budgeted=${probes} probes ` +
			`(${(naiveProbes / probes).toFixed(1)}x fewer), scheduler=${cpuMs.toFixed(1)}ms`,
	);
}

await run(128);
await run(512);
