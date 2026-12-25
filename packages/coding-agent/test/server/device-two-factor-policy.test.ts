/**
 * ADR-0201 S2b: per-device two-factor policy.
 *
 * `inherit` keeps the machine-wide behavior; `required` demands a TOTP grant
 * for that device even when the global policy is off. There is no `off`: a
 * device may tighten the gate, never weaken it. A required device with no
 * enrolled secret fails closed with an explicit reason.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { __resetDirsFromEnvForTests } from "@linxiraos/pi-utils";
import { DeviceRegistry, deviceRegistry, setDeviceRegistryForTest } from "../../src/server/auth/device-registry";
import { sessionStore, setSessionStoreForTest } from "../../src/server/auth/session-store";
import { totp } from "../../src/server/auth/totp";
import {
	resetTwoFactorGrantsForTests,
	guardGatewayTwoFactor,
	guardPagesTwoFactor,
} from "../../src/server/auth/two-factor-auth";
import { setTwoFactorStoreForTest } from "../../src/server/auth/two-factor-store";
import { setGatewayDraining } from "../../src/server/web-gateway/draining";
import { resetRemoteAccessForTests } from "../../src/server/web-gateway/remote-access";
import { webGatewayFetch } from "../../src/server/web-gateway";
import { PagesHost, PagesOperations } from "../../src/server/pages-host";
import { handleDeviceTwoFactorPut } from "../../src/server/auth/device-auth";

const REMOTE_ADDR = "203.0.113.10";
const MACHINE_TOKEN = "machine-token-for-s2";
let tempRoot = "";
let previousAgentDir: string | undefined;

function gateway(pathname: string, init: RequestInit = {}, remoteAddr = REMOTE_ADDR): Promise<Response> {
	return webGatewayFetch(new Request(`http://127.0.0.1:43143${pathname}`, init), remoteAddr);
}

function jsonInit(body: unknown, method = "PUT"): RequestInit {
	return {
		method,
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	};
}

function headersFor(token?: string): Record<string, string> {
	return { "content-type": "application/json", ...(token === undefined ? {} : { authorization: `Bearer ${token}` }) };
}

/** A representative ordinary write; the 2FA gate runs before the handler. */
async function writeProbe(
	remoteAddr = REMOTE_ADDR,
	token?: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
	const response = await gateway(
		"/api/settings",
		{ method: "PUT", headers: headersFor(token), body: "{}" },
		remoteAddr,
	);
	return { status: response.status, body: (await response.json().catch(() => ({}))) as Record<string, unknown> };
}

/** The gate passed and the settings handler saw the body (its 400 is expected). */
function expectSettingsReached(result: { status: number; body: Record<string, unknown> }): void {
	expect(result.status).toBe(400);
	expect(String(result.body.error)).toContain("Unknown setting path");
}

async function localRequest(pathname: string, init: RequestInit = {}): Promise<Response> {
	return gateway(pathname, init, "127.0.0.1");
}

async function enroll2fa(): Promise<string> {
	const enroll = await localRequest("/api/auth/2fa/enroll", { method: "POST" });
	expect(enroll.status).toBe(200);
	const { secret } = (await enroll.json()) as { secret: string };
	const confirm = await localRequest("/api/auth/2fa/confirm", jsonInit({ code: totp(secret) }, "POST"));
	expect(confirm.status).toBe(200);
	return secret;
}

async function verifyDevice(token: string, secret: string): Promise<void> {
	const response = await gateway("/api/auth/2fa/verify", {
		method: "POST",
		headers: headersFor(token),
		body: JSON.stringify({ code: totp(secret) }),
	});
	expect(response.status).toBe(200);
}

beforeEach(() => {
	previousAgentDir = process.env.ZETA_CODING_AGENT_DIR;
	tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-s2-policy-"));
	process.env.ZETA_CODING_AGENT_DIR = path.join(tempRoot, "agent");
	fs.mkdirSync(process.env.ZETA_CODING_AGENT_DIR, { recursive: true });
	__resetDirsFromEnvForTests();
	setDeviceRegistryForTest(undefined);
	setTwoFactorStoreForTest(undefined);
	setSessionStoreForTest(undefined);
	resetTwoFactorGrantsForTests();
	resetRemoteAccessForTests();
	setGatewayDraining(false);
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
		// SQLite/file-lock cleanup on Windows is best-effort in temp.
	}
});

describe("device two-factor policy store", () => {
	test("defaults to inherit and round-trips an explicit required policy", async () => {
		const filePath = path.join(tempRoot, "devices.json");
		const registry = new DeviceRegistry(filePath);
		const inherited = await registry.issue({ label: "phone" });
		expect(inherited.device.twoFactor).toBe("inherit");

		const required = await registry.issue({ label: "admin phone", twoFactor: "required" });
		expect(required.device.twoFactor).toBe("required");

		const stored = JSON.parse(await fs.promises.readFile(filePath, "utf8")) as {
			devices: Array<Record<string, unknown>>;
		};
		expect(stored.devices.find(row => row.id === required.device.id)?.twoFactor).toBe("required");
		expect(stored.devices.find(row => row.id === inherited.device.id)).not.toHaveProperty("twoFactor");

		const reread = await new DeviceRegistry(filePath).list();
		expect(reread.find(row => row.id === required.device.id)?.twoFactor).toBe("required");
		expect(reread.find(row => row.id === inherited.device.id)?.twoFactor).toBe("inherit");
	});

	test("setter is idempotent, refuses invalid policies and drops a damaged stored value", async () => {
		const filePath = path.join(tempRoot, "devices.json");
		const registry = new DeviceRegistry(filePath);
		const issued = await registry.issue({ label: "phone" });

		expect(await registry.setTwoFactorPolicy(issued.device.id, "required")).toMatchObject({
			found: true,
			updated: true,
			device: { twoFactor: "required" },
		});
		expect(await registry.setTwoFactorPolicy(issued.device.id, "required")).toMatchObject({
			found: true,
			updated: false,
		});
		expect(await registry.setTwoFactorPolicy(issued.device.id, "inherit")).toMatchObject({
			updated: true,
			device: { twoFactor: "inherit" },
		});
		expect(await registry.setTwoFactorPolicy("dev_missing", "required")).toEqual({ found: false, updated: false });
		expect(registry.setTwoFactorPolicy(issued.device.id, "off" as never)).rejects.toThrow(
			"invalid_two_factor_policy",
		);

		// A damaged policy is not "inherit": the record drops rather than letting
		// a hand-edited `off` become an unrestricted device.
		await fs.promises.writeFile(
			filePath,
			JSON.stringify({
				version: 1,
				devices: [
					{
						id: "dev_bad",
						label: "bad",
						platform: "web",
						scopes: ["read"],
						twoFactor: "off",
						tokenHash: "a".repeat(64),
						createdAt: new Date().toISOString(),
						lastSeenAt: null,
						totpVerifiedAt: null,
						revokedAt: null,
					},
				],
			}),
			"utf8",
		);
		expect(await new DeviceRegistry(filePath).list()).toEqual([]);
	});
});

describe("gate inheritance and opt-in", () => {
	test("legacy machine, inherit device and local caller keep the global-off behavior", async () => {
		fs.writeFileSync(
			path.join(process.env.ZETA_CODING_AGENT_DIR!, "web.yml"),
			`remote:\n  token: ${MACHINE_TOKEN}\n`,
			"utf8",
		);
		expectSettingsReached(await writeProbe(REMOTE_ADDR, MACHINE_TOKEN));

		const device = await deviceRegistry().issue({ label: "inherit", scopes: ["write"] });
		expectSettingsReached(await writeProbe(REMOTE_ADDR, device.token));

		expectSettingsReached(await writeProbe("127.0.0.1"));
	});

	test("a required device fails closed when no secret is enrolled", async () => {
		const required = await deviceRegistry().issue({ label: "required", scopes: ["write"], twoFactor: "required" });
		const denied = await writeProbe(REMOTE_ADDR, required.token);
		expect(denied.status).toBe(403);
		expect(denied.body).toMatchObject({ error: "two_factor_required", reason: "not_enrolled", retryable: false });

		// Another inherit device and the local machine are unaffected.
		const inherited = await deviceRegistry().issue({ label: "inherit", scopes: ["write"] });
		expectSettingsReached(await writeProbe(REMOTE_ADDR, inherited.token));
		expectSettingsReached(await writeProbe("127.0.0.1"));
	});

	test("required demands a grant even while the global policy is off", async () => {
		const secret = await enroll2fa();
		const required = await deviceRegistry().issue({ label: "required", scopes: ["write"], twoFactor: "required" });
		const inherited = await deviceRegistry().issue({ label: "inherit", scopes: ["write"] });

		const denied = await writeProbe(REMOTE_ADDR, required.token);
		expect(denied.status).toBe(403);
		expect(denied.body).toMatchObject({ error: "totp_required" });

		// Enrolling a secret does not turn the global policy on: inherit stays open.
		expectSettingsReached(await writeProbe(REMOTE_ADDR, inherited.token));

		await verifyDevice(required.token, secret);
		expectSettingsReached(await writeProbe(REMOTE_ADDR, required.token));
	});

	test("inherit follows the global required policy and local stays exempt", async () => {
		const secret = await enroll2fa();
		const policy = await localRequest("/api/auth/2fa/policy", jsonInit({ required: true }));
		expect(policy.status).toBe(200);
		const inherited = await deviceRegistry().issue({ label: "inherit", scopes: ["write"] });
		const denied = await writeProbe(REMOTE_ADDR, inherited.token);
		expect(denied.status).toBe(403);
		expect(denied.body).toMatchObject({ error: "totp_required" });

		await verifyDevice(inherited.token, secret);
		expectSettingsReached(await writeProbe(REMOTE_ADDR, inherited.token));
		expectSettingsReached(await writeProbe("127.0.0.1"));
	});

	test("a grant is scoped to one device and does not cover another", async () => {
		const secret = await enroll2fa();
		const first = await deviceRegistry().issue({ label: "first", scopes: ["write"], twoFactor: "required" });
		const second = await deviceRegistry().issue({ label: "second", scopes: ["write"], twoFactor: "required" });
		await verifyDevice(first.token, secret);

		expectSettingsReached(await writeProbe(REMOTE_ADDR, first.token));
		const other = await writeProbe(REMOTE_ADDR, second.token);
		expect(other.status).toBe(403);
		expect(other.body).toMatchObject({ error: "totp_required" });
	});

	test("a legacy peer-address grant does not authorize a device", async () => {
		fs.writeFileSync(
			path.join(process.env.ZETA_CODING_AGENT_DIR!, "web.yml"),
			`remote:\n  token: ${MACHINE_TOKEN}\n`,
			"utf8",
		);
		const secret = await enroll2fa();
		const device = await deviceRegistry().issue({ label: "device", scopes: ["write"], twoFactor: "required" });
		await verifyDevice(MACHINE_TOKEN, secret);

		const denied = await writeProbe(REMOTE_ADDR, device.token);
		expect(denied.status).toBe(403);
		expect(denied.body).toMatchObject({ error: "totp_required" });

		// The machine token itself still uses its peer grant.
		expectSettingsReached(await writeProbe(REMOTE_ADDR, MACHINE_TOKEN));
	});

	test("a device-bound pages session follows the device policy", async () => {
		const host = new PagesHost(new PagesOperations());
		const pair = await host.handle(
			new Request("http://127.0.0.1:43143/api/v1/pair", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ code: host.pairingCode, device: { label: "phone" } }),
			}),
			"127.0.0.1",
		);
		expect(pair.status).toBe(200);
		const { device } = (await pair.json()) as { device: { id: string } };
		const cookie = (pair.headers.get("set-cookie") ?? "").split(";")[0]!;
		await deviceRegistry().setTwoFactorPolicy(device.id, "required");

		// The page cookie resolves to the same device record; the command gate
		// must consult its policy, not only the global flag (which is off).
		const denied = await host.handle(
			new Request("http://127.0.0.1:43143/api/v1/command", {
				method: "POST",
				headers: { cookie, "content-type": "application/json" },
				body: "{}",
			}),
			REMOTE_ADDR,
		);
		expect(denied.status).toBe(403);
		expect(await denied.json()).toMatchObject({ error: "two_factor_required", reason: "not_enrolled" });
	});

	test("the Pages command gate and direct guard calls resolve the calling device", async () => {
		const required = await deviceRegistry().issue({ label: "required", scopes: ["write"], twoFactor: "required" });
		const inherited = await deviceRegistry().issue({ label: "inherit", scopes: ["write"] });

		const pagesRequired = await guardPagesTwoFactor(
			new Request("http://127.0.0.1:43143/api/v1/command", {
				method: "POST",
				headers: { authorization: `Bearer ${required.token}` },
			}),
			REMOTE_ADDR,
			"/api/v1/command",
		);
		expect(pagesRequired?.status).toBe(403);
		expect(await pagesRequired?.json()).toMatchObject({ error: "two_factor_required", reason: "not_enrolled" });

		const pagesInherited = await guardPagesTwoFactor(
			new Request("http://127.0.0.1:43143/api/v1/command", {
				method: "POST",
				headers: { authorization: `Bearer ${inherited.token}` },
			}),
			REMOTE_ADDR,
			"/api/v1/command",
		);
		expect(pagesInherited).toBeNull();

		const gatewayDirect = await guardGatewayTwoFactor(
			new Request("http://127.0.0.1:43143/api/settings", {
				method: "PUT",
				headers: { authorization: `Bearer ${required.token}` },
			}),
			REMOTE_ADDR,
			"/api/settings",
		);
		expect(gatewayDirect?.status).toBe(403);
		expect(await gatewayDirect?.json()).toMatchObject({ error: "two_factor_required" });
	});
});

describe("policy setter API", () => {
	test("local can opt a device in and the gate then fails closed without a secret", async () => {
		const device = await deviceRegistry().issue({ label: "phone", scopes: ["write"] });
		const set = await localRequest(
			`/api/remote/devices/${device.device.id}/two-factor`,
			jsonInit({ policy: "required" }),
		);
		expect(set.status).toBe(200);
		expect(await set.json()).toMatchObject({ ok: true, updated: true, device: { twoFactor: "required" } });

		const denied = await writeProbe(REMOTE_ADDR, device.token);
		expect(denied.status).toBe(403);
		expect(denied.body).toMatchObject({ error: "two_factor_required", reason: "not_enrolled" });

		const revert = await localRequest(
			`/api/remote/devices/${device.device.id}/two-factor`,
			jsonInit({ policy: "inherit" }),
		);
		expect(revert.status).toBe(200);
		expectSettingsReached(await writeProbe(REMOTE_ADDR, device.token));
	});

	test("read-only devices cannot set policy, and no off value exists", async () => {
		const readOnly = await deviceRegistry().issue({ label: "read", scopes: ["read"] });
		const denied = await gateway(`/api/remote/devices/${readOnly.device.id}/two-factor`, {
			method: "PUT",
			headers: headersFor(readOnly.token),
			body: JSON.stringify({ policy: "required" }),
		});
		expect(denied.status).toBe(403);
		expect(await denied.json()).toMatchObject({ error: "insufficient_scope" });

		const target = await deviceRegistry().issue({ label: "phone", scopes: ["write"] });
		const off = await localRequest(`/api/remote/devices/${target.device.id}/two-factor`, jsonInit({ policy: "off" }));
		expect(off.status).toBe(400);
		expect(await off.json()).toMatchObject({ error: "expected_policy_inherit_or_required" });
	});

	test("a remote write device needs a fresh step-up, not just a write scope", async () => {
		const device = await deviceRegistry().issue({ label: "phone", scopes: ["write"] });
		const target = await deviceRegistry().issue({ label: "target", scopes: ["write"] });

		// No enrolled secret: remote callers cannot approve at all.
		const blocked = await gateway(`/api/remote/devices/${target.device.id}/two-factor`, {
			method: "PUT",
			headers: headersFor(device.token),
			body: JSON.stringify({ policy: "required" }),
		});
		expect(blocked.status).toBe(403);
		expect(await blocked.json()).toMatchObject({ error: "local_required" });

		const secret = await enroll2fa();
		const stepUp = await gateway(`/api/remote/devices/${target.device.id}/two-factor`, {
			method: "PUT",
			headers: headersFor(device.token),
			body: JSON.stringify({ policy: "required" }),
		});
		expect(stepUp.status).toBe(403);
		expect(await stepUp.json()).toMatchObject({ error: "totp_required", stepUp: true });

		await verifyDevice(device.token, secret);
		const approved = await gateway(`/api/remote/devices/${target.device.id}/two-factor`, {
			method: "PUT",
			headers: headersFor(device.token),
			body: JSON.stringify({ policy: "required" }),
		});
		expect(approved.status).toBe(200);
		expect(await approved.json()).toMatchObject({ device: { twoFactor: "required" } });
	});

	test("a required policy cannot be relaxed without a fresh step-up", async () => {
		const secret = await enroll2fa();
		const target = await deviceRegistry().issue({ label: "target", scopes: ["write"], twoFactor: "required" });
		const caller = await deviceRegistry().issue({ label: "caller", scopes: ["write"] });

		const denied = await gateway(`/api/remote/devices/${target.device.id}/two-factor`, {
			method: "PUT",
			headers: headersFor(caller.token),
			body: JSON.stringify({ policy: "inherit" }),
		});
		expect(denied.status).toBe(403);
		expect(await denied.json()).toMatchObject({ error: "totp_required", stepUp: true });

		await verifyDevice(caller.token, secret);
		const allowed = await gateway(`/api/remote/devices/${target.device.id}/two-factor`, {
			method: "PUT",
			headers: headersFor(caller.token),
			body: JSON.stringify({ policy: "inherit" }),
		});
		expect(allowed.status).toBe(200);
		expect(await allowed.json()).toMatchObject({ device: { twoFactor: "inherit" } });
	});

	test("a read-only pages session cannot change policy even when the handler is called directly", async () => {
		const readOnly = await deviceRegistry().issue({ label: "read", scopes: ["read"] });
		const target = await deviceRegistry().issue({ label: "target", scopes: ["write"] });
		const session = await sessionStore().create({ deviceId: readOnly.device.id });
		const response = await handleDeviceTwoFactorPut(
			new Request(`http://127.0.0.1:43143/api/remote/devices/${target.device.id}/two-factor`, {
				method: "PUT",
				headers: { cookie: `pages_session=${session.id}`, "content-type": "application/json" },
				body: JSON.stringify({ policy: "required" }),
			}),
			target.device.id,
			REMOTE_ADDR,
		);
		expect(response.status).toBe(403);
		expect(await response.json()).toMatchObject({ error: "insufficient_scope" });
	});

	test("unknown device and malformed bodies answer without changing anything", async () => {
		const unknown = await localRequest("/api/remote/devices/dev_missing/two-factor", jsonInit({ policy: "inherit" }));
		expect(unknown.status).toBe(404);

		const device = await deviceRegistry().issue({ label: "phone", scopes: ["write"] });
		const missing = await localRequest(`/api/remote/devices/${device.device.id}/two-factor`, jsonInit({}));
		expect(missing.status).toBe(400);

		const invalid = await localRequest(
			`/api/remote/devices/${device.device.id}/two-factor`,
			jsonInit({ policy: "required" }, "POST"),
		);
		expect(invalid.status).toBe(405);
	});
});
