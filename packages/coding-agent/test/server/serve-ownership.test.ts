/**
 * ADR-0180 single-Serve ownership: one non-isolated Serve owns the machine
 * profile defined by the registry root. A newcomer discovers the owner (even
 * when it was started on explicit ports) and reuses/refuses it instead of
 * binding duplicate listeners; explicit isolated `--own-instance` runtimes are
 * exempt and keep their own ports/runtime root.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { __resetDirsFromEnvForTests, VERSION } from "@linxiraos/pi-utils";
import { allocateLoopbackPorts } from "../../src/backend/own-host";
import { resetSettingsForTest } from "../../src/config/settings";
import {
	claimServeOwnership,
	discoverServeInstance,
	planServeStart,
	readServeOwner,
	releaseServeOwnership,
	serveOwnershipPath,
	writeServeInstanceRegistration,
	writeServeRegistration,
	type ServeOwnerRecord,
	type ServeRegistration,
} from "../../src/server/serve-registry";
import type { ServeIdentity } from "../../src/server/web-gateway/identity";
import { startZetaServer, type ZetaServerInstance } from "../../src/server/zeta-server";

const previousEnv: Record<string, string | undefined> = {};
const ENV_KEYS = [
	"HOME",
	"USERPROFILE",
	"ZETA_CONFIG_DIR",
	"ZETA_CODING_AGENT_DIR",
	"ZETA_DEFAULT_WORKSPACE",
	"ZETA_SERVE_REGISTRY",
	"ZETA_SERVE_INSTANCE_DIR",
	"ZETA_ROOMS_DB",
	"ZETA_PROFILE",
	"PI_PROFILE",
	"XDG_DATA_HOME",
	"XDG_STATE_HOME",
	"XDG_CACHE_HOME",
	"XDG_CONFIG_HOME",
];
let tempRoot = "";
let instance: ZetaServerInstance | null = null;

function setEnv(key: string, value: string | undefined): void {
	if (previousEnv[key] === undefined) delete process.env[key];
	else process.env[key] = previousEnv[key];
	if (value !== undefined) process.env[key] = value;
}

beforeAll(() => {
	for (const key of ENV_KEYS) previousEnv[key] = process.env[key];
	tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-serve-ownership-"));
	const home = path.join(tempRoot, "home");
	fs.mkdirSync(home, { recursive: true });
	process.env.HOME = home;
	process.env.USERPROFILE = home;
	delete process.env.ZETA_CONFIG_DIR;
	process.env.ZETA_CODING_AGENT_DIR = path.join(home, ".zeta", "agent");
	process.env.ZETA_DEFAULT_WORKSPACE = path.join(tempRoot, "workspace");
	process.env.ZETA_SERVE_REGISTRY = path.join(tempRoot, "serve.json");
	process.env.ZETA_SERVE_INSTANCE_DIR = path.join(tempRoot, "serve");
	process.env.ZETA_ROOMS_DB = path.join(tempRoot, "rooms.db");
	delete process.env.ZETA_PROFILE;
	delete process.env.PI_PROFILE;
	delete process.env.XDG_DATA_HOME;
	delete process.env.XDG_STATE_HOME;
	delete process.env.XDG_CACHE_HOME;
	delete process.env.XDG_CONFIG_HOME;
	__resetDirsFromEnvForTests();
});

afterEach(async () => {
	if (instance) {
		await instance.shutdown().catch(() => {});
		instance = null;
	}
	releaseServeOwnership(process.pid);
});

afterAll(() => {
	for (const key of ENV_KEYS) setEnv(key, undefined);
	__resetDirsFromEnvForTests();
	resetSettingsForTest();
	if (tempRoot) {
		try {
			fs.rmSync(tempRoot, { recursive: true, force: true });
		} catch {
			// Windows may keep a stats SQLite handle briefly; temp only.
		}
	}
});

function ownerRecord(overrides: Partial<ServeOwnerRecord> = {}): ServeOwnerRecord {
	return {
		pid: 1111,
		version: VERSION,
		startedAt: new Date().toISOString(),
		webUrl: "http://127.0.0.1:45501",
		statsUrl: "http://127.0.0.1:45507",
		gatewayUrl: "http://127.0.0.1:45503",
		cwd: process.cwd(),
		...overrides,
	};
}

function registration(overrides: Partial<ServeRegistration> = {}): ServeRegistration {
	return {
		pid: 4545,
		version: VERSION,
		webUrl: "http://127.0.0.1:46501",
		statsUrl: "http://127.0.0.1:46507",
		gatewayUrl: "http://127.0.0.1:46503",
		startedAt: new Date().toISOString(),
		cwd: process.cwd(),
		...overrides,
	};
}

function identityFor(record: ServeRegistration): ServeIdentity {
	return {
		app: "zeta",
		version: record.version,
		pid: record.pid,
		startedAt: record.startedAt,
		webUrl: record.webUrl,
		statsUrl: record.statsUrl,
		gatewayUrl: record.gatewayUrl,
	};
}

function tempDir(): string {
	return fs.mkdtempSync(path.join(os.tmpdir(), "zeta-ownership-case-"));
}

describe("single-Serve ownership record", () => {
	test("claims exclusively, refuses a live second owner, replaces stale records and releases only its own pid", () => {
		const dir = tempDir();
		const file = path.join(dir, "serve-owner.json");
		try {
			expect(serveOwnershipPath(path.join(dir, "serve.json"))).toBe(file);
			const first = claimServeOwnership(ownerRecord({ pid: 1111 }), { file, isAlive: pid => pid === 1111 });
			expect(first.ok).toBe(true);
			expect(readServeOwner(file)?.pid).toBe(1111);

			const second = claimServeOwnership(ownerRecord({ pid: 2222 }), { file, isAlive: pid => pid === 1111 });
			expect(second.ok).toBe(false);
			if (!second.ok) {
				expect(second.owner?.pid).toBe(1111);
				expect(second.message).toContain("1111");
				expect(second.message).toContain("ADR-0180");
			}
			expect(readServeOwner(file)?.pid).toBe(1111);

			expect(releaseServeOwnership(2222, { file })).toBe(false);
			expect(readServeOwner(file)?.pid).toBe(1111);
			expect(releaseServeOwnership(1111, { file })).toBe(true);
			expect(readServeOwner(file)).toBeNull();

			// A dead pid (or an unreadable torn record) is stale, never evicted live.
			fs.writeFileSync(file, JSON.stringify(ownerRecord({ pid: 3333 })), "utf8");
			const replacement = claimServeOwnership(ownerRecord({ pid: 4444 }), { file, isAlive: pid => pid === 4444 });
			expect(replacement.ok).toBe(true);
			expect(readServeOwner(file)?.pid).toBe(4444);

			fs.writeFileSync(file, "{not json", "utf8");
			const repaired = claimServeOwnership(ownerRecord({ pid: 5555 }), { file, isAlive: () => true });
			expect(repaired.ok).toBe(true);
			expect(readServeOwner(file)?.pid).toBe(5555);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("ZetaServer refuses a second ordinary Serve on the profile and exempts isolated own-instance runtimes", async () => {
		const held = claimServeOwnership(ownerRecord({ pid: process.pid, webUrl: "http://127.0.0.1:43141" }));
		expect(held.ok).toBe(true);
		const ports = await allocateLoopbackPorts();
		await expect(
			startZetaServer({
				port: ports.webPort,
				statsPort: ports.statsPort,
				gatewayPort: ports.gatewayPort,
				noBrowser: true,
				channels: false,
			}),
		).rejects.toThrow(/already owns this machine profile/u);

		instance = await startZetaServer({
			port: ports.webPort,
			statsPort: ports.statsPort,
			gatewayPort: ports.gatewayPort,
			noBrowser: true,
			channels: false,
			instanceRoot: path.join(tempRoot, "isolated"),
		});
		const identity = await fetch(`http://127.0.0.1:${ports.webPort}/api/server/identity`, {
			signal: AbortSignal.timeout(5_000),
		});
		expect(identity.status).toBe(200);
		const body = (await identity.json()) as { app?: string; pid?: number };
		expect(body.app).toBe("zeta");
		expect(body.pid).toBe(process.pid);

		await instance.shutdown();
		instance = null;
		// The isolated instance must not release the ordinary Serve's lock.
		expect(readServeOwner()?.pid).toBe(process.pid);
		expect(releaseServeOwnership(process.pid)).toBe(true);
		expect(readServeOwner()).toBeNull();
	}, 30_000);
});

describe("one-Serve discovery and planning", () => {
	test("discovers a live Serve from per-pid registrations on explicit ports and plans reuse/refusal", async () => {
		const dir = tempDir();
		const file = path.join(dir, "serve.json");
		const instanceDir = path.join(dir, "serve");
		const live = registration();
		try {
			// Deliberately no compatibility serve.json: the per-pid record is
			// enough for discovery to see an explicit-port Serve.
			writeServeInstanceRegistration(live, instanceDir);
			const probed: string[] = [];
			const fakeFetch = (async (input: string | URL | Request) => {
				const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
				probed.push(url);
				const base = url.replace(/\/api\/server\/identity$/u, "");
				if (base === live.webUrl) return Response.json(identityFor(live));
				return new Response("not found", { status: 404 });
			}) as unknown as typeof fetch;
			const targetUrl = "http://127.0.0.1:43141";
			const discovery = await discoverServeInstance({
				targetUrl,
				registryFile: file,
				isAlive: () => true,
				fetchImpl: fakeFetch,
				timeoutMs: 100,
			});
			expect(probed[0]).toContain(`${targetUrl}/api/server/identity`);
			expect(discovery.identity?.pid).toBe(live.pid);
			expect(discovery.probedUrl).toBe(live.webUrl);
			expect(discovery.registration?.pid).toBe(live.pid);

			const reused = planServeStart({ discovery, targetUrl, currentVersion: VERSION });
			expect(reused.action).toBe("reuse");
			if (reused.action === "reuse") {
				expect(reused.identity.pid).toBe(live.pid);
				expect(reused.registration?.pid).toBe(live.pid);
			}
			const mismatch = planServeStart({ discovery, targetUrl, currentVersion: "0.0.0-other" });
			expect(mismatch.action).toBe("version-mismatch");
			const isolated = planServeStart({ discovery, targetUrl, currentVersion: VERSION, isolated: true });
			expect(isolated.action).toBe("start");
			if (isolated.action === "start") expect(isolated.other?.pid).toBe(live.pid);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("removes a stale compatibility registration and its per-pid record before starting", async () => {
		const dir = tempDir();
		const file = path.join(dir, "serve.json");
		const instanceDir = path.join(dir, "serve");
		const stale = registration({ pid: 7777 });
		try {
			writeServeRegistration(stale, file, instanceDir);
			const probed: string[] = [];
			const fakeFetch = (async (input: string | URL | Request) => {
				probed.push(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
				return new Response("not found", { status: 404 });
			}) as unknown as typeof fetch;
			const discovery = await discoverServeInstance({
				targetUrl: "http://127.0.0.1:43141",
				registryFile: file,
				isAlive: () => false,
				fetchImpl: fakeFetch,
				timeoutMs: 100,
			});
			expect(discovery.identity).toBeNull();
			expect(discovery.staleRegistration?.pid).toBe(stale.pid);
			expect(fs.existsSync(file)).toBe(false);
			expect(fs.existsSync(path.join(instanceDir, `${stale.pid}.json`))).toBe(false);
			expect(probed.some(url => url.includes("46501"))).toBe(false);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});
