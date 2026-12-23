import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { TempDir } from "@linxiraos/pi-utils";
import type { ImAgentProfileConfig } from "../src/agent-profile";
import { resolveImAgentProfileRuntime, resolveImMemoryScopes } from "../src/agent-profile";
import { computeBankScopesForBinding } from "../src/hindsight/bank";
import type { HindsightConfig } from "../src/hindsight/config";
import { loadMnemopiConfig } from "../src/mnemopi/config";
import { computeMnemopiBankScopeForBinding } from "../src/mnemopi/config";
import { localBackend } from "../src/memory-backend/local-backend";
import { startWindowLearning } from "../src/memory-backend/window-learning";
import {
	assertValidMemoryScopeBinding,
	hasPersonaScope,
	legacyMemoryScopeBinding,
	memoryScopeBindingForOperation,
	memoryScopeBindingFromImScopes,
	memoryScopeRefEquals,
	memoryScopeStorageKey,
	memoryScopeStorageKeys,
	resolveWriteScope,
	sessionMemoryScopeBinding,
} from "../src/memory-backend/scopes";
import { Settings } from "../src/config/settings";
import { buildMemoryToolDeveloperInstructions, getMemoryRoot } from "../src/memories";
import { resolveTasteScopes, resolveTasteWriteScope } from "../src/taste/scope";

const PROFILE: ImAgentProfileConfig = {
	id: "companion",
	tools: { builtin: [], extensions: [], mcpServers: [] },
};

function makeScopes(overrides: Partial<Parameters<typeof resolveImMemoryScopes>[0]> = {}) {
	return resolveImMemoryScopes({
		instanceId: "feishu-main",
		profileId: "companion",
		conversationId: "conv-1",
		kind: "group",
		...overrides,
	});
}

describe("IM scope resolution with router context", () => {
	test("a group entrance resolves a non-private conversation; a DM resolves its private scope", () => {
		const group = resolveImAgentProfileRuntime(PROFILE, {
			instanceId: "feishu-main",
			profileId: "companion",
			bindingId: "conv-1",
			agentDir: "/tmp/agent",
			cwd: "/tmp/work",
			chatType: "group",
		});
		const dm = resolveImAgentProfileRuntime(PROFILE, {
			instanceId: "feishu-main",
			profileId: "companion",
			bindingId: "conv-1",
			agentDir: "/tmp/agent",
			cwd: "/tmp/work",
			chatType: "dm",
		});

		expect(group.memoryScopes.conversation.kind).toBe("conversation");
		expect(group.memoryScopes.conversation.key).toBe("im-conversation:feishu-main:companion:conv-1");
		expect(dm.memoryScopes.conversation.kind).toBe("private-dm");
		expect(dm.memoryScopes.conversation.key).toBe("im-dm:feishu-main:companion:conv-1");
		expect(dm.memoryScopes.persona).toEqual(group.memoryScopes.persona);
	});

	test("thread context qualifies a group conversation and is dropped from a DM", () => {
		const thread = resolveImAgentProfileRuntime(PROFILE, {
			instanceId: "feishu-main",
			profileId: "companion",
			bindingId: "conv-1",
			agentDir: "/tmp/agent",
			cwd: "/tmp/work",
			chatType: "thread",
			threadId: "t-2",
		});
		expect(thread.memoryScopes.conversation.key).toBe("im-conversation:feishu-main:companion:conv-1:thread:t-2");
		const dm = resolveImAgentProfileRuntime(PROFILE, {
			instanceId: "feishu-main",
			profileId: "companion",
			bindingId: "conv-1",
			agentDir: "/tmp/agent",
			cwd: "/tmp/work",
			chatType: "dm",
			threadId: "ignored",
		});
		expect(dm.memoryScopes.conversation.key).toBe("im-dm:feishu-main:companion:conv-1");
	});

	test("an unclassified entrance stays non-private", () => {
		const runtime = resolveImAgentProfileRuntime(PROFILE, {
			instanceId: "feishu-main",
			profileId: "companion",
			bindingId: "conv-1",
			agentDir: "/tmp/agent",
			cwd: "/tmp/work",
		});
		expect(runtime.memoryScopes.conversation.kind).toBe("conversation");
		expect(runtime.memoryScopes.conversation.key.startsWith("im-dm:")).toBe(false);
	});
});

describe("dual-scope binding and privacy", () => {
	test("reads persona then conversation, writes conversation, promotes persona", () => {
		const binding = memoryScopeBindingFromImScopes(makeScopes(), "im:feishu-main:companion:conv-1");

		expect(binding.scoped).toBe(true);
		expect(binding.read.map(scope => scope.kind)).toEqual(["persona", "conversation"]);
		expect(memoryScopeRefEquals(binding.read[0], binding.promotion)).toBe(true);
		expect(memoryScopeRefEquals(binding.write, binding.read[1])).toBe(true);
		expect(hasPersonaScope(binding)).toBe(true);
		const promotion = binding.promotion!;
		expect(resolveWriteScope(binding)).toEqual(binding.write);
		expect(resolveWriteScope(binding, promotion)).toEqual(promotion);
		expect(() => resolveWriteScope(binding, { kind: "conversation", key: "im-conversation:other" })).toThrow();
	});

	test("a group read set never contains a private DM scope; mixed sets are rejected", () => {
		const group = memoryScopeBindingFromImScopes(makeScopes({ kind: "group" }));
		const dm = memoryScopeBindingFromImScopes(makeScopes({ kind: "dm" }));

		expect(group.read.some(scope => scope.kind === "private-dm")).toBe(false);
		expect(group.read[1]!.key.startsWith("im-dm:")).toBe(false);
		expect(dm.read[1]!.kind).toBe("private-dm");
		expect(group.read[1]!.key).not.toBe(dm.read[1]!.key);

		expect(() =>
			assertValidMemoryScopeBinding({
				scoped: true,
				read: [group.read[0]!, { kind: "conversation", key: dm.read[1]!.key }],
				write: { kind: "conversation", key: dm.read[1]!.key },
				promotion: group.read[0]!,
			}),
		).toThrow();
		expect(() =>
			assertValidMemoryScopeBinding({
				scoped: true,
				read: [group.read[0]!, dm.read[1]!],
				write: { kind: "conversation", key: group.read[1]!.key },
				promotion: group.read[0]!,
			}),
		).toThrow();
	});

	test("scope keys map to storage: persona key, conversation keeps the legacy namespace alias", () => {
		const legacyNamespace = "im:feishu-main:companion:conv-1";
		const binding = memoryScopeBindingFromImScopes(makeScopes(), legacyNamespace);

		expect(memoryScopeStorageKey(binding, binding.promotion!)).toBe("im-persona:feishu-main:companion");
		// Migration continuity: existing per-binding data is the conversation scope.
		expect(memoryScopeStorageKey(binding, binding.write)).toBe(legacyNamespace);
		expect(memoryScopeStorageKeys(binding, binding.read)).toEqual([
			"im-persona:feishu-main:companion",
			legacyNamespace,
		]);

		const fresh = memoryScopeBindingFromImScopes(makeScopes());
		expect(memoryScopeStorageKey(fresh, fresh.write)).toBe("im-conversation:feishu-main:companion:conv-1");
	});

	test("a legacy single-namespace session stays one scope", () => {
		const legacy = sessionMemoryScopeBinding({
			sessionManager: {
				getMemoryNamespace: () => "companion-main@chat-42",
				getMemoryScopes: () => undefined,
			},
		});
		expect(legacy.scoped).toBe(false);
		expect(legacy.read).toHaveLength(1);
		expect(legacy.read[0]).toEqual({ kind: "namespace", key: "companion-main@chat-42" });
		expect(legacy.write).toBe(legacy.read[0]);
		expect(hasPersonaScope(legacy)).toBe(false);

		const project = legacyMemoryScopeBinding();
		expect(memoryScopeStorageKey(project, project.write)).toBeUndefined();

		const operation = memoryScopeBindingForOperation({
			session: { sessionManager: { getMemoryNamespace: () => undefined, getMemoryScopes: () => makeScopes() } },
		});
		expect(operation.scoped).toBe(true);
		expect(operation.legacyNamespace).toBeUndefined();
	});
});

describe("backend scope acceptance", () => {
	let tempDir: TempDir;
	let agentDir: string;
	let cwd: string;

	beforeEach(async () => {
		tempDir = TempDir.createSync("@memory-scopes-binding-");
		agentDir = path.join(tempDir.path(), "agent");
		cwd = path.join(tempDir.path(), "project");
		await fs.mkdir(agentDir, { recursive: true });
		await fs.mkdir(cwd, { recursive: true });
	});

	afterEach(() => {
		tempDir.removeSync();
	});

	test("legacy single-namespace session keeps writing its existing namespace root", async () => {
		const namespace = "companion-main@chat-42";
		const session = {
			sessionManager: {
				getMemoryNamespace: () => namespace,
				getMemoryScopes: () => undefined,
			},
		} as never;
		const saved = await localBackend.save!({ agentDir, cwd, session }, { content: "LEGACY-LESSON" });
		expect(saved.stored).toBe(1);
		const legacyRoot = getMemoryRoot(agentDir, cwd, namespace);
		expect(await Bun.file(path.join(legacyRoot, "learned.md")).text()).toContain("LEGACY-LESSON");
		const conversationScopeRoot = getMemoryRoot(agentDir, cwd, "im-conversation:feishu-main:companion:conv-1");
		expect(await Bun.file(path.join(conversationScopeRoot, "learned.md")).exists()).toBe(false);
	});

	test("window learning journals under the conversation write target, not persona", async () => {
		const binding = memoryScopeBindingFromImScopes(makeScopes(), "im:feishu-main:companion:conv-1");
		const session = {
			sessionId: "win-session",
			isDisposed: false,
			getAgentId: () => "agent",
			sessionManager: {
				getCwd: () => cwd,
				getEntries: () => [],
				getBranch: () => [],
				getMemoryNamespace: () => binding.legacyNamespace,
				getMemoryScopes: () => makeScopes(),
			},
			onCompactionCommit: () => () => {},
			subscribe: () => () => {},
		} as never;
		const settings = Settings.isolated({ "memory.backend": "local", "memory.extractionMode": "window" });
		const handle = await startWindowLearning({
			session,
			settings,
			modelRegistry: {} as never,
			agentDir,
			memoryScopes: binding,
			taskDepth: 0,
		});
		await handle.stop();
		const digest = (value: string) => createHash("sha256").update(value).digest("hex");
		const journal = path.join(
			agentDir,
			"memories",
			"window-learning",
			digest(binding.legacyNamespace!),
			`${digest("win-session")}.json`,
		);
		expect(await Bun.file(journal).exists()).toBe(true);
		const personaJournal = path.join(
			agentDir,
			"memories",
			"window-learning",
			digest("im-persona:feishu-main:companion"),
			`${digest("win-session")}.json`,
		);
		expect(await Bun.file(personaJournal).exists()).toBe(false);
	});

	test("local backend writes the conversation scope and reads persona then conversation", async () => {
		const binding = memoryScopeBindingFromImScopes(makeScopes());
		const session = {
			sessionManager: {
				getSessionFile: () => null,
				getMemoryNamespace: () => undefined,
				getMemoryScopes: () => makeScopes(),
			},
		} as never;
		const settings = Settings.isolated({ "memory.backend": "local", "memory.extractionMode": "manual" });

		const saved = await localBackend.save!(
			{ agentDir, cwd, session, memoryScopes: binding, writeTarget: binding.write },
			{ content: "CONVERSATION-LESSON" },
		);
		expect(saved.stored).toBe(1);

		const personaRoot = getMemoryRoot(agentDir, cwd, "im-persona:feishu-main:companion");
		const conversationRoot = getMemoryRoot(agentDir, cwd, "im-conversation:feishu-main:companion:conv-1");
		expect(await Bun.file(path.join(personaRoot, "learned.md")).exists()).toBe(false);
		expect(await Bun.file(path.join(conversationRoot, "learned.md")).text()).toContain("CONVERSATION-LESSON");

		await fs.mkdir(personaRoot, { recursive: true });
		await Bun.write(path.join(personaRoot, "learned.md"), "- PERSONA-LESSON\n");
		const instructions = await buildMemoryToolDeveloperInstructions(agentDir, cwd, settings, session);
		expect(instructions).toContain("PERSONA-LESSON");
		expect(instructions).toContain("CONVERSATION-LESSON");
		expect(instructions!.indexOf("PERSONA-LESSON")).toBeLessThan(instructions!.indexOf("CONVERSATION-LESSON"));
	});

	test("Mnemopi and Hindsight resolve persona then conversation read banks with conversation retain", () => {
		const legacyNamespace = "im:feishu-main:companion:conv-1";
		const binding = memoryScopeBindingFromImScopes(makeScopes(), legacyNamespace);
		const expectedPersona = computeMnemopiBankScopeForBinding(undefined, cwd, "per-project", {
			...legacyMemoryScopeBinding("im-persona:feishu-main:companion"),
			scoped: false,
		});
		const mnemopi = computeMnemopiBankScopeForBinding(undefined, cwd, "per-project", binding);
		expect(mnemopi.retainBank).not.toBe(mnemopi.personaBank);
		expect(mnemopi.recallBanks).toEqual([mnemopi.personaBank!, mnemopi.retainBank]);
		expect(mnemopi.personaBank).toBe(expectedPersona.bank);
		const loaded = loadMnemopiConfig(
			Settings.isolated({ "mnemopi.scoping": "per-project" }),
			agentDir,
			legacyNamespace,
			binding,
		);
		expect(loaded.recallBanks).toEqual([mnemopi.personaBank!, mnemopi.retainBank]);
		expect(loaded.retainBank).toBe(mnemopi.retainBank);

		const config: HindsightConfig = {
			hindsightApiUrl: "http://localhost:8888",
			scoping: "per-project",
		} as HindsightConfig;
		const banks = computeBankScopesForBinding(config, cwd, binding);
		expect(banks.recallBankIds).toHaveLength(2);
		expect(banks.retain.bankId).toBe(banks.recallBankIds[1]);
		expect(banks.personaBankId).toBe(banks.recallBankIds[0]);
		expect(banks.recall[0]!.bankId).not.toBe(banks.recall[1]!.bankId);
		const dmBanks = computeBankScopesForBinding(
			config,
			cwd,
			memoryScopeBindingFromImScopes(makeScopes({ kind: "dm" }), "im:feishu-main:companion:dm-1"),
		);
		expect(banks.recallBankIds).not.toEqual(dmBanks.recallBankIds);
	});

	test("a group turn never reads a DM: neither its scope nor its stored data", async () => {
		const settings = Settings.isolated({ "memory.backend": "local", "memory.extractionMode": "manual" });
		const dm = memoryScopeBindingFromImScopes(makeScopes({ kind: "dm" }));
		const group = memoryScopeBindingFromImScopes(makeScopes({ kind: "group" }));
		const dmKey = memoryScopeStorageKey(dm, dm.write)!;
		expect(dmKey.startsWith("im-dm:")).toBe(true);

		// The DM's own turn writes its private conversation scope.
		const dmSession = {
			sessionManager: {
				getSessionFile: () => null,
				getMemoryNamespace: () => undefined,
				getMemoryScopes: () => makeScopes({ kind: "dm" }),
			},
		} as never;
		const saved = await localBackend.save!(
			{ agentDir, cwd, session: dmSession, memoryScopes: dm, writeTarget: dm.write },
			{ content: "DM-ONLY-PRIVATE-FACT" },
		);
		expect(saved.stored).toBe(1);
		expect(await Bun.file(path.join(getMemoryRoot(agentDir, cwd, dmKey), "learned.md")).text()).toContain(
			"DM-ONLY-PRIVATE-FACT",
		);

		// A group turn in the same instance/profile shares the persona scope but
		// must not see that DM scope at all: not in its read set, not in its prompt.
		const groupSession = {
			sessionManager: {
				getSessionFile: () => null,
				getMemoryNamespace: () => undefined,
				getMemoryScopes: () => makeScopes({ kind: "group" }),
			},
		} as never;
		const groupKeys = memoryScopeStorageKeys(group, group.read);
		expect(groupKeys).not.toContain(dmKey);
		expect(groupKeys.every(key => !key?.startsWith("im-dm:"))).toBe(true);

		const personaRoot = getMemoryRoot(agentDir, cwd, "im-persona:feishu-main:companion");
		await fs.mkdir(personaRoot, { recursive: true });
		await Bun.write(path.join(personaRoot, "learned.md"), "- SHARED-PERSONA-FACT\n");
		const groupInstructions = await buildMemoryToolDeveloperInstructions(agentDir, cwd, settings, groupSession);
		expect(groupInstructions).toContain("SHARED-PERSONA-FACT");
		expect(groupInstructions).not.toContain("DM-ONLY-PRIVATE-FACT");

		// The DM turn reads persona then its own private scope, never a group's.
		const dmInstructions = await buildMemoryToolDeveloperInstructions(agentDir, cwd, settings, dmSession);
		expect(dmInstructions).toContain("DM-ONLY-PRIVATE-FACT");
		expect(dmInstructions!.indexOf("SHARED-PERSONA-FACT")).toBeLessThan(
			dmInstructions!.indexOf("DM-ONLY-PRIVATE-FACT"),
		);
	});

	test("a conversation id cannot forge a thread qualifier into another scope key", () => {
		const crafted = makeScopes({ conversationId: "conv-1:thread:t-2", kind: "group" });
		const realThread = makeScopes({ conversationId: "conv-1", kind: "group", threadId: "t-2" });
		expect(crafted.conversation.key).not.toBe(realThread.conversation.key);
		expect(crafted.conversation.key).toBe("im-conversation:feishu-main:companion:conv-1~3Athread~3At-2");
		expect(realThread.conversation.key).toBe("im-conversation:feishu-main:companion:conv-1:thread:t-2");
	});

	test("taste reads persona then conversation and writes conversation", () => {
		const binding = memoryScopeBindingFromImScopes(makeScopes());
		const settings = Settings.isolated({ "memory.backend": "local", "taste.scoping": "per-project" });
		const ctx = { cwd, memoryScopes: binding };
		const scopes = resolveTasteScopes(ctx, settings);
		expect(scopes[0]!.domain).toBe("agents");
		expect(scopes[1]!.domain).toBe("agents");
		expect(scopes[0]!.segments[1]).not.toBe(scopes[1]!.segments[1]);
		expect(scopes[2]).toEqual({ domain: "projects", segments: scopes[2]!.segments });
		const write = resolveTasteWriteScope(ctx, settings);
		expect(write).toEqual(scopes[1]);
		expect(write).not.toEqual(scopes[0]);
	});
});
