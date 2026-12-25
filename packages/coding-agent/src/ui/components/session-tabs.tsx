/** @jsxImportSource @linxiraos/pi-tui */
/**
 * Connected-mode session tab strip.
 *
 * Backend-owned tabs across every project: each tab shows the repository name
 * and its path, the active tab is highlighted, `×` closes only the view, and
 * `+` opens the existing all-project resume picker. Rendered through TSP
 * primitives so Tern and plain terminals draw the same strip.
 */
import type { Accessor, JSXNode } from "@linxiraos/pi-tui";
import type { BackendTab, BackendTabsState } from "../../backend/client";
import { shortenPath } from "../../utils/render-utils";

/** The session this client shows while the backend has no tab for it yet. */
export interface SessionTabsCurrent {
	readonly repoName?: string;
	readonly path?: string;
	readonly title?: string;
}

export interface SessionTabsModel {
	readonly state: Accessor<BackendTabsState>;
	readonly onActivate: (tabId: string) => void;
	readonly onClose: (tabId: string) => void;
	readonly onAdd: () => void;
	/** The current session, shown as a default tab before the backend reports any tab. */
	readonly current?: Accessor<SessionTabsCurrent | undefined>;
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
	return marker ? `${marker} ${core}` : core;
}

/** The fallback current-session tab before the backend reports any tab. */
function currentTabLabel(current: SessionTabsCurrent | undefined): string {
	const repo = current?.repoName?.trim() || "";
	const path = current?.path ? tabPathLabel({ projectRoot: current.path, cwd: current.path }) : "";
	const core = path && path !== repo ? `${repo} ${path}` : repo;
	return core ? `▸ ${core}` : "▸ Current session";
}

export function SessionTabs(props: SessionTabsModel): JSXNode {
	return (
		<row
			key="session-tabs"
			role="zeta.session.tabs"
			gap="xs"
			align="center"
			onAction={act => {
				if (act === "session-tabs.add") {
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
				return tabs.map(tab => (
					<row key={`tab-${tab.id}`} gap="none" align="center">
						<button
							key={`open-${tab.id}`}
							role="zeta.session.tab"
							text={tabButtonLabel(tab, tab.active)}
							variant={tab.active ? "primary" : "quiet"}
							on={tab.active}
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
				));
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
