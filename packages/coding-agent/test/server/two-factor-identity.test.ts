/**
 * 2FA self identity scope + bound devices (AUTH-2):
 *
 * - self routes (status verify, pair, session revoke) accept either read or
 *   write scope, so a write-only device can verify its own second factor;
 * - bound devices are exempt from binding-scope on 2FA management routes and
 *   still face the handlers' genuine-local / fresh-step-up checks;
 * - read-only devices keep read access to status without gaining management
 *   writes.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { __resetDirsFromEnvForTests } from "@linxiraos/pi-utils";
import { totp } from "../../src/server/auth/totp";
import { setDeviceRegistryForTest, deviceRegistry, type DeviceRecord } from "../../src/server/auth/device-registry";
import { setSessionStoreForTest } from "../../src/server/auth/session-store";
import { resetTwoFactorGrantsForTests } from "../../src/server/auth/two-factor-auth";
import { setTwoFactorStoreForTest } from "../../src/server/auth/two-factor-store";
import { classifyOperation, scopeSatisfies } from "../../src/server/web-gateway/scope";
import { bindingDecision } from "../../src/server/web-gateway/binding-guard";
import { resetRemoteAccessForTests } from "../../src/server/web-gateway/remote-access";
import { webGatewayFetch } from "../../src/server/web-gateway";
import { setGatewayDraining } from "../../src/server/web-gateway/draining";

const REMOTE_ADDR = "203.0.113.20";
let tempRoot = "";
let previousAgentDir: string | undefined;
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

function deviceRecord(binding: DeviceRecord["binding"], scopes: DeviceRecord["scopes"]): DeviceRecord {
	return {
		id: "dev_test",
		label: "Test",
		platform: "web",
		binding,
		scopes,
		twoFactor: "inherit",
		tokenHash: "hash",
		createdAt: new Date().toISOString(),
		lastSeenAt: null,
		totpVerifiedAt: null,
		revokedAt: null,
	};
}

beforeEach(async () => {
	previousAgentDir = process.env.ZETA_CODING_AGENT_DIR;
	tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-2fa-identity-"));
	process.env.ZETA_CODING_AGENT_DIR = path.join(tempRoot, "agent");
	__resetDirsFromEnvForTests();
	setDeviceRegistryForTest(undefined);
	setTwoFactorStoreForTest(undefined);
	setSessionStoreForTest(undefined);
	resetTwoFactorGrantsForTests();
	resetRemoteAccessForTests();
	setGatewayDraining(false);

	const enroll = await request("/api/auth/2fa/enroll", { method: "POST" }, "127.0.0.1");
	expect(enroll.status).toBe(200);
	secret = ((await enroll.json()) as { secret: string }).secret;
	const confirm = await request("/api/auth/2fa/confirm", jsonInit({ code: totp(secret) }), "127.0.0.1");
	expect(confirm.status).toBe(200);
	const policy = await request("/api/auth/2fa/policy", jsonInit({ required: true }, "PUT"), "127.0.0.1");
	expect(policy.status).toBe(200);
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
		// Temp cleanup on Windows is best-effort while SQLite handles close.
	}
});

describe("self scope classification", () => {
	test("self routes accept read or write scope; ordinary writes still need write", () => {
		expect(classifyOperation("/api/auth/2fa/verify", "POST")).toBe("self");
		expect(classifyOperation("/api/auth/2fa", "GET")).toBe("read");
		expect(scopeSatisfies(["write"], "self")).toBe(true);
		expect(scopeSatisfies(["read"], "self")).toBe(true);
		expect(scopeSatisfies([], "self")).toBe(false);
		expect(scopeSatisfies(["read"], "write")).toBe(false);
		expect(scopeSatisfies(["write"], "read")).toBe(false);
	});
});

describe("bound device identity exemptions", () => {
	test("2FA management routes bypass binding scope while other writes still fail", async () => {
		const credential = {
			kind: "device" as const,
			device: deviceRecord({ workspaceId: "ws-bound" }, ["read", "write"]),
		};
		const url = new URL("http://127.0.0.1:43143/api/auth/2fa/enroll");
		const req = new Request(url.toString(), { method: "POST" });
		for (const pathname of [
			"/api/auth/2fa/enroll",
			"/api/auth/2fa/confirm",
			"/api/auth/2fa/disable",
			"/api/auth/2fa/recovery/regenerate",
			"/api/auth/2fa/policy",
			"/api/auth/2fa/verify",
		]) {
			const decision = await bindingDecision(
				credential,
				pathname,
				new URL(`http://127.0.0.1:43143${pathname}`),
				req,
			);
			expect(decision.allowed).toBe(true);
		}
		const writeDecision = await bindingDecision(credential, "/api/web-config", url, req);
		expect(writeDecision.allowed).toBe(false);
	});
});

describe("device scopes against the real gateway", () => {
	test("a write-only bound device can verify, and its management route enforces fresh step-up", async () => {
		const issued = await deviceRegistry().issue({
			label: "bound-write",
			platform: "web",
			scopes: ["write"],
			binding: { workspaceId: "ws-bound" },
		});
		const headers = { authorization: `Bearer ${issued.token}`, "content-type": "application/json" };

		// Bound write-only device: status read is outside its scope, but the
		// self verify route must work and is not blocked by binding scope.
		const status = await request("/api/auth/2fa", { headers });
		expect(status.status).toBe(403);
		expect(await status.json()).toEqual({ error: "insufficient_scope" });

		const blockedEnroll = await request("/api/auth/2fa/enroll", { method: "POST", headers });
		expect(blockedEnroll.status).toBe(403);
		expect(await blockedEnroll.json()).toMatchObject({ error: "totp_required" });

		const verify = await request("/api/auth/2fa/verify", {
			method: "POST",
			headers,
			body: JSON.stringify({ code: totp(secret) }),
		});
		expect(verify.status).toBe(200);
		expect(await verify.json()).toMatchObject({ ok: true });

		// Fresh step-up grant + binding exemption reach the handler and succeed.
		const enroll = await request("/api/auth/2fa/enroll", { method: "POST", headers });
		expect(enroll.status).toBe(200);
		expect(await enroll.json()).toMatchObject({ secret: expect.any(String), recoveryCodes: expect.any(Array) });
	});

	test("a read-only device reads status but cannot mutate or verify into a write grant", async () => {
		const issued = await deviceRegistry().issue({ label: "reader", platform: "web", scopes: ["read"] });
		const headers = { authorization: `Bearer ${issued.token}`, "content-type": "application/json" };

		const status = await request("/api/auth/2fa", { headers });
		expect(status.status).toBe(200);
		expect(await status.json()).toMatchObject({ required: true, verified: false });

		// Self routes accept read scope, so verify is reachable; an invalid code
		// is rejected by the handler, not by insufficient_scope.
		const verify = await request("/api/auth/2fa/verify", {
			method: "POST",
			headers,
			body: JSON.stringify({ code: "000000" }),
		});
		expect(verify.status).toBe(401);
		expect(await verify.json()).toEqual({ error: "invalid_code" });

		const enroll = await request("/api/auth/2fa/enroll", { method: "POST", headers });
		expect(enroll.status).toBe(403);
		expect(await enroll.json()).toEqual({ error: "insufficient_scope" });
	});
});
