// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it } from "vitest";
import { BrowserTabsModel, isAutomationTab, normalizeTabState } from "./browser-tabs";

function installStorage() {
    const values = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: {
            getItem: (key: string) => values.get(key) ?? null,
            setItem: (key: string, value: string) => values.set(key, value),
            removeItem: (key: string) => values.delete(key),
        },
    });
}

describe("browser tabs", () => {
    beforeEach(() => installStorage());

    it("starts from the fallback URL and persists added tabs", () => {
        const model = new BrowserTabsModel("block-a", "https://example.com");
        expect(model.tabs).toHaveLength(1);
        expect(model.activeTab.url).toBe("https://example.com");

        const second = model.add("https://second.example");
        expect(model.activeTab.id).toBe(second.id);
        expect(model.tabs).toHaveLength(2);

        const restored = new BrowserTabsModel("block-a", "https://fallback.example");
        expect(restored.tabs.map((tab) => tab.url)).toEqual(["https://example.com", "https://second.example"]);
        expect(restored.activeTab.id).toBe(second.id);
    });

    it("selects the next tab when the active one closes and leaves an empty container for the last tab", () => {
        const model = new BrowserTabsModel("block-b", "https://one.example");
        const first = model.activeTab;
        const second = model.add("https://two.example");
        const third = model.add("https://three.example");

        model.activate(second.id);
        expect(model.close(second.id).id).toBe(third.id);
        expect(model.close(third.id).id).toBe(first.id);
        expect(model.close(first.id)).toBeNull();
        expect(model.tabs).toHaveLength(0);
        expect(model.activeTab).toBeNull();
        expect(model.isEmpty).toBe(true);

        const restored = new BrowserTabsModel("block-b", "https://fallback.example");
        expect(restored.tabs).toHaveLength(0);
        expect(restored.activeTab).toBeNull();
    });

    it("moves tabs without changing the active tab", () => {
        const model = new BrowserTabsModel("block-c", "https://one.example");
        const first = model.activeTab;
        const second = model.add("https://two.example");
        const third = model.add("https://three.example");

        model.move(third.id, 0);
        expect(model.tabs.map((tab) => tab.id)).toEqual([third.id, first.id, second.id]);
        expect(model.activeTab.id).toBe(third.id);
    });

    it("preserves persist, pin, agentName, ownerId and automation in storage", () => {
        const model = new BrowserTabsModel("block-d", "https://one.example");
        const tab = model.add("https://agent.example", {
            persist: true,
            pin: true,
            agentName: "Main",
            ownerId: "owner-1",
            automation: true,
        });
        model.updateTab(tab.id, { persist: false });

        const restored = new BrowserTabsModel("block-d", "https://fallback.example");
        const restoredTab = restored.tabs.find((entry) => entry.id === tab.id);
        expect(restoredTab.persist).toBe(false);
        expect(restoredTab.pin).toBe(true);
        expect(restoredTab.agentName).toBe("Main");
        expect(restoredTab.ownerId).toBe("owner-1");
        expect(restoredTab.automation).toBe(true);
        expect(isAutomationTab(restoredTab)).toBe(true);
    });

    it("does not rewrite a tab when a patch has no effective change", () => {
        const model = new BrowserTabsModel("block-e", "https://one.example");
        const tab = model.activeTab;
        let notifications = 0;
        const unsubscribe = model.subscribe(() => notifications++);

        model.updateTab(tab.id, { title: tab.title, url: tab.url });
        expect(notifications).toBe(0);

        model.updateTab(tab.id, { title: "Changed" });
        expect(notifications).toBe(1);
        unsubscribe();
    });

    it("rejects malformed stored state but accepts an explicitly empty session", () => {
        const state = normalizeTabState({ tabs: [{ url: "https://missing-id.example" }], activeTabId: "x" }, "https://fallback.example");
        expect(state.tabs).toHaveLength(1);
        expect(state.tabs[0].url).toBe("https://fallback.example");

        const empty = normalizeTabState({ tabs: [], activeTabId: "" }, "https://fallback.example");
        expect(empty.tabs).toHaveLength(0);
        expect(empty.activeTabId).toBe("");
    });
});
