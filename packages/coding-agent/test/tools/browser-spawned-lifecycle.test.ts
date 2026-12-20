import { afterEach, describe, expect, it, spyOn } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { Browser } from "puppeteer-core";
import { getDaemonRuntimeDir } from "@linxiraos/pi-utils";
import * as attach from "@linxiraos/zeta/tools/browser/attach";
import * as launch from "@linxiraos/zeta/tools/browser/launch";
import { resetBrowserProcessRegistryForTest } from "@linxiraos/zeta/tools/browser/process-registry";
import {
	acquireBrowser,
	type BrowserHandle,
	getBrowsersMapForTest,
	holdBrowser,
	releaseBrowser,
	releaseBrowserSession,
} from "@linxiraos/zeta/tools/browser/registry";

const FAKE_BROWSER = path.resolve(import.meta.dir, "../fixtures/fake-browser-app.ts");

const cleanupDirs: string[] = [];
const cleanupPids: number[] = [];

function alive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

async function waitFor(check: () => boolean, what: string, timeoutMs = 8_000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (check()) return;
		await Bun.sleep(15);
	}
	throw new Error(`Timed out waiting for ${what}`);
}

async function waitForFile(file: string): Promise<{ pid: number; childPid: number; port: number }> {
	let lastError: unknown;
	for (let i = 0; i < 200; i++) {
		try {
			const value = (await Bun.file(file).json()) as { pid?: number; childPid?: number; port?: number };
			if (typeof value.pid === "number" && typeof value.childPid === "number" && typeof value.port === "number") {
				cleanupPids.push(value.pid, value.childPid);
				return { pid: value.pid, childPid: value.childPid, port: value.port };
			}
		} catch (error) {
			lastError = error;
		}
		await Bun.sleep(15);
	}
	throw new Error(`Fake browser did not write its pid file: ${String(lastError)}`);
}

function fakePuppeteerBrowser(onDisconnect?: () => void): Browser {
	let connected = true;
	return {
		get connected() {
			return connected;
		},
		disconnect() {
			connected = false;
			onDisconnect?.();
		},
		wsEndpoint: () => "ws://127.0.0.1:1/devtools/browser/fake",
		process: () => null,
	} as unknown as Browser;
}

function makeProjectDir(): string {
	const projectDir = path.join(os.tmpdir(), `omp-fake-browser-${crypto.randomUUID()}`);
	cleanupDirs.push(projectDir, getDaemonRuntimeDir(projectDir));
	return projectDir;
}

async function killFixtureTree(pid: number): Promise<void> {
	await attach.killTreeOnce(pid).catch(() => undefined);
}

afterEach(async () => {
	resetBrowserProcessRegistryForTest();
	for (const pid of cleanupPids.splice(0)) {
		try {
			await attach.killTreeOnce(pid);
		} catch {}
	}
	for (const dir of cleanupDirs.splice(0)) {
		await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
	}
});

describe("spawned browser lifecycle — zeta-launched app process ownership", () => {
	it("terminates a launched spawned app and its child on a default close even without kill: true", async () => {
		const projectDir = makeProjectDir();
		const pidFile = path.join(projectDir, "pids.json");
		await fs.mkdir(projectDir, { recursive: true });
		const findReusable = spyOn(attach, "findReusableCdp").mockResolvedValue(null);
		const connect = spyOn(launch, "connectPuppeteer").mockResolvedValue(fakePuppeteerBrowser());
		try {
			const kind = {
				kind: "spawned" as const,
				path: process.execPath,
				args: [FAKE_BROWSER, `--pid-file=${pidFile}`],
			};
			const handle = (await acquireBrowser(kind, { cwd: projectDir, ownerSessionId: "session-spawn" })) as
				| BrowserHandle
				| undefined;
			if (!handle || !("subprocess" in handle)) throw new Error("Expected a spawned browser handle");
			const launched = await waitForFile(pidFile);
			expect(alive(launched.pid)).toBe(true);
			expect(alive(launched.childPid)).toBe(true);

			// Default close path: actions/tab cleanup use kill: false; the zeta-spawned
			// process must still be terminated (and its child with it).
			await releaseBrowser(handle, { kill: false });

			await waitFor(() => !alive(launched.pid) && !alive(launched.childPid), "spawned app tree to exit");
			expect(getBrowsersMapForTest().size).toBe(0);
		} finally {
			findReusable.mockRestore();
			connect.mockRestore();
		}
	}, 20_000);

	it("only disconnects a borrowed/reused CDP endpoint and leaves its process alive", async () => {
		const projectDir = makeProjectDir();
		await fs.mkdir(projectDir, { recursive: true });
		const pidFile = path.join(projectDir, "borrowed-pids.json");
		const port = await attach.findFreeCdpPort();
		const fixture = Bun.spawn(
			[process.execPath, FAKE_BROWSER, `--pid-file=${pidFile}`, `--remote-debugging-port=${port}`],
			{ stdin: "ignore", stdout: "ignore", stderr: "ignore" },
		);
		cleanupPids.push(fixture.pid);
		const launched = await waitForFile(pidFile);
		const findReusable = spyOn(attach, "findReusableCdp").mockResolvedValue({
			cdpUrl: `http://127.0.0.1:${port}`,
			pid: launched.pid,
		});
		const connect = spyOn(launch, "connectPuppeteer").mockResolvedValue(fakePuppeteerBrowser());
		try {
			const handle = await acquireBrowser(
				{ kind: "spawned", path: process.execPath, args: [FAKE_BROWSER, `--pid-file=${pidFile}`] },
				{ cwd: projectDir },
			);
			if (!("subprocess" in handle)) throw new Error("Expected a Puppeteer browser handle");
			expect(handle.subprocess).toBeUndefined();

			await releaseBrowser(handle, { kill: true });

			expect(alive(launched.pid)).toBe(true);
			expect(alive(launched.childPid)).toBe(true);
		} finally {
			findReusable.mockRestore();
			connect.mockRestore();
			await killFixtureTree(fixture.pid);
		}
	}, 20_000);

	it("kills the old spawned process when a disconnected handle is replaced by a reopen", async () => {
		const projectDir = makeProjectDir();
		const pidFile = path.join(projectDir, "reopen-pids.json");
		await fs.mkdir(projectDir, { recursive: true });
		const findReusable = spyOn(attach, "findReusableCdp").mockResolvedValue(null);
		let firstBrowser: Browser | undefined;
		let calls = 0;
		const connect = spyOn(launch, "connectPuppeteer").mockImplementation(async () => {
			const browser = fakePuppeteerBrowser();
			if (calls++ === 0) firstBrowser = browser;
			return browser;
		});
		try {
			const kind = {
				kind: "spawned" as const,
				path: process.execPath,
				args: [FAKE_BROWSER, `--pid-file=${pidFile}`],
			};
			const first = await acquireBrowser(kind, { cwd: projectDir });
			if (!("subprocess" in first)) throw new Error("Expected a spawned browser handle");
			const firstPids = await waitForFile(pidFile);
			await fs.rm(pidFile, { force: true });
			// Simulate the endpoint dropping: the replacement open must dispose (and kill)
			// the old handle before launching the new process.
			Object.defineProperty(firstBrowser!, "connected", { value: false, configurable: true });

			const second = await acquireBrowser(kind, { cwd: projectDir });
			if (!("subprocess" in second)) throw new Error("Expected a spawned browser handle");
			const secondPids = await waitForFile(pidFile);
			expect(secondPids.pid).not.toBe(firstPids.pid);

			await waitFor(() => !alive(firstPids.pid) && !alive(firstPids.childPid), "old spawned app tree to exit");
			expect(alive(secondPids.pid)).toBe(true);
			expect(alive(secondPids.childPid)).toBe(true);

			await releaseBrowser(second, { kill: false });
			await waitFor(() => !alive(secondPids.pid) && !alive(secondPids.childPid), "new spawned app tree to exit");
		} finally {
			findReusable.mockRestore();
			connect.mockRestore();
		}
	}, 25_000);

	it("releaseBrowserSession force-terminates an owned spawned app even when tab cleanup left a hold", async () => {
		const projectDir = makeProjectDir();
		const pidFile = path.join(projectDir, "session-pids.json");
		await fs.mkdir(projectDir, { recursive: true });
		const findReusable = spyOn(attach, "findReusableCdp").mockResolvedValue(null);
		const connect = spyOn(launch, "connectPuppeteer").mockResolvedValue(fakePuppeteerBrowser());
		try {
			const kind = {
				kind: "spawned" as const,
				path: process.execPath,
				args: [FAKE_BROWSER, `--pid-file=${pidFile}`],
			};
			const handle = await acquireBrowser(kind, { cwd: projectDir, ownerSessionId: "session-force" });
			// Simulate a tab cleanup that failed/timed out and never released its holds.
			holdBrowser(handle);
			const launched = await waitForFile(pidFile);
			expect(alive(launched.pid)).toBe(true);
			expect(getBrowsersMapForTest().size).toBe(1);

			await releaseBrowserSession("session-force", { force: true, projectDir });

			await waitFor(() => !alive(launched.pid) && !alive(launched.childPid), "session-owned browser to exit");
			expect(getBrowsersMapForTest().size).toBe(0);
		} finally {
			findReusable.mockRestore();
			connect.mockRestore();
		}
	}, 20_000);
});
