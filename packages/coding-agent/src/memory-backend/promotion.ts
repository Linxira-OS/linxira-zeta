/**
 * Explicit, reviewable promotion of one fact from a conversation into the
 * shared persona scope (ADR-0114).
 *
 * Nothing in the ordinary turn loop calls this module: extraction, retain,
 * window learning, taste, and dreaming all write the conversation scope or a
 * review queue. Promotion requires an explicit reviewer decision, rejects
 * conversation-only details and secrets, writes the exact persona scope
 * through the backend's explicit write target, and leaves an audit record.
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { getMemoriesDir } from "@linxiraos/pi-utils";
import type { Settings } from "../config/settings";
import { agentProfileSegment } from "../agent-profile/segment";
import { redactMemorySecrets } from "./redact";
import { resolveMemoryBackend } from "./resolve";
import { hasPersonaScope, memoryScopeBindingForOperation, type MemoryScopeBinding } from "./scopes";
import type { AgentSession } from "../session/agent-session";

export interface PersonaPromotionInput {
	/** The single durable persona fact to promote. */
	readonly fact: string;
	/** Explicit reviewer confirmation; absent/false is always rejected. */
	readonly reviewed: true;
	/** Reviewer identity (user or explicit review surface actor). */
	readonly reviewer: string;
	readonly note?: string;
}

export interface PersonaPromotionRecord {
	readonly at: string;
	readonly personaKey: string;
	readonly fact: string;
	readonly fromScope: string;
	readonly reviewer: string;
	readonly note?: string;
}

export interface PromotePersonaOptions {
	readonly agentDir: string;
	readonly cwd: string;
	readonly settings?: Settings;
	readonly session?: AgentSession;
	readonly memoryScopes?: MemoryScopeBinding;
	readonly input: PersonaPromotionInput;
	readonly now?: Date;
}

export interface PromotePersonaResult {
	readonly promoted: boolean;
	readonly reason?: string;
	readonly record?: PersonaPromotionRecord;
}

const MAX_PERSONA_FACT_CHARS = 500;

/**
 * Validate one candidate persona fact. Returns the normalized single-line
 * text or the rejection reason; never silently redacts or truncates.
 */
export function validatePersonaFact(raw: string): { ok: true; fact: string } | { ok: false; reason: string } {
	const fact = raw.trim();
	if (!fact) return { ok: false, reason: "empty" };
	if (fact.length > MAX_PERSONA_FACT_CHARS) return { ok: false, reason: "too-long" };
	// A promoted fact is a distilled claim, never a pasted message or transcript.
	if (/[\r\n]/.test(fact)) return { ok: false, reason: "conversation-only-details" };
	if (/[\u0000-\u001f\u007f]/.test(fact)) return { ok: false, reason: "conversation-only-details" };
	if (redactMemorySecrets(fact) !== fact) return { ok: false, reason: "secret" };
	if (/\b(password|passcode|secret|api[_-]?key|access[_-]?token|private[_-]?key|credential)s?\b/i.test(fact)) {
		return { ok: false, reason: "secret" };
	}
	if (
		/<\/?attachment\b/i.test(fact) ||
		/\bdata:[a-z]+\/[a-z0-9.+-]+;base64,/i.test(fact) ||
		/[A-Za-z0-9+/]{100,}={0,2}/.test(fact) ||
		/^\s*(user|assistant|system|tool)\s*:/i.test(fact) ||
		/\b(messageId|senderId|chatId|threadId|attachmentId)\s*[:=]/i.test(fact)
	) {
		return { ok: false, reason: "conversation-only-details" };
	}
	return { ok: true, fact };
}

function promotionJournalPath(agentDir: string, personaKey: string): string {
	return path.join(getMemoriesDir(agentDir), "persona-promotions", `${agentProfileSegment(personaKey)}.jsonl`);
}

async function appendPromotionRecord(agentDir: string, record: PersonaPromotionRecord): Promise<void> {
	const file = promotionJournalPath(agentDir, record.personaKey);
	await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
	await fs.appendFile(file, `${JSON.stringify(record)}\n`, "utf8");
}

/** Read the promotion audit trail for one persona scope (oldest first). */
export async function readPersonaPromotionRecords(
	agentDir: string,
	personaKey: string,
): Promise<PersonaPromotionRecord[]> {
	try {
		const text = await fs.readFile(promotionJournalPath(agentDir, personaKey), "utf8");
		const records: PersonaPromotionRecord[] = [];
		for (const line of text.split("\n")) {
			const trimmed = line.trim();
			if (!trimmed) continue;
			try {
				records.push(JSON.parse(trimmed) as PersonaPromotionRecord);
			} catch {
				// A torn line is ignored; the stored persona fact is authoritative.
			}
		}
		return records;
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return [];
		throw error;
	}
}

/**
 * Promote one explicitly reviewed fact into the persona scope.
 *
 * Rejects when the session has no dual-scope persona contract, when the review
 * confirmation is missing, or when the fact carries secrets / conversation-only
 * details. Ordinary conversation data is never touched.
 */
export async function promoteMemoryToPersona(options: PromotePersonaOptions): Promise<PromotePersonaResult> {
	const binding = options.memoryScopes ?? memoryScopeBindingForOperation({ session: options.session });
	if (!hasPersonaScope(binding)) return { promoted: false, reason: "no-persona-scope" };
	const input = options.input;
	if (input?.reviewed !== true) return { promoted: false, reason: "review-required" };
	const reviewer = typeof input.reviewer === "string" ? input.reviewer.trim() : "";
	if (!reviewer) return { promoted: false, reason: "reviewer-required" };
	const validated = validatePersonaFact(typeof input.fact === "string" ? input.fact : "");
	if (!validated.ok) return { promoted: false, reason: validated.reason };

	const settings = options.settings ?? options.session?.settings;
	let backend;
	if (settings) backend = await resolveMemoryBackend(settings);
	if (!backend) return { promoted: false, reason: "no-backend" };
	if (!backend.save) return { promoted: false, reason: "backend-cannot-save" };

	const persona = binding.promotion;
	const saved = await backend.save(
		{
			agentDir: options.agentDir,
			cwd: options.cwd,
			session: options.session,
			memoryScopes: binding,
			writeTarget: persona,
		},
		{
			content: validated.fact,
			context: `promoted from ${binding.write.key}`,
			source: "memory-promotion",
			importance: 0.9,
		},
	);
	if (saved.stored === 0) return { promoted: false, reason: saved.message ?? "not-stored" };

	const record: PersonaPromotionRecord = {
		at: (options.now ?? new Date()).toISOString(),
		personaKey: persona.key,
		fact: validated.fact,
		fromScope: binding.write.key,
		reviewer,
		...(input.note?.trim() ? { note: input.note.trim() } : {}),
	};
	await appendPromotionRecord(options.agentDir, record);
	return { promoted: true, record };
}
