/**
 * `remote.hosts.list` — read-only Remote SSH inventory for the fallback pages.
 *
 * The projection must carry the facts a page shows (name, address, account,
 * ports, remote cwd, description, scope) and must never carry the identity key
 * path or any other secret, even when ssh.json holds one. A paired phone reads
 * this through the serve host; it never opens SSH itself.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { __resetDirsFromEnvForTests, __resetProjectDirCacheForTests, setProjectDir } from "@linxiraos/pi-utils";
import { PagesOperations, type PagesHostContext } from "../../src/server/pages-host";
import type { RemoteHostListReadModel } from "../../src/server/pages-host/contract/index.js";
import { remoteHostsOps } from "../../src/server/pages-host/ops/remote-hosts.js";
import { listRemoteSshHosts } from "../../src/remote/registry.js";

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

function writeSshConfig(file: string, hosts: Record<string, unknown>): void {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, `${JSON.stringify({ version: 1, hosts }, null, 2)}\n`, "utf8");
}

function hostConfig(overrides: Record<string, unknown>): Record<string, unknown> {
	return { host: "prod.example", remotePort: 43143, id: "ssh-1", ...overrides };
}

async function queryHosts(): Promise<RemoteHostListReadModel> {
	const operations = new PagesOperations([remoteHostsOps]);
	const context: PagesHostContext = { capabilities: operations.capabilities().manifest };
	const response = await operations.query({ queryName: "remote.hosts.list", input: {} }, context);
	if (!response.ok) throw new Error(response.error.message);
	return response.result as RemoteHostListReadModel;
}

beforeAll(() => {
	for (const key of ENV_KEYS) previousEnv[key] = process.env[key];
	tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-remote-hosts-pages-"));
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
});

afterEach(() => {
	// Windows locks the working directory, so leave it before deleting it.
	process.chdir(previousCwd);
	__resetProjectDirCacheForTests();
	fs.rmSync(path.join(tempRoot, "workspace"), { recursive: true, force: true });
	fs.rmSync(path.join(tempRoot, "home", ".zeta", "agent", "ssh.json"), { force: true });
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

describe("remote.hosts.list", () => {
	test("without a conversation selection, lists user hosts only and never the process cwd's project hosts", async () => {
		const agentDir = process.env.ZETA_CODING_AGENT_DIR!;
		writeSshConfig(path.join(agentDir, "ssh.json"), {
			prod: hostConfig({
				username: "lin",
				port: 2222,
				remoteCwd: "/srv/app",
				description: "production box",
				keyPath: "/home/lin/.ssh/id_ed25519_prod",
				password: "hunter2-should-never-surface",
				privateKey: "-----BEGIN OPENSSH PRIVATE KEY-----",
			}),
		});
		const workspace = path.join(tempRoot, "workspace");
		writeSshConfig(path.join(workspace, ".zeta", "ssh.json"), {
			lab: hostConfig({ id: "ssh-2", host: "192.0.2.10", username: "", remotePort: 43143 }),
		});
		fs.mkdirSync(workspace, { recursive: true });
		setProjectDir(workspace);

		const result = await queryHosts();
		// No pages selection means no workspace is bound: `lab` lives in the
		// process project directory and must not leak into a phone's list.
		expect(result.hosts.map(host => host.name)).toEqual(["prod"]);
		expect(result.hosts.every(host => host.scope === "user")).toBe(true);
		const cliView = await listRemoteSshHosts({ cwd: workspace });
		expect(cliView.map(host => host.name).sort()).toEqual(["lab", "prod"]);
		const prod = result.hosts.find(host => host.name === "prod")!;
		expect(prod).toEqual({
			name: "prod",
			host: "prod.example",
			username: "lin",
			port: 2222,
			remotePort: 43143,
			cwd: "/srv/app",
			description: "production box",
			scope: "user",
		});
		const lab = cliView.find(host => host.name === "lab")!;
		expect(lab.scope).toBe("project");
		expect(lab.username).toBeUndefined();
		expect(lab.port).toBeUndefined();

		const serialized = JSON.stringify(result);
		for (const secret of ["keyPath", "id_ed25519_prod", "hunter2", "BEGIN OPENSSH", "password", "privateKey"]) {
			expect(serialized).not.toContain(secret);
		}
	});

	test("exposes kind and fingerprint for serve endpoints and keeps SSH rows unchanged", async () => {
		const agentDir = process.env.ZETA_CODING_AGENT_DIR!;
		const fingerprint = `sha256:${"ab".repeat(32)}`;
		writeSshConfig(path.join(agentDir, "ssh.json"), {
			edge: {
				kind: "serve",
				host: "edge.example",
				remotePort: 443,
				fingerprint,
				id: "serve-1",
				remoteCwd: "/srv/zeta",
				description: "LAN serve",
			},
			prod: hostConfig({ username: "lin", port: 2222 }),
		});

		const result = await queryHosts();
		expect(result.hosts).toEqual([
			{
				name: "edge",
				host: "edge.example",
				kind: "serve",
				fingerprint,
				remotePort: 443,
				cwd: "/srv/zeta",
				description: "LAN serve",
				scope: "user",
			},
			{
				name: "prod",
				host: "prod.example",
				username: "lin",
				port: 2222,
				remotePort: 43143,
				scope: "user",
			},
		]);
		const serve = result.hosts[0]!;
		expect(serve).not.toHaveProperty("username");
		expect(serve).not.toHaveProperty("port");
		expect(serve).not.toHaveProperty("keyPath");
		const ssh = result.hosts[1]!;
		expect(ssh).not.toHaveProperty("kind");
		expect(ssh).not.toHaveProperty("fingerprint");
	});

	test("advertises the operation in the capability manifest", () => {
		const operations = new PagesOperations();
		expect(operations.queries).toContain("remote.hosts.list");
		const capability = operations
			.capabilities()
			.manifest.capabilities.find(entry => entry.id === "remote.hosts.list");
		expect(capability).toBeDefined();
		expect(capability?.grade).toBe("stable");
	});

	test("returns an empty inventory rather than inventing rows", async () => {
		const workspace = path.join(tempRoot, "workspace");
		fs.mkdirSync(workspace, { recursive: true });
		setProjectDir(workspace);
		const result = await queryHosts();
		expect(result).toEqual({ hosts: [] });
	});
});
