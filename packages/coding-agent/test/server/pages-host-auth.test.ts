/**
 * Pages Host bootstrap/query auth coverage.
 *
 * Same-origin pages must boot without manual pairing on a plain local install,
 * including when the browser arrives with a stale `pages_session` cookie minted
 * by another loopback port/profile (cookies are shared per host, not per port).
 * With remote access configured, stale/missing cookies must still fail closed.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { __resetDirsFromEnvForTests } from "@linxiraos/pi-utils";
import { resetSettingsForTest } from "../../src/config/settings";
import { resetTwoFactorGrantsForTests } from "../../src/server/auth/two-factor-auth";
import { setSessionStoreForTest } from "../../src/server/auth/session-store";
import {
	PAGES_CSRF_HEADER,
	PAGES_SESSION_COOKIE,
	PagesHost,
	PagesOperations,
	type PagesFamily,
} from "../../src/server/pages-host";
import { resetRemoteAccessForTests } from "../../src/server/web-gateway/remote-access";

const previousEnv: Record<string, string | undefined> = {};
const ENV_KEYS = [
	"HOME",
	"USERPROFILE",
	"ZETA_CONFIG_DIR",
	"ZETA_CODING_AGENT_DIR",
	"ZETA_DEFAULT_WORKSPACE",
	"ZETA_ROOMS_DB",
	"ZETA_PROFILE",
	"PI_PROFILE",
	"XDG_DATA_HOME",
	"XDG_STATE_HOME",
	"XDG_CACHE_HOME",
	"XDG_CONFIG_HOME",
];
let tempRoot = "";
let agentDir = "";

function setEnv(key: string, value: string | undefined): void {
	if (previousEnv[key] === undefined) delete process.env[key];
	else process.env[key] = previousEnv[key];
	if (value !== undefined) process.env[key] = value;
}

beforeAll(() => {
	for (const key of ENV_KEYS) previousEnv[key] = process.env[key];
	tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-pages-host-auth-"));
	const home = path.join(tempRoot, "home");
	agentDir = path.join(home, ".zeta", "agent");
	fs.mkdirSync(agentDir, { recursive: true });
	process.env.HOME = home;
	process.env.USERPROFILE = home;
	delete process.env.ZETA_CONFIG_DIR;
	process.env.ZETA_CODING_AGENT_DIR = agentDir;
	process.env.ZETA_DEFAULT_WORKSPACE = path.join(tempRoot, "workspace");
	process.env.ZETA_ROOMS_DB = path.join(tempRoot, "rooms.db");
	delete process.env.ZETA_PROFILE;
	delete process.env.PI_PROFILE;
	delete process.env.XDG_DATA_HOME;
	delete process.env.XDG_STATE_HOME;
	delete process.env.XDG_CACHE_HOME;
	delete process.env.XDG_CONFIG_HOME;
	__resetDirsFromEnvForTests();
});

afterEach(() => {
	setSessionStoreForTest(undefined);
	resetTwoFactorGrantsForTests();
	resetRemoteAccessForTests();
	fs.rmSync(path.join(agentDir, "web.yml"), { force: true });
});

afterAll(() => {
	for (const key of ENV_KEYS) setEnv(key, undefined);
	__resetDirsFromEnvForTests();
	resetSettingsForTest();
	if (tempRoot) fs.rmSync(tempRoot, { recursive: true, force: true });
});

function testOperations(): PagesOperations {
	return new PagesOperations([
		{
			id: "test",
			queries: {
				"environment.get": async (input: unknown) => ({ received: input }),
			},
		},
	] as unknown as PagesFamily[]);
}

function testHost(): PagesHost {
	return new PagesHost(testOperations(), { pairingCode: "123456" });
}

function request(pathname: string, init: RequestInit = {}): Request {
	return new Request(`http://127.0.0.1:43143${pathname}`, init);
}

function queryRequest(input: unknown, cookie?: string): Request {
	return request("/api/v1/query", {
		method: "POST",
		headers: {
			"content-type": "application/json",
			...(cookie !== undefined ? { cookie } : {}),
		},
		body: JSON.stringify({ queryName: "environment.get", input }),
	});
}

describe("Pages Host local bootstrap and query", () => {
	test("answers /health, bootstraps a local session cookie, and runs a query with it", async () => {
		const host = testHost();
		const health = await host.handle(request("/health"), "127.0.0.1");
		expect(health.status).toBe(200);
		expect(await health.json()).toEqual({ ok: true, protocolVersion: 1 });

		const bootstrap = await host.handle(request("/api/v1/bootstrap"), "127.0.0.1");
		expect(bootstrap.status).toBe(200);
		const setCookie = bootstrap.headers.get("set-cookie") ?? "";
		expect(setCookie).toContain(`${PAGES_SESSION_COOKIE}=`);
		expect(setCookie).toContain("HttpOnly");
		const csrf = bootstrap.headers.get(PAGES_CSRF_HEADER) ?? "";
		expect(csrf.length).toBeGreaterThan(0);
		const payload = (await bootstrap.json()) as {
			contractVersion?: number;
			authority?: { authorityId?: string };
		};
		expect(payload.contractVersion).toBe(2);
		expect(payload.authority?.authorityId ?? "").toStartWith("authority-");

		const cookie = setCookie.split(";")[0]!;
		const query = await host.handle(queryRequest({ marker: "ok" }, cookie), "127.0.0.1");
		expect(query.status).toBe(200);
		expect(await query.json()).toEqual({
			ok: true,
			queryName: "environment.get",
			result: { received: { marker: "ok" } },
		});
	});

	test("recovers a stale/foreign cookie on a plain local install with a fresh session", async () => {
		const host = testHost();
		const stale = `${PAGES_SESSION_COOKIE}=stale-from-another-loopback-profile`;

		// An in-flight read with the stale cookie still has implicit local
		// authority instead of bouncing the page to pairing.
		const read = await host.handle(queryRequest({ before: true }, stale), "127.0.0.1");
		expect(read.status).toBe(200);

		const bootstrap = await host.handle(request("/api/v1/bootstrap", { headers: { cookie: stale } }), "127.0.0.1");
		expect(bootstrap.status).toBe(200);
		const setCookie = bootstrap.headers.get("set-cookie") ?? "";
		expect(setCookie).toContain(`${PAGES_SESSION_COOKIE}=`);
		expect(setCookie).not.toContain("stale-from-another-loopback-profile");
		const csrf = bootstrap.headers.get(PAGES_CSRF_HEADER) ?? "";
		expect(csrf.length).toBeGreaterThan(0);
		await bootstrap.json();

		const fresh = setCookie.split(";")[0]!;
		const query = await host.handle(queryRequest({ after: true }, fresh), "127.0.0.1");
		expect(query.status).toBe(200);
		expect(await query.json()).toEqual({
			ok: true,
			queryName: "environment.get",
			result: { received: { after: true } },
		});
	});

	test("does not grant local authority to a stale or missing cookie once remote access is on", async () => {
		const host = testHost();
		fs.writeFileSync(path.join(agentDir, "web.yml"), "remote:\n  token: test-remote-token\n", "utf8");
		const stale = `${PAGES_SESSION_COOKIE}=stale-from-another-loopback-profile`;

		const staleBootstrap = await host.handle(
			request("/api/v1/bootstrap", { headers: { cookie: stale } }),
			"127.0.0.1",
		);
		expect(staleBootstrap.status).toBe(401);
		await staleBootstrap.body?.cancel();

		const staleQuery = await host.handle(queryRequest({ stale: true }, stale), "127.0.0.1");
		expect(staleQuery.status).toBe(401);
		await staleQuery.body?.cancel();

		const bareBootstrap = await host.handle(request("/api/v1/bootstrap"), "127.0.0.1");
		expect(bareBootstrap.status).toBe(401);
		await bareBootstrap.body?.cancel();
	});
});
