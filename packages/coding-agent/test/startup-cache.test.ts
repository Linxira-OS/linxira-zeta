import { afterEach, describe, expect, it, vi } from "bun:test";
import { Database } from "bun:sqlite";
import * as path from "node:path";
import { Agent } from "@linxiraos/pi-agent-core";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { resetSettingsForTest, Settings } from "@linxiraos/zeta/config/settings";
import { InteractiveMode } from "@linxiraos/zeta/modes/interactive-mode";
import { AgentSession } from "@linxiraos/zeta/session/agent-session";
import { AuthStorage } from "@linxiraos/zeta/session/auth-storage";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { getProjectDir, TempDir } from "@linxiraos/pi-utils";
import * as startupCache from "../src/modes/interactive/startup-cache";
import { beginStartupComposer } from "../src/modes/startup-composer";
import { stopPendingStartupComposer, takeStartupComposerLease } from "../src/modes/startup-frame";
import { getCurrentThemeName, initTheme } from "../src/ui/theme/service";
import { StartupCache } from "../src/modes/interactive/startup-cache";
import { predictStatus, predictedStatusLine, type StatusPrediction } from "../src/modes/interactive/status-prediction";
import { effectiveStatusSettings, segmentView } from "../src/ui/status/segments";
import { createModeTerminal } from "./helpers/mode-terminal";
import { segmentText, statusFacts } from "./helpers/session-status-line";

const prediction: StatusPrediction = {
	settings: { preset: "custom", leftSegments: ["pi", "model"], rightSegments: ["context_pct"] },
	facts: {
		model: { id: "prophet-9", name: "Prophet 9", thinking: true, contextWindow: 200_000 },
		thinkingLevel: "high",
		usingSubscription: true,
		autoCompact: true,
		fastTier: "ultrafast",
		context: { tokens: 6_000, window: 200_000, percent: 3 },
	},
};

describe("startup cache status prediction", () => {
	let dir: TempDir | undefined;
	let cache: StartupCache | undefined;

	afterEach(() => {
		cache?.close();
		dir?.removeSync();
	});

	function dbPath(): string {
		dir ??= TempDir.createSync("@pi-startup-cache-status-");
		return path.join(dir.path(), "composer.db");
	}

	function open(): StartupCache {
		cache = StartupCache.open(dbPath());
		return cache;
	}

	/** Close the store, rewrite its rows directly as a legacy/damaged cache could, then reopen. */
	function rewriteRaw(mutate: (db: Database) => void): StartupCache {
		cache?.close();
		cache = undefined;
		const db = new Database(dbPath());
		try {
			mutate(db);
		} finally {
			db.close();
		}
		return open();
	}

	it("predicts the bar for the project it was written in and for projects that never ran", () => {
		open().writeStatus("/work/alpha", prediction);
		cache!.close();
		const reopened = open();
		expect(reopened.read("/work/alpha").status).toEqual(prediction);
		expect(reopened.read("/work/never-ran").status).toEqual(prediction);
	});

	it("keeps a project's own prediction over the newest one from elsewhere", () => {
		const store = open();
		store.writeStatus("/work/alpha", prediction);
		const beta = { ...prediction, facts: { ...prediction.facts, thinkingLevel: "low" } };
		store.writeStatus("/work/beta", beta);
		expect(store.read("/work/alpha").status?.facts.thinkingLevel).toBe("high");
		expect(store.read("/work/gamma").status?.facts.thinkingLevel).toBe("low");
	});

	it("remembers the screen mode for the next first frame; older entries start fullscreen", () => {
		const store = open();
		const preferences: startupCache.StartupPreferences = {
			quiet: false,
			composerShape: "box",
			resizeScrollback: "rebuild",
			autocompleteMaxVisible: 5,
			vim: false,
			imeSafeCursor: false,
			screen: "inline",
		};
		store.write("/work/alpha", preferences, {});
		expect(store.read("/work/alpha").preferences?.screen).toBe("inline");
		// An entry written before the setting existed carries no screen field.
		const { screen: _screen, ...older } = preferences;
		store.write("/work/gamma", JSON.parse(JSON.stringify(older)), {});
		expect(store.read("/work/gamma").preferences?.screen).toBe("fullscreen");
	});

	it("ignores a stored prediction that names segments the bar does not have", () => {
		const store = open();
		store.writeStatus("/work/alpha", {
			...prediction,
			settings: JSON.parse('{"leftSegments":["pi","retired_segment"]}'),
		});
		expect(store.read("/work/alpha").status).toBeUndefined();
	});

	it("strips branch compaction marks and cost from a prediction before caching it", () => {
		const live = statusFacts({
			context: { tokens: 4_000, window: 200_000, percent: 2, compactions: 3 },
			usage: {
				input: 10,
				output: 20,
				cacheRead: 0,
				cacheWrite: 0,
				premiumRequests: 0,
				cost: 12.5,
			},
		});
		const predicted = predictStatus(live, prediction.settings, {
			context: { tokens: 6_000, window: 200_000, percent: 3, compactions: 3 },
		});
		expect(predicted.facts.context).toEqual({ tokens: 6_000, window: 200_000, percent: 3 });
		expect("compactions" in predicted.facts.context).toBe(false);
		expect("usage" in predicted.facts).toBe(false);
		const bar = predictedStatusLine(predicted, "/work/alpha");
		expect(bar.facts().usage.cost).toBe(0);
		expect(segmentText("context_total", bar.facts())).toBe("200K");
	});

	it("sanitizes a poisoned legacy prediction in its project row and the any-project fallback", () => {
		open();
		const poisoned = {
			settings: prediction.settings,
			facts: {
				...prediction.facts,
				context: { ...prediction.facts.context, compactions: 4 },
				usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, premiumRequests: 0, cost: 99 },
				sessionId: "previous-session",
			},
		};
		const reopened = rewriteRaw(db => {
			const upsert = db.prepare("INSERT OR REPLACE INTO entries (project, kind, value) VALUES (?, 'status', ?)");
			try {
				upsert.run("/work/alpha", JSON.stringify(poisoned));
				upsert.run("", JSON.stringify(poisoned));
			} finally {
				upsert.finalize();
			}
		});
		for (const cwd of ["/work/alpha", "/work/never-ran"]) {
			const status = reopened.read(cwd).status;
			expect(status?.facts.context).toEqual({ tokens: 6_000, window: 200_000, percent: 3 });
			expect(status && "compactions" in status.facts.context).toBe(false);
			expect("usage" in (status?.facts ?? {})).toBe(false);
			expect("sessionId" in (status?.facts ?? {})).toBe(false);
			expect(status?.facts.model).toEqual(prediction.facts.model);
			const bar = predictedStatusLine(status!, cwd);
			expect(bar.facts().context.compactions).toBeUndefined();
			expect(bar.facts().usage.cost).toBe(0);
			expect(segmentText("context_total", bar.facts())).not.toContain("×");
		}
	});

	it("clears a store from the older cache format instead of inheriting its session values", () => {
		open();
		const reopened = rewriteRaw(db => {
			db.run("PRAGMA user_version = 3");
			const insert = db.prepare("INSERT OR REPLACE INTO entries (project, kind, value) VALUES (?, 'status', ?)");
			try {
				const poisoned = {
					...prediction,
					facts: {
						...prediction.facts,
						context: { ...prediction.facts.context, compactions: 7 },
					},
				};
				insert.run("", JSON.stringify(poisoned));
				insert.run("/work/alpha", JSON.stringify(poisoned));
			} finally {
				insert.finalize();
			}
		});
		expect(reopened.read("/work/alpha").status).toBeUndefined();
		expect(reopened.read("/work/never-ran").status).toBeUndefined();
	});
});

describe("interactive mode status prediction", () => {
	let dir: TempDir | undefined;
	let cache: StartupCache | undefined;
	let authStorage: AuthStorage | undefined;
	let session: AgentSession | undefined;
	let mode: InteractiveMode | undefined;

	afterEach(async () => {
		mode?.stop();
		vi.restoreAllMocks();
		await session?.dispose();
		authStorage?.close();
		cache?.close();
		dir?.removeSync();
		resetSettingsForTest();
	});

	it("caches what a fresh session's bar shows for the next launch", async () => {
		resetSettingsForTest();
		dir = TempDir.createSync("@pi-status-prediction-");
		cache = StartupCache.open(path.join(dir.path(), "composer.db"));
		vi.spyOn(startupCache, "sharedStartupCache").mockReturnValue(cache);
		await Settings.init({
			inMemory: true,
			cwd: dir.path(),
			overrides: { "statusLine.segmentOptions": { model: { showProvider: true } } },
		});
		authStorage = await AuthStorage.create(path.join(dir.path(), "auth.db"));
		const modelRegistry = new ModelRegistry(authStorage);
		const model = modelRegistry.find("anthropic", "claude-sonnet-4-5");
		if (!model) throw new Error("Expected claude-sonnet-4-5 to exist in registry");
		session = new AgentSession({
			agent: new Agent({ initialState: { model, systemPrompt: ["Test"], tools: [], messages: [] } }),
			sessionManager: SessionManager.create(dir.path(), dir.path()),
			settings: Settings.isolated(),
			modelRegistry,
		});
		const term = createModeTerminal();
		mode = new InteractiveMode(session, "test", undefined, undefined, undefined, undefined, term.frame);
		// The prediction is written by init()'s deferred startup pass, which ends with the model-connection prewarm.
		const startupRan = Promise.withResolvers<void>();
		vi.spyOn(session, "prewarmModelConnection").mockImplementation(() => startupRan.resolve());
		await mode.init();
		await startupRan.promise;

		const predicted = cache.read(getProjectDir()).status;
		expect(predicted?.facts.model?.id).toBe("claude-sonnet-4-5");
		expect(predicted?.facts.model?.contextWindow).toBe(model.contextWindow ?? undefined);
		// The cached bar carries the session's provider, not just the fixture-supplied one.
		const bar = predictedStatusLine(predicted!, dir.path());
		const label = segmentView("model", bar.facts(), effectiveStatusSettings(bar.settings()))
			?.spans.map(part => part.t)
			.join("");
		expect(label).toContain("anthropic/");
	});

	it("never caches the branch compaction mark of a session with an empty live context", async () => {
		resetSettingsForTest();
		dir = TempDir.createSync("@pi-status-prediction-compacted-");
		cache = StartupCache.open(path.join(dir.path(), "composer.db"));
		vi.spyOn(startupCache, "sharedStartupCache").mockReturnValue(cache);
		await Settings.init({ inMemory: true, cwd: dir.path() });
		authStorage = await AuthStorage.create(path.join(dir.path(), "auth.db"));
		const modelRegistry = new ModelRegistry(authStorage);
		const model = modelRegistry.find("anthropic", "claude-sonnet-4-5");
		if (!model) throw new Error("Expected claude-sonnet-4-5 to exist in registry");
		const sessionManager = SessionManager.create(dir.path(), dir.path());
		const first = sessionManager.appendMessage({ role: "user", content: "before reset", timestamp: Date.now() });
		sessionManager.appendCompaction("compacted before reset", undefined, first, 1000);
		expect(sessionManager.getCompactionCount()).toBe(1);
		session = new AgentSession({
			agent: new Agent({ initialState: { model, systemPrompt: ["Test"], tools: [], messages: [] } }),
			sessionManager,
			settings: Settings.isolated(),
			modelRegistry,
		});
		const term = createModeTerminal();
		mode = new InteractiveMode(session, "test", undefined, undefined, undefined, undefined, term.frame);
		const startupRan = Promise.withResolvers<void>();
		vi.spyOn(session, "prewarmModelConnection").mockImplementation(() => startupRan.resolve());
		await mode.init();
		await startupRan.promise;

		// The live session still counts its branch compactions, but its empty transcript is a fresh context.
		const liveContext = mode.statusLine.facts().context;
		expect(liveContext.compactions).toBe(1);
		const predicted = cache.read(getProjectDir()).status;
		expect(predicted?.facts.context).toEqual({
			tokens: liveContext.tokens,
			window: liveContext.window,
			percent: liveContext.percent,
		});
		expect(predicted && "compactions" in predicted.facts.context).toBe(false);
		expect(segmentText("context_total", predictedStatusLine(predicted!, dir.path()).facts())).not.toContain("×");
		// The any-project row written from this cache serves a project that never ran it.
		const fallback = cache.read("/work/never-ran").status;
		expect(segmentText("context_total", predictedStatusLine(fallback!, "/work/never-ran").facts())).not.toContain(
			"×",
		);
	});
});

describe("startup frame appearance", () => {
	let dir: TempDir | undefined;
	let cache: StartupCache | undefined;

	afterEach(async () => {
		stopPendingStartupComposer();
		vi.restoreAllMocks();
		cache?.close();
		dir?.removeSync();
		initTheme();
	});

	/** Start a startup frame on a fresh memory terminal against the temporary cache. */
	async function startFrame(cwd: string) {
		const term = createModeTerminal({ columns: 80, rows: 24 });
		beginStartupComposer({ driver: term.memory.options, version: "test", cwd, exit: () => {} });
		const lease = takeStartupComposerLease();
		if (!lease) throw new Error("no startup frame");
		await lease.ready;
		return { term, lease };
	}

	it("paints the next launch for the background the terminal reported", async () => {
		dir = TempDir.createSync("@pi-startup-appearance-");
		cache = StartupCache.open(path.join(dir.path(), "composer.db"));
		vi.spyOn(startupCache, "sharedStartupCache").mockReturnValue(cache);
		const cwd = dir.path();

		const first = await startFrame(cwd);
		expect(getCurrentThemeName()).toBe("dark");
		first.term.feed("\x1b]11;rgb:ffff/ffff/ffff\x1b\\");
		await first.term.settle();
		expect(cache.read(cwd).appearance).toBe("light");
		await first.lease.frame.shell.stop();
		first.term.dispose();

		const second = await startFrame(cwd);
		expect(getCurrentThemeName()).toBe("light");
		await second.lease.frame.shell.stop();
		second.term.dispose();
	});
});
