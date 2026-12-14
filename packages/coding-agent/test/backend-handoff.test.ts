import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { VERSION } from "@linxiraos/pi-utils";
import { handoffCommandFor, requestBackendHandoff } from "../src/backend/handoff";
import { registerServeHandoffHandler, requestServeHandoff } from "../src/server/serve-control";
import { runHandoffSwap } from "../src/server/serve-handoff";
import { handoffBackend, restartBackend, type BackendTargetInfo } from "../src/backend/control";
import { readBackendAudit } from "../src/backend/audit";
import type { ServeIdentity } from "../src/server/web-gateway/identity";

const tempDirs: string[] = [];
const originalAudit = process.env.ZETA_BACKEND_AUDIT_FILE;

function tempDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

beforeEach(() => {
	process.env.ZETA_BACKEND_AUDIT_FILE = path.join(tempDir("audit-"), "backend-audit.jsonl");
});

afterAll(() => {
	registerServeHandoffHandler(null);
	if (originalAudit === undefined) delete process.env.ZETA_BACKEND_AUDIT_FILE;
	else process.env.ZETA_BACKEND_AUDIT_FILE = originalAudit;
	for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function identity(overrides: Partial<ServeIdentity> = {}): ServeIdentity {
	return {
		app: "zeta",
		version: VERSION,
		pid: 1000,
		startedAt: new Date().toISOString(),
		webUrl: "http://127.0.0.1:53001",
		statsUrl: "http://127.0.0.1:53002",
		gatewayUrl: "http://127.0.0.1:53003",
		...overrides,
	};
}

function target(overrides: Partial<ServeIdentity> = {}): BackendTargetInfo {
	const id = identity(overrides);
	return { identity: id, baseUrl: id.gatewayUrl ?? id.webUrl!, own: false };
}

describe("handoff protocol", () => {
	it("returns the handler's busy reasons unchanged", async () => {
		registerServeHandoffHandler(async () => ({ status: "busy", reasons: ["session s1 is running"] }));
		const reply = await requestServeHandoff({ nonce: "nonce-12345678", command: ["/bin/zetacode", "serve"] });
		expect(reply).toEqual({ status: "busy", nonce: "nonce-12345678", reasons: ["session s1 is running"] });
	});

	it("reports unavailable when the backend does not support handoff", async () => {
		registerServeHandoffHandler(null);
		const reply = await requestServeHandoff({ nonce: "nonce-12345678", command: ["/bin/zetacode", "serve"] });
		expect(reply.status).toBe("unavailable");
	});

	it("builds the replacement argv on the old ports", () => {
		const command = handoffCommandFor(identity());
		expect(command).toContain("serve");
		expect(command[command.indexOf("--web-port") + 1]).toBe("53001");
		expect(command[command.indexOf("--stats-port") + 1]).toBe("53002");
		expect(command[command.indexOf("--gateway-port") + 1]).toBe("53003");
	});

	it("posts a nonce and waits for the replacement's identity", async () => {
		const calls: Array<{ url: string; body: unknown }> = [];
		const outcome = await requestBackendHandoff({
			...target(),
			cwd: process.cwd(),
			waitForIdle: true,
			waitTimeoutMs: 120_000,
			fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
				calls.push({ url: String(input), body: JSON.parse(String(init?.body)) });
				return Response.json({ status: "ready", nonce: "x" });
			}) as unknown as typeof fetch,
			probe: async () => identity({ pid: 2000, version: "9.9.9" }),
			sleep: async () => undefined,
		});
		expect(calls).toHaveLength(1);
		expect(calls[0].url).toBe("http://127.0.0.1:53003/api/server/handoff");
		const body = calls[0].body;
		expect(body && typeof body === "object" && "nonce" in body ? typeof body.nonce : undefined).toBe("string");
		expect(body).toMatchObject({ waitForIdle: true, waitTimeoutMs: 120_000 });
		expect(outcome.status).toBe("ready");
		if (outcome.status === "ready") expect(outcome.newIdentity?.pid).toBe(2000);
	});

	it("waits for an older backend's work, then restarts it", async () => {
		let clock = 0;
		const states = [
			{ idle: false, reasons: ["session s1 is running"], liveSessions: 1, busySessions: 1 },
			{ idle: false, reasons: ["session s1 is running"], liveSessions: 1, busySessions: 1 },
			{ idle: true, reasons: [], liveSessions: 1, busySessions: 0 },
		];
		const restarts: Array<{ cwd: string; force?: boolean }> = [];
		const result = await handoffBackend(target(), "/work", {
			request: async () => ({ status: "unavailable", nonce: "nonce-12345678", reason: "HTTP 400" }),
			workState: async () => states.shift() ?? { idle: true, reasons: [], liveSessions: 0, busySessions: 0 },
			restart: async (_entry, options) => {
				restarts.push({ cwd: options.cwd, force: options.force });
				return { status: "ok", message: "restarted" };
			},
			sleep: async ms => {
				clock += ms;
			},
			now: () => clock,
			timeoutMs: 10_000,
		});
		expect(result.status).toBe("ok");
		expect(restarts).toEqual([{ cwd: "/work", force: false }]);
	});

	it("does not wait or restart an old host when the sweep forbids restarts", async () => {
		let restarted = false;
		const result = await handoffBackend(target(), "/work", {
			request: async () => ({ status: "unavailable", nonce: "nonce-12345678", reason: "HTTP 400" }),
			workState: async () => ({
				idle: false,
				reasons: ["session s1 is running"],
				liveSessions: 1,
				busySessions: 1,
			}),
			restart: async () => {
				restarted = true;
				return { status: "ok", message: "unexpected" };
			},
			allowRestart: false,
		});
		expect(result.status).toBe("failed");
		expect(restarted).toBe(false);
	});

	it("surfaces BUSY without switching targets", async () => {
		const outcome = await requestBackendHandoff({
			...target(),
			cwd: process.cwd(),
			fetchImpl: (async () =>
				Response.json({ status: "busy", reasons: ["queued input"] }, { status: 409 })) as unknown as typeof fetch,
		});
		expect(outcome).toEqual({ status: "busy", nonce: expect.any(String), reasons: ["queued input"] });
	});
});

describe("runHandoffSwap", () => {
	it("flushes, releases the old listener, and accepts the replacement", async () => {
		const order: string[] = [];
		const result = await runHandoffSwap({
			request: { nonce: "nonce-abcdefgh", command: ["/bin/new-zeta", "serve"], timeoutMs: 2_000 },
			oldPid: 1000,
			oldVersion: "0.0.1",
			gatewayUrl: "http://127.0.0.1:53003",
			flush: async () => {
				order.push("flush");
				return { flushed: 2, failed: [] };
			},
			shutdown: async () => {
				order.push("shutdown");
			},
			reexec: () => {
				order.push("reexec");
			},
			spawn: ({ command }) => {
				order.push(`spawn:${command[0]}`);
				return { pid: 2000, kill: () => order.push("kill") };
			},
			probe: async () => identity({ pid: 2000, version: "9.9.9" }),
			sleep: async () => undefined,
		});
		expect(result).toEqual({ status: "handed-off", pid: 2000 });
		expect(order).toEqual(["flush", "shutdown", "spawn:/bin/new-zeta"]);
		const audit = readBackendAudit();
		expect(audit.at(-1)).toMatchObject({ action: "handoff", result: "handed-off", nonce: "nonce-abcdefgh" });
	});

	it("rolls back by re-execing the old version when the replacement never answers", async () => {
		let reexeced = false;
		let killed = false;
		let clock = 0;
		const result = await runHandoffSwap({
			request: { nonce: "nonce-abcdefgh", command: ["/bin/new-zeta", "serve"], timeoutMs: 1_000 },
			oldPid: 1000,
			oldVersion: "0.0.1",
			gatewayUrl: "http://127.0.0.1:53003",
			flush: async () => ({ flushed: 0, failed: [] }),
			shutdown: async () => undefined,
			reexec: () => {
				reexeced = true;
			},
			spawn: () => ({
				pid: 2000,
				kill: () => {
					killed = true;
				},
			}),
			probe: async () => null,
			sleep: async () => undefined,
			now: () => (clock += 500),
		});
		expect(result.status).toBe("rolled-back");
		expect(killed).toBe(true);
		expect(reexeced).toBe(true);
		expect(readBackendAudit().at(-1)).toMatchObject({ action: "handoff", result: "rolled-back" });
	});
});

describe("backend restart", () => {
	function workStateResponse(body: unknown, status = 200): Response {
		return Response.json(body, { status });
	}

	it("refuses while work is active and never kills or starts anything", async () => {
		let touched = false;
		const result = await restartBackend(target(), {
			cwd: process.cwd(),
			fetchImpl: (async () =>
				workStateResponse({ idle: false, reasons: ["session s1 has queued input"] })) as unknown as typeof fetch,
			kill: () => {
				touched = true;
			},
			spawn: () => {
				touched = true;
				return 1;
			},
		});
		expect(result.status).toBe("busy");
		if (result.status === "busy") expect(result.reasons).toEqual(["session s1 has queued input"]);
		expect(touched).toBe(false);
	});

	it("restarts an idle backend on its ports", async () => {
		const killed: number[] = [];
		const spawned: string[][] = [];
		const result = await restartBackend(target(), {
			cwd: process.cwd(),
			fetchImpl: (async (input: string | URL | Request) =>
				String(input).includes("work-state")
					? workStateResponse({ idle: true, reasons: [], liveSessions: 0 })
					: workStateResponse({ flushed: 0, failed: [] })) as unknown as typeof fetch,
			kill: pid => killed.push(pid),
			isAlive: () => false,
			spawn: command => {
				spawned.push(command);
				return 4242;
			},
			probe: async () => identity({ pid: 4242 }),
			sleep: async () => undefined,
		});
		expect(killed).toEqual([1000]);
		expect(spawned[0]).toContain("--web-port");
		expect(result.status).toBe("ok");
		if (result.status === "ok") expect(result.newIdentity?.pid).toBe(4242);
	});

	it("--force flushes first, then restarts a busy backend", async () => {
		const calls: string[] = [];
		const result = await restartBackend(target(), {
			cwd: process.cwd(),
			force: true,
			fetchImpl: (async (input: string | URL | Request) => {
				const url = String(input);
				calls.push(new URL(url).pathname);
				return url.includes("work-state")
					? workStateResponse({ idle: false, reasons: ["session s1 is running"] })
					: workStateResponse({ flushed: 1, failed: [] });
			}) as unknown as typeof fetch,
			kill: () => undefined,
			isAlive: () => false,
			spawn: () => 4242,
			probe: async () => identity({ pid: 4242 }),
			sleep: async () => undefined,
		});
		expect(calls).toEqual(["/api/server/work-state", "/api/server/sessions/flush"]);
		expect(result.status).toBe("ok");
		expect(readBackendAudit().at(-1)).toMatchObject({ action: "restart", force: true, result: "started" });
	});

	it("reports a post-restart health failure", async () => {
		let clock = 0;
		let oldAlive = true;
		const result = await restartBackend(target(), {
			cwd: process.cwd(),
			timeoutMs: 1_000,
			fetchImpl: (async () =>
				workStateResponse({ idle: true, reasons: [], liveSessions: 0 })) as unknown as typeof fetch,
			kill: () => {
				oldAlive = false;
			},
			isAlive: pid => (pid === 4242 ? true : oldAlive),
			spawn: () => 4242,
			probe: async () => null,
			sleep: async () => undefined,
			now: () => (clock += 600),
		});
		expect(result.status).toBe("failed");
		if (result.status === "failed") expect(result.message).toContain("health timeout");
		expect(readBackendAudit().at(-1)).toMatchObject({ action: "restart", result: "health-timeout" });
	});
});
