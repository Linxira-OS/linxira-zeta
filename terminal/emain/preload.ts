// Copyright 2025, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
// Zeta modification; see terminal/ZETA-MODIFICATIONS.md.

import { contextBridge, ipcRenderer, Rectangle, webUtils, WebviewTag } from "electron";

// update type in custom.d.ts (ElectronApi type)
contextBridge.exposeInMainWorld("api", {
    getAuthKey: () => ipcRenderer.sendSync("get-auth-key"),
    getIsDev: () => ipcRenderer.sendSync("get-is-dev"),
    getPlatform: () => ipcRenderer.sendSync("get-platform"),
    getCursorPoint: () => ipcRenderer.sendSync("get-cursor-point"),
    getUserName: () => ipcRenderer.sendSync("get-user-name"),
    getHostName: () => ipcRenderer.sendSync("get-host-name"),
    getDataDir: () => ipcRenderer.sendSync("get-data-dir"),
    getConfigDir: () => ipcRenderer.sendSync("get-config-dir"),
    getHomeDir: () => ipcRenderer.sendSync("get-home-dir"),
    getAboutModalDetails: () => ipcRenderer.sendSync("get-about-modal-details"),
    getWebviewPreload: () => ipcRenderer.sendSync("get-webview-preload"),
    getZoomFactor: () => ipcRenderer.sendSync("get-zoom-factor"),
    openNewWindow: () => ipcRenderer.send("open-new-window"),
    showWorkspaceAppMenu: (workspaceId) => ipcRenderer.send("workspace-appmenu-show", workspaceId),
    showBuilderAppMenu: (builderId) => ipcRenderer.send("builder-appmenu-show", builderId),
    showContextMenu: (workspaceId, menu) => ipcRenderer.send("contextmenu-show", workspaceId, menu),
    onContextMenuClick: (callback: (id: string | null) => void) =>
        ipcRenderer.on("contextmenu-click", (_event, id: string | null) => callback(id)),
    downloadFile: (filePath) => ipcRenderer.send("download", { filePath }),
    isMyGoHost: () => false,
    openBrowserWindow: (url: string) => {
        if (url && typeof url === "string") {
            ipcRenderer.send("open-external", url);
        }
        return Promise.resolve(0);
    },
    openLocalFile: () => Promise.resolve(0),
    openExternal: (url) => {
        if (url && typeof url === "string") {
            ipcRenderer.send("open-external", url);
        } else {
            console.error("Invalid URL passed to openExternal:", url);
        }
    },
    openMarkdownLink: (href) => {
        if (href && typeof href === "string") {
            ipcRenderer.send("open-markdown-link", href);
        } else {
            console.error("Invalid URL passed to openMarkdownLink:", href);
        }
    },
    getEnv: (varName) => ipcRenderer.sendSync("get-env", varName),
    onFullScreenChange: (callback) =>
        ipcRenderer.on("fullscreen-change", (_event, isFullScreen) => callback(isFullScreen)),
    onZoomFactorChange: (callback) =>
        ipcRenderer.on("zoom-factor-change", (_event, zoomFactor) => callback(zoomFactor)),
    onUpdaterStatusChange: (callback) => ipcRenderer.on("app-update-status", (_event, status) => callback(status)),
    getUpdaterStatus: () => ipcRenderer.sendSync("get-app-update-status"),
    getUpdaterChannel: () => ipcRenderer.sendSync("get-updater-channel"),
    installAppUpdate: () => ipcRenderer.send("install-app-update"),
    onMenuItemAbout: (callback) => ipcRenderer.on("menu-item-about", callback),
    updateWindowControlsOverlay: (rect) => ipcRenderer.send("update-window-controls-overlay", rect),
    onReinjectKey: (callback) => ipcRenderer.on("reinject-key", (_event, waveEvent) => callback(waveEvent)),
    setWebviewFocus: (focused: number) => ipcRenderer.send("webview-focus", focused),
    registerGlobalWebviewKeys: (keys) => ipcRenderer.send("register-global-webview-keys", keys),
    onControlShiftStateUpdate: (callback) =>
        ipcRenderer.on("control-shift-state-update", (_event, state) => callback(state)),
    createWorkspace: () => ipcRenderer.send("create-workspace"),
    switchWorkspace: (workspaceId) => ipcRenderer.send("switch-workspace", workspaceId),
    deleteWorkspace: (workspaceId) => ipcRenderer.send("delete-workspace", workspaceId),
    setActiveTab: (tabId) => ipcRenderer.send("set-active-tab", tabId),
    createTab: () => ipcRenderer.send("create-tab"),
    closeTab: (workspaceId, tabId, confirmClose) => ipcRenderer.invoke("close-tab", workspaceId, tabId, confirmClose),
    setWindowInitStatus: (status) => ipcRenderer.send("set-window-init-status", status),
    onWaveInit: (callback) => ipcRenderer.on("wave-init", (_event, initOpts) => callback(initOpts)),
    onBuilderInit: (callback) => ipcRenderer.on("builder-init", (_event, initOpts) => callback(initOpts)),
    sendLog: (log) => ipcRenderer.send("fe-log", log),
    onQuicklook: (filePath: string) => ipcRenderer.send("quicklook", filePath),
    openNativePath: (filePath: string) => ipcRenderer.send("open-native-path", filePath),
    captureScreenshot: (rect: Rectangle) => ipcRenderer.invoke("capture-screenshot", rect),
    setKeyboardChordMode: () => ipcRenderer.send("set-keyboard-chord-mode"),
    setTspInputFocus: (focused) => ipcRenderer.send("tsp-input-focus", focused),
    clearWebviewStorage: (webContentsId: number) => ipcRenderer.invoke("clear-webview-storage", webContentsId),
    closeBuilderWindow: () => ipcRenderer.send("close-builder-window"),
    incrementTermCommands: (opts?: { isRemote?: boolean; isWsl?: boolean; isDurable?: boolean }) =>
        ipcRenderer.send("increment-term-commands", opts),
    nativePaste: () => ipcRenderer.send("native-paste"),
    openBuilder: (appId?: string) => ipcRenderer.send("open-builder", appId),
    setBuilderWindowAppId: (appId: string) => ipcRenderer.send("set-builder-window-appid", appId),
    doRefresh: () => ipcRenderer.send("do-refresh"),
    getPathForFile: (file: File): string => webUtils.getPathForFile(file),
    saveTextFile: (fileName: string, content: string) => ipcRenderer.invoke("save-text-file", fileName, content),
    setIsActive: () => ipcRenderer.invoke("set-is-active"),
    onWebTabRequest: (callback: (requestJson: string) => void) =>
        ipcRenderer.on("web-tab-request", (_event, request) => callback(JSON.stringify(request))),
    sendWebTabReply: (requestid: string, result: unknown) => ipcRenderer.send("web-tab-reply", requestid, result),
});

function cssAttr(value: string): string {
    const text = String(value ?? "");
    if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
        return CSS.escape(text);
    }
    return text.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function findWebviewByWebContentsId(webContentsId: number): WebviewTag | null {
    if (webContentsId == null) return null;
    return document.querySelector<WebviewTag>(`webview[data-webcontentsid="${cssAttr(String(webContentsId))}"]`);
}

function findBlockWebview(blockId: string, tabId?: string): WebviewTag | null {
    const blockScope = document.querySelector<HTMLElement>(`div[data-blockid="${cssAttr(blockId)}"]`);
    if (tabId) {
        const tabWebview =
            document.querySelector<WebviewTag>(
                `webview[data-blockid="${cssAttr(blockId)}"][data-tabid="${cssAttr(tabId)}"]`
            ) ?? blockScope?.querySelector<WebviewTag>(`webview[data-tabid="${cssAttr(tabId)}"]`);
        if (tabWebview) return tabWebview;
    }
    const blockWebviews = Array.from(
        document.querySelectorAll<WebviewTag>(`webview[data-blockid="${cssAttr(blockId)}"]`)
    );
    return (
        blockWebviews.find((webview) => webview.dataset?.active === "true") ??
        blockWebviews[0] ??
        blockScope?.querySelector<WebviewTag>("webview[data-active='true']") ??
        blockScope?.querySelector<WebviewTag>("webview") ??
        null
    );
}

// Custom event for "new-window"; route to the guest that opened the popup.
ipcRenderer.on("webview-new-window", (_event, webContentsId, details) => {
    const webview =
        findWebviewByWebContentsId(webContentsId) ??
        document.querySelector<WebviewTag>('webview[data-active="true"]') ??
        document.querySelector<WebviewTag>("webview");
    if (!webview) {
        console.warn("webview-new-window: no webview found for webContentsId", webContentsId);
        return;
    }
    webview.dispatchEvent(
        new CustomEvent("new-window", { detail: { ...(details ?? {}), webContentsId } })
    );
});

type WebContentsIdRequest = { blockid?: string; tabid?: string } | string;

ipcRenderer.on(
    "webcontentsid-from-blockid",
    (_event, request: WebContentsIdRequest, responseChOrTabId?: string, responseChMaybe?: string) => {
        // Old senders used (blockId, responseCh); new senders use
        // ({blockid, tabid}, responseCh).
        const responseCh = responseChMaybe ?? responseChOrTabId;
        const blockId = typeof request === "string" ? request : request?.blockid;
        const tabId = typeof request === "object" ? request?.tabid : undefined;
        const webviewElem = blockId ? findBlockWebview(blockId, tabId) : null;
        const wcId = webviewElem?.dataset?.webcontentsid;
        if (responseCh) {
            ipcRenderer.send(responseCh, wcId ?? null);
        }
    }
);
