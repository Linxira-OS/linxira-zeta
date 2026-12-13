import { describe, expect, it } from "bun:test";
import { migrateBackends, type BackendTargetInfo } from "../src/backend/control";
import type { ServeIdentity } from "../src/server/web-gateway/identity";

function target(pid: number, version: string, own = false): BackendTargetInfo {
	const identity: ServeIdentity = {
		app: "zeta",
		version,
		pid,
		startedAt: "2026-12-12T00:00:00.000Z",
		webUrl: `http://127.0.0.1:${pid}`,
		gatewayUrl: `http://127.0.0.1:${pid}`,
	};
	return { identity, baseUrl: identity.gatewayUrl!, own };
}

describe("backend migration", () => {
	it("skips current and isolated hosts without touching them", async () => {
		const calls: string[] = [];
		const results = await migrateBackends({
			cwd: "/work",
			targets: [target(1, "1.5.28"), target(2, "1.5.27", true)],
			version: "1.5.28",
			handoff: (async () => {
				calls.push("handoff");
				return { status: "ok", message: "unexpected" };
			}) as never,
			restart: (async () => {
				calls.push("restart");
				return { status: "ok", message: "unexpected" };
			}) as never,
			workState: (async () => null) as never,
		});
		expect(results.map(entry => entry.result.status)).toEqual(["current", "skipped"]);
		expect(calls).toEqual([]);
	});

	it("hands off a healthy old host and falls back to a non-forced restart only when idle", async () => {
		const calls: Array<{ op: string; pid: number; force?: boolean }> = [];
		const results = await migrateBackends({
			cwd: "/work",
			targets: [target(10, "1.5.27"), target(20, "1.5.27")],
			version: "1.5.28",
			handoff: (async (entry: BackendTargetInfo) => {
				calls.push({ op: "handoff", pid: entry.identity.pid });
				if (entry.identity.pid === 10) return { status: "ok", message: "handed off" };
				return {
					status: "busy",
					reasons: ["session running"],
					workState: { idle: false, reasons: [], liveSessions: 1 },
				};
			}) as never,
			restart: (async (entry: BackendTargetInfo, options: { force?: boolean }) => {
				calls.push({ op: "restart", pid: entry.identity.pid, force: options.force });
				return { status: "ok", message: "restarted" };
			}) as never,
			workState: (async () => ({ idle: true, reasons: [], liveSessions: 0 })) as never,
		});
		expect(results.map(entry => entry.result.status)).toEqual(["ok", "busy"]);
		expect(calls).toEqual([
			{ op: "handoff", pid: 10 },
			{ op: "handoff", pid: 20 },
		]);
	});

	it("restarts an old host whose handoff route failed only after a second idle check", async () => {
		const restarts: Array<{ pid: number; force?: boolean }> = [];
		const results = await migrateBackends({
			cwd: "/work",
			targets: [target(30, "1.5.27")],
			version: "1.5.28",
			handoff: (async () => ({ status: "failed", message: "route missing" })) as never,
			restart: (async (entry: BackendTargetInfo, options: { force?: boolean }) => {
				restarts.push({ pid: entry.identity.pid, force: options.force });
				return { status: "ok", message: "restarted" };
			}) as never,
			workState: (async () => ({ idle: true, reasons: [], liveSessions: 0 })) as never,
		});
		expect(results[0]?.result.status).toBe("ok");
		expect(restarts).toEqual([{ pid: 30, force: false }]);
	});

	it("retries a busy host for the bounded --wait window", async () => {
		let attempts = 0;
		let clock = 0;
		const results = await migrateBackends({
			cwd: "/work",
			targets: [target(50, "1.5.27")],
			version: "1.5.28",
			timeoutMs: 10_000,
			retryDelayMs: 1_000,
			now: () => clock,
			sleep: async (ms: number) => {
				clock += ms;
			},
			handoff: (async () => {
				attempts += 1;
				if (attempts < 3) {
					return {
						status: "busy",
						reasons: ["session running"],
						workState: { idle: false, reasons: [], liveSessions: 1 },
					};
				}
				return { status: "ok", message: "handed off" };
			}) as never,
			restart: (async () => ({ status: "ok", message: "unexpected" })) as never,
			workState: (async () => ({ idle: false, reasons: [], liveSessions: 1 })) as never,
		});
		expect(attempts).toBe(3);
		expect(results[0]?.result.status).toBe("ok");
	});

	it("never restarts a host whose work state is unknown", async () => {
		let restarted = false;
		const results = await migrateBackends({
			cwd: "/work",
			targets: [target(40, "1.5.27")],
			version: "1.5.28",
			handoff: (async () => ({ status: "failed", message: "route missing" })) as never,
			restart: (async () => {
				restarted = true;
				return { status: "ok", message: "unexpected" };
			}) as never,
			workState: (async () => null) as never,
		});
		expect(results[0]?.result.status).toBe("failed");
		expect(restarted).toBe(false);
	});
});
