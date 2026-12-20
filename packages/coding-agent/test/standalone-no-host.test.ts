/**
 * ADR-0139 standalone boundary (IM-1):
 *
 * - standalone `zeta`/`--standalone` runtime settings pages never auto-start a
 *   host (`RuntimeSettingsClient` requires explicit `allowHostStart`);
 * - `ensureHost` defaults IM channels off (explicit opt-in only);
 * - `/2fa status` remains a read-only local status command, not a host call.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { __resetDirsFromEnvForTests } from "@linxiraos/pi-utils";
import { RuntimeSettingsClient } from "../src/modes/components/runtime-settings-client";
import { ensureHost } from "../src/backend/ensure-host";
import type { ServeDiscovery } from "../src/server/serve-registry";
import { BUILTIN_TWO_FACTOR_SLASH_COMMAND } from "../src/slash-commands/builtin-two-factor";
import { readTerminalTwoFactorStatus } from "../src/server/auth/two-factor-status";
import { setTwoFactorStoreForTest } from "../src/server/auth/two-factor-store";

const previousEnv: Record<string, string | undefined> = {};
const ENV_KEYS = [
	"HOME",
	"USERPROFILE",
	"ZETA_CONFIG_DIR",
	"ZETA_CODING_AGENT_DIR",
	"ZETA_SERVE_REGISTRY",
	"ZETA_SERVE_INSTANCE_DIR",
	"ZETA_PROFILE",
	"PI_PROFILE",
	"XDG_DATA_HOME",
	"XDG_STATE_HOME",
	"XDG_CACHE_HOME",
	"XDG_CONFIG_HOME",
];
let tempRoot = "";

const missingDiscovery: ServeDiscovery = {
	identity: null,
	registration: null,
	staleRegistration: null,
	probedUrl: null,
};

beforeAll(() => {
	for (const key of ENV_KEYS) previousEnv[key] = process.env[key];
	tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-standalone-no-host-"));
	const home = path.join(tempRoot, "home");
	fs.mkdirSync(home, { recursive: true });
	process.env.HOME = home;
	process.env.USERPROFILE = home;
	delete process.env.ZETA_CONFIG_DIR;
	process.env.ZETA_CODING_AGENT_DIR = path.join(home, ".zeta", "agent");
	process.env.ZETA_SERVE_REGISTRY = path.join(tempRoot, "serve.json");
	process.env.ZETA_SERVE_INSTANCE_DIR = path.join(tempRoot, "serve");
	delete process.env.ZETA_PROFILE;
	delete process.env.PI_PROFILE;
	delete process.env.XDG_DATA_HOME;
	delete process.env.XDG_STATE_HOME;
	delete process.env.XDG_CACHE_HOME;
	delete process.env.XDG_CONFIG_HOME;
	__resetDirsFromEnvForTests();
});

afterEach(() => {
	setTwoFactorStoreForTest(undefined);
});

afterAll(() => {
	for (const key of ENV_KEYS) {
		if (previousEnv[key] === undefined) delete process.env[key];
		else process.env[key] = previousEnv[key];
	}
	__resetDirsFromEnvForTests();
	try {
		fs.rmSync(tempRoot, { recursive: true, force: true });
	} catch {
		// Temp cleanup on Windows is best-effort.
	}
});

describe("standalone runtime settings no-host", () => {
	test("default client reports the missing serve without calling ensureHost", async () => {
		let ensureHostCalls = 0;
		const client = new RuntimeSettingsClient({
			discoverImpl: async () => missingDiscovery,
			ensureHostImpl: async () => {
				ensureHostCalls += 1;
				throw new Error("must not start the host");
			},
		});
		await expect(client.twoFactorStatus()).rejects.toThrow(/zetacode serve|启动/);
		await expect(client.im()).rejects.toThrow(/zetacode serve|启动/);
		expect(ensureHostCalls).toBe(0);
	});

	test("explicit allowHostStart (attach/zetacode) is the only path that can start a host", async () => {
		let ensureHostCalls = 0;
		const client = new RuntimeSettingsClient({
			allowHostStart: true,
			discoverImpl: async () => missingDiscovery,
			ensureHostImpl: async () => {
				ensureHostCalls += 1;
				throw new Error("boom");
			},
		});
		await expect(client.twoFactorStatus()).rejects.toThrow(/boom/);
		expect(ensureHostCalls).toBe(1);
	});

	test("ensureHost defaults channels off and only forces them when asked", async () => {
		const calls: Array<Record<string, unknown>> = [];
		const options = {
			cwd: tempRoot,
			registrations: () => [],
			isAlive: () => true,
			start: async (input: Record<string, unknown>) => {
				calls.push(input);
				return {
					action: "started",
					spawned: true,
					cleanedStale: false,
					exitCode: 0,
					status: {
						running: true,
						pid: 9001,
						webUrl: "http://127.0.0.1:49001",
						gatewayUrl: "http://127.0.0.1:49003",
						statsUrl: "http://127.0.0.1:49002",
					},
				};
			},
		};
		await ensureHost(options as never);
		await ensureHost({ ...options, channels: true } as never);
		expect(calls[0]).toMatchObject({ channels: false });
		expect(calls[1]).toMatchObject({ channels: true });
	});
});

describe("/2fa status read-only", () => {
	test("prints local secret-free status without starting or reading a host", async () => {
		const status = await readTerminalTwoFactorStatus();
		expect(status).toMatchObject({ available: true, status: { enrolled: false, required: false } });

		let output = "";
		const command = BUILTIN_TWO_FACTOR_SLASH_COMMAND;
		await command.handleTui?.({ name: "2fa", args: "status", text: "/2fa status" }, {
			ctx: {
				presentCommandOutput: (factory: () => string) => {
					output = factory();
				},
			},
		} as never);
		expect(output.length).toBeGreaterThan(0);
		expect(output).toMatch(/Two-factor authentication|二次验证/);
		expect(output).toMatch(/not enrolled|未绑定/);
	});
});
