/**
 * `/remote` — read-only Remote SSH host inventory for a paired device.
 *
 * The list is answered by the `zetacode serve` host on the machine that owns
 * the registry, so a phone or another browser sees which hosts exist without
 * receiving an identity key path or any credential. Connecting stays on the
 * serve host: this page never opens an SSH connection or edits the registry
 * (host management lives in Zeta Terminal, next to the tunnel it drives).
 */
import { useCallback, useEffect, useState } from "react";
import type { PagesClient } from "@linxiraos/pages-contract";
import type { RemoteHostListReadModel, RemoteHostRecord } from "./contract/index";
import { useHostInvalidation } from "./hostEvents";
import { hostErrorMessage } from "./hostError";
import { useI18n } from "./i18n";
import "./remoteHosts.css";

function hostTarget(host: RemoteHostRecord): string {
	const port = host.port === undefined ? "" : `:${host.port}`;
	const account = host.username === undefined ? "" : `${host.username}@`;
	return `${account}${host.host}${port}`;
}

/** Presentational inventory; SSR-testable without a live Host. */
export function RemoteHostList({ hosts }: { readonly hosts: readonly RemoteHostRecord[] }) {
	const { t } = useI18n();
	if (hosts.length === 0) {
		return <p className="remote-hosts-empty muted">{t("remote.hosts.empty")}</p>;
	}
	return (
		<ul className="remote-hosts-list">
			{hosts.map(host => (
				<li className="remote-hosts-row card" key={`${host.scope}:${host.name}`}>
					<header className="remote-hosts-head">
						<div className="remote-hosts-identity">
							<h2>{host.name}</h2>
							<span className="chip gray xs">
								{host.scope === "project" ? t("remote.hosts.scope.project") : t("remote.hosts.scope.user")}
							</span>
						</div>
						<code className="remote-hosts-target mono">{hostTarget(host)}</code>
					</header>
					<dl className="remote-hosts-facts">
						<div>
							<dt>{t("remote.hosts.gateway")}</dt>
							<dd className="mono">127.0.0.1:{host.remotePort}</dd>
						</div>
						<div>
							<dt>{t("remote.hosts.cwd")}</dt>
							<dd className="mono">{host.cwd ?? t("remote.hosts.cwdDefault")}</dd>
						</div>
						<div>
							<dt>{t("remote.hosts.auth")}</dt>
							<dd>{t("remote.hosts.authValue")}</dd>
						</div>
					</dl>
					{host.description !== undefined ? <p className="remote-hosts-desc">{host.description}</p> : null}
				</li>
			))}
		</ul>
	);
}

export function RemoteHostsPage({ client }: { readonly client: PagesClient }) {
	const { t } = useI18n();
	const [inventory, setInventory] = useState<RemoteHostListReadModel | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");

	const load = useCallback(
		async (quiet = false) => {
			if (!quiet) setLoading(true);
			setError("");
			try {
				setInventory(await client.query("remote.hosts.list", {}));
			} catch (cause) {
				setError(hostErrorMessage(cause, t("remote.hosts.loadError")));
			} finally {
				setLoading(false);
			}
		},
		[client, t],
	);

	useEffect(() => {
		void load();
	}, [load]);

	useHostInvalidation(client, () => {
		void load(true);
	});

	return (
		<section className="remote-hosts-section">
			<header className="remote-hosts-section-head">
				<div>
					<h1>{t("remote.hosts.title")}</h1>
					<p className="muted">{t("remote.hosts.subtitle")}</p>
				</div>
				<button type="button" className="btn outline small" onClick={() => void load()}>
					{t("remote.hosts.refresh")}
				</button>
			</header>
			<p className="remote-hosts-note muted small">{t("remote.hosts.readOnly")}</p>
			{loading ? <p className="muted">{t("remote.hosts.loading")}</p> : null}
			{error !== "" ? <p className="remote-hosts-error">{error}</p> : null}
			{!loading && error === "" && inventory !== null ? <RemoteHostList hosts={inventory.hosts} /> : null}
			<p className="remote-hosts-hint muted small">{t("remote.hosts.attachHint")}</p>
		</section>
	);
}
