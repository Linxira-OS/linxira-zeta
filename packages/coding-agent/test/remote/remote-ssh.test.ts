import { describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { buildRemoteAttachArgs } from "../../src/remote/attach";
import {
	addRemoteSshHost,
	listRemoteSshHosts,
	mergeRemoteSshHosts,
	REMOTE_DEFAULT_PORT,
	remoteHostId,
	remoteHostJson,
	remoteSshTunnelTarget,
	removeRemoteSshHost,
} from "../../src/remote/registry";
import { buildSshTunnelArgs, openRemoteSshTunnel, type TunnelExit, type TunnelProcess } from "../../src/remote/tunnel";
import type { SSHConfigFile } from "../../src/ssh/config-writer";

async function tempDir(): Promise<string> {
	return fs.mkdtemp(path.join(os.tmpdir(), "zeta-remote-ssh-"));
}

describe("Remote SSH host registry", () => {
	it("lists only hosts with remotePort, project overriding user", () => {
		const user: SSHConfigFile = {
			hosts: {
				plain: { host: "plain.example" },
				box: { host: "old.example", username: "old", remotePort: 43143 },
				other: { host: "other.example", remotePort: 44000, remoteCwd: "/srv/app" },
			},
		};
		const project: SSHConfigFile = {
			hosts: { box: { host: "new.example", username: "new", remotePort: 45000, id: "ssh-project" } },
		};
		const hosts = mergeRemoteSshHosts(project, user);
		expect(hosts.map(host => host.name)).toEqual(["box", "other"]);
		expect(hosts.find(host => host.name === "box")).toEqual({
			id: "ssh-project",
			name: "box",
			host: "new.example",
			username: "new",
			remotePort: 45000,
			scope: "project",
		});
		expect(hosts.find(host => host.name === "other")?.cwd).toBe("/srv/app");
	});

	it("rejects invalid remote ports and missing host fields", () => {
		expect(() => mergeRemoteSshHosts({}, { hosts: { bad: { host: "h", remotePort: 70000 } } })).toThrow(
			"Remote port",
		);
		expect(() => mergeRemoteSshHosts({}, { hosts: { bad: { host: "", remotePort: 43143 } } })).toThrow("host");
	});

	it("adds, promotes, and removes hosts in temp config files without touching real config", async () => {
		const dir = await tempDir();
		const userPath = path.join(dir, "user", "ssh.json");
		const projectPath = path.join(dir, "project", "ssh.json");
		const options = { userPath, projectPath };
		try {
			const added = await addRemoteSshHost(
				"prod",
				{ host: "prod.example", username: "lin", port: 2222, keyPath: "/keys/prod", cwd: "/srv/zeta" },
				options,
			);
			expect(added.name).toBe("prod");
			expect(added.id).toBe(remoteHostId("prod", { host: "prod.example", username: "lin", port: 2222 }));
			expect(added.remotePort).toBe(REMOTE_DEFAULT_PORT);
			expect(added.scope).toBe("user");
			expect(added.keyPath).toBe("/keys/prod");
			const listed = await listRemoteSshHosts(options);
			expect(listed).toHaveLength(1);
			expect(listed[0]).toEqual(added);
			expect(remoteSshTunnelTarget(listed[0]).keyPath).toBe("/keys/prod");
			expect(remoteHostJson(listed[0])).not.toHaveProperty("keyPath");
			expect(JSON.stringify(remoteHostJson(listed[0]))).not.toContain("/keys/prod");

			// Re-adding without --host promotes/preserves the existing fields and keeps the id.
			const promoted = await addRemoteSshHost("prod", { remotePort: 43150, cwd: "/srv/other" }, options);
			expect(promoted.id).toBe(added.id);
			expect(promoted.remotePort).toBe(43150);
			expect(promoted.host).toBe("prod.example");
			expect(promoted.username).toBe("lin");
			expect(promoted.cwd).toBe("/srv/other");
			expect(promoted.keyPath).toBe("/keys/prod");

			await addRemoteSshHost("plain", { host: "plain.example" }, { ...options, scope: "project" });
			expect((await listRemoteSshHosts(options)).map(host => host.name)).toEqual(["plain", "prod"]);

			await removeRemoteSshHost("prod", options);
			await removeRemoteSshHost("plain", options);
			expect(await listRemoteSshHosts(options)).toEqual([]);
		} finally {
			await fs.rm(dir, { recursive: true, force: true });
		}
	});

	it("demands --host when the named SSH account does not exist", async () => {
		const dir = await tempDir();
		try {
			await expect(
				addRemoteSshHost(
					"missing",
					{},
					{ userPath: path.join(dir, "u.json"), projectPath: path.join(dir, "p.json") },
				),
			).rejects.toThrow("--host");
		} finally {
			await fs.rm(dir, { recursive: true, force: true });
		}
	});

	it("resolves project hosts from the workspace cwd and keeps user hosts in the agent dir", async () => {
		const workspace = await tempDir();
		const agentDir = await tempDir();
		try {
			const projectPath = path.join(workspace, ".zeta", "ssh.json");
			await fs.mkdir(path.dirname(projectPath), { recursive: true });
			await fs.writeFile(
				projectPath,
				JSON.stringify({ hosts: { proj: { host: "proj.example", remotePort: 43143 } } }),
			);
			const userPath = path.join(agentDir, "ssh.json");
			await fs.writeFile(userPath, JSON.stringify({ hosts: { home: { host: "home.example", remotePort: 43144 } } }));
			const hosts = await listRemoteSshHosts({ cwd: workspace, userPath });
			expect(hosts.map(host => [host.name, host.scope])).toEqual([
				["home", "user"],
				["proj", "project"],
			]);
			// Without the user file the project host is still found from cwd alone.
			const projectOnly = await listRemoteSshHosts({ cwd: workspace, userPath: path.join(agentDir, "none.json") });
			expect(projectOnly.map(host => host.name)).toEqual(["proj"]);
		} finally {
			await fs.rm(workspace, { recursive: true, force: true });
			await fs.rm(agentDir, { recursive: true, force: true });
		}
	});
});

describe("zetacode remote list --json", () => {
	it("sees project hosts from its working directory and omits identity paths", async () => {
		const workspace = await tempDir();
		const agentDir = await tempDir();
		const cliEntry = path.resolve(import.meta.dir, "../../src/cli.ts");
		try {
			const projectPath = path.join(workspace, ".zeta", "ssh.json");
			await fs.mkdir(path.dirname(projectPath), { recursive: true });
			await fs.writeFile(
				projectPath,
				JSON.stringify({
					hosts: {
						proj: {
							host: "proj.example",
							username: "lin",
							keyPath: "/keys/secret-prod",
							remotePort: 43143,
						},
					},
				}),
			);
			const userPath = path.join(agentDir, "ssh.json");
			await fs.writeFile(
				userPath,
				JSON.stringify({ hosts: { home: { host: "home.example", username: "lin", remotePort: 43144 } } }),
			);
			const child = Bun.spawn([process.execPath, cliEntry, "remote", "list", "--json"], {
				cwd: workspace,
				env: { ...process.env, ZETA_CODING_AGENT_DIR: agentDir, ZETA_PROFILE: "" },
				stdout: "pipe",
				stderr: "pipe",
			});
			const [code, stdout, stderr] = await Promise.all([
				child.exited,
				new Response(child.stdout).text(),
				new Response(child.stderr).text(),
			]);
			expect(stderr).toBe("");
			expect(code).toBe(0);
			const payload = JSON.parse(stdout) as { hosts: Record<string, unknown>[] };
			expect(payload.hosts.map(host => [host.name, host.scope])).toEqual([
				["home", "user"],
				["proj", "project"],
			]);
			expect(payload.hosts[1]).toMatchObject({ name: "proj", host: "proj.example", scope: "project" });
			expect(stdout).not.toContain("/keys/secret-prod");
		} finally {
			await fs.rm(workspace, { recursive: true, force: true });
			await fs.rm(agentDir, { recursive: true, force: true });
		}
	}, 30_000);
});

const target = { name: "prod", host: "prod.example", username: "lin", port: 2222, remotePort: 43143 };

describe("Remote SSH tunnel", () => {
	it("builds a loopback-only SSH forward with no remote command", () => {
		const args = buildSshTunnelArgs(target, 50123);
		expect(args).toContain("-N");
		expect(args).toContain("ExitOnForwardFailure=yes");
		expect(args).toContain("BatchMode=yes");
		expect(args).toContain("RequestTTY=no");
		expect(args).toContain("PermitLocalCommand=no");
		expect(args).not.toContain("ClearAllForwardings=yes");
		expect(args[args.indexOf("-L") + 1]).toBe("127.0.0.1:50123:127.0.0.1:43143");
		expect(args.at(-1)).toBe("lin@prod.example");
		expect(args.slice(-3, -1)).toEqual(["-p", "2222"]);
		expect(args.some(arg => arg === "bash" || arg === "sh" || arg === "exec")).toBe(false);
		expect(args).not.toContain("-i");
	});

	it("passes the configured identity key to ssh through both tunnel paths", () => {
		const host = {
			id: "ssh-key",
			name: "prod",
			host: "prod.example",
			username: "lin",
			port: 2222,
			keyPath: "/keys/prod",
			remotePort: 43143,
			scope: "user" as const,
		};
		const tunnelTarget = remoteSshTunnelTarget(host);
		expect(tunnelTarget.keyPath).toBe("/keys/prod");
		const args = buildSshTunnelArgs(tunnelTarget, 50123);
		const keyIndex = args.indexOf("-i");
		expect(keyIndex).toBeGreaterThan(-1);
		expect(args[keyIndex + 1]).toBe("/keys/prod");
		expect(args.at(-1)).toBe("lin@prod.example");
	});

	it("rejects option-looking hosts/usernames and invalid ports", () => {
		expect(() => buildSshTunnelArgs({ ...target, host: "-oProxyCommand=calc.exe" }, 50123)).toThrow(
			"argument-injection",
		);
		expect(() => buildSshTunnelArgs({ ...target, username: "-oProxyCommand=x" }, 50123)).toThrow(
			"argument-injection",
		);
		expect(() => buildSshTunnelArgs(target, 0)).toThrow("Local tunnel port");
		expect(() => buildSshTunnelArgs({ ...target, remotePort: 70000 }, 50123)).toThrow("Remote gateway port");
	});

	it("waits for identity and tears the child down on close", async () => {
		const exitedPromise = Promise.withResolvers<TunnelExit>();
		let killed = 0;
		const process: TunnelProcess = {
			exited: exitedPromise.promise,
			kill: () => {
				killed++;
				exitedPromise.resolve({ code: 0, stderr: "" });
			},
			stderrTail: () => "",
		};
		let probes = 0;
		const tunnel = await openRemoteSshTunnel(target, {
			localPort: 50123,
			spawn: () => process,
			probe: async () => ++probes >= 2,
			readyTimeoutMs: 2_000,
		});
		expect(tunnel.baseUrl).toBe("http://127.0.0.1:50123");
		expect(probes).toBe(2);
		expect(killed).toBe(0);
		await tunnel.close();
		expect(killed).toBe(1);
	});

	it("rejects with stderr when ssh exits before readiness", async () => {
		const { promise: exited, resolve } = Promise.withResolvers<TunnelExit>();
		resolve({ code: 255, stderr: "ssh: connect to host prod.example port 2222: refused\n" });
		let killed = 0;
		const process: TunnelProcess = {
			exited,
			kill: () => {
				killed++;
			},
			stderrTail: () => "",
		};
		await expect(
			openRemoteSshTunnel(target, {
				localPort: 50123,
				spawn: () => process,
				probe: async () => false,
				readyTimeoutMs: 1_000,
			}),
		).rejects.toThrow("refused");
		expect(killed).toBe(0);
	});

	it("times out and kills a hung tunnel", async () => {
		const { promise: exited, resolve } = Promise.withResolvers<TunnelExit>();
		let killed = 0;
		const process: TunnelProcess = {
			exited,
			kill: () => {
				killed++;
				resolve({ code: 0, stderr: "" });
			},
			stderrTail: () => "waiting for forward",
		};
		await expect(
			openRemoteSshTunnel(target, {
				localPort: 50123,
				spawn: () => process,
				probe: async () => false,
				readyTimeoutMs: 80,
			}),
		).rejects.toThrow("did not become ready");
		expect(killed).toBe(1);
	});

	it("cancels when the abort signal fires", async () => {
		const { promise: exited, resolve } = Promise.withResolvers<TunnelExit>();
		let killed = 0;
		const process: TunnelProcess = {
			exited,
			kill: () => {
				killed++;
				resolve({ code: 0, stderr: "" });
			},
			stderrTail: () => "",
		};
		const abort = new AbortController();
		const pending = openRemoteSshTunnel(target, {
			localPort: 50123,
			spawn: () => process,
			probe: async () => {
				abort.abort();
				return false;
			},
			signal: abort.signal,
			readyTimeoutMs: 1_000,
		});
		await expect(pending).rejects.toThrow("cancelled");
		expect(killed).toBe(1);
	});
});

describe("Remote SSH attach arguments", () => {
	const host = {
		id: "ssh-1",
		name: "prod",
		host: "prod.example",
		remotePort: 43143,
		cwd: "/srv/zeta",
		scope: "user" as const,
	};

	it("attaches through the tunnel URL and never forwards a local fork flag", () => {
		expect(buildRemoteAttachArgs("http://127.0.0.1:50123", host)).toEqual([
			"--attach",
			"--backend-url",
			"http://127.0.0.1:50123",
		]);
		expect(buildRemoteAttachArgs("http://127.0.0.1:50123", host, { newSession: true })).toEqual([
			"--attach",
			"--backend-url",
			"http://127.0.0.1:50123",
			"--attach-new",
			"--cwd",
			"/srv/zeta",
		]);
		expect(buildRemoteAttachArgs("http://127.0.0.1:50123", host, { sessionId: "abc" })).toEqual([
			"--attach",
			"--backend-url",
			"http://127.0.0.1:50123",
			"--attach-session",
			"abc",
		]);
		expect(() =>
			buildRemoteAttachArgs("http://127.0.0.1:50123", host, { sessionId: "abc", newSession: true }),
		).toThrow("not both");
	});
});
