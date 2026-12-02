// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

/**
 * Browser tab state for a webview block.
 *
 * The session is deliberately stored outside the block meta: it is a view
 * concern (like scroll position), not a durable object. `localStorage` keeps
 * tabs across Terminal restarts while the block keeps its own single `url`
 * meta for compatibility with older clients and other surfaces.
 */

export type BrowserTab = {
    id: string;
    url: string;
    title: string;
};

export type BrowserTabState = {
    tabs: BrowserTab[];
    activeTabId: string;
};

const STORAGE_PREFIX = "zeta:browser-tabs:";
const MAX_TABS = 24;

function newId(): string {
    const cryptoObj = globalThis.crypto;
    if (cryptoObj?.randomUUID) {
        return cryptoObj.randomUUID();
    }
    return `tab-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function createBrowserTab(url: string, title = ""): BrowserTab {
    return { id: newId(), url: url || "about:blank", title };
}

export function normalizeTabState(value: unknown, fallbackUrl: string): BrowserTabState {
    const fallback = createBrowserTab(fallbackUrl || "about:blank");
    if (typeof value !== "object" || value === null) {
        return { tabs: [fallback], activeTabId: fallback.id };
    }
    const candidate = value as Partial<BrowserTabState>;
    if (!Array.isArray(candidate.tabs)) {
        return { tabs: [fallback], activeTabId: fallback.id };
    }
    const tabs: BrowserTab[] = [];
    const seen = new Set<string>();
    for (const raw of candidate.tabs.slice(0, MAX_TABS)) {
        if (typeof raw !== "object" || raw === null) continue;
        const tab = raw as Partial<BrowserTab>;
        if (typeof tab.id !== "string" || !tab.id || seen.has(tab.id)) continue;
        seen.add(tab.id);
        const url = typeof tab.url === "string" && tab.url ? tab.url : "about:blank";
        const title = typeof tab.title === "string" ? tab.title : "";
        tabs.push({ id: tab.id, url, title });
    }
    if (!tabs.length) return { tabs: [fallback], activeTabId: fallback.id };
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

    get activeTab(): BrowserTab {
        return this.state.tabs.find((tab) => tab.id === this.state.activeTabId) ?? this.state.tabs[0];
    }

    activate(tabId: string): BrowserTab {
        if (this.state.tabs.some((tab) => tab.id === tabId)) {
            this.update({ ...this.state, activeTabId: tabId });
        }
        return this.activeTab;
    }

    add(url: string, activate = true): BrowserTab {
        if (this.state.tabs.length >= MAX_TABS) {
            return this.activeTab;
        }
        const tab = createBrowserTab(url);
        const tabs = [...this.state.tabs, tab];
        this.update({ tabs, activeTabId: activate ? tab.id : this.state.activeTabId });
        return tab;
    }

    close(tabId: string): BrowserTab {
        const index = this.state.tabs.findIndex((tab) => tab.id === tabId);
        if (index < 0) return this.activeTab;
        const tabs = this.state.tabs.filter((tab) => tab.id !== tabId);
        if (!tabs.length) {
            const replacement = createBrowserTab("about:blank");
            this.update({ tabs: [replacement], activeTabId: replacement.id });
            return replacement;
        }
        let activeTabId = this.state.activeTabId;
        if (activeTabId === tabId) {
            activeTabId = tabs[Math.min(index, tabs.length - 1)].id;
        }
        this.update({ tabs, activeTabId });
        return this.activeTab;
    }

    updateTab(tabId: string, patch: Partial<Pick<BrowserTab, "url" | "title">>): void {
        let changed = false;
        const tabs = this.state.tabs.map((tab) => {
            if (tab.id !== tabId) return tab;
            const next = { ...tab, ...patch };
            if (next.url !== tab.url || next.title !== tab.title) changed = true;
            return next;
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
