import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { CmuxSocketClient } from "@linxiraos/zeta/tools/browser/cmux/socket-client";
import { acquireBrowser } from "@linxiraos/zeta/tools/browser/registry";
import {
	acquireTab,
	countTabsForOwner,
	getTabsMapForTest,
	releaseTab,
	releaseTabsForOwner,
} from "@linxiraos/zeta/tools/browser/tab-supervisor";

async function drainTabs(): Promise<void> {
	for (const name of Array.from(getTabsMapForTest().keys())) {
		await releaseTab(name, { kill: false }).catch(() => undefined);
	}
}

afterEach(async () => {
	await drainTabs();
});

describe("owner tab teardown resilience", () => {
	it("continues releasing all owned tabs when the first tab's close throws", async () => {
		spyOn(CmuxSocketClient.prototype, "connect").mockResolvedValue(undefined);
		spyOn(CmuxSocketClient.prototype, "close").mockImplementation(() => undefined);
		let opened = 0;
		const closedSurfaces: string[] = [];
		spyOn(CmuxSocketClient.prototype, "request").mockImplementation(
			async (method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> => {
				if (method === "browser.open_split") {
					opened++;
					return { surface_id: `surface-${opened}`, url: "about:blank" };
				}
				if (method === "surface.close") {
					const surface = String(params.surface_id);
					closedSurfaces.push(surface);
					if (surface === "surface-1") throw new Error("first close failed");
					return {};
				}
				return {};
			},
		);
		const browser = await acquireBrowser(
			{ kind: "cmux", socketPath: `/tmp/omp-owner-resilience-${crypto.randomUUID()}.sock` },
			{ cwd: "/tmp" },
		);
		for (const name of ["tab-1", "tab-2", "tab-3"]) {
			await acquireTab(name, browser, { timeoutMs: 1_000, ownerSessionId: "session-resilient" });
		}
		expect(countTabsForOwner("session-resilient")).toBe(3);

		const released = await releaseTabsForOwner("session-resilient", { kill: true });

		// The first tab's close failed, but the remaining tabs were still attempted and released.
		expect(released).toBe(2);
		expect(getTabsMapForTest().size).toBe(0);
		expect(closedSurfaces.sort()).toEqual(["surface-1", "surface-2", "surface-3"]);
	});
});
