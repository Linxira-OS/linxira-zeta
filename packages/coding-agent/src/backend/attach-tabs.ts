/**
 * Tab-aware client controller for an attached `BackendAttachLink`.
 *
 * The backend owns the global tab strip. This controller mirrors it locally,
 * restores the active conversation on connect/reconnect, adds a tab when the
 * client switches or opens a session, and removes only the view when a tab is
 * closed. Switching tabs uses the link's existing `reattach`: the previous
 * backend session keeps running.
 */

import { tmpdir } from "node:os";
import { logger } from "@linxiraos/pi-utils";
import type { BackendClient, BackendPatchTabsInput, BackendTab, BackendTabsState } from "./client";
import { BackendHttpError } from "./client";

export interface BackendTabsHost {
	readonly client: Pick<BackendClient, "getTabs" | "openTab" | "patchTabs" | "deleteTab">;
	currentSessionId(): string;
	/** Current session metadata used when the client opens its first tab. */
	currentSessionContext(): { cwd: string; sessionFile?: string | null; title?: string };
	/** Existing tab switch: rebuild the view; the previous backend session keeps running. */
	reattach(sessionId: string): Promise<void>;
	/** Existing all-project resume selector (`showSessionSelector`). */
	showSessionSelector(options?: { initialScope?: "folder" | "all" }): void;
	/** Create a fresh backend session at `cwd` (default: the current cwd) and reattach. */
	newSession(cwd?: string): Promise<string>;
	showWarning(message: string): void;
	showError?(message: string): void;
}

export interface BackendTabsBootstrapOptions {
	/** An explicit `--attach-session` / `--attach-new` wins over the persisted active tab. */
	explicitTarget?: boolean;
}

const EMPTY_STATE: BackendTabsState = {
	revision: 0,
	tabs: [],
	activeTabId: null,
	activeSessionId: null,
	updatedAt: "",
	warnings: [],
};

function tabLabel(tab: BackendTab): string {
	const repo = tab.repoName || tab.projectRoot || tab.cwd;
	const title = tab.title?.trim();
	if (title) return `${repo} — ${title}`;
	return tab.sessionId;
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function isMissingSessionError(error: unknown): boolean {
	if (error instanceof BackendHttpError) return error.status === 404;
	if (error instanceof Error) return /session not found|no longer available|\b404\b/i.test(error.message);
	return false;
}

export class BackendTabsController {
	readonly #host: BackendTabsHost;
	#state: BackendTabsState = EMPTY_STATE;
	readonly #listeners = new Set<(state: BackendTabsState) => void>();
	/** The backend predates `/api/tabs`; keep the client working without chrome. */
	#unsupported = false;
	#active = false;

	constructor(host: BackendTabsHost) {
		this.#host = host;
	}

	get state(): BackendTabsState {
		return this.#state;
	}

	/** True once the backend answered the tab API (connected-mode strip is visible). */
	get active(): boolean {
		return this.#active && !this.#unsupported;
	}

	subscribe(listener: (state: BackendTabsState) => void): () => void {
		this.#listeners.add(listener);
		listener(this.#state);
		return () => {
			this.#listeners.delete(listener);
		};
	}

	#setState(next: BackendTabsState): void {
		this.#state = next;
		for (const listener of this.#listeners) listener(next);
	}

	/** Refresh and return the persisted active session id when it is still available. */
	async initialActiveSession(): Promise<string | undefined> {
		try {
			await this.refresh();
		} catch (error) {
			logger.debug("backend tabs: active session probe failed", { error: errorMessage(error) });
			return undefined;
		}
		if (this.#unsupported) return undefined;
		const active =
			this.#state.tabs.find(tab => tab.id === this.#state.activeTabId && tab.available) ??
			this.#state.tabs.find(tab => tab.available);
		return active?.sessionId;
	}

	#warn(message: string): void {
		this.#host.showWarning(message);
	}

	#error(message: string): void {
		(this.#host.showError ?? this.#host.showWarning)(message);
	}

	async refresh(): Promise<BackendTabsState> {
		if (this.#unsupported) return this.#state;
		try {
			const view = await this.#host.client.getTabs();
			this.#active = true;
			this.#setState(view);
			return view;
		} catch (error) {
			if (error instanceof BackendHttpError && error.status === 404) {
				this.#unsupported = true;
				this.#active = false;
				return this.#state;
			}
			throw error;
		}
	}

	/**
	 * First connection: read the global strip, drop missing tabs with a visible
	 * warning, then restore the active conversation (unless this launch named an
	 * explicit session/new target) or register the current session as a tab.
	 */
	async bootstrap(options: BackendTabsBootstrapOptions = {}): Promise<void> {
		try {
			await this.refresh();
		} catch (error) {
			logger.debug("backend tabs: initial refresh failed", { error: errorMessage(error) });
			return;
		}
		if (this.#unsupported) return;
		await this.#pruneMissing();

		if (!options.explicitTarget && (await this.#restoreActiveTab())) return;
		await this.syncCurrentSession();
	}

	/** Reconcile after the backend process was replaced/restarted. */
	async restoreAfterReconnect(): Promise<void> {
		if (this.#unsupported) return;
		try {
			await this.refresh();
		} catch (error) {
			logger.debug("backend tabs: reconnect refresh failed", { error: errorMessage(error) });
			return;
		}
		if (this.#unsupported) return;
		await this.#pruneMissing();
		if (await this.#restoreActiveTab()) return;
		await this.syncCurrentSession();
	}

	/** Reattach the active tab (or the next available one after skipping missing tabs). */
	async #restoreActiveTab(): Promise<boolean> {
		for (let remaining = this.#state.tabs.length; remaining >= 0; remaining--) {
			const active =
				this.#state.tabs.find(tab => tab.id === this.#state.activeTabId && tab.available) ??
				this.#state.tabs.find(tab => tab.available);
			if (!active) return false;
			if (active.sessionId === this.#host.currentSessionId()) return true;
			try {
				await this.#host.reattach(active.sessionId);
				return true;
			} catch (error) {
				if (!isMissingSessionError(error)) {
					this.#error(`Could not restore session tab: ${errorMessage(error)}`);
					return false;
				}
				await this.#removeUnavailable(active, error);
			}
		}
		return false;
	}

	/** Register/activate the session this client currently displays as a tab. */
	async syncCurrentSession(options: { activate?: boolean } = {}): Promise<void> {
		if (this.#unsupported) return;
		const sessionId = this.#host.currentSessionId();
		if (!sessionId) return;
		const activate = options.activate !== false;
		const existing = this.#state.tabs.find(
			tab =>
				tab.sessionId === sessionId ||
				(tab.sessionFile && tab.sessionFile === this.#host.currentSessionContext().sessionFile),
		);
		if (!existing) {
			const context = this.#host.currentSessionContext();
			try {
				const view = await this.#host.client.openTab({
					sessionId,
					...(context.sessionFile ? { sessionFile: context.sessionFile } : {}),
					...(context.title ? { title: context.title } : {}),
					activate,
				});
				this.#active = true;
				this.#setState(view);
			} catch (error) {
				if (error instanceof BackendHttpError && error.status === 404 && /not implemented/i.test(error.message)) {
					// Older backend without the route: keep the client usable without chrome.
					this.#unsupported = true;
					this.#active = false;
				} else {
					if (isMissingSessionError(error)) {
						this.#warn(`Could not add session tab: ${errorMessage(error)}`);
					} else {
						this.#error(`Could not add session tab: ${errorMessage(error)}`);
					}
				}
				return;
			}
			return;
		}
		if (activate && this.#state.activeTabId !== existing.id) {
			await this.#patch({ activeTabId: existing.id });
		}
	}

	async activateTab(tabId: string): Promise<boolean> {
		const tab = this.#state.tabs.find(entry => entry.id === tabId);
		if (!tab) return false;
		if (!tab.available) {
			await this.#removeUnavailable(
				tab,
				new Error(tab.warning ?? `Session ${tab.sessionId} is no longer available`),
			);
			return false;
		}
		if (tab.sessionId !== this.#host.currentSessionId()) {
			try {
				await this.#host.reattach(tab.sessionId);
			} catch (error) {
				if (isMissingSessionError(error)) {
					await this.#removeUnavailable(tab, error);
				} else {
					this.#error(`Could not switch to session tab: ${errorMessage(error)}`);
				}
				return false;
			}
		}
		const latest =
			this.#state.tabs.find(entry => entry.sessionId === tab.sessionId) ??
			this.#state.tabs.find(entry => entry.id === tab.id);
		if (latest && this.#state.activeTabId !== latest.id) {
			await this.#patch({ activeTabId: latest.id });
		}
		return true;
	}

	/** Close the tab view only: the backend session keeps running. */
	async closeTab(tabId: string): Promise<void> {
		const tab = this.#state.tabs.find(entry => entry.id === tabId);
		if (!tab) return;
		const wasCurrent = tab.sessionId === this.#host.currentSessionId();
		let view: BackendTabsState;
		try {
			view = await this.#host.client.deleteTab(tab.id);
			this.#setState(view);
		} catch (error) {
			if (error instanceof BackendHttpError && error.status === 404) {
				await this.refresh().catch(() => undefined);
				return;
			}
			this.#error(`Could not close session tab: ${errorMessage(error)}`);
			return;
		}
		if (!wasCurrent) {
			// Closing an inactive last tab must not leave the fallback showing the
			// current conversation as a tab-less strip: register it again.
			if (view.tabs.length === 0) await this.syncCurrentSession({ activate: true });
			return;
		}
		const next =
			view.tabs.find(entry => entry.id === view.activeTabId && entry.available) ??
			view.tabs.find(entry => entry.available);
		if (!next) {
			// The owner's close-last-tab action starts a fresh conversation instead
			// of stranding the strip at zero tabs. The closed session keeps running.
			await this.#startFreshAfterClose();
			return;
		}
		if (next.sessionId !== this.#host.currentSessionId()) {
			try {
				await this.#host.reattach(next.sessionId);
			} catch (error) {
				if (isMissingSessionError(error)) await this.#removeUnavailable(next, error);
				else logger.debug("backend tabs: switch after close failed", { error: errorMessage(error) });
			}
		}
	}

	/**
	 * Closing the last current tab starts a fresh session in the current cwd;
	 * if that cwd is no longer usable, fall back to the OS temp directory. The
	 * new session is registered as the strip's tab so the UI never sits in the
	 * zero-tab fallback after an explicit close.
	 */
	async #startFreshAfterClose(): Promise<void> {
		try {
			await this.#host.newSession();
		} catch {
			try {
				await this.#host.newSession(tmpdir());
			} catch (tempError) {
				this.#error(`Could not start a new session: ${errorMessage(tempError)}`);
				return;
			}
		}
		await this.syncCurrentSession({ activate: true });
	}

	/** `+`: reuse the existing all-project resume selector; its pick calls reattach (adding a tab). */
	openResumePage(): void {
		this.#host.showSessionSelector({ initialScope: "all" });
	}

	async cycleTab(delta: -1 | 1): Promise<boolean> {
		const available = this.#state.tabs.filter(tab => tab.available);
		if (available.length <= 1) return false;
		const currentId =
			this.#state.tabs.find(tab => tab.sessionId === this.#host.currentSessionId())?.id ?? this.#state.activeTabId;
		const index = Math.max(
			0,
			available.findIndex(tab => tab.id === currentId),
		);
		const next = available[(index + delta + available.length) % available.length]!;
		if (next.id === currentId) return false;
		return this.activateTab(next.id);
	}

	/** Reorder the strip (backend applies the same revision check). */
	async reorderTabs(order: string[]): Promise<void> {
		await this.#patch({ order });
	}

	async #patch(patch: Omit<BackendPatchTabsInput, "revision">): Promise<void> {
		for (let attempt = 0; attempt < 2; attempt++) {
			try {
				const view = await this.#host.client.patchTabs({ revision: this.#state.revision, ...patch });
				this.#active = true;
				this.#setState(view);
				return;
			} catch (error) {
				if (error instanceof BackendHttpError && error.status === 409 && attempt === 0) {
					await this.refresh();
					continue;
				}
				if (error instanceof BackendHttpError && error.status === 404 && /not implemented/i.test(error.message)) {
					this.#unsupported = true;
					return;
				}
				this.#error(`Could not update session tabs: ${errorMessage(error)}`);
				return;
			}
		}
	}

	async #pruneMissing(): Promise<void> {
		const missing = this.#state.tabs.filter(tab => !tab.available);
		for (const tab of missing) {
			await this.#removeUnavailable(
				tab,
				new Error(tab.warning ?? `Session ${tab.sessionId} is no longer available`),
				{
					warn: true,
					deleteRemote: true,
				},
			);
		}
	}

	async #removeUnavailable(
		tab: BackendTab,
		error: unknown,
		options: { warn?: boolean; deleteRemote?: boolean } = {},
	): Promise<boolean> {
		if (options.warn !== false) {
			this.#warn(`Session tab "${tabLabel(tab)}" is no longer available; removed. (${errorMessage(error)})`);
		}
		if (options.deleteRemote !== false) {
			try {
				const view = await this.#host.client.deleteTab(tab.id);
				this.#setState(view);
				return true;
			} catch (deleteError) {
				if (!(deleteError instanceof BackendHttpError && deleteError.status === 404)) {
					logger.debug("backend tabs: failed to delete missing tab remotely", {
						tabId: tab.id,
						error: errorMessage(deleteError),
					});
				}
			}
		}
		const tabs = this.#state.tabs.filter(entry => entry.id !== tab.id);
		const fallbackActive =
			this.#state.activeTabId === tab.id
				? (tabs.find(entry => entry.available)?.id ?? null)
				: this.#state.activeTabId;
		const fallbackSession =
			this.#state.activeTabId === tab.id
				? (tabs.find(entry => entry.id === fallbackActive)?.sessionId ?? null)
				: this.#state.activeSessionId;
		this.#setState({ ...this.#state, tabs, activeTabId: fallbackActive, activeSessionId: fallbackSession });
		return false;
	}
}
