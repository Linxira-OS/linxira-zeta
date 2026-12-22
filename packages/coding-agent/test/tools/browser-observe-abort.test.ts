import { describe, expect, it, spyOn } from "bun:test";
import { getPuppeteerDir } from "@linxiraos/pi-utils";
import * as launch from "@linxiraos/zeta/tools/browser/launch";
import type { ObservationEntry, WorkerInbound, WorkerOutbound } from "@linxiraos/zeta/tools/browser/tab-protocol";
import { collectObservationEntries, WorkerCore } from "@linxiraos/zeta/tools/browser/tab-worker";
import type { Browser, Frame, Page, SerializedAXNode } from "puppeteer-core";
import { chromiumAvailable } from "./chromium-probe";

const CHROMIUM_AVAILABLE = await chromiumAvailable();

type RunResult = Extract<WorkerOutbound, { type: "result" }>;

interface WorkerHarness {
	page: Page;
	receive(message: WorkerInbound | WorkerOutbound): void;
	run(id: string, code: string, timeoutMs?: number): Promise<RunResult>;
}

/** Run a body against an inline worker and always close its browser and transport. */
async function withWorker(body: (worker: WorkerHarness) => Promise<void>): Promise<void> {
	const { browser, wsEndpoint, userDataDir } = await launch.launchHeadlessBrowser({ headless: true });
	const ready = Promise.withResolvers<WorkerOutbound>();
	const closed = Promise.withResolvers<void>();
	const resultResolvers = new Map<string, (result: RunResult) => void>();
	let receive: (message: WorkerInbound | WorkerOutbound) => void = () => {
		throw new Error("Worker transport is not initialized");
	};
	new WorkerCore(
		{
			send(message) {
				if (message.type === "ready" || message.type === "init-failed") ready.resolve(message);
				if (message.type === "result") {
					const resolve = resultResolvers.get(message.id);
					if (resolve) {
						resultResolvers.delete(message.id);
						resolve(message);
					}
				}
			},
			onMessage(handler) {
				receive = handler;
				return () => {};
			},
			close() {
				closed.resolve();
			},
		},
		false,
	);
	try {
		if (!userDataDir) throw new Error("Expected an isolated browser profile");
		let workerBrowser: Browser | undefined;
		const originalConnect = launch.connectPuppeteer;
		const connectSpy = spyOn(launch, "connectPuppeteer").mockImplementation(async (puppeteer, options) => {
			const connected = await originalConnect(puppeteer, options);
			workerBrowser = connected;
			return connected;
		});
		let initialized: WorkerOutbound;
		try {
			receive({
				type: "init",
				payload: {
					mode: "headless",
					browserWSEndpoint: wsEndpoint,
					safeDir: getPuppeteerDir(),
					uploadDir: `${userDataDir}/uploads`,
				},
			});
			initialized = await ready.promise;
		} finally {
			connectSpy.mockRestore();
		}
		if (initialized.type === "init-failed") throw new Error(initialized.error.message);
		if (initialized.type !== "ready") throw new Error("Browser worker initialization failed");
		let workerPage: Page | undefined;
		for (const candidate of workerBrowser ? await workerBrowser.pages() : []) {
			if (launch.privateTargetId(candidate.target()) === initialized.info.targetId) {
				workerPage = candidate;
				break;
			}
		}
		if (!workerPage) throw new Error("Expected initialized worker page");
		await body({
			page: workerPage,
			receive,
			run(id, code, timeoutMs = 30_000) {
				const result = Promise.withResolvers<RunResult>();
				resultResolvers.set(id, result.resolve);
				receive({ type: "run", id, name: id, code, timeoutMs, session: { cwd: process.cwd() } });
				return result.promise;
			},
		});
	} finally {
		receive({ type: "close" });
		await closed.promise;
		await launch.closeLaunchedBrowser({ browser, userDataDir });
		if (userDataDir) await launch.removeUserDataDir(userDataDir);
	}
}

function buttonChildren(): SerializedAXNode[] {
	return [1, 2, 3].map(
		id =>
			({
				role: "button",
				name: `Button ${id}`,
				backendNodeId: id,
				loaderId: "doc",
			}) as unknown as SerializedAXNode,
	);
}

describe("collectObservationEntries cancellation", () => {
	it("rejects an already-aborted signal before resolving viewport nodes", async () => {
		let adoptCalls = 0;
		const frame = {
			_loaderId: "doc",
			mainRealm: () => ({
				adoptBackendNode: async () => {
					adoptCalls++;
					return {};
				},
			}),
		} as unknown as Frame;
		const core = {
			observeElement: () => {
				throw new Error("observeElement must not run after abort");
			},
		} as unknown as WorkerCore;
		const root = { role: "generic", children: buttonChildren() } as unknown as SerializedAXNode;
		const entries: ObservationEntry[] = [];

		await expect(
			collectObservationEntries(core, frame, root, entries, {
				signal: AbortSignal.abort(),
				viewportOnly: true,
				includeAll: true,
				compact: false,
				interactiveAncestors: new Set(),
			}),
		).rejects.toMatchObject({ name: "ToolAbortError" });

		expect(adoptCalls).toBe(0);
		expect(entries).toEqual([]);
	});

	it("cancels a pending node resolution mid-recursion and releases the late handle", async () => {
		const controller = new AbortController();
		const entered = Promise.withResolvers<void>();
		const gate = Promise.withResolvers<unknown>();
		const released = Promise.withResolvers<void>();
		let adoptCalls = 0;
		const frame = {
			_loaderId: "doc",
			mainRealm: () => ({
				adoptBackendNode: () => {
					adoptCalls++;
					entered.resolve();
					return gate.promise;
				},
			}),
		} as unknown as Frame;
		const core = { observeElement: () => 1 } as unknown as WorkerCore;
		const root = { role: "generic", children: buttonChildren() } as unknown as SerializedAXNode;
		const entries: ObservationEntry[] = [];
		const pending = collectObservationEntries(core, frame, root, entries, {
			signal: controller.signal,
			viewportOnly: true,
			includeAll: true,
			compact: false,
			interactiveAncestors: new Set(),
		});

		await entered.promise;
		controller.abort();
		await expect(pending).rejects.toMatchObject({ name: "ToolAbortError" });
		expect(adoptCalls).toBe(1);
		expect(entries).toEqual([]);

		gate.resolve({
			dispose: async () => {
				released.resolve();
			},
		});
		await released.promise;
	});
});

describe.skipIf(!CHROMIUM_AVAILABLE)("tab.observe viewportOnly deadline", () => {
	it("rejects promptly when its short per-op deadline aborts during the viewport walk", async () => {
		const PAGE = `data:text/html,${encodeURIComponent(
			Array.from({ length: 20 }, (_, index) => `<button>Item ${index}</button>`).join(""),
		)}`;
		await withWorker(async worker => {
			const setup = await worker.run("setup", `await page.goto(${JSON.stringify(PAGE)});`);
			if (!setup.ok) throw new Error(setup.error.message);
			const firstEntered = Promise.withResolvers<void>();
			const releaseFirst = Promise.withResolvers<void>();
			const lateAdoptedDisposed = Promise.withResolvers<void>();
			let resolutions = 0;
			const realm = worker.page.mainFrame().mainRealm();
			const adoptBackendNode = realm.adoptBackendNode.bind(realm);
			const adoptSpy = spyOn(realm, "adoptBackendNode").mockImplementation(async backendNodeId => {
				resolutions++;
				if (resolutions === 1) {
					firstEntered.resolve();
					await releaseFirst.promise;
				}
				const adopted = await adoptBackendNode(backendNodeId);
				const dispose = adopted.dispose.bind(adopted);
				spyOn(adopted, "dispose").mockImplementation(async () => {
					await dispose();
					lateAdoptedDisposed.resolve();
				});
				return adopted;
			});
			const originalTimeout = AbortSignal.timeout;
			let deadlineController: AbortController | undefined;
			const timeoutSpy = spyOn(AbortSignal, "timeout").mockImplementation((ms: number) => {
				if (ms === 500 && !deadlineController) {
					deadlineController = new AbortController();
					return deadlineController.signal;
				}
				return originalTimeout(ms);
			});
			try {
				const observing = worker.run("observe", "await tab.observe({ viewportOnly: true });", 1_500);
				const early = await Promise.race([
					firstEntered.promise.then(() => "entered" as const),
					observing.then(result => ({ result }) as const),
				]);
				if (typeof early !== "string") {
					throw new Error(
						`Observation ended before resolving a node: ${early.result.ok ? "success" : early.result.error.message}`,
					);
				}
				expect(deadlineController).toBeDefined();
				deadlineController!.abort(new DOMException("Timed out", "TimeoutError"));
				const result = await observing;
				expect(result.ok).toBe(false);
				if (!result.ok) expect(result.error.message).toContain("tab.observe() timed out after 500ms");
				expect(resolutions).toBe(1);
			} finally {
				releaseFirst.resolve();
				adoptSpy.mockRestore();
				timeoutSpy.mockRestore();
			}
			await lateAdoptedDisposed.promise;
			expect(resolutions).toBe(1);
		});
	}, 45_000);
});
