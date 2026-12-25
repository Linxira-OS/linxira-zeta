/**
 * Read-only Remote SSH host / serve endpoint inventory for the fallback pages
 * (ADR-0195, ADR-0201 S1).
 *
 * The pages host that answers `remote.hosts.list` is the `zetacode serve`
 * process on the machine that owns the host registry, so a paired phone or a
 * browser only ever sees this projection. It carries the facts needed to
 * recognize an endpoint — name, address, account, ports, remote cwd,
 * description and the `ssh.json` scope; serve endpoints carry their endpoint
 * kind and TLS fingerprint instead of SSH account fields — and deliberately
 * omits the identity key path and every credential. MyGo attaches through a
 * managed tunnel; the pages never open an SSH connection themselves.
 */
export interface RemoteHostRecord {
	/** Registry name; also the `zetacode remote attach <name>` target. */
	readonly name: string;
	/** SSH address/alias, or the serve endpoint host. */
	readonly host: string;
	readonly username?: string;
	/** SSH transport port; omitted when the CLI default (22) applies. */
	readonly port?: number;
	/** Loopback port of the remote `zetacode serve` gateway, or the serve HTTPS port. */
	readonly remotePort: number;
	/** Default remote working directory for new sessions. */
	readonly cwd?: string;
	readonly description?: string;
	/** Scope whose ssh.json holds this host. */
	readonly scope: "user" | "project";
	/** Present only for serve endpoints; absent means an SSH account. */
	readonly kind?: "serve";
	/** Canonical TLS SPKI pin (`sha256:<hex>`); serve endpoints only. */
	readonly fingerprint?: string;
}

export interface RemoteHostListReadModel {
	readonly hosts: ReadonlyArray<RemoteHostRecord>;
}
