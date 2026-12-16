// SPDX-License-Identifier: Apache-2.0

(() => {
    const { Base: entry, Platform: platform, ConfigDir: configDir, DataDir: dataDir, HomeDir: homeDir } = __zetaTrial;
    if (window !== window.top || location.href.split("#", 1)[0] !== entry) return;
    const base = new URL(entry);
    const call = (method, ...args) => window.mygo.call(`TrialHost.${method}`, ...args);
    const endpoint = base.host + base.pathname.slice(0, -1);
    const report = (error) => console.error(error);
    const send = (method, ...args) => { void call(method, ...args).catch(report); };
    const rendererOwned = () => {}; // No Electron listener or accelerator exists in this host.
    let onInit;
    let onMenu;
    let onAbout;
    let active;
    let viewChange = Promise.resolve();

    async function service(service, method, args = []) {
        const response = await fetch(new URL("wave/service", base), { method: "POST", body: JSON.stringify({ service, method, args }) });
        if (!response.ok) throw new Error(`${service}.${method}: HTTP ${response.status}`);
        const result = await response.json();
        if (result.error) throw new Error(result.error);
        return result.data;
    }

    async function workspaceId() {
        return (await service("window", "GetWindow", [active.windowId])).workspaceid;
    }

    function changeView(action) {
        const current = viewChange.then(action);
        viewChange = current.catch(report);
        return current;
    }

    async function pasteText() {
        const target = document.activeElement;
        if (!target || !document.hasFocus() || !navigator.userActivation?.isActive) return;
        const text = await navigator.clipboard.readText();
        if (!text || target !== document.activeElement || !document.hasFocus()) return;
        const data = new DataTransfer();
        data.setData("text/plain", text);
        if (target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true })) &&
            (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target.isContentEditable)) {
            document.execCommand("insertText", false, text);
        }
    }

    Object.defineProperty(window, "api", { value: Object.freeze({
        getIsDev: () => false,
        isMyGoHost: () => true,
        openBrowserWindow: (url) => call("OpenBrowser", url),
        openLocalFile: (path) => call("OpenLocalFile", path),
        browserEngineInfo: () => call("BrowserEngineInfo"),
        updateBrowserSurface: (spec) => call("UpdateBrowserSurface", spec),
        closeBrowserSurface: (id) => call("CloseBrowserSurface", id),
        browserCommand: (id, command) => call("BrowserCommand", id, command),
        focusBrowserSurface: (id) => call("FocusBrowserSurface", id),
        onBrowserSurfaceEvent: (fn) => window.mygo.on("zeta:browser-surface", fn),
        getEnv: (key) => key === "WAVE_SERVER_WEB_ENDPOINT" || key === "WAVE_SERVER_WS_ENDPOINT" ? endpoint : null,
        getPlatform: () => platform,
        getConfigDir: () => configDir,
        getDataDir: () => dataDir,
        getHomeDir: () => homeDir,
        getUserName: () => "zeta",
        getHostName: () => "localhost",
        getZoomFactor: () => 1,
        getUpdaterStatus: () => "up-to-date",
        getWebviewPreload: () => null,
        onWaveInit: (fn) => { onInit = fn; },
        onBuilderInit: rendererOwned,
        onZoomFactorChange: rendererOwned,
        onUpdaterStatusChange: rendererOwned,
        onReinjectKey: rendererOwned,
        onNavigate: rendererOwned,
        onIframeNavigate: rendererOwned,
        onControlShiftStateUpdate: (fn) => {
            let held = false;
            const update = (next) => {
                if (held === next) return;
                held = next;
                fn(next);
            };
            const state = (event) => update(event.ctrlKey && event.shiftKey);
            addEventListener("keydown", state, true);
            addEventListener("keyup", state, true);
            addEventListener("blur", () => update(false));
        },
        onFullScreenChange: (fn) => window.mygo.on("zeta:fullscreen", fn),
        onMenuItemAbout: (fn) => { onAbout = fn; },
        onContextMenuClick: (fn) => { onMenu = fn; },
        setWindowInitStatus: (status) => {
            if (status === "wave-ready") send("Log", "wave-ready");
            if (status !== "ready") return;
            void call("InitialView").then((init) => {
                active = init;
                return onInit(init);
            }).catch((error) => {
                report(error);
                send("Log", String(error));
                document.body.style.visibility = "visible";
                document.body.style.opacity = "1";
                document.getElementById("main").textContent = String(error);
            });
        },
        sendLog: (text) => send("Log", text),
        setTspInputFocus: rendererOwned, // No native app-menu chords to suspend.
        setKeyboardChordMode: rendererOwned,
        registerGlobalWebviewKeys: rendererOwned,
        setWebviewFocus: rendererOwned,
        updateWindowControlsOverlay: rendererOwned,
        incrementTermCommands: rendererOwned, // Telemetry stays disabled.
        setIsActive: async () => {},
        showContextMenu: (_workspace, items) => {
            void call("ContextMenu", items).then((id) => onMenu?.(id || null), (error) => {
                report(error);
                onMenu?.(null);
            });
        },
        showWorkspaceAppMenu: () => { onAbout?.(); },
        setActiveTab: (id) => changeView(async () => {
            if (id === active.tabId) return;
            await service("workspace", "SetActiveTab", [await workspaceId(), id]);
            location.reload();
        }),
        createTab: () => changeView(async () => {
            await service("workspace", "CreateTab", [await workspaceId(), "", true]);
            location.reload();
        }),
        closeTab: (workspace, id, confirmClose) => changeView(async () => {
            if (confirmClose && !window.confirm(document.title)) return false;
            const result = await service("workspace", "CloseTab", [workspace, id, true]);
            if (result?.closewindow) await call("Close");
            else if (id === active.tabId) location.reload();
            return true;
        }),
        switchWorkspace: (id) => changeView(async () => {
            if (id === await workspaceId()) return;
            await service("window", "SwitchWorkspace", [active.windowId, id]);
            location.reload();
        }),
        createWorkspace: () => changeView(async () => {
            const id = await service("workspace", "CreateWorkspace", ["", "", "", true]);
            await service("window", "SwitchWorkspace", [active.windowId, id]);
            location.reload();
        }),
        deleteWorkspace: (id) => changeView(async () => {
            if (!window.confirm(document.title)) return;
            const replacement = await service("workspace", "DeleteWorkspace", [id]);
            if (replacement) await service("window", "SwitchWorkspace", [active.windowId, replacement]);
            location.reload();
        }),
        openExternal: (url) => { if (navigator.userActivation?.isActive) send("OpenExternal", url); },
        nativePaste: () => { void pasteText().catch(report); },
        getPathForFile: () => null, // Browser File does not expose the native path.
        saveTextFile: (name, text) => call("SaveTextFile", name, text),
        doRefresh: () => location.reload(),
    }) });
})();
