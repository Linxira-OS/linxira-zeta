/**
 * Connected-mode tab controller: restore tabs + active conversation, switch via
 * reattach without stopping backend sessions, add through the selector seam,
 * close only the view, and recover missing sessions/conflicting revisions.
 */
import { describe, expect, it } from "bun:test";
import { tmpdir } from "node:os";
import { BackendTabsController, type BackendTabsHost } from "../src/backend/attach-tabs";
import {
	BackendHttpError,
	type BackendOpenTabInput,
	type BackendPatchTabsInput,
	type BackendTab,
	type BackendTabsState,
} from "../src/backend/client";

interface FakeSession {
	readonly cwd: string;
	readonly title: string;
	running: boolean;
}

class FakeBackend {
	revision = 0;
	tabs: BackendTab[] = [];
	activeTabId: string | null = null;
	readonly sessions = new Map<string, FakeSession>();
	readonly running = new Set<string>();
	readonly calls: string[] = [];
	missing = new Set<string>();
	conflictOnNextPatch = false;
	newSessionSeq = 0;
	failNewSession = false;

	addSession(id: string, cwd = "/work/repo", title = `title ${id}`, running = false): void {
		this.sessions.set(id, { cwd, title, running });
		if (running) this.running.add(id);
	}

	stop(_id: string): void {
		this.calls.push("stop");
	}

	private view(sessionId: string, title: string, cwd: string): BackendTab {
		return {
			id: `tab-${sessionId}`,
			sessionId,
			sessionFile: `/sessions/${sessionId}.jsonl`,
			cwd,
			workspace: cwd,
			projectRoot: cwd,
			repoName: cwd.split("/").at(-1) ?? cwd,
			order: this.tabs.length,
			title,
			createdAt: "2026-12-20T00:00:00.000Z",
			updatedAt: "2026-12-20T00:00:00.000Z",
			active: false,
			available: true,
			live: true,
			activity: this.running.has(sessionId) ? "running" : "idle",
		};
	}

	seedTab(sessionId: string, cwd = "/work/repo", title = `title ${sessionId}`): void {
		this.addSession(sessionId, cwd, title);
		this.tabs.push(this.view(sessionId, title, cwd));
		this.activeTabId ??= this.tabs[0]!.id;
	}

	state(): BackendTabsState {
		const tabs = this.tabs.map(tab => {
			const session = this.sessions.get(tab.sessionId);
			const missing = this.missing.has(tab.sessionId);
			const activity: BackendTab["activity"] = this.running.has(tab.sessionId) ? "running" : "idle";
			const cwd = session?.cwd ?? tab.cwd;
			return {
				...tab,
				order: this.tabs.indexOf(tab),
				active: tab.id === this.activeTabId,
				available: !missing,
				live: Boolean(session),
				activity,
				title: session?.title ?? tab.title,
				cwd,
				projectRoot: cwd,
				repoName: cwd.split("/").at(-1) ?? tab.repoName,
				...(missing ? { warning: `Session ${tab.sessionId} is no longer available` } : {}),
			};
		});
		const active = tabs.find(tab => tab.id === this.activeTabId);
		return {
			revision: this.revision,
			tabs,
			activeTabId: this.activeTabId,
			activeSessionId: active?.sessionId ?? null,
			updatedAt: "2026-12-20T00:00:00.000Z",
			warnings: tabs.filter(tab => tab.warning).map(tab => tab.warning!),
		};
	}

	async getTabs(): Promise<BackendTabsState> {
		this.calls.push("getTabs");
		return this.state();
	}

	async openTab(input: BackendOpenTabInput): Promise<BackendTabsState> {
		this.calls.push(`openTab:${input.sessionId}`);
		const existing = this.tabs.find(tab => tab.sessionId === input.sessionId);
		if (!existing) {
			const session = this.sessions.get(input.sessionId!) ?? {
				cwd: input.sessionFile ? "/work/from-file" : "/work/unknown",
				title: input.title ?? `title ${input.sessionId}`,
				running: false,
			};
			this.tabs.push(this.view(input.sessionId!, session.title, session.cwd));
		}
		if (input.activate !== false) {
			const tab = this.tabs.find(entry => entry.sessionId === input.sessionId)!;
			this.activeTabId = tab.id;
		}
		this.revision += 1;
		return this.state();
	}

	async patchTabs(input: BackendPatchTabsInput): Promise<BackendTabsState> {
		this.calls.push(`patchTabs:${input.revision}`);
		if (this.conflictOnNextPatch) {
			this.conflictOnNextPatch = false;
			this.revision += 1;
			throw new BackendHttpError(409, "Stale tab revision; current revision is " + this.revision);
		}
		if (input.revision !== this.revision) {
			throw new BackendHttpError(409, "Stale tab revision; current revision is " + this.revision);
		}
		if (input.order) {
			const byId = new Map(this.tabs.map(tab => [tab.id, tab]));
			this.tabs = input.order.map(id => byId.get(id)!);
		}
		if (input.activeTabId !== undefined) this.activeTabId = input.activeTabId;
		this.revision += 1;
		return this.state();
	}

	async deleteTab(tabId: string): Promise<BackendTabsState> {
		this.calls.push(`deleteTab:${tabId}`);
		const index = this.tabs.findIndex(tab => tab.id === tabId);
		if (index < 0) throw new BackendHttpError(404, "Tab not found");
		const [removed] = this.tabs.splice(index, 1);
		if (this.activeTabId === removed!.id) {
			this.activeTabId = this.tabs[Math.min(index, this.tabs.length - 1)]?.id ?? null;
		}
		this.revision += 1;
		// Deliberately keep `sessions` and `running` untouched: closing a tab
		// removes only the view.
		return this.state();
	}
}

interface Harness {
	backend: FakeBackend;
	controller: BackendTabsController;
	host: BackendTabsHost;
	current: { id: string };
	reattached: string[];
	warnings: string[];
	errors: string[];
	selectorOpens: number;
}

function createHarness(initialSession = "current"): Harness {
	const backend = new FakeBackend();
	const current = { id: initialSession };
	const reattached: string[] = [];
	const warnings: string[] = [];
	const errors: string[] = [];
	const selector = { opens: 0 };
	const harness: Harness = {
		backend,
		controller: undefined as unknown as BackendTabsController,
		host: undefined as unknown as BackendTabsHost,
		current,
		reattached,
		warnings,
		errors,
		get selectorOpens() {
			return selector.opens;
		},
		set selectorOpens(value: number) {
			selector.opens = value;
		},
	};
	const host: BackendTabsHost = {
		client: {
			getTabs: () => backend.getTabs(),
			openTab: input => backend.openTab(input),
			patchTabs: input => backend.patchTabs(input),
			deleteTab: id => backend.deleteTab(id),
		},
		currentSessionId: () => current.id,
		currentSessionContext: () => ({
			cwd: backend.sessions.get(current.id)?.cwd ?? "/work/current",
			sessionFile: `/sessions/${current.id}.jsonl`,
			title: backend.sessions.get(current.id)?.title ?? `title ${current.id}`,
		}),
		reattach: async sessionId => {
			reattached.push(sessionId);
			current.id = sessionId;
		},
		newSession: async cwd => {
			if (backend.failNewSession && cwd === undefined) throw new Error("the current cwd is unavailable");
			const id = `new-${++backend.newSessionSeq}`;
			const target = cwd ?? backend.sessions.get(current.id)?.cwd ?? "/work/current";
			backend.addSession(id, target, `title ${id}`, true);
			backend.calls.push(`newSession:${target}`);
			current.id = id;
			reattached.push(id);
			return id;
		},
		showSessionSelector: () => {
			selector.opens += 1;
		},
		showWarning: message => warnings.push(message),
		showError: message => errors.push(message),
	};
	harness.host = host;
	harness.controller = new BackendTabsController(host);
	return harness;
}

describe("BackendTabsController", () => {
	it("restores persisted tabs and the active conversation on first connect", async () => {
		const h = createHarness("current");
		h.backend.seedTab("s1");
		h.backend.seedTab("s2");
		h.backend.activeTabId = "tab-s2";

		await h.controller.bootstrap();

		expect(h.reattached).toEqual(["s2"]);
		expect(h.current.id).toBe("s2");
		expect(h.controller.active).toBe(true);
		expect(h.controller.state.tabs.map(tab => tab.sessionId)).toEqual(["s1", "s2"]);
		expect(h.controller.state.activeTabId).toBe("tab-s2");
		expect(h.backend.calls).not.toContain("stop");
	});

	it("lets an explicit target win and registers it as the active tab", async () => {
		const h = createHarness("explicit-session");
		h.backend.addSession("explicit-session", "/work/explicit", "Explicit");
		h.backend.seedTab("old");
		h.backend.activeTabId = "tab-old";

		await h.controller.bootstrap({ explicitTarget: true });

		expect(h.reattached).toEqual([]);
		expect(h.backend.calls).toContain("openTab:explicit-session");
		expect(h.controller.state.activeSessionId).toBe("explicit-session");
		expect(h.controller.state.tabs.map(tab => tab.sessionId)).toEqual(["old", "explicit-session"]);
	});

	it("switches tabs through reattach and keeps the previous session running", async () => {
		const h = createHarness("s1");
		h.backend.addSession("s1", "/work/repo", "One", true);
		h.backend.addSession("s2", "/work/repo", "Two", true);
		h.backend.seedTab("s1");
		h.backend.seedTab("s2");
		h.backend.activeTabId = "tab-s1";
		await h.controller.bootstrap();
		h.reattached.length = 0;

		const switched = await h.controller.activateTab("tab-s2");

		expect(switched).toBe(true);
		expect(h.reattached).toEqual(["s2"]);
		expect(h.current.id).toBe("s2");
		expect(h.controller.state.activeTabId).toBe("tab-s2");
		expect(h.backend.running.has("s1")).toBe(true);
		expect(h.backend.running.has("s2")).toBe(true);
		expect(h.backend.calls).not.toContain("stop");
	});

	it("closes only the tab view; the backend session keeps running", async () => {
		const h = createHarness("s1");
		h.backend.addSession("s1", "/work/repo", "One", true);
		h.backend.addSession("s2", "/work/repo", "Two", true);
		h.backend.seedTab("s1");
		h.backend.seedTab("s2");
		h.backend.activeTabId = "tab-s1";
		await h.controller.bootstrap();

		await h.controller.closeTab("tab-s2");

		expect(h.backend.tabs.map(tab => tab.sessionId)).toEqual(["s1"]);
		expect(h.backend.sessions.has("s2")).toBe(true);
		expect(h.backend.running.has("s2")).toBe(true);
		expect(h.backend.calls).toContain("deleteTab:tab-s2");
		expect(h.backend.calls).not.toContain("stop");

		// Closing the active last tab starts a fresh conversation at the same cwd;
		// the closed session keeps running and the strip never falls to zero tabs.
		await h.controller.closeTab("tab-s1");
		expect(h.backend.tabs.map(tab => tab.sessionId)).toEqual(["new-1"]);
		expect(h.backend.tabs[0]!.cwd).toBe("/work/repo");
		expect(h.backend.calls).toContain("newSession:/work/repo");
		expect(h.backend.sessions.has("s1")).toBe(true);
		expect(h.backend.running.has("s1")).toBe(true);
	});

	it("falls back to the temp directory when the closed tab's cwd is unusable", async () => {
		const h = createHarness("s1");
		h.backend.addSession("s1", "/work/repo", "One", true);
		h.backend.seedTab("s1");
		await h.controller.bootstrap();
		h.backend.failNewSession = true;

		await h.controller.closeTab("tab-s1");

		expect(h.backend.calls).toContain(`newSession:${tmpdir()}`);
		expect(h.backend.tabs.map(tab => tab.sessionId)).toEqual(["new-1"]);
		expect(h.backend.tabs[0]!.cwd).toBe(tmpdir());
		expect(h.backend.sessions.has("s1")).toBe(true);
		expect(h.backend.running.has("s1")).toBe(true);
	});

	it("adds a tab from the resume selector seam and syncs the selected session", async () => {
		const h = createHarness("s1");
		h.backend.addSession("s1");
		h.backend.seedTab("s1");
		await h.controller.bootstrap();

		h.controller.openResumePage();
		expect(h.selectorOpens).toBe(1);

		// The existing selector calls reattach on the picked session; the link
		// then reconciles the tab registry for the current session.
		h.backend.addSession("s3", "/work/other", "Three", true);
		h.current.id = "s3";
		await h.controller.syncCurrentSession();

		expect(h.backend.calls).toContain("openTab:s3");
		expect(h.controller.state.tabs.map(tab => tab.sessionId)).toEqual(["s1", "s3"]);
		expect(h.controller.state.activeTabId).toBe("tab-s3");
		expect(h.backend.running.has("s3")).toBe(true);
	});

	it("skips and removes missing sessions with a visible warning during restore", async () => {
		const h = createHarness("current");
		h.backend.seedTab("s1");
		h.backend.seedTab("missing-1");
		h.backend.activeTabId = "tab-missing-1";
		h.backend.missing.add("missing-1");

		await h.controller.bootstrap();

		expect(h.warnings.join("\n")).toContain("no longer available");
		expect(h.backend.calls).toContain("deleteTab:tab-missing-1");
		expect(h.reattached).toContain("s1");
		expect(h.reattached).not.toContain("missing-1");
		expect(h.controller.state.tabs.map(tab => tab.sessionId)).toEqual(["s1"]);
		expect(h.controller.state.activeTabId).toBe("tab-s1");
	});

	it("retries a tab mutation once after a stale revision conflict", async () => {
		const h = createHarness("s1");
		h.backend.addSession("s1");
		h.backend.addSession("s2");
		h.backend.seedTab("s1");
		h.backend.seedTab("s2");
		h.backend.activeTabId = "tab-s1";
		await h.controller.bootstrap();
		h.backend.conflictOnNextPatch = true;

		const switched = await h.controller.activateTab("tab-s2");

		expect(switched).toBe(true);
		expect(h.controller.state.activeTabId).toBe("tab-s2");
		expect(h.errors).toEqual([]);
		expect(h.backend.calls.filter(call => call.startsWith("patchTabs")).length).toBeGreaterThanOrEqual(2);
	});

	it("cycles tabs and reorders the strip", async () => {
		const h = createHarness("s1");
		h.backend.addSession("s1");
		h.backend.addSession("s2");
		h.backend.seedTab("s1");
		h.backend.seedTab("s2");
		h.backend.activeTabId = "tab-s1";
		await h.controller.bootstrap();

		expect(await h.controller.cycleTab(1)).toBe(true);
		expect(h.current.id).toBe("s2");
		expect(await h.controller.cycleTab(1)).toBe(true);
		expect(h.current.id).toBe("s1");

		await h.controller.reorderTabs(["tab-s2", "tab-s1"]);
		expect(h.controller.state.tabs.map(tab => tab.id)).toEqual(["tab-s2", "tab-s1"]);
	});
});
