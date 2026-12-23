/**
 * `/pages/plugins` — localhost plugin management for the user and project
 * scopes.
 *
 * Reads the configured plugin inventory from `skills.get` and drives the
 * Host's plugin lifecycle commands (`plugins.setEnabled`, `plugins.install`,
 * `plugins.uninstall`, `plugins.upgrade`). Session-only toggles stay in the
 * terminal plugin settings; this page writes only persisted user/project
 * state. Plugin-supplied text is rendered as plain React text, never as HTML.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type {
	CommandInput,
	CommandName,
	ExtensibilityReadModel,
	PagesClient,
	PluginRecord,
} from "@linxiraos/pages-contract";
import { hostErrorMessage, waitReceipt } from "./hostError";
import { useHostInvalidation } from "./hostEvents";
import { useI18n } from "./i18n";
import "./plugins.css";

type InstallScope = "user" | "project";

interface PendingUninstall {
	readonly name: string;
	readonly scope: "user" | "project";
}

const SOURCE_KIND_KEYS: Readonly<Record<PluginRecord["sourceKind"], string>> = {
	npm: "plugins.source.npm",
	marketplace: "plugins.source.marketplace",
	link: "plugins.source.link",
	git: "plugins.source.git",
};

/** Effective state: a copy shadowed by an enabled project install is not active. */
export function pluginEffectiveEnabled(plugin: PluginRecord): boolean {
	return plugin.enabled && plugin.shadowedBy === undefined;
}

/** Split the flat inventory into the two persisted scopes the page edits. */
export function groupPluginsByScope(plugins: readonly PluginRecord[]): {
	readonly user: readonly PluginRecord[];
	readonly project: readonly PluginRecord[];
} {
	const user: PluginRecord[] = [];
	const project: PluginRecord[] = [];
	for (const plugin of plugins) {
		if (plugin.scope === "project") project.push(plugin);
		else user.push(plugin);
	}
	return { user, project };
}

function PluginRow({
	plugin,
	busyKey,
	confirmingUninstall,
	onToggle,
	onUpgrade,
	onUninstall,
	onConfirmUninstall,
	onCancelUninstall,
}: {
	readonly plugin: PluginRecord;
	readonly busyKey: string | null;
	readonly confirmingUninstall: boolean;
	readonly onToggle: (plugin: PluginRecord) => void;
	readonly onUpgrade: (plugin: PluginRecord) => void;
	readonly onUninstall: (plugin: PluginRecord) => void;
	readonly onConfirmUninstall: (plugin: PluginRecord) => void;
	readonly onCancelUninstall: () => void;
}) {
	const { t } = useI18n();
	const effective = pluginEffectiveEnabled(plugin);
	const busy = busyKey !== null;
	const rowKey = `${plugin.scope}:${plugin.name}`;
	const canUpgrade = plugin.sourceKind !== "link";
	const items = [...plugin.toolItems, ...plugin.commandItems, ...plugin.hookItems, ...plugin.uiItems];
	return (
		<article className={effective ? "plugins-row" : "plugins-row is-muted"}>
			<header className="plugins-row-head">
				<div className="plugins-identity">
					<h3>{plugin.title}</h3>
					<code className="plugins-id mono">{plugin.name}</code>
					{plugin.version !== "" ? <span className="chip outline xs mono">v{plugin.version}</span> : null}
					<span className="chip blue xs">{t(SOURCE_KIND_KEYS[plugin.sourceKind])}</span>
					<span className="chip gray xs">
						{plugin.scope === "project" ? t("plugins.scope.project") : t("plugins.scope.user")}
					</span>
				</div>
				<div className="plugins-row-status">
					<span className={effective ? "chip green xs" : "chip gray xs"}>
						{effective ? t("plugins.status.enabled") : t("plugins.status.disabled")}
					</span>
					{plugin.shadowedBy === "project" ? (
						<span className="chip amber xs">{t("plugins.status.shadowed")}</span>
					) : null}
					{plugin.status === "error" ? <span className="chip red xs">{t("plugins.status.error")}</span> : null}
				</div>
			</header>
			{plugin.err !== undefined ? <p className="plugins-row-error">{plugin.err}</p> : null}
			<div className="plugins-contrib">
				<span className="chip outline xs">
					{t("plugins.contrib.tools")} {plugin.tools}
				</span>
				<span className="chip outline xs">
					{t("plugins.contrib.commands")} {plugin.commands}
				</span>
				<span className="chip outline xs">
					{t("plugins.contrib.hooks")} {plugin.hooks}
				</span>
				{plugin.ui ? (
					<span className="chip outline xs">
						{t("plugins.contrib.ui")} {plugin.uiItems.length}
					</span>
				) : null}
				{items.length > 0 ? <span className="plugins-items mono">{items.join(" · ")}</span> : null}
			</div>
			<div className="plugins-row-actions">
				{confirmingUninstall ? (
					<>
						<span className="plugins-confirm">{t("plugins.confirm.uninstall")}</span>
						<button
							type="button"
							className="btn danger solid small"
							disabled={busy}
							onClick={() => onUninstall(plugin)}
						>
							{busyKey === `${rowKey}:uninstall`
								? t("plugins.action.uninstalling")
								: t("plugins.action.confirmUninstall")}
						</button>
						<button type="button" className="btn outline small" disabled={busy} onClick={onCancelUninstall}>
							{t("plugins.action.cancel")}
						</button>
					</>
				) : (
					<>
						<button
							type="button"
							className={plugin.enabled ? "btn outline small" : "btn primary small"}
							disabled={busy}
							onClick={() => onToggle(plugin)}
						>
							{busyKey === `${rowKey}:toggle`
								? t("plugins.action.working")
								: plugin.enabled
									? t("plugins.action.disable")
									: t("plugins.action.enable")}
						</button>
						{canUpgrade ? (
							<button
								type="button"
								className="btn outline small"
								disabled={busy}
								onClick={() => onUpgrade(plugin)}
							>
								{busyKey === `${rowKey}:upgrade`
									? t("plugins.action.updating")
									: t("plugins.action.update")}
							</button>
						) : null}
						<button
							type="button"
							className="btn danger small"
							disabled={busy}
							onClick={() => onConfirmUninstall(plugin)}
						>
							{t("plugins.action.uninstall")}
						</button>
					</>
				)}
			</div>
		</article>
	);
}

function ScopeSection({
	scope,
	plugins,
	busyKey,
	pendingUninstall,
	onToggle,
	onUpgrade,
	onUninstall,
	onConfirmUninstall,
	onCancelUninstall,
}: {
	readonly scope: InstallScope;
	readonly plugins: readonly PluginRecord[];
	readonly busyKey: string | null;
	readonly pendingUninstall: PendingUninstall | null;
	readonly onToggle: (plugin: PluginRecord) => void;
	readonly onUpgrade: (plugin: PluginRecord) => void;
	readonly onUninstall: (plugin: PluginRecord) => void;
	readonly onConfirmUninstall: (plugin: PluginRecord) => void;
	readonly onCancelUninstall: () => void;
}) {
	const { t } = useI18n();
	const title = scope === "project" ? t("plugins.section.project.title") : t("plugins.section.user.title");
	const hint = scope === "project" ? t("plugins.section.project.hint") : t("plugins.section.user.hint");
	const empty = scope === "project" ? t("plugins.section.project.empty") : t("plugins.section.user.empty");
	return (
		<section className="plugins-section card">
			<header className="plugins-section-head">
				<div>
					<h2>{title}</h2>
					<p className="plugins-section-hint">{hint}</p>
				</div>
				<span className="chip gray xs">{plugins.length}</span>
			</header>
			{plugins.length === 0 ? (
				<p className="plugins-empty">{empty}</p>
			) : (
				<div className="plugins-rows">
					{plugins.map(plugin => (
						<PluginRow
							key={`${plugin.scope}:${plugin.name}`}
							plugin={plugin}
							busyKey={busyKey}
							confirmingUninstall={
								pendingUninstall !== null &&
								pendingUninstall.name === plugin.name &&
								pendingUninstall.scope === plugin.scope
							}
							onToggle={onToggle}
							onUpgrade={onUpgrade}
							onUninstall={onUninstall}
							onConfirmUninstall={onConfirmUninstall}
							onCancelUninstall={onCancelUninstall}
						/>
					))}
				</div>
			)}
		</section>
	);
}

export interface PluginListProps {
	readonly plugins: readonly PluginRecord[];
	readonly busyKey: string | null;
	readonly pendingUninstall: PendingUninstall | null;
	readonly onToggle: (plugin: PluginRecord) => void;
	readonly onUpgrade: (plugin: PluginRecord) => void;
	readonly onUninstall: (plugin: PluginRecord) => void;
	readonly onConfirmUninstall: (plugin: PluginRecord) => void;
	readonly onCancelUninstall: () => void;
}

/** Presentational user/project scope lists; SSR-testable without a live Host. */
export function PluginList({
	plugins,
	busyKey,
	pendingUninstall,
	onToggle,
	onUpgrade,
	onUninstall,
	onConfirmUninstall,
	onCancelUninstall,
}: PluginListProps) {
	const groups = groupPluginsByScope(plugins);
	return (
		<>
			<ScopeSection
				scope="user"
				plugins={groups.user}
				busyKey={busyKey}
				pendingUninstall={pendingUninstall}
				onToggle={onToggle}
				onUpgrade={onUpgrade}
				onUninstall={onUninstall}
				onConfirmUninstall={onConfirmUninstall}
				onCancelUninstall={onCancelUninstall}
			/>
			<ScopeSection
				scope="project"
				plugins={groups.project}
				busyKey={busyKey}
				pendingUninstall={pendingUninstall}
				onToggle={onToggle}
				onUpgrade={onUpgrade}
				onUninstall={onUninstall}
				onConfirmUninstall={onConfirmUninstall}
				onCancelUninstall={onCancelUninstall}
			/>
		</>
	);
}

export function PluginsPage({ client }: { client: PagesClient }) {
	const { t } = useI18n();
	const [inventory, setInventory] = useState<ExtensibilityReadModel | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");
	const [notice, setNotice] = useState("");
	const [busyKey, setBusyKey] = useState<string | null>(null);
	const [installSource, setInstallSource] = useState("");
	const [installScope, setInstallScope] = useState<InstallScope>("user");
	const [pendingUninstall, setPendingUninstall] = useState<PendingUninstall | null>(null);
	const loadToken = useRef(0);
	const inFlight = useRef<Promise<void> | undefined>(undefined);

	const load = useCallback(
		async (quiet = false, fresh = false) => {
			if (inFlight.current !== undefined) {
				if (!fresh) return inFlight.current;
				await inFlight.current;
			}
			const token = ++loadToken.current;
			const task = (async () => {
				if (!quiet) setLoading(true);
				setError("");
				try {
					const result = await client.query("skills.get", {});
					if (token !== loadToken.current) return;
					setInventory(result);
				} catch (cause) {
					if (token !== loadToken.current) return;
					setError(hostErrorMessage(cause, t("plugins.loadError")));
				} finally {
					if (token === loadToken.current) setLoading(false);
				}
			})();
			inFlight.current = task;
			try {
				await task;
			} finally {
				if (inFlight.current === task) inFlight.current = undefined;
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

	const command = useCallback(
		async <TName extends CommandName>(name: TName, input: CommandInput<TName>): Promise<void> => {
			const handle = await client.command(name, input);
			await waitReceipt(client, handle.requestId);
		},
		[client],
	);

	const runMutation = useCallback(
		async (key: string, work: () => Promise<void>, okText: string): Promise<boolean> => {
			setBusyKey(key);
			setError("");
			setNotice("");
			try {
				await work();
				await load(true, true);
				setNotice(okText);
				return true;
			} catch (cause) {
				setError(hostErrorMessage(cause, t("plugins.operationError")));
				return false;
			} finally {
				setBusyKey(null);
			}
		},
		[load, t],
	);

	const toggle = useCallback(
		(plugin: PluginRecord) => {
			const next = !plugin.enabled;
			void runMutation(
				`${plugin.scope}:${plugin.name}:toggle`,
				async () => {
					await command("plugins.setEnabled", {
						name: plugin.name,
						enabled: next,
						scope: plugin.scope,
					});
				},
				t(next ? "plugins.notice.enabled" : "plugins.notice.disabled", { name: plugin.title }),
			);
		},
		[command, runMutation, t],
	);

	const upgrade = useCallback(
		(plugin: PluginRecord) => {
			void runMutation(
				`${plugin.scope}:${plugin.name}:upgrade`,
				async () => {
					await command("plugins.upgrade", { name: plugin.name, scope: plugin.scope });
				},
				t("plugins.notice.updated", { name: plugin.title }),
			);
		},
		[command, runMutation, t],
	);

	const uninstall = useCallback(
		(plugin: PluginRecord) => {
			void (async () => {
				const ok = await runMutation(
					`${plugin.scope}:${plugin.name}:uninstall`,
					async () => {
						await command("plugins.uninstall", { name: plugin.name, scope: plugin.scope });
					},
					t("plugins.notice.uninstalled", { name: plugin.title }),
				);
				if (ok) {
					setPendingUninstall(current =>
						current !== null && current.name === plugin.name && current.scope === plugin.scope
							? null
							: current,
					);
				}
			})();
		},
		[command, runMutation, t],
	);

	const submitInstall = useCallback(() => {
		const source = installSource.trim();
		if (source === "") return;
		void (async () => {
			const ok = await runMutation(
				"install",
				async () => {
					await command("plugins.install", {
						source,
						...(installScope === "project" ? { scope: "project" as const } : {}),
					});
				},
				t("plugins.notice.installed", { source }),
			);
			if (ok) setInstallSource("");
		})();
	}, [command, installScope, installSource, runMutation, t]);

	const pluginCount = inventory?.plugins.length ?? 0;
	const busy = busyKey !== null;
	const warnings = inventory?.warnings ?? [];

	const body = useMemo(() => {
		if (loading && inventory === null) {
			return <div className="zp-center muted">{t("plugins.loading")}</div>;
		}
		if (inventory === null) {
			return (
				<div className="zp-center">
					<div className="zp-card">
						<h1>{t("plugins.loadFailed")}</h1>
						<p className="zp-error">{error}</p>
						<div className="zp-actions">
							<button type="button" className="btn primary" onClick={() => void load()}>
								{t("plugins.retry")}
							</button>
						</div>
					</div>
				</div>
			);
		}
		return (
			<>
				{error !== "" ? (
					<div className="banner red" role="alert">
						{error}
					</div>
				) : null}
				{notice !== "" ? (
					<div className="banner blue" role="status">
						{notice}
					</div>
				) : null}
				{inventory.unavailableReason !== undefined ? (
					<div className="banner amber">{inventory.unavailableReason}</div>
				) : null}
				{warnings.length > 0 ? (
					<div className="banner amber">
						<ul className="plugins-warnings">
							{warnings.map(warning => (
								<li key={warning}>{warning}</li>
							))}
						</ul>
					</div>
				) : null}
				<p className="plugins-note">{t("plugins.sessionNote")}</p>
				<form
					className="plugins-install card"
					onSubmit={(event: FormEvent) => {
						event.preventDefault();
						submitInstall();
					}}
				>
					<header className="plugins-section-head">
						<div>
							<h2>{t("plugins.install.title")}</h2>
							<p className="plugins-section-hint">{t("plugins.install.hint")}</p>
						</div>
					</header>
					<div className="plugins-install-row">
						<label className="zp-field plugins-install-source">
							<span>{t("plugins.install.source")}</span>
							<input
								className="zp-input"
								value={installSource}
								spellCheck={false}
								placeholder={t("plugins.install.placeholder")}
								onChange={event => setInstallSource(event.target.value)}
							/>
						</label>
						<label className="zp-field plugins-install-scope">
							<span>{t("plugins.install.scope")}</span>
							<select
								className="zp-input"
								value={installScope}
								onChange={event =>
									setInstallScope(event.target.value === "project" ? "project" : "user")
								}
							>
								<option value="user">{t("plugins.install.scope.user")}</option>
								<option value="project">{t("plugins.install.scope.project")}</option>
							</select>
						</label>
						<button
							type="submit"
							className="btn primary"
							disabled={busy || installSource.trim() === ""}
						>
							{busyKey === "install" ? t("plugins.install.installing") : t("plugins.install.submit")}
						</button>
					</div>
					{installScope === "project" ? (
						<p className="plugins-section-hint">{t("plugins.install.projectHint")}</p>
					) : null}
				</form>
				<PluginList
					plugins={inventory.plugins}
					busyKey={busyKey}
					pendingUninstall={pendingUninstall}
					onToggle={toggle}
					onUpgrade={upgrade}
					onUninstall={uninstall}
					onConfirmUninstall={plugin => setPendingUninstall({ name: plugin.name, scope: plugin.scope })}
					onCancelUninstall={() => setPendingUninstall(null)}
				/>
			</>
		);
	}, [
		busy,
		busyKey,
		error,
		installScope,
		installSource,
		inventory,
		load,
		notice,
		pendingUninstall,
		submitInstall,
		t,
		toggle,
		upgrade,
		uninstall,
		warnings,
	]);

	return (
		<div className="plugins-page">
			<header className="plugins-head">
				<div>
					<h1>{t("plugins.title")}</h1>
					<p className="plugins-subtitle">{t("plugins.subtitle")}</p>
				</div>
				<div className="plugins-actions">
					<span className="chip gray xs">
						{t("plugins.installedCount")} {pluginCount}
					</span>
					<button
						type="button"
						className="btn outline"
						disabled={loading || busy}
						onClick={() => void load(true)}
					>
						{loading ? t("plugins.refreshing") : t("plugins.refresh")}
					</button>
				</div>
			</header>
			{body}
		</div>
	);
}
