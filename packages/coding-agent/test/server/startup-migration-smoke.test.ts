/**
 * Startup migration smoke: a real CLI `serve --web-only` startup against an
 * isolated temp HOME carrying a legacy `web.yml` (channel platform blocks +
 * remote.sessionMappings) and a stale plugin lockfile entry.
 *
 * Asserts the process boots without crashing, answers its identity endpoint,
 * migrates `web.yml` in place (keeping a backup), and lets plugin discovery
 * ignore the stale lockfile-only plugin.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { YAML } from "bun";
import { __resetDirsFromEnvForTests, setAgentDir } from "@linxiraos/pi-utils";
import { allocateLoopbackPorts } from "../../src/backend/own-host";
import { clearClaudePluginRootsCache } from "../../src/discovery/helpers";
import { getEnabledPlugins } from "../../src/extensibility/plugins/loader";
import { resetSettingsForTest } from "../../src/config/settings";

const REPO_ROOT = path.resolve(import.meta.dir, "../../../..");
const CLI_ENTRY = path.join(REPO_ROOT, "packages/coding-agent/src/cli.ts");
const ENV_KEYS = [
	"HOME",
	"USERPROFILE",
	"ZETA_CONFIG_DIR",
	"ZETA_CODING_AGENT_DIR",
	"ZETA_TRASH_DIR",
	"ZETA_DEFAULT_WORKSPACE",
	"ZETA_SERVE_REGISTRY",
	"ZETA_SERVE_INSTANCE_DIR",
	"ZETA_ROOMS_DB",
	"ZETA_BUILTIN_PLUGINS_DIR",
	"ZETA_OFFICIAL_SKILLS_DIR",
	"ZETA_PROFILE",
	"PI_PROFILE",
	"XDG_DATA_HOME",
	"XDG_STATE_HOME",
	"XDG_CACHE_HOME",
	"XDG_CONFIG_HOME",
] as const;

const previousEnv = new Map<string, string | undefined>();
let tempRoot = "";
let home = "";
let agentDir = "";
let projectDir = "";
let workspaceDir = "";
let pluginsDir = "";

function childEnv(extra: Record<string, string> = {}): Record<string, string> {
	const env: Record<string, string | undefined> = { ...process.env, ...extra };
	for (const key of ENV_KEYS) {
		if (key in extra) continue;
		delete env[key];
	}
	env.HOME = home;
	env.USERPROFILE = home;
	env.ZETA_CODING_AGENT_DIR = agentDir;
	env.ZETA_TRASH_DIR = path.join(tempRoot, "trash");
	env.ZETA_DEFAULT_WORKSPACE = workspaceDir;
	env.ZETA_SERVE_REGISTRY = path.join(tempRoot, "serve.json");
	env.ZETA_SERVE_INSTANCE_DIR = path.join(tempRoot, "serve");
	env.ZETA_ROOMS_DB = path.join(tempRoot, "rooms.db");
	env.ZETA_BUILTIN_PLUGINS_DIR = path.join(tempRoot, "no-builtin-plugins");
	env.ZETA_OFFICIAL_SKILLS_DIR = path.join(tempRoot, "no-official-skills");
	env.NO_COLOR = "1";
	return env as Record<string, string>;
}

function writeStalePluginFixture(): void {
	pluginsDir = path.join(home, ".zeta", "plugins");
	const nodeModules = path.join(pluginsDir, "node_modules");
	for (const name of ["declared-plugin", "stale-plugin"]) {
		const dir = path.join(nodeModules, name);
		fs.mkdirSync(dir, { recursive: true });
		fs.writeFileSync(
			path.join(dir, "package.json"),
			JSON.stringify({
				name,
				version: "1.0.0",
				zeta: { extensions: ["ext.ts"] },
			}),
		);
		fs.writeFileSync(path.join(dir, "ext.ts"), "export default function noop(): void {}\n");
	}
	fs.writeFileSync(
		path.join(pluginsDir, "package.json"),
		JSON.stringify({ dependencies: { "declared-plugin": "1.0.0" } }),
	);
	fs.writeFileSync(
		path.join(pluginsDir, "zeta-plugins.lock.json"),
		JSON.stringify({
			plugins: {
				"declared-plugin": { version: "1.0.0", enabled: true, enabledFeatures: null },
				"stale-plugin": { version: "1.0.0", enabled: true, enabledFeatures: null },
			},
			settings: {},
		}),
	);
}

beforeAll(() => {
	for (const key of ENV_KEYS) previousEnv.set(key, process.env[key]);
	tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-startup-migration-"));
	home = path.join(tempRoot, "home");
	agentDir = path.join(tempRoot, "agent");
	projectDir = path.join(tempRoot, "project");
	workspaceDir = path.join(tempRoot, "workspace");
	fs.mkdirSync(home, { recursive: true });
	fs.mkdirSync(agentDir, { recursive: true });
	fs.mkdirSync(projectDir, { recursive: true });
	fs.mkdirSync(workspaceDir, { recursive: true });

	process.env.HOME = home;
	process.env.USERPROFILE = home;
	delete process.env.ZETA_CONFIG_DIR;
	process.env.ZETA_CODING_AGENT_DIR = agentDir;
	setAgentDir(agentDir);
	__resetDirsFromEnvForTests();
	resetSettingsForTest();
	clearClaudePluginRootsCache();

	const legacyWebConfig = {
		channels: {
			feishu: {
				enabled: true,
				appId: "cli_legacy_chat",
				appSecret: "secret-legacy",
				allowedChannels: ["oc_legacy_chat"],
				workspaceRoot: workspaceDir,
			},
			wechat: {
				enabled: false,
				token: "wechat-legacy-token",
			},
		},
		remote: {
			sessionMappings: [
				{
					platform: "feishu",
					connectionId: "feishu",
					chatId: "oc_legacy_chat",
					sessionId: "legacy-session",
					workspaceAlias: "main",
				},
			],
		},
	};
	fs.writeFileSync(path.join(agentDir, "web.yml"), `${YAML.stringify(legacyWebConfig, null, 2)}\n`);
	writeStalePluginFixture();
});

afterAll(() => {
	clearClaudePluginRootsCache();
	resetSettingsForTest();
	for (const key of ENV_KEYS) {
		const value = previousEnv.get(key);
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	__resetDirsFromEnvForTests();
	try {
		fs.rmSync(tempRoot, { recursive: true, force: true });
	} catch {
		// A spawned child may hold a handle briefly on Windows.
	}
});

interface CliResult {
	exitCode: number;
	stdout: string;
	stderr: string;
}

async function runCli(args: string[]): Promise<CliResult> {
	const child = Bun.spawn([process.execPath, CLI_ENTRY, ...args], {
		cwd: projectDir,
		env: childEnv(),
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	return { exitCode, stdout, stderr };
}

describe("CLI startup migration smoke", () => {
	test("--version stays healthy with legacy config and stale plugin lock", async () => {
		const result = await runCli(["--version"]);
		expect(result.exitCode).toBe(0);
		expect(result.stdout.trim()).toMatch(/^zetacode\//);
		// Meta flags do not open or rewrite the legacy web config.
		expect(fs.readdirSync(agentDir).filter(name => name.startsWith("web.yml.bak-"))).toEqual([]);
	}, 30_000);

	test("serve --web-only boots, migrates legacy web.yml, and skips stale plugin lock", async () => {
		const ports = await allocateLoopbackPorts();
		const child = Bun.spawn(
			[
				process.execPath,
				CLI_ENTRY,
				"serve",
				"--web-only",
				"--no-channels",
				"--no-browser",
				"--host",
				"127.0.0.1",
				"--web-port",
				String(ports.webPort),
				"--stats-port",
				String(ports.statsPort),
				"--gateway-port",
				String(ports.gatewayPort),
			],
			{
				cwd: projectDir,
				env: childEnv(),
				stdout: "pipe",
				stderr: "pipe",
			},
		);
		const decoder = new TextDecoder();
		let stdout = "";
		let stderr = "";
		const stderrDrain = new Response(child.stderr).text().then(text => {
			stderr = text;
		});
		let ready = false;
		try {
			const reader = child.stdout.getReader();
			while (!ready) {
				const read = await reader.read();
				if (read.done) break;
				stdout += decoder.decode(read.value, { stream: true });
				if (stdout.includes("Pages:") || stdout.includes("Failed to start")) ready = stdout.includes("Pages:");
			}
			reader.releaseLock();
			expect(
				ready,
				`serve did not reach the ready banner (exit ${child.exitCode})\nstdout:\n${stdout}\nstderr:\n${stderr}`,
			).toBe(true);

			const identityResponse = await fetch(`http://127.0.0.1:${ports.webPort}/api/server/identity`, {
				signal: AbortSignal.timeout(5_000),
			});
			expect(identityResponse.status).toBe(200);
			const identity = (await identityResponse.json()) as { app?: string; pid?: number };
			expect(identity.app).toBe("zeta");
			expect(identity.pid).toBe(child.pid);
		} finally {
			if (child.exitCode === null) child.kill();
			await child.exited.catch(() => undefined);
			await stderrDrain;
		}
		expect(stderr).not.toContain("Fatal error");

		// The legacy web.yml was migrated in place with an owner-only backup.
		const webYml = path.join(agentDir, "web.yml");
		const backups = fs.readdirSync(agentDir).filter(name => name.startsWith("web.yml.bak-"));
		expect(backups).toHaveLength(1);
		const migrated = YAML.parse(fs.readFileSync(webYml, "utf8")) as {
			channels?: {
				instances?: Array<{
					id: string;
					platform: string;
					enabled: boolean;
					credentials?: Record<string, unknown>;
				}>;
				feishu?: unknown;
			};
			imAgents?: Array<{ id: string; label?: string }>;
			remote?: {
				imBindings?: Array<{ platform: string; chatId: string; sessionId: string; agentProfileId: string }>;
				sessionMappings?: unknown;
				workspaces?: Array<{ alias: string; path: string }>;
			};
		};
		expect(migrated.channels?.feishu).toBeUndefined();
		const instances = migrated.channels?.instances ?? [];
		expect(instances).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					id: "feishu",
					platform: "feishu",
					enabled: true,
					credentials: expect.objectContaining({ appId: "cli_legacy_chat", appSecret: "secret-legacy" }),
				}),
				expect.objectContaining({ id: "wechat", platform: "wechat", enabled: false }),
			]),
		);
		expect(migrated.imAgents?.map(agent => agent.id)).toEqual(
			expect.arrayContaining(["legacy-feishu", "legacy-wechat"]),
		);
		expect(migrated.remote?.sessionMappings).toBeUndefined();
		expect(migrated.remote?.imBindings).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					platform: "feishu",
					chatId: "oc_legacy_chat",
					sessionId: "legacy-session",
					agentProfileId: "legacy-feishu",
				}),
			]),
		);
		expect(migrated.remote?.workspaces).toEqual(
			expect.arrayContaining([expect.objectContaining({ alias: "legacy-feishu", path: workspaceDir })]),
		);

		// Stale lockfile-only plugin is skipped while the declared plugin loads.
		clearClaudePluginRootsCache();
		const plugins = await getEnabledPlugins(projectDir, { home });
		expect(plugins.map(plugin => plugin.name)).toEqual(["declared-plugin"]);
	}, 45_000);
});
