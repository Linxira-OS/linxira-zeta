/**
 * Pages operations — Remote SSH host inventory, read only.
 *
 * Owned operations: `remote.hosts.list`.
 *
 * The operation answers from the same registry the CLI writes
 * (`~/.zeta/agent/ssh.json` plus the project's `.zeta/ssh.json`), which lives
 * on the machine running `zetacode serve`. A paired phone or a browser is a
 * thin view of that inventory: attaching and every SSH connection stay on the
 * serve host, so this host never opens a tunnel for a pages client.
 *
 * The projection is explicit, not a spread: `RemoteSshHost.keyPath` names the
 * operator's identity file, and `remoteHostJson`'s shape is the CLI's wire
 * contract, not the pages contract. Listing only the public facts keeps a key
 * path (and any field a future registry version adds) off the phone.
 *
 * An unknown operation is simply not advertised, so a pages host without the
 * remote registry import still boots; this file never invents rows.
 */
import { listRemoteSshHosts, type RemoteSshHost } from "../../../remote/registry.js";
import type { RemoteHostListReadModel, RemoteHostRecord } from "../contract/index.js";
import { unavailable } from "../errors.js";
import type { PagesFamily } from "../registry.js";
import { currentPagesSelection } from "../selection.js";
import { resolveWorkspacePath } from "./workspace.js";

/**
 * Project-scope hosts are `<workspace>/.zeta/ssh.json`, so the list must read
 * the workspace the conversation is bound to — the same directory the TUI
 * would pass to `zetacode remote list`.
 */
async function selectionWorkspaceCwd(): Promise<string | undefined> {
	const selection = currentPagesSelection();
	if (selection === undefined) return undefined;
	return resolveWorkspacePath(selection.workspaceId);
}

function toReadModel(host: RemoteSshHost): RemoteHostRecord {
	if (host.kind === "serve") {
		return {
			name: host.name,
			host: host.host,
			kind: "serve",
			...(host.fingerprint ? { fingerprint: host.fingerprint } : {}),
			remotePort: host.remotePort,
			...(host.cwd ? { cwd: host.cwd } : {}),
			...(host.description ? { description: host.description } : {}),
			scope: host.scope,
		};
	}
	return {
		name: host.name,
		host: host.host,
		...(host.username ? { username: host.username } : {}),
		...(host.port === undefined ? {} : { port: host.port }),
		remotePort: host.remotePort,
		...(host.cwd ? { cwd: host.cwd } : {}),
		...(host.description ? { description: host.description } : {}),
		scope: host.scope,
	};
}

async function listHosts(): Promise<RemoteHostListReadModel> {
	const cwd = await selectionWorkspaceCwd();
	let hosts: RemoteSshHost[];
	try {
		// No conversation selection means no workspace is bound to this viewer:
		// list user-scope only instead of the serve process's own cwd, whose
		// project hosts belong to a different conversation.
		hosts = await listRemoteSshHosts(cwd === undefined ? { userOnly: true } : { cwd });
	} catch (error) {
		throw unavailable(`Could not read remote endpoints: ${error instanceof Error ? error.message : String(error)}`);
	}
	return { hosts: hosts.map(toReadModel) };
}

export const remoteHostsOps: PagesFamily = {
	id: "remote",
	queries: {
		"remote.hosts.list": listHosts,
	},
};
