import * as fs from "node:fs/promises";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { TempDir } from "@linxiraos/pi-utils";
import { resolveImMemoryScopes } from "../src/agent-profile";
import { Settings } from "../src/config/settings";
import { hindsightBackend } from "../src/hindsight/backend";
import { loadHindsightConfig } from "../src/hindsight/config";
import { HindsightSessionState } from "../src/hindsight/state";
import { localBackend } from "../src/memory-backend/local-backend";
import { mnemopiBackend } from "../src/mnemopi/backend";
import { loadMnemopiConfig } from "../src/mnemopi/config";
import { loadMnemopi, loadMnemopiCore, MnemopiSessionState, setMnemopiSessionState } from "../src/mnemopi/state";
import type { AgentSession } from "../src/session/agent-session";
import {
	promoteMemoryToPersona,
	readPersonaPromotionRecords,
	validatePersonaFact,
} from "../src/memory-backend/promotion";
import { memoryScopeBindingFromImScopes } from "../src/memory-backend/scopes";
import { getMemoryRoot } from "../src/memories";

const IM_SCOPES = resolveImMemoryScopes({
	instanceId: "feishu-main",
	profileId: "companion",
	conversationId: "conv-1",
	kind: "group",
});

describe("validatePersonaFact", () => {
	test("accepts a distilled single-line fact", () => {
		expect(validatePersonaFact("  Prefers concise Chinese replies.  ")).toEqual({
			ok: true,
			fact: "Prefers concise Chinese replies.",
		});
	});

	test("rejects empty, secret, multiline, and raw conversation details", () => {
		expect(validatePersonaFact("  ")).toEqual({ ok: false, reason: "empty" });
		expect(validatePersonaFact("My API key is ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaa")).toEqual({
			ok: false,
			reason: "secret",
		});
		expect(validatePersonaFact("password: hunter2")).toEqual({ ok: false, reason: "secret" });
		expect(validatePersonaFact("line one\nline two").ok).toBe(false);
		expect(validatePersonaFact("user: hello assistant: hi").ok).toBe(false);
		expect(validatePersonaFact("<attachment path=/tmp/x>").ok).toBe(false);
		expect(validatePersonaFact("data:image/png;base64,AAAA").ok).toBe(false);
		expect(validatePersonaFact("chatId=abc123").ok).toBe(false);
	});
});

describe("explicit persona promotion", () => {
	let tempDir: TempDir;
	let agentDir: string;
	let cwd: string;
	let settings: Settings;
	let personaRoot: string;
	let conversationRoot: string;

	beforeEach(async () => {
		tempDir = TempDir.createSync("@memory-promotion-");
		agentDir = path.join(tempDir.path(), "agent");
		cwd = path.join(tempDir.path(), "project");
		await fs.mkdir(agentDir, { recursive: true });
		await fs.mkdir(cwd, { recursive: true });
		settings = Settings.isolated({ "memory.backend": "local", "memory.extractionMode": "manual" });
		personaRoot = getMemoryRoot(agentDir, cwd, "im-persona:feishu-main:companion");
		conversationRoot = getMemoryRoot(agentDir, cwd, "im-conversation:feishu-main:companion:conv-1");
	});

	afterEach(() => {
		tempDir.removeSync();
	});

	test("ordinary saves write the conversation scope and never persona", async () => {
		const binding = memoryScopeBindingFromImScopes(IM_SCOPES);
		const saved = await localBackend.save!(
			{ agentDir, cwd, memoryScopes: binding, writeTarget: binding.write },
			{ content: "ordinary conversation lesson" },
		);
		expect(saved.stored).toBe(1);
		expect(await Bun.file(path.join(conversationRoot, "learned.md")).text()).toContain(
			"ordinary conversation lesson",
		);
		expect(await Bun.file(path.join(personaRoot, "learned.md")).exists()).toBe(false);
	});

	test("requires explicit review confirmation and reviewer identity", async () => {
		const binding = memoryScopeBindingFromImScopes(IM_SCOPES);
		const unreviewed = await promoteMemoryToPersona({
			agentDir,
			cwd,
			settings,
			memoryScopes: binding,
			input: { fact: "Likes tea", reviewed: false as never, reviewer: "user" },
		});
		expect(unreviewed).toEqual({ promoted: false, reason: "review-required" });
		const anonymous = await promoteMemoryToPersona({
			agentDir,
			cwd,
			settings,
			memoryScopes: binding,
			input: { fact: "Likes tea", reviewed: true, reviewer: "  " },
		});
		expect(anonymous).toEqual({ promoted: false, reason: "reviewer-required" });
		expect(await Bun.file(path.join(personaRoot, "learned.md")).exists()).toBe(false);
	});

	test("rejects secrets and conversation-only details without writing persona", async () => {
		const binding = memoryScopeBindingFromImScopes(IM_SCOPES);
		for (const fact of ["token: sk-abcdefghijklmnop", "user: raw message", "<attachment />"]) {
			const result = await promoteMemoryToPersona({
				agentDir,
				cwd,
				settings,
				memoryScopes: binding,
				input: { fact, reviewed: true, reviewer: "user" },
			});
			expect(result.promoted).toBe(false);
		}
		expect(await Bun.file(path.join(personaRoot, "learned.md")).exists()).toBe(false);
		expect(await readPersonaPromotionRecords(agentDir, "im-persona:feishu-main:companion")).toEqual([]);
	});

	test("writes the persona scope and leaves a review audit record", async () => {
		const binding = memoryScopeBindingFromImScopes(IM_SCOPES);
		const result = await promoteMemoryToPersona({
			agentDir,
			cwd,
			settings,
			memoryScopes: binding,
			input: {
				fact: "Prefers concise Chinese replies.",
				reviewed: true,
				reviewer: "owner",
				note: "reviewed in /memory promote",
			},
			now: new Date("2026-12-19T12:00:00.000Z"),
		});
		expect(result.promoted).toBe(true);
		expect(await Bun.file(path.join(personaRoot, "learned.md")).text()).toContain("Prefers concise Chinese replies.");
		expect(await Bun.file(path.join(conversationRoot, "learned.md")).exists()).toBe(false);
		const records = await readPersonaPromotionRecords(agentDir, "im-persona:feishu-main:companion");
		expect(records).toHaveLength(1);
		expect(records[0]).toMatchObject({
			fact: "Prefers concise Chinese replies.",
			fromScope: "im-conversation:feishu-main:companion:conv-1",
			reviewer: "owner",
			at: "2026-12-19T12:00:00.000Z",
		});
	});

	test("a legacy single-namespace session has no persona scope to promote into", async () => {
		const result = await promoteMemoryToPersona({
			agentDir,
			cwd,
			settings,
			memoryScopes: {
				scoped: false,
				read: [{ kind: "namespace", key: "im:feishu-main:companion:conv-1" }],
				write: { kind: "namespace", key: "im:feishu-main:companion:conv-1" },
				legacyNamespace: "im:feishu-main:companion:conv-1",
			},
			input: { fact: "Likes tea", reviewed: true, reviewer: "user" },
		});
		expect(result).toEqual({ promoted: false, reason: "no-persona-scope" });
	});
});

describe("Hindsight dual-bank read set and explicit write target", () => {
	test("recalls persona then conversation banks and retains to the requested bank", async () => {
		const settings = Settings.isolated({
			"hindsight.apiUrl": "http://localhost:8888",
			"hindsight.scoping": "per-project",
		});
		const config = loadHindsightConfig(settings);
		const recallBanks: string[] = [];
		const retainCalls: Array<{ bankId: string; content: string }> = [];
		const client = {
			recall: async (bankId: string) => {
				recallBanks.push(bankId);
				return { results: [{ text: `memory from ${bankId}` }] };
			},
			retain: async (bankId: string, content: string) => {
				retainCalls.push({ bankId, content });
				return {};
			},
			createBank: async () => ({}),
		};
		const holder: { state?: HindsightSessionState } = {};
		const session = {
			settings,
			sessionManager: {
				getEntries: () => [],
				getHeader: () => undefined,
				getCwd: () => "/tmp/project",
				getSessionId: () => "s1",
				getSessionFile: () => null,
			},
			emitNotice: () => {},
			getHindsightSessionState: () => holder.state,
		} as never;
		const state = new HindsightSessionState({
			sessionId: "s1",
			client: client as never,
			bankId: "conversation-bank",
			recallBankIds: ["persona-bank", "conversation-bank"],
			personaBankId: "persona-bank",
			config,
			session,
			banksSet: new Set(),
		});
		holder.state = state;

		const recalled = await state.recallForContext("what do I prefer?");
		expect(recallBanks).toEqual(["persona-bank", "conversation-bank"]);
		expect(recalled.context).toContain("memory from persona-bank");
		expect(recalled.context).toContain("memory from conversation-bank");
		expect(recalled.context!.indexOf("persona-bank")).toBeLessThan(recalled.context!.indexOf("conversation-bank"));

		await state.retainFact("Prefers tea", { bankId: "persona-bank", source: "memory-promotion" });
		expect(retainCalls).toEqual([{ bankId: "persona-bank", content: "Prefers tea" }]);

		const binding = memoryScopeBindingFromImScopes(IM_SCOPES);
		const ordinary = await hindsightBackend.save!(
			{ agentDir: "/tmp/agent", cwd: "/tmp/project", session, memoryScopes: binding },
			{ content: "Conversation fact" },
		);
		expect(ordinary.stored).toBe(1);
		expect(retainCalls.at(-1)).toEqual({ bankId: "conversation-bank", content: "Conversation fact" });
		const promoted = await hindsightBackend.save!(
			{
				agentDir: "/tmp/agent",
				cwd: "/tmp/project",
				session,
				memoryScopes: binding,
				writeTarget: binding.promotion,
			},
			{ content: "Persona fact" },
		);
		expect(promoted.stored).toBe(1);
		expect(retainCalls.at(-1)).toEqual({ bankId: "persona-bank", content: "Persona fact" });
	});
});

describe("Mnemopi dual-bank read set and explicit write target", () => {
	test("ordinary saves and promotion land in different banks, and recall reads persona first", async () => {
		await Promise.all([loadMnemopi(), loadMnemopiCore()]);
		const dbDir = TempDir.createSync("@memory-promotion-mnemopi-");
		try {
			const settings = Settings.isolated({
				"memory.backend": "mnemopi",
				"mnemopi.noEmbeddings": true,
				"mnemopi.llmMode": "none",
				"mnemopi.autoRetain": false,
				"mnemopi.scoping": "per-project",
			});
			const sessionCwd = "/tmp/project";
			const binding = memoryScopeBindingFromImScopes(IM_SCOPES, "im:feishu-main:companion:conv-1");
			const config = loadMnemopiConfig(settings, dbDir.path(), binding.legacyNamespace, binding);
			const personaBank = config.personaBank;
			const conversationBank = config.retainBank;
			if (!personaBank || !conversationBank) {
				throw new Error("Expected the dual-scope contract to resolve a persona and conversation bank");
			}
			expect(config.recallBanks).toHaveLength(2);
			expect(conversationBank).not.toBe(personaBank);
			expect(config.recallBanks).toEqual([personaBank, conversationBank]);

			const session = {
				sessionId: "mnemopi-promotion",
				sessionManager: {
					getEntries: () => [],
					getCwd: () => sessionCwd,
					getArtifactsDir: () => null,
					getSessionId: () => "mnemopi-promotion",
					getMemoryNamespace: () => binding.legacyNamespace,
					getMemoryScopes: () => IM_SCOPES,
				},
				emitNotice: () => {},
				getHindsightSessionState: () => undefined,
				settings,
			} as unknown as AgentSession;
			const state: MnemopiSessionState = new MnemopiSessionState({
				sessionId: "mnemopi-promotion",
				config,
				session,
			});
			setMnemopiSessionState(session, state);
			try {
				const ordinary = await mnemopiBackend.save!(
					{ agentDir: dbDir.path(), cwd: sessionCwd, session, memoryScopes: binding },
					{ content: "Conversation-scope fact" },
				);
				expect(ordinary.stored).toBe(1);
				const ordinaryBank = state.getScopedMemory(ordinary.ids![0]!)!.bank;
				expect(ordinaryBank).toBe(conversationBank);

				const promoted = await mnemopiBackend.save!(
					{
						agentDir: dbDir.path(),
						cwd: sessionCwd,
						session,
						memoryScopes: binding,
						writeTarget: binding.promotion,
					},
					{ content: "Persona-scope fact", source: "memory-promotion" },
				);
				expect(promoted.stored).toBe(1);
				const promotedBank = state.getScopedMemory(promoted.ids![0]!)!.bank;
				expect(promotedBank).toBe(personaBank);
				expect(promotedBank).not.toBe(ordinaryBank);

				// The persona bank is part of the ordered read set, so an ordinary
				// recall in this conversation sees the promoted fact.
				const recalled = state.getScopedRecallTargets().map(target => target.bank);
				expect(recalled).toEqual([personaBank, conversationBank]);
			} finally {
				await state.dispose({ consolidate: false });
			}
		} finally {
			dbDir.removeSync();
		}
	});
});
