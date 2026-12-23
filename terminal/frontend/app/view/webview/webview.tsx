// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
// Zeta modification; see terminal/ZETA-MODIFICATIONS.md.

import { BlockNodeModel } from "@/app/block/blocktypes";
import { Search, useSearch } from "@/app/element/search";
import { globalStore } from "@/app/store/jotaiStore";
import { getSimpleControlShiftAtom } from "@/app/store/keymodel";
import type { TabModel } from "@/app/store/tab-model";
import { makeORef } from "@/app/store/wos";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import {
    BlockHeaderSuggestionControl,
    SuggestionControlNoData,
    SuggestionControlNoResults,
} from "@/app/suggestion/suggestion";
import { MockBoundary } from "@/app/waveenv/mockboundary";
import { useWaveEnv } from "@/app/waveenv/waveenv";
import { t, useI18n } from "../../../i18n";
import { atoms, getApi, openLink } from "@/store/global";
import { adaptFromReactOrNativeKeyEvent, checkKeyPressed } from "@/util/keyutil";
import { fireAndForget, makeIconClass, useAtomValueSafe } from "@/util/util";
import clsx from "clsx";
import type { WebviewTag } from "electron";
import { Atom, PrimitiveAtom, atom, useAtomValue, useSetAtom } from "jotai";
import { Fragment, createRef, memo, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { SurfaceVisibilityContext } from "@/app/store/surface-visibility";
import "./webview.scss";
import type { WebViewEnv } from "./webviewenv";
import { BrowserTabsModel, isAutomationTab, type BrowserTab, type BrowserTabAddOptions } from "./browser-tabs";

// User agent strings for mobile emulation
const USER_AGENT_IPHONE =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const USER_AGENT_ANDROID =
    "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.43 Mobile Safari/537.36";

/**
 * Renderer <-> Electron-main contract for agent automation tabs.
 *
 * Main sends `web-tab-request` to the Terminal tab's renderer; the preload
 * exposes `onWebTabRequest(callback)` and `sendWebTabReply(requestid, result)`
 * through `window.api` and forwards replies on the `web-tab-reply` IPC
 * channel. A DOM event transport (`zeta-web-tab-request`/`zeta-web-tab-reply`)
 * remains as a fallback for preloads without those methods. Keeping the
 * transport in the preload lets the main-process bridge address a renderer
 * without knowing its React tree.
 */
export type WebTabInfo = {
    blockid: string;
    tabid: string;
    /** 0 while the guest is still starting; open/activate only resolve with >0. */
    webcontentsid: number;
    /** Filled by Electron main from webContents.debugger; renderer never invents it. */
    targetid?: string;
    url?: string;
    title?: string;
    persist?: boolean;
    active?: boolean;
};

export type WebTabRequest = {
    requestid: string;
    op: "open" | "close" | "activate" | "list" | "persist";
    blockid: string;
    tabid?: string;
    url?: string;
    persist?: boolean;
    automation?: boolean;
};

export type WebTabResult = {
    ok: boolean;
    error?: string;
    tabs?: WebTabInfo[];
    activeTabId?: string;
};

function mygoSurfaceId(blockId: string, tabId: string): string {
    return `web:${blockId}:${tabId}`;
}

function mygoTabIdFromSurface(blockId: string, surfaceId: string): string | null {
    const prefix = `web:${blockId}:`;
    return surfaceId.startsWith(prefix) ? surfaceId.substring(prefix.length) : null;
}

let webviewPreloadUrl = null;

function getWebviewPreloadUrl(env: WebViewEnv) {
    if (webviewPreloadUrl == null) {
        webviewPreloadUrl = env.electron.getWebviewPreload();
        console.log("webviewPreloadUrl", webviewPreloadUrl);
    }
    if (webviewPreloadUrl == null) {
        return null;
    }
    return "file://" + webviewPreloadUrl;
}

export class WebViewModel implements ViewModel {
    viewType: string;
    blockId: string;
    tabModel: TabModel;
    noPadding?: Atom<boolean>;
    blockAtom: Atom<Block>;
    viewIcon: Atom<string | IconButtonDecl>;
    viewName: Atom<string>;
    viewText: Atom<HeaderElem[]>;
    hideViewName: Atom<boolean>;
    url: PrimitiveAtom<string>;
    homepageUrl: Atom<string>;
    urlInputFocused: PrimitiveAtom<boolean>;
    isLoading: PrimitiveAtom<boolean>;
    urlWrapperClassName: PrimitiveAtom<string>;
    refreshIcon: PrimitiveAtom<string>;
    urlInputRef: React.RefObject<HTMLInputElement>;
    private readonly fallbackWebviewRef: React.RefObject<WebviewTag>;
    private readonly tabWebviewRefs = new Map<string, React.RefObject<WebviewTag>>();
    private readonly tabWebContentsIds = new Map<string, number>();
    private readonly tabReady = new Set<string>();
    private readonly tabLoading = new Set<string>();
    private readonly tabMediaPlaying = new Set<string>();
    private readonly tabMuted = new Set<string>();
    private readonly tabReadyWaiters = new Map<string, Array<(webContentsId: number) => void>>();
    private agentControlled = false;
    nodeModel: BlockNodeModel;
    endIconButtons?: Atom<IconButtonDecl[]>;
    mediaPlaying: PrimitiveAtom<boolean>;
    mediaMuted: PrimitiveAtom<boolean>;
    tabStateVersion: PrimitiveAtom<number>;
    modifyExternalUrl?: (url: string) => string;
    domReady: PrimitiveAtom<boolean>;
    hideNav: Atom<boolean>;
    searchAtoms?: SearchAtoms;
    typeaheadOpen: PrimitiveAtom<boolean>;
    partitionOverride: PrimitiveAtom<string> | null;
    userAgentType: Atom<string>;
    env: WebViewEnv;
    ctrlShiftUnsubFn: (() => void) | null = null;
    browserTabs: BrowserTabsModel;

    constructor({ blockId, nodeModel, tabModel, waveEnv }: ViewModelInitType) {
        this.nodeModel = nodeModel;
        this.tabModel = tabModel;
        this.viewType = "web";
        this.blockId = blockId;
        this.env = waveEnv;
        this.noPadding = atom(true);
        this.blockAtom = this.env.wos.getWaveObjectAtom<Block>(`block:${blockId}`);
        const defaultUrlAtom = this.env.getSettingsKeyAtom("web:defaulturl");
        this.homepageUrl = atom((get) => {
            const defaultUrl = get(defaultUrlAtom);
            const pinnedUrl = get(this.blockAtom)?.meta?.pinnedurl;
            return pinnedUrl ?? defaultUrl;
        });
        this.browserTabs = new BrowserTabsModel(
            blockId,
            globalStore.get(this.blockAtom)?.meta?.url || globalStore.get(this.homepageUrl) || "about:blank"
        );
        this.url = atom<string>(this.browserTabs.activeTab?.url ?? "");
        this.urlWrapperClassName = atom("");
        this.urlInputFocused = atom(false);
        this.isLoading = atom(false);
        this.refreshIcon = atom("rotate-right");
        this.viewIcon = atom("globe");
        this.viewName = atom(t("webview.title"));
        this.hideViewName = atom(true);
        this.urlInputRef = createRef<HTMLInputElement>();
        this.fallbackWebviewRef = createRef<WebviewTag>();
        this.domReady = atom(false);
        this.hideNav = this.env.getBlockMetaKeyAtom(blockId, "web:hidenav");
        this.typeaheadOpen = atom(false);
        this.partitionOverride = null;
        this.userAgentType = this.env.getBlockMetaKeyAtom(blockId, "web:useragenttype");

        this.mediaPlaying = atom(false);
        this.mediaMuted = atom(false);
        this.tabStateVersion = atom(0);

        this.viewText = atom((get) => {
            // Recompute navigation disables when the active tab changes even
            // if two tabs happen to share the same URL.
            get(this.tabStateVersion);
            const homepageUrl = get(this.homepageUrl);
            const metaUrl = get(this.blockAtom)?.meta?.url;
            const currUrl = get(this.url);
            const urlWrapperClassName = get(this.urlWrapperClassName);
            const refreshIcon = get(this.refreshIcon);
            const mediaPlaying = get(this.mediaPlaying);
            const mediaMuted = get(this.mediaMuted);
            const url = currUrl ?? metaUrl ?? homepageUrl ?? "";
            const rtn: HeaderElem[] = [];
            if (get(this.hideNav)) {
                return rtn;
            }

            rtn.push({
                elemtype: "iconbutton",
                icon: "chevron-left",
                click: this.handleBack.bind(this),
                disabled: this.shouldDisableBackButton(),
            });
            rtn.push({
                elemtype: "iconbutton",
                icon: "chevron-right",
                click: this.handleForward.bind(this),
                disabled: this.shouldDisableForwardButton(),
            });
            rtn.push({
                elemtype: "iconbutton",
                icon: "house",
                click: this.handleHome.bind(this),
                disabled: this.shouldDisableHomeButton(),
            });
            const divChildren: HeaderElem[] = [];
            divChildren.push({
                elemtype: "input",
                value: url,
                ref: this.urlInputRef,
                className: "url-input",
                onChange: this.handleUrlChange.bind(this),
                onKeyDown: this.handleKeyDown.bind(this),
                onFocus: this.handleFocus.bind(this),
                onBlur: this.handleBlur.bind(this),
            });
            if (mediaPlaying) {
                divChildren.push({
                    elemtype: "iconbutton",
                    icon: mediaMuted ? "volume-slash" : "volume",
                    click: this.handleMuteChange.bind(this),
                });
            }
            divChildren.push({
                elemtype: "iconbutton",
                icon: refreshIcon,
                click: this.handleRefresh.bind(this),
            });
            rtn.push({
                elemtype: "div",
                className: clsx("block-frame-div-url", urlWrapperClassName),
                onMouseOver: this.handleUrlWrapperMouseOver.bind(this),
                onMouseOut: this.handleUrlWrapperMouseOut.bind(this),
                children: divChildren,
            });
            return rtn;
        });

        this.endIconButtons = atom((get) => {
            if (get(this.hideNav)) {
                return null;
            }
            const url = get(this.url);
            const userAgentType = get(this.userAgentType);
            const buttons: IconButtonDecl[] = [];

            // Add mobile indicator icon if using mobile user agent
            if (userAgentType === "mobile:iphone" || userAgentType === "mobile:android") {
                const mobileIcon = userAgentType === "mobile:iphone" ? "mobile-screen" : "mobile-screen-button";
                const mobileTitle =
                    userAgentType === "mobile:iphone"
                        ? t("webview.mobileIphoneUA")
                        : t("webview.mobileAndroidUA");
                buttons.push({
                    elemtype: "iconbutton",
                    icon: mobileIcon,
                    title: mobileTitle,
                    noAction: true,
                });
            }

            buttons.push({
                elemtype: "iconbutton",
                icon: "arrow-up-right-from-square",
                title: t("webview.openExternal"),
                click: () => {
                    console.log("open external", url);
                    if (url != null && url != "") {
                        const externalUrl = this.modifyExternalUrl?.(url) ?? url;
                        return this.env.electron.openExternal(externalUrl);
                    }
                },
            });

            return buttons;
        });
    }

    /** Ref for one tab's live <webview>. Created on first use and stable per tab. */
    getTabRef(tabId: string): React.RefObject<WebviewTag> {
        let ref = this.tabWebviewRefs.get(tabId);
        if (!ref) {
            ref = createRef<WebviewTag>();
            this.tabWebviewRefs.set(tabId, ref);
        }
        return ref;
    }

    /** Ref for the active tab's <webview>; empty when every tab is closed. */
    get webviewRef(): React.RefObject<WebviewTag> {
        const tab = this.browserTabs.activeTab;
        return tab ? this.getTabRef(tab.id) : this.fallbackWebviewRef;
    }

    getActiveWebview(): WebviewTag | null {
        try {
            return this.webviewRef.current ?? null;
        } catch {
            return null;
        }
    }

    getTabWebContentsId(tabId: string): number | null {
        return this.tabWebContentsIds.get(tabId) ?? null;
    }

    getTabByWebContentsId(webContentsId: number): BrowserTab | null {
        if (webContentsId == null) return null;
        for (const [tabId, id] of this.tabWebContentsIds) {
            if (id === webContentsId) {
                return this.browserTabs.getTab(tabId);
            }
        }
        return null;
    }

    markTabAgentControlled(): void {
        this.agentControlled = true;
    }

    isAutomationBlock(): boolean {
        return (
            this.agentControlled ||
            this.browserTabs.tabs.some((tab) => tab.automation || isAutomationTab(tab))
        );
    }

    registerTabWebContents(tabId: string, webContentsId: number): void {
        if (!tabId || webContentsId == null || webContentsId <= 0) return;
        this.tabWebContentsIds.set(tabId, webContentsId);
        this.tabReady.add(tabId);
        const waiters = this.tabReadyWaiters.get(tabId);
        if (waiters?.length) {
            this.tabReadyWaiters.delete(tabId);
            for (const resolve of waiters) resolve(webContentsId);
        }
        if (this.browserTabs.activeTabId === tabId) {
            globalStore.set(this.domReady, true);
        }
    }

    /**
     * Resolve after the tab's guest exists. `open` waits for this so the
     * bridge always receives a usable webContentsId.
     */
    waitForTabWebContents(tabId: string, timeoutMs = 10000): Promise<number> {
        const existing = this.tabWebContentsIds.get(tabId);
        if (existing) return Promise.resolve(existing);
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                const waiters = this.tabReadyWaiters.get(tabId);
                if (waiters) {
                    const index = waiters.indexOf(onReady);
                    if (index >= 0) waiters.splice(index, 1);
                    if (!waiters.length) this.tabReadyWaiters.delete(tabId);
                }
                reject(new Error(`tab ${tabId} did not create a webContents in time`));
            }, timeoutMs);
            const onReady = (webContentsId: number) => {
                clearTimeout(timer);
                resolve(webContentsId);
            };
            const waiters = this.tabReadyWaiters.get(tabId) ?? [];
            waiters.push(onReady);
            this.tabReadyWaiters.set(tabId, waiters);
        });
    }

    private dropTabRuntimeState(tabId: string): void {
        this.tabWebviewRefs.delete(tabId);
        this.tabWebContentsIds.delete(tabId);
        this.tabReady.delete(tabId);
        this.tabLoading.delete(tabId);
        this.tabMediaPlaying.delete(tabId);
        this.tabMuted.delete(tabId);
        this.tabReadyWaiters.delete(tabId);
    }

    private syncActiveTabState(tab: BrowserTab): void {
        globalStore.set(this.tabStateVersion, globalStore.get(this.tabStateVersion) + 1);
        if (this.searchAtoms) {
            globalStore.set(this.searchAtoms.isOpen, false);
        }
        globalStore.set(this.url, tab.url ?? "");
        globalStore.set(this.domReady, this.tabReady.has(tab.id));
        globalStore.set(this.isLoading, this.tabLoading.has(tab.id));
        globalStore.set(this.refreshIcon, this.tabLoading.has(tab.id) ? "xmark-large" : "rotate-right");
        globalStore.set(this.mediaPlaying, this.tabMediaPlaying.has(tab.id));
        globalStore.set(this.mediaMuted, this.tabMuted.has(tab.id));
        fireAndForget(() =>
            this.env.rpc.SetMetaCommand(TabRpcClient, {
                oref: makeORef("block", this.blockId),
                meta: { url: tab.url },
            })
        );
    }

    dispose() {
        this.ctrlShiftUnsubFn?.();
        this.ctrlShiftUnsubFn = null;
    }

    get viewComponent(): ViewComponent {
        const api = getApi();
        if (api?.isMyGoHost?.()) {
            return api.updateBrowserSurface ? MyGoWebView : ManagedWebView;
        }
        return WebView;
    }

    isMyGoSurfaceHost(): boolean {
        const api = getApi();
        return Boolean(api?.isMyGoHost?.() && api?.updateBrowserSurface);
    }

    activeMyGoSurfaceId(): string | null {
        const tab = this.browserTabs.activeTab;
        return tab ? mygoSurfaceId(this.blockId, tab.id) : null;
    }

    private sendMyGoCommand(command: string) {
        const surfaceId = this.activeMyGoSurfaceId();
        const api = getApi();
        if (!surfaceId || !api?.browserCommand) return;
        fireAndForget(() => api.browserCommand(surfaceId, command).catch((error) => console.error("browser command", error)));
    }

    focusMyGoSurface(): boolean {
        const surfaceId = this.activeMyGoSurfaceId();
        const api = getApi();
        if (!surfaceId || !api?.focusBrowserSurface) return false;
        fireAndForget(() => api.focusBrowserSurface(surfaceId).catch((error) => console.error("focus browser surface", error)));
        return true;
    }

    /**
     * Whether the back button in the header should be disabled.
     * @returns True if the WebView cannot go back or if the WebView call fails. False otherwise.
     */
    shouldDisableBackButton() {
        if (this.isMyGoSurfaceHost()) {
            return false;
        }
        try {
            return !this.webviewRef.current?.canGoBack();
        } catch (_) {}
        return true;
    }

    /**
     * Whether the forward button in the header should be disabled.
     * @returns True if the WebView cannot go forward or if the WebView call fails. False otherwise.
     */
    shouldDisableForwardButton() {
        if (this.isMyGoSurfaceHost()) {
            return false;
        }
        try {
            return !this.webviewRef.current?.canGoForward();
        } catch (_) {}
        return true;
    }

    /**
     * Whether the home button in the header should be disabled.
     * @returns True if the current url is the pinned url or the pinned url is not set. False otherwise.
     */
    shouldDisableHomeButton() {
        try {
            const homepageUrl = globalStore.get(this.homepageUrl);
            return !homepageUrl || this.getUrl() === homepageUrl;
        } catch (_) {}
        return true;
    }

    handleHome(e?: React.MouseEvent<HTMLDivElement, MouseEvent>) {
        if (e) {
            e.preventDefault();
            e.stopPropagation();
        }
        this.loadUrl(globalStore.get(this.homepageUrl), "home");
    }

    setMediaPlaying(isPlaying: boolean) {
        globalStore.set(this.mediaPlaying, isPlaying);
    }

    handleMuteChange(e: React.ChangeEvent<HTMLInputElement>) {
        if (e) {
            e.preventDefault();
            e.stopPropagation();
        }
        const activeTab = this.browserTabs.activeTab;
        try {
            const newMutedVal = !this.webviewRef.current?.isAudioMuted();
            if (activeTab) {
                if (newMutedVal) {
                    this.tabMuted.add(activeTab.id);
                } else {
                    this.tabMuted.delete(activeTab.id);
                }
            }
            globalStore.set(this.mediaMuted, newMutedVal);
            this.webviewRef.current?.setAudioMuted(newMutedVal);
        } catch (e) {
            console.error("Failed to change mute value", e);
        }
    }

    setTypeaheadOpen(open: boolean) {
        globalStore.set(this.typeaheadOpen, open);
    }

    async fetchBookmarkSuggestions(
        query: string,
        reqContext: SuggestionRequestContext
    ): Promise<FetchSuggestionsResponse> {
        const result = await this.env.rpc.FetchSuggestionsCommand(TabRpcClient, {
            suggestiontype: "bookmark",
            query,
            widgetid: reqContext.widgetid,
            reqnum: reqContext.reqnum,
        });
        return result;
    }

    handleUrlWrapperMouseOver(e: React.MouseEvent<HTMLDivElement, MouseEvent>) {
        const urlInputFocused = globalStore.get(this.urlInputFocused);
        if (e.type === "mouseover" && !urlInputFocused) {
            globalStore.set(this.urlWrapperClassName, "hovered");
        }
    }

    handleUrlWrapperMouseOut(e: React.MouseEvent<HTMLDivElement, MouseEvent>) {
        const urlInputFocused = globalStore.get(this.urlInputFocused);
        if (e.type === "mouseout" && !urlInputFocused) {
            globalStore.set(this.urlWrapperClassName, "");
        }
    }

    handleBack(e?: React.MouseEvent<HTMLDivElement, MouseEvent>) {
        if (e) {
            e.preventDefault();
            e.stopPropagation();
        }
        if (this.isMyGoSurfaceHost()) {
            this.sendMyGoCommand("back");
            return;
        }
        this.webviewRef.current?.goBack();
    }

    handleForward(e?: React.MouseEvent<HTMLDivElement, MouseEvent>) {
        if (e) {
            e.preventDefault();
            e.stopPropagation();
        }
        if (this.isMyGoSurfaceHost()) {
            this.sendMyGoCommand("forward");
            return;
        }
        this.webviewRef.current?.goForward();
    }

    handleRefresh(e?: React.MouseEvent<HTMLDivElement, MouseEvent>) {
        e?.preventDefault();
        e?.stopPropagation();
        if (this.isMyGoSurfaceHost()) {
            this.sendMyGoCommand(globalStore.get(this.isLoading) ? "stop" : "reload");
            return;
        }
        try {
            if (this.webviewRef.current) {
                if (globalStore.get(this.isLoading)) {
                    this.webviewRef.current.stop();
                } else {
                    this.webviewRef.current.reload();
                }
            }
        } catch (e) {
            console.warn("handleRefresh catch", e);
        }
    }

    handleUrlChange(event: React.ChangeEvent<HTMLInputElement>) {
        globalStore.set(this.url, event.target.value);
    }

    handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
        const waveEvent = adaptFromReactOrNativeKeyEvent(event);
        if (checkKeyPressed(waveEvent, "Enter")) {
            const url = globalStore.get(this.url);
            this.loadUrl(url, "enter");
            this.urlInputRef.current?.blur();
            return;
        }
        if (checkKeyPressed(waveEvent, "Escape")) {
            if (this.isMyGoSurfaceHost()) {
                this.focusMyGoSurface();
            } else {
                this.webviewRef.current?.focus();
            }
        }
    }

    handleFocus(event: React.FocusEvent<HTMLInputElement>) {
        globalStore.set(this.urlWrapperClassName, "focused");
        globalStore.set(this.urlInputFocused, true);
        this.urlInputRef.current.focus();
        event.target.select();
    }

    handleBlur(event: React.FocusEvent<HTMLInputElement>) {
        globalStore.set(this.urlWrapperClassName, "");
        globalStore.set(this.urlInputFocused, false);
    }

    getActiveBrowserTab(): BrowserTab | null {
        return this.browserTabs.activeTab;
    }

    getBrowserTabInfo(tab: BrowserTab): WebTabInfo {
        return {
            blockid: this.blockId,
            tabid: tab.id,
            webcontentsid: this.getTabWebContentsId(tab.id) ?? 0,
            url: tab.url,
            title: tab.title,
            persist: tab.persist === true,
            active: tab.id === this.browserTabs.activeTabId,
        };
    }

    listBrowserTabs(): WebTabInfo[] {
        return this.browserTabs.tabs.map((tab) => this.getBrowserTabInfo(tab));
    }

    selectBrowserTab(tabId: string): BrowserTab | null {
        const tab = this.browserTabs.activate(tabId);
        if (tab) this.syncActiveTabState(tab);
        return tab;
    }

    addBrowserTab(url?: string, options: BrowserTabAddOptions = {}): BrowserTab | null {
        const fallback = url ?? globalStore.get(this.homepageUrl) ?? "about:blank";
        const tab = this.browserTabs.add(fallback, options);
        if (tab && this.browserTabs.activeTabId === tab.id) {
            this.syncActiveTabState(tab);
        }
        return tab;
    }

    setBrowserTabPersist(tabId: string, persist: boolean): BrowserTab | null {
        const tab = this.browserTabs.getTab(tabId);
        if (!tab) return null;
        this.browserTabs.updateTab(tabId, { persist });
        return this.browserTabs.getTab(tabId);
    }

    /** Close the tab and return its last-known info; null when the tab is unknown. */
    closeBrowserTab(tabId: string): BrowserTab | null {
        const closed = this.browserTabs.getTab(tabId);
        if (!closed) return null;
        const wasActive = this.browserTabs.activeTabId === tabId;
        this.dropTabRuntimeState(tabId);
        const next = this.browserTabs.close(tabId);
        if (wasActive) {
            if (next) {
                this.syncActiveTabState(next);
            } else {
                globalStore.set(this.url, "");
                globalStore.set(this.domReady, false);
                globalStore.set(this.isLoading, false);
                globalStore.set(this.refreshIcon, "rotate-right");
                globalStore.set(this.mediaPlaying, false);
            }
        }
        return closed;
    }

    moveBrowserTab(tabId: string, toIndex: number) {
        this.browserTabs.move(tabId, toIndex);
    }

    /**
     * Update the URL for one tab when its guest navigates.
     * @param tabId The tab whose guest navigated.
     * @param url The URL that has been navigated to.
     */
    handleTabNavigate(tabId: string, url: string) {
        if (!url || !this.browserTabs.getTab(tabId)) return;
        this.browserTabs.updateTab(tabId, { url });
        if (this.browserTabs.activeTabId !== tabId) return;
        globalStore.set(this.url, url);
        fireAndForget(() =>
            this.env.rpc.SetMetaCommand(TabRpcClient, {
                oref: makeORef("block", this.blockId),
                meta: { url },
            })
        );
        if (this.searchAtoms) {
            globalStore.set(this.searchAtoms.isOpen, false);
        }
    }

    handleTabTitle(tabId: string, title: string) {
        if (typeof title !== "string") return;
        this.browserTabs.updateTab(tabId, { title });
    }

    handleTabLoading(tabId: string, loading: boolean) {
        if (loading) {
            this.tabLoading.add(tabId);
        } else {
            this.tabLoading.delete(tabId);
        }
        if (this.browserTabs.activeTabId !== tabId) return;
        this.setRefreshIcon(loading ? "xmark-large" : "rotate-right");
        this.setIsLoading(loading);
    }

    handleTabMediaPlaying(tabId: string, playing: boolean) {
        if (playing) {
            this.tabMediaPlaying.add(tabId);
        } else {
            this.tabMediaPlaying.delete(tabId);
        }
        if (this.browserTabs.activeTabId !== tabId) return;
        this.setMediaPlaying(playing);
    }

    /**
     * Route window.open from a tab. Agent-controlled blocks keep the popup as
     * a new tab in the same block; normal blocks keep the existing behavior.
     */
    handleTabNewWindow(tabId: string, url: string) {
        if (!url) return;
        if (!this.isAutomationBlock()) {
            fireAndForget(() => openLink(url, true));
            return;
        }
        const source = this.browserTabs.getTab(tabId);
        const tab = this.addBrowserTab(url, {
            activate: true,
            persist: source?.persist,
            pin: source?.pin,
            agentName: source?.agentName,
            ownerId: source?.ownerId,
            automation: true,
        });
        if (!tab) {
            console.warn("webview: cannot open automation popup, tab limit reached", url);
        }
    }

    ensureUrlScheme(url: string, searchTemplate: string) {
        if (url == null) {
            url = "";
        }

        if (/^(http|https|file|about|data|chrome):/.test(url)) {
            // If the URL starts with http: or https:, return it as is
            return url;
        }

        // Check if the URL looks like a local URL
        const isLocal = /^(localhost|(\d{1,3}\.){3}\d{1,3})(:\d+)?$/.test(url.split("/")[0]);

        if (isLocal) {
            // If it is a local URL, ensure it has http:// scheme
            return `http://${url}`;
        }

        // Check if the URL looks like a domain
        const domainRegex = /^[a-z0-9.-]+\.[a-z]{2,}$/i;
        const isDomain = domainRegex.test(url.split("/")[0]);

        if (isDomain) {
            // If it looks like a domain, ensure it has https:// scheme
            return `https://${url}`;
        }

        // Otherwise, treat it as a search query
        if (searchTemplate == null) {
            return `https://www.google.com/search?q=${encodeURIComponent(url)}`;
        }
        return searchTemplate.replace("{query}", encodeURIComponent(url));
    }

    /**
     * Load a new URL in the webview.
     * @param newUrl The new URL to load in the webview.
     */
    loadUrl(newUrl: string, reason: string) {
        const defaultSearchAtom = this.env.getSettingsKeyAtom("web:defaultsearch");
        const searchTemplate = globalStore.get(defaultSearchAtom);
        const nextUrl = this.ensureUrlScheme(newUrl, searchTemplate);
        const activeTab = this.browserTabs.activeTab;
        if (!activeTab) {
            // The empty container starts its first tab on navigation.
            this.addBrowserTab(nextUrl);
            return;
        }
        const webview = this.webviewRef.current;
        console.log("webview loadUrl", reason, nextUrl, "cur=", webview?.getURL());
        if (newUrl != nextUrl) {
            globalStore.set(this.url, nextUrl);
        }
        this.browserTabs.updateTab(activeTab.id, { url: nextUrl });
        if (webview && webview.getURL() != nextUrl) {
            fireAndForget(() => webview.loadURL(nextUrl));
        }
    }

    /**
     * Load a new URL in the webview and return a promise.
     * @param newUrl The new URL to load in the webview.
     * @param reason The reason for loading the URL.
     * @returns Promise that resolves when the URL is loaded.
     */
    loadUrlPromise(newUrl: string, reason: string): Promise<void> {
        const defaultSearchAtom = this.env.getSettingsKeyAtom("web:defaultsearch");
        const searchTemplate = globalStore.get(defaultSearchAtom);
        const nextUrl = this.ensureUrlScheme(newUrl, searchTemplate);
        const activeTab = this.browserTabs.activeTab;
        const webview = this.webviewRef.current;
        console.log("webview loadUrlPromise", reason, nextUrl, "cur=", webview?.getURL());

        if (newUrl != nextUrl) {
            globalStore.set(this.url, nextUrl);
        }
        if (!activeTab) {
            this.addBrowserTab(nextUrl);
            return Promise.resolve();
        }
        this.browserTabs.updateTab(activeTab.id, { url: nextUrl });
        if (!webview) {
            return Promise.reject(new Error("WebView ref not available"));
        }

        if (webview.getURL() != nextUrl) {
            return webview.loadURL(nextUrl);
        }

        return Promise.resolve();
    }

    /**
     * Get the current URL from the state.
     * @returns The URL from the state.
     */
    getUrl() {
        return globalStore.get(this.url);
    }

    setRefreshIcon(refreshIcon: string) {
        globalStore.set(this.refreshIcon, refreshIcon);
    }

    setIsLoading(isLoading: boolean) {
        globalStore.set(this.isLoading, isLoading);
    }

    async setHomepageUrl(url: string, scope: "global" | "block") {
        if (url != null && url != "") {
            switch (scope) {
                case "block":
                    await this.env.rpc.SetMetaCommand(TabRpcClient, {
                        oref: makeORef("block", this.blockId),
                        meta: { pinnedurl: url },
                    });
                    break;
                case "global":
                    await this.env.rpc.SetMetaCommand(TabRpcClient, {
                        oref: makeORef("block", this.blockId),
                        meta: { pinnedurl: null },
                    });
                    await this.env.rpc.SetConfigCommand(TabRpcClient, { "web:defaulturl": url });
                    break;
            }
        }
    }

    giveFocus(): boolean {
        console.log("webview giveFocus");
        if (this.searchAtoms && globalStore.get(this.searchAtoms.isOpen)) {
            console.log("search is open, not giving focus");
            return true;
        }
        const ctrlShiftState = globalStore.get(getSimpleControlShiftAtom());
        if (ctrlShiftState && !this.ctrlShiftUnsubFn) {
            // this is really weird, we don't get keyup events from webview
            this.ctrlShiftUnsubFn = globalStore.sub(getSimpleControlShiftAtom(), () => {
                const state = globalStore.get(getSimpleControlShiftAtom());
                if (!state) {
                    this.ctrlShiftUnsubFn?.();
                    this.ctrlShiftUnsubFn = null;
                    const isStillFocused = globalStore.get(this.nodeModel.isFocused);
                    if (isStillFocused) {
                        this.webviewRef.current?.focus();
                    }
                }
            });
        }
        if (ctrlShiftState) {
            return false;
        }
        if (this.isMyGoSurfaceHost()) {
            return this.focusMyGoSurface();
        }
        this.webviewRef.current?.focus();
        return true;
    }

    copyUrlToClipboard() {
        const url = this.getUrl();
        if (url != null && url != "") {
            fireAndForget(() => navigator.clipboard.writeText(url));
        }
    }

    clearHistory() {
        try {
            this.webviewRef.current?.clearHistory();
        } catch (e) {
            console.error("Failed to clear history", e);
        }
    }

    async clearCookiesAndStorage() {
        try {
            const webContentsId = this.webviewRef.current?.getWebContentsId();
            if (webContentsId) {
                await this.env.electron.clearWebviewStorage(webContentsId);
            }
        } catch (e) {
            console.error("Failed to clear cookies and storage", e);
        }
    }

    keyDownHandler(e: WaveKeyboardEvent): boolean {
        if (checkKeyPressed(e, "Cmd:l")) {
            this.urlInputRef?.current?.focus();
            this.urlInputRef?.current?.select();
            return true;
        }
        if (checkKeyPressed(e, "Cmd:r")) {
            this.handleRefresh();
            return true;
        }
        if (checkKeyPressed(e, "Cmd:ArrowLeft")) {
            this.handleBack(null);
            return true;
        }
        if (checkKeyPressed(e, "Cmd:ArrowRight")) {
            this.handleForward(null);
            return true;
        }
        if (checkKeyPressed(e, "Cmd:o")) {
            const curVal = globalStore.get(this.typeaheadOpen);
            globalStore.set(this.typeaheadOpen, !curVal);
            return true;
        }
        return false;
    }

    setZoomFactor(factor: number | null) {
        // null is ok (will reset to default)
        if (factor != null && factor < 0.1) {
            factor = 0.1;
        }
        if (factor != null && factor > 5) {
            factor = 5;
        }
        if (!this.isMyGoSurfaceHost()) {
            const domReady = globalStore.get(this.domReady);
            if (!domReady) {
                return;
            }
            this.webviewRef.current?.setZoomFactor(factor || 1);
        }
        this.env.rpc.SetMetaCommand(TabRpcClient, {
            oref: makeORef("block", this.blockId),
            meta: { "web:zoom": factor }, // allow null so we can remove the zoom factor here
        });
    }

    getSettingsMenuItems(): ContextMenuItem[] {
        const zoomSubMenu: ContextMenuItem[] = [];
        let curZoom = 1;
        if (globalStore.get(this.domReady)) {
            curZoom = this.webviewRef.current?.getZoomFactor() || 1;
        }
        const makeZoomFactorMenuItem = (label: string, factor: number): ContextMenuItem => {
            return {
                label: label,
                type: "checkbox",
                click: () => {
                    this.setZoomFactor(factor);
                },
                checked: curZoom == factor,
            };
        };
        zoomSubMenu.push({
            label: t("webview.resetZoom"),
            click: () => {
                this.setZoomFactor(null);
            },
        });
        zoomSubMenu.push(makeZoomFactorMenuItem("25%", 0.25));
        zoomSubMenu.push(makeZoomFactorMenuItem("50%", 0.5));
        zoomSubMenu.push(makeZoomFactorMenuItem("70%", 0.7));
        zoomSubMenu.push(makeZoomFactorMenuItem("80%", 0.8));
        zoomSubMenu.push(makeZoomFactorMenuItem("90%", 0.9));
        zoomSubMenu.push(makeZoomFactorMenuItem("100%", 1));
        zoomSubMenu.push(makeZoomFactorMenuItem("110%", 1.1));
        zoomSubMenu.push(makeZoomFactorMenuItem("120%", 1.2));
        zoomSubMenu.push(makeZoomFactorMenuItem("130%", 1.3));
        zoomSubMenu.push(makeZoomFactorMenuItem("150%", 1.5));
        zoomSubMenu.push(makeZoomFactorMenuItem("175%", 1.75));
        zoomSubMenu.push(makeZoomFactorMenuItem("200%", 2));

        // User Agent Type submenu
        const curUserAgentType = globalStore.get(this.userAgentType) || "default";
        const userAgentSubMenu: ContextMenuItem[] = [
            {
                label: t("webview.defaultUA"),
                type: "checkbox",
                click: () => {
                    fireAndForget(() => {
                        return this.env.rpc.SetMetaCommand(TabRpcClient, {
                            oref: makeORef("block", this.blockId),
                            meta: { "web:useragenttype": null },
                        });
                    });
                },
                checked: curUserAgentType === "default" || curUserAgentType === "",
            },
            {
                label: t("webview.mobileIphone"),
                type: "checkbox",
                click: () => {
                    fireAndForget(() => {
                        return this.env.rpc.SetMetaCommand(TabRpcClient, {
                            oref: makeORef("block", this.blockId),
                            meta: { "web:useragenttype": "mobile:iphone" },
                        });
                    });
                },
                checked: curUserAgentType === "mobile:iphone",
            },
            {
                label: t("webview.mobileAndroid"),
                type: "checkbox",
                click: () => {
                    fireAndForget(() => {
                        return this.env.rpc.SetMetaCommand(TabRpcClient, {
                            oref: makeORef("block", this.blockId),
                            meta: { "web:useragenttype": "mobile:android" },
                        });
                    });
                },
                checked: curUserAgentType === "mobile:android",
            },
        ];

        const isNavHidden = globalStore.get(this.hideNav);
        return [
            {
                label: t("webview.copyUrl"),
                click: () => this.copyUrlToClipboard(),
            },
            {
                label: t("webview.setBlockHomepage"),
                click: () => fireAndForget(() => this.setHomepageUrl(this.getUrl(), "block")),
            },
            {
                label: t("webview.setDefaultHomepage"),
                click: () => fireAndForget(() => this.setHomepageUrl(this.getUrl(), "global")),
            },
            {
                type: "separator",
            },
            {
                label: t("webview.userAgentType"),
                submenu: userAgentSubMenu,
            },
            {
                type: "separator",
            },
            {
                label: isNavHidden ? t("webview.unhideNav") : t("webview.hideNav"),
                click: () =>
                    fireAndForget(() => {
                        return this.env.rpc.SetMetaCommand(TabRpcClient, {
                            oref: makeORef("block", this.blockId),
                            meta: { "web:hidenav": !isNavHidden },
                        });
                    }),
            },
            {
                label: t("webview.setZoom"),
                submenu: zoomSubMenu,
            },
            {
                label: this.webviewRef.current?.isDevToolsOpened()
                    ? t("help.closeDevTools")
                    : t("help.openDevTools"),
                click: () => {
                    if (this.webviewRef.current) {
                        if (this.webviewRef.current.isDevToolsOpened()) {
                            this.webviewRef.current.closeDevTools();
                        } else {
                            this.webviewRef.current.openDevTools();
                        }
                    }
                },
            },
            {
                type: "separator",
            },
            {
                label: t("webview.clearHistory"),
                click: () => this.clearHistory(),
            },
            {
                label: t("webview.clearCookies"),
                click: () => fireAndForget(() => this.clearCookiesAndStorage()),
            },
        ];
    }
}

const BookmarkTypeahead = memo(
    ({ model, blockRef }: { model: WebViewModel; blockRef: React.RefObject<HTMLDivElement> }) => {
        const { t } = useI18n();
        const env = useWaveEnv<WebViewEnv>();
        const openBookmarksJson = () => {
            fireAndForget(async () => {
                const path = `${env.electron.getConfigDir()}/presets/bookmarks.json`;
                const blockDef: BlockDef = {
                    meta: {
                        view: "preview",
                        file: path,
                    },
                };
                await env.createBlock(blockDef, false, true);
                model.setTypeaheadOpen(false);
            });
        };
        return (
            <BlockHeaderSuggestionControl
                blockRef={blockRef}
                openAtom={model.typeaheadOpen}
                onClose={() => model.setTypeaheadOpen(false)}
                onSelect={(suggestion) => {
                    if (suggestion == null || suggestion.type != "url") {
                        return true;
                    }
                    model.loadUrl(suggestion["url:url"], "bookmark-typeahead");
                    return true;
                }}
                fetchSuggestions={model.fetchBookmarkSuggestions}
                placeholderText={t("webview.openBookmark")}
            >
                <SuggestionControlNoData>
                    <div className="text-center">
                        <p className="text-lg font-bold text-gray-100">{t("webview.noBookmarks")}</p>
                        <p className="text-sm text-gray-400 mt-1">
                            {t("webview.editBookmarksHint")}
                        </p>
                        <button
                            onClick={openBookmarksJson}
                            className="mt-3 px-4 py-2 text-sm font-medium text-black bg-accent hover:bg-accenthover rounded-lg cursor-pointer"
                        >
                            {t("webview.openBookmarksJson")}
                        </button>
                    </div>
                </SuggestionControlNoData>

                <SuggestionControlNoResults>
                    <div className="text-center">
                        <p className="text-sm text-gray-400">{t("webview.noMatchingBookmarks")}</p>
                        <button
                            onClick={openBookmarksJson}
                            className="mt-3 px-4 py-2 text-sm font-medium text-black bg-accent hover:bg-accenthover rounded-lg cursor-pointer"
                        >
                            {t("webview.editBookmarksJson")}
                        </button>
                    </div>
                </SuggestionControlNoResults>
            </BlockHeaderSuggestionControl>
        );
    }
);

interface WebViewProps {
    blockId: string;
    model: WebViewModel;
    onFailLoad?: (url: string) => void;
    blockRef: React.RefObject<HTMLDivElement>;
    contentRef: React.RefObject<HTMLDivElement>;
    initialSrc?: string;
}

function BrowserTabStrip({ model }: { model: WebViewModel }) {
    const state = useSyncExternalStore(
        model.browserTabs.subscribe,
        model.browserTabs.getSnapshot,
        model.browserTabs.getSnapshot
    );
    return (
        <div className="webview-tabs" role="tablist" aria-label="Browser tabs">
            {state.tabs.map((tab, index) => {
                const active = tab.id === state.activeTabId;
                const label = tab.title?.trim() || tab.url || "New tab";
                return (
                    <div
                        key={tab.id}
                        role="tab"
                        aria-selected={active}
                        tabIndex={0}
                        className={clsx("webview-tab", active && "is-active")}
                        title={tab.url}
                        onClick={() => model.selectBrowserTab(tab.id)}
                        onKeyDown={(event) => {
                            if (event.key === "Enter" || event.key === " ") {
                                event.preventDefault();
                                model.selectBrowserTab(tab.id);
                            }
                        }}
                        onDragStart={(event) => {
                            event.dataTransfer.setData("text/zeta-browser-tab", tab.id);
                            event.dataTransfer.effectAllowed = "move";
                        }}
                        onDragOver={(event) => event.preventDefault()}
                        onDrop={(event) => {
                            event.preventDefault();
                            const dragged = event.dataTransfer.getData("text/zeta-browser-tab");
                            if (dragged) model.moveBrowserTab(dragged, index);
                        }}
                    >
                        <span className="webview-tab-title">{label}</span>
                        <button
                            type="button"
                            className="webview-tab-close"
                            aria-label={`Close ${label}`}
                            onClick={(event) => {
                                event.stopPropagation();
                                model.closeBrowserTab(tab.id);
                            }}
                        >
                            ×
                        </button>
                    </div>
                );
            })}
            <button
                type="button"
                className="webview-tab-add"
                aria-label="New tab"
                title="New tab"
                onClick={() => model.addBrowserTab()}
            >
                +
            </button>
        </div>
    );
}

function getWebPreviewDisplayUrl(url?: string | null): string {
    return url?.trim() || "about:blank";
}

function WebViewPreviewFallback({ url }: { url?: string | null }) {
    const { t } = useI18n();
    const displayUrl = getWebPreviewDisplayUrl(url);

    return (
        <div className="flex h-full w-full items-center justify-center bg-panel">
            <div className="mx-6 flex max-w-[720px] flex-col gap-3 rounded-lg border border-dashed border-border bg-background px-6 py-5 shadow-sm">
                <div className="text-xs font-mono text-muted">{t("webview.previewMock")}</div>
                <div className="text-sm text-foreground">{t("webview.placeholder")}</div>
                <div className="rounded-md border border-border bg-panel px-3 py-2 font-mono text-xs text-foreground break-all">
                    {displayUrl}
                </div>
            </div>
        </div>
    );
}

/**
 * MyGo host fallback: no embedded Chromium, so a web block owns a managed
 * browser window instead of an in-page <webview>.
 */
const ManagedWebView = memo(({ model }: { model: WebViewModel }) => {
    const { t } = useI18n();
    const blockData = useAtomValue(model.blockAtom);
    const defaultUrl = useAtomValue(model.homepageUrl);
    const metaUrl = blockData?.meta?.url || defaultUrl || "";
    const [url, setUrl] = useState(metaUrl);
    useEffect(() => setUrl(metaUrl), [metaUrl]);
    const openInZeta = useCallback(() => {
        if (!url) return;
        const api = getApi();
        if (api.openBrowserWindow) {
            void api.openBrowserWindow(url).catch((error) => console.error("managed browser window", error));
        } else {
            api.openExternal(url);
        }
    }, [url]);
    const openExternal = useCallback(() => {
        if (url) getApi().openExternal(url);
    }, [url]);
    return (
        <div className="flex h-full w-full flex-col gap-3 bg-panel p-6">
            <div className="text-sm font-semibold text-foreground">{t("webview.managedTitle")}</div>
            <div className="max-w-[720px] text-xs text-muted">{t("webview.managedDescription")}</div>
            <input
                className="max-w-[720px] rounded-md border border-border bg-background px-3 py-2 font-mono text-xs text-foreground"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                onKeyDown={(event) => {
                    if (event.key === "Enter") openInZeta();
                }}
            />
            <div className="flex gap-2">
                <button className="btn" onClick={openInZeta} disabled={!url}>
                    {t("webview.managedOpen")}
                </button>
                <button className="btn" onClick={openExternal} disabled={!url}>
                    {t("webview.managedExternal")}
                </button>
            </div>
        </div>
    );
});

type BrowserSurfaceRect = { x: number; y: number; width: number; height: number };

/**
 * MyGo native browser surface: each browser tab is a system WebView
 * (WebView2 / WebKitGTK) owned by the MyGo host and layered over the exact
 * content rect of this React view. React still draws the tab strip, toolbar
 * and error states; the engine renders the page itself.
 */
const MyGoWebView = memo(({ model }: { model: WebViewModel }) => {
    const { t } = useI18n();
    const env = useWaveEnv<WebViewEnv>();
    const api = getApi();
    const modalOpen = useAtomValue(atoms.modalOpen);
    const paneVisible = useContext(SurfaceVisibilityContext);
    const blockData = useAtomValue(model.blockAtom);
    const homepageUrl = useAtomValue(model.homepageUrl);
    const zoomFactor = useAtomValue(env.getBlockMetaKeyAtom(model.blockId, "web:zoom")) || 1;
    const userAgentType = useAtomValue(model.userAgentType) || "default";
    const defaultSearch = useAtomValue(env.getSettingsKeyAtom("web:defaultsearch"));
    const isLoading = useAtomValue(model.isLoading);
    const refreshIcon = useAtomValue(model.refreshIcon);
    const tabState = useSyncExternalStore(
        model.browserTabs.subscribe,
        model.browserTabs.getSnapshot,
        model.browserTabs.getSnapshot
    );
    const activeTab =
        tabState.tabs.find((tab) => tab.id === tabState.activeTabId) ?? tabState.tabs[0] ?? null;
    const [urlInput, setUrlInput] = useState(activeTab?.url ?? "");
    const [rect, setRect] = useState<BrowserSurfaceRect>({ x: 0, y: 0, width: 0, height: 0 });
    const [errors, setErrors] = useState<Record<string, string>>({});
    const metaUrl = (blockData?.meta?.url as string) || homepageUrl || "";
    const lastMetaUrlRef = useRef(metaUrl);
    const contentRef = useRef<HTMLDivElement>(null);
    const urlInputRef = useRef<HTMLInputElement>(null);
    const trackedRef = useRef<Map<string, string>>(new Map());
    const prevActiveIdRef = useRef<string | null>(null);
    const rafRef = useRef<number | null>(null);
    const pageVisible = paneVisible && !modalOpen;
    const activeError = activeTab ? errors[activeTab.id] ?? "" : "";

    useEffect(() => {
        const off = api?.onBrowserSurfaceEvent?.((event) => {
            const tabId = mygoTabIdFromSurface(model.blockId, event.surfaceId);
            if (!tabId) return;
            switch (event.type) {
                case "navigated":
                    if (event.url) {
                        setErrors((prev) => {
                            if (!(tabId in prev)) return prev;
                            const next = { ...prev };
                            delete next[tabId];
                            return next;
                        });
                        model.handleTabNavigate(tabId, event.url);
                    }
                    break;
                case "title":
                    if (event.title) model.handleTabTitle(tabId, event.title);
                    break;
                case "load-start":
                    setErrors((prev) => {
                        if (!(tabId in prev)) return prev;
                        const next = { ...prev };
                        delete next[tabId];
                        return next;
                    });
                    model.handleTabLoading(tabId, true);
                    break;
                case "load-end":
                    model.handleTabLoading(tabId, false);
                    break;
                case "fail":
                    model.handleTabLoading(tabId, false);
                    setErrors((prev) => ({
                        ...prev,
                        [tabId]: event.error || t("webview.loadFailed"),
                    }));
                    break;
                case "new-window":
                    if (event.url) model.handleTabNewWindow(tabId, event.url);
                    break;
            }
        });
        return () => off?.();
    }, [api, model, t]);

    useEffect(() => {
        setUrlInput(activeTab?.url ?? "");
    }, [activeTab?.id]);

    useEffect(() => {
        const input = urlInputRef.current;
        if (!input || document.activeElement === input) return;
        setUrlInput(activeTab?.url ?? "");
    }, [activeTab?.url]);

    useEffect(() => {
        if (model.urlInputRef != null) {
            model.urlInputRef.current = urlInputRef.current;
        }
    });

    useEffect(() => {
        if (metaUrl === lastMetaUrlRef.current) return;
        lastMetaUrlRef.current = metaUrl;
        if (!metaUrl) return;
        if (activeTab?.url === metaUrl) return;
        model.loadUrl(metaUrl, "meta");
    }, [metaUrl, activeTab?.url, model]);

    const measureRect = useCallback(() => {
        const el = contentRef.current;
        if (!el) return;
        const bounds = el.getBoundingClientRect();
        const next: BrowserSurfaceRect = {
            x: Math.round(bounds.left),
            y: Math.round(bounds.top),
            width: Math.round(bounds.width),
            height: Math.round(bounds.height),
        };
        setRect((prev) =>
            prev.x === next.x &&
            prev.y === next.y &&
            prev.width === next.width &&
            prev.height === next.height
                ? prev
                : next
        );
    }, []);

    const scheduleMeasure = useCallback(() => {
        if (rafRef.current != null) return;
        rafRef.current = requestAnimationFrame(() => {
            rafRef.current = null;
            measureRect();
        });
    }, [measureRect]);

    useLayoutEffect(() => {
        measureRect();
        const el = contentRef.current;
        if (!el) return;
        const observer = new ResizeObserver(scheduleMeasure);
        observer.observe(el);
        window.addEventListener("resize", scheduleMeasure);
        return () => {
            observer.disconnect();
            window.removeEventListener("resize", scheduleMeasure);
            if (rafRef.current != null) {
                cancelAnimationFrame(rafRef.current);
                rafRef.current = null;
            }
        };
    }, [activeTab?.id, measureRect, scheduleMeasure]);

    useEffect(() => {
        if (!api?.updateBrowserSurface) return;
        const activeId = activeTab?.id ?? null;
        const previousId = prevActiveIdRef.current;
        if (previousId && previousId !== activeId) {
            const previousSurface = trackedRef.current.get(previousId);
            if (previousSurface) {
                fireAndForget(() =>
                    api.updateBrowserSurface!({
                        id: previousSurface,
                        url: "",
                        x: 0,
                        y: 0,
                        width: 0,
                        height: 0,
                        visible: false,
                    }).catch((error) => console.error("hide browser surface", error))
                );
            }
        }
        prevActiveIdRef.current = activeId;
        if (!activeTab || !activeId) return;

        const surfaceId = mygoSurfaceId(model.blockId, activeId);
        const error = errors[activeId];
        const visible = pageVisible && !error && rect.width > 0 && rect.height > 0;
        const tracked = trackedRef.current.has(activeId);
        if (!visible && !tracked) return;

        const url = visible ? model.ensureUrlScheme(activeTab.url, defaultSearch) : "";
        const spec: BrowserSurfaceSpec = {
            id: surfaceId,
            url,
            x: visible ? rect.x : 0,
            y: visible ? rect.y : 0,
            width: visible ? rect.width : 0,
            height: visible ? rect.height : 0,
            visible,
            zoom: zoomFactor || 1,
            userAgent: userAgentForType(userAgentType) ?? "",
        };
        trackedRef.current.set(activeId, surfaceId);
        fireAndForget(() =>
            api
                .updateBrowserSurface!(spec)
                .then(() => {
                    if (visible) {
                        globalStore.set(model.domReady, true);
                    }
                })
                .catch((error: unknown) => {
                    trackedRef.current.delete(activeId);
                    globalStore.set(model.domReady, false);
                    const message = error instanceof Error ? error.message : String(error);
                    setErrors((prev) => ({ ...prev, [activeId]: message }));
                })
        );
    }, [
        api,
        activeTab,
        activeTab?.id,
        activeTab?.url,
        rect,
        pageVisible,
        errors,
        zoomFactor,
        userAgentType,
        defaultSearch,
        model,
    ]);

    useEffect(() => {
        if (!api?.closeBrowserSurface) return;
        const liveTabs = new Set(tabState.tabs.map((tab) => tab.id));
        for (const [tabId, surfaceId] of [...trackedRef.current.entries()]) {
            if (liveTabs.has(tabId)) continue;
            trackedRef.current.delete(tabId);
            setErrors((prev) => {
                if (!(tabId in prev)) return prev;
                const next = { ...prev };
                delete next[tabId];
                return next;
            });
            fireAndForget(() =>
                api.closeBrowserSurface!(surfaceId).catch((error) =>
                    console.error("close browser surface", error)
                )
            );
        }
    }, [api, tabState.tabs]);

    useEffect(() => {
        return () => {
            for (const surfaceId of trackedRef.current.values()) {
                fireAndForget(() =>
                    api
                        ?.closeBrowserSurface?.(surfaceId)
                        ?.catch((error) => console.error("close browser surface", error)) ?? Promise.resolve()
                );
            }
            trackedRef.current.clear();
            globalStore.set(model.domReady, false);
        };
    }, [api, model]);

    const retryActive = useCallback(() => {
        if (!activeTab) return;
        const tabId = activeTab.id;
        setErrors((prev) => {
            if (!(tabId in prev)) return prev;
            const next = { ...prev };
            delete next[tabId];
            return next;
        });
        if (trackedRef.current.has(tabId) && api?.browserCommand) {
            const surfaceId = mygoSurfaceId(model.blockId, tabId);
            fireAndForget(() =>
                api.browserCommand!(surfaceId, "reload").catch((error) => console.error("reload browser surface", error))
            );
        }
    }, [activeTab, api, model.blockId]);

    const submitUrl = useCallback(() => {
        const value = urlInput.trim();
        if (!value) return;
        model.loadUrl(value, "enter");
        urlInputRef.current?.blur();
    }, [model, urlInput]);

    const openExternal = useCallback(() => {
        const url = activeTab?.url;
        if (url) api.openExternal(url);
    }, [activeTab?.url, api]);

    return (
        <div className="webview-shell mygo-browser-shell">
            <BrowserTabStrip model={model} />
            <div className="mygo-browser-nav">
                <button
                    type="button"
                    className="mygo-browser-navbtn"
                    title={t("webview.back")}
                    aria-label={t("webview.back")}
                    onClick={() => model.handleBack()}
                >
                    <i className={makeIconClass("chevron-left", false)} />
                </button>
                <button
                    type="button"
                    className="mygo-browser-navbtn"
                    title={t("webview.forward")}
                    aria-label={t("webview.forward")}
                    onClick={() => model.handleForward()}
                >
                    <i className={makeIconClass("chevron-right", false)} />
                </button>
                <button
                    type="button"
                    className="mygo-browser-navbtn"
                    title={t("webview.home")}
                    aria-label={t("webview.home")}
                    onClick={() => model.handleHome()}
                >
                    <i className={makeIconClass("house", false)} />
                </button>
                <input
                    ref={urlInputRef}
                    className="mygo-browser-url"
                    value={urlInput}
                    spellCheck={false}
                    placeholder={t("webview.addressPlaceholder")}
                    onChange={(event) => setUrlInput(event.target.value)}
                    onFocus={(event) => event.currentTarget.select()}
                    onBlur={() => setUrlInput(activeTab?.url ?? "")}
                    onKeyDown={(event) => {
                        if (event.key === "Enter") {
                            event.preventDefault();
                            submitUrl();
                        } else if (event.key === "Escape") {
                            event.preventDefault();
                            model.focusMyGoSurface();
                        }
                    }}
                />
                <button
                    type="button"
                    className="mygo-browser-navbtn"
                    title={isLoading ? t("webview.stop") : t("webview.reload")}
                    aria-label={isLoading ? t("webview.stop") : t("webview.reload")}
                    onClick={() => model.handleRefresh()}
                >
                    <i className={makeIconClass(refreshIcon, false)} />
                </button>
                <button
                    type="button"
                    className="mygo-browser-navbtn"
                    title={t("webview.openExternal")}
                    aria-label={t("webview.openExternal")}
                    onClick={openExternal}
                >
                    <i className={makeIconClass("arrow-up-right-from-square", false)} />
                </button>
            </div>
            <div className="mygo-browser-body">
                {activeTab ? (
                    <>
                        <div ref={contentRef} className="mygo-browser-surface-slot" />
                        {activeError && (
                            <div className="mygo-browser-error" role="alert">
                                <div className="mygo-browser-error-title">{t("webview.loadFailed")}</div>
                                <div className="mygo-browser-error-detail">{activeError}</div>
                                <button type="button" className="mygo-browser-retry" onClick={retryActive}>
                                    {t("webview.retry")}
                                </button>
                            </div>
                        )}
                    </>
                ) : (
                    <div className="webview-empty">
                        <button
                            type="button"
                            className="webview-tab-add webview-empty-add"
                            aria-label={t("webview.newTab")}
                            title={t("webview.newTab")}
                            onClick={() => model.addBrowserTab()}
                        >
                            +
                        </button>
                        <div className="webview-empty-hint">{t("webview.newTab")}</div>
                    </div>
                )}
            </div>
        </div>
    );
});

MyGoWebView.displayName = "MyGoWebView";

function userAgentForType(userAgentType: string): string | undefined {
    if (userAgentType === "mobile:iphone") return USER_AGENT_IPHONE;
    if (userAgentType === "mobile:android") return USER_AGENT_ANDROID;
    return undefined;
}

type BrowserTabWebviewProps = {
    model: WebViewModel;
    tab: BrowserTab;
    active: boolean;
    initialSrc?: string;
    onFailLoad?: (url: string) => void;
    onFoundInPage?: (event: any) => void;
};

/**
 * One live guest. Mounted for every tab in the strip; only the active pane is
 * visible, so switching tabs never reloads or re-creates a page.
 */
const BrowserTabWebview = memo(({ model, tab, active, initialSrc, onFailLoad, onFoundInPage }: BrowserTabWebviewProps) => {
    const env = useWaveEnv<WebViewEnv>();
    const ref = model.getTabRef(tab.id);
    // The src attribute is a mount-time snapshot: later navigation goes through
    // loadURL so a title/url state update cannot restart the guest.
    const [startUrl] = useState(() => initialSrc || tab.url || "about:blank");
    const [webContentsId, setWebContentsId] = useState<number | null>(null);
    const [ready, setReady] = useState(false);
    const [errorText, setErrorText] = useState("");
    const activeRef = useRef(active);
    activeRef.current = active;

    const zoomFactor = useAtomValue(env.getBlockMetaKeyAtom(model.blockId, "web:zoom")) || 1;
    const partitionOverride = useAtomValueSafe(model.partitionOverride);
    const metaPartition = useAtomValue(env.getBlockMetaKeyAtom(model.blockId, "web:partition"));
    const webPartition = partitionOverride || metaPartition || undefined;
    const userAgentType = useAtomValue(model.userAgentType) || "default";
    const userAgent = userAgentForType(userAgentType);
    const prevUserAgentTypeRef = useRef(userAgentType);

    function setBgColor() {
        const webview = ref.current;
        if (!webview) {
            return;
        }
        setTimeout(() => {
            try {
                webview
                    .executeJavaScript(
                        `!!document.querySelector('meta[name="color-scheme"]') && document.querySelector('meta[name="color-scheme"]').content?.includes('dark') || false`
                    )
                    .then((hasDarkMode) => {
                        webview.style.backgroundColor = hasDarkMode ? "black" : "white";
                    })
                    .catch((e) => {
                        webview.style.backgroundColor = "black";
                        console.log("Error getting color scheme, defaulting to dark", e);
                    });
            } catch (e) {
                console.log("webview color scheme check failed", e);
            }
        }, 100);
    }

    useLayoutEffect(() => {
        return () => {
            const webview = ref.current;
            if (webview?.isDevToolsOpened()) {
                webview.closeDevTools();
            }
        };
    }, []);

    useEffect(() => {
        if (!ready) return;
        const webview = ref.current;
        if (!webview) return;
        try {
            if (webview.getZoomFactor() != zoomFactor) {
                webview.setZoomFactor(zoomFactor || 1);
            }
        } catch (e) {
            console.error("Failed to set zoom factor (webview)", e);
        }
    }, [ready, zoomFactor]);

    useEffect(() => {
        if (prevUserAgentTypeRef.current === userAgentType) return;
        prevUserAgentTypeRef.current = userAgentType;
        const webview = ref.current;
        if (!ready || !webview) return;
        try {
            webview.setUserAgent(userAgentForType(userAgentType) ?? "");
            webview.reload();
        } catch (e) {
            console.error("Failed to change webview user agent", e);
        }
    }, [userAgentType, ready]);

    useEffect(() => {
        const webview = ref.current;
        if (!webview) {
            return;
        }
        const navigateListener = (e: any) => {
            setErrorText("");
            if (e?.url) model.handleTabNavigate(tab.id, e.url);
        };
        const frameNavigateListener = (e: any) => {
            if (e?.isMainFrame) navigateListener(e);
        };
        const newWindowHandler = (e: any) => {
            e.preventDefault();
            const detail = e.detail ?? {};
            model.handleTabNewWindow(tab.id, detail.url);
        };
        const startLoadingHandler = () => {
            model.handleTabLoading(tab.id, true);
            webview.style.backgroundColor = "transparent";
        };
        const stopLoadingHandler = () => {
            model.handleTabLoading(tab.id, false);
            setBgColor();
        };
        const failLoadHandler = (e: any) => {
            if (e.errorCode === -3) {
                console.warn("Suppressed ERR_ABORTED error", e);
            } else {
                const errorMessage = `Failed to load ${e.validatedURL}: ${e.errorDescription}`;
                console.error(errorMessage);
                setErrorText(errorMessage);
                onFailLoad?.(webview.getURL());
            }
        };
        const webviewFocus = () => {
            try {
                env.electron.setWebviewFocus(webview.getWebContentsId());
            } catch (e) {
                console.warn("webview focus failed", e);
            }
            model.nodeModel.focusNode();
        };
        const webviewBlur = () => {
            env.electron.setWebviewFocus(null);
        };
        const handleDomReady = () => {
            let wcId: number | null = null;
            try {
                wcId = webview.getWebContentsId?.() ?? null;
            } catch (e) {
                console.error("Failed to get webcontentsid (webview)", e);
            }
            if (wcId) {
                // Set the DOM attribute synchronously: the bridge may read it
                // as soon as the tab-ready promise resolves, before React commits.
                webview.dataset.webcontentsid = String(wcId);
                setWebContentsId(wcId);
            }
            setReady(true);
            model.registerTabWebContents(tab.id, wcId);
            setBgColor();
        };
        const handleMediaPlaying = () => {
            model.handleTabMediaPlaying(tab.id, true);
        };
        const handleMediaPaused = () => {
            model.handleTabMediaPlaying(tab.id, false);
        };
        const handleTitle = (e: any) => {
            model.handleTabTitle(tab.id, e?.title);
        };
        const handleFound = (e: any) => {
            if (activeRef.current) onFoundInPage?.(e);
        };

        webview.addEventListener("did-frame-navigate", frameNavigateListener);
        webview.addEventListener("did-navigate-in-page", navigateListener);
        webview.addEventListener("did-navigate", navigateListener);
        webview.addEventListener("did-start-loading", startLoadingHandler);
        webview.addEventListener("did-stop-loading", stopLoadingHandler);
        webview.addEventListener("new-window", newWindowHandler);
        webview.addEventListener("did-fail-load", failLoadHandler);
        webview.addEventListener("focus", webviewFocus);
        webview.addEventListener("blur", webviewBlur);
        webview.addEventListener("dom-ready", handleDomReady);
        webview.addEventListener("media-started-playing", handleMediaPlaying);
        webview.addEventListener("media-paused", handleMediaPaused);
        webview.addEventListener("page-title-updated", handleTitle);
        webview.addEventListener("found-in-page", handleFound);

        // Clean up event listeners on component unmount
        return () => {
            webview.removeEventListener("did-frame-navigate", frameNavigateListener);
            webview.removeEventListener("did-navigate", navigateListener);
            webview.removeEventListener("did-navigate-in-page", navigateListener);
            webview.removeEventListener("new-window", newWindowHandler);
            webview.removeEventListener("did-fail-load", failLoadHandler);
            webview.removeEventListener("did-start-loading", startLoadingHandler);
            webview.removeEventListener("did-stop-loading", stopLoadingHandler);
            webview.removeEventListener("focus", webviewFocus);
            webview.removeEventListener("blur", webviewBlur);
            webview.removeEventListener("dom-ready", handleDomReady);
            webview.removeEventListener("media-started-playing", handleMediaPlaying);
            webview.removeEventListener("media-paused", handleMediaPaused);
            webview.removeEventListener("page-title-updated", handleTitle);
            webview.removeEventListener("found-in-page", handleFound);
        };
    }, []);

    return (
        <Fragment>
            <MockBoundary fallback={<WebViewPreviewFallback url={startUrl} />}>
                <webview
                    id={`webview-${model.blockId}-${tab.id}`}
                    className="webview"
                    ref={ref}
                    src={startUrl}
                    data-blockid={model.blockId}
                    data-tabid={tab.id}
                    data-webcontentsid={webContentsId} // needed for emain
                    data-active={active ? "true" : "false"}
                    preload={getWebviewPreloadUrl(env)}
                    // @ts-expect-error This is a discrepancy between the React typing and the Chromium impl for webviewTag. Chrome webviewTag expects a string, while React expects a boolean.
                    allowpopups="true"
                    partition={webPartition}
                    useragent={userAgent}
                />
            </MockBoundary>
            {errorText && (
                <div className="webview-error">
                    <div>{errorText}</div>
                </div>
            )}
        </Fragment>
    );
});

const WEB_TAB_REQUEST_EVENT = "zeta-web-tab-request";
const WEB_TAB_REPLY_EVENT = "zeta-web-tab-reply";
const browserTabModels = new Map<string, WebViewModel>();
let browserTabsBridgeInstalled = false;

type BrowserTabTargetArg = string | { tabid?: string; webcontentsid?: number };

function resolveBrowserTab(model: WebViewModel, target: BrowserTabTargetArg): BrowserTab | null {
    if (typeof target === "string") {
        return model.browserTabs.getTab(target);
    }
    if (typeof target?.tabid === "string") {
        return model.browserTabs.getTab(target.tabid);
    }
    if (typeof target?.webcontentsid === "number") {
        return model.getTabByWebContentsId(target.webcontentsid);
    }
    return null;
}

function errorResult(error: unknown): WebTabResult {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
}

function delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * A newly created block can receive the bridge request before its WebView
 * effect has registered the model. Give that commit a short grace period.
 */
async function waitForBrowserTabsModel(blockId: string, timeoutMs = 2000): Promise<WebViewModel | null> {
    const deadline = Date.now() + timeoutMs;
    let model = browserTabModels.get(blockId);
    while (!model && Date.now() < deadline) {
        await delay(50);
        model = browserTabModels.get(blockId);
    }
    return model ?? null;
}

async function executeWebTabRequest(request: WebTabRequest): Promise<WebTabResult> {
    if (!request || typeof request !== "object" || typeof request.blockid !== "string") {
        return { ok: false, error: "invalid web-tab request" };
    }
    const model = await waitForBrowserTabsModel(request.blockid);
    if (!model) {
        return { ok: false, error: `no mounted web block ${request.blockid}` };
    }
    model.markTabAgentControlled();
    try {
        switch (request.op) {
            case "list": {
                return {
                    ok: true,
                    tabs: model.listBrowserTabs(),
                    activeTabId: model.browserTabs.activeTabId,
                };
            }
            case "open": {
                const tab = model.addBrowserTab(request.url || "about:blank", {
                    persist: typeof request.persist === "boolean" ? request.persist : undefined,
                    automation: request.automation === true,
                });
                if (!tab) {
                    return { ok: false, error: `block ${request.blockid} reached the tab limit` };
                }
                const webContentsId = await model.waitForTabWebContents(tab.id);
                return {
                    ok: true,
                    tabs: [{ ...model.getBrowserTabInfo(tab), webcontentsid: webContentsId }],
                    activeTabId: model.browserTabs.activeTabId,
                };
            }
            case "close": {
                const tab = model.browserTabs.getTab(request.tabid);
                if (!tab) {
                    return { ok: false, error: `unknown tab ${request.tabid}` };
                }
                const info = model.getBrowserTabInfo(tab);
                model.closeBrowserTab(tab.id);
                return { ok: true, tabs: [info], activeTabId: model.browserTabs.activeTabId };
            }
            case "activate": {
                const tab = model.browserTabs.getTab(request.tabid);
                if (!tab) {
                    return { ok: false, error: `unknown tab ${request.tabid}` };
                }
                model.selectBrowserTab(tab.id);
                let webContentsId = model.getTabWebContentsId(tab.id) ?? 0;
                if (!webContentsId) {
                    try {
                        webContentsId = await model.waitForTabWebContents(tab.id, 5000);
                    } catch {
                        // The tab exists even if its guest is already gone.
                    }
                }
                return {
                    ok: true,
                    tabs: [{ ...model.getBrowserTabInfo(tab), webcontentsid: webContentsId }],
                    activeTabId: model.browserTabs.activeTabId,
                };
            }
            case "persist": {
                const tab = model.setBrowserTabPersist(request.tabid, request.persist === true);
                if (!tab) {
                    return { ok: false, error: `unknown tab ${request.tabid}` };
                }
                return {
                    ok: true,
                    tabs: [model.getBrowserTabInfo(tab)],
                    activeTabId: model.browserTabs.activeTabId,
                };
            }
            default:
                return { ok: false, error: `unknown web-tab operation ${String(request.op)}` };
        }
    } catch (error) {
        return errorResult(error);
    }
}

export type ZetaBrowserTabAddOptions = {
    url?: string;
    persist?: boolean;
    pin?: boolean;
    agentName?: string;
    ownerId?: string;
    automation?: boolean;
    activate?: boolean;
};

/**
 * Renderer API kept for diagnostics and future bridge work. The production
 * path is the preload IPC below; these methods use the same tab model.
 */
export type ZetaBrowserTabsApi = {
    list(blockid?: string): WebTabInfo[];
    add(blockid: string, options?: ZetaBrowserTabAddOptions): Promise<WebTabInfo>;
    close(blockid: string, target: BrowserTabTargetArg): WebTabInfo | null;
    activate(blockid: string, target: BrowserTabTargetArg): WebTabInfo | null;
    persist(blockid: string, target: BrowserTabTargetArg, persist: boolean): WebTabInfo | null;
    select(webContentsId: number, blockid?: string): WebTabInfo | null;
    selectByWebContentsId(webContentsId: number, blockid?: string): WebTabInfo | null;
};

type WebTabBridgeApi = {
    onWebTabRequest?: (callback: (requestJson: string) => void) => void;
    sendWebTabReply?: (requestid: string, result: WebTabResult) => void;
};

function installBrowserTabsBridge() {
    if (typeof window === "undefined" || browserTabsBridgeInstalled) return;
    browserTabsBridgeInstalled = true;
    const globalWindow = window as Window & { __zetaBrowserTabs?: ZetaBrowserTabsApi };
    const bridgeApi = getApi() as unknown as WebTabBridgeApi;

    const reply = (requestid: string, result: WebTabResult) => {
        if (bridgeApi?.sendWebTabReply) {
            bridgeApi.sendWebTabReply(requestid, result);
            return;
        }
        window.dispatchEvent(
            new CustomEvent(WEB_TAB_REPLY_EVENT, {
                detail: JSON.stringify({ requestid, result }),
            })
        );
    };
    const handleRequestJson = (requestJson: string) => {
        let request: WebTabRequest;
        try {
            request = JSON.parse(requestJson);
        } catch {
            return;
        }
        if (!request?.requestid) return;
        void executeWebTabRequest(request).then((result) => reply(request.requestid, result));
    };

    if (bridgeApi?.onWebTabRequest) {
        bridgeApi.onWebTabRequest(handleRequestJson);
    } else {
        // Older preload: the request arrives as a DOM event carrying JSON.
        window.addEventListener(WEB_TAB_REQUEST_EVENT, (event: Event) => {
            handleRequestJson(String((event as CustomEvent).detail ?? ""));
        });
    }

    const selectByWebContentsId = (webContentsId: number, blockid?: string): WebTabInfo | null => {
        const models = blockid ? [browserTabModels.get(blockid)] : [...browserTabModels.values()];
        for (const model of models) {
            if (!model) continue;
            const tab = model.getTabByWebContentsId(webContentsId);
            if (!tab) continue;
            model.selectBrowserTab(tab.id);
            return model.getBrowserTabInfo(tab);
        }
        return null;
    };

    globalWindow.__zetaBrowserTabs = {
        list: (blockid?: string): WebTabInfo[] => {
            if (blockid) {
                const model = browserTabModels.get(blockid);
                return model ? model.listBrowserTabs() : [];
            }
            return [...browserTabModels.values()].flatMap((model) => model.listBrowserTabs());
        },
        add: async (
            blockid: string,
            options: {
                url?: string;
                persist?: boolean;
                pin?: boolean;
                agentName?: string;
                ownerId?: string;
                automation?: boolean;
                activate?: boolean;
            } = {}
        ): Promise<WebTabInfo> => {
            const model = browserTabModels.get(blockid);
            if (!model) throw new Error(`no mounted web block ${blockid}`);
            const tab = model.addBrowserTab(options.url, options);
            if (!tab) throw new Error(`block ${blockid} reached the tab limit`);
            const webContentsId = await model.waitForTabWebContents(tab.id);
            return { ...model.getBrowserTabInfo(tab), webcontentsid: webContentsId };
        },
        close: (blockid: string, target: BrowserTabTargetArg): WebTabInfo | null => {
            const model = browserTabModels.get(blockid);
            const tab = model ? resolveBrowserTab(model, target) : null;
            if (!model || !tab) return null;
            const info = model.getBrowserTabInfo(tab);
            model.closeBrowserTab(tab.id);
            return info;
        },
        activate: (blockid: string, target: BrowserTabTargetArg): WebTabInfo | null => {
            const model = browserTabModels.get(blockid);
            const tab = model ? resolveBrowserTab(model, target) : null;
            if (!model || !tab) return null;
            model.selectBrowserTab(tab.id);
            return model.getBrowserTabInfo(tab);
        },
        persist: (blockid: string, target: BrowserTabTargetArg, persist: boolean): WebTabInfo | null => {
            const model = browserTabModels.get(blockid);
            const tab = model ? resolveBrowserTab(model, target) : null;
            if (!model || !tab) return null;
            const updated = model.setBrowserTabPersist(tab.id, persist);
            return updated ? model.getBrowserTabInfo(updated) : null;
        },
        select: selectByWebContentsId,
        selectByWebContentsId,
    };
}

function registerBrowserTabsModel(model: WebViewModel) {
    browserTabModels.set(model.blockId, model);
    installBrowserTabsBridge();
}

function unregisterBrowserTabsModel(blockId: string, model: WebViewModel) {
    if (browserTabModels.get(blockId) === model) {
        browserTabModels.delete(blockId);
    }
}

const WebView = memo(({ model, onFailLoad, blockRef, initialSrc }: WebViewProps) => {
    const env = useWaveEnv<WebViewEnv>();
    const blockData = useAtomValue(model.blockAtom);
    const defaultUrl = useAtomValue(model.homepageUrl);
    const defaultSearchAtom = env.getSettingsKeyAtom("web:defaultsearch");
    const defaultSearch = useAtomValue(defaultSearchAtom);
    let metaUrl = blockData?.meta?.url || defaultUrl || "";
    if (metaUrl) {
        metaUrl = model.ensureUrlScheme(metaUrl, defaultSearch);
    }
    const metaUrlRef = useRef(metaUrl);
    const tabState = useSyncExternalStore(
        model.browserTabs.subscribe,
        model.browserTabs.getSnapshot,
        model.browserTabs.getSnapshot
    );
    const activeTab = tabState.tabs.find((tab) => tab.id === tabState.activeTabId) ?? tabState.tabs[0] ?? null;

    // Search
    const searchProps = useSearch({ anchorRef: model.webviewRef, viewModel: model });
    const searchVal = useAtomValue<string>(searchProps.searchValue);
    const setSearchIndex = useSetAtom(searchProps.resultsIndex);
    const setNumSearchResults = useSetAtom(searchProps.resultsCount);
    searchProps.onSearch = useCallback((search: string) => {
        if (!globalStore.get(model.domReady)) {
            return;
        }
        try {
            if (search) {
                model.webviewRef.current?.findInPage(search, { findNext: true });
            } else {
                model.webviewRef.current?.stopFindInPage("clearSelection");
            }
        } catch (e) {
            console.error("Failed to search", e);
        }
    }, []);
    searchProps.onNext = useCallback(() => {
        if (!globalStore.get(model.domReady)) {
            return;
        }
        try {
            console.log("search next", searchVal);
            model.webviewRef.current?.findInPage(searchVal, { findNext: false, forward: true });
        } catch (e) {
            console.error("Failed to search next", e);
        }
    }, [searchVal]);
    searchProps.onPrev = useCallback(() => {
        if (!globalStore.get(model.domReady)) {
            return;
        }
        try {
            console.log("search prev", searchVal);
            model.webviewRef.current?.findInPage(searchVal, { findNext: false, forward: false });
        } catch (e) {
            console.error("Failed to search prev", e);
        }
    }, [searchVal]);
    const onFoundInPage = useCallback((event: any) => {
        const result = event.result;
        if (!result) {
            return;
        }
        setNumSearchResults(result.matches);
        setSearchIndex(result.activeMatchOrdinal - 1);
    }, []);
    // End Search

    useEffect(() => {
        registerBrowserTabsModel(model);
        return () => {
            unregisterBrowserTabsModel(model.blockId, model);
            globalStore.set(model.domReady, false);
        };
    }, [model]);

    // Load a new URL if the block metadata is updated.
    useEffect(() => {
        if (initialSrc) {
            // Skip URL loading if initialSrc is provided (it's already loaded via src attribute)
            return;
        }
        if (metaUrlRef.current != metaUrl) {
            metaUrlRef.current = metaUrl;
            model.loadUrl(metaUrl, "meta");
        }
    }, [metaUrl, initialSrc]);

    const singleTab =
        activeTab ??
        (initialSrc ? { id: `single-${model.blockId}`, url: initialSrc, title: "" } : null);

    return (
        <Fragment>
            <div className="webview-shell">
                {!initialSrc && <BrowserTabStrip model={model} />}
                <div className={clsx("webview-tab-track", initialSrc && "is-single")}>
                    {singleTab ? (
                        <div
                            className={clsx("webview-tab-pane", "is-active")}
                            data-browser-tabid={singleTab.id}
                        >
                            <BrowserTabWebview
                                model={model}
                                tab={singleTab}
                                active={true}
                                initialSrc={initialSrc}
                                onFailLoad={onFailLoad}
                                onFoundInPage={onFoundInPage}
                            />
                        </div>
                    ) : (
                        <div className="webview-empty">
                            <button
                                type="button"
                                className="webview-tab-add webview-empty-add"
                                aria-label="New tab"
                                title="New tab"
                                onClick={() => model.addBrowserTab()}
                            >
                                +
                            </button>
                            <div className="webview-empty-hint">No tabs open</div>
                        </div>
                    )}
                </div>
            </div>
            <Search {...searchProps} />
            <BookmarkTypeahead model={model} blockRef={blockRef} />
        </Fragment>
    );
});

// Register the IPC subscription before any block mounts: a bridge request may
// arrive right after the host block is created. Requests wait briefly for the
// matching model (see waitForBrowserTabsModel).
if (typeof window !== "undefined") {
    installBrowserTabsBridge();
}

export { BrowserTabStrip, WebView, WebViewPreviewFallback, getWebPreviewDisplayUrl };
