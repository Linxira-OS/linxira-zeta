// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it } from "vitest";
import { BrowserTabsModel, normalizeTabState } from "./browser-tabs";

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

    it("selects the next tab when the active one closes and keeps one tab alive", () => {
        const model = new BrowserTabsModel("block-b", "https://one.example");
        const first = model.activeTab;
        const second = model.add("https://two.example");
        const third = model.add("https://three.example");

        model.activate(second.id);
        expect(model.close(second.id).id).toBe(third.id);
        expect(model.close(third.id).id).toBe(first.id);
        expect(model.close(first.id).url).toBe("about:blank");
        expect(model.tabs).toHaveLength(1);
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

    it("rejects malformed stored state", () => {
        const state = normalizeTabState({ tabs: [{ url: "https://missing-id.example" }], activeTabId: "x" }, "https://fallback.example");
        expect(state.tabs).toHaveLength(1);
        expect(state.tabs[0].url).toBe("https://fallback.example");
    });
});
