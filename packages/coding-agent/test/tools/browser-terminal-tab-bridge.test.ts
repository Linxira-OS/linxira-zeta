import { describe, expect, it } from "bun:test";
import * as path from "node:path";
import { Settings } from "@linxiraos/zeta/config/settings";
import { selectBrowserKind } from "@linxiraos/zeta/tools/browser/select-kind";
import {
	internalBrowserTabOpenArgs,
	isInternalTerminalBrowser,
	parseInternalBrowserTabInfo,
	terminalWshBinary,
} from "@linxiraos/zeta/tools/browser/tab-supervisor";
import type { ToolSession } from "@linxiraos/zeta/tools/index";

const session = {
	cwd: process.cwd(),
	hasUI: false,
	getSessionFile: () => null,
	getSessionSpawns: () => "*",
	settings: Settings.isolated({}),
} as ToolSession;

describe("Terminal embedded browser selection", () => {
	it("defaults to the embedded Chromium the Terminal advertises", () => {
		const kind = selectBrowserKind({ action: "open" }, session, {
			ZETA_BROWSER_CDP_URL: "http://127.0.0.1:43155",
		});
		expect(kind).toMatchObject({ kind: "connected", cdpUrl: "http://127.0.0.1:43155", internal: true });
	});

	it("an explicit CDP endpoint stays an ordinary connected browser", () => {
		const kind = selectBrowserKind({ action: "open", app: "http://127.0.0.1:9222" }, session, {
			ZETA_BROWSER_CDP_URL: "http://127.0.0.1:43155",
		});
		expect(kind).toMatchObject({ kind: "connected", cdpUrl: "http://127.0.0.1:9222" });
		expect(kind).not.toHaveProperty("internal");
	});

	it("only the advertised embedded endpoint is internal", () => {
		expect(isInternalTerminalBrowser({ kind: "connected", cdpUrl: "http://127.0.0.1:1", internal: true })).toBe(true);
		expect(isInternalTerminalBrowser({ kind: "connected", cdpUrl: "http://127.0.0.1:1" })).toBe(false);
		expect(isInternalTerminalBrowser({ kind: "headless", headless: true })).toBe(false);
	});
});

describe("wsh web tab bridge calls", () => {
	it("asks Terminal to open a tab, not Chromium to create a target", () => {
		expect(internalBrowserTabOpenArgs(undefined, "https://example.com")).toEqual([
			"web",
			"tab",
			"open",
			"https://example.com",
			"--json",
		]);
		expect(internalBrowserTabOpenArgs(true)).toEqual(["web", "tab", "open", "about:blank", "--json", "--persist"]);
	});

	it("resolves the wsh binary Terminal installs for its shells", () => {
		const binDir = path.join(process.cwd(), "terminal-bin");
		expect(terminalWshBinary({ WAVETERM_WSHBINDIR: binDir })).toBe(
			path.join(binDir, process.platform === "win32" ? "wsh.exe" : "wsh"),
		);
	});

	it("parses the automation handle and rejects tabs that cannot be driven", () => {
		const info = parseInternalBrowserTabInfo({
			blockid: "block-1",
			tabid: "tab-1",
			targetid: "target-1",
			webcontentsid: 42,
		});
		expect(info).toEqual({ blockId: "block-1", tabId: "tab-1", targetId: "target-1", webContentsId: 42 });

		expect(() => parseInternalBrowserTabInfo({ blockid: "block-1", tabid: "tab-1", webcontentsid: 42 })).toThrow(
			/CDP target/,
		);
		expect(() => parseInternalBrowserTabInfo({ blockid: "block-1", tabid: "tab-1", targetid: "target-1" })).toThrow(
			/webContents id/,
		);
	});
});
