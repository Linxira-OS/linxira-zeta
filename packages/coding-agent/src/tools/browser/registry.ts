import * as path from "node:path";
import { isCompiledBinary, logger, untilAborted, workerHostEntry } from "@linxiraos/pi-utils";
import type { Subprocess } from "bun";
import type { Browser } from "puppeteer-core";
import { ToolAbortError } from "../tool-errors";
import { ToolError } from "../tool-errors";
import {
	buildSpawnArgs,
	findFreeCdpPort,
	findReusableCdp,
	findUserDataDirInArgs,
	gracefulKillTreeOnce,
	normalizeAppArgs,
	waitForCdp,
} from "./attach";
import { type CmuxKind, CmuxUnavailableError } from "./cmux/rpc";
import { CmuxSocketClient } from "./cmux/socket-client";
import {
	BROWSER_PROTOCOL_TIMEOUT_MS,
	closeLaunchedBrowser,
	connectPuppeteer,
	DEFAULT_VIEWPORT,
	launchHeadlessBrowser,
	loadPuppeteer,
	removeUserDataDir,
	type StealthState,
} from "./launch";
import { reapOrphanSharedTargets, retryUnclosedSharedTargets, type SharedTargetScope } from "./orphan-registry";
import {
	type BrowserProcessRecord,
	forgetBrowserProcess,
	registerBrowserProcess,
	sweepBrowserJanitor,
	terminateOwnedBrowserProcess,
	terminateOwnedBrowserProcesses,
	waitForBrowserProcessExit,
} from "./process-registry";
import type { RelayKind } from "./relay/kind";
import { requestRelayRestart, UPDATE_RELAY_EXTENSION, waitForRelayExtension } from "./relay/probe";
import { ensureSharedBrowser } from "./shared-daemon";
import type { TernKind } from "./tern/kind";
import { TernSocketClient } from "./tern/wire";
import type { UnitLease } from "./unit-lease";
import { WebKitHost } from "./webkit/host";
import type { WebKitKind } from "./webkit/kind";

export type PuppeteerBrowserKind =
	| {
			kind: "headless";
			headless: boolean;
			/** Process-local launch flag; shared browsers use the tab-scoped CDP override instead. */
			insecure?: boolean;
	  }
	| { kind: "spawned"; path: string; args?: string[] }
	| {
			kind: "connected";
			cdpUrl: string;
			/** The Zeta Terminal embedded Chromium; idle/session cleanup applies. */ internal?: boolean;
	  }
	| RelayKind;

export type BrowserKind = PuppeteerBrowserKind | CmuxKind | TernKind | WebKitKind;

export type BrowserKindTag = BrowserKind["kind"];

interface BrowserHandleCommon {
	key: string;
	kind: BrowserKind;
	refCount: number;
	/** Durable process record for a zeta-launched browser process, when recorded. */
	processRecord?: BrowserProcessRecord;
}

export interface PuppeteerBrowserHandle extends BrowserHandleCommon {
	kind: PuppeteerBrowserKind;
	browser: Browser;
	/** Browser-level WebSocket endpoint tab workers attach through. */
	wsEndpoint: string;
	cdpUrl?: string;
	/** The browser's main process, which owns its windows on screen; unknown for connected endpoints and the relay. */
	pid?: number;
	/** OMP-owned temp Chromium profile directory removed on dispose (process-local headless launches). */
	userDataDir?: string;
	/** Daemon unit backing this handle; dispose disconnects instead of closing, kill routes to the daemon. */
	sharedDaemon?: { name: string; projectDir: string };
	/** Lease on the shared Chromium daemon unit this handle uses; released on dispose. */
	daemonLease?: UnitLease;
	subprocess?: Subprocess;
	stealth: StealthState;
}

export interface CmuxBrowserHandle extends BrowserHandleCommon {
	kind: CmuxKind;
	client: CmuxSocketClient;
	surface?: string;
}

/** A connection to the Tern daemon whose browser PiPs host this handle's tabs. */
export interface TernBrowserHandle extends BrowserHandleCommon {
	kind: TernKind;
	/** The daemon connection every tab of this handle drives its PiP through. */
	tern: TernSocketClient;
}

/** zeta's own WebKit host process, whose headless web views (one block each) are this handle's tabs. */
export interface WebKitBrowserHandle extends BrowserHandleCommon {
	kind: WebKitKind;
	/** The host process omp started and stops with the handle. */
	webkit: WebKitHost;
}

export type BrowserHandle = PuppeteerBrowserHandle | CmuxBrowserHandle | TernBrowserHandle | WebKitBrowserHandle;

/**
 * Durable-ownership scope for a browser handle, or undefined when the handle is
 * not the project-shared daemon-supervised Chromium (the only browser whose targets
 * outlive their creating process and thus need cross-process orphan reaping).
 */
export function sharedTargetScopeOf(handle: BrowserHandle): SharedTargetScope | undefined {
	if (!("browser" in handle)) return undefined;
	if (handle.kind.kind !== "headless" || !handle.sharedDaemon) return undefined;
	return { projectDir: handle.sharedDaemon.projectDir, daemonName: handle.sharedDaemon.name };
}

/** Controls bounded browser-handle teardown and identifies the owning resource in timeout diagnostics. */
export interface ReleaseBrowserOptions {
	kill: boolean;
	timeoutMs?: number;
	resource?: string;
}

const browsers = new Map<string, BrowserHandle>();
/** Explicit owner holds: which browser handles each session acquired, independent of tab cleanup success. */
const ownerHandles = new Map<string, Set<BrowserHandle>>();
/** Reverse owner index per handle. */
const handleOwners = new WeakMap<BrowserHandle, Set<string>>();

function trackOwnerHandle(ownerId: string | undefined, handle: BrowserHandle): void {
	if (!ownerId) return;
	let handles = ownerHandles.get(ownerId);
	if (!handles) {
		handles = new Set();
		ownerHandles.set(ownerId, handles);
	}
	handles.add(handle);
	let owners = handleOwners.get(handle);
	if (!owners) {
		owners = new Set();
		handleOwners.set(handle, owners);
	}
	owners.add(ownerId);
}

function untrackOwnerHandle(ownerId: string, handle: BrowserHandle): void {
	const handles = ownerHandles.get(ownerId);
	handles?.delete(handle);
	if (handles?.size === 0) ownerHandles.delete(ownerId);
	const owners = handleOwners.get(handle);
	owners?.delete(ownerId);
}

function untrackHandleEverywhere(handle: BrowserHandle): void {
	const owners = handleOwners.get(handle);
	if (!owners) return;
	for (const ownerId of Array.from(owners)) untrackOwnerHandle(ownerId, handle);
	handleOwners.delete(handle);
}
/**
 * In-flight opens by browser key, so concurrent acquisitions share one launch instead of storming Chromium.
 * `settled` resolves once the open settles or its caller aborts, whichever comes first.
 */
const pendingOpens = new Map<string, { settled: Promise<void> }>();

export function browserKey(kind: BrowserKind): string {
	switch (kind.kind) {
		case "headless":
			return `headless:${kind.headless ? "1" : "0"}:${kind.insecure ? "tls" : ""}`;
		case "spawned":
			return `spawned:${JSON.stringify([kind.path, kind.args ?? []])}`;
		case "connected":
			return `connected:${kind.cdpUrl}`;
		case "relay":
			return kind.windowsInstance === undefined
				? `relay:${kind.cdpUrl}`
				: `relay-windows:${kind.cdpUrl}:${kind.windowsInstance}`;
		case "cmux":
			return `cmux:${kind.socketPath}`;
		case "tern":
			return `tern:${kind.socketPath}:${kind.pane}`;
		case "webkit":
			return `webkit:${kind.path}`;
	}
}

export interface AcquireBrowserOptions {
	cwd: string;
	viewport?: { width: number; height: number; deviceScaleFactor?: number };
	signal?: AbortSignal;
	/** Ask a relay served by an older omp to restart from the installed one. Default true. */
	restartRelay?: boolean;
	/** Agent-session owner used for explicit session-scoped cleanup (tabs/browser handles). */
	ownerSessionId?: string;
}

export async function acquireBrowser(kind: BrowserKind, opts: AcquireBrowserOptions): Promise<BrowserHandle> {
	if (kind.kind === "spawned") kind = { ...kind, args: normalizeAppArgs(kind.path, kind.args, opts.cwd) };
	const key = browserKey(kind);
	for (;;) {
		const existing = browsers.get(key);
		if (existing) {
			if ("client" in existing) {
				trackOwnerHandle(opts.ownerSessionId, existing);
				return existing;
			}
			if (
				"tern" in existing
					? existing.tern.connected
					: "webkit" in existing
						? existing.webkit.client.connected
						: existing.browser.connected
			) {
				trackOwnerHandle(opts.ownerSessionId, existing);
				const scope = sharedTargetScopeOf(existing);
				if (scope && "browser" in existing) void retryUnclosedSharedTargets(existing.browser, scope);
				return existing;
			}
			browsers.delete(key);
			untrackHandleEverywhere(existing);
			await disposeBrowserHandle(existing);
			continue;
		}
		// Short-circuit before launching: the tool wrapper's `untilAborted` only
		// rejects its outer promise on abort; without this check `openBrowserHandle`
		// would still fire and its result would land in `browsers` below.
		if (opts.signal?.aborted) throw new ToolAbortError("Browser open aborted");

		// Single-flight per key: a concurrent caller already opening this browser
		// wins; everyone else waits and re-reads the registry. Without this, N
		// simultaneous opens each launch a Chromium and the last write wins,
		// leaking the rest as unreferenced process trees.
		const pending = pendingOpens.get(key);
		if (pending) {
			await untilAborted(opts.signal, () => pending.settled);
			continue;
		}
		const open = openBrowserHandle(kind, opts);
		const settled = Promise.withResolvers<void>();
		const entry = { settled: settled.promise };
		// An open whose caller aborted is disposed below, never published, so it
		// stops being this key's single flight the moment its caller gives up:
		// waiters start a fresh attempt instead of waiting out a launch or connect
		// that may never return. Only the registered entry is removed, so a late
		// settlement cannot drop a replacement already in flight. A spawned app
		// keeps its key until its abandoned open has been disposed: that kills
		// the app, which a fresh attempt could otherwise adopt as a reusable endpoint.
		const clearEntry = () => {
			opts.signal?.removeEventListener("abort", clearEntry);
			if (pendingOpens.get(key) === entry) pendingOpens.delete(key);
			settled.resolve();
		};
		if (kind.kind !== "spawned") opts.signal?.addEventListener("abort", clearEntry, { once: true });
		pendingOpens.set(key, entry);
		let handle: BrowserHandle;
		try {
			handle = await open;
		} catch (error) {
			clearEntry();
			throw error;
		}
		// The launch may resolve AFTER the caller has already aborted (the outer
		// `untilAborted` rejects immediately on abort but does not cancel the
		// inner promise, and `launchHeadlessBrowser` does not accept a signal).
		// Without this branch the completed handle sits in `browsers` at
		// refCount:0 forever — no tab ever takes a hold, `releaseBrowser` never
		// fires, and `releaseAllTabs` walks `tabs`, not `browsers`, so the
		// orphaned Chromium/app process / puppeteer handle survives to process
		// exit. (Issue #3963.)
		if (opts.signal?.aborted) {
			await disposeBrowserHandle(handle).catch(err => {
				logger.debug("Failed to dispose orphan browser after abort", {
					error: err instanceof Error ? err.message : String(err),
				});
			});
			clearEntry();
			throw new ToolAbortError("Browser open aborted");
		}
		browsers.set(key, handle);
		trackOwnerHandle(opts.ownerSessionId, handle);
		clearEntry();
		return handle;
	}
}

export function normalizeConnectedCdpUrl(rawCdpUrl: string): string {
	const cdpUrl = rawCdpUrl.replace(/\/+$/, "");
	if (/^wss?:\/\//i.test(cdpUrl)) {
		throw new ToolError(
			"browser app CDP URL must be the HTTP CDP discovery endpoint (for example http://127.0.0.1:9222), not a ws:// browser websocket URL.",
		);
	}
	return cdpUrl;
}

async function openBrowserHandle(kind: BrowserKind, opts: AcquireBrowserOptions): Promise<BrowserHandle> {
	if (kind.kind === "cmux") {
		const client = new CmuxSocketClient({ socketPath: kind.socketPath, password: kind.password });
		await client.connect().catch((error: unknown) => {
			if (error instanceof ToolError && !(error instanceof ToolAbortError)) {
				throw new CmuxUnavailableError(error.message);
			}
			throw error;
		});
		return {
			key: browserKey(kind),
			kind,
			client,
			surface: kind.surface,
			refCount: 0,
		};
	}
	if (kind.kind === "tern") {
		const tern = new TernSocketClient({ socketPath: kind.socketPath });
		await tern.connect();
		return { key: browserKey(kind), kind, tern, refCount: 0 };
	}
	if (kind.kind === "webkit") {
		const webkit = await WebKitHost.launch(kind.path, kind.viewer, opts.signal);
		const pid = webkit.pid;
		const processRecord =
			pid === undefined
				? undefined
				: await registerBrowserProcess({
						pid,
						kind: "webkit-host",
						executable: kind.path,
						projectDir: opts.cwd,
						ownerSessionId: opts.ownerSessionId ?? null,
					});
		return {
			key: browserKey(kind),
			kind,
			webkit,
			processRecord,
			refCount: 0,
		};
	}
	if (kind.kind === "headless") {
		// Every real zetacode process (session, subagent, worker — anything with a CLI
		// worker host) MUST go through the project-shared daemon-supervised Chromium:
		// per-process launches are what produced launch storms and orphaned
		// process trees. The process-local launch survives only for hosts that
		// cannot spawn the omp daemon (bun test, SDK embedding without a CLI entry).
		if (isCompiledBinary() || workerHostEntry() !== null) {
			return await openSharedHeadlessHandle(kind, opts);
		}
		const launched = await launchHeadlessBrowser({
			headless: kind.headless,
			viewport: opts.viewport,
			insecure: kind.insecure,
			processKind: "process-local",
			projectDir: opts.cwd,
			ownerSessionId: opts.ownerSessionId ?? null,
		});
		return {
			key: browserKey(kind),
			kind,
			browser: launched.browser,
			wsEndpoint: launched.wsEndpoint,
			pid: launched.pid ?? launched.browser.process()?.pid,
			userDataDir: launched.userDataDir,
			processRecord: launched.processRecord,
			refCount: 0,
			stealth: { browserSession: null, override: null },
		};
	}
	if (kind.kind === "connected") {
		const cdpUrl = normalizeConnectedCdpUrl(kind.cdpUrl);
		await waitForCdp(cdpUrl, 5_000, opts.signal);
		const puppeteer = await loadPuppeteer();
		const browser = await connectPuppeteer(puppeteer, {
			browserURL: cdpUrl,
			defaultViewport: null,
			protocolTimeout: BROWSER_PROTOCOL_TIMEOUT_MS,
		});
		return {
			key: browserKey(kind),
			kind,
			browser,
			wsEndpoint: browser.wsEndpoint(),
			cdpUrl,
			refCount: 0,
			stealth: { browserSession: null, override: null },
		};
	}
	if (kind.kind === "relay") {
		if (!kind.cdpUrl)
			throw new ToolError(
				"No local omp browser relay found. Open Chrome with the omp extension, or configure browser.relayUrl.",
			);
		const cdpUrl = normalizeConnectedCdpUrl(kind.cdpUrl);
		// The omp extension's native host serves the relay while Chrome runs; nothing here starts it.
		const { windowsInstance } = kind;
		let outcome = await waitForRelayExtension(cdpUrl, opts.signal, { windowsInstance });
		if (windowsInstance !== undefined && outcome !== "ready") {
			const reason =
				outcome === "unreachable"
					? "the verified Windows relay did not answer from WSL"
					: outcome === "no-extension"
						? "the Windows relay has not heard from Chrome"
						: "the Windows relay or Chrome extension is incompatible";
			throw new ToolError(`Cannot connect to the Windows omp browser relay at ${cdpUrl}: ${reason}.`);
		}
		// A host from an older omp keeps serving across upgrades. Restart an incompatible one from the installed omp,
		// and a compatible older one only while no CDP client uses it; an older one that stays is still usable.
		if ((outcome === "outdated-relay" || outcome === "idle-older-relay") && opts.restartRelay !== false) {
			const idleOnly = outcome === "idle-older-relay";
			if (await requestRelayRestart(cdpUrl, { idleOnly, signal: opts.signal }))
				outcome = await waitForRelayExtension(cdpUrl, opts.signal, { restarted: true });
		}
		if (outcome === "unreachable") {
			throw new ToolError(
				`Nothing serves the omp browser relay at ${cdpUrl}: Chrome is not running with the omp extension. Open Chrome; if the extension is loaded, run \`zetacode browser-relay install\` to register its native host.`,
			);
		}
		if (outcome === "no-extension") {
			throw new ToolError(
				`The omp browser relay at ${cdpUrl} is up, but its browser never said hello. Reload the omp extension in Chrome.`,
			);
		}
		if (outcome === "outdated-relay") {
			throw new ToolError(
				`The browser relay at ${cdpUrl} comes from an older omp. Run \`zetacode browser-relay install\` with this omp, then reload the omp extension in Chrome.`,
			);
		}
		if (outcome === "outdated-extension") {
			throw new ToolError(`The omp extension is out of date. ${UPDATE_RELAY_EXTENSION}`);
		}
		const puppeteer = await loadPuppeteer();
		const browser = await connectPuppeteer(puppeteer, {
			...(windowsInstance === undefined
				? { browserURL: cdpUrl }
				: { browserWSEndpoint: `ws://${new URL(cdpUrl).host}/cdp` }),
			defaultViewport: null,
			protocolTimeout: BROWSER_PROTOCOL_TIMEOUT_MS,
		});
		return {
			key: browserKey(kind),
			kind,
			browser,
			wsEndpoint: browser.wsEndpoint(),
			cdpUrl,
			refCount: 0,
			stealth: { browserSession: null, override: null },
		};
	}

	const exe = kind.path;
	if (!path.isAbsolute(exe)) {
		throw new ToolError(
			`app must be an absolute executable path (got ${JSON.stringify(exe)}). Pass the binary inside Foo.app/Contents/MacOS/, not the .app bundle.`,
		);
	}
	const appArgs = kind.args ?? [];
	const reused = await findReusableCdp(exe, { signal: opts.signal, appArgs });
	let cdpUrl: string;
	let pid: number;
	let subprocess: Subprocess | undefined;
	let processRecord: BrowserProcessRecord | undefined;
	if (reused) {
		logger.debug("Reusing existing CDP endpoint for attach", { exe, pid: reused.pid, cdpUrl: reused.cdpUrl });
		cdpUrl = reused.cdpUrl;
		pid = reused.pid;
	} else {
		const port = await findFreeCdpPort();
		const launchArgs = buildSpawnArgs(exe, appArgs);
		launchArgs.push(`--remote-debugging-port=${port}`);
		const child = Bun.spawn([exe, ...launchArgs], {
			cwd: opts.cwd,
			stdout: "ignore",
			stderr: "ignore",
			stdin: "ignore",
		});
		child.unref();
		subprocess = child;
		pid = child.pid;
		cdpUrl = `http://127.0.0.1:${port}`;
		processRecord = await registerBrowserProcess({
			pid,
			kind: "spawned-app",
			executable: exe,
			profileDir: findUserDataDirInArgs(appArgs),
			projectDir: opts.cwd,
			ownerSessionId: opts.ownerSessionId ?? null,
		});
		try {
			await waitForCdp(cdpUrl, 30_000, opts.signal);
		} catch (err) {
			await gracefulKillTreeOnce(child.pid).catch(() => undefined);
			if (await waitForBrowserProcessExit(child.pid)) await forgetBrowserProcess(child.pid, opts.cwd);
			if (err instanceof ToolAbortError) throw err;
			if (err instanceof Error && err.name === "AbortError") throw err;
			throw new ToolError(`Failed to attach to ${path.basename(exe)} on ${cdpUrl}: ${(err as Error).message}`);
		}
	}

	const puppeteer = await loadPuppeteer();
	let browser: Browser;
	try {
		browser = await connectPuppeteer(puppeteer, {
			browserURL: cdpUrl,
			defaultViewport: null,
			protocolTimeout: BROWSER_PROTOCOL_TIMEOUT_MS,
		});
	} catch (err) {
		if (subprocess) {
			await gracefulKillTreeOnce(subprocess.pid);
			if (await waitForBrowserProcessExit(subprocess.pid)) await forgetBrowserProcess(subprocess.pid, opts.cwd);
		}
		throw new ToolError(`Connected to ${cdpUrl} but puppeteer.connect failed: ${(err as Error).message}`);
	}
	return {
		key: browserKey(kind),
		kind,
		browser,
		wsEndpoint: browser.wsEndpoint(),
		cdpUrl,
		pid,
		subprocess,
		processRecord,
		refCount: 0,
		stealth: { browserSession: null, override: null },
	};
}

export function holdBrowser(handle: BrowserHandle): void {
	handle.refCount++;
}

export async function releaseBrowser(handle: BrowserHandle, _opts: ReleaseBrowserOptions): Promise<void> {
	handle.refCount = Math.max(0, handle.refCount - 1);
	if (handle.refCount === 0) {
		// Only evict if the registry still points at THIS handle. After a disconnect,
		// `acquireBrowser` may have already replaced the entry with a fresh live handle
		// under the same key; deleting blindly would orphan that new browser.
		if (browsers.get(handle.key) === handle) browsers.delete(handle.key);
		untrackHandleEverywhere(handle);
		await disposeBrowserHandle(handle);
	}
}

export interface ReleaseBrowserSessionOptions {
	/** Force-terminate zeta-owned browser processes for the session even if tab cleanup timed out. */
	force?: boolean;
	/** Project scope for the session's durable process records (targeted cleanup). */
	projectDir?: string;
}

/**
 * Session-scoped browser cleanup, independent of tab cleanup success.
 *
 * Drops every explicit owner hold this session acquired. When no other
 * session in this process still holds the handle, the handle is force-disposed:
 * zeta-spawned applications and process-local browsers are terminated (even
 * when a tab close failed or timed out and left the handle referenced),
 * WebKit hosts are closed, and a shared daemon's lease is released instead of
 * killing the project-shared Chromium. Durable process records owned by this
 * process/session are force-reaped with the same PID+start-time verification
 * the janitor uses. Borrowed CDP/relay/user browsers only disconnect.
 */
export async function releaseBrowserSession(ownerId: string, opts: ReleaseBrowserSessionOptions = {}): Promise<void> {
	if (!ownerId) return;
	const handles = [...(ownerHandles.get(ownerId) ?? [])];
	const retainedPids = new Set<number>();
	for (const handle of handles) {
		const owners = handleOwners.get(handle);
		const sharedWithOthers = owners !== undefined && [...owners].some(owner => owner !== ownerId);
		untrackOwnerHandle(ownerId, handle);
		if (sharedWithOthers) {
			// Another live session still uses this handle: keep its process and
			// exclude its pid from the durable force-kill below.
			const pid =
				"subprocess" in handle
					? (handle.subprocess?.pid ?? handle.pid)
					: "browser" in handle
						? (handle.pid ?? handle.processRecord?.pid)
						: undefined;
			if (pid !== undefined) retainedPids.add(pid);
			continue;
		}
		if (browsers.get(handle.key) === handle) browsers.delete(handle.key);
		if (opts.force) {
			await forceDisposeBrowserHandle(handle).catch(error => {
				logger.warn("Failed to force-release browser session handle", {
					ownerId,
					error: error instanceof Error ? error.message : String(error),
				});
			});
		} else {
			handle.refCount = 0;
			await disposeBrowserHandle(handle).catch(error => {
				logger.debug("Failed to release browser session handle", {
					ownerId,
					error: error instanceof Error ? error.message : String(error),
				});
			});
		}
	}
	try {
		await terminateOwnedBrowserProcesses(ownerId, {
			projectDir: opts.projectDir,
			excludePids: retainedPids,
		});
	} catch (error) {
		logger.debug("Failed to terminate session-owned browser process records", {
			ownerId,
			error: error instanceof Error ? error.message : String(error),
		});
	}
}

function disconnectBrowserIfConnected(handle: PuppeteerBrowserHandle, label: string): void {
	if (!handle.browser.connected) return;
	try {
		handle.browser.disconnect();
	} catch (err) {
		logger.debug(`Failed to disconnect from ${label}`, { error: (err as Error).message });
	}
}

async function terminateSpawnedApp(handle: PuppeteerBrowserHandle): Promise<void> {
	const subprocess = handle.subprocess;
	if (!subprocess) {
		// A borrowed/reused endpoint has no Zeta subprocess to terminate.
		if (handle.processRecord) await terminateOwnedBrowserProcess(handle.processRecord).catch(() => false);
		return;
	}
	if (subprocess.exitCode === null) {
		await gracefulKillTreeOnce(subprocess.pid).catch(error => {
			logger.debug("Failed to terminate spawned browser process", {
				pid: subprocess.pid,
				error: error instanceof Error ? error.message : String(error),
			});
		});
	}
	// Only wait/hold a record when this handle actually recorded the process;
	// stub handles in tests have no registry entry to confirm or remove.
	if (handle.processRecord !== undefined) {
		const exited = await waitForBrowserProcessExit(subprocess.pid, 1_000);
		if (exited) await forgetBrowserProcess(subprocess.pid, handle.processRecord.projectDir);
	}
}

async function forceDisposeBrowserHandle(handle: BrowserHandle): Promise<void> {
	if ("client" in handle) {
		handle.client.close();
		untrackHandleEverywhere(handle);
		return;
	}
	if ("tern" in handle) {
		handle.tern.close();
		untrackHandleEverywhere(handle);
		return;
	}
	if ("webkit" in handle) {
		const pid = handle.webkit.pid;
		await handle.webkit.close().catch(error => {
			logger.debug("Failed to close WebKit host during force release", {
				error: error instanceof Error ? error.message : String(error),
			});
		});
		if (pid !== undefined && (await waitForBrowserProcessExit(pid))) {
			await forgetBrowserProcess(pid, handle.processRecord?.projectDir);
		}
		untrackHandleEverywhere(handle);
		return;
	}
	if (handle.kind.kind === "headless") {
		if (handle.sharedDaemon) {
			disconnectBrowserIfConnected(handle, "shared browser");
			await handle.daemonLease?.release();
			untrackHandleEverywhere(handle);
			return;
		}
		const pid = handle.pid ?? handle.processRecord?.pid ?? handle.browser.process()?.pid;
		disconnectBrowserIfConnected(handle, "headless browser");
		if (handle.processRecord && handle.processRecord.startTime !== null) {
			await terminateOwnedBrowserProcess(handle.processRecord).catch(() => false);
		} else if (pid !== undefined) {
			await gracefulKillTreeOnce(pid).catch(() => undefined);
			if (await waitForBrowserProcessExit(pid)) await forgetBrowserProcess(pid, handle.processRecord?.projectDir);
		}
		if (handle.userDataDir) await removeUserDataDir(handle.userDataDir);
		untrackHandleEverywhere(handle);
		return;
	}
	if (handle.kind.kind === "connected" || handle.kind.kind === "relay") {
		disconnectBrowserIfConnected(handle, "remote browser");
		await handle.daemonLease?.release();
		untrackHandleEverywhere(handle);
		return;
	}
	disconnectBrowserIfConnected(handle, "spawned browser");
	await terminateSpawnedApp(handle);
	untrackHandleEverywhere(handle);
}

async function disposeBrowserHandle(handle: BrowserHandle): Promise<void> {
	if ("client" in handle) {
		handle.client.close();
		untrackHandleEverywhere(handle);
		return;
	}
	if ("tern" in handle) {
		handle.tern.close();
		untrackHandleEverywhere(handle);
		return;
	}
	if ("webkit" in handle) {
		// The host is zeta's own process whoever asked: it stops with its last tab, `kill` or not.
		const pid = handle.webkit.pid;
		await handle.webkit.close();
		if (pid !== undefined && (await waitForBrowserProcessExit(pid))) {
			await forgetBrowserProcess(pid, handle.processRecord?.projectDir);
		}
		untrackHandleEverywhere(handle);
		return;
	}
	if (handle.kind.kind === "headless") {
		if (handle.sharedDaemon) {
			// The daemon owns the Chromium; this process only drops its CDP
			// connection and its lease. `kill` is scoped to spawned-app browsers —
			// stopping the shared unit here would tear down every other session's
			// tabs. Chrome dies shortly after the last omp client in the project
			// releases its lease (unit idle policy), when its CDP endpoint stops
			// answering after a failed tab cleanup
			// (`stopSharedBrowserIfUnreachable`), or via an explicit stop
			// (`write proc://<name>/kill`).
			disconnectBrowserIfConnected(handle, "shared browser");
			await handle.daemonLease?.release();
			untrackHandleEverywhere(handle);
			return;
		}
		if (handle.browser.connected) {
			await closeLaunchedBrowser({ browser: handle.browser, userDataDir: handle.userDataDir });
		} else if (handle.processRecord) {
			await terminateOwnedBrowserProcess(handle.processRecord).catch(() => false);
		}
		// OMP owns the profile directory (puppeteer's temp cleanup is disabled by
		// our explicit --user-data-dir), so remove it now the process tree has
		// exited. Tolerant of the Windows lock-held window (issue #7058).
		if (handle.userDataDir) await removeUserDataDir(handle.userDataDir);
		untrackHandleEverywhere(handle);
		return;
	}
	// Connected and relay browsers belong to the user: drop our CDP link, never kill.
	if (handle.kind.kind === "connected" || handle.kind.kind === "relay") {
		disconnectBrowserIfConnected(handle, "remote browser");
		await handle.daemonLease?.release();
		untrackHandleEverywhere(handle);
		return;
	}
	disconnectBrowserIfConnected(handle, "spawned browser");
	// A spawned application zeta launched is always terminated on dispose,
	// regardless of the `kill` option; borrowed/reused endpoints have no
	// `subprocess` and are only disconnected above.
	await terminateSpawnedApp(handle);
	untrackHandleEverywhere(handle);
}

/**
 * Attach to the project-shared daemon-supervised Chromium. Failures surface as
 * `ToolError` — a CLI-host process never silently falls back to a private
 * Chromium, so a broken daemon cannot quietly recreate per-process launch
 * storms.
 */
async function openSharedHeadlessHandle(
	kind: Extract<PuppeteerBrowserKind, { kind: "headless" }>,
	opts: AcquireBrowserOptions,
): Promise<PuppeteerBrowserHandle> {
	const vp = opts.viewport ?? DEFAULT_VIEWPORT;
	let lease: UnitLease | undefined;
	try {
		const shared = await ensureSharedBrowser({
			projectDir: opts.cwd,
			headless: kind.headless,
			viewport: vp,
			signal: opts.signal,
			ownerSessionId: opts.ownerSessionId,
		});
		lease = shared.lease;
		const puppeteer = await loadPuppeteer();
		const browser = await connectPuppeteer(puppeteer, {
			browserWSEndpoint: shared.wsEndpoint,
			defaultViewport: kind.headless
				? {
						width: vp.width,
						height: vp.height,
						deviceScaleFactor: vp.deviceScaleFactor ?? DEFAULT_VIEWPORT.deviceScaleFactor,
					}
				: null,
			protocolTimeout: BROWSER_PROTOCOL_TIMEOUT_MS,
		});
		const scope: SharedTargetScope = { projectDir: shared.projectDir, daemonName: shared.daemonName };
		// Attaching to the shared daemon is the natural point to sweep targets
		// left behind by zetacode processes that died without teardown, retry
		// unconfirmed closes of live-owner tabs, and run the browser-process
		// janitor (dead-owner records + orphan temp profiles). Best-effort and
		// detached so a slow sweep never delays the open (issue #10022).
		void reapOrphanSharedTargets(browser, scope);
		void retryUnclosedSharedTargets(browser, scope);
		void sweepBrowserJanitor({ projectDir: shared.projectDir }).catch(error => {
			logger.debug("Browser process janitor failed on shared attach", {
				error: error instanceof Error ? error.message : String(error),
			});
		});
		return {
			key: browserKey(kind),
			kind,
			browser,
			wsEndpoint: shared.wsEndpoint,
			pid: shared.pid,
			sharedDaemon: { name: shared.daemonName, projectDir: shared.projectDir },
			daemonLease: shared.lease,
			processRecord: shared.processRecord,
			refCount: 0,
			stealth: { browserSession: null, override: null },
		};
	} catch (err) {
		await lease?.release();
		if (err instanceof ToolAbortError || err instanceof ToolError) throw err;
		if (opts.signal?.aborted) throw new ToolAbortError("Browser open aborted");
		throw new ToolError(`Shared browser attach failed: ${err instanceof Error ? err.message : String(err)}`);
	}
}

/** Test-only accessor for the module-global browsers map. */
export function getBrowsersMapForTest(): ReadonlyMap<string, BrowserHandle> {
	return browsers;
}
