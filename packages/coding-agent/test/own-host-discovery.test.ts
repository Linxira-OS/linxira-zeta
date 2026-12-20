/**
 * Own (`--backend-own`) per-pid records stay private to their owning pid
 * (ATT-1): unrelated launches must not discover, probe, reuse, or hand off
 * them, while operator diagnostics may still opt into listing all records.
 */
import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { VERSION } from "@linxiraos/pi-utils";
import { backendCandidateUrls, discoverBackends } from "../src/backend/client";
import { ensureHost } from "../src/backend/ensure-host";
import { liveBackendTargets } from "../src/backend/control";
import {
	discoverServeInstance,
	listServeRegistrations,
	writeServeRegistration,
	type ServeRegistration,
} from "../src/server/serve-registry";
import type { ServeIdentity } from "../src/server/web-gateway/identity";

function record(overrides: Partial<ServeRegistration> = {}): ServeRegistration {
	return {
		pid: 424242,
		version: VERSION,
		webUrl: "http://127.0.0.1:45501",
		statsUrl: "http://127.0.0.1:45502",
		gatewayUrl: "http://127.0.0.1:45503",
		startedAt: new Date().toISOString(),
		cwd: "/repo",
		...overrides,
	};
}

function identity(reg: ServeRegistration): ServeIdentity {
	return {
		app: "zeta",
		version: reg.version,
		pid: reg.pid,
		startedAt: reg.startedAt,
		webUrl: reg.webUrl,
		statsUrl: reg.statsUrl,
		gatewayUrl: reg.gatewayUrl,
	};
}

function tempRegistry(): { dir: string; file: string; instanceDir: string } {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-own-discovery-"));
	const file = path.join(dir, "serve.json");
	const instanceDir = path.join(dir, "serve");
	fs.mkdirSync(instanceDir, { recursive: true });
	return { dir, file, instanceDir };
}

describe("own registration visibility", () => {
	test("own records are hidden from other pids and visible to the owning pid", () => {
		const { dir, file, instanceDir } = tempRegistry();
		try {
			const other = record({ pid: 424242, own: true, instanceRoot: path.join(dir, "instances", "a") });
			writeServeRegistration(other, file, instanceDir);
			expect(listServeRegistrations({ file, env: {} }).some(entry => entry.pid === 424242)).toBe(false);
			expect(listServeRegistrations({ file, env: {}, includeOwn: true }).some(entry => entry.pid === 424242)).toBe(
				true,
			);

			// A record whose pid is the current process is its own owner.
			const selfFile = path.join(dir, "self.json");
			const selfDir = path.join(dir, "self-serve");
			fs.mkdirSync(selfDir, { recursive: true });
			writeServeRegistration(record({ pid: process.pid, own: true }), selfFile, selfDir);
			expect(listServeRegistrations({ file: selfFile, env: {} }).some(entry => entry.pid === process.pid)).toBe(
				true,
			);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("discoverBackends omits own registration URLs for unrelated launches", async () => {
		const { dir, file, instanceDir } = tempRegistry();
		try {
			const own = record({
				pid: 424242,
				own: true,
				gatewayUrl: "http://127.0.0.1:46603",
				webUrl: "http://127.0.0.1:46601",
			});
			const normal = record({
				pid: process.pid,
				gatewayUrl: "http://127.0.0.1:47703",
				webUrl: "http://127.0.0.1:47701",
			});
			writeServeRegistration(own, file, instanceDir);
			writeServeRegistration(normal, file, instanceDir);

			const candidates = backendCandidateUrls({ registryFile: file, env: {} });
			expect(candidates).toContain("http://127.0.0.1:47703");
			expect(candidates).not.toContain("http://127.0.0.1:46603");
			expect(candidates).not.toContain("http://127.0.0.1:46601");

			const lookedUp: string[] = [];
			const fakeFetch = (async (input: string | URL | Request) => {
				const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
				lookedUp.push(url);
				const base = url.replace(/\/api\/server\/identity$/, "");
				if (base === "http://127.0.0.1:47703") {
					return Response.json(identity(normal));
				}
				return new Response("not found", { status: 404 });
			}) as unknown as typeof fetch;
			const found = await discoverBackends({
				registryFile: file,
				env: {},
				fetchImpl: fakeFetch,
				timeoutMs: 100,
			});
			expect(found.map(entry => entry.identity.pid)).toEqual([process.pid]);
			expect(lookedUp.some(url => url.includes("46603") || url.includes("46601"))).toBe(false);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("discoverServeInstance does not reuse a hidden own compatibility record", async () => {
		const { dir, file } = tempRegistry();
		try {
			const own = record({ pid: 424242, own: true, webUrl: "http://127.0.0.1:48801" });
			fs.writeFileSync(file, JSON.stringify(own));
			const probed: string[] = [];
			const fakeFetch = (async (input: string | URL | Request) => {
				probed.push(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
				return new Response("not found", { status: 404 });
			}) as unknown as typeof fetch;
			const discovery = await discoverServeInstance({
				targetUrl: "http://127.0.0.1:49999",
				registryFile: file,
				isAlive: () => true,
				fetchImpl: fakeFetch,
				timeoutMs: 100,
			});
			expect(discovery.identity).toBeNull();
			expect(probed.some(url => url.includes("48801"))).toBe(false);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("operator diagnostics can opt into listing own records", async () => {
		const { dir, file, instanceDir } = tempRegistry();
		try {
			// `isPidAlive` checks the real process table, so the fixture uses the
			// current pid to exercise the live-record path.
			const liveOwn = record({
				pid: process.pid,
				own: true,
				gatewayUrl: "http://127.0.0.1:45603",
				webUrl: "http://127.0.0.1:45601",
				instanceRoot: path.join(dir, "instances", "b"),
			});
			writeServeRegistration(liveOwn, file, instanceDir);
			const env = { ...process.env, ZETA_SERVE_REGISTRY: file, ZETA_SERVE_INSTANCE_DIR: instanceDir };
			const targets = await liveBackendTargets({
				includeOwn: true,
				includeDefaultPort: false,
				env,
				probe: async url => (url === liveOwn.gatewayUrl ? identity(liveOwn) : null),
			});
			expect(targets.some(target => target.identity.pid === process.pid && target.own)).toBe(true);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("ensureHost ignores hidden own records", () => {
	test("does not probe/reuse or hand off another pid's own backend", async () => {
		const own = record({ pid: 424242, own: true, instanceRoot: "/tmp/own", version: "0.0.1" });
		const calls = { probe: 0, handoff: 0, restart: 0, start: 0 };
		const result = await ensureHost({
			cwd: process.cwd(),
			recover: true,
			registrations: () => [own],
			probe: async () => {
				calls.probe += 1;
				return identity(own);
			},
			isAlive: () => true,
			handoff: async () => {
				calls.handoff += 1;
				return { status: "failed", message: "must not hand off" } as never;
			},
			restart: async () => {
				calls.restart += 1;
				return { status: "failed", message: "must not restart" } as never;
			},
			start: async (input: { channels?: boolean }) => {
				calls.start += 1;
				expect(input.channels).toBe(false);
				return {
					action: "started",
					spawned: true,
					cleanedStale: false,
					exitCode: 0,
					status: {
						running: true,
						pid: 515151,
						webUrl: "http://127.0.0.1:49101",
						gatewayUrl: "http://127.0.0.1:49103",
						statsUrl: "http://127.0.0.1:49102",
					},
				} as never;
			},
		} as never);
		expect(result.action).toBe("started");
		expect(result.pid).toBe(515151);
		expect(calls).toEqual({ probe: 0, handoff: 0, restart: 0, start: 1 });
	});
});
