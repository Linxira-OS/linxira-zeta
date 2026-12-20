import { describe, expect, it, vi } from "bun:test";
import { TempDir } from "@linxiraos/pi-utils/temp";
import {
	resolveDaemonPaths,
	stopDaemon,
	writeDaemonState,
	type BackendDrainState,
	type DaemonState,
} from "../src/commands/daemon";
import { waitForBackendIdle, type BackendWorkState } from "../src/server/idle-state";

function state(idle: boolean, reasons: string[] = []): BackendWorkState {
	return { idle, reasons, liveSessions: 1, busySessions: idle ? 0 : 1, clients: 1 };
}

describe("backend handoff drain", () => {
	it("waits for the active turn to finish instead of killing it", async () => {
		const states = [state(false, ["session s1 is running"]), state(false, ["session s1 is running"]), state(true)];
		let clock = 0;
		const result = await waitForBackendIdle({
			timeoutMs: 10_000,
			now: () => clock,
			sleep: async ms => {
				clock += ms;
			},
			state: () => states.shift() ?? state(true),
		});
		expect(result).toEqual({ idle: true });
	});

	it("returns the last blockers when the drain window expires", async () => {
		let clock = 0;
		const result = await waitForBackendIdle({
			timeoutMs: 500,
			now: () => clock,
			sleep: async ms => {
				clock += ms;
			},
			state: () => state(false, ["subagent a1 is running"]),
		});
		expect(result.idle).toBe(false);
		if (!result.idle) {
			expect(result.reasons[0]).toBe("subagent a1 is running");
			expect(result.reasons.at(-1)).toContain("handoff drain timed out");
		}
	});
});

function daemonState(overrides: Partial<DaemonState> = {}): DaemonState {
	return {
		version: 1,
		instanceId: "instance-drain",
		pid: 4242,
		startedAt: "2026-12-20T00:00:00.000Z",
		cwd: "/tmp/project",
		webPort: 43141,
		statsPort: 43147,
		gatewayPort: 43143,
		webUrl: "http://127.0.0.1:43141",
		statsUrl: "http://127.0.0.1:43147",
		gatewayUrl: "http://127.0.0.1:43143",
		logPath: "/tmp/daemon.log",
		cliVersion: "1.5.34",
		...overrides,
	};
}

function testRuntime(pid = 4242) {
	const clock = { now: 0 };
	const killed: string[] = [];
	const alive = { value: true };
	const runtime = {
		platform: "linux" as const,
		installForm: "npm" as const,
		autostartSetting: false,
		readRegistry: () => null,
		now: () => clock.now,
		sleep: async (ms: number) => {
			clock.now += ms;
		},
		isAlive: (candidate: number) => candidate === pid && alive.value,
		kill: (candidate: number, signal: "SIGTERM" | "SIGKILL") => {
			killed.push(`${candidate}:${signal}`);
			if (candidate === pid) alive.value = false;
		},
	};
	return { runtime, clock, killed, alive };
}

describe("daemon drain (backend off)", () => {
	it("waits on full work state for waiting dialogs and queued input before stopping", async () => {
		using dir = TempDir.createSync("@zeta-daemon-drain-");
		const paths = resolveDaemonPaths({ root: dir.join("run") });
		await writeDaemonState(paths.state, daemonState());
		const { runtime, clock, killed } = testRuntime();
		const waits: string[][] = [];
		const states: BackendDrainState[] = [
			{ idle: false, reasons: ["session s1 is waiting on 1 approval(s)"] },
			{ idle: false, reasons: ["session s1 has queued input"] },
			{ idle: true, reasons: [] },
		];
		const result = await stopDaemon({
			paths,
			drain: true,
			fetchWorkState: async () => states.shift() ?? { idle: true, reasons: [] },
			onDrainWait: reasons => waits.push([...reasons]),
			runtime,
		});
		expect(result.action).toBe("stopped");
		expect(waits).toEqual([["session s1 is waiting on 1 approval(s)"], ["session s1 has queued input"]]);
		expect(killed).toEqual(["4242:SIGTERM"]);
		expect(clock.now).toBe(2_000);
	});

	it("probes /api/server/work-state by default instead of runningSessionIds", async () => {
		using dir = TempDir.createSync("@zeta-daemon-drain-");
		const paths = resolveDaemonPaths({ root: dir.join("run") });
		await writeDaemonState(paths.state, daemonState());
		const { runtime, killed } = testRuntime();
		const requests: string[] = [];
		const responses: BackendWorkState[] = [
			{
				idle: false,
				reasons: ["session s1 is waiting on 1 approval(s)"],
				liveSessions: 1,
				busySessions: 1,
				clients: 1,
			},
			{ idle: true, reasons: [], liveSessions: 1, busySessions: 0, clients: 1 },
		];
		const fetchStub = Object.assign(
			async (input: string | URL | Request) => {
				requests.push(String(input));
				return Response.json(responses.shift() ?? { idle: true, reasons: [] });
			},
			{ preconnect: globalThis.fetch.preconnect },
		);
		const spy = vi.spyOn(globalThis, "fetch").mockImplementation(fetchStub as unknown as typeof fetch);
		try {
			const result = await stopDaemon({ paths, drain: true, runtime });
			expect(result.action).toBe("stopped");
		} finally {
			spy.mockRestore();
		}
		expect(requests).toEqual([
			"http://127.0.0.1:43143/api/server/work-state",
			"http://127.0.0.1:43143/api/server/work-state",
		]);
		expect(killed).toEqual(["4242:SIGTERM"]);
	});

	it("times out with the active work reasons without killing the backend", async () => {
		using dir = TempDir.createSync("@zeta-daemon-drain-");
		const paths = resolveDaemonPaths({ root: dir.join("run") });
		await writeDaemonState(paths.state, daemonState());
		const { runtime, killed, alive } = testRuntime();
		let probes = 0;
		const result = await stopDaemon({
			paths,
			drain: true,
			drainTimeoutSeconds: 1,
			fetchWorkState: async () => {
				probes++;
				return { idle: false, reasons: ["session s1 has an admitted submission"] };
			},
			runtime,
		});
		expect(result.action).toBe("failed");
		expect(result.exitCode).toBe(1);
		expect(result.message).toContain("timed out waiting for");
		expect(result.message).toContain("admitted submission");
		expect(probes).toBe(2);
		expect(killed).toEqual([]);
		expect(alive.value).toBe(true);
	});

	it("stops an idle backend without waiting", async () => {
		using dir = TempDir.createSync("@zeta-daemon-drain-");
		const paths = resolveDaemonPaths({ root: dir.join("run") });
		await writeDaemonState(paths.state, daemonState());
		const { runtime, clock, killed } = testRuntime();
		const waits: string[][] = [];
		const result = await stopDaemon({
			paths,
			drain: true,
			fetchWorkState: async () => ({ idle: true, reasons: [] }),
			onDrainWait: reasons => waits.push([...reasons]),
			runtime,
		});
		expect(result.action).toBe("stopped");
		expect(waits).toEqual([]);
		expect(clock.now).toBe(0);
		expect(killed).toEqual(["4242:SIGTERM"]);
	});
});
