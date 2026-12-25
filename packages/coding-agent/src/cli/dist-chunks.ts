/**
 * Static completeness check for the split npm CLI bundle.
 *
 * `bun build --splitting` emits shared code into `dist/chunks/<name>-<hash>.js`
 * and entry chunks reference it by a relative specifier. A partial npm install
 * or update can land `dist/cli.js` without every sibling chunk; the launcher
 * then dies at startup with `Cannot find module './<name>-<hash>.js'` (Bun
 * prints the specifier without its `chunks/` directory). A second update
 * happens to repair it only because it replaces the whole tree.
 *
 * This module resolves those references without executing any bundle code, so
 * the build and the updater can reject an incomplete dist before a user runs
 * it.
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { isEnoent } from "@linxiraos/pi-utils";

/** Published entry chunks. Both are packed and promoted together. */
const DEFAULT_ENTRY_FILES = ["cli.js", "cli-standalone.js"] as const;

/**
 * A static module reference: `from "./x.js"`, `require("./x.js")`, or
 * `import("./x.js")`. Prefer these forms over scanning every quoted string so
 * prompt text embedded in the bundle cannot look like a chunk reference.
 */
const STATIC_JS_SPECIFIER =
	/(?:\bfrom\s*|\brequire\s*\(\s*|\bimport\s*\(\s*|\bimport\s*)["'](\.{1,2}\/[^"'\n]+\.js)["']/g;

/**
 * Bun's `[hash]` suffix on a chunk file name: eight base36 characters. A
 * looser `-<word>.js` match would treat ordinary hand-written relative imports
 * (e.g. `./not-a-chunk.js`) as split-chunk references.
 */
const HASHED_JS_BASENAME = /^[^/]+-[0-9A-Za-z]{8}\.js$/;

interface DirectoryEntry {
	name: string;
	isDirectory(): boolean;
	isFile(): boolean;
}

/** One chunk reference that does not resolve to an emitted file. */
export interface MissingChunkReference {
	/** Relative specifier exactly as emitted (e.g. `./chunks/supervisor-1a2b3c4d.js`). */
	specifier: string;
	/** Bundle file that references it, relative to the dist directory. */
	referencedBy: string;
	/** Absolute path the chunk must occupy. */
	expectedPath: string;
}

/** Result of checking one dist directory. */
export interface DistChunksCheck {
	distDir: string;
	/** Entry chunks the check required, whether or not they exist. */
	entryFiles: string[];
	/** Required entry chunks that are missing. */
	missingEntries: string[];
	/** Files that were scanned, relative to the dist directory. */
	checkedFiles: string[];
	/** Referenced chunks that are missing. */
	missing: MissingChunkReference[];
}

export interface CheckDistChunksOptions {
	/** Entry chunks to validate. Defaults to `cli.js` and `cli-standalone.js`. */
	entryFiles?: readonly string[];
}

async function readDirOrEmpty(dir: string): Promise<DirectoryEntry[]> {
	try {
		return await fs.readdir(dir, { withFileTypes: true });
	} catch (err) {
		if (isEnoent(err)) return [];
		throw err;
	}
}

async function isFile(filePath: string): Promise<boolean> {
	try {
		return (await fs.stat(filePath)).isFile();
	} catch (err) {
		if (isEnoent(err)) return false;
		throw err;
	}
}

/** Every `.js` file under `dir`, relative to `dir`, sorted for stable diagnostics. */
async function listJavaScriptFiles(dir: string, prefix = ""): Promise<string[]> {
	const files: string[] = [];
	for (const entry of await readDirOrEmpty(dir)) {
		const relative = prefix.length > 0 ? `${prefix}/${entry.name}` : entry.name;
		if (entry.isDirectory()) files.push(...(await listJavaScriptFiles(path.join(dir, entry.name), relative)));
		else if (entry.isFile() && entry.name.endsWith(".js")) files.push(relative);
	}
	return files.sort();
}

/**
 * Whether a relative import names a split chunk. Entry chunks reference
 * `./chunks/<name>-<hash>.js`; a chunk references a sibling
 * `./<name>-<hash>.js`. A bare hashed specifier from an entry is also treated
 * as a chunk because that is exactly the shape the failure report names.
 */
function isChunkReference(specifier: string, referencedBy: string, entryFiles: ReadonlySet<string>): boolean {
	const normalized = specifier.replace(/\\/g, "/");
	// Everything the bundler emits under `chunks/`, and every sibling reference
	// from a chunk, is bundle content regardless of the hash shape.
	if (
		normalized.startsWith("./chunks/") ||
		normalized.startsWith("../chunks/") ||
		referencedBy.startsWith("chunks/")
	) {
		return true;
	}
	// A bare hashed specifier from an entry is the shape the failure report names.
	const basename = normalized.slice(normalized.lastIndexOf("/") + 1);
	return entryFiles.has(referencedBy) && HASHED_JS_BASENAME.test(basename);
}

/** Absolute path a chunk reference must resolve to. */
function resolveChunkPath(distDir: string, referencedBy: string, specifier: string): string {
	const normalizedSpecifier = specifier.replace(/\\/g, "/");
	const referencedByDir = path.posix.dirname(referencedBy);
	if (
		normalizedSpecifier.startsWith("./chunks/") ||
		normalizedSpecifier.startsWith("../chunks/") ||
		referencedByDir === "chunks" ||
		referencedByDir.startsWith("chunks/")
	) {
		const base = referencedByDir === "." ? [] : referencedByDir.split("/").filter(Boolean);
		return path.resolve(distDir, ...base, normalizedSpecifier);
	}
	// An entry chunk must find its chunks under `dist/chunks` even when the
	// emitted specifier omits the directory.
	return path.join(distDir, "chunks", path.posix.basename(normalizedSpecifier));
}

/**
 * Resolve every split-chunk reference emitted by the entry chunks and by files
 * under `dist/chunks`. Missing entry chunks and missing referenced chunks are
 * both reported; nothing is executed.
 */
export async function checkDistChunks(distDir: string, options: CheckDistChunksOptions = {}): Promise<DistChunksCheck> {
	const resolvedDist = path.resolve(distDir);
	const entryFiles = [...(options.entryFiles ?? DEFAULT_ENTRY_FILES)];
	const entrySet = new Set(entryFiles);
	const missingEntries: string[] = [];
	const checkedFiles: string[] = [];
	const existing = new Set<string>();

	for (const entry of entryFiles) {
		const entryPath = path.join(resolvedDist, entry);
		if (await isFile(entryPath)) {
			checkedFiles.push(entry);
			existing.add(path.resolve(entryPath));
		} else {
			missingEntries.push(entry);
		}
	}
	for (const chunk of await listJavaScriptFiles(path.join(resolvedDist, "chunks"))) {
		const chunkPath = path.join(resolvedDist, "chunks", ...chunk.split("/"));
		checkedFiles.push(`chunks/${chunk}`);
		existing.add(path.resolve(chunkPath));
	}

	// Resolve against the emitted-file list instead of stating every reference:
	// a real bundle has thousands of chunks and over a hundred thousand
	// references, and 170k sequential stat calls cost seconds on Windows.
	const referencesByFile: MissingChunkReference[][] = [];
	let nextIndex = 0;
	const scan = async (): Promise<void> => {
		while (true) {
			const index = nextIndex++;
			if (index >= checkedFiles.length) return;
			const referencedBy = checkedFiles[index];
			const text = await fs.readFile(path.join(resolvedDist, ...referencedBy.split("/")), "utf8");
			const seen = new Set<string>();
			const references: MissingChunkReference[] = [];
			for (const match of text.matchAll(STATIC_JS_SPECIFIER)) {
				const specifier = match[1];
				if (!isChunkReference(specifier, referencedBy, entrySet)) continue;
				const expectedPath = resolveChunkPath(resolvedDist, referencedBy, specifier);
				if (existing.has(expectedPath)) continue;
				const key = `${referencedBy}\0${specifier}`;
				if (seen.has(key)) continue;
				seen.add(key);
				references.push({ specifier, referencedBy, expectedPath });
			}
			referencesByFile[index] = references;
		}
	};
	await Promise.all(Array.from({ length: Math.min(32, checkedFiles.length) }, scan));

	return {
		distDir: resolvedDist,
		entryFiles,
		missingEntries,
		checkedFiles,
		missing: referencesByFile.flat(),
	};
}

/** Human-readable diagnostic naming the missing entries and (grouped) chunk references. */
export function formatDistChunksError(check: DistChunksCheck): string {
	const MAX_LISTED_CHUNKS = 20;
	const MAX_REFERENCERS = 3;
	const byPath = new Map<string, MissingChunkReference[]>();
	for (const ref of check.missing) {
		const group = byPath.get(ref.expectedPath);
		if (group) group.push(ref);
		else byPath.set(ref.expectedPath, [ref]);
	}
	const problems = check.missingEntries.map(entry => `  missing entry chunk: ${entry}`);
	for (const [expectedPath, refs] of [...byPath].slice(0, MAX_LISTED_CHUNKS)) {
		const first = refs[0];
		if (refs.length === 1) {
			problems.push(
				`  ${first.referencedBy} references ${JSON.stringify(first.specifier)}, but ${expectedPath} is missing`,
			);
			continue;
		}
		const referencers = refs.slice(0, MAX_REFERENCERS).map(ref => ref.referencedBy);
		const rest = refs.length - referencers.length;
		problems.push(
			`  missing chunk ${expectedPath} (${JSON.stringify(first.specifier)}): referenced by ${referencers.join(", ")}${rest > 0 ? ` (+${rest} more)` : ""}`,
		);
	}
	if (byPath.size > MAX_LISTED_CHUNKS)
		problems.push(`  …and ${byPath.size - MAX_LISTED_CHUNKS} more missing chunk(s)`);
	return [
		`Incomplete CLI bundle at ${check.distDir}:`,
		...problems,
		"Every split chunk an entry references must exist; a partial install otherwise fails at launch with",
		`Cannot find module './<name>-<hash>.js'. Rebuild the bundle (\`bun run gen:bundle\`) or reinstall this release.`,
	].join("\n");
}

/** Throw when `distDir` is not a complete split bundle. */
export async function assertDistChunksComplete(
	distDir: string,
	options: CheckDistChunksOptions = {},
): Promise<DistChunksCheck> {
	const check = await checkDistChunks(distDir, options);
	if (check.missingEntries.length > 0 || check.missing.length > 0) {
		throw new Error(formatDistChunksError(check));
	}
	return check;
}
