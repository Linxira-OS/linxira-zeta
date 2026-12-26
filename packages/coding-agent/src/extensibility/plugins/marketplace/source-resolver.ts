/**
 * Source resolver for marketplace plugin entries.
 *
 * Resolves plugin sources to absolute local directory paths:
 *   - Relative string "./plugins/foo" → path within marketplace clone
 *   - Bare name "foo" → `metadata.pluginRoot`/foo within marketplace clone
 *   - { source: "url", url: "https://...git" } → git clone
 *   - { source: "github", repo: "owner/repo" } → git clone from GitHub
 *   - { source: "git-subdir", url: "...", path: "sub/dir" } → git clone + subdir
 *   - { source: "npm", ... } → not yet supported
 */

import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as vcs from "@linxiraos/pi-natives/vcs";
import { directoryExists, directoryIsMissing, pathIsWithin } from "@linxiraos/pi-utils";

import {
	isBarePluginSourceName,
	isFullCommitSha,
	type MarketplaceCatalogMetadata,
	type MarketplacePluginEntry,
	type PluginSource,
} from "./types";

const GIT_CLONE_TIMEOUT_MS = 30 * 60 * 1000;

export interface ResolveContext {
	/** Absolute path to the cloned/local marketplace directory. Required for relative sources. */
	marketplaceClonePath?: string;
	catalogMetadata?: MarketplaceCatalogMetadata;
	/** Scratch directory for sources that require cloning or extraction. */
	tmpDir: string;
}

/**
 * Resolve a plugin source to an absolute local directory path.
 *
 * The resolved path is verified to exist on disk.
 */
export async function resolvePluginSource(
	entry: MarketplacePluginEntry,
	context: ResolveContext,
): Promise<{ dir: string; tempCloneRoot?: string }> {
	const { source } = entry;

	if (typeof source === "string") {
		return { dir: await resolveRelativeSourceDir(source, context) };
	}

	return resolveObjectSource(source, context);
}

/**
 * Validate source constraints that can be checked without cloning or mutating files.
 */
export async function validatePluginSource(
	entry: MarketplacePluginEntry,
	context: Pick<ResolveContext, "marketplaceClonePath" | "catalogMetadata">,
): Promise<string | undefined> {
	const { source } = entry;
	if (typeof source === "string") {
		return resolveRelativeSourceDir(source, context);
	}

	switch (source.source) {
		case "url":
		case "github":
			requireFullCommitSha(source.sha);
			return undefined;
		case "git-subdir": {
			requireFullCommitSha(source.sha);
			const syntheticRoot = path.join(path.parse(process.cwd()).root, "omp-marketplace-validation");
			const resolved = path.resolve(syntheticRoot, source.path);
			if (!pathIsWithin(syntheticRoot, resolved)) {
				throw new Error(`git-subdir path "${source.path}" escapes the cloned repository`);
			}
			return undefined;
		}
		case "npm":
			throw new Error("npm plugin sources are not yet supported. Use git-based sources instead.");
		default: {
			const unknownSource: unknown = source;
			if (
				unknownSource &&
				typeof unknownSource === "object" &&
				"source" in unknownSource &&
				typeof unknownSource.source === "string"
			) {
				throw new Error(`Unknown plugin source type: "${unknownSource.source}"`);
			}
			throw new Error("Unknown plugin source type");
		}
	}
}

// ── String sources ─────────────────────────────────────────────────

function resolveRelativeSourcePath(
	source: string,
	context: Pick<ResolveContext, "marketplaceClonePath" | "catalogMetadata">,
): string {
	const pluginRoot = context.catalogMetadata?.pluginRoot;
	let relativePath: string;
	if (source.startsWith("./")) {
		relativePath = source;
	} else if (pluginRoot && isBarePluginSourceName(source)) {
		relativePath = path.join(pluginRoot, source);
	} else {
		throw new Error(
			`Relative plugin source paths must start with "./", or be a bare name under metadata.pluginRoot — got: "${source}"`,
		);
	}
	return resolveInsideMarketplace(relativePath, source, context);
}

function resolveInsideMarketplace(
	relativePath: string,
	source: string,
	context: Pick<ResolveContext, "marketplaceClonePath">,
): string {
	if (!context.marketplaceClonePath) {
		throw new Error(`Cannot resolve relative source "${source}": marketplaceClonePath is required`);
	}

	const resolved = path.resolve(context.marketplaceClonePath, relativePath);
	// The path may not exist yet, and the marketplace root may sit behind a symlink.
	if (!pathIsWithin(context.marketplaceClonePath, resolved, { throughMissing: true })) {
		throw new Error(
			`Plugin source "${source}" resolves outside marketplace root ("${context.marketplaceClonePath}")`,
		);
	}
	return resolved;
}

async function resolveRelativeSourceDir(
	source: string,
	context: Pick<ResolveContext, "marketplaceClonePath" | "catalogMetadata">,
): Promise<string> {
	const resolved = resolveRelativeSourcePath(source, context);
	if (await directoryExists(resolved, { strict: true })) return resolved;
	// Catalogs written for zeta's earlier rule (`./foo` meaning `<pluginRoot>/foo`) keep installing.
	const pluginRoot = context.catalogMetadata?.pluginRoot;
	if (pluginRoot && source.startsWith("./")) {
		const legacy = resolveInsideMarketplace(path.join(pluginRoot, source), source, context);
		if (await directoryExists(legacy, { strict: true })) return legacy;
	}
	throw new Error(`Plugin source directory does not exist: "${resolved}"`);
}

// ── Git clones ──────────────────────────────────────────────────────

/**
 * Clone `url` and, when `sha` is pinned, leave the checkout on exactly that commit.
 *
 * `git checkout <rev>` resolves refs before objects, so a branch or tag named
 * like the pinned SHA can shadow the commit. The native clone now detaches and
 * verifies HEAD itself; re-checking here keeps the guarantee for addon builds
 * that predate that fix, and the clone is removed so a mismatched checkout is
 * never installed.
 */
async function clonePinnedRepo(
	url: string,
	targetDir: string,
	ref: string | undefined,
	sha: string | undefined,
): Promise<void> {
	const pin = requireFullCommitSha(sha);
	try {
		await vcs.clone(url, targetDir, { refName: ref, sha: pin, timeoutMs: GIT_CLONE_TIMEOUT_MS });
		if (pin) await assertCheckedOutPin(targetDir, pin);
	} catch (err) {
		await fs.rm(targetDir, { recursive: true, force: true });
		throw err;
	}
}

/** Validate an exact-commit pin and normalize it for comparison. */
function requireFullCommitSha(sha: string | undefined): string | undefined {
	if (sha === undefined) return undefined;
	if (!isFullCommitSha(sha)) {
		throw new Error(`Plugin source sha must be a full 40- or 64-character commit SHA — got: "${sha}"`);
	}
	return sha.toLowerCase();
}

/** Reject a clone whose HEAD is not the pinned commit (e.g. a same-named branch). */
async function assertCheckedOutPin(dir: string, sha: string): Promise<void> {
	const head = await vcs.git(dir)?.headSha();
	if (head?.toLowerCase() !== sha) {
		throw new Error(`Cloned repository HEAD ${head ?? "<unresolved>"} does not match pinned commit ${sha}`);
	}
}

// ── Object source variants ──────────────────────────────────────────

async function resolveObjectSource(
	source: Exclude<PluginSource, string>,
	context: ResolveContext,
): Promise<{ dir: string; tempCloneRoot?: string }> {
	switch (source.source) {
		case "url": {
			// { source: "url", url: "https://github.com/owner/repo.git" }
			// Despite the name, this is typically a git clone URL
			const targetDir = path.join(context.tmpDir, `plugin-${crypto.randomUUID()}`);
			await clonePinnedRepo(source.url, targetDir, source.ref, source.sha);
			return { dir: targetDir, tempCloneRoot: targetDir };
		}

		case "github": {
			// { source: "github", repo: "owner/repo" }
			const url = `https://github.com/${source.repo}.git`;
			const targetDir = path.join(context.tmpDir, `plugin-${crypto.randomUUID()}`);
			await clonePinnedRepo(url, targetDir, source.ref, source.sha);
			return { dir: targetDir, tempCloneRoot: targetDir };
		}

		case "git-subdir": {
			// { source: "git-subdir", url: "owner/repo" | "https://...", path: "plugins/foo" }
			const url =
				source.url.includes("://") || source.url.startsWith("git@")
					? source.url
					: `https://github.com/${source.url}.git`;
			const cloneDir = path.join(context.tmpDir, `plugin-repo-${crypto.randomUUID()}`);
			await clonePinnedRepo(url, cloneDir, source.ref, source.sha);

			const subdirPath = path.resolve(cloneDir, source.path);
			if (!pathIsWithin(cloneDir, subdirPath, { throughMissing: true })) {
				await fs.rm(cloneDir, { recursive: true, force: true });
				throw new Error(`git-subdir path "${source.path}" escapes the cloned repository`);
			}
			try {
				if (await directoryIsMissing(subdirPath, { strict: true })) {
					throw new Error(`git-subdir path "${source.path}" does not exist in cloned repository`);
				}
			} catch (err) {
				await fs.rm(cloneDir, { recursive: true, force: true });
				throw err;
			}
			return { dir: subdirPath, tempCloneRoot: cloneDir };
		}

		case "npm":
			throw new Error("npm plugin sources are not yet supported. Use git-based sources instead.");

		default:
			throw new Error(`Unknown plugin source type: "${(source as { source: string }).source}"`);
	}
}
