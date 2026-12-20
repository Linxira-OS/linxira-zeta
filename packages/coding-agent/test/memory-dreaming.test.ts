import * as fs from "node:fs/promises";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { TempDir } from "@linxiraos/pi-utils";
import { resolveImMemoryScopes } from "../src/agent-profile";
import { Settings } from "../src/config/settings";
import {
	FileDreamingReviewSurface,
	runPersonaDreaming,
	type DreamingProposal,
	type DreamingRetentionPolicy,
} from "../src/memory-backend/dreaming";
import { cfgMemoryDreamingEnabled } from "../src/memory-backend/settings";
import { memoryScopeBindingFromImScopes, legacyMemoryScopeBinding } from "../src/memory-backend/scopes";
import { getMemoryRoot } from "../src/memories";

const GROUP_BINDING = memoryScopeBindingFromImScopes(
	resolveImMemoryScopes({
		instanceId: "feishu-main",
		profileId: "companion",
		conversationId: "group-1",
		kind: "group",
	}),
	"im:feishu-main:companion:group-1",
);

const POLICY: DreamingRetentionPolicy = { retentionDays: 30, maxCandidates: 10 };

describe("persona dreaming gates", () => {
	test("is disabled by default in settings", () => {
		const settings = Settings.isolated({ "memory.backend": "local" });
		expect(cfgMemoryDreamingEnabled.get(settings)).toBe(false);
	});

	test("does not run while disabled, even with all other inputs", async () => {
		const settings = Settings.isolated({ "memory.backend": "local" });
		const surface = new FileDreamingReviewSurface("/tmp/agent-dreaming-disabled");
		let generated = false;
		const result = await runPersonaDreaming({
			settings,
			agentDir: "/tmp/agent-dreaming-disabled",
			cwd: "/tmp/work",
			memoryScopes: GROUP_BINDING,
			reviewSurface: surface,
			retentionPolicy: POLICY,
			readPersona: async () => "persona source",
			generator: async () => {
				generated = true;
				return [{ fact: "Likes tea" }];
			},
		});
		expect(result).toEqual({ ran: false, reason: "disabled" });
		expect(generated).toBe(false);
	});

	test("never runs while memory.backend is off", async () => {
		const settings = Settings.isolated({ "memory.backend": "off", "memory.dreaming.enabled": true });
		const result = await runPersonaDreaming({
			settings,
			agentDir: "/tmp/agent-dreaming-off",
			cwd: "/tmp/work",
			memoryScopes: GROUP_BINDING,
			reviewSurface: new FileDreamingReviewSurface("/tmp/agent-dreaming-off"),
			retentionPolicy: POLICY,
			readPersona: async () => "persona source",
			generator: async () => [{ fact: "Likes tea" }],
		});
		expect(result).toEqual({ ran: false, reason: "backend-off" });
	});

	test("requires a persona scope, a review surface, and an explicit retention policy", async () => {
		const settings = Settings.isolated({ "memory.backend": "local", "memory.dreaming.enabled": true });
		const base = {
			settings,
			agentDir: "/tmp/agent-dreaming-gates",
			cwd: "/tmp/work",
			readPersona: async () => "persona source",
			generator: async () => [{ fact: "Likes tea" }],
		};
		expect(
			await runPersonaDreaming({
				...base,
				memoryScopes: legacyMemoryScopeBinding("im:feishu-main:companion:group-1"),
				reviewSurface: new FileDreamingReviewSurface("/tmp/agent-dreaming-gates"),
				retentionPolicy: POLICY,
			}),
		).toEqual({ ran: false, reason: "no-persona-scope" });
		expect(await runPersonaDreaming({ ...base, memoryScopes: GROUP_BINDING, retentionPolicy: POLICY })).toEqual({
			ran: false,
			reason: "missing-review-surface",
		});
		expect(
			await runPersonaDreaming({
				...base,
				memoryScopes: GROUP_BINDING,
				reviewSurface: new FileDreamingReviewSurface("/tmp/agent-dreaming-gates"),
			}),
		).toEqual({ ran: false, reason: "missing-retention-policy" });
	});
});

describe("persona dreaming run", () => {
	let tempDir: TempDir;
	let agentDir: string;
	let cwd: string;
	let settings: Settings;
	let personaRoot: string;
	let conversationRoot: string;

	beforeEach(async () => {
		tempDir = TempDir.createSync("@memory-dreaming-");
		agentDir = path.join(tempDir.path(), "agent");
		cwd = path.join(tempDir.path(), "project");
		await fs.mkdir(agentDir, { recursive: true });
		await fs.mkdir(cwd, { recursive: true });
		settings = Settings.isolated({ "memory.backend": "local", "memory.dreaming.enabled": true });
		personaRoot = getMemoryRoot(agentDir, cwd, "im-persona:feishu-main:companion");
		conversationRoot = getMemoryRoot(agentDir, cwd, "im:feishu-main:companion:group-1");
		await fs.mkdir(personaRoot, { recursive: true });
		await fs.mkdir(conversationRoot, { recursive: true });
		await Bun.write(path.join(personaRoot, "learned.md"), "- PERSONA-FACT\n");
		await Bun.write(path.join(conversationRoot, "learned.md"), "- CONVERSATION-PRIVATE-FACT\n");
	});

	afterEach(() => {
		tempDir.removeSync();
	});

	test("reads only persona, submits sanitized candidates to review, and leaves conversation/persona untouched", async () => {
		const surface = new FileDreamingReviewSurface(agentDir);
		let seenSource = "";
		const result = await runPersonaDreaming({
			settings,
			agentDir,
			cwd,
			memoryScopes: GROUP_BINDING,
			reviewSurface: surface,
			retentionPolicy: POLICY,
			generator: async source => {
				seenSource = source;
				return [
					{ fact: "Prefers concise replies.", rationale: "observed" },
					{ fact: "api_key: sk-abcdefghijklmnop" },
					{ fact: "user: raw transcript" },
				];
			},
			now: new Date("2026-12-19T12:00:00.000Z"),
		});

		expect(seenSource).toContain("PERSONA-FACT");
		expect(seenSource).not.toContain("CONVERSATION-PRIVATE-FACT");
		expect(result).toEqual({ ran: true, proposed: 3, submitted: 1, skipped: 2 });
		const pending = await surface.list("im-persona:feishu-main:companion");
		expect(pending).toHaveLength(1);
		expect(pending[0]).toMatchObject({ fact: "Prefers concise replies.", rationale: "observed" });
		expect(await Bun.file(path.join(conversationRoot, "learned.md")).text()).toBe("- CONVERSATION-PRIVATE-FACT\n");
		expect(await Bun.file(path.join(personaRoot, "learned.md")).text()).toBe("- PERSONA-FACT\n");
	});

	test("applies retention policy to the review queue", async () => {
		const surface = new FileDreamingReviewSurface(agentDir);
		const old = new Date("2026-10-01T00:00:00.000Z");
		await surface.submit("im-persona:feishu-main:companion", { fact: "Old fact" }, POLICY, old);
		const now = new Date("2026-12-19T12:00:00.000Z");
		await surface.submit("im-persona:feishu-main:companion", { fact: "Fresh fact" }, POLICY, now);
		const listed = await surface.list("im-persona:feishu-main:companion", POLICY, now);
		expect(listed.map(item => item.fact)).toEqual(["Fresh fact"]);

		const tinyPolicy: DreamingRetentionPolicy = { retentionDays: 30, maxCandidates: 2 };
		const proposals: DreamingProposal[] = [{ fact: "A" }, { fact: "B" }, { fact: "C" }];
		for (const proposal of proposals) {
			await surface.submit("persona-max", proposal, tinyPolicy, now);
		}
		expect((await surface.list("persona-max", tinyPolicy, now)).map(item => item.fact)).toEqual(["B", "C"]);
	});
});
