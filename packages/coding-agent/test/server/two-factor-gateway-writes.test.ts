/**
 * 2FA write policy across every gateway write surface (AUTH-1):
 *
 * Once 2FA is enrolled and required, a remote (device-token) write is refused
 * with `403 totp_required` everywhere — prompt/team attach on `/api/agent/:id`,
 * web-config, settings, channels send, server restart and drain — while verify
 * and non-write reads stay reachable. After a successful verify the same writes
 * pass the gate, and a genuinely local caller is never challenged.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { __resetDirsFromEnvForTests } from "@linxiraos/pi-utils";
import { setDeviceRegistryForTest, deviceRegistry } from "../../src/server/auth/device-registry";
import { setSessionStoreForTest } from "../../src/server/auth/session-store";
import { totp } from "../../src/server/auth/totp";
import { ageTwoFactorGrantsForTests, resetTwoFactorGrantsForTests } from "../../src/server/auth/two-factor-auth";
import { setTwoFactorStoreForTest } from "../../src/server/auth/two-factor-store";
import { resetRemoteAccessForTests } from "../../src/server/web-gateway/remote-access";
import { webGatewayFetch } from "../../src/server/web-gateway";
import { setGatewayDraining } from "../../src/server/web-gateway/draining";

const REMOTE_ADDR = "203.0.113.10";
let tempRoot = "";
let previousAgentDir: string | undefined;
let deviceToken = "";
let secret = "";

function request(pathname: string, init: RequestInit = {}, remoteAddr = REMOTE_ADDR): Promise<Response> {
	return webGatewayFetch(new Request(`http://127.0.0.1:43143${pathname}`, init), remoteAddr);
}

function jsonInit(body: unknown, method = "POST"): RequestInit {
	return {
		method,
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	};
}

function deviceHeaders(): Record<string, string> {
	return { authorization: `Bearer ${deviceToken}`, "content-type": "application/json" };
}

function deviceWrite(pathname: string, body: unknown, method = "POST"): Promise<Response> {
	return request(pathname, {
		method,
		headers: deviceHeaders(),
		body: body === undefined ? undefined : JSON.stringify(body),
	});
}

async function expectTotpRequired(response: Response): Promise<void> {
	expect(response.status).toBe(403);
	expect(await response.json()).toMatchObject({ error: "totp_required" });
}

const WRITE_PROBES: ReadonlyArray<{
	name: string;
	path: string;
	method: string;
	body: unknown;
}> = [
	{
		name: "prompt",
		path: "/api/agent/session-1",
		method: "POST",
		body: { type: "prompt", message: "hello" },
	},
	{
		name: "/team attach --takeover",
		path: "/api/agent/session-1",
		method: "POST",
		body: { type: "prompt", message: "/team attach team_0123456789abcdef --takeover" },
	},
	{ name: "web-config PUT", path: "/api/web-config", method: "PUT", body: { path: "channels.instances", value: [] } },
	{ name: "settings PUT", path: "/api/settings", method: "PUT", body: {} },
	{
		name: "channels send",
		path: "/api/channels/send",
		method: "POST",
		body: { instanceId: "wx", to: "u", text: "hi" },
	},
	{ name: "server restart", path: "/api/server/restart", method: "POST", body: undefined },
	{ name: "server drain", path: "/api/server/drain", method: "POST", body: { draining: true } },
	{
		name: "device 2FA policy",
		path: "/api/remote/devices/dev_missing/two-factor",
		method: "PUT",
		body: { policy: "required" },
	},
];

beforeEach(async () => {
	previousAgentDir = process.env.ZETA_CODING_AGENT_DIR;
	tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-2fa-gateway-"));
	process.env.ZETA_CODING_AGENT_DIR = path.join(tempRoot, "agent");
	__resetDirsFromEnvForTests();
	setDeviceRegistryForTest(undefined);
	setTwoFactorStoreForTest(undefined);
	setSessionStoreForTest(undefined);
	resetTwoFactorGrantsForTests();
	resetRemoteAccessForTests();
	setGatewayDraining(false);

	// Enroll + confirm + require through the real local endpoints (local is
	// never challenged by 2FA).
	const enroll = await request("/api/auth/2fa/enroll", { method: "POST" }, "127.0.0.1");
	expect(enroll.status).toBe(200);
	const enrollment = (await enroll.json()) as { secret: string };
	secret = enrollment.secret;
	const confirm = await request("/api/auth/2fa/confirm", jsonInit({ code: totp(secret) }), "127.0.0.1");
	expect(confirm.status).toBe(200);
	const policy = await request("/api/auth/2fa/policy", jsonInit({ required: true }, "PUT"), "127.0.0.1");
	expect(policy.status).toBe(200);

	const issued = await deviceRegistry().issue({ label: "remote", platform: "web", scopes: ["write"] });
	deviceToken = issued.token;
});

afterEach(() => {
	setGatewayDraining(false);
	setDeviceRegistryForTest(undefined);
	setTwoFactorStoreForTest(undefined);
	setSessionStoreForTest(undefined);
	resetTwoFactorGrantsForTests();
	resetRemoteAccessForTests();
	if (previousAgentDir === undefined) delete process.env.ZETA_CODING_AGENT_DIR;
	else process.env.ZETA_CODING_AGENT_DIR = previousAgentDir;
	__resetDirsFromEnvForTests();
	try {
		fs.rmSync(tempRoot, { recursive: true, force: true });
	} catch {
		// SQLite/file lock cleanup on Windows is best-effort in temp.
	}
});

describe("2FA write gate on gateway routes", () => {
	test("remote write device token is refused with totp_required on every write route", async () => {
		for (const probe of WRITE_PROBES) {
			const response = await deviceWrite(probe.path, probe.body, probe.method);
			await expectTotpRequired(response);
		}
	});

	test("verify succeeds for a write-scoped device and unlocks writes until policy changes", async () => {
		const verify = await deviceWrite("/api/auth/2fa/verify", { code: totp(secret) });
		expect(verify.status).toBe(200);
		expect(await verify.json()).toMatchObject({ ok: true });

		for (const probe of WRITE_PROBES) {
			const response = await deviceWrite(probe.path, probe.body, probe.method);
			const payload = (await response.json().catch(() => ({}))) as { error?: unknown };
			expect(payload.error).not.toBe("totp_required");
		}
		setGatewayDraining(false);
	});

	test("the explicit usage erase needs a fresh step-up beyond the write window", async () => {
		const verify = await deviceWrite("/api/auth/2fa/verify", { code: totp(secret) });
		expect(verify.status).toBe(200);
		await verify.json();

		// Age the grant past the ten-minute step-up while the twelve-hour write
		// window stays valid: an ordinary delete still reaches the session lookup.
		ageTwoFactorGrantsForTests(11 * 60 * 1000);
		const plain = await deviceWrite("/api/sessions/missing-session", undefined, "DELETE");
		expect(plain.status).toBe(404);

		const purge = await deviceWrite("/api/sessions/missing-session?purgeUsage=1", undefined, "DELETE");
		expect(purge.status).toBe(403);
		expect(await purge.json()).toMatchObject({ error: "totp_required", stepUp: true });

		// Restoring the same grant proves the erase is reachable after a step-up.
		ageTwoFactorGrantsForTests(-11 * 60 * 1000);
		const after = await deviceWrite("/api/sessions/missing-session?purgeUsage=1", undefined, "DELETE");
		expect(after.status).toBe(404);
	});

	test("a genuinely local caller is never challenged", async () => {
		const drain = await request("/api/server/drain", jsonInit({ draining: false }), "127.0.0.1");
		expect(drain.status).toBe(200);
		expect(await drain.json()).toEqual({ draining: false });

		const webConfig = await request("/api/web-config", { method: "GET" }, "127.0.0.1");
		expect(webConfig.status).toBe(200);
		await webConfig.body?.cancel();
	});
});
