import * as fs from "node:fs/promises";
import * as path from "node:path";
import { afterAll, afterEach, describe, expect, it, spyOn } from "bun:test";
import { Agent } from "@linxiraos/pi-agent-core";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import { getDaemonRuntimeDir, TempDir } from "@linxiraos/pi-utils";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { Settings } from "@linxiraos/zeta/config/settings";
import { AgentSession } from "@linxiraos/zeta/session/agent-session";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import * as attach from "@linxiraos/zeta/tools/browser/attach";
import * as launch from "@linxiraos/zeta/tools/browser/launch";
import { resetBrowserProcessRegistryForTest } from "@linxiraos/zeta/tools/browser/process-registry";
import { acquireBrowser, getBrowsersMapForTest, holdBrowser } from "@linxiraos/zeta/tools/browser/registry";
import * as tabSupervisor from "@linxiraos/zeta/tools/browser/tab-supervisor";
import type { Browser } from "puppeteer-core";
import { createInMemoryAuthStorage } from "./helpers/agent-session-setup";

const FAKE_BROWSER = path.resolve(import.meta.dir, "./fixtures/fake-browser-app.ts");
const sharedAuthStorage = createInMemoryAuthStorage();
sharedAuthStorage.keys.setRuntime("anthropic", "test-key");
const sharedModelRegistry = new ModelRegistry(sharedAuthStorage);

afterAll(() => {
	sharedAuthStorage.close();
});

const cleanupPids: number[] = [];

function alive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

async function waitFor(check: () => boolean, what: string): Promise<void> {
	const deadline = Date.now() + 10_000;
	while (Date.now() < deadline) {
		if (check()) return;
		await Bun.sleep(15);
	}
	throw new Error(`Timed out waiting for ${what}`);
}

async function readPidFile(file: string): Promise<{ pid: number; childPid: number }> {
	for (let i = 0; i < 300; i++) {
		try {
			const value = (await Bun.file(file).json()) as { pid?: number; childPid?: number };
			if (typeof value.pid === "number" && typeof value.childPid === "number") {
				cleanupPids.push(value.pid, value.childPid);
				return { pid: value.pid, childPid: value.childPid };
			}
		} catch {}
		await Bun.sleep(15);
	}
	throw new Error("Fake browser did not write its pid file");
}

function fakeBrowser(): Browser {
	let connected = true;
	return {
		get connected() {
			return connected;
		},
		disconnect() {
			connected = false;
		},
		wsEndpoint: () => "ws://127.0.0.1:1/devtools/browser/fake",
		process: () => null,
	} as unknown as Browser;
}

afterEach(async () => {
	resetBrowserProcessRegistryForTest();
	for (const pid of cleanupPids.splice(0)) {
		try {
			await attach.killTreeOnce(pid);
		} catch {}
	}
});

describe("AgentSession dispose force-releases browser session processes", () => {
	it("terminates a zeta-owned browser process even when tab cleanup is bypassed/timed out", async () => {
		const tempDir = TempDir.createSync("@agent-browser-dispose-");
		const sessionManager = SessionManager.inMemory(tempDir.path());
		const model = getBundledModel("anthropic", "claude-sonnet-4-5");
		if (!model) throw new Error("Expected built-in anthropic model to exist");
		const session = new AgentSession({
			agent: new Agent({ initialState: { model, systemPrompt: ["Test"], tools: [], messages: [] } }),
			sessionManager,
			settings: Settings.isolated({ "compaction.enabled": false, "todo.enabled": false }),
			modelRegistry: sharedModelRegistry,
			agentKind: "main",
		});
		const ownerId = session.getEvalKernelOwnerId();
		const pidFile = path.join(tempDir.path(), "dispose-pids.json");
		const findReusable = spyOn(attach, "findReusableCdp").mockResolvedValue(null);
		const connect = spyOn(launch, "connectPuppeteer").mockResolvedValue(fakeBrowser());
		// A tracked tab whose cleanup fails must not prevent the independent
		// finally-path force release of session-owned browser processes.
		const tabsMap = tabSupervisor.getTabsMapForTest() as unknown as Map<string, unknown>;
		tabsMap.set("dispose-failed-tab", { ownerSessionId: ownerId, state: "alive" });
		const releaseTabs = spyOn(tabSupervisor, "releaseTabsForOwner").mockRejectedValue(
			new Error("tab cleanup failed"),
		);
		try {
			const handle = await acquireBrowser(
				{
					kind: "spawned",
					path: process.execPath,
					args: [FAKE_BROWSER, `--pid-file=${pidFile}`],
				},
				{ cwd: tempDir.path(), ownerSessionId: ownerId },
			);
			// Simulate tab cleanup having failed/timed out: the browser still has a hold.
			holdBrowser(handle);
			const launched = await readPidFile(pidFile);
			expect(alive(launched.pid)).toBe(true);
			expect(alive(launched.childPid)).toBe(true);

			await session.dispose();
			expect(releaseTabs).toHaveBeenCalled();

			await waitFor(
				() => !alive(launched.pid) && !alive(launched.childPid),
				"session-owned spawned browser tree to exit",
			);
			expect(getBrowsersMapForTest().size).toBe(0);
		} finally {
			tabsMap.delete("dispose-failed-tab");
			releaseTabs.mockRestore();
			findReusable.mockRestore();
			connect.mockRestore();
			await fs.rm(getDaemonRuntimeDir(tempDir.path()), { recursive: true, force: true }).catch(() => {});
			await tempDir.remove();
		}
	}, 25_000);
});
