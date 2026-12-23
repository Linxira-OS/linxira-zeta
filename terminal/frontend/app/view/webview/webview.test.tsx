// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
// Zeta modification; see terminal/ZETA-MODIFICATIONS.md.

import { globalStore } from "@/app/store/jotaiStore";
import { makeMockWaveEnv } from "@/preview/mock/mockwaveenv";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { atom } from "jotai";
import { BrowserTabStrip, getWebPreviewDisplayUrl, WebViewModel, WebViewPreviewFallback } from "./webview";

describe("webview preview fallback", () => {
    it("shows the requested URL", () => {
        const markup = renderToStaticMarkup(<WebViewPreviewFallback url="https://waveterm.dev/docs" />);

        expect(markup).toContain("electron webview unavailable");
        expect(markup).toContain("https://waveterm.dev/docs");
    });

    it("falls back to about:blank when no URL is available", () => {
        expect(getWebPreviewDisplayUrl("")).toBe("about:blank");
        expect(getWebPreviewDisplayUrl(null)).toBe("about:blank");
    });

    it("renders the tab strip with the active tab and add control", () => {
        const model = new WebViewModel({
            blockId: "webview-tabs-block",
            nodeModel: { isFocused: atom(true), focusNode: () => {} } as any,
            tabModel: {} as any,
            waveEnv: makeMockWaveEnv({}),
        });
        const markup = renderToStaticMarkup(<BrowserTabStrip model={model} />);
        expect(markup).toContain('role="tablist"');
        expect(markup).toContain('aria-selected="true"');
        expect(markup).toContain("New tab");
    });

    it("closes the last browser tab into an empty container", () => {
        const model = new WebViewModel({
            blockId: "webview-empty-block",
            nodeModel: { isFocused: atom(true), focusNode: () => {} } as any,
            tabModel: {} as any,
            waveEnv: makeMockWaveEnv({}),
        });
        const active = model.getActiveBrowserTab();
        expect(active).not.toBeNull();

        const closed = model.closeBrowserTab(active.id);

        expect(closed.id).toBe(active.id);
        expect(model.browserTabs.tabs).toHaveLength(0);
        expect(model.getActiveBrowserTab()).toBeNull();
        expect(globalStore.get(model.url)).toBe("");
        expect(model.listBrowserTabs()).toEqual([]);
    });

    it("keeps agent popups in the same block as new tabs", () => {
        const model = new WebViewModel({
            blockId: "webview-automation-block",
            nodeModel: { isFocused: atom(true), focusNode: () => {} } as any,
            tabModel: {} as any,
            waveEnv: makeMockWaveEnv({}),
        });
        model.markTabAgentControlled();
        const before = model.browserTabs.tabs.length;

        model.handleTabNewWindow(model.browserTabs.activeTab.id, "https://popup.example");

        expect(model.browserTabs.tabs).toHaveLength(before + 1);
        expect(model.browserTabs.activeTab.url).toBe("https://popup.example");
        expect(model.browserTabs.activeTab.automation).toBe(true);
    });

    it("exposes tab identity and persistence for the bridge", () => {
        const model = new WebViewModel({
            blockId: "webview-bridge-block",
            nodeModel: { isFocused: atom(true), focusNode: () => {} } as any,
            tabModel: {} as any,
            waveEnv: makeMockWaveEnv({}),
        });
        const tab = model.addBrowserTab("https://agent.example", {
            persist: true,
            pin: true,
            agentName: "Main",
            ownerId: "owner-1",
            automation: true,
        });
        model.registerTabWebContents(tab.id, 4242);

        const info = model.listBrowserTabs().find((entry) => entry.tabid === tab.id);
        expect(info).toMatchObject({
            blockid: "webview-bridge-block",
            tabid: tab.id,
            webcontentsid: 4242,
            url: "https://agent.example",
            persist: true,
            active: true,
        });
        expect(model.getTabByWebContentsId(4242)?.id).toBe(tab.id);
        expect(tab.pin).toBe(true);
        expect(tab.agentName).toBe("Main");
        expect(tab.ownerId).toBe("owner-1");

        expect(model.setBrowserTabPersist(tab.id, false)?.persist).toBe(false);
        expect(model.listBrowserTabs().find((entry) => entry.tabid === tab.id)?.persist).toBe(false);

        model.selectBrowserTab(model.browserTabs.tabs[0].id);
        expect(globalStore.get(model.url)).toBe(model.browserTabs.tabs[0].url);
    });

    it("uses the supplied env for homepage atoms and config updates", async () => {
        const blockId = "webview-env-block";
        const env = makeMockWaveEnv({
            settings: {
                "web:defaulturl": "https://default.example",
            },
            mockWaveObjs: {
                [`block:${blockId}`]: {
                    otype: "block",
                    oid: blockId,
                    version: 1,
                    meta: {
                        pinnedurl: "https://block.example",
                    },
                } as Block,
            },
        });
        const model = new WebViewModel({
            blockId,
            nodeModel: {
                isFocused: atom(true),
                focusNode: () => {},
            } as any,
            tabModel: {} as any,
            waveEnv: env,
        });

        expect(globalStore.get(model.homepageUrl)).toBe("https://block.example");

        await model.setHomepageUrl("https://global.example", "global");

        expect(globalStore.get(model.homepageUrl)).toBe("https://global.example");
        expect(globalStore.get(env.getSettingsKeyAtom("web:defaulturl"))).toBe("https://global.example");
        expect(globalStore.get(env.wos.getWaveObjectAtom<Block>(`block:${blockId}`))?.meta?.pinnedurl).toBeUndefined();
    });
});
