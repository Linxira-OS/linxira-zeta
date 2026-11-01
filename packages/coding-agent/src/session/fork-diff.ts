/**
 * Structural diff between two session files.
 *
 * Forks and branches copy entries verbatim, so identity by entry id is enough
 * to separate shared history from each side's own turns. `changed` lists ids
 * present on both sides with different serialized content (an entry rewritten
 * by a later process), and `commonAncestorEntryId` is the closest shared entry
 * on b's branch — the branch point when b was created from a.
 */

import type { SessionEntry } from "./session-entries";
import { SessionManager } from "./session-manager";

export interface ForkDiffEntry {
	id: string;
	type: string;
	parentId: string | null;
	timestamp: string;
}

export interface ForkDiff {
	/** Session file compared as side A. */
	a: string;
	/** Session file compared as side B. */
	b: string;
	/**
	 * Closest entry on b's leaf-to-root path that also exists in a. Null when
	 * the two sessions share no history at all.
	 */
	commonAncestorEntryId: string | null;
	/** Entries only in a, in file order. */
	aOnly: ForkDiffEntry[];
	/** Entries only in b, in file order. */
	bOnly: ForkDiffEntry[];
	/** Entries present in both with different content, in b's order. */
	changed: ForkDiffEntry[];
}

function project(entry: SessionEntry): ForkDiffEntry {
	return { id: entry.id, type: entry.type, parentId: entry.parentId, timestamp: entry.timestamp };
}

/** Walk b's active branch towards the root; first id known to a is the common ancestor. */
function findCommonAncestor(
	aById: ReadonlyMap<string, SessionEntry>,
	bById: ReadonlyMap<string, SessionEntry>,
	bLeafId: string | null,
): string | null {
	const seen = new Set<string>();
	let current = bLeafId;
	while (current && !seen.has(current)) {
		if (aById.has(current)) return current;
		seen.add(current);
		current = bById.get(current)?.parentId ?? null;
	}
	return null;
}

/**
 * Compare two session files by entry id and serialized content.
 *
 * Both sides are opened read-only (`suppressBreadcrumb`), so no recent-session
 * bookkeeping is written for files the caller is only inspecting.
 */
export async function diffSessionFiles(aFile: string, bFile: string): Promise<ForkDiff> {
	const [a, b] = await Promise.all([
		SessionManager.open(aFile, undefined, undefined, { suppressBreadcrumb: true }),
		SessionManager.open(bFile, undefined, undefined, { suppressBreadcrumb: true }),
	]);
	const aEntries = a.getEntries();
	const bEntries = b.getEntries();
	const aById = new Map(aEntries.map(entry => [entry.id, entry]));
	const bById = new Map(bEntries.map(entry => [entry.id, entry]));

	const aOnly: ForkDiffEntry[] = [];
	for (const entry of aEntries) if (!bById.has(entry.id)) aOnly.push(project(entry));

	const bOnly: ForkDiffEntry[] = [];
	const changed: ForkDiffEntry[] = [];
	for (const entry of bEntries) {
		const counterpart = aById.get(entry.id);
		if (!counterpart) bOnly.push(project(entry));
		else if (JSON.stringify(counterpart) !== JSON.stringify(entry)) changed.push(project(entry));
	}

	return {
		a: aFile,
		b: bFile,
		commonAncestorEntryId: findCommonAncestor(aById, bById, b.getLeafId()),
		aOnly,
		bOnly,
		changed,
	};
}
