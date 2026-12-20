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

export interface SessionTabsModel {
	readonly state: Accessor<BackendTabsState>;
	readonly onActivate: (tabId: string) => void;
	readonly onClose: (tabId: string) => void;
	readonly onAdd: () => void;
}

function tabPathLabel(tab: BackendTab): string {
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
			{() =>
				props.state().tabs.map(tab => (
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
							title={`Close tab ${tab.repoName || tab.sessionId} (conversation keeps running)`}
							actions={{ click: `session-tabs.close:${tab.id}` }}
						/>
					</row>
				))
			}
			<button
				key="add"
				role="zeta.session.tab.add"
				text="+"
				variant="quiet"
				title="Open another session (+)"
				actions={{ click: "session-tabs.add" }}
			/>
		</row>
	);
}
