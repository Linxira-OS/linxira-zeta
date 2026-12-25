/**
 * SSH-only surfaces must not see serve endpoints (ADR-0201 S1), while the
 * remote CLI lists and fails closed on them.
 */
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { __resetDirsFromEnvForTests, __resetProjectDirCacheForTests, setProjectDir } from "@linxiraos/pi-utils";
import { type SSHHost, sshCapability } from "../../src/capability/ssh";
import { runSSHCommand } from "../../src/cli/ssh-cli";
import { loadCapability } from "../../src/discovery";
import { type ParsedSlashCommand, type SlashCommandRuntime } from "../../src/slash-commands/types";
import { handleSshAcp } from "../../src/slash-commands/helpers/ssh";
import { resolveTarget } from "../../src/tools/ssh-exec";

const ENV_KEYS = [
	"HOME",
	"USERPROFILE",
	"ZETA_CONFIG_DIR",
	"ZETA_CODING_AGENT_DIR",
	"ZETA_DEFAULT_WORKSPACE",
	"ZETA_PROFILE",
	"PI_PROFILE",
	"XDG_DATA_HOME",
	"XDG_STATE_HOME",
	"XDG_CACHE_HOME",
	"XDG_CONFIG_HOME",
] as const;

const previousEnv: Record<string, string | undefined> = {};
const previousCwd = process.cwd();
let tempRoot = "";
let workspace = "";
let agentDir = "";

const DIGEST = Buffer.from(Array.from({ length: 32 }, (_, index) => index));
const CANONICAL = `sha256:${DIGEST.toString("hex")}`;

function writeHosts(file: string, hosts: Record<string, unknown>): void {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, `${JSON.stringify({ hosts }, null, 2)}\n`, "utf8");
}

function writeConfigs(): void {
	writeHosts(path.join(workspace, ".zeta", "ssh.json"), {
		prod: { host: "prod.example", username: "lin", port: 2222, remotePort: 43143 },
		edge: { kind: "serve", host: "edge.example", remotePort: 443, fingerprint: CANONICAL },
	});
	writeHosts(path.join(agentDir, "ssh.json"), {
		home: { host: "home.example", remotePort: 43144 },
		laptop: { kind: "serve", host: "laptop.example", remotePort: 8443, fingerprint: CANONICAL },
	});
	setProjectDir(workspace);
}

beforeAll(() => {
	for (const key of ENV_KEYS) previousEnv[key] = process.env[key];
	tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-remote-endpoint-filter-"));
	const home = path.join(tempRoot, "home");
	process.env.HOME = home;
	process.env.USERPROFILE = home;
	process.env.ZETA_CODING_AGENT_DIR = path.join(home, ".zeta", "agent");
	delete process.env.ZETA_CONFIG_DIR;
	delete process.env.ZETA_PROFILE;
	delete process.env.PI_PROFILE;
	delete process.env.XDG_DATA_HOME;
	delete process.env.XDG_STATE_HOME;
	delete process.env.XDG_CACHE_HOME;
	delete process.env.XDG_CONFIG_HOME;
	__resetDirsFromEnvForTests();
	workspace = path.join(tempRoot, "workspace");
	agentDir = process.env.ZETA_CODING_AGENT_DIR!;
	fs.mkdirSync(workspace, { recursive: true });
});

afterEach(() => {
	process.chdir(previousCwd);
	__resetProjectDirCacheForTests();
	fs.rmSync(path.join(workspace, ".zeta", "ssh.json"), { force: true });
	fs.rmSync(path.join(agentDir, "ssh.json"), { force: true });
});

afterAll(() => {
	for (const key of ENV_KEYS) {
		const value = previousEnv[key];
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	__resetDirsFromEnvForTests();
	fs.rmSync(tempRoot, { recursive: true, force: true });
});

describe("serve entries are absent from SSH-only surfaces", () => {
	test("ssh_exec target resolution ignores serve entries", async () => {
		writeConfigs();
		expect(await resolveTarget("prod")).toMatchObject({
			name: "prod",
			host: "prod.example",
			username: "lin",
			port: 2222,
		});
		expect(await resolveTarget("home")).toMatchObject({ name: "home", host: "home.example" });
		expect(await resolveTarget("edge")).toBeUndefined();
		expect(await resolveTarget("laptop")).toBeUndefined();
	});

	test("SSH discovery lists only SSH accounts", async () => {
		writeConfigs();
		const result = await loadCapability<SSHHost>(sshCapability.id, { cwd: workspace, providers: ["ssh-json"] });
		expect(result.items.map(host => host.name).sort()).toEqual(["home", "prod"]);
	});

	test("/ssh list names only SSH accounts", async () => {
		writeConfigs();
		const output: string[] = [];
		const runtime = {
			cwd: workspace,
			output: async (text: string) => {
				output.push(text);
			},
		} as unknown as SlashCommandRuntime;
		await handleSshAcp({ args: "list" } as ParsedSlashCommand, runtime);
		const text = output.join("\n");
		expect(text).toContain("prod");
		expect(text).toContain("home");
		expect(text).not.toContain("edge");
		expect(text).not.toContain("laptop");
	});

	test("zetacode ssh list --json omits serve entries", async () => {
		writeConfigs();
		const output: string[] = [];
		const writeSpy = spyOn(process.stdout, "write").mockImplementation(chunk => {
			output.push(String(chunk));
			return true;
		});
		try {
			await runSSHCommand({ action: "list", args: [], flags: { json: true } });
		} finally {
			writeSpy.mockRestore();
		}
		const payload = JSON.parse(output.join("")) as {
			project: Record<string, unknown>;
			user: Record<string, unknown>;
		};
		expect(Object.keys(payload.project)).toEqual(["prod"]);
		expect(Object.keys(payload.user)).toEqual(["home"]);
	});
});

describe("remote CLI serve endpoint", () => {
	test("adds a serve entry, lists it in JSON, and refuses tunnel", async () => {
		const cliEntry = path.resolve(import.meta.dir, "../../src/cli.ts");
		const env = { ...process.env, ZETA_CODING_AGENT_DIR: agentDir, ZETA_PROFILE: "" };
		const run = async (...args: string[]): Promise<{ code: number; stdout: string; stderr: string }> => {
			const child = Bun.spawn([process.execPath, cliEntry, ...args], {
				cwd: workspace,
				env,
				stdout: "pipe",
				stderr: "pipe",
			});
			const [code, stdout, stderr] = await Promise.all([
				child.exited,
				new Response(child.stdout).text(),
				new Response(child.stderr).text(),
			]);
			return { code, stdout, stderr };
		};

		const added = await run(
			"remote",
			"add",
			"edge",
			"--kind",
			"serve",
			"--host",
			"edge.example",
			"--remote-port",
			"443",
			"--fingerprint",
			`SHA256:${DIGEST.toString("base64")}`,
			"--desc",
			"LAN serve",
		);
		expect(added.stderr).toBe("");
		expect(added.code).toBe(0);
		expect(added.stdout).toContain("serve endpoint");

		const stored = JSON.parse(fs.readFileSync(path.join(agentDir, "ssh.json"), "utf8")) as {
			hosts: Record<string, Record<string, unknown>>;
		};
		expect(stored.hosts.edge).toMatchObject({
			kind: "serve",
			host: "edge.example",
			remotePort: 443,
			fingerprint: CANONICAL,
			description: "LAN serve",
		});
		expect(stored.hosts.edge).not.toHaveProperty("username");
		expect(stored.hosts.edge).not.toHaveProperty("port");
		expect(stored.hosts.edge).not.toHaveProperty("keyPath");

		const listed = await run("remote", "list", "--json");
		expect(listed.stderr).toBe("");
		expect(listed.code).toBe(0);
		const payload = JSON.parse(listed.stdout) as { hosts: Record<string, unknown>[] };
		expect(payload.hosts).toEqual([
			{
				id: expect.stringMatching(/^serve-/),
				name: "edge",
				host: "edge.example",
				kind: "serve",
				fingerprint: CANONICAL,
				remotePort: 443,
				description: "LAN serve",
				scope: "user",
			},
		]);

		const tunnelled = await run("remote", "tunnel", "edge");
		expect(tunnelled.code).toBe(1);
		expect(tunnelled.stdout).toBe("");
		expect(tunnelled.stderr).toMatch(/serve endpoint, not an SSH account/);

		const attached = await run("remote", "attach", "edge");
		expect(attached.code).toBe(1);
		expect(attached.stdout).toBe("");
		expect(attached.stderr).toMatch(/serve endpoint, not an SSH account/);
	}, 60_000);
});
