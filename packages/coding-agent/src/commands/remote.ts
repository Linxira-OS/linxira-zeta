/**
 * `zetacode remote` — manage Remote SSH hosts and attach through a managed
 * loopback tunnel (ADR-0195). The remote serve owns sessions and execution;
 * this CLI only creates the SSH transport and attaches the full TUI.
 */
import { Args, Command, Flags } from "@linxiraos/pi-utils/cli";
import type { Subprocess } from "bun";
import chalk from "chalk";
import { remoteHelp as commandHelp } from "../cli/command-help";
import { buildRemoteAttachArgs } from "../remote/attach";
import {
	addRemoteSshHost,
	listRemoteSshHosts,
	REMOTE_DEFAULT_PORT,
	removeRemoteSshHost,
	resolveRemoteSshHost,
	type RemoteSshHost,
	type RemoteSshScope,
} from "../remote/registry";
import { openRemoteSshTunnel } from "../remote/tunnel";
import { resolveCliEntryCmd } from "../subprocess/worker-client";

const ACTIONS = ["add", "list", "remove", "tunnel", "attach"] as const;
type RemoteAction = (typeof ACTIONS)[number];

function scopeOf(value: string | undefined): RemoteSshScope | undefined {
	if (value === undefined) return undefined;
	if (value === "project" || value === "user") return value;
	throw new Error("--scope must be project or user");
}

function formatHost(host: RemoteSshHost): string {
	const target = `${host.username ? `${host.username}@` : ""}${host.host}${host.port ? `:${host.port}` : ""}`;
	const cwd = host.cwd ? ` · cwd ${host.cwd}` : "";
	return `${host.name}  ${host.id}  ${target}  remote:${host.remotePort}  [${host.scope}]${cwd}`;
}

async function hostOrDefault(name: string | undefined, cwd: string): Promise<RemoteSshHost> {
	if (!name) throw new Error("Host name required");
	const host = await resolveRemoteSshHost(name, { cwd });
	if (!host) {
		throw new Error(`Remote SSH host "${name}" is not configured. Run \`zetacode remote list\`.`);
	}
	return host;
}

async function runTunnel(host: RemoteSshHost, localPort?: number): Promise<number> {
	const tunnel = await openRemoteSshTunnel(
		{
			name: host.name,
			host: host.host,
			username: host.username,
			port: host.port,
			remotePort: host.remotePort,
		},
		localPort === undefined ? {} : { localPort },
	);
	const stop = (): void => {
		void tunnel.close();
	};
	process.once("SIGINT", stop);
	process.once("SIGTERM", stop);
	try {
		process.stdout.write(
			`${chalk.dim("Remote SSH tunnel")} ${host.name} → ${tunnel.baseUrl}${chalk.dim(" (Ctrl+C to stop)")}\n`,
		);
		const result = await tunnel.exited;
		if (result.code !== 0) {
			process.stderr.write(chalk.red(`SSH tunnel exited with code ${result.code ?? "unknown"}\n`));
			return 1;
		}
		return 0;
	} finally {
		process.off("SIGINT", stop);
		process.off("SIGTERM", stop);
		await tunnel.close();
	}
}

async function runAttach(
	host: RemoteSshHost,
	options: { sessionId?: string; newSession?: boolean; cwd?: string; localPort?: number },
): Promise<number> {
	const tunnel = await openRemoteSshTunnel(
		{
			name: host.name,
			host: host.host,
			username: host.username,
			port: host.port,
			remotePort: host.remotePort,
		},
		options.localPort === undefined ? {} : { localPort: options.localPort },
	);
	const attachArgs = buildRemoteAttachArgs(tunnel.baseUrl, host, {
		...(options.sessionId ? { sessionId: options.sessionId } : {}),
		...(options.newSession ? { newSession: true } : {}),
		...(options.cwd ? { cwd: options.cwd } : {}),
	});
	const command = [...resolveCliEntryCmd(), ...attachArgs];
	let child: Subprocess | undefined;
	const onSignal = (): void => {
		try {
			child?.kill();
		} catch {
			// already exited
		}
		void tunnel.close();
	};
	process.once("SIGINT", onSignal);
	process.once("SIGTERM", onSignal);
	try {
		process.stdout.write(chalk.dim(`Attaching through Remote SSH host ${host.name} (${tunnel.baseUrl})\n`));
		child = Bun.spawn({
			cmd: command,
			env: process.env,
			stdin: "inherit",
			stdout: "inherit",
			stderr: "inherit",
			windowsHide: process.platform === "win32" && !process.stdout.isTTY,
		});
		const code = await child.exited;
		return code;
	} finally {
		process.off("SIGINT", onSignal);
		process.off("SIGTERM", onSignal);
		await tunnel.close();
	}
}

export default class Remote extends Command {
	static description = commandHelp.description;
	static args = {
		action: Args.string({
			description: "Remote SSH action",
			required: false,
			options: [...ACTIONS],
		}),
		targets: Args.string({
			description: "Host name or arguments",
			required: false,
			multiple: true,
		}),
	};
	static flags = {
		json: Flags.boolean({ description: "Output JSON" }),
		host: Flags.string({ description: "SSH host address or alias" }),
		user: Flags.string({ description: "SSH username" }),
		port: Flags.integer({ description: "SSH port (default 22)" }),
		key: Flags.string({ description: "SSH identity key path" }),
		desc: Flags.string({ description: "Host description" }),
		cwd: Flags.string({ description: "Default remote working directory for new sessions" }),
		"remote-port": Flags.integer({
			description: `Remote serve gateway loopback port (default ${REMOTE_DEFAULT_PORT})`,
		}),
		scope: Flags.string({ description: "SSH config scope (project|user)", options: ["project", "user"] }),
		session: Flags.string({ description: "Attach to an existing remote session id" }),
		new: Flags.boolean({ description: "Create a fresh session on the remote host" }),
		"local-port": Flags.integer({ description: "Local loopback port for the tunnel (default ephemeral)" }),
	};

	async run(): Promise<void> {
		const { args, flags } = await this.parse(Remote);
		const action = (args.action ?? "list") as RemoteAction;
		const targets = Array.isArray(args.targets) ? args.targets : args.targets ? [args.targets] : [];
		const cwd = process.cwd();
		try {
			const scope = scopeOf(flags.scope);
			switch (action) {
				case "list": {
					const hosts = await listRemoteSshHosts({ cwd });
					if (flags.json) {
						process.stdout.write(
							`${JSON.stringify(
								{
									hosts: hosts.map(host => ({
										id: host.id,
										name: host.name,
										host: host.host,
										...(host.username ? { username: host.username } : {}),
										...(host.port !== undefined ? { port: host.port } : {}),
										remotePort: host.remotePort,
										...(host.cwd ? { cwd: host.cwd } : {}),
										...(host.description ? { description: host.description } : {}),
										scope: host.scope,
									})),
								},
								null,
								2,
							)}\n`,
						);
						return;
					}
					if (hosts.length === 0) {
						process.stdout.write(chalk.dim("No Remote SSH hosts configured\n"));
						process.stdout.write(
							chalk.dim(
								"Add one with: zetacode remote add <name> --host <address> [--user <user>] [--port <port>]\n",
							),
						);
						return;
					}
					for (const host of hosts) process.stdout.write(`${formatHost(host)}\n`);
					return;
				}
				case "add": {
					const name = targets[0];
					if (!name) throw new Error("Usage: zetacode remote add <name> [--host <address>] [options]");
					if (flags.port !== undefined && (flags.port < 1 || flags.port > 65535)) {
						throw new Error("--port must be an integer between 1 and 65535");
					}
					if (flags["remote-port"] !== undefined && (flags["remote-port"] < 1 || flags["remote-port"] > 65535)) {
						throw new Error("--remote-port must be an integer between 1 and 65535");
					}
					const host = await addRemoteSshHost(
						name,
						{
							...(flags.host !== undefined ? { host: flags.host } : {}),
							...(flags.user !== undefined ? { username: flags.user } : {}),
							...(flags.port !== undefined ? { port: flags.port } : {}),
							...(flags.key !== undefined ? { keyPath: flags.key } : {}),
							...(flags.desc !== undefined ? { description: flags.desc } : {}),
							...(flags.cwd !== undefined ? { cwd: flags.cwd } : {}),
							...(flags["remote-port"] !== undefined ? { remotePort: flags["remote-port"] } : {}),
						},
						{ cwd, ...(scope ? { scope } : {}) },
					);
					process.stdout.write(chalk.green(`Configured Remote SSH host "${host.name}" (${host.id})\n`));
					process.stdout.write(chalk.dim(`  ${formatHost(host)}\n`));
					return;
				}
				case "remove": {
					const name = targets[0];
					if (!name) throw new Error("Usage: zetacode remote remove <name> [--scope project|user]");
					await removeRemoteSshHost(name, { cwd, ...(scope ? { scope } : {}) });
					process.stdout.write(chalk.green(`Removed Remote SSH host "${name}"\n`));
					return;
				}
				case "tunnel": {
					const host = await hostOrDefault(targets[0], cwd);
					const code = await runTunnel(host, flags["local-port"]);
					if (code !== 0) process.exitCode = code;
					return;
				}
				case "attach": {
					const host = await hostOrDefault(targets[0], cwd);
					const code = await runAttach(host, {
						...(flags.session ? { sessionId: flags.session } : {}),
						...(flags.new ? { newSession: true } : {}),
						...(flags.cwd ? { cwd: flags.cwd } : {}),
						...(flags["local-port"] !== undefined ? { localPort: flags["local-port"] } : {}),
					});
					if (code !== 0) process.exitCode = code;
					return;
				}
			}
		} catch (error) {
			process.stderr.write(chalk.red(`Remote SSH: ${error instanceof Error ? error.message : String(error)}\n`));
			process.exitCode = 1;
		}
	}
}
