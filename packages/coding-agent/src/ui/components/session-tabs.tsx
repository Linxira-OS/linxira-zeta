/** @jsxImportSource @linxiraos/pi-tui */
/**
 * Connected-mode session tab strip.
 *
 * Backend-owned tabs across every project: each tab shows the repository name
 * and its path, the active tab is highlighted, `×` closes only the view, and
 * `+` opens the existing all-project resume picker. The strip measures itself
 * against the terminal's columns, caps long labels, and folds the tabs that do
 * not fit behind a `…N` control that opens the same picker. Rendered through
 * TSP primitives so Tern and plain terminals draw the same strip.
 */
import type { Accessor, JSXNode } from "@linxiraos/pi-tui";
import { visibleWidth } from "@linxiraos/pi-tui/text/width";
import type { BackendTab, BackendTabsState } from "../../backend/client";
import { shortenPath } from "../../utils/render-utils";
import { truncateToWidth } from "../../utils/text-width";

/** The session this client shows while the backend has no tab for it yet. */
export interface SessionTabsCurrent {
	readonly repoName?: string;
	readonly path?: string;
	readonly title?: string;
}

export interface SessionTabsModel {
	readonly state: Accessor<BackendTabsState>;
	/** Terminal columns the header strip may use, so the strip can fold tabs that do not fit. */
	readonly columns: Accessor<number>;
	readonly onActivate: (tabId: string) => void;
	readonly onClose: (tabId: string) => void;
	readonly onAdd: () => void;
	/** The current session, shown as a default tab before the backend reports any tab. */
	readonly current?: Accessor<SessionTabsCurrent | undefined>;
}

/** Widest a tab label may grow, in cells, before it is ellipsized. */
const MAX_TAB_LABEL_CELLS = 32;
/** Cells a button draws around its text: `[ ` and ` ]`. */
const BUTTON_CHROME_CELLS = 4;
/** Cells a tab's close control draws: `[ × ]`. */
const CLOSE_CELLS = 5;
/** Cells the strip's `gap="xs"` leaves between two controls. */
const STRIP_GAP_CELLS = 1;

function capTabLabel(label: string): string {
	return visibleWidth(label) <= MAX_TAB_LABEL_CELLS ? label : truncateToWidth(label, MAX_TAB_LABEL_CELLS);
}

function tabPathLabel(tab: Pick<BackendTab, "projectRoot" | "cwd">): string {
	const raw = tab.projectRoot || tab.cwd || "";
	const shortened = shortenPath(raw);
	return shortened.length > 48 ? `…${shortened.slice(-47)}` : shortened;
}

function tabButtonLabel(tab: BackendTab, active: boolean): string {
	const running = tab.activity === "running";
	const marker = active ? (running ? "●" : "▸") : running ? "○" : "";
	const repo = tab.repoName || tab.sessionId;
	const path = tabPathLabel(tab);
	const core = path && path !== repo ? `${repo} ${path}` : repo;
	return capTabLabel(marker ? `${marker} ${core}` : core);
}

/** The fallback current-session tab before the backend reports any tab. */
function currentTabLabel(current: SessionTabsCurrent | undefined): string {
	const repo = current?.repoName?.trim() || "";
	const path = current?.path ? tabPathLabel({ projectRoot: current.path, cwd: current.path }) : "";
	const core = path && path !== repo ? `${repo} ${path}` : repo;
	return capTabLabel(core ? `▸ ${core}` : "▸ Current session");
}

/** The pinned `+` control. */
const ADD_COLUMNS = BUTTON_CHROME_CELLS + visibleWidth("+");

interface TabsLayout {
	readonly start: number;
	readonly count: number;
	readonly hidden: number;
	/** Whether the `…N` control is shown; false when even it would push `+` out. */
	readonly overflow: boolean;
}

/**
 * Picks the window of tabs that fits beside `…N` and the pinned `+`. When the
 * active tab would fall outside the window, the window slides right to end at
 * the active tab. Returns no tabs and no `…N` on a strip too narrow for either.
 */
function sessionTabsLayout(labels: readonly string[], activeIndex: number, columns: number): TabsLayout {
	const totalTabs = labels.length;
	const widths = labels.map(label => visibleWidth(label) + BUTTON_CHROME_CELLS + CLOSE_CELLS);
	const available = Math.max(0, Math.floor(columns));
	const prefix = [0];
	for (const width of widths) prefix.push(prefix[prefix.length - 1]! + width);
	if (prefix[totalTabs]! + ADD_COLUMNS + totalTabs * STRIP_GAP_CELLS <= available) {
		return { start: 0, count: totalTabs, hidden: 0, overflow: false };
	}
	for (let shown = totalTabs - 1; shown >= 0; shown--) {
		const hidden = totalTabs - shown;
		const start = shown > 0 && activeIndex >= shown ? Math.min(activeIndex - shown + 1, totalTabs - shown) : 0;
		const overflowColumns = BUTTON_CHROME_CELLS + visibleWidth(`…${hidden}`);
		const total =
			prefix[start + shown]! - prefix[start]! + overflowColumns + ADD_COLUMNS + (shown + 1) * STRIP_GAP_CELLS;
		if (total <= available) {
			return { start, count: shown, hidden, overflow: true };
		}
	}
	return { start: 0, count: 0, hidden: totalTabs, overflow: false };
}

export function SessionTabs(props: SessionTabsModel): JSXNode {
	return (
		<row
			key="session-tabs"
			role="zeta.session.tabs"
			gap="xs"
			align="center"
			onAction={act => {
				if (act === "session-tabs.add" || act === "session-tabs.overflow") {
					props.onAdd();
					return;
				}
				if (act.startsWith("session-tabs.activate:")) {
					props.onActivate(act.slice("session-tabs.activate:".length));
					return;
				}
				if (act.startsWith("session-tabs.close:")) {
					props.onClose(act.slice("session-tabs.close:".length));
				}
			}}
		>
			{() => {
				const tabs = props.state().tabs;
				if (tabs.length === 0) {
					const current = props.current?.();
					return (
						<row key="current-session" gap="none" align="center">
							<button
								key="current"
								role="zeta.session.tab"
								text={currentTabLabel(current)}
								variant="primary"
								on={true}
								title={current?.title ?? current?.path ?? "Current session"}
							/>
						</row>
					);
				}
				const labels = tabs.map(tab => tabButtonLabel(tab, tab.active));
				const activeIndex = tabs.findIndex(tab => tab.active);
				const layout = sessionTabsLayout(labels, activeIndex, props.columns());
				const nodes: JSXNode[] = tabs.slice(layout.start, layout.start + layout.count).map((tab, offset) => {
					const label = labels[layout.start + offset]!;
					return (
						<row key={`tab-${tab.id}`} gap="none" align="center" shrink={0}>
							<button
								key={`open-${tab.id}`}
								role="zeta.session.tab"
								text={label}
								variant={tab.active ? "primary" : "quiet"}
								on={tab.active}
								shrink={0}
								tone={tab.activity === "running" ? "success" : tab.available ? undefined : "warning"}
								title={
									tab.title
										? `${tab.title} — ${tab.projectRoot || tab.cwd}`
										: tab.projectRoot || tab.cwd || tab.sessionId
								}
								actions={{ click: `session-tabs.activate:${tab.id}` }}
							/>
							<button
								key={`close-${tab.id}`}
								role="zeta.session.tab.close"
								text="×"
								variant="quiet"
								size="sm"
								shrink={0}
								title={`Close tab ${tab.repoName || tab.sessionId} (conversation keeps running)`}
								actions={{ click: `session-tabs.close:${tab.id}` }}
							/>
						</row>
					);
				});
				if (layout.overflow && layout.hidden > 0) {
					const plural = layout.hidden === 1 ? "tab" : "tabs";
					nodes.push(
						<button
							key="overflow"
							role="zeta.session.tab.overflow"
							text={`…${layout.hidden}`}
							variant="quiet"
							shrink={0}
							title={`Show ${layout.hidden} hidden ${plural} (opens the session picker)`}
							actions={{ click: "session-tabs.overflow" }}
						/>,
					);
				}
				return nodes;
			}}
			<button
				key="add"
				role="zeta.session.tab.add"
				text="+"
				variant="quiet"
				shrink={0}
				title="Open another session (+)"
				actions={{ click: "session-tabs.add" }}
			/>
		</row>
	);
}
