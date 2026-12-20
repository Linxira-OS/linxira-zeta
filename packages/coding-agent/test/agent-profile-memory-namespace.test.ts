/**
 * Contract: an IM/profile runtime's computed memory namespace reaches the
 * started session header and every memory lookup that keys off it.
 *
 * The profile resolver is pure; these tests pin the wiring from
 * `createAgentSession` / `startRpcSession` into `SessionHeader.memoryNamespace`
 * and the local + Mnemopi + window-learning scopes.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { getBundledModel } from "@linxiraos/pi-catalog/models";
import { resetMemoryForTests } from "@linxiraos/pi-mnemopi";
import { TempDir } from "@linxiraos/pi-utils";
import {
	type ImAgentProfileConfig,
	type ImAgentProfileRuntimeOptions,
	resolveImAgentProfileRuntime,
} from "../src/agent-profile";
import { ModelRegistry } from "@linxiraos/zeta/config/model-registry";
import { Settings } from "@linxiraos/zeta/config/settings";
import { localBackend } from "@linxiraos/zeta/memory-backend/local-backend";
import { cfgMemoryBackend } from "@linxiraos/zeta/memory-backend/settings";
import { WindowLearningQueue } from "@linxiraos/zeta/memory-backend/window-queue";
import { buildMemoryToolDeveloperInstructions, getMemoryRoot } from "@linxiraos/zeta/memories";
import { computeMnemopiBankScope } from "@linxiraos/zeta/mnemopi/config";
import { getMnemopiSessionState } from "@linxiraos/zeta/mnemopi/state";
import { createAgentSession } from "@linxiraos/zeta/sdk";
import { AgentStorage } from "@linxiraos/zeta/session/agent-storage";
import type { AgentSession } from "@linxiraos/zeta/session/agent-session";
import type { AuthStorage } from "@linxiraos/zeta/session/auth-storage";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";
import { type AgentSessionWrapper, sessions, startRpcSession } from "@linxiraos/zeta/server/web-gateway/agents";
import { createInMemoryAuthStorage } from "./helpers/agent-session-setup";

const PROFILE: ImAgentProfileConfig = {
	id: "companion",
	tools: { builtin: [], extensions: [], mcpServers: [] },
};

let tempDir: TempDir;
let cwd: string;
let agentDir: string;
let session: AgentSession | undefined;
let authStorage: AuthStorage | undefined;

beforeEach(async () => {
	tempDir = TempDir.createSync("@profile-memory-namespace-");
	cwd = path.join(tempDir.path(), "project");
	agentDir = path.join(tempDir.path(), "agent");
	await fs.mkdir(cwd, { recursive: true });
	await fs.mkdir(agentDir, { recursive: true });
});

afterEach(async () => {
	await session?.dispose();
	session = undefined;
	authStorage?.close();
	authStorage = undefined;
	AgentStorage.close();
	resetMemoryForTests();
	tempDir.removeSync();
});

function profileOptions(bindingId = "chat-42"): ImAgentProfileRuntimeOptions {
	return resolveImAgentProfileRuntime(PROFILE, {
		instanceId: "feishu-main",
		profileId: "companion",
		bindingId,
		agentDir,
		cwd,
	});
}

async function makeSession(options: ImAgentProfileRuntimeOptions, settings: Settings) {
	authStorage = createInMemoryAuthStorage();
	authStorage.keys.setRuntime("anthropic", "test-key");
	const modelRegistry = new ModelRegistry(authStorage, path.join(agentDir, "models.yml"), { settings });
	const model = getBundledModel("anthropic", "claude-sonnet-4-5");
	if (!model) throw new Error("Expected bundled anthropic/claude-sonnet-4-5 model");
	const sessionManager = SessionManager.create(cwd, path.join(tempDir.path(), "sessions"));
	const { session: created } = await createAgentSession({
		cwd,
		agentDir,
		sessionManager,
		settings,
		modelRegistry,
		authStorage,
		model,
		agentProfile: options,
		disableExtensionDiscovery: true,
		skills: [],
		contextFiles: [],
		promptTemplates: [],
		slashCommands: [],
		enableMCP: false,
		enableLsp: false,
		skipPythonPreflight: true,
		cacheWarming: "off",
	});
	return { session: created, sessionManager };
}

describe("agent profile memory namespace propagation", () => {
	it("pins the resolved namespace on the header, persists it, and local memory reads it", async () => {
		const settings = Settings.isolated({
			"compaction.enabled": false,
			"memory.backend": "local",
			"memory.extractionMode": "manual",
		});
		const profile = profileOptions();
		const expected = "im:feishu-main:companion:chat-42";
		expect(profile.memoryNamespace).toBe(expected);
		const created = await makeSession(profile, settings);
		session = created.session;

		expect(created.sessionManager.getMemoryNamespace()).toBe(expected);
		expect(created.sessionManager.getHeader()?.memoryNamespace).toBe(expected);

		await created.sessionManager.ensureOnDisk();
		const file = created.sessionManager.getSessionFile();
		if (!file) throw new Error("Expected a persisted session file");
		const raw = await Bun.file(file).text();
		const headerLine = raw
			.split("\n")
			.map(line => line.trim())
			.find(line => line.startsWith('{"type":"session"'));
		if (!headerLine) throw new Error("Expected a session header line");
		expect(JSON.parse(headerLine).memoryNamespace).toBe(expected);
		expect(JSON.parse(headerLine).memoryScopes).toEqual(profile.memoryScopes);

		// Local backend writes the lesson under the namespaced root; the session
		// context lookup reads that same root, not the project root.
		const saved = await localBackend.save!({ agentDir, cwd, session }, { content: "NAMESPACED-LESSON" });
		expect(saved.stored).toBe(1);
		const namespacedRoot = getMemoryRoot(agentDir, cwd, expected);
		const projectRoot = getMemoryRoot(agentDir, cwd);
		expect(namespacedRoot).not.toBe(projectRoot);
		expect(await Bun.file(path.join(namespacedRoot, "learned.md")).text()).toContain("NAMESPACED-LESSON");
		expect(await Bun.file(path.join(projectRoot, "learned.md")).exists()).toBe(false);

		const instructions = await buildMemoryToolDeveloperInstructions(agentDir, cwd, settings, session);
		expect(instructions).toContain("NAMESPACED-LESSON");

		// Window-learning journals key off the same resolved namespace.
		const sessionId = session.sessionId;
		if (!sessionId) throw new Error("Expected a session id");
		const digest = (value: string) => createHash("sha256").update(value).digest("hex");
		const queue = new WindowLearningQueue(agentDir, session.sessionManager.getMemoryNamespace()!, sessionId);
		expect(queue.file).toBe(
			path.join(agentDir, "memories", "window-learning", digest(expected), `${digest(sessionId)}.json`),
		);
	});

	it("opens a persisted profile session with the same namespace", async () => {
		const settings = Settings.isolated({ "compaction.enabled": false, "memory.backend": "off" });
		const profile = profileOptions("persisted-chat");
		const expected = profile.memoryNamespace;
		const created = await makeSession(profile, settings);
		session = created.session;
		await created.sessionManager.ensureOnDisk();
		const file = created.sessionManager.getSessionFile();
		if (!file) throw new Error("Expected a persisted session file");
		await session.dispose();
		session = undefined;

		const reopened = await SessionManager.open(file);
		expect(reopened.getMemoryNamespace()).toBe(expected);
		expect(reopened.getHeader()?.memoryNamespace).toBe(expected);
		expect(reopened.getMemoryScopes()).toEqual(profile.memoryScopes);
		await reopened.newSession();
		expect(reopened.getMemoryNamespace()).toBe(expected);
		expect(reopened.getMemoryScopes()).toEqual(profile.memoryScopes);
		await reopened.close();
	});

	it("passes the namespace into Mnemopi bank resolution", async () => {
		const settings = Settings.isolated({
			"compaction.enabled": false,
			"memory.backend": "off",
			"mnemopi.noEmbeddings": true,
			"mnemopi.llmMode": "none",
			"mnemopi.autoRetain": false,
			"mnemopi.scoping": "per-project",
		});
		const profile = profileOptions("mnemopi-chat");
		const expectedNamespace = profile.memoryNamespace;
		const created = await makeSession(profile, settings);
		session = created.session;
		cfgMemoryBackend.override(settings, "mnemopi");
		await session.applyMemoryBackend();

		const state = getMnemopiSessionState(session);
		if (!state) throw new Error("Expected Mnemopi session state");
		const expectedScope = computeMnemopiBankScope(undefined, cwd, "per-project", expectedNamespace);
		const personaScope = computeMnemopiBankScope(undefined, cwd, "per-project", "im-persona:feishu-main:companion");
		// The legacy per-binding namespace remains the conversation write target
		// (migration continuity), while recall reads persona first, then conversation.
		expect(state.config.retainBank).toBe(expectedScope.retainBank);
		expect(state.config.recallBanks).toEqual([personaScope.retainBank, expectedScope.retainBank]);
		expect(state.config.personaBank).toBe(personaScope.retainBank);
		expect(state.config.globalBank).toBe(expectedScope.globalBank);
	});

	it("propagates the profile namespace through startRpcSession", async () => {
		const originalAgentDir = process.env.ZETA_CODING_AGENT_DIR;
		const originalKey = process.env.ANTHROPIC_API_KEY;
		process.env.ZETA_CODING_AGENT_DIR = agentDir;
		process.env.ANTHROPIC_API_KEY = "test-key";
		const profile = profileOptions("rpc-chat");
		const expected = profile.memoryNamespace;
		const sessionFile = path.join(tempDir.path(), "rpc-bot.jsonl");
		let started: { session: AgentSessionWrapper; realSessionId: string } | undefined;
		try {
			started = await startRpcSession(
				"__profile-memory-namespace-rpc__",
				sessionFile,
				cwd,
				undefined,
				undefined,
				"cli",
				{ kind: "im", botSessionId: "rpc-chat" },
				profile,
			);
			const inner = started.session.getSession();
			expect(inner.sessionManager.getMemoryNamespace()).toBe(expected);
			expect(inner.sessionManager.getHeader()?.memoryNamespace).toBe(expected);
			expect(await Bun.file(sessionFile).text()).toContain(`"memoryNamespace":"${expected}"`);
		} finally {
			if (started) {
				started.session.destroy();
				await started.session
					.getSession()
					.dispose()
					.catch(() => {});
				sessions.delete(started.realSessionId);
			}
			if (originalAgentDir === undefined) delete process.env.ZETA_CODING_AGENT_DIR;
			else process.env.ZETA_CODING_AGENT_DIR = originalAgentDir;
			if (originalKey === undefined) delete process.env.ANTHROPIC_API_KEY;
			else process.env.ANTHROPIC_API_KEY = originalKey;
			AgentStorage.close();
		}
	});
});
