import { describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { __statsSyncInternalsForTests } from "@linxiraos/pi-stats/aggregator";
import { installStatsTestIsolation } from "./helpers/temp-agent";

/**
 * A worker that loads but never answers used to hang `syncAllSessions` before
 * its first progress event: the sync lock stayed held for the life of the
 * process (phase `syncing`, `total: 0`, `lastSyncedAt: null`) and every page
 * silently served stale rows. The dispatcher must terminate it and reject so
 * the live sync reports an error and retries instead of freezing.
 */
const isolation = installStatsTestIsolation("@pi-stats-worker-timeout-");

describe("stats sync worker timeout", () => {
	it("terminates a worker that never answers and rejects with a visible error", async () => {
		const temp = isolation.current();
		if (!temp) throw new Error("stats tests require an isolated temp dir");
		const script = path.join(temp.path(), "silent-worker.js");
		await fs.writeFile(script, "self.onmessage = () => {};");
		const worker = new Worker(script);
		let terminated = false;
		const terminate = worker.terminate.bind(worker);
		worker.terminate = async () => {
			terminated = true;
			return terminate();
		};
		const handle = { worker, busy: false, resolve: null, reject: null };

		const started = Date.now();
		await expect(
			__statsSyncInternalsForTests.dispatch(
				handle,
				{ kind: "parse", sessionFile: "missing.jsonl", fromOffset: 0 },
				100,
			),
		).rejects.toThrow(/did not answer within 100ms/);
		expect(Date.now() - started).toBeLessThan(5_000);
		expect(terminated).toBe(true);
		expect(handle.busy).toBe(false);
		expect(handle.resolve).toBeNull();
	});
});
