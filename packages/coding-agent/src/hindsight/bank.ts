/**
 * Bank ID derivation, project-tag scoping, and first-use bank setup.
 *
 * Three scoping modes (`HindsightConfig.scoping`):
 *   - `global`              — single shared bank, no per-project filter.
 *   - `per-project`         — one bank per cwd basename, hard isolation.
 *   - `per-project-tagged`  — single shared bank, retains carry a `project:<name>`
 *                              tag and recall filters on it but still surfaces
 *                              untagged ("global") memories alongside.
 *
 * The base bank id is `bankIdPrefix-bankId` (default `zetacode`). Per-project mode
 * appends `-<project>`; tagged mode leaves the bank untouched and uses tags.
 *
 * Bank existence is idempotent at module level — a banksSet keeps track of
 * banks we've already PUT so each session boundary doesn't fire a fresh
 * `createBank` call. The PUT is idempotent server-side, so re-firing on a hot
 * path would only burn round-trips. Failures are swallowed: missing the
 * mission patch is an optimisation, but the bank ITSELF must exist before
 * mental-model bootstrap or the first retain, otherwise the very first POST
 * lands against a missing bank.
 */

import * as path from "node:path";
import * as vcs from "@linxiraos/pi-natives/vcs";
import { logger } from "@linxiraos/pi-utils";
import { memoryScopeStorageKey, memoryScopeStorageKeys, type MemoryScopeBinding } from "../memory-backend/scopes";
import type { HindsightClientApi } from "./client";
import type { HindsightConfig } from "./config";

const DEFAULT_BANK_NAME = "zeta";
const PROJECT_TAG_PREFIX = "project:";
const UNKNOWN_PROJECT = "unknown";
const MISSION_SET_CAP = 10_000;

export type RecallTagsMatch = "any" | "all" | "any_strict" | "all_strict";

/** Banks already ensured on the server: a `Set<string>`, or a subagent worker's view of main's set. */
export interface HindsightBankSet extends Iterable<string> {
	readonly size: number;
	has(bankId: string): boolean;
	add(bankId: string): unknown;
	delete(bankId: string): boolean;
}

/**
 * Resolved bank target for a session: which bank to talk to, plus optional
 * tags to attach to retains and to filter recalls by.
 */
export interface BankScope {
	bankId: string;
	/** Tags applied to project-scoped retains; global tool writes omit them. Undefined when scoping does not use tags. */
	retainTags?: string[];
	/** Tags filter for recall/reflect. Undefined when scoping does not use tags. */
	recallTags?: string[];
	/** Match mode for `recallTags`. Defaults to `any` so untagged ("global") memories surface too. */
	recallTagsMatch?: RecallTagsMatch;
}

/** Compose the prefixed base bank id (no project segment). */
function baseBankId(config: HindsightConfig): string {
	const base = config.bankId?.trim() || DEFAULT_BANK_NAME;
	const prefix = config.bankIdPrefix?.trim() || "";
	return prefix ? `${prefix}-${base}` : base;
}

/**
 * Best-effort project label from a working-directory path.
 *
 * When `directory` lives inside a repository we resolve the primary
 * checkout root (or the shared common dir for bare-repo worktrees) via
 * the native VCS adapter and basename that, so every linked
 * worktree of one repo shares the same `project:<name>` tag.
 * Outside a repo (or when resolution fails), fall back to the cwd basename.
 *
 * The basename is lowercased. The label becomes a tag, and Hindsight matches
 * tags literally, so a checkout at `.../General` would otherwise retain into a
 * `project:General` scope that never meets the `project:general` scope every
 * other client of the same bank reads and writes.
 *
 * Sync only: this runs on the hot path of `computeBankScope`, which is
 * exposed as a sync API to callers like `backend.ts` and must stay sync.
 * Native repository discovery never launches a subprocess.
 */
function projectLabel(directory: string): string {
	if (!directory) return UNKNOWN_PROJECT;
	const primary = vcs.repo(directory)?.primaryRoot() ?? null;
	return path.basename(primary ?? directory).toLowerCase() || UNKNOWN_PROJECT;
}

/**
 * Resolve the active bank target plus optional tag scoping.
 *
 * Always returns a non-empty `bankId`. Tag fields are populated only for
 * `per-project-tagged`.
 */
export function computeBankScope(config: HindsightConfig, directory: string, memoryNamespace?: string): BankScope {
	const base = baseBankId(config);
	if (memoryNamespace !== undefined && memoryNamespace.trim().length > 0) {
		// A per-agent namespace is a hard bank boundary in every scoping mode, so
		// two agents never share a recall pool through a project tag.
		const label = memoryNamespace
			.trim()
			.toLowerCase()
			.replace(/[^a-z0-9._-]+/g, "-")
			.slice(0, 48);
		return { bankId: `${base}-${label}-${Bun.hash(memoryNamespace).toString(36)}` };
	}
	switch (config.scoping) {
		case "global":
			return { bankId: base };
		case "per-project":
			return { bankId: `${base}-${projectLabel(directory)}` };
		case "per-project-tagged": {
			const tag = `${PROJECT_TAG_PREFIX}${projectLabel(directory)}`;
			return {
				bankId: base,
				retainTags: [tag],
				recallTags: [tag],
				// `any` keeps untagged "global" memories visible alongside the
				// project-tagged ones; flip to `*_strict` to harden isolation.
				recallTagsMatch: "any",
			};
		}
	}
}

/**
 * Backwards-compatible thin wrapper: just return the bank id portion of the
 * scope. New code should prefer `computeBankScope` directly so it can also
 * apply the tag fields.
 */
export function deriveBankId(config: HindsightConfig, directory: string): string {
	return computeBankScope(config, directory).bankId;
}

/** Resolved dual-scope Hindsight routing: read banks in order plus the explicit retain target. */
export interface ScopedHindsightBanks {
	retain: BankScope;
	recall: BankScope[];
	recallBankIds: string[];
	personaBankId?: string;
}

/**
 * Resolve the read set and retain bank for a memory scope binding.
 *
 * Legacy single-namespace sessions keep one bank (and its tag scoping). A
 * scoped IM session reads the persona bank first and then the current
 * conversation (private DM) bank, retaining ordinary turns in the conversation
 * bank. The persona bank is exposed separately only for explicit promotion.
 */
export function computeBankScopesForBinding(
	config: HindsightConfig,
	directory: string,
	binding: MemoryScopeBinding,
): ScopedHindsightBanks {
	if (!binding.scoped) {
		const scope = computeBankScope(config, directory, binding.legacyNamespace);
		return { retain: scope, recall: [scope], recallBankIds: [scope.bankId] };
	}
	const scopeForKey = (key: string | undefined): BankScope => computeBankScope(config, directory, key);
	const retain = scopeForKey(memoryScopeStorageKey(binding, binding.write));
	const recall: BankScope[] = [];
	const recallBankIds: string[] = [];
	for (const key of memoryScopeStorageKeys(binding, binding.read)) {
		const scope = scopeForKey(key);
		if (recallBankIds.includes(scope.bankId)) continue;
		recall.push(scope);
		recallBankIds.push(scope.bankId);
	}
	if (!recallBankIds.includes(retain.bankId)) {
		recall.push(retain);
		recallBankIds.push(retain.bankId);
	}
	const personaKey = binding.promotion ? memoryScopeStorageKey(binding, binding.promotion) : undefined;
	const personaBankId = personaKey === undefined ? undefined : scopeForKey(personaKey).bankId;
	return { retain, recall, recallBankIds, ...(personaBankId === undefined ? {} : { personaBankId }) };
}

/**
 * Ensure a bank exists, and patch its reflect/retain mission on first use.
 *
 * Idempotent: skips the PUT when the bank id is already in the supplied set.
 * The mission body is optional — when `bankMission` is blank we still PUT to
 * make sure the bank itself is created, so mental-model bootstrap and the
 * first retain don't land against a non-existent bank.
 *
 * The set is capped; on overflow we drop the oldest half so it cannot grow
 * unboundedly across long-lived processes.
 */
export async function ensureBankExists(
	client: HindsightClientApi,
	bankId: string,
	config: HindsightConfig,
	banksSet: HindsightBankSet,
): Promise<void> {
	if (banksSet.has(bankId)) return;

	const mission = config.bankMission?.trim();
	const retainMission = config.retainMission?.trim();

	try {
		await client.createBank(bankId, {
			reflectMission: mission || undefined,
			retainMission: retainMission || undefined,
		});
		banksSet.add(bankId);
		if (banksSet.size > MISSION_SET_CAP) {
			const keys = [...banksSet].sort();
			for (const key of keys.slice(0, keys.length >> 1)) {
				banksSet.delete(key);
			}
		}
		if (config.debug) {
			logger.debug("Hindsight: ensured bank", { bankId, mission: Boolean(mission) });
		}
	} catch (err) {
		// Bank creation is best-effort; the server may already have it, or the
		// API may reject the call. Either way, downstream retain/recall calls
		// will surface a clearer error if the bank really is missing.
		logger.debug("Hindsight: ensureBankExists failed", { bankId, error: String(err) });
	}
}
