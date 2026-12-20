/**
 * Stable ordering for resume project/workspace groups.
 *
 * A group's position never depends on how recently one of its conversations
 * changed: only pin/default precedence and the normalized path decide it.
 * Conversations inside each group stay pinned-first then activity-sorted.
 */

import type { ResumeProject, ResumeWorkspace } from "./types";

/**
 * Deterministic alphabetical order for normalized path keys and names.
 * Case-insensitive UTF-16 code-unit order with an exact code-unit tie-break;
 * unlike `localeCompare`, the result never depends on the host locale.
 */
export function compareResumePathKeys(a: string, b: string): number {
	const left = a.toLowerCase();
	const right = b.toLowerCase();
	if (left !== right) return left < right ? -1 : 1;
	return a < b ? -1 : a > b ? 1 : 0;
}

/** Normalized workspace path alphabetically, with deterministic name/path tie-breaks. */
export function compareResumeWorkspacePaths(a: ResumeWorkspace, b: ResumeWorkspace): number {
	return (
		compareResumePathKeys(a.key, b.key) ||
		compareResumePathKeys(a.name, b.name) ||
		compareResumePathKeys(a.path, b.path)
	);
}

/** Pinned first, then normalized workspace path alphabetically. */
export function compareResumeWorkspaces(a: ResumeWorkspace, b: ResumeWorkspace): number {
	if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
	return compareResumeWorkspacePaths(a, b);
}

/**
 * The seeded default project leads (it is always pinned and never removable),
 * then pinned projects, then unpinned ones; each bucket is alphabetical by
 * normalized project root.
 */
export function compareResumeProjects(a: ResumeProject, b: ResumeProject): number {
	if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
	if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
	return (
		compareResumePathKeys(a.key, b.key) ||
		compareResumePathKeys(a.root, b.root) ||
		compareResumePathKeys(a.displayName, b.displayName)
	);
}
