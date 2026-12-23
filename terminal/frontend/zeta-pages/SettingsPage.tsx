/**
 * `/settings` — the web Settings panel (ADR-0183).
 *
 * Reads the normalized panel from the Host (`settings.panel.get`, localized by
 * `lang`), renders visible rows grouped by tab/section and writes ordinary
 * edits through `settings.panel.set`. The Host owns validation, credential
 * masking and the gateway writer; this page never persists secrets and shows
 * complex controls honestly instead of pretending they are editable.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
	PagesClient,
	SettingsPanelEntry,
	SettingsPanelLanguage,
	SettingsPanelOption,
	SettingsPanelReadModel,
	SettingsPanelSetInput,
	SettingsPanelSetResult,
} from "@linxiraos/pages-contract";
import { hostErrorMessage, waitReceipt } from "./hostError";
import { useHostInvalidation } from "./hostEvents";
import { useI18n } from "./i18n";
import "./styles/settings.css";

export interface SettingOptionView {
	readonly value: string;
	readonly label: string;
	readonly description?: string;
}

export function settingsPanelLanguage(locale: string): SettingsPanelLanguage {
	return locale.toLowerCase().startsWith("zh") ? "zh" : "en";
}

export async function loadSettingsPanel(
	client: Pick<PagesClient, "query">,
	lang: SettingsPanelLanguage,
): Promise<SettingsPanelReadModel> {
	return await client.query("settings.panel.get", { lang });
}

export async function saveSettingsPanel(
	client: Pick<PagesClient, "command" | "subscribe">,
	input: SettingsPanelSetInput,
): Promise<SettingsPanelSetResult> {
	const handle = await client.command("settings.panel.set", {
		path: input.path,
		value: input.value,
		...(input.lang === undefined ? {} : { lang: input.lang }),
	});
	const result = await waitReceipt<SettingsPanelSetResult>(client, handle.requestId);
	if (result.ok !== true) throw new Error("settings.panel.set did not confirm the write");
	return result;
}

export function settingOptions(entry: SettingsPanelEntry): readonly SettingOptionView[] {
	if (entry.options !== undefined && entry.options.length > 0) {
		return entry.options.map((option: SettingsPanelOption) => ({
			value: option.value,
			label: option.label,
			...(option.description === undefined ? {} : { description: option.description }),
		}));
	}
	return (entry.values ?? []).map(value => ({ value, label: value }));
}

export function isNumericTextEntry(entry: SettingsPanelEntry): boolean {
	return entry.type === "text" && typeof entry.value === "number";
}

export function isEditableSetting(entry: SettingsPanelEntry): boolean {
	if (entry.secret || entry.redacted || entry.readonly) return false;
	switch (entry.type) {
		case "boolean":
		case "text":
			return true;
		case "enum":
		case "multiselect":
			return settingOptions(entry).length > 0;
		default:
			return false;
	}
}

export function settingDraftFromEntry(entry: SettingsPanelEntry): unknown {
	switch (entry.type) {
		case "boolean":
			return entry.value === true;
		case "multiselect":
			return Array.isArray(entry.value)
				? entry.value.filter((value): value is string => typeof value === "string")
				: [];
		case "enum":
			if (typeof entry.value === "string") return entry.value;
			return settingOptions(entry)[0]?.value ?? "";
		case "text":
			return entry.value === undefined || entry.value === null ? "" : String(entry.value);
		default:
			return entry.value;
	}
}

export function settingsValueFromDraft(entry: SettingsPanelEntry, draft: unknown): unknown {
	switch (entry.type) {
		case "boolean":
			return draft === true;
		case "multiselect":
			return Array.isArray(draft)
				? draft.filter((value): value is string => typeof value === "string")
				: [];
		case "enum":
			return typeof draft === "string" ? draft : String(draft ?? "");
		case "text": {
			if (isNumericTextEntry(entry)) {
				const text = String(draft ?? "").trim();
				const parsed = Number(text);
				if (text === "" || !Number.isFinite(parsed)) throw new Error("invalid number");
				return parsed;
			}
			return draft === undefined || draft === null ? "" : String(draft);
		}
		default:
			return draft;
	}
}

export function sameSettingDraft(entry: SettingsPanelEntry, draft: unknown, initial: unknown): boolean {
	if (entry.type === "multiselect") {
		const left = Array.isArray(draft) ? draft.map(String).sort() : [];
		const right = Array.isArray(initial) ? initial.map(String).sort() : [];
		return left.length === right.length && left.every((value, index) => value === right[index]);
	}
	return draft === initial;
}

export function toggleMultiselectValue(
	optionValues: readonly string[],
	current: readonly string[],
	value: string,
	checked: boolean,
): string[] {
	const selected = new Set(current);
	if (checked) selected.add(value);
	else selected.delete(value);
	const ordered = optionValues.filter(option => selected.has(option));
	const extras = [...selected].filter(option => !optionValues.includes(option));
	return [...ordered, ...extras];
}

export function formatSettingValue(value: unknown): string {
	if (value === undefined) return "—";
	if (value === null) return "null";
	if (typeof value === "string") return value === "" ? '""' : value;
	if (typeof value === "number" || typeof value === "boolean") return String(value);
	try {
		return JSON.stringify(value, null, 2) ?? String(value);
	} catch {
		return String(value);
	}
}

export interface SettingsGroupView {
	readonly heading: string | undefined;
	readonly entries: readonly SettingsPanelEntry[];
}

/** Visible rows of one tab, ordered by the panel's declared group headings. */
export function settingsGroupsForTab(
	panel: SettingsPanelReadModel,
	tabId: string,
): readonly SettingsGroupView[] {
	const entries = panel.settings.filter(entry => entry.visible && entry.tab === tabId);
	const declared = panel.groups[tabId] ?? [];
	const buckets = new Map<string | undefined, SettingsPanelEntry[]>();
	buckets.set(undefined, []);
	for (const heading of declared) {
		if (!buckets.has(heading)) buckets.set(heading, []);
	}
	for (const entry of entries) {
		let list = buckets.get(entry.group);
		if (list === undefined) {
			list = [];
			buckets.set(entry.group, list);
		}
		list.push(entry);
	}
	const groups: SettingsGroupView[] = [];
	const ungrouped = buckets.get(undefined);
	if (ungrouped !== undefined && ungrouped.length > 0) groups.push({ heading: undefined, entries: ungrouped });
	for (const heading of declared) {
		const list = buckets.get(heading);
		if (list !== undefined && list.length > 0) groups.push({ heading, entries: list });
	}
	for (const [heading, list] of buckets) {
		if (heading === undefined || declared.includes(heading) || list.length === 0) continue;
		groups.push({ heading, entries: list });
	}
	return groups;
}

function enumOptionsForEntry(entry: SettingsPanelEntry): readonly SettingOptionView[] {
	const options = [...settingOptions(entry)];
	if (typeof entry.value === "string" && !options.some(option => option.value === entry.value)) {
		options.push({ value: entry.value, label: entry.value });
	}
	return options;
}

function multiselectOptionsForEntry(entry: SettingsPanelEntry): readonly SettingOptionView[] {
	const options = [...settingOptions(entry)];
	if (Array.isArray(entry.value)) {
		for (const value of entry.value) {
			if (typeof value !== "string" || options.some(option => option.value === value)) continue;
			options.push({ value, label: value });
		}
	}
	return options;
}

function derivedTabs(panel: SettingsPanelReadModel): ReadonlyArray<{ readonly id: string; readonly label: string }> {
	const seen = new Set<string>();
	const tabs: Array<{ id: string; label: string }> = [];
	for (const entry of panel.settings) {
		if (!entry.visible || seen.has(entry.tab)) continue;
		seen.add(entry.tab);
		tabs.push({ id: entry.tab, label: entry.tab });
	}
	return tabs;
}

function SettingRow({
	entry,
	busyPath,
	rowError,
	onSave,
}: {
	readonly entry: SettingsPanelEntry;
	readonly busyPath: string | null;
	readonly rowError: string;
	readonly onSave?: (entry: SettingsPanelEntry, value: unknown) => void | Promise<void>;
}) {
	const { t } = useI18n();
	const editable = isEditableSetting(entry);
	const readOnly = entry.secret || entry.redacted || entry.readonly;
	const complex = !readOnly && !editable;
	const initial = useMemo(() => settingDraftFromEntry(entry), [entry]);
	const serverKey = useMemo(() => JSON.stringify(entry.value ?? null), [entry.value]);
	const [draft, setDraft] = useState<unknown>(initial);
	const [localError, setLocalError] = useState("");

	useEffect(() => {
		setDraft(settingDraftFromEntry(entry));
		setLocalError("");
		// `serverKey`/`entry.type` capture the server value; `entry` itself is stable per panel row.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [entry.path, entry.type, serverKey]);

	const busy = busyPath === entry.path;
	const anyBusy = busyPath !== null;
	const dirty = editable && !sameSettingDraft(entry, draft, initial);
	const invalidNumber =
		entry.type === "text" &&
		isNumericTextEntry(entry) &&
		(() => {
			const text = String(draft ?? "").trim();
			return text === "" || !Number.isFinite(Number(text));
		})();

	const submit = () => {
		if (!editable || onSave === undefined || invalidNumber) return;
		let value: unknown;
		try {
			value = settingsValueFromDraft(entry, draft);
		} catch {
			setLocalError(t("settingsPage.invalidNumber"));
			return;
		}
		setLocalError("");
		void Promise.resolve(onSave(entry, value)).catch(() => {});
	};

	const control = (() => {
		if (entry.type === "boolean") {
			const checked = draft === true;
			return (
				<label className="settings-switch">
					<input
						type="checkbox"
						checked={checked}
						onChange={event => {
							setLocalError("");
							setDraft(event.target.checked);
						}}
					/>
					<span>{checked ? t("settingsPage.boolean.on") : t("settingsPage.boolean.off")}</span>
				</label>
			);
		}
		if (entry.type === "enum") {
			const options = enumOptionsForEntry(entry);
			const current = typeof draft === "string" ? draft : String(draft ?? "");
			return (
				<select
					className="zp-input settings-select"
					value={current}
					onChange={event => {
						setLocalError("");
						setDraft(event.target.value);
					}}
				>
					{options.map(option => (
						<option key={option.value} value={option.value} title={option.description}>
							{option.label}
						</option>
					))}
				</select>
			);
		}
		if (entry.type === "multiselect") {
			const options = multiselectOptionsForEntry(entry);
			const optionValues = options.map(option => option.value);
			const selected = Array.isArray(draft) ? draft.map(String) : [];
			return (
				<div className="settings-multi">
					{options.map(option => (
						<label key={option.value} className="settings-check" title={option.description}>
							<input
								type="checkbox"
								checked={selected.includes(option.value)}
								onChange={event => {
									setLocalError("");
									setDraft(
										toggleMultiselectValue(optionValues, selected, option.value, event.target.checked),
									);
								}}
							/>
							<span>{option.label}</span>
						</label>
					))}
				</div>
			);
		}
		return (
			<input
				className="zp-input settings-input"
				type={isNumericTextEntry(entry) ? "number" : "text"}
				value={String(draft ?? "")}
				spellCheck={false}
				onChange={event => {
					setLocalError("");
					setDraft(event.target.value);
				}}
			/>
		);
	})();

	return (
		<article
			className={`settings-row${readOnly ? " is-readonly" : ""}${complex ? " is-complex" : ""}`}
			data-path={entry.path}
		>
			<header className="settings-row-head">
				<div className="settings-row-title">
					<h3>{entry.label}</h3>
					<code className="settings-path mono">{entry.path}</code>
				</div>
				<div className="settings-row-badges">
					{entry.secret ? <span className="chip amber xs">{t("settingsPage.secret")}</span> : null}
					{entry.redacted ? <span className="chip amber xs">{t("settingsPage.redacted")}</span> : null}
					{entry.readonly ? <span className="chip gray xs">{t("settingsPage.readonly")}</span> : null}
					{entry.scopes.map(scope => (
						<span key={scope} className="chip outline xs">
							{scope === "project" ? t("settingsPage.scope.project") : t("settingsPage.scope.global")}
						</span>
					))}
				</div>
			</header>
			{entry.description !== undefined ? <p className="settings-desc">{entry.description}</p> : null}
			{entry.default !== undefined && !entry.secret ? (
				<span className="settings-default">
					{t("settingsPage.defaultLabel")}: {formatSettingValue(entry.default)}
				</span>
			) : null}
			{readOnly ? (
				<div className="settings-readonly">
					<span className="settings-value mono">{formatSettingValue(entry.value)}</span>
					{entry.secret || entry.redacted ? (
						<span className="settings-hint">{t("settingsPage.secretNote")}</span>
					) : null}
					{entry.readonly && !entry.secret && !entry.redacted ? (
						<span className="settings-hint">{t("settingsPage.readonlyNote")}</span>
					) : null}
				</div>
			) : complex ? (
				<div className="settings-complex">
					<p className="settings-hint">{t("settingsPage.complexType", { type: entry.type })}</p>
					<pre className="settings-value-json mono">{formatSettingValue(entry.value)}</pre>
				</div>
			) : (
				<div className="settings-control">
					{control}
					<div className="settings-row-actions">
						<button
							type="button"
							className="btn primary small"
							disabled={!dirty || anyBusy || invalidNumber || onSave === undefined}
							onClick={submit}
						>
							{busy ? t("settingsPage.saving") : t("settingsPage.save")}
						</button>
					</div>
					{invalidNumber ? <span className="settings-row-error">{t("settingsPage.invalidNumber")}</span> : null}
					{localError !== "" ? (
						<span className="settings-row-error" role="alert">
							{localError}
						</span>
					) : null}
					{rowError !== "" ? (
						<span className="settings-row-error" role="alert">
							{rowError}
						</span>
					) : null}
				</div>
			)}
		</article>
	);
}

export interface SettingsPanelViewProps {
	readonly panel: SettingsPanelReadModel | null;
	readonly loading?: boolean;
	readonly refreshing?: boolean;
	readonly error?: string;
	readonly notice?: string;
	readonly warning?: string;
	readonly selectedTabId?: string;
	readonly onSelectTab?: (tabId: string) => void;
	readonly onRefresh?: () => void;
	readonly onRetry?: () => void;
	readonly busyPath?: string | null;
	readonly rowErrors?: Readonly<Record<string, string>>;
	readonly onSave?: (entry: SettingsPanelEntry, value: unknown) => void | Promise<void>;
}

/** Presentational Settings panel; SSR-testable without a live Host. */
export function SettingsPanelView({
	panel,
	loading = false,
	refreshing = false,
	error = "",
	notice = "",
	warning = "",
	selectedTabId = "",
	onSelectTab,
	onRefresh,
	onRetry,
	busyPath = null,
	rowErrors = {},
	onSave,
}: SettingsPanelViewProps) {
	const { t } = useI18n();

	if (panel === null && loading) {
		return <div className="zp-center muted">{t("settingsPage.loading")}</div>;
	}
	if (panel === null) {
		return (
			<div className="zp-center">
				<div className="zp-card">
					<h1>{t("settingsPage.loadFailed")}</h1>
					<p className="zp-error">{error}</p>
					<div className="zp-actions">
						<button type="button" className="btn primary" onClick={() => (onRetry ?? onRefresh)?.()}>
							{t("settingsPage.retry")}
						</button>
					</div>
				</div>
			</div>
		);
	}

	const tabs = panel.tabs.length > 0 ? panel.tabs : derivedTabs(panel);
	const activeTabId = tabs.some(tab => tab.id === selectedTabId) ? selectedTabId : (tabs[0]?.id ?? "");
	const groups = settingsGroupsForTab(panel, activeTabId);

	return (
		<div className="settings-page">
			<header className="settings-head">
				<div>
					<h1>{t("settingsPage.title")}</h1>
					<p className="settings-subtitle">{t("settingsPage.subtitle")}</p>
				</div>
				<div className="settings-actions">
					{onRefresh !== undefined ? (
						<button type="button" className="btn outline" disabled={refreshing || loading} onClick={onRefresh}>
							{refreshing ? t("settingsPage.refreshing") : t("settingsPage.refresh")}
						</button>
					) : null}
				</div>
			</header>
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
			{warning !== "" ? (
				<div className="banner amber" role="status">
					{warning}
				</div>
			) : null}
			<div className="settings-layout">
				<nav className="settings-tabs" role="tablist" aria-label={t("settingsPage.tabsLabel")}>
					{tabs.map(tab => (
						<button
							key={tab.id}
							type="button"
							role="tab"
							aria-selected={tab.id === activeTabId}
							className="settings-tab"
							onClick={() => onSelectTab?.(tab.id)}
						>
							{tab.label}
						</button>
					))}
				</nav>
				<div className="settings-panel">
					{groups.length === 0 ? (
						<p className="settings-empty">{t("settingsPage.empty")}</p>
					) : (
						groups.map(group => (
							<section
								key={group.heading ?? "__ungrouped__"}
								className="settings-group"
								data-group={group.heading ?? ""}
							>
								{group.heading !== undefined && group.heading !== "" ? <h2>{group.heading}</h2> : null}
								<div className="settings-rows">
									{group.entries.map(entry => (
										<SettingRow
											key={entry.path}
											entry={entry}
											busyPath={busyPath}
											rowError={rowErrors[entry.path] ?? ""}
											onSave={onSave}
										/>
									))}
								</div>
							</section>
						))
					)}
				</div>
			</div>
		</div>
	);
}

export function SettingsPage({ client }: { client: PagesClient }) {
	const { t, locale } = useI18n();
	const lang = settingsPanelLanguage(locale);
	const [panel, setPanel] = useState<SettingsPanelReadModel | null>(null);
	const [loading, setLoading] = useState(true);
	const [refreshing, setRefreshing] = useState(false);
	const [error, setError] = useState("");
	const [notice, setNotice] = useState("");
	const [warning, setWarning] = useState("");
	const [rowErrors, setRowErrors] = useState<Readonly<Record<string, string>>>({});
	const [selectedTabId, setSelectedTabId] = useState("");
	const [busyPath, setBusyPath] = useState<string | null>(null);
	const loadToken = useRef(0);
	const inFlight = useRef<Promise<void> | undefined>(undefined);

	const load = useCallback(
		async (quiet = false) => {
			if (inFlight.current !== undefined) return inFlight.current;
			const token = ++loadToken.current;
			const task = (async () => {
				if (quiet) setRefreshing(true);
				else setLoading(true);
				try {
					const next = await loadSettingsPanel(client, lang);
					if (token !== loadToken.current) return;
					setPanel(next);
					setError("");
					setSelectedTabId(previous =>
						next.tabs.some(tab => tab.id === previous) ? previous : (next.tabs[0]?.id ?? ""),
					);
				} catch (cause) {
					if (token !== loadToken.current) return;
					setError(hostErrorMessage(cause, t("settingsPage.loadError")));
				} finally {
					if (token === loadToken.current) {
						setLoading(false);
						setRefreshing(false);
					}
				}
			})();
			inFlight.current = task;
			try {
				await task;
			} finally {
				if (inFlight.current === task) inFlight.current = undefined;
			}
		},
		[client, lang, t],
	);

	useEffect(() => {
		void load();
	}, [load]);

	useHostInvalidation(client, () => {
		void load(true);
	});

	const save = useCallback(
		async (entry: SettingsPanelEntry, value: unknown) => {
			setBusyPath(entry.path);
			setError("");
			setNotice("");
			setWarning("");
			setRowErrors(previous => {
				if (!(entry.path in previous)) return previous;
				const next = { ...previous };
				delete next[entry.path];
				return next;
			});
			try {
				const result = await saveSettingsPanel(client, { path: entry.path, value, lang });
				setPanel(result.panel);
				setSelectedTabId(previous =>
					result.panel.tabs.some(tab => tab.id === previous)
						? previous
						: (result.panel.tabs[0]?.id ?? ""),
				);
				if (result.overriddenBy !== undefined) {
					setWarning(t("settingsPage.overridden", { path: entry.path, layer: result.overriddenBy }));
				} else {
					setNotice(t("settingsPage.saved", { label: entry.label }));
				}
			} catch (cause) {
				const message = hostErrorMessage(cause, t("settingsPage.saveError"));
				setRowErrors(previous => ({ ...previous, [entry.path]: message }));
			} finally {
				setBusyPath(null);
			}
		},
		[client, lang, t],
	);

	return (
		<SettingsPanelView
			panel={panel}
			loading={loading}
			refreshing={refreshing}
			error={error}
			notice={notice}
			warning={warning}
			selectedTabId={selectedTabId}
			onSelectTab={setSelectedTabId}
			onRefresh={() => void load(true)}
			onRetry={() => void load()}
			busyPath={busyPath}
			rowErrors={rowErrors}
			onSave={save}
		/>
	);
}
