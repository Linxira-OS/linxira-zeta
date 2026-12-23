/**
 * Persona-only dreaming (ADR-0114) — default off and gated.
 *
 * Dreaming may read the persona scope and propose persona candidates for
 * review. It never reads or writes conversation scopes, never sends channel
 * output, never runs while `memory.backend` is `off`, and refuses to run unless
 * the caller supplies both a review surface and an explicit retention policy.
 * Accepted candidates still go through {@link promoteMemoryToPersona}; dreaming
 * itself cannot write the persona store.
 */
import { randomUUID } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { getMemoriesDir } from "@linxiraos/pi-utils";
import type { Settings } from "../config/settings";
import { agentProfileSegment } from "../agent-profile/segment";
import { getMemoryRoot } from "../memories";
import type { AgentSession } from "../session/agent-session";
import { validatePersonaFact } from "./promotion";
import {
	hasPersonaScope,
	memoryScopeBindingForOperation,
	memoryScopeStorageKey,
	type MemoryScopeBinding,
} from "./scopes";
import { cfgMemoryBackend, cfgMemoryDreamingEnabled } from "./settings";
import { writeFileAtomically } from "../utils/atomic-file";

export interface DreamingRetentionPolicy {
	/** Pending review candidates older than this are dropped. */
	readonly retentionDays: number;
	/** Upper bound on pending review candidates kept per persona. */
	readonly maxCandidates: number;
}

export interface DreamingProposal {
	readonly fact: string;
	readonly rationale?: string;
}

export interface DreamingCandidate {
	readonly id: string;
	readonly fact: string;
	readonly rationale?: string;
	readonly createdAt: string;
}

export interface DreamingReviewSurface {
	submit(
		personaKey: string,
		candidate: DreamingProposal,
		policy: DreamingRetentionPolicy,
		now?: Date,
	): Promise<DreamingCandidate | undefined>;
	list(personaKey: string, policy?: DreamingRetentionPolicy, now?: Date): Promise<DreamingCandidate[]>;
}

export interface DreamingGenerator {
	generate(source: string): Promise<readonly DreamingProposal[]>;
}

export interface RunPersonaDreamingOptions {
	readonly settings: Settings;
	readonly agentDir: string;
	readonly cwd: string;
	readonly session?: AgentSession;
	readonly memoryScopes?: MemoryScopeBinding;
	/** Review surface that stores pending candidates; required to enable a run. */
	readonly reviewSurface?: DreamingReviewSurface;
	/** Retention policy for pending candidates; required to enable a run. */
	readonly retentionPolicy?: DreamingRetentionPolicy;
	/** Persona-only source reader; defaults to the local persona memory root. */
	readonly readPersona?: (binding: MemoryScopeBinding) => Promise<string | undefined>;
	/** Proposal generator; required to actually run. */
	readonly generator?: DreamingGenerator | ((source: string) => Promise<readonly DreamingProposal[]>);
	readonly now?: Date;
}

export interface DreamingRunResult {
	readonly ran: boolean;
	readonly reason?: string;
	readonly proposed?: number;
	readonly submitted?: number;
	readonly skipped?: number;
}

function validRetentionPolicy(policy: DreamingRetentionPolicy | undefined): policy is DreamingRetentionPolicy {
	if (!policy) return false;
	return (
		typeof policy.retentionDays === "number" &&
		Number.isFinite(policy.retentionDays) &&
		policy.retentionDays > 0 &&
		typeof policy.maxCandidates === "number" &&
		Number.isInteger(policy.maxCandidates) &&
		policy.maxCandidates >= 1
	);
}

function pruneCandidates(
	candidates: readonly DreamingCandidate[],
	policy: DreamingRetentionPolicy,
	now: Date,
): DreamingCandidate[] {
	const cutoff = now.getTime() - policy.retentionDays * 24 * 60 * 60 * 1000;
	const kept = candidates.filter(candidate => {
		const stamp = Date.parse(candidate.createdAt);
		return Number.isFinite(stamp) && stamp >= cutoff;
	});
	kept.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
	return kept.length > policy.maxCandidates ? kept.slice(kept.length - policy.maxCandidates) : kept;
}

/**
 * File-backed review surface for dreaming candidates. It lives under the
 * agent's memories root beside taste/promotions and never writes the persona
 * or conversation memory roots.
 */
export class FileDreamingReviewSurface implements DreamingReviewSurface {
	constructor(private readonly agentDir: string) {}

	#file(personaKey: string): string {
		return path.join(getMemoriesDir(this.agentDir), "dreaming", agentProfileSegment(personaKey), "review.json");
	}

	async #read(file: string): Promise<DreamingCandidate[]> {
		try {
			const parsed = (await Bun.file(file).json()) as unknown;
			if (!Array.isArray(parsed)) return [];
			return parsed.filter(
				(candidate): candidate is DreamingCandidate =>
					Boolean(candidate) &&
					typeof candidate === "object" &&
					typeof (candidate as DreamingCandidate).id === "string" &&
					typeof (candidate as DreamingCandidate).fact === "string" &&
					typeof (candidate as DreamingCandidate).createdAt === "string",
			);
		} catch (error) {
			if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return [];
			return [];
		}
	}

	async submit(
		personaKey: string,
		candidate: DreamingProposal,
		policy: DreamingRetentionPolicy,
		now: Date = new Date(),
	): Promise<DreamingCandidate | undefined> {
		if (!validRetentionPolicy(policy)) throw new Error("Dreaming requires a valid retention policy");
		const file = this.#file(personaKey);
		const existing = pruneCandidates(await this.#read(file), policy, now);
		const entry: DreamingCandidate = {
			id: randomUUID(),
			fact: candidate.fact,
			...(candidate.rationale ? { rationale: candidate.rationale } : {}),
			createdAt: now.toISOString(),
		};
		const next = pruneCandidates([...existing, entry], policy, now);
		await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
		await writeFileAtomically(file, `${JSON.stringify(next, null, 2)}\n`);
		return next.some(item => item.id === entry.id) ? entry : undefined;
	}

	async list(
		personaKey: string,
		policy?: DreamingRetentionPolicy,
		now: Date = new Date(),
	): Promise<DreamingCandidate[]> {
		const all = await this.#read(this.#file(personaKey));
		return validRetentionPolicy(policy) ? pruneCandidates(all, policy, now) : all;
	}
}

/** Default reader: local files of the persona scope only (never the conversation root). */
export async function readPersonaDreamingSource(
	agentDir: string,
	cwd: string,
	binding: MemoryScopeBinding,
): Promise<string | undefined> {
	if (!hasPersonaScope(binding)) return undefined;
	const storageKey = memoryScopeStorageKey(binding, binding.promotion);
	const root = getMemoryRoot(agentDir, cwd, storageKey);
	const parts: string[] = [];
	for (const name of ["memory_summary.md", "learned.md"]) {
		try {
			const text = (await Bun.file(path.join(root, name)).text()).trim();
			if (text) parts.push(text);
		} catch {
			// Missing persona artifact is normal; other persona artifacts may still exist.
		}
	}
	return parts.length > 0 ? parts.join("\n\n") : undefined;
}

/**
 * Run one persona dreaming pass. Returns a skipped result with an explicit
 * reason whenever any gate is closed; only a fully enabled call reads the
 * persona scope and submits sanitized candidates to the review surface.
 */
export async function runPersonaDreaming(options: RunPersonaDreamingOptions): Promise<DreamingRunResult> {
	if (cfgMemoryBackend.get(options.settings) === "off") return { ran: false, reason: "backend-off" };
	if (!cfgMemoryDreamingEnabled.get(options.settings)) return { ran: false, reason: "disabled" };
	const binding = options.memoryScopes ?? memoryScopeBindingForOperation({ session: options.session });
	if (!hasPersonaScope(binding)) return { ran: false, reason: "no-persona-scope" };
	if (!options.reviewSurface) return { ran: false, reason: "missing-review-surface" };
	if (!validRetentionPolicy(options.retentionPolicy)) return { ran: false, reason: "missing-retention-policy" };
	if (!options.generator) return { ran: false, reason: "no-generator" };
	const policy = options.retentionPolicy;
	const now = options.now ?? new Date();
	const source =
		options.readPersona !== undefined
			? await options.readPersona(binding)
			: await readPersonaDreamingSource(options.agentDir, options.cwd, binding);
	if (!source || !source.trim()) return { ran: false, reason: "empty-persona" };

	const generator = typeof options.generator === "function" ? { generate: options.generator } : options.generator;
	const proposals = await generator.generate(source);
	const persona = binding.promotion;
	let submitted = 0;
	let skipped = 0;
	for (const proposal of proposals) {
		const validated = validatePersonaFact(typeof proposal?.fact === "string" ? proposal.fact : "");
		if (!validated.ok) {
			skipped++;
			continue;
		}
		const accepted = await options.reviewSurface.submit(
			persona.key,
			{
				fact: validated.fact,
				...(proposal.rationale?.trim() ? { rationale: proposal.rationale.trim() } : {}),
			},
			policy,
			now,
		);
		if (accepted) submitted++;
		else skipped++;
	}
	return { ran: true, proposed: proposals.length, submitted, skipped };
}
