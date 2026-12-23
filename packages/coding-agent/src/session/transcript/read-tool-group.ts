import { InternalUrlRouter } from "../../internal-urls/router";
import { splitUrlScheme } from "../../internal-urls/url-scheme";

/**
 * Extract the read call's target path. `path` is the canonical arg; `file_path`
 * is the legacy alias still tolerated by the read tool schema.
 */
function readArgsTarget(args: unknown): string | undefined {
	if (!args || typeof args !== "object" || Array.isArray(args)) return undefined;
	const record = args as Record<string, unknown>;
	return typeof record.path === "string"
		? record.path
		: typeof record.file_path === "string"
			? record.file_path
			: undefined;
}

export function readArgsHaveTarget(args: unknown): boolean {
	return readArgsTarget(args) !== undefined;
}

/**
 * Whether a read joins the compact read group rather than a full tool card. Filesystem and
 * external targets always do; registered internal-URL schemes draw full so their resolved content
 * shows, unless their spec declares `compactTranscript` (device listings, docs).
 */
export function readArgsCollapseIntoGroup(args: unknown): boolean {
	const target = readArgsTarget(args);
	if (target === undefined) return false;
	const url = splitUrlScheme(target);
	const spec = url && InternalUrlRouter.instance().spec(url.scheme);
	return !spec || spec.compactTranscript === true;
}
