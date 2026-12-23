import { afterEach, describe, expect, it } from "bun:test";
import type {
	UpdatePageAction,
	UpdatePageBanner,
	UpdatePageHost,
	UpdatePageState,
} from "../../../src/modes/view-model/overlays/update-page";
import {
	isFinalPagePhase,
	managerCommandHint,
	progressText,
	restoreOffer,
	restoreSummaryText,
	statusLineText,
	UpdatePageModel,
	updatePageView,
} from "../../../src/modes/view-model/overlays/update-page";
import type { UpdateRestoreSummary, UpdateStatus } from "../../../src/cli/update-status";

const NEWER = "999.0.0";

function status(overrides: Partial<UpdateStatus> = {}): UpdateStatus {
	return {
		schema: 2,
		job: "install",
		phase: "downloading",
		target: NEWER,
		version: NEWER,
		at: 1_000,
		...overrides,
	};
}

interface HostHarness {
	readonly host: UpdatePageHost;
	readonly calls: string[];
}

function host(options: {
	version?: string;
	banner?: UpdatePageBanner | null;
	busy?: boolean;
	file?: UpdateStatus;
	restore?: UpdateRestoreSummary;
	check?: () => Promise<string | undefined>;
}): HostHarness {
	const calls: string[] = [];
	let file = options.file;
	let restore = options.restore;
	const harness: UpdatePageHost = {
		version: options.version ?? "1.5.39",
		update: () => options.banner ?? null,
		busy: () => options.busy ?? false,
		readStatus: async () => file,
		readRestore: async () => restore,
		check: async () => {
			calls.push("check");
			return options.check ? await options.check() : undefined;
		},
		install: async version => {
			calls.push(`install:${version}`);
			// The coordinator's worker writes the status; the harness records it so
			// the model's follow-up poll sees the run's own file.
			file = status({ phase: "installing", version, at: 2_000 });
		},
		restore: async () => {
			calls.push("restore");
			file = status({ phase: "ready", job: "restore", version: "1.5.38", at: 2_000 });
			restore = { available: true, version: "1.5.39", method: "binary" };
		},
		restart: () => {
			calls.push("restart");
		},
		close: () => {
			calls.push("close");
		},
		copy: text => {
			calls.push(`copy:${text}`);
		},
	};
	return { host: harness, calls };
}

const models: UpdatePageModel[] = [];
function model(harness: HostHarness): UpdatePageModel {
	const page = new UpdatePageModel({ host: harness.host, logPath: "/tmp/auto-update.log", pollMs: 5 });
	models.push(page);
	return page;
}

afterEach(() => {
	for (const page of models.splice(0)) page.dispose();
});

describe("update page view", () => {
	it("offers a newer startup check and otherwise checks", () => {
		const available = updatePageView(undefined, { version: "1.5.39", offered: "1.6.0" });
		expect(available.phase).toBe("available");
		expect(available.primary).toBe("install");
		expect(available.targetVersion).toBe("1.6.0");

		const current = updatePageView(undefined, { version: "1.5.39" });
		expect(current.phase).toBe("current");
		expect(current.primary).toBe("check");
	});

	it("keeps bytes only for a byte-counting phase and never invents a fraction", () => {
		const downloading = updatePageView(status({ received: 512, total: 1_024, speed: 256, etaSeconds: 2 }), {
			version: "1.5.39",
		});
		expect(downloading.phase).toBe("downloading");
		expect(downloading.fraction).toBe(0.5);
		expect(downloading.received).toBe(512);
		expect(progressText(downloading)).toContain("512B");
		expect(progressText(downloading)).toContain("of 1.0KB");

		// A package-manager install reports no bytes: no fraction, no progress text.
		const installing = updatePageView(
			status({ phase: "installing", method: "npm", received: 900, total: 1_000, speed: 10, etaSeconds: 9 }),
			{ version: "1.5.39" },
		);
		expect(installing.phase).toBe("installing");
		expect(installing.fraction).toBeUndefined();
		expect(installing.received).toBeUndefined();
		expect(progressText(installing)).toBeUndefined();
		expect(managerCommandHint(installing)).toBe(`npm install -g @linxiraos/zeta@${NEWER}`);

		const verifying = updatePageView(status({ phase: "verifying", total: 1_000 }), { version: "1.5.39" });
		expect(verifying.fraction).toBeUndefined();
		expect(progressText(verifying)).toBeUndefined();
	});

	it("maps every phase to its headline, primary control, and running state", () => {
		const cases: ReadonlyArray<[UpdateStatus["phase"], string, UpdatePageAction | undefined, boolean]> = [
			["checking", "checking", undefined, true],
			["available", "available", "install", false],
			["downloading", "downloading", undefined, true],
			["verifying", "verifying", undefined, true],
			["installing", "installing", undefined, true],
			["restoring", "restoring", undefined, true],
			["ready", "ready", "restart", false],
			["failed", "failed", "check", false],
			["current", "current", "check", false],
		];
		for (const [phase, shown, primary, running] of cases) {
			const view = updatePageView(status({ phase, version: NEWER, ...(phase === "failed" ? { error: "x" } : {}) }), {
				version: "1.5.39",
			});
			expect(view.phase).toBe(shown as UpdateStatus["phase"]);
			expect(view.primary).toBe(primary);
			expect(view.running).toBe(running);
			expect(isFinalPagePhase(view.phase)).toBe(!running);
		}
		const ready = updatePageView(status({ phase: "ready", version: NEWER }), { version: "1.5.39" });
		expect(ready.restartRequired).toBe(true);
	});

	it("never offers a restore the manager cannot perform", () => {
		const manual = updatePageView(
			status({
				phase: "ready",
				restore: {
					available: false,
					version: "1.5.38",
					method: "brew",
					command: "brew install zeta",
					reason: "unpinned",
				},
			}),
			{ version: "1.5.39" },
		);
		expect(manual.restore?.available).toBe(false);
		expect(restoreSummaryText(restoreOffer(manual)!)).toContain("brew install zeta");

		const automatic = updatePageView(
			status({ phase: "ready", restore: { available: true, version: "1.5.38", method: "binary" } }),
			{ version: "1.5.39" },
		);
		expect(automatic.restore?.available).toBe(true);
		expect(restoreSummaryText(restoreOffer(automatic)!)).toContain("v1.5.38");
	});

	it("reads a restore run as updating, then ready with a restart", () => {
		const restoring = updatePageView(status({ phase: "restoring", job: "restore", version: "1.5.38" }), {
			version: "1.5.39",
		});
		expect(restoring.running).toBe(true);
		expect(statusLineText(restoring)).toContain("Restoring");

		const done = updatePageView(status({ phase: "ready", job: "restore", version: "1.5.38" }), { version: "1.5.39" });
		expect(done.primary).toBe("restart");
		expect(done.restartRequired).toBe(true);
	});
});

describe("update page model", () => {
	it("adopts a live worker run on open and polls its phases", async () => {
		const harness = host({ file: status({ phase: "downloading", received: 1, total: 2 }) });
		const page = model(harness);
		await page.open();
		expect(page.snapshot().view.phase).toBe("downloading");
		expect(page.snapshot().view.fraction).toBe(0.5);
		expect(harness.calls).toEqual([]);
	});

	it("reads a finished install as ready and keeps one page state", async () => {
		const harness = host({ file: status({ phase: "ready", version: NEWER, previousVersion: "1.5.39" }) });
		const page = model(harness);
		await page.open();
		const snapshot = page.snapshot();
		expect(snapshot.view.phase).toBe("ready");
		expect(snapshot.view.primary).toBe("restart");
		expect(snapshot.view.previousVersion).toBe("1.5.39");
		expect(snapshot.view.restartRequired).toBe(true);
	});

	it("checks when nothing is offered and offers the result", async () => {
		const harness = host({ check: async () => NEWER });
		const page = model(harness);
		await page.open();
		expect(harness.calls).toEqual(["check"]);
		expect(page.snapshot().view.phase).toBe("available");
		expect(page.snapshot().view.primary).toBe("install");
	});

	it("installs the offered version once and follows the worker's status", async () => {
		const harness = host({ banner: { phase: "available", version: NEWER } });
		const page = model(harness);
		await page.open();
		expect(page.snapshot().view.primary).toBe("install");
		await page.install();
		expect(harness.calls).toEqual([`install:${NEWER}`]);
		expect(page.state?.phase).toBe("installing");
	});

	it("refuses a second installer while the install lock is held", async () => {
		const harness = host({ banner: { phase: "available", version: NEWER }, busy: true });
		const page = model(harness);
		await page.open();
		await page.install();
		expect(harness.calls).toEqual([]);
		const snapshot = page.snapshot();
		expect(snapshot.notice).toContain("Another zetacode update is already running");
		// Still offered: nothing was started, so the primary action stays Install.
		expect(snapshot.view.primary).toBe("install");
		expect(snapshot.busy).toBe(true);
	});

	it("restores the kept point through the host and ends ready", async () => {
		const harness = host({
			file: status({
				phase: "ready",
				version: NEWER,
				restore: { available: true, version: "1.5.38", method: "binary" },
			}),
		});
		const page = model(harness);
		await page.open();
		await page.restore();
		expect(harness.calls).toEqual(["restore"]);
		expect(page.snapshot().view.phase).toBe("ready");
		expect(page.snapshot().view.restartRequired).toBe(true);
	});

	it("shows the exact command and starts nothing for an unpinnable restore point", async () => {
		const harness = host({
			file: status({
				phase: "ready",
				version: NEWER,
				restore: {
					available: false,
					version: "1.5.38",
					method: "mise",
					command: "mise install --force github:can1357/oh-my-pi@1.5.38",
				},
			}),
		});
		const page = model(harness);
		await page.open();
		await page.restore();
		expect(harness.calls).toEqual([]);
		expect(page.snapshot().notice).toContain("mise install --force");
	});

	it("copies the manual command instead of pretending to restore", async () => {
		const command = "brew install can1357/tap/zeta";
		const harness = host({
			file: status({ phase: "ready", restore: { available: false, version: "1.5.38", method: "brew", command } }),
		});
		const page = model(harness);
		await page.open();
		expect(page.snapshot().command).toBe(command);
		await page.copyCommand();
		expect(harness.calls).toEqual([`copy:${command}`]);
		expect(page.snapshot().notice).toContain("copied");
	});

	it("reports a check failure without leaving a spinner", async () => {
		const harness = host({
			check: async () => {
				throw new Error("network offline");
			},
		});
		const page = model(harness);
		await page.open();
		const snapshot = page.snapshot();
		expect(snapshot.view.phase).toBe("failed");
		expect(snapshot.view.error).toBe("network offline");
		expect(snapshot.notice).toContain("network offline");
		expect(snapshot.checking).toBe(false);
	});

	it("says so when a run ends without writing a status", async () => {
		const harness = host({ banner: { phase: "available", version: NEWER } });
		// The install resolves but nothing writes a status file: the page must stop
		// spinning and say why rather than showing progress that never happened.
		const base = harness.host;
		const silent: HostHarness = {
			host: { ...base, install: async () => {} },
			calls: harness.calls,
		};
		const page = model(silent);
		await page.open();
		await page.install();
		expect(page.snapshot().notice).toContain("without reporting a status");
	});

	it("surfaces the busy lock while polling an external run", async () => {
		let busy = true;
		const harness = host({ file: status({ phase: "downloading", received: 3, total: 4 }) });
		const page = new UpdatePageModel({
			host: { ...harness.host, busy: () => busy },
			logPath: "/tmp/auto-update.log",
			pollMs: 5,
		});
		models.push(page);
		await page.open();
		expect(page.snapshot().busy).toBe(true);
		busy = false;
		await page.poll();
		expect(page.snapshot().busy).toBe(false);
		expect(page.snapshot().view.received).toBe(3);
	});

	it("restarts only once a finished run applies", async () => {
		const harness = host({ file: status({ phase: "ready", version: NEWER }) });
		const page = model(harness);
		await page.open();
		expect(page.snapshot().view.primary).toBe("restart");
		await page.activate();
		expect(harness.calls).toEqual(["restart"]);
	});

	it("stops polling on dispose", async () => {
		const harness = host({ file: status({ phase: "downloading" }) });
		const page = model(harness);
		await page.open();
		await page.poll();
		page.dispose();
		const state: UpdatePageState | undefined = page.state;
		await page.poll();
		expect(page.state).toBe(state);
	});
});
