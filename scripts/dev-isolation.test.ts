import { describe, expect, test } from "bun:test";
import * as path from "node:path";

import {
	applyDevIsolationEnv,
	DEV_CONFIG_DIR,
	DEV_PORTS,
	DEV_PROFILE,
	GAPS,
	isInside,
	PRODUCTION_PORTS,
	resolveDevIsolation,
	verifyDevIsolation,
} from "./dev-isolation";

const homeDir = path.resolve(process.platform === "win32" ? "C:/Users/dev-user" : "/home/dev-user");
const repoRoot = path.resolve(process.platform === "win32" ? "C:/src/zeta" : "/src/zeta");
const isolation = resolveDevIsolation({ homeDir, repoRoot });

describe("resolveDevIsolation", () => {
	test("pins the dev config root, profile, agent dir, and pages", () => {
		expect(isolation.configRoot).toBe(path.join(homeDir, DEV_CONFIG_DIR));
		expect(isolation.profileRoot).toBe(path.join(isolation.configRoot, "profiles", DEV_PROFILE));
		expect(isolation.agentDir).toBe(path.join(isolation.profileRoot, "agent"));
		expect(isolation.serveInstanceDir).toBe(path.join(isolation.configRoot, "serve"));
		expect(isolation.tabsFile).toBe(path.join(isolation.profileRoot, "serve", "state", "tabs.json"));
		expect(isolation.pagesDir).toBe(path.join(repoRoot, "terminal", "dist", "zeta-pages"));
		expect(isolation.pagesViteConfig).toBe(
			path.join(repoRoot, "terminal", "frontend", "zeta-pages", "vite.config.ts"),
		);
		expect(isolation.env.ZETA_CONFIG_DIR).toBe(DEV_CONFIG_DIR);
		expect(isolation.env.ZETA_PROFILE).toBe(DEV_PROFILE);
		expect(isolation.env.ZETA_CODING_AGENT_DIR).toBe(isolation.agentDir);
		expect(isolation.env.ZETA_SERVE_INSTANCE_DIR).toBe(isolation.serveInstanceDir);
		expect(isolation.env.ZETA_PAGES_DIR).toBe(isolation.pagesDir);
	});

	test("keeps every state path out of the production root", () => {
		const productionRoot = path.join(homeDir, ".zeta");
		for (const value of [
			isolation.serveRegistry,
			isolation.serveInstanceDir,
			isolation.tabsFile,
			isolation.statsDb,
			isolation.trashDir,
			isolation.workspaceDir,
			isolation.desktopUserData,
			isolation.agentDir,
		]) {
			expect(isInside(value, isolation.configRoot)).toBe(true);
			expect(isInside(value, productionRoot)).toBe(false);
		}
		expect(isInside(isolation.pagesDir, repoRoot)).toBe(true);
		expect(isInside(isolation.pagesDir, productionRoot)).toBe(false);
	});

	test("uses dedicated ports", () => {
		expect(isolation.ports).toEqual({ ...DEV_PORTS });
		expect(new Set(Object.values(isolation.ports)).size).toBe(4);
		for (const port of Object.values(isolation.ports)) {
			expect(Object.values(PRODUCTION_PORTS)).not.toContain(port);
		}
		expect(isolation.env.ZETA_WEB_PORT).toBe(String(DEV_PORTS.web));
		expect(isolation.env.ZETA_STATS_PORT).toBe(String(DEV_PORTS.stats));
		expect(isolation.env.ZETA_WEB_GATEWAY_PORT).toBe(String(DEV_PORTS.gateway));
		expect(isolation.env.ZETA_GATEWAY_URL).toBe(isolation.urls.gateway);
		expect(isolation.env.ZETA_PAGES_DEV_PORT).toBe(String(DEV_PORTS.pages));
		expect(isolation.env.ZETA_PAGES_PROXY_TARGET).toBe(isolation.urls.web);
	});

	test("passes the guard", () => {
		expect(verifyDevIsolation(isolation)).toEqual([]);
	});
});

describe("applyDevIsolationEnv", () => {
	test("overrides production pointers and removes sharing-prone keys", () => {
		const env = applyDevIsolationEnv(isolation, {
			PATH: "/usr/bin",
			PI_NATIVES_DIR: path.join(homeDir, ".zeta", "agent", "natives"),
			PI_PROFILE: "work",
			ZETA_WORKTREE_DIR: path.join(homeDir, ".zeta", "wt"),
			ZETA_SESSION_TABS_FILE: path.join(homeDir, ".zeta", "serve", "state", "tabs.json"),
			ZETA_AGENT_PAGES_DIR: path.join(homeDir, ".zeta", "pages"),
			ZETA_ROOMS_DB: path.join(homeDir, ".zeta", "rooms.db"),
			ZETA_MESH_ROOT: path.join(homeDir, ".zeta", "mesh"),
			ZETA_BACKEND_AUDIT_FILE: path.join(homeDir, ".zeta", "audit.log"),
			ZETA_BLOB_BROKER_SOCKET: path.join(homeDir, ".zeta", "blob.sock"),
			ZETA_OWN_INSTANCE_ROOT: path.join(homeDir, ".zeta", "own"),
			ZETA_BROWSER_CDP_URL: "http://127.0.0.1:9222",
			ZETA_STUDIO_PAIRING_CODE: "production-code",
			ZETA_SERVE_COMMAND: "production-serve",
			XDG_DATA_HOME: path.join(homeDir, ".local", "share"),
			ZETA_AUTH_BROKER_URL: "http://broker.example:8765",
		});

		expect(env.PATH).toBe("/usr/bin");
		for (const key of isolation.clearedEnv) expect(env[key]).toBeUndefined();
		expect(env.ZETA_PAGES_DIR).toBe(isolation.pagesDir);
		expect(env.ZETA_WEB_PORT).toBe(String(DEV_PORTS.web));
		expect(env.ZETA_STATS_PORT).toBe(String(DEV_PORTS.stats));
		expect(env.ZETA_SERVE_INSTANCE_DIR).toBe(isolation.serveInstanceDir);
		// Credentials are intentionally inherited: the broker is not dev state.
		expect(env.ZETA_AUTH_BROKER_URL).toBe("http://broker.example:8765");
	});
});

describe("verifyDevIsolation", () => {
	test("rejects production ports", () => {
		const failures = verifyDevIsolation({
			...isolation,
			ports: { ...isolation.ports, web: PRODUCTION_PORTS.web },
			env: { ...isolation.env, ZETA_WEB_GATEWAY_PORT: String(isolation.ports.gateway) },
		});
		expect(failures.some(failure => failure.includes("collides with an installed Zeta"))).toBe(true);
	});

	test("rejects a dev root nested under the production root", () => {
		const configRoot = path.join(homeDir, ".zeta");
		const failures = verifyDevIsolation({ ...isolation, configRoot, agentDir: path.join(configRoot, "agent") });
		expect(failures.some(failure => failure.includes("production root"))).toBe(true);
	});

	test("rejects pages outside the checkout", () => {
		const pagesDir = path.join(homeDir, ".zeta", "zeta-pages");
		const failures = verifyDevIsolation({ ...isolation, pagesDir });
		expect(failures.some(failure => failure.includes("pages dir escapes the checkout"))).toBe(true);
		expect(failures.some(failure => failure.includes("pages dir is inside the production root"))).toBe(true);
	});
});

describe("audited gaps", () => {
	test("stats.db has no environment override and is isolated by the config root", () => {
		const gap = GAPS.find(entry => entry.key === "stats-db");
		expect(gap).toBeDefined();
		expect(isolation.env.ZETA_STATS_DB).toBeUndefined();
		expect(isolation.statsDb).toBe(path.join(isolation.profileRoot, "stats.db"));
	});

	test("path containment is segment-safe", () => {
		expect(isInside(path.join(homeDir, ".zeta-dev"), path.join(homeDir, ".zeta"))).toBe(false);
		expect(isInside(path.join(homeDir, ".zeta-dev", "stats.db"), path.join(homeDir, ".zeta-dev"))).toBe(true);
	});
});
