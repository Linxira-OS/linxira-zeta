/**
 * `zeta` vs `zetacode` startup semantics.
 *
 * `zeta` is the standalone local launcher: every non-meta invocation resolves
 * to `--standalone`, never discovers or attaches to a Host, and rejects
 * backend/attach flags naming `zetacode`. `zetacode --attach` without a
 * reachable Host or owning session fails with a typed BackendAttachError.
 * Meta flags (`--version`, `--help`) work even with a poisoned web.yml and do
 * not rewrite it. All spawns use temp HOME/ZETA dirs.
 */
import { afterAll, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { VERSION } from "@linxiraos/pi-utils";
import { BackendAttachError, backendAttachIntent, resolveStartupTransport } from "../src/backend/attach-intent";
import { parseArgs } from "../src/cli/args";
import { CliUsageError } from "../src/cli/usage-error";
import { resolveInvokedArgv } from "../src/cli";
import type { ServeIdentity } from "../src/server/web-gateway/identity";

const REPO_ROOT = path.resolve(import.meta.dir, "../../..");
const CLI_ENTRY = path.join(REPO_ROOT, "packages/coding-agent/src/cli.ts");
const ZETA_ENTRY = path.join(REPO_ROOT, "packages/coding-agent/src/cli-standalone.ts");
const POISONED_WEB_YAML = "remote:\n  token: [unterminated\n  this: : :\nchannels: {{{ not yaml\n";

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-cli-startup-semantics-"));
const home = path.join(tempRoot, "home");
const agentDir = path.join(tempRoot, "agent");
fs.mkdirSync(home, { recursive: true });
fs.mkdirSync(agentDir, { recursive: true });
fs.writeFileSync(path.join(agentDir, "web.yml"), POISONED_WEB_YAML);

afterAll(() => {
	try {
		fs.rmSync(tempRoot, { recursive: true, force: true });
	} catch {
		// Child processes have exited by now; Windows can still hold a brief handle.
	}
});

function isolatedEnv(): Record<string, string> {
	const env: Record<string, string | undefined> = { ...process.env };
	for (const key of [
		"ZETA_CONFIG_DIR",
		"ZETA_DEFAULT_WORKSPACE",
		"ZETA_SERVE_REGISTRY",
		"ZETA_SERVE_INSTANCE_DIR",
		"ZETA_PROFILE",
		"PI_PROFILE",
		"XDG_DATA_HOME",
		"XDG_STATE_HOME",
		"XDG_CACHE_HOME",
		"XDG_CONFIG_HOME",
		"ZETA_BUILTIN_PLUGINS_DIR",
		"ZETA_OFFICIAL_SKILLS_DIR",
	]) {
		delete env[key];
	}
	env.HOME = home;
	env.USERPROFILE = home;
	env.ZETA_CODING_AGENT_DIR = agentDir;
	env.ZETA_TRASH_DIR = path.join(tempRoot, "trash");
	env.ZETA_SERVE_REGISTRY = path.join(tempRoot, "serve.json");
	env.ZETA_SERVE_INSTANCE_DIR = path.join(tempRoot, "serve");
	env.ZETA_BUILTIN_PLUGINS_DIR = path.join(tempRoot, "no-builtin-plugins");
	env.ZETA_OFFICIAL_SKILLS_DIR = path.join(tempRoot, "no-official-skills");
	env.NO_COLOR = "1";
	return env as Record<string, string>;
}

async function runEntry(entry: string, args: string[]): Promise<{ exitCode: number; stdout: string; stderr: string }> {
	const child = Bun.spawn([process.execPath, entry, ...args], {
		cwd: tempRoot,
		env: isolatedEnv(),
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

function identity(overrides: Partial<ServeIdentity> = {}): ServeIdentity {
	return {
		app: "zeta",
		version: VERSION,
		pid: 424242,
		startedAt: new Date().toISOString(),
		webUrl: "http://127.0.0.1:50001",
		statsUrl: "http://127.0.0.1:50002",
		gatewayUrl: "http://127.0.0.1:50003",
		...overrides,
	};
}

describe("zeta standalone launcher", () => {
	test("bare/invocation shapes become standalone and never discover a Host", async () => {
		for (const argv of [[], ["fix", "the", "bug"], ["-p", "hello"], ["--model", "gpt", "--print", "hi"]]) {
			const resolved = resolveInvokedArgv("zeta", argv);
			expect(resolved[0]).toBe("--standalone");
			const args = parseArgs(resolved);
			expect(args.standalone).toBe(true);
			expect(backendAttachIntent(args, resolved, { interactive: true, backendEnabled: true })).toBeUndefined();

			let discovered = false;
			const transport = await resolveStartupTransport(args, resolved, {
				interactive: true,
				backendEnabled: true,
				discoverAll: async () => {
					discovered = true;
					return [{ baseUrl: "http://127.0.0.1:50003", identity: identity() }];
				},
			});
			expect(transport).toEqual({ kind: "in-process" });
			expect(discovered).toBe(false);
		}
	});

	test("backend/attach flags are rejected with a usage error naming zetacode", () => {
		for (const argv of [
			["--backend"],
			["--backend-own"],
			["--backend-url", "http://127.0.0.1:1"],
			["--attach"],
			["--attach-session", "s1"],
			["--attach-new"],
			["-p", "--backend", "hello"],
		]) {
			let error: unknown;
			try {
				resolveInvokedArgv("zeta", argv);
			} catch (caught) {
				error = caught;
			}
			expect(error).toBeInstanceOf(CliUsageError);
			expect((error as Error).message).toContain("zetacode");
		}
	});

	test("zeta entrypoint --version/--help work with poisoned web.yml", async () => {
		const version = await runEntry(ZETA_ENTRY, ["--version"]);
		expect(version.exitCode).toBe(0);
		expect(version.stdout).toContain(VERSION);
		expect(version.stderr).toBe("");

		const help = await runEntry(ZETA_ENTRY, ["--help"]);
		expect(help.exitCode).toBe(0);
		expect(help.stdout).toContain("USAGE");
		expect(help.stderr).toBe("");

		expect(fs.readFileSync(path.join(agentDir, "web.yml"), "utf8")).toBe(POISONED_WEB_YAML);
	}, 30_000);
});

describe("zetacode attach startup failures", () => {
	test("--attach with no reachable Host fails typed without silently going local", async () => {
		const args = parseArgs(["--attach"]);
		expect(args.attach).toBe(true);
		const registryFile = path.join(tempRoot, "empty-serve.json");
		await expect(
			resolveStartupTransport(args, ["--attach"], {
				interactive: true,
				backendEnabled: false,
				env: { ...process.env, ZETA_SERVE_REGISTRY: registryFile },
				registryFile,
				discoverAll: async () => [],
			}),
		).rejects.toMatchObject({
			name: "BackendAttachError",
			code: "unavailable",
		});
	});

	test("--attach-session missing when several backends are live is session-not-found", async () => {
		const args = parseArgs(["--attach-session", "missing-session"]);
		const targets = [
			{
				baseUrl: "http://127.0.0.1:51001",
				identity: identity({ pid: 51001, gatewayUrl: "http://127.0.0.1:51001" }),
			},
			{
				baseUrl: "http://127.0.0.1:51002",
				identity: identity({ pid: 51002, gatewayUrl: "http://127.0.0.1:51002" }),
			},
		];
		const fetchStub: typeof fetch = Object.assign(async () => Response.json({ success: true, sessions: [] }), {
			preconnect: () => {},
		});
		let error: unknown;
		try {
			await resolveStartupTransport(args, ["--attach-session", "missing-session"], {
				interactive: true,
				discoverAll: async () => targets,
				fetchImpl: fetchStub,
			});
		} catch (caught) {
			error = caught;
		}
		expect(error).toBeInstanceOf(BackendAttachError);
		expect((error as BackendAttachError).code).toBe("session-not-found");
		expect((error as Error).message).toContain("missing-session");
	});

	test("zetacode --version/--help work with poisoned web.yml and leave it untouched", async () => {
		const version = await runEntry(CLI_ENTRY, ["--version"]);
		expect(version.exitCode).toBe(0);
		expect(version.stdout).toContain(`zetacode/${VERSION}`);

		const help = await runEntry(CLI_ENTRY, ["--help"]);
		expect(help.exitCode).toBe(0);
		expect(help.stdout).toContain("USAGE");
		expect(fs.readFileSync(path.join(agentDir, "web.yml"), "utf8")).toBe(POISONED_WEB_YAML);
	}, 30_000);
});
