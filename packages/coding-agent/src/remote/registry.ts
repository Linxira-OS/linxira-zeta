/**
 * Remote SSH host registry (ADR-0195).
 *
 * Remote SSH hosts ride the existing `ssh.json` account store so one account
 * definition serves both `ssh_exec` and the managed gateway tunnel. A host is
 * a Remote SSH host only when it carries a `remotePort`; a stable `id` is
 * persisted beside it. Session ownership stays with remote `zetacode serve`.
 */
import { createHash } from "node:crypto";
import { getSSHConfigPath, ZETA_GATEWAY_PORT, ZETA_WEB_PORT } from "@linxiraos/pi-utils";
import {
	addSSHHost,
	readSSHConfigFile,
	removeSSHHost,
	type SSHConfigFile,
	type SSHHostConfig,
	updateSSHHost,
	validateHostName,
} from "../ssh/config-writer";
import type { RemoteSshTunnelTarget } from "./tunnel";
import { normalizeSpkiFingerprint, SPKI_FINGERPRINT_FORMS } from "./fingerprint";

/** Gateway default on the remote `zetacode serve` (loopback 127.0.0.1:43143). */
export const REMOTE_DEFAULT_PORT = ZETA_GATEWAY_PORT;
/** Default HTTPS listener of a direct serve endpoint (`zetacode serve`, 43141). */
export const REMOTE_SERVE_DEFAULT_PORT = ZETA_WEB_PORT;
export type RemoteSshScope = "project" | "user";

export interface RemoteSshHost {
	/** Stable host id, unique per configured account. */
	readonly id: string;
	readonly name: string;
	readonly host: string;
	readonly username?: string;
	readonly port?: number;
	/** Identity file passed to the managed tunnel as `ssh -i`; never printed. */
	readonly keyPath?: string;
	/** SSH: remote serve gateway loopback port; serve: the HTTPS endpoint port. */
	readonly remotePort: number;
	readonly cwd?: string;
	readonly description?: string;
	/** Scope whose ssh.json holds this host. */
	readonly scope: RemoteSshScope;
	/**
	 * Endpoint kind (ADR-0201). Absent means the SSH account form, exactly as
	 * ADR-0195 shipped it; `"serve"` is a direct HTTPS endpoint.
	 */
	readonly kind?: "serve";
	/** TLS SPKI pin in canonical `sha256:<hex>` form; serve endpoints only. */
	readonly fingerprint?: string;
}

export interface RemoteSshHostInput {
	host?: string;
	username?: string;
	port?: number;
	keyPath?: string;
	description?: string;
	compat?: boolean;
	remotePort?: number;
	cwd?: string;
	/** Omitted means "keep the stored kind, or SSH for a new entry". */
	kind?: "ssh" | "serve";
	fingerprint?: string;
}

export interface RemoteSshListOptions {
	cwd?: string;
	projectPath?: string;
	userPath?: string;
	/**
	 * Restrict the listing to the user-scope registry. Pages operations use
	 * this when the request has no conversation selection: the process cwd is
	 * not the viewer's workspace, so reading a project file there would expose
	 * another workspace's hosts.
	 */
	userOnly?: boolean;
}

export interface RemoteSshWriteOptions extends RemoteSshListOptions {
	scope?: RemoteSshScope;
}

function validatePort(value: number | undefined, label: string): void {
	if (value === undefined) return;
	if (!Number.isSafeInteger(value) || value < 1 || value > 65535) {
		throw new Error(`${label} must be an integer between 1 and 65535`);
	}
}

/** Stable host id derived from the account identity; never from a secret. */
export function remoteHostId(name: string, config: Pick<SSHHostConfig, "host" | "username" | "port" | "kind">): string {
	const digest = createHash("sha256").update(name).update("\0").update(config.host).update("\0");
	if (config.kind === "serve") {
		digest.update("serve");
		return `serve-${digest.digest("hex").slice(0, 16)}`;
	}
	digest
		.update(config.username ?? "")
		.update("\0")
		.update(String(config.port ?? 22));
	return `ssh-${digest.digest("hex").slice(0, 16)}`;
}

function toRemoteHost(
	name: string,
	config: SSHHostConfig,
	scope: RemoteSshScope,
	allowMissingRemotePort: boolean,
): RemoteSshHost | undefined {
	const kind = config.kind ?? "ssh";
	if (kind !== "ssh" && kind !== "serve") {
		throw new Error(`Host "${name}" has unsupported kind "${String(config.kind)}"; use ssh or serve`);
	}
	if (config.remotePort === undefined) {
		if (!allowMissingRemotePort) return undefined;
		throw new Error(`Remote SSH host "${name}" is missing remotePort`);
	}
	validatePort(config.remotePort, `Remote port for host "${name}"`);
	if (!config.host?.trim()) throw new Error(`SSH host "${name}" is missing host`);
	const id = config.id?.trim() || remoteHostId(name, config);
	if (kind === "serve") {
		const sshFields = (["username", "port", "keyPath", "compat"] as const).filter(
			field => config[field] !== undefined,
		);
		if (sshFields.length > 0) {
			throw new Error(
				`Serve endpoint "${name}" must not carry SSH account field(s): ${sshFields.join(", ")}. Remove them from ssh.json first.`,
			);
		}
		if (!config.fingerprint) {
			throw new Error(`Serve endpoint "${name}" is missing its TLS fingerprint; expected ${SPKI_FINGERPRINT_FORMS}`);
		}
		return {
			id,
			kind: "serve",
			name,
			host: config.host,
			remotePort: config.remotePort,
			fingerprint: normalizeSpkiFingerprint(config.fingerprint),
			...(config.remoteCwd ? { cwd: config.remoteCwd } : {}),
			...(config.description ? { description: config.description } : {}),
			scope,
		};
	}
	validatePort(config.port, `SSH port for host "${name}"`);
	if (config.fingerprint !== undefined) {
		throw new Error(`SSH host "${name}" carries a serve fingerprint; set kind "serve" or remove it`);
	}
	return {
		id,
		name,
		host: config.host,
		...(config.username ? { username: config.username } : {}),
		...(config.port !== undefined ? { port: config.port } : {}),
		...(config.keyPath ? { keyPath: config.keyPath } : {}),
		remotePort: config.remotePort,
		...(config.remoteCwd ? { cwd: config.remoteCwd } : {}),
		...(config.description ? { description: config.description } : {}),
		scope,
	};
}

/** Wire shape of `zetacode remote list --json`; identity paths stay on this machine. */
export interface RemoteSshHostJson {
	id: string;
	name: string;
	host: string;
	username?: string;
	port?: number;
	remotePort: number;
	cwd?: string;
	description?: string;
	scope: RemoteSshScope;
	/** Present only for serve endpoints; absent on SSH hosts (ADR-0195 shape kept). */
	kind?: "serve";
	fingerprint?: string;
}

/** Project a host for `remote list --json`; `keyPath` is deliberately omitted. */
export function remoteHostJson(host: RemoteSshHost): RemoteSshHostJson {
	if (host.kind === "serve") {
		return {
			id: host.id,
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
		id: host.id,
		name: host.name,
		host: host.host,
		...(host.username ? { username: host.username } : {}),
		...(host.port !== undefined ? { port: host.port } : {}),
		remotePort: host.remotePort,
		...(host.cwd ? { cwd: host.cwd } : {}),
		...(host.description ? { description: host.description } : {}),
		scope: host.scope,
	};
}

/**
 * Managed-tunnel target for a host. The configured identity key must reach
 * `ssh -i`: the tunnel runs with `BatchMode=yes` and no keyboard prompts.
 */
export function remoteSshTunnelTarget(host: RemoteSshHost): RemoteSshTunnelTarget {
	if (host.kind === "serve") {
		throw new Error(
			`Remote host "${host.name}" is a serve endpoint, not an SSH account. ` +
				"S1 has no direct-HTTPS transport for `remote tunnel`/`remote attach`, and it never falls back to SSH.",
		);
	}
	return {
		name: host.name,
		host: host.host,
		...(host.username ? { username: host.username } : {}),
		...(host.port !== undefined ? { port: host.port } : {}),
		...(host.keyPath ? { keyPath: host.keyPath } : {}),
		remotePort: host.remotePort,
	};
}

/** Merge user then project configs (project wins, as `ssh_exec` does) into Remote SSH hosts. */
export function mergeRemoteSshHosts(project: SSHConfigFile, user: SSHConfigFile): RemoteSshHost[] {
	const merged = new Map<string, { config: SSHHostConfig; scope: RemoteSshScope }>();
	for (const [name, config] of Object.entries(user.hosts ?? {})) {
		if (config && typeof config === "object") merged.set(name, { config, scope: "user" });
	}
	for (const [name, config] of Object.entries(project.hosts ?? {})) {
		if (config && typeof config === "object") merged.set(name, { config, scope: "project" });
	}
	const out: RemoteSshHost[] = [];
	for (const [name, entry] of merged) {
		const host = toRemoteHost(name, entry.config, entry.scope, false);
		if (host) out.push(host);
	}
	return out.sort((left, right) => left.name.localeCompare(right.name));
}

function paths(options: RemoteSshListOptions): { projectPath: string; userPath: string } {
	return {
		projectPath: options.projectPath ?? getSSHConfigPath("project", options.cwd),
		userPath: options.userPath ?? getSSHConfigPath("user", options.cwd),
	};
}

async function readBoth(options: RemoteSshListOptions): Promise<{
	projectPath: string;
	userPath: string;
	project: SSHConfigFile;
	user: SSHConfigFile;
}> {
	const resolved = paths(options);
	const [project, user] = await Promise.all([
		readSSHConfigFile(resolved.projectPath),
		readSSHConfigFile(resolved.userPath),
	]);
	return { ...resolved, project, user };
}

export async function listRemoteSshHosts(options: RemoteSshListOptions = {}): Promise<RemoteSshHost[]> {
	if (options.userOnly) {
		const user = await readSSHConfigFile(paths(options).userPath);
		return mergeRemoteSshHosts({}, user);
	}
	const { project, user } = await readBoth(options);
	return mergeRemoteSshHosts(project, user);
}

export async function resolveRemoteSshHost(
	name: string,
	options: RemoteSshListOptions = {},
): Promise<RemoteSshHost | undefined> {
	const hosts = await listRemoteSshHosts(options);
	return hosts.find(host => host.name === name);
}

/**
 * Add a Remote SSH host or a serve endpoint, or promote an existing SSH
 * config to Remote SSH when `host` is omitted. Existing account fields are
 * preserved and remote fields are written through the existing atomic
 * `ssh.json` writer. Serve endpoints are stored in the same file with
 * `kind: "serve"` and a TLS fingerprint instead of SSH account fields.
 */
export async function addRemoteSshHost(
	name: string,
	input: RemoteSshHostInput,
	options: RemoteSshWriteOptions = {},
): Promise<RemoteSshHost> {
	const nameError = validateHostName(name);
	if (nameError) throw new Error(nameError);
	validatePort(input.port, "SSH port");
	validatePort(input.remotePort, "Remote port");
	const resolved = paths(options);
	const [project, user] = await Promise.all([
		readSSHConfigFile(resolved.projectPath),
		readSSHConfigFile(resolved.userPath),
	]);
	const merged = new Map<string, { config: SSHHostConfig; scope: RemoteSshScope }>();
	for (const [n, config] of Object.entries(user.hosts ?? {})) {
		if (config && typeof config === "object") merged.set(n, { config, scope: "user" });
	}
	for (const [n, config] of Object.entries(project.hosts ?? {})) {
		if (config && typeof config === "object") merged.set(n, { config, scope: "project" });
	}
	const existing = merged.get(name);
	const storedKind = existing?.config.kind;
	if (storedKind !== undefined && storedKind !== "ssh" && storedKind !== "serve") {
		throw new Error(`Host "${name}" has unsupported kind "${String(storedKind)}"; use ssh or serve`);
	}
	const existingKind: "ssh" | "serve" = storedKind === "serve" ? "serve" : "ssh";
	if (existing && input.kind !== undefined && input.kind !== existingKind) {
		throw new Error(
			`Remote host "${name}" is already registered as ${existingKind === "serve" ? "a serve endpoint" : "an SSH account"}; refusing to convert it to ${input.kind === "serve" ? "a serve endpoint" : "an SSH account"}. Remove it first if the conversion is intended.`,
		);
	}
	const kind = input.kind ?? existingKind;
	const scope = options.scope ?? existing?.scope ?? "user";
	const targetPath = scope === "user" ? resolved.userPath : resolved.projectPath;
	const targetConfig = await readSSHConfigFile(targetPath);
	const targetExisting = targetConfig.hosts?.[name];
	const targetKindRaw = targetExisting?.kind;
	if (targetKindRaw !== undefined && targetKindRaw !== "ssh" && targetKindRaw !== "serve") {
		throw new Error(`Host "${name}" has unsupported kind "${String(targetKindRaw)}"; use ssh or serve`);
	}
	const targetKind: "ssh" | "serve" = targetKindRaw === "serve" ? "serve" : "ssh";
	if (targetExisting && kind !== targetKind) {
		throw new Error(
			`Remote host "${name}" in ${scope} config is already registered as ${targetKind === "serve" ? "a serve endpoint" : "an SSH account"}; refusing to convert it. Remove it first if the conversion is intended.`,
		);
	}
	const base = input.host
		? (targetExisting ?? (options.scope ? undefined : existing?.config))
		: (targetExisting ?? existing?.config);
	if (kind === "serve") {
		const sshFields = (["username", "port", "keyPath", "compat"] as const).filter(
			field => input[field] !== undefined,
		);
		if (sshFields.length > 0) {
			throw new Error(`Serve endpoint "${name}" must not carry SSH account field(s): ${sshFields.join(", ")}`);
		}
		if (!input.host && !base) {
			throw new Error(`Serve endpoint "${name}" is not configured. Pass --host and --fingerprint to add it.`);
		}
		const host = input.host ?? base?.host;
		if (!host?.trim()) throw new Error(`Serve endpoint "${name}" is missing host`);
		const fingerprintValue =
			input.fingerprint !== undefined ? normalizeSpkiFingerprint(input.fingerprint) : base?.fingerprint;
		if (!fingerprintValue) {
			throw new Error(`Serve endpoint "${name}" requires its TLS fingerprint; expected ${SPKI_FINGERPRINT_FORMS}`);
		}
		const next: SSHHostConfig = {
			kind: "serve",
			host,
			remotePort: input.remotePort ?? base?.remotePort ?? REMOTE_SERVE_DEFAULT_PORT,
			fingerprint: normalizeSpkiFingerprint(fingerprintValue),
		};
		validatePort(next.remotePort, `Remote port for host "${name}"`);
		const description = input.description ?? base?.description;
		if (description !== undefined) next.description = description;
		const cwd = input.cwd ?? base?.remoteCwd;
		if (cwd !== undefined) next.remoteCwd = cwd;
		next.id = targetExisting?.id ?? base?.id ?? remoteHostId(name, next);
		if (targetExisting || base) {
			await updateSSHHost(targetPath, name, next);
		} else {
			await addSSHHost(targetPath, name, next);
		}
		return {
			id: next.id,
			kind: "serve",
			name,
			host: next.host,
			fingerprint: next.fingerprint,
			remotePort: next.remotePort!,
			...(next.remoteCwd ? { cwd: next.remoteCwd } : {}),
			...(next.description ? { description: next.description } : {}),
			scope,
		};
	}
	if (input.fingerprint !== undefined) {
		throw new Error(`--fingerprint is only valid for serve endpoints; pass --kind serve to register one`);
	}
	if (base?.fingerprint !== undefined) {
		throw new Error(`SSH host "${name}" carries a serve fingerprint; set kind "serve" or remove it from ssh.json`);
	}
	if (!input.host && !base) {
		throw new Error(`SSH host "${name}" is not configured. Pass --host to add a new Remote SSH host.`);
	}
	const host = input.host ?? base?.host;
	if (!host) throw new Error(`SSH host "${name}" is missing host`);
	const next: SSHHostConfig = base ? { ...base, host } : { host };
	if (input.username !== undefined) next.username = input.username;
	if (input.port !== undefined) next.port = input.port;
	if (input.keyPath !== undefined) next.keyPath = input.keyPath;
	if (input.description !== undefined) next.description = input.description;
	if (input.compat !== undefined) next.compat = input.compat;
	if (input.cwd !== undefined) next.remoteCwd = input.cwd;
	next.remotePort = input.remotePort ?? base?.remotePort ?? REMOTE_DEFAULT_PORT;
	next.id = targetExisting?.id ?? base?.id ?? remoteHostId(name, next);
	if (targetExisting || base) {
		await updateSSHHost(targetPath, name, next);
	} else {
		await addSSHHost(targetPath, name, next);
	}
	return {
		id: next.id,
		name,
		host: next.host,
		...(next.username ? { username: next.username } : {}),
		...(next.port !== undefined ? { port: next.port } : {}),
		...(next.keyPath ? { keyPath: next.keyPath } : {}),
		remotePort: next.remotePort!,
		...(next.remoteCwd ? { cwd: next.remoteCwd } : {}),
		...(next.description ? { description: next.description } : {}),
		scope,
	};
}

export async function removeRemoteSshHost(
	name: string,
	options: RemoteSshListOptions & { scope?: RemoteSshScope } = {},
): Promise<void> {
	const { project, user } = await readBoth(options);
	const inUser = user.hosts?.[name] !== undefined;
	const inProject = project.hosts?.[name] !== undefined;
	const scope = options.scope ?? (inProject ? "project" : inUser ? "user" : undefined);
	if (!scope) throw new Error(`Remote SSH host "${name}" is not configured`);
	const targetPath =
		scope === "user"
			? (options.userPath ?? getSSHConfigPath("user", options.cwd))
			: (options.projectPath ?? getSSHConfigPath("project", options.cwd));
	await removeSSHHost(targetPath, name);
}
