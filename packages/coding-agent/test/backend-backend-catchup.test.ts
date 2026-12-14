import { describe, expect, it } from "bun:test";
import { migrateIdleBackendsOnce } from "../src/backend/backend-catchup";
import type { BackendTargetInfo } from "../src/backend/control";

function target(pid: number, version: string, own = false): BackendTargetInfo {
	return {
		identity: { app: "zeta", version, pid, startedAt: new Date(pid).toISOString() },
		baseUrl: `http://127.0.0.1:${pid}`,
		own,
	};
}

describe("backend catch-up", () => {
	it("migrates only stale default hosts that are idle", async () => {
		const oldBusy = target(10, "1.5.27");
		const oldIdle = target(11, "1.5.27");
		const current = target(12, "1.5.29");
		const own = target(13, "1.5.27", true);
		const work = new Map([
			[oldBusy.identity.pid, { idle: false, reasons: ["turn"], liveSessions: 1, busySessions: 1 }],
			[oldIdle.identity.pid, { idle: true, reasons: [], liveSessions: 0, busySessions: 0 }],
		]);
		const migrated: BackendTargetInfo[][] = [];
		let migrateOptions: { waitForIdle?: boolean; allowRestart?: boolean } | undefined;
		const idle = await migrateIdleBackendsOnce({
			cwd: "/work",
			version: "1.5.29",
			discover: async () => [oldBusy, oldIdle, current, own],
			workState: async entry => work.get(entry.identity.pid) ?? null,
			migrate: async options => {
				migrated.push([...(options.targets ?? [])]);
				migrateOptions = options;
				return [];
			},
		});
		expect(idle.map(entry => entry.identity.pid)).toEqual([11]);
		expect(migrated).toHaveLength(1);
		expect(migrated[0]?.map(entry => entry.identity.pid)).toEqual([11]);
		expect(migrateOptions?.waitForIdle).toBe(false);
		expect(migrateOptions?.allowRestart).toBe(false);
	});

	it("does nothing when every default host is current", async () => {
		const migrated: unknown[] = [];
		const idle = await migrateIdleBackendsOnce({
			cwd: "/work",
			version: "1.5.29",
			discover: async () => [target(20, "1.5.29")],
			workState: async () => null,
			migrate: async () => {
				migrated.push(true);
				return [];
			},
		});
		expect(idle).toEqual([]);
		expect(migrated).toEqual([]);
	});
});
