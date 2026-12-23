/**
 * `serve --stats-only` / `--web-only` mode split (SERV-1):
 *
 * - stats-only binds only the Stats Dashboard (no HTTP front door / pages);
 * - web-only binds the front door + JSON API and answers stats routes with an
 *   explicit disabled error instead of proxying to an unbound port.
 *
 * Exercises real listeners on freshly allocated isolated ports with a temp
 * config root; probes the JSON identity/stats APIs, never the HTML placeholder.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { __resetDirsFromEnvForTests } from "@linxiraos/pi-utils";
import { allocateLoopbackPorts } from "../../src/backend/own-host";
import { resetSettingsForTest } from "../../src/config/settings";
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
	tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-serve-modes-"));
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
});

afterAll(() => {
	for (const key of ENV_KEYS) setEnv(key, undefined);
	__resetDirsFromEnvForTests();
	resetSettingsForTest();
	if (tempRoot) {
		try {
			fs.rmSync(tempRoot, { recursive: true, force: true });
		} catch {
			// Windows may keep the stats SQLite handle briefly; temp only.
		}
	}
});

async function refused(url: string): Promise<boolean> {
	try {
		const response = await fetch(url, { signal: AbortSignal.timeout(1_000) });
		await response.body?.cancel();
		return false;
	} catch {
		return true;
	}
}

describe("serve mode flags", () => {
	test("--stats-only starts Stats and does not bind the HTTP front door", async () => {
		const ports = await allocateLoopbackPorts();
		instance = await startZetaServer({
			port: ports.webPort,
			statsPort: ports.statsPort,
			gatewayPort: ports.gatewayPort,
			statsOnly: true,
			noBrowser: true,
			channels: false,
		});
		const stats = await fetch(`http://127.0.0.1:${ports.statsPort}/api/stats/models`, {
			signal: AbortSignal.timeout(5_000),
		});
		expect(stats.status).toBe(200);
		await stats.body?.cancel();
		// The front door (and the gateway listener) must be absent: a fetch must
		// fail rather than receive the HTML placeholder page.
		expect(await refused(`http://127.0.0.1:${ports.webPort}/api/server/identity`)).toBe(true);
		expect(await refused(`http://127.0.0.1:${ports.gatewayPort}/api/server/identity`)).toBe(true);
		// Stats-only publishes no discovery record.
		expect(fs.existsSync(path.join(tempRoot, "serve.json"))).toBe(false);
		expect(fs.existsSync(path.join(tempRoot, "serve", `${process.pid}.json`))).toBe(false);
	}, 30_000);

	test("--web-only serves the JSON API and explicitly disables stats", async () => {
		const ports = await allocateLoopbackPorts();
		instance = await startZetaServer({
			port: ports.webPort,
			statsPort: ports.statsPort,
			gatewayPort: ports.gatewayPort,
			webOnly: true,
			noBrowser: true,
			channels: false,
		});
		const identity = await fetch(`http://127.0.0.1:${ports.webPort}/api/server/identity`, {
			signal: AbortSignal.timeout(5_000),
		});
		expect(identity.status).toBe(200);
		expect(identity.headers.get("content-type") ?? "").toContain("application/json");
		const body = (await identity.json()) as { app?: string; pid?: number };
		expect(body.app).toBe("zeta");
		expect(body.pid).toBe(process.pid);

		const statsRoute = await fetch(`http://127.0.0.1:${ports.webPort}/api/stats/models`, {
			signal: AbortSignal.timeout(5_000),
		});
		expect(statsRoute.status).toBe(503);
		expect(statsRoute.headers.get("content-type") ?? "").toContain("application/json");
		expect(await statsRoute.json()).toMatchObject({ error: "stats_disabled" });

		// The stats listener itself is not bound in web-only mode.
		expect(await refused(`http://127.0.0.1:${ports.statsPort}/api/stats/models`)).toBe(true);
	}, 30_000);
});
