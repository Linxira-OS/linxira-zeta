/**
 * Injectable mesh sources:
 * - standalone sessions advertise a single Main root with their subagents;
 * - serve hosts advertise every top-level registry root, group subagents by
 *   transcript root, and keep last known project/title when a live session
 *   is transiently absent.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils";
import { canonicalProjectDir } from "../src/daemon/paths";
import { createHostAgentMeshSource, createSessionAgentMeshSource } from "../src/irc/mesh-link";
import { AgentRegistry } from "../src/registry/agent-registry";
import type { AgentSession } from "../src/session/agent-session";
import type { AgentSessionHandle } from "../src/session/agent-session-handle";

let temp: TempDir;
let alphaDir: string;
let betaDir: string;

beforeEach(async () => {
	AgentRegistry.resetGlobalForTests();
	temp = TempDir.createSync("@zeta-mesh-source-");
	await fs.mkdir(path.join(temp.path(), "alpha"), { recursive: true });
	await fs.mkdir(path.join(temp.path(), "beta"), { recursive: true });
	alphaDir = await canonicalProjectDir(path.join(temp.path(), "alpha"));
	betaDir = await canonicalProjectDir(path.join(temp.path(), "beta"));
});

afterEach(() => {
	AgentRegistry.resetGlobalForTests();
	temp.removeSync();
});

interface FakeHandleOptions {
	cwd?: string;
	title?: string;
	sessionId?: string;
}

function fakeHandle(options: FakeHandleOptions): AgentSessionHandle {
	return {
		sessionName: options.title,
		sessionManager: {
			getCwd: () => options.cwd ?? "",
			getSessionId: () => options.sessionId ?? "sess",
			getSessionFile: () => undefined,
			getArtifactsDir: () => null,
			getUsageStatistics: () => ({}) as never,
			getSessionName: () => options.title,
		},
	} as unknown as AgentSessionHandle;
}

describe("createHostAgentMeshSource", () => {
	it("snapshots every live root with its subagents, project, title, session and activity", () => {
		const alphaFile = path.join(temp.path(), "alpha.jsonl");
		const betaFile = path.join(temp.path(), "beta.jsonl");
		const workerFile = path.join(temp.path(), "alpha", "Worker.jsonl");
		const helperFile = path.join(temp.path(), "beta", "Helper.jsonl");
		const registry = AgentRegistry.global();
		const mainOptions = { cwd: alphaDir, title: "Alpha root", sessionId: "sess-alpha" };
		const main = registry.registerRoot({
			displayName: "Alpha root",
			kind: "main",
			session: fakeHandle(mainOptions),
			sessionFile: alphaFile,
			status: "running",
			sessionId: "sess-alpha",
		});
		const second = registry.registerRoot({
			displayName: "Beta root",
			kind: "main",
			session: fakeHandle({ cwd: betaDir, title: "Beta root", sessionId: "sess-beta" }),
			sessionFile: betaFile,
			status: "idle",
			sessionId: "sess-beta",
		});
		expect(main.id).toBe("Main");
		expect(second.id).toBe("sess-beta");
		registry.register({
			id: "Worker",
			displayName: "Worker",
			kind: "sub",
			parentId: "Main",
			session: null,
			sessionFile: workerFile,
			status: "running",
		});
		registry.register({
			id: "Helper",
			displayName: "Helper",
			kind: "sub",
			parentId: "sess-beta",
			session: null,
			sessionFile: helperFile,
			status: "idle",
		});
		registry.register({
			id: "Advisor",
			displayName: "Advisor",
			kind: "advisor",
			parentId: "Main",
			session: null,
			sessionFile: path.join(temp.path(), "alpha", "Advisor.jsonl"),
			status: "idle",
		});
		main.lastActivity = 1_000;
		second.lastActivity = 5_000;

		const source = createHostAgentMeshSource(alphaDir);
		const state = source.snapshot();

		expect(source.project?.()).toBe(alphaDir);
		expect(state.roots?.map(root => root.id)).toEqual(["Main", "sess-beta"]);
		expect(state.roots?.[0]).toMatchObject({
			id: "Main",
			project: alphaDir,
			sessionFile: alphaFile,
			status: "running",
			title: "Alpha root",
			sessionId: "sess-alpha",
			lastActivityAt: 1_000,
			agents: [{ id: "Worker", status: "running", sessionFile: workerFile }],
		});
		expect(state.roots?.[1]).toMatchObject({
			id: "sess-beta",
			project: betaDir,
			sessionFile: betaFile,
			status: "idle",
			title: "Beta root",
			sessionId: "sess-beta",
			lastActivityAt: 5_000,
			agents: [{ id: "Helper", status: "idle", sessionFile: helperFile }],
		});
		// Legacy top-level fields mirror the primary root.
		expect(state.project).toBe(alphaDir);
		expect(state.sessionFile).toBe(alphaFile);
		expect(state.status).toBe("running");
		expect(state.title).toBe("Alpha root");
		expect(state.sessionId).toBe("sess-alpha");
		expect(state.agents).toEqual([{ id: "Worker", status: "running", sessionFile: workerFile }]);
	});

	it("keeps last known project/title/session id after a root's live session detaches", () => {
		const betaFile = path.join(temp.path(), "beta.jsonl");
		const registry = AgentRegistry.global();
		registry.registerRoot({
			displayName: "Alpha root",
			kind: "main",
			session: fakeHandle({ cwd: alphaDir, title: "Alpha root", sessionId: "sess-alpha" }),
			sessionFile: path.join(temp.path(), "alpha.jsonl"),
			status: "running",
			sessionId: "sess-alpha",
		});
		const betaOptions = { cwd: betaDir, title: "Beta root", sessionId: "sess-beta" };
		const beta = registry.registerRoot({
			displayName: "Beta root",
			kind: "main",
			session: fakeHandle(betaOptions),
			sessionFile: betaFile,
			status: "idle",
			sessionId: "sess-beta",
		});
		const source = createHostAgentMeshSource(alphaDir);
		expect(source.snapshot().roots?.find(root => root.id === "sess-beta")).toMatchObject({
			project: betaDir,
			title: "Beta root",
			sessionId: "sess-beta",
		});

		registry.detachSession(beta.id, beta);
		const detached = source.snapshot();
		expect(detached.roots?.find(root => root.id === "sess-beta")).toMatchObject({
			project: betaDir,
			title: "Beta root",
			sessionId: "sess-beta",
		});

		// A session that never had one falls back to the host's default project.
		registry.registerRoot({
			displayName: "No session",
			kind: "main",
			session: null,
			sessionFile: null,
			status: "parked",
			sessionId: "sess-none",
		});
		expect(source.snapshot().roots?.find(root => root.id === "sess-none")).toMatchObject({
			project: alphaDir,
			status: "parked",
		});
	});
});

describe("createSessionAgentMeshSource", () => {
	it("advertises a single Main root with its subagents and refreshes title without faking activity", () => {
		const sessionFile = path.join(temp.path(), "alpha.jsonl");
		const workerFile = path.join(temp.path(), "alpha", "Worker.jsonl");
		const registry = AgentRegistry.global();
		const main = registry.registerRoot({
			displayName: "Main",
			kind: "main",
			session: null,
			sessionFile,
			status: "running",
			sessionId: "sess-main",
		});
		registry.register({
			id: "Worker",
			displayName: "Worker",
			kind: "sub",
			parentId: "Main",
			session: null,
			sessionFile: workerFile,
			status: "idle",
		});
		main.lastActivity = 2_000;

		let title = "Standalone";
		const nameListeners = new Set<() => void>();
		const session = {
			sessionManager: {
				getCwd: () => alphaDir,
				getSessionId: () => "sess-main",
				getSessionFile: () => sessionFile,
				getArtifactsDir: () => null,
				getUsageStatistics: () => ({}) as never,
				getSessionName: () => title,
				onSessionNameChanged: (callback: () => void) => {
					nameListeners.add(callback);
					return () => nameListeners.delete(callback);
				},
			},
			registerSessionChangeCallback: () => () => {},
		} as unknown as AgentSession;
		const source = createSessionAgentMeshSource(alphaDir, session);
		const before = source.snapshot();
		expect(before.roots).toHaveLength(1);
		expect(before.roots?.[0]).toMatchObject({
			id: "Main",
			project: alphaDir,
			sessionFile,
			status: "running",
			title: "Standalone",
			sessionId: "sess-main",
			agents: [{ id: "Worker", status: "idle", sessionFile: workerFile }],
		});
		expect(before.roots?.[0]?.lastActivityAt).toBe(before.lastActivityAt);
		expect(before.lastActivityAt).toBeGreaterThanOrEqual(2_000);
		expect(before).toMatchObject({
			project: alphaDir,
			sessionFile,
			status: "running",
			title: "Standalone",
			sessionId: "sess-main",
			agents: [{ id: "Worker", status: "idle", sessionFile: workerFile }],
		});

		let notifications = 0;
		const unsubscribe = source.subscribe?.(() => {
			notifications += 1;
		});
		expect(unsubscribe).toBeFunction();
		title = "Renamed";
		for (const listener of nameListeners) listener();
		expect(notifications).toBe(1);
		const after = source.snapshot();
		expect(after.roots?.[0]?.title).toBe("Renamed");
		expect(after.title).toBe("Renamed");
		expect(after.roots?.[0]?.lastActivityAt).toBe(before.roots?.[0]?.lastActivityAt);
		expect(after.lastActivityAt).toBe(before.lastActivityAt);

		unsubscribe?.();
		title = "Ignored";
		for (const listener of nameListeners) listener();
		expect(notifications).toBe(1);
	});
});
