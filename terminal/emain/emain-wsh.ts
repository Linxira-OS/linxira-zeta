// Copyright 2025, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
// Zeta modification; see terminal/ZETA-MODIFICATIONS.md.

import { WindowService } from "@/app/store/services";
import { RpcResponseHelper, WshClient } from "@/app/store/wshclient";
import { RpcApi } from "@/app/store/wshclientapi";
import {
    Notification,
    ipcMain,
    net,
    safeStorage,
    shell,
    webContents as electronWebContents,
    type WebContents,
} from "electron";
import { getResolvedUpdateChannel } from "emain/updater";
import { unamePlatform } from "./emain-platform";
import { getWebContentsByBlockId, webGetSelector } from "./emain-web";
import {
    createBrowserWindow,
    getWaveWindowByWorkspaceId,
    getWaveWindowById,
    type WaveBrowserWindow,
} from "./emain-window";

/**
 * Renderer tab-bridge IPC contract (implemented by webview.tsx/preload.ts).
 *
 * Main -> renderer, on the active WaveTabView's webContents:
 *   channel "web-tab-request"
 *   {
 *     requestid: string,
 *     op: "open" | "close" | "activate" | "list" | "persist",
 *     blockid: string,        // web block hosting the tab strip
 *     tabid?: string,         // logical BrowserTab id, not a Terminal tab
 *     url?: string,           // open: initial page; default "about:blank"
 *     persist?: boolean,      // open: initial value; persist: new value
 *     automation: true,       // the tab was requested by wsh web tab
 *   }
 *
 * Renderer -> main:
 *   channel "web-tab-reply", args (requestid, result)
 *   result = {
 *     ok: boolean, error?: string,
 *     tabs?: WebTabInfo[],    // list: all tabs; other ops: [affected tab]
 *     activeTabId?: string,   // list only
 *   }
 *   WebTabInfo = {
 *     blockid: string, tabid: string, webcontentsid: number,
 *     targetid?: string,      // optional: main fills it from webContents.debugger
 *     url?: string, title?: string, persist?: boolean, active?: boolean,
 *   }
 *
 * The renderer must answer open only after the new <webview> reports
 * getWebContentsId(), so main can resolve the CDP target the agent attaches
 * to. A known tab whose guest already closed still closes with ok: true.
 */

type WebTabOp = "open" | "close" | "activate" | "list" | "persist";

interface WebTabRequest {
    requestid: string;
    op: WebTabOp;
    blockid: string;
    tabid?: string;
    url?: string;
    persist?: boolean;
    automation: true;
}

interface WebTabInfo {
    blockid: string;
    tabid: string;
    webcontentsid: number;
    targetid?: string;
    url?: string;
    title?: string;
    persist?: boolean;
    active?: boolean;
}

interface WebTabData {
    workspaceid?: string;
    blockid?: string;
    tabid?: string;
    url?: string;
    persist?: boolean;
}

interface WebTabReply {
    ok: boolean;
    error?: string;
    tabs?: WebTabInfo[];
    activeTabId?: string;
}

interface PendingWebTabRequest {
    resolve: (reply: WebTabReply) => void;
    reject: (error: Error) => void;
    timer: NodeJS.Timeout;
    senderId: number;
}

const pendingWebTabRequests = new Map<string, PendingWebTabRequest>();
const webContentsTargetIds = new Map<number, string>();
let webTabReplyListenerRegistered = false;
const WEB_TAB_REPLY_TIMEOUT_MS = 15000;

function ensureWebTabReplyListener() {
    if (webTabReplyListenerRegistered) {
        return;
    }
    webTabReplyListenerRegistered = true;
    ipcMain.on("web-tab-reply", (event, requestid: string, result: WebTabReply) => {
        const pending = pendingWebTabRequests.get(requestid);
        if (!pending || event.sender.id !== pending.senderId) {
            return;
        }
        pendingWebTabRequests.delete(requestid);
        clearTimeout(pending.timer);
        if (result == null || typeof result !== "object") {
            pending.reject(new Error("browser tab bridge returned an empty reply"));
            return;
        }
        pending.resolve(result);
    });
}

async function requestWebTab(
    ww: WaveBrowserWindow,
    request: Omit<WebTabRequest, "requestid" | "automation">
): Promise<WebTabReply> {
    const target = ww.activeTabView?.webContents;
    if (target == null || target.isDestroyed()) {
        throw new Error("the Terminal tab showing this workspace is not available");
    }
    ensureWebTabReplyListener();
    const requestid = crypto.randomUUID();
    let resolve!: (reply: WebTabReply) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<WebTabReply>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    const timer = setTimeout(() => {
        pendingWebTabRequests.delete(requestid);
        reject(new Error(`timed out after ${WEB_TAB_REPLY_TIMEOUT_MS}ms waiting for the browser tab UI`));
    }, WEB_TAB_REPLY_TIMEOUT_MS);
    pendingWebTabRequests.set(requestid, { resolve, reject, timer, senderId: target.id });
    target.send("web-tab-request", {
        ...request,
        requestid,
        automation: true,
    } satisfies WebTabRequest);
    const reply = await promise;
    if (!reply.ok) {
        throw new Error(reply.error || "the browser tab UI refused the request");
    }
    return reply;
}

/**
 * Resolve the CDP target id Electron assigned to a webContents. The agent
 * attaches to the embedded Chromium's remote-debugging endpoint by target id;
 * Electron exposes it through the target's own debugger session. Attachment
 * here is short-lived and happens before the agent connects.
 */
async function targetIdForWebContents(webContentsId: number): Promise<string> {
    if (!Number.isInteger(webContentsId) || webContentsId <= 0) {
        return "";
    }
    const cached = webContentsTargetIds.get(webContentsId);
    if (cached) {
        return cached;
    }
    const wc: WebContents = electronWebContents.fromId(webContentsId);
    if (wc == null || wc.isDestroyed()) {
        return "";
    }
    let attached = false;
    try {
        wc.debugger.attach("1.3");
        attached = true;
        const info = (await wc.debugger.sendCommand("Target.getTargetInfo")) as {
            targetInfo?: { targetId?: string };
        };
        const targetId = info?.targetInfo?.targetId;
        if (typeof targetId === "string" && targetId !== "") {
            webContentsTargetIds.set(webContentsId, targetId);
            wc.once("destroyed", () => webContentsTargetIds.delete(webContentsId));
            return targetId;
        }
        return "";
    } catch {
        return "";
    } finally {
        if (attached) {
            try {
                wc.debugger.detach();
            } catch {
                // The target went away while we read its id.
            }
        }
    }
}

async function enrichWebTabInfo(info: WebTabInfo, requireTarget: boolean): Promise<WebTabInfo> {
    if (info == null || typeof info.blockid !== "string" || typeof info.tabid !== "string") {
        throw new Error("the browser tab UI returned an incomplete tab");
    }
    if (!Number.isInteger(info.webcontentsid) || info.webcontentsid <= 0) {
        if (requireTarget) {
            throw new Error(`browser tab ${info.tabid} has no webContents id`);
        }
        return info;
    }
    const targetId = info.targetid || (await targetIdForWebContents(info.webcontentsid));
    if (requireTarget && !targetId) {
        throw new Error(
            `could not resolve the CDP target for browser tab ${info.tabid}; is Electron DevTools attached to it?`
        );
    }
    return targetId ? { ...info, targetid: targetId } : info;
}

async function resolveWebTabWindow(data: WebTabData): Promise<WaveBrowserWindow> {
    let workspaceId = data.workspaceid;
    if (!workspaceId && data.blockid) {
        const blockInfo = await RpcApi.BlockInfoCommand(ElectronWshClient, data.blockid);
        workspaceId = blockInfo?.workspaceid;
    }
    if (!workspaceId) {
        throw new Error("workspaceid is required");
    }
    const ww = getWaveWindowByWorkspaceId(workspaceId);
    if (ww == null) {
        throw new Error(`no window found with workspace ${workspaceId}`);
    }
    return ww;
}

function singleWebTab(reply: WebTabReply): WebTabInfo {
    const info = reply.tabs?.[0];
    if (info == null) {
        throw new Error("the browser tab UI returned no tab");
    }
    return info;
}

async function closeTabAfterFailedOpen(ww: WaveBrowserWindow, info: WebTabInfo) {
    if (!info?.blockid || !info?.tabid) {
        return;
    }
    await requestWebTab(ww, {
        op: "close",
        blockid: info.blockid,
        tabid: info.tabid,
    }).catch(() => undefined);
}

export class ElectronWshClientType extends WshClient {
    constructor() {
        super("electron");
    }

    async handle_webselector(rh: RpcResponseHelper, data: CommandWebSelectorData): Promise<string[]> {
        if (!data.tabid || !data.blockid || !data.workspaceid) {
            throw new Error("tabid and blockid are required");
        }
        const ww = getWaveWindowByWorkspaceId(data.workspaceid);
        if (ww == null) {
            throw new Error(`no window found with workspace ${data.workspaceid}`);
        }
        const wc = await getWebContentsByBlockId(ww, data.tabid, data.blockid);
        if (wc == null) {
            throw new Error(`no webcontents found with blockid ${data.blockid}`);
        }
        const rtn = await webGetSelector(wc, data.selector, data.opts);
        return rtn;
    }

    async handle_webtabopen(rh: RpcResponseHelper, data: WebTabData): Promise<WebTabInfo> {
        if (!data.blockid) {
            throw new Error("blockid is required");
        }
        const ww = await resolveWebTabWindow(data);
        const reply = await requestWebTab(ww, {
            op: "open",
            blockid: data.blockid,
            url: data.url || "about:blank",
            persist: data.persist === true,
        });
        const info = singleWebTab(reply);
        try {
            return await enrichWebTabInfo(info, true);
        } catch (error) {
            // The tab exists but the agent cannot attach to it; do not leave it behind.
            await closeTabAfterFailedOpen(ww, info);
            throw error;
        }
    }

    async handle_webtabclose(rh: RpcResponseHelper, data: WebTabData): Promise<WebTabInfo> {
        if (!data.blockid || !data.tabid) {
            throw new Error("blockid and tabid are required");
        }
        const ww = await resolveWebTabWindow(data);
        const reply = await requestWebTab(ww, {
            op: "close",
            blockid: data.blockid,
            tabid: data.tabid,
        });
        const info = singleWebTab(reply);
        try {
            return await enrichWebTabInfo(info, false);
        } catch {
            return info;
        }
    }

    async handle_webtabactivate(rh: RpcResponseHelper, data: WebTabData): Promise<WebTabInfo> {
        if (!data.blockid || !data.tabid) {
            throw new Error("blockid and tabid are required");
        }
        const ww = await resolveWebTabWindow(data);
        const reply = await requestWebTab(ww, {
            op: "activate",
            blockid: data.blockid,
            tabid: data.tabid,
        });
        return await enrichWebTabInfo(singleWebTab(reply), false);
    }

    async handle_webtablist(rh: RpcResponseHelper, data: WebTabData): Promise<WebTabInfo[]> {
        if (!data.blockid) {
            throw new Error("blockid is required");
        }
        const ww = await resolveWebTabWindow(data);
        const reply = await requestWebTab(ww, {
            op: "list",
            blockid: data.blockid,
        });
        const tabs = reply.tabs ?? [];
        return await Promise.all(
            tabs.map(async (tab) => {
                const active = reply.activeTabId ? tab.tabid === reply.activeTabId : tab.active === true;
                try {
                    const enriched = await enrichWebTabInfo(tab, false);
                    return { ...enriched, active };
                } catch {
                    // A list must stay useful even for a tab whose guest is gone.
                    return { ...tab, active };
                }
            })
        );
    }

    async handle_webtabpersist(rh: RpcResponseHelper, data: WebTabData): Promise<WebTabInfo> {
        if (!data.blockid || !data.tabid) {
            throw new Error("blockid and tabid are required");
        }
        const ww = await resolveWebTabWindow(data);
        const reply = await requestWebTab(ww, {
            op: "persist",
            blockid: data.blockid,
            tabid: data.tabid,
            persist: data.persist === true,
        });
        const info = singleWebTab(reply);
        try {
            return await enrichWebTabInfo(info, false);
        } catch {
            return info;
        }
    }

    async handle_notify(rh: RpcResponseHelper, notificationOptions: WaveNotificationOptions) {
        new Notification({
            title: notificationOptions.title,
            body: notificationOptions.body,
            silent: notificationOptions.silent,
        }).show();
    }

    async handle_getupdatechannel(rh: RpcResponseHelper): Promise<string> {
        return getResolvedUpdateChannel();
    }

    async handle_focuswindow(rh: RpcResponseHelper, windowId: string) {
        console.log(`focuswindow ${windowId}`);
        const fullConfig = await RpcApi.GetFullConfigCommand(ElectronWshClient);
        let ww = getWaveWindowById(windowId);
        if (ww == null) {
            const window = await WindowService.GetWindow(windowId);
            if (window == null) {
                throw new Error(`window ${windowId} not found`);
            }
            ww = await createBrowserWindow(window, fullConfig, {
                unamePlatform,
                isPrimaryStartupWindow: false,
            });
        }
        ww.focus();
    }

    async handle_electronencrypt(
        rh: RpcResponseHelper,
        data: CommandElectronEncryptData
    ): Promise<CommandElectronEncryptRtnData> {
        if (!safeStorage.isEncryptionAvailable()) {
            throw new Error("encryption is not available");
        }
        const encrypted = safeStorage.encryptString(data.plaintext);
        const ciphertext = encrypted.toString("base64");

        let storagebackend = "";
        if (process.platform === "linux") {
            storagebackend = safeStorage.getSelectedStorageBackend();
        }

        return {
            ciphertext,
            storagebackend,
        };
    }

    async handle_electrondecrypt(
        rh: RpcResponseHelper,
        data: CommandElectronDecryptData
    ): Promise<CommandElectronDecryptRtnData> {
        if (!safeStorage.isEncryptionAvailable()) {
            throw new Error("encryption is not available");
        }
        const encrypted = Buffer.from(data.ciphertext, "base64");
        const plaintext = safeStorage.decryptString(encrypted);

        let storagebackend = "";
        if (process.platform === "linux") {
            storagebackend = safeStorage.getSelectedStorageBackend();
        }

        return {
            plaintext,
            storagebackend,
        };
    }

    async handle_networkonline(rh: RpcResponseHelper): Promise<boolean> {
        return net.isOnline();
    }

    async handle_electronsystembell(rh: RpcResponseHelper): Promise<void> {
        shell.beep();
    }

    // async handle_workspaceupdate(rh: RpcResponseHelper) {
    //     console.log("workspaceupdate");
    //     fireAndForget(async () => {
    //         console.log("workspace menu clicked");
    //         const updatedWorkspaceMenu = await getWorkspaceMenu();
    //         const workspaceMenu = Menu.getApplicationMenu().getMenuItemById("workspace-menu");
    //         workspaceMenu.submenu = Menu.buildFromTemplate(updatedWorkspaceMenu);
    //     });
    // }
}

export let ElectronWshClient: ElectronWshClientType;

export function initElectronWshClient() {
    ElectronWshClient = new ElectronWshClientType();
}
