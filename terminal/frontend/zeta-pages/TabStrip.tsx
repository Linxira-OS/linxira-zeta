/**
 * Backend-owned session tab strip (ADR-0183).
 *
 * Reads the shared `SessionTabsRegistry` view through `tabs.list`, activates
 * tabs with `tabs.activate` and closes only the tab view with `tabs.close`
 * (the backend session keeps running). Mutations carry the view revision; a
 * `STATE_VERSION_CONFLICT` reloads the latest strip instead of overwriting it.
 * Opening a new tab uses the Host's existing `projects.list` + `session.create`
 * + `tabs.open` operations, never a second session store.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type {
	CommandInput,
	PagesClient,
	SessionCreateResult,
	SessionTabActivity,
	SessionTabsView,
	SessionTabView,
	TabsOpenInput,
	WorkspaceId,
	WorkspaceListReadModel,
} from "@linxiraos/pages-contract";
import { hostErrorMessage, waitReceipt } from "./hostError";
import { createHostEventController } from "./hostEvents";
import { useI18n } from "./i18n";
import "./styles/tabs.css";

const TAB_ACTIVITY_KEYS: Readonly<Record<SessionTabActivity, string>> = {
	running: "tabs.activity.running",
	waiting: "tabs.activity.waiting",
	idle: "tabs.activity.idle",
};

type TabReceiptClient = Pick<PagesClient, "command" | "subscribe">;
type TabClient = Pick<PagesClient, "query" | "command" | "subscribe">;

export async function loadSessionTabs(client: Pick<PagesClient, "query">): Promise<SessionTabsView> {
	return await client.query("tabs.list", {});
}

async function runTabsCommand<TName extends "tabs.open" | "tabs.activate" | "tabs.close">(
	client: TabReceiptClient,
	name: TName,
	input: CommandInput<TName>,
): Promise<SessionTabsView> {
	const handle = await client.command(name, input);
	return await waitReceipt<SessionTabsView>(client, handle.requestId);
}

export function isStateVersionConflict(error: unknown): boolean {
	return typeof error === "object" && error !== null && "code" in error && error.code === "STATE_VERSION_CONFLICT";
}

export interface TabActionResult {
	readonly view: SessionTabsView;
	readonly conflict: boolean;
}

async function mutateTabWithReload(
	client: Pick<PagesClient, "query" | "command" | "subscribe">,
	action: () => Promise<SessionTabsView>,
): Promise<TabActionResult> {
	try {
		return { view: await action(), conflict: false };
	} catch (error) {
		if (!isStateVersionConflict(error)) throw error;
		return { view: await loadSessionTabs(client), conflict: true };
	}
}

export async function activateTabAction(
	client: Pick<PagesClient, "query" | "command" | "subscribe">,
	view: SessionTabsView,
	tabId: string,
): Promise<TabActionResult> {
	return await mutateTabWithReload(client, () =>
		runTabsCommand(client, "tabs.activate", { tabId, revision: view.revision }),
	);
}

export async function closeTabAction(
	client: Pick<PagesClient, "query" | "command" | "subscribe">,
	view: SessionTabsView,
	tabId: string,
): Promise<TabActionResult> {
	return await mutateTabWithReload(client, () =>
		runTabsCommand(client, "tabs.close", { tabId, revision: view.revision }),
	);
}

export async function openTabAction(
	client: TabReceiptClient,
	input: TabsOpenInput,
): Promise<SessionTabsView> {
	return await runTabsCommand(client, "tabs.open", input);
}

export function pickWorkspaceIdForNewSession(list: WorkspaceListReadModel): WorkspaceId | undefined {
	return (
		list.activeWorkspaceId ??
		list.defaultWorkspaceId ??
		list.workspaces.find(workspace => workspace.active)?.workspaceId ??
		list.workspaces[0]?.workspaceId
	);
}

/**
 * Open a fresh session in the active/default workspace and put it in a tab.
 * Returns null when the Host inventory has no workspace to create it in.
 */
export async function createSessionTab(client: TabClient): Promise<SessionTabsView | null> {
	const projects = await client.query("projects.list", {});
	const workspaceId = pickWorkspaceIdForNewSession(projects);
	if (workspaceId === undefined) return null;
	const handle = await client.command("session.create", { workspaceId });
	const created = await waitReceipt<SessionCreateResult>(client, handle.requestId);
	return await openTabAction(client, { sessionId: created.sessionId, activate: true });
}

/** Refresh callback on every coalesced Host invalidation burst. */
export function attachTabsInvalidation(
	client: Pick<PagesClient, "subscribe"> | undefined,
	onInvalidate: () => void,
): () => void {
	const controller = createHostEventController(client);
	const off = controller.subscribe(() => onInvalidate());
	return () => {
		off();
		controller.dispose();
	};
}

export interface VisibilityEventSource {
	readonly visibilityState?: string;
	addEventListener(type: string, listener: () => void): void;
	removeEventListener(type: string, listener: () => void): void;
}

/** Refresh when the page becomes visible again (returns the cleanup function). */
export function attachVisibilityRefresh(
	onVisible: () => void,
	source?: VisibilityEventSource,
): () => void {
	const target =
		source ?? (typeof document === "undefined" ? undefined : (document as unknown as VisibilityEventSource));
	if (target === undefined) return () => {};
	const listener = () => {
		if (target.visibilityState === "visible") onVisible();
	};
	target.addEventListener("visibilitychange", listener);
	return () => target.removeEventListener("visibilitychange", listener);
}

export function tabTitle(tab: SessionTabView): string {
	const title = tab.title?.trim() ?? "";
	if (title !== "") return title;
	const repo = tab.repoName.trim();
	return repo !== "" ? repo : tab.sessionId;
}

export interface SessionTabStripViewProps {
	readonly view: SessionTabsView | null;
	readonly loading?: boolean;
	readonly error?: string;
	readonly notice?: string;
	readonly busyTabId?: string | null;
	readonly adding?: boolean;
	readonly addDisabled?: boolean;
	readonly addHint?: string;
	readonly onActivate?: (tab: SessionTabView) => void;
	readonly onClose?: (tab: SessionTabView) => void;
	readonly onAdd?: () => void;
	readonly onRefresh?: () => void;
}

/** Presentational tab strip; SSR-testable without a live Host. */
export function SessionTabStripView({
	view,
	loading = false,
	error = "",
	notice = "",
	busyTabId = null,
	adding = false,
	addDisabled = false,
	addHint = "",
	onActivate,
	onClose,
	onAdd,
	onRefresh,
}: SessionTabStripViewProps) {
	const { t } = useI18n();
	const tabs = view?.tabs ?? [];
	const blocked = busyTabId !== null || adding;

	return (
		<div className="zp-tabbar" role="region" aria-label={t("tabs.label")}>
			<div className="zp-tabs">
				{tabs.map(tab => {
					const title = tabTitle(tab);
					return (
						<div
							key={tab.id}
							className={`zp-tab${tab.active ? " is-active" : ""}${tab.available ? "" : " is-unavailable"}${
								tab.live ? "" : " is-offline"
							}`}
							data-tab-id={tab.id}
						>
							<button
								type="button"
								className="zp-tab-main"
								aria-current={tab.active ? "true" : undefined}
								disabled={busyTabId === tab.id}
								onClick={() => onActivate?.(tab)}
							>
								<span className="zp-tab-title">{title}</span>
								<span className="zp-tab-meta">
									{tab.repoName !== "" ? (
										<span className="zp-tab-repo" title={tab.repoName}>
											{tab.repoName}
										</span>
									) : null}
									{tab.active ? <span className="chip blue xs">{t("tabs.active")}</span> : null}
									<span className={tab.live ? "chip green xs" : "chip gray xs"}>
										{tab.live ? t("tabs.live") : t("tabs.offline")}
									</span>
									{!tab.available ? (
										<span className="chip amber xs">{t("tabs.unavailable")}</span>
									) : null}
									{tab.activity !== undefined ? (
										<span className={`chip xs zp-tab-activity activity-${tab.activity}`}>
											{t(TAB_ACTIVITY_KEYS[tab.activity])}
										</span>
									) : null}
									{tab.warning !== undefined && tab.warning !== "" ? (
										<span className="zp-tab-warn" title={tab.warning}>
											{t("tabs.warning")}
										</span>
									) : null}
								</span>
							</button>
							<button
								type="button"
								className="zp-tab-close"
								aria-label={t("tabs.closeAria", { title })}
								title={t("tabs.closeHint")}
								disabled={busyTabId === tab.id}
								onClick={() => onClose?.(tab)}
							>
								×
							</button>
						</div>
					);
				})}
				{tabs.length === 0 && !loading ? <span className="zp-tab-empty">{t("tabs.empty")}</span> : null}
				{loading && view === null ? <span className="zp-tab-empty">{t("tabs.loading")}</span> : null}
			</div>
			<button
				type="button"
				className="zp-tab-add"
				aria-label={t("tabs.addAria")}
				title={addDisabled && addHint !== "" ? addHint : t("tabs.add")}
				disabled={blocked || addDisabled}
				onClick={() => onAdd?.()}
			>
				{adding ? t("tabs.adding") : "+"}
			</button>
			{error !== "" ? (
				<span className="zp-tabbar-error" role="alert">
					{error}
				</span>
			) : null}
			{error !== "" && onRefresh !== undefined ? (
				<button type="button" className="btn outline small" onClick={() => onRefresh?.()}>
					{t("tabs.retry")}
				</button>
			) : null}
			{notice !== "" ? (
				<span className="zp-tabbar-notice" role="status">
					{notice}
				</span>
			) : null}
			{addDisabled && addHint !== "" ? <span className="zp-tabbar-note">{addHint}</span> : null}
		</div>
	);
}

export function SessionTabStrip({ client }: { client: PagesClient }) {
	const { t } = useI18n();
	const [view, setView] = useState<SessionTabsView | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");
	const [notice, setNotice] = useState("");
	const [busyTabId, setBusyTabId] = useState<string | null>(null);
	const [adding, setAdding] = useState(false);
	const loadToken = useRef(0);
	const inFlight = useRef<Promise<void> | undefined>(undefined);

	const load = useCallback(
		async (quiet = false) => {
			if (inFlight.current !== undefined) return inFlight.current;
			const token = ++loadToken.current;
			const task = (async () => {
				if (!quiet) setLoading(true);
				try {
					const next = await loadSessionTabs(client);
					if (token !== loadToken.current) return;
					setView(next);
					setError("");
				} catch (cause) {
					if (token !== loadToken.current) return;
					setError(hostErrorMessage(cause, t("tabs.loadError")));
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

	useEffect(() => {
		return attachTabsInvalidation(client, () => {
			void load(true);
		});
	}, [client, load]);

	useEffect(() => {
		return attachVisibilityRefresh(() => {
			void load(true);
		});
	}, [load]);

	const activate = useCallback(
		async (tab: SessionTabView) => {
			if (view === null || busyTabId !== null || adding || tab.active) return;
			setBusyTabId(tab.id);
			setError("");
			setNotice("");
			try {
				const result = await activateTabAction(client, view, tab.id);
				setView(result.view);
				if (result.conflict) setNotice(t("tabs.conflictReloaded"));
			} catch (cause) {
				setError(hostErrorMessage(cause, t("tabs.error")));
			} finally {
				setBusyTabId(null);
			}
		},
		[adding, busyTabId, client, t, view],
	);

	const close = useCallback(
		async (tab: SessionTabView) => {
			if (view === null || busyTabId !== null || adding) return;
			setBusyTabId(tab.id);
			setError("");
			setNotice("");
			try {
				const result = await closeTabAction(client, view, tab.id);
				setView(result.view);
				if (result.conflict) setNotice(t("tabs.conflictReloaded"));
			} catch (cause) {
				setError(hostErrorMessage(cause, t("tabs.error")));
			} finally {
				setBusyTabId(null);
			}
		},
		[adding, busyTabId, client, t, view],
	);

	const add = useCallback(async () => {
		if (busyTabId !== null || adding) return;
		setAdding(true);
		setError("");
		setNotice("");
		try {
			const next = await createSessionTab(client);
			if (next === null) {
				setError(t("tabs.addNoWorkspace"));
				return;
			}
			setView(next);
		} catch (cause) {
			setError(hostErrorMessage(cause, t("tabs.error")));
		} finally {
			setAdding(false);
		}
	}, [adding, busyTabId, client, t]);

	const refresh = useCallback(() => {
		void load(true);
	}, [load]);

	return (
		<SessionTabStripView
			view={view}
			loading={loading}
			error={error}
			notice={notice}
			busyTabId={busyTabId}
			adding={adding}
			onActivate={tab => void activate(tab)}
			onClose={tab => void close(tab)}
			onAdd={() => void add()}
			onRefresh={refresh}
		/>
	);
}
