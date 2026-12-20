/**
 * Real web-gateway access boundary.
 *
 * Starts the genuine `startWebGateway` listener on a fresh loopback port with a
 * temp agent dir and asserts the socket/forwarded-header/token/origin/rate-limit
 * contract end to end. Non-loopback peers are simulated through the in-process
 * `webGatewayFetch` peer address (the listener only ever binds 127.0.0.1), while
 * loopback, proxy-header and Origin behavior go through a real HTTP fetch.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { __resetDirsFromEnvForTests, setAgentDir } from "@linxiraos/pi-utils";
import { allocateLoopbackPorts } from "../../src/backend/own-host";
import { WebConfig } from "../../src/config/web-config";
import { startWebGateway, webGatewayFetch, type WebGatewayInstance } from "../../src/server/web-gateway";
import { deviceRegistry, setDeviceRegistryForTest } from "../../src/server/auth/device-registry";
import { resetRemoteAccessForTests } from "../../src/server/web-gateway/remote-access";
import { registerWorkProbe, resetWorkProbesForTests } from "../../src/server/idle-state";
import { registerServeRestartHandler } from "../../src/server/serve-control";

const REMOTE_TOKEN = "realm-machine-token-0123456789abcdef";
const ENV_KEYS = ["HOME", "USERPROFILE", "ZETA_CONFIG_DIR", "ZETA_CODING_AGENT_DIR", "ZETA_TRASH_DIR"] as const;

const previousEnv = new Map<string, string | undefined>();
let tempRoot = "";
let gateway: WebGatewayInstance | null = null;

beforeAll(async () => {
	for (const key of ENV_KEYS) previousEnv.set(key, process.env[key]);
	tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-gateway-auth-boundary-"));
	const home = path.join(tempRoot, "home");
	const agentDir = path.join(tempRoot, "agent");
	fs.mkdirSync(home, { recursive: true });
	fs.mkdirSync(agentDir, { recursive: true });
	process.env.HOME = home;
	process.env.USERPROFILE = home;
	delete process.env.ZETA_CONFIG_DIR;
	process.env.ZETA_CODING_AGENT_DIR = agentDir;
	process.env.ZETA_TRASH_DIR = path.join(tempRoot, "trash");
	setAgentDir(agentDir);
	__resetDirsFromEnvForTests();
	WebConfig.resetShared();
	resetRemoteAccessForTests();
	setDeviceRegistryForTest(undefined);

	await Bun.write(path.join(agentDir, "web.yml"), `remote:\n  token: ${REMOTE_TOKEN}\n`);
	const ports = await allocateLoopbackPorts();
	gateway = await startWebGateway(ports.gatewayPort);
});

afterEach(() => {
	registerServeRestartHandler(null);
	resetWorkProbesForTests();
});

afterAll(async () => {
	await gateway?.shutdown().catch(() => {});
	gateway = null;
	registerServeRestartHandler(null);
	resetWorkProbesForTests();
	resetRemoteAccessForTests();
	setDeviceRegistryForTest(undefined);
	WebConfig.resetShared();
	for (const key of ENV_KEYS) {
		const value = previousEnv.get(key);
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	__resetDirsFromEnvForTests();
	try {
		fs.rmSync(tempRoot, { recursive: true, force: true });
	} catch {
		// Background handles can outlive shutdown briefly on Windows.
	}
});

async function peerStatus(remoteAddr: string, init: RequestInit = {}): Promise<Response> {
	return await webGatewayFetch(new Request("http://127.0.0.1/api/server/drain", init), remoteAddr);
}

describe("web gateway auth boundary", () => {
	test("a genuine loopback caller passes and bad origins are refused with 403", async () => {
		expect(gateway).not.toBeNull();
		const drainUrl = `${gateway!.url}/api/server/drain`;
		const loopback = await fetch(drainUrl);
		expect(loopback.status).toBe(200);
		expect(await loopback.json()).toEqual({ draining: false });

		const localOrigin = await fetch(drainUrl, { headers: { origin: gateway!.url } });
		expect(localOrigin.status).toBe(200);
		await localOrigin.body?.cancel();

		const badOrigin = await fetch(drainUrl, { headers: { origin: "https://evil.example" } });
		expect(badOrigin.status).toBe(403);
		expect(await badOrigin.json()).toEqual({ error: "Forbidden origin" });

		const badOriginInProcess = await webGatewayFetch(
			new Request("http://127.0.0.1/api/server/drain", { headers: { origin: "https://evil.example" } }),
			"127.0.0.1",
		);
		expect(badOriginInProcess.status).toBe(403);
	});

	test("proxy forwarding headers force remote authentication even over loopback", async () => {
		expect(gateway).not.toBeNull();
		const drainUrl = `${gateway!.url}/api/server/drain`;
		const denied = await fetch(drainUrl, { headers: { "x-forwarded-for": "203.0.113.9" } });
		expect(denied.status).toBe(401);
		expect(denied.headers.get("www-authenticate") ?? "").toContain("Bearer");
		expect(await denied.json()).toMatchObject({ error: expect.stringContaining("remote token") });

		const allowed = await fetch(drainUrl, {
			headers: { "x-forwarded-for": "203.0.113.9", authorization: `Bearer ${REMOTE_TOKEN}` },
		});
		expect(allowed.status).toBe(200);
		expect(await allowed.json()).toEqual({ draining: false });
	});

	test("a non-loopback peer without a token is 401; machine and device tokens pass", async () => {
		const remote = "203.0.113.10";
		const denied = await peerStatus(remote);
		expect(denied.status).toBe(401);
		expect(denied.headers.get("www-authenticate") ?? "").toContain("Bearer");

		const wrong = await peerStatus(remote, { headers: { authorization: "Bearer not-the-token" } });
		expect(wrong.status).toBe(401);

		const machine = await peerStatus(remote, { headers: { authorization: `Bearer ${REMOTE_TOKEN}` } });
		expect(machine.status).toBe(200);
		expect(await machine.json()).toEqual({ draining: false });

		const machineHeader = await peerStatus(remote, { headers: { "x-zeta-token": REMOTE_TOKEN } });
		expect(machineHeader.status).toBe(200);
		await machineHeader.body?.cancel();

		const issued = await deviceRegistry().issue({ label: "test-phone", platform: "web", scopes: ["read", "write"] });
		const device = await peerStatus(remote, { headers: { authorization: `Bearer ${issued.token}` } });
		expect(device.status).toBe(200);
		expect(await device.json()).toEqual({ draining: false });

		await deviceRegistry().revoke(issued.device.id);
		const revoked = await peerStatus(remote, { headers: { authorization: `Bearer ${issued.token}` } });
		expect(revoked.status).toBe(401);
	});

	test("repeated failures trip the per-peer limiter with 429 even for a valid token", async () => {
		resetRemoteAccessForTests();
		const blockedPeer = "198.51.100.77";
		const statuses: number[] = [];
		for (let attempt = 0; attempt < 11; attempt++) {
			statuses.push((await peerStatus(blockedPeer)).status);
		}
		// Default limiter: 10 failures in the window; the 10th failure answers 429.
		expect(statuses.slice(0, 9)).toEqual(Array(9).fill(401));
		expect(statuses[9]).toBe(429);
		expect(statuses[10]).toBe(429);

		const limited = await peerStatus(blockedPeer, { headers: { authorization: `Bearer ${REMOTE_TOKEN}` } });
		expect(limited.status).toBe(429);
		const retryAfter = Number(limited.headers.get("retry-after"));
		expect(Number.isInteger(retryAfter)).toBe(true);
		expect(retryAfter).toBeGreaterThan(0);
		expect(await limited.json()).toMatchObject({ error: expect.stringContaining("Too many failed") });

		// Another peer is unaffected and a successful authentication clears history.
		const otherPeer = "198.51.100.78";
		const allowed = await peerStatus(otherPeer, { headers: { authorization: `Bearer ${REMOTE_TOKEN}` } });
		expect(allowed.status).toBe(200);
		await allowed.body?.cancel();

		for (let attempt = 0; attempt < 3; attempt++) {
			expect((await peerStatus(otherPeer)).status).toBe(401);
		}
		const cleared = await peerStatus(otherPeer, { headers: { authorization: `Bearer ${REMOTE_TOKEN}` } });
		expect(cleared.status).toBe(200);
		await cleared.body?.cancel();
		const afterSuccess = await peerStatus(otherPeer);
		expect(afterSuccess.status).toBe(401);
	});
});

describe("server restart safe-attach policy", () => {
	function localRestart(body?: unknown): Promise<Response> {
		return webGatewayFetch(
			new Request("http://127.0.0.1/api/server/restart", {
				method: "POST",
				...(body === undefined
					? {}
					: { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
			}),
			"127.0.0.1",
		);
	}

	test("is loopback-only: remote callers are forbidden even with a valid token", async () => {
		expect(gateway).not.toBeNull();
		const remote = await webGatewayFetch(
			new Request("http://127.0.0.1/api/server/restart", {
				method: "POST",
				headers: { authorization: `Bearer ${REMOTE_TOKEN}` },
			}),
			"203.0.113.20",
		);
		expect(remote.status).toBe(403);
		expect(await remote.json()).toEqual({ error: "Forbidden" });

		const proxied = await fetch(`${gateway!.url}/api/server/restart`, {
			method: "POST",
			headers: { "x-forwarded-for": "203.0.113.20", authorization: `Bearer ${REMOTE_TOKEN}` },
		});
		expect(proxied.status).toBe(403);
		expect(await proxied.json()).toEqual({ error: "Forbidden" });
	});

	test("accepts a local idle restart", async () => {
		registerServeRestartHandler(() => undefined);
		const response = await localRestart();
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ accepted: true });
	});

	test("refuses a busy restart with 409 and the active work reasons", async () => {
		let restarted = false;
		registerServeRestartHandler(() => {
			restarted = true;
		});
		registerWorkProbe(() => ["session s1 is waiting on 1 approval(s)", "session s1 has queued input"]);
		const response = await localRestart();
		expect(response.status).toBe(409);
		expect(await response.json()).toEqual({
			accepted: false,
			reason: "busy",
			reasons: ["session s1 is waiting on 1 approval(s)", "session s1 has queued input"],
		});
		expect(restarted).toBe(false);
	});

	test("allows an explicit local force restart while busy", async () => {
		registerServeRestartHandler(() => undefined);
		registerWorkProbe(() => ["session s1 has queued input"]);
		const response = await localRestart({ force: true });
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ accepted: true });
	});
});
