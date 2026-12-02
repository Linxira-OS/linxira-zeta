// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

/**
 * Browser tab state for a webview block.
 *
 * The session is deliberately stored outside the block meta: it is a view
 * concern (like scroll position), not a durable object. `localStorage` keeps
 * tabs across Terminal restarts while the block keeps its own single `url`
 * meta for compatibility with older clients and other surfaces.
 *
 * A tab is the unit of a live guest: the renderer mounts one <webview> per
 * tab and keeps it alive while the tab exists. Closing the last tab leaves
 * the container empty instead of creating a replacement about:blank tab.
 */

export type BrowserTab = {
    id: string;
    url: string;
    title: string;
    /** Keep the tab across agent-turn cleanup. */
    persist?: boolean;
    /** User pinned the tab so it is not evicted automatically. */
    pin?: boolean;
    /** Owning agent name when the tab was opened by the agent bridge. */
    agentName?: string;
    /** Owning agent/session id when the tab was opened by the agent bridge. */
    ownerId?: string;
    /** Opened by an agent automation request (used for window.open routing). */
    automation?: boolean;
};

export type BrowserTabState = {
    tabs: BrowserTab[];
    activeTabId: string;
};

export type BrowserTabPatch = Partial<
    Pick<BrowserTab, "url" | "title" | "persist" | "pin" | "agentName" | "ownerId" | "automation">
>;

export type BrowserTabAddOptions = Omit<BrowserTabPatch, "url"> & {
    activate?: boolean;
};

const STORAGE_PREFIX = "zeta:browser-tabs:";
const MAX_TABS = 24;
const MUTABLE_TAB_KEYS = ["url", "title", "persist", "pin", "agentName", "ownerId", "automation"] as const;

function newId(): string {
    const cryptoObj = globalThis.crypto;
    if (cryptoObj?.randomUUID) {
        return cryptoObj.randomUUID();
    }
    return `tab-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function createBrowserTab(url: string, options: BrowserTabAddOptions = {}): BrowserTab {
    const tab: BrowserTab = {
        id: newId(),
        url: url || "about:blank",
        title: options.title ?? "",
    };
    if (typeof options.persist === "boolean") tab.persist = options.persist;
    if (typeof options.pin === "boolean") tab.pin = options.pin;
    if (typeof options.agentName === "string") tab.agentName = options.agentName;
    if (typeof options.ownerId === "string") tab.ownerId = options.ownerId;
    if (typeof options.automation === "boolean") tab.automation = options.automation;
    return tab;
}

export function isAutomationTab(tab: BrowserTab | null | undefined): boolean {
    return Boolean(tab?.agentName || tab?.ownerId);
}

export function normalizeTabState(value: unknown, fallbackUrl: string): BrowserTabState {
    const fallback = (): BrowserTabState => {
        const tab = createBrowserTab(fallbackUrl || "about:blank");
        return { tabs: [tab], activeTabId: tab.id };
    };
    if (typeof value !== "object" || value === null) {
        return fallback();
    }
    const candidate = value as Partial<BrowserTabState>;
    if (!Array.isArray(candidate.tabs)) {
        return fallback();
    }
    // An empty array is a valid session: the user closed every tab. Do not
    // resurrect an about:blank tab here.
    if (candidate.tabs.length === 0) {
        return { tabs: [], activeTabId: "" };
    }
    const tabs: BrowserTab[] = [];
    const seen = new Set<string>();
    for (const raw of candidate.tabs.slice(0, MAX_TABS)) {
        if (typeof raw !== "object" || raw === null) continue;
        const tab = raw as Partial<BrowserTab>;
        if (typeof tab.id !== "string" || !tab.id || seen.has(tab.id)) continue;
        seen.add(tab.id);
        const normalized: BrowserTab = {
            id: tab.id,
            url: typeof tab.url === "string" && tab.url ? tab.url : "about:blank",
            title: typeof tab.title === "string" ? tab.title : "",
        };
        if (typeof tab.persist === "boolean") normalized.persist = tab.persist;
        if (typeof tab.pin === "boolean") normalized.pin = tab.pin;
        if (typeof tab.agentName === "string") normalized.agentName = tab.agentName;
        if (typeof tab.ownerId === "string") normalized.ownerId = tab.ownerId;
        if (typeof tab.automation === "boolean") normalized.automation = tab.automation;
        tabs.push(normalized);
    }
    if (!tabs.length) return fallback();
    const activeTabId =
        typeof candidate.activeTabId === "string" && tabs.some((tab) => tab.id === candidate.activeTabId)
            ? candidate.activeTabId
            : tabs[0].id;
    return { tabs, activeTabId };
}

export class BrowserTabsModel {
    private readonly storageKey: string;
    private state: BrowserTabState;
    private readonly listeners = new Set<() => void>();

    constructor(blockId: string, fallbackUrl: string) {
        this.storageKey = `${STORAGE_PREFIX}${blockId}`;
        this.state = normalizeTabState(this.readStored(), fallbackUrl);
    }

    getSnapshot = (): BrowserTabState => this.state;

    subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    };

    get tabs(): BrowserTab[] {
        return this.state.tabs;
    }

    get activeTabId(): string {
        return this.state.activeTabId;
    }

    get activeTab(): BrowserTab | null {
        return this.state.tabs.find((tab) => tab.id === this.state.activeTabId) ?? null;
    }

    get isEmpty(): boolean {
        return this.state.tabs.length === 0;
    }

    getTab(tabId: string): BrowserTab | null {
        return this.state.tabs.find((tab) => tab.id === tabId) ?? null;
    }

    activate(tabId: string): BrowserTab | null {
        if (this.state.tabs.some((tab) => tab.id === tabId)) {
            if (tabId !== this.state.activeTabId) {
                this.update({ ...this.state, activeTabId: tabId });
            }
        }
        return this.activeTab;
    }

    add(url: string, options: BrowserTabAddOptions = {}): BrowserTab | null {
        if (this.state.tabs.length >= MAX_TABS) {
            return null;
        }
        const { activate = true, ...tabOptions } = options;
        const tab = createBrowserTab(url, tabOptions);
        const tabs = [...this.state.tabs, tab];
        this.update({ tabs, activeTabId: activate ? tab.id : this.state.activeTabId });
        return tab;
    }

    /** Close a tab and return the tab that is active afterwards (null when empty). */
    close(tabId: string): BrowserTab | null {
        const index = this.state.tabs.findIndex((tab) => tab.id === tabId);
        if (index < 0) return this.activeTab;
        const tabs = this.state.tabs.filter((tab) => tab.id !== tabId);
        if (!tabs.length) {
            this.update({ tabs: [], activeTabId: "" });
            return null;
        }
        let activeTabId = this.state.activeTabId;
        if (activeTabId === tabId) {
            activeTabId = tabs[Math.min(index, tabs.length - 1)].id;
        }
        this.update({ tabs, activeTabId });
        return this.activeTab;
    }

    updateTab(tabId: string, patch: BrowserTabPatch): void {
        let changed = false;
        const tabs = this.state.tabs.map((tab) => {
            if (tab.id !== tabId) return tab;
            const next: BrowserTab = { ...tab };
            for (const key of MUTABLE_TAB_KEYS) {
                const value = patch[key];
                if (value === undefined || value === next[key]) continue;
                (next as Record<string, unknown>)[key] = value;
                changed = true;
            }
            return changed ? next : tab;
        });
        if (changed) this.update({ ...this.state, tabs });
    }

    move(tabId: string, toIndex: number): void {
        const fromIndex = this.state.tabs.findIndex((tab) => tab.id === tabId);
        if (fromIndex < 0) return;
        const bounded = Math.max(0, Math.min(toIndex, this.state.tabs.length - 1));
        if (fromIndex === bounded) return;
        const tabs = [...this.state.tabs];
        const [tab] = tabs.splice(fromIndex, 1);
        tabs.splice(bounded, 0, tab);
        this.update({ ...this.state, tabs });
    }

    private update(next: BrowserTabState): void {
        this.state = next;
        this.writeStored(next);
        for (const listener of this.listeners) listener();
    }

    private readStored(): unknown {
        try {
            const raw = globalThis.localStorage?.getItem(this.storageKey);
            return raw ? JSON.parse(raw) : undefined;
        } catch {
            return undefined;
        }
    }

    private writeStored(state: BrowserTabState): void {
        try {
            globalThis.localStorage?.setItem(this.storageKey, JSON.stringify(state));
        } catch {
            // Storage may be unavailable in a restricted renderer; tabs still
            // work for the session.
        }
    }
}
