import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import test from "node:test";

// Execute the emitted preload with Electron's IPC boundary replaced. This
// exercises the shipped module and imported audio bridge without a GUI process.
function loadPreload() {
  const globals = new Map();
  const ipcRenderer = new EventEmitter();
  const pending = [];
  ipcRenderer.invoke = (...args) => new Promise(resolve => pending.push({ args, resolve }));
  const electron = { contextBridge: { exposeInMainWorld: (name, value) => globals.set(name, value) }, ipcRenderer, webUtils: { getPathForFile: file => file.path } };
  function load(file) {
    const module = { exports: {} };
    const nativeRequire = createRequire(file);
    const require = name => name === "electron" ? electron : name.startsWith(".") ? load(nativeRequire.resolve(name)) : nativeRequire(name);
    runInNewContext(readFileSync(file, "utf8"), { module, exports: module.exports, require, process: { platform: process.platform } }, { filename: file });
    return module.exports;
  }
  load(resolve(dirname(fileURLToPath(import.meta.url)), "../dist/preload.js"));
  return { globals, ipcRenderer, pending };
}

test("window state subscriptions are shared by both desktop capability names and unsubscribe independently", async () => {
  const { globals, ipcRenderer, pending } = loadPreload();
  const chrome = globals.get("zetaStudioChrome");
  assert.equal(globals.get("piDesktop"), chrome);
  const first = [], second = [];
  const off = chrome.onWindowState(state => first.push(state.maximized));
  const offSecond = chrome.onWindowState(state => second.push(state.maximized));
  ipcRenderer.emit("pi:window-state", {}, { maximized: true });
  off();
  ipcRenderer.emit("pi:window-state", {}, { maximized: false });
  assert.deepEqual(first, [true]);
  assert.deepEqual(second, [true, false]);
  offSecond();
  assert.equal(ipcRenderer.listenerCount("pi:window-state"), 0);
  const maximized = chrome.isMaximized();
  pending[0].resolve({ maximized: true });
  assert.equal(await maximized, true);
});

test("workspace and file capabilities retain their owner and cancellation result", async () => {
  const { globals, pending } = loadPreload();
  const chrome = globals.get("zetaStudioChrome");
  const input = { workspaceId: "workspace-a", path: "report.txt", targetId: "ssh-a" };
  const opened = chrome.openFile(input);
  const editor = chrome.openProjectInEditor("workspace-b");
  assert.equal(pending[0].args[1], input);
  assert.equal(pending[1].args[1], "workspace-b");
  pending[0].resolve({ status: "cancelled" });
  pending[1].resolve({ status: "opened", editorName: "Code" });
  assert.equal((await opened).status, "cancelled");
  assert.equal((await editor).editorName, "Code");
  assert.equal(chrome.getPathForFile({ path: "/drop/file.txt" }), "/drop/file.txt");
  assert.equal(chrome.getPathForFile({ path: "" }), null);
});

test("menu and terminal events do not survive their unsubscribe", () => {
  const { globals, ipcRenderer } = loadPreload();
  const commands = [], data = [];
  const offMenu = globals.get("zetaStudioChrome").onMenuCommand(command => commands.push(command));
  const offData = globals.get("zetaStudioTerminal").onData(event => data.push(event.id));
  ipcRenderer.emit("pi:menu-command", {}, "settings");
  ipcRenderer.emit("pi:terminal-data", {}, { id: "terminal-a", data: "output" });
  offMenu(); offData();
  ipcRenderer.emit("pi:menu-command", {}, "close");
  ipcRenderer.emit("pi:terminal-data", {}, { id: "terminal-b", data: "late" });
  assert.deepEqual(commands, ["settings"]);
  assert.deepEqual(data, ["terminal-a"]);
});
