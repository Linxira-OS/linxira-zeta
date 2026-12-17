/**
 * Built-in plugin catalog.
 *
 * The built-in set is the `plugins/examples/` tree in the repository. This
 * module is the only place that decides what is built in, and it reads that
 * decision from the shipped plugin manifests: a plugin is in the catalog when
 * its `plugin.json` declares `"distribution": "bundled"`. There is no second,
 * hand-written list of plugin ids anywhere.
 *
 * Manifest resolution order (first source that yields manifests wins):
 *
 *   1. `ZETA_BUILTIN_PLUGINS_DIR` — explicit override of the source root
 *      (tests, operators). A dead path means "no built-in plugins".
 *   2. On-disk candidates: the repository checkout (`<repo>/plugins/examples`),
 *      the packaged copy (`<pkg>/dist/builtin-plugins`, written by
 *      `scripts/builtin-plugins.ts`), and the Terminal payload copy beside the
 *      executable (`<exe>/dist/builtin-plugins`).
 *   3. `ZETA_BUILTIN_PLUGINS_SOURCES_EMBED` — full source trees burned into
 *      npm bundles and standalone binaries at build time. They are seeded under
 *      the agent directory (content-addressed) so plugins keep real file paths.
 *   4. `ZETA_BUILTIN_PLUGINS_EMBED` — a manifest snapshot burned into bundles
 *      and binaries. It carries no sources and is the fallback when seeding is
 *      unavailable.
 *   5. `<pkg>/dist/builtin-plugins.generated.json` — the same snapshot for an
 *      install whose source copy is missing.
 *
 * A manifest snapshot without sources still answers "what exists?" for
 * `plugin marketplace` and `plugin discover`; only installing needs the on-disk
 * tree, and {@link BuiltinPluginManifest.dir} is what says whether this build
 * has it.
 */

import { createHash } from "node:crypto";
import { type Dirent, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { getAgentDir } from "@linxiraos/pi-utils";

import { isValidNameSegment, type MarketplacePluginEntry } from "./types";

/** Marketplace name of the built-in catalog; plugin ids read `name@builtin`. */
export const BUILTIN_MARKETPLACE_NAME = "builtin";

/** Explicit built-in plugin root; a dead path disables the catalog. */
export const BUILTIN_PLUGINS_DIR_ENV = "ZETA_BUILTIN_PLUGINS_DIR";

/** Build-time manifest snapshot (`--define`d at bundle/binary build). */
export const BUILTIN_PLUGINS_EMBED_ENV = "ZETA_BUILTIN_PLUGINS_EMBED";

/** Build-time full source payload (`--define`d at bundle/binary build). */
export const BUILTIN_PLUGINS_SOURCES_EMBED_ENV = "ZETA_BUILTIN_PLUGINS_SOURCES_EMBED";

/** Test/operator override for the directory embedded sources are seeded into. */
export const BUILTIN_PLUGINS_SEED_DIR_ENV = "ZETA_BUILTIN_PLUGINS_SEED_DIR";

/** Directory name of the copied plugin trees under `dist/`. */
export const BUILTIN_PLUGINS_DIST_DIR = "builtin-plugins";

/** File name of the generated manifest snapshot inside the package `dist/`. */
export const BUILTIN_CATALOG_FILE = "builtin-plugins.generated.json";

/** The `plugin.json` marker that puts a plugin in the built-in catalog. */
export const BUILTIN_DISTRIBUTION = "bundled";

/** One built-in plugin, as its shipped manifests declare it. */
export interface BuiltinPluginManifest {
	/** Plugin id, also the directory name (`plugins/examples/<id>`). */
	id: string;
	/** Version from the plugin's own `package.json` (the plugin.json carries none). */
	version: string;
	name?: string;
	description?: string;
	/** npm package advertised for the lazy fallback when no source tree ships. */
	publish?: string;
	install?: string;
	category?: string;
	source?: string;
	/** Absolute plugin directory; absent when this build ships manifests only. */
	dir?: string;
}

interface BuiltinPluginSnapshot {
	id: string;
	version: string;
	name?: string;
	description?: string;
	publish?: string;
	install?: string;
	category?: string;
	source?: string;
}

interface BuiltinSnapshotFile {
	version: 1;
	plugins: BuiltinPluginSnapshot[];
}

interface BuiltinSourcesFile {
	version?: 1;
	files: Record<string, string>;
}

/** Walk up from `fromDir`, plus the executable directory, as candidate plugin roots. */
export function builtinPluginsDirCandidates(fromDir: string): string[] {
	const bases: string[] = [];
	let current = path.resolve(fromDir);
	for (let depth = 0; depth < 8; depth++) {
		bases.push(current);
		const parent = path.dirname(current);
		if (parent === current) break;
		current = parent;
	}
	bases.push(path.dirname(process.execPath));
	const candidates: string[] = [];
	for (const base of bases) {
		candidates.push(path.join(base, "dist", BUILTIN_PLUGINS_DIST_DIR));
		candidates.push(path.join(base, "plugins", "examples"));
	}
	candidates.push(path.join(path.dirname(process.execPath), BUILTIN_PLUGINS_DIST_DIR));
	return [...new Set(candidates)];
}

/** Resolve the on-disk built-in plugin root, seeding embedded sources when needed. */
export function resolveBuiltinPluginsDir(): string | null {
	const override = process.env[BUILTIN_PLUGINS_DIR_ENV];
	if (override !== undefined) return override;
	const sources = process.env[BUILTIN_PLUGINS_SOURCES_EMBED_ENV];
	if (sources !== undefined) {
		try {
			return seedBuiltinPluginsFromEmbed(sources);
		} catch {
			return null;
		}
	}
	for (const candidate of builtinPluginsDirCandidates(import.meta.dir)) {
		if (existsSync(candidate)) return candidate;
	}
	return null;
}

function seedBuiltinPluginsFromEmbed(embedJson: string): string {
	const parsed = JSON.parse(embedJson) as unknown;
	if (!isJsonObject(parsed) || !isJsonObject(parsed.files)) {
		throw new Error("invalid built-in plugin source embed");
	}
	const files = parsed.files as BuiltinSourcesFile["files"];
	const seedRoot = process.env[BUILTIN_PLUGINS_SEED_DIR_ENV] ?? path.join(getAgentDir(), "builtin-plugins");
	const hash = createHash("sha256").update(embedJson).digest("hex").slice(0, 16);
	const hashPath = path.join(seedRoot, ".embed-hash");
	let currentHash = "";
	try {
		currentHash = readFileSync(hashPath, "utf8").trim();
	} catch {
		// First seed, or the marker was removed — rewrite the tree.
	}
	if (currentHash === hash && existsSync(seedRoot)) return seedRoot;

	const wanted = new Set<string>();
	const rootResolved = path.resolve(seedRoot);
	mkdirSync(seedRoot, { recursive: true });
	for (const [relative, encoded] of Object.entries(files)) {
		const normalized = relative.replaceAll("\\", "/");
		const segments = normalized.split("/");
		if (
			normalized.length === 0 ||
			normalized.startsWith("/") ||
			/^[a-zA-Z]:/.test(normalized) ||
			segments.some(segment => segment === "" || segment === "." || segment === "..")
		) {
			throw new Error(`invalid built-in plugin source path: ${relative}`);
		}
		if (typeof encoded !== "string") throw new Error(`invalid built-in plugin source for ${relative}`);
		const target = path.resolve(seedRoot, ...segments);
		if (!target.startsWith(`${rootResolved}${path.sep}`)) {
			throw new Error(`built-in plugin source escapes seed root: ${relative}`);
		}
		mkdirSync(path.dirname(target), { recursive: true });
		writeFileSync(target, Buffer.from(encoded, "base64"));
		wanted.add(normalized);
	}
	writeFileSync(hashPath, `${hash}\n`);
	pruneStaleSeedFiles(seedRoot, wanted);
	return seedRoot;
}

function pruneStaleSeedFiles(seedDir: string, wanted: Set<string>): void {
	const visit = (dir: string): void => {
		let entries: Dirent[];
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			const entryPath = path.join(dir, entry.name);
			if (entry.isDirectory()) {
				visit(entryPath);
				continue;
			}
			const relative = path.relative(seedDir, entryPath).split(path.sep).join("/");
			if (relative !== ".embed-hash" && !wanted.has(relative)) {
				rmSync(entryPath, { force: true });
			}
		}
	};
	visit(seedDir);
}

/**
 * Read the built-in catalog's manifests.
 *
 * The shipped source tree wins when it is present; otherwise the manifest
 * snapshot answers. Returns `[]` when this build ships neither — a bare library
 * import, or a test process that scoped the catalog to an empty directory.
 * Synchronous on purpose: the manifests are one small JSON per plugin, and
 * every caller (CLI startup, marketplace listing) wants them inline.
 */
export function readBuiltinPluginManifests(): BuiltinPluginManifest[] {
	const override = process.env[BUILTIN_PLUGINS_DIR_ENV];
	const dir = resolveBuiltinPluginsDir();
	if (dir !== null && existsSync(dir)) {
		const manifests = readManifestsFromDir(dir);
		if (manifests.length > 0) return manifests;
	}

	const embedded = process.env[BUILTIN_PLUGINS_EMBED_ENV];
	if (embedded !== undefined) return snapshotManifests(readSnapshotText(embedded));
	// A configured root means the caller owns where the catalog lives: a dead
	// path is "no built-in plugins", not "probe the package for one".
	if (override !== undefined) return [];
	return snapshotManifests(readGeneratedSnapshot());
}

function snapshotManifests(snapshot: BuiltinSnapshotFile | null): BuiltinPluginManifest[] {
	return (snapshot?.plugins ?? [])
		.filter(plugin => isValidNameSegment(plugin.id))
		.sort((a, b) => a.id.localeCompare(b.id));
}

function readManifestsFromDir(dir: string): BuiltinPluginManifest[] {
	let entries: string[];
	try {
		entries = readdirSync(dir);
	} catch {
		return [];
	}
	const manifests: BuiltinPluginManifest[] = [];
	for (const entry of entries.sort()) {
		if (entry.startsWith(".") || entry === "node_modules") continue;
		const pluginDir = path.join(dir, entry);
		const manifest = readManifestAt(pluginDir, entry);
		if (manifest) manifests.push(manifest);
	}
	return manifests;
}

function readManifestAt(pluginDir: string, id: string): BuiltinPluginManifest | undefined {
	const raw = readJsonFile(path.join(pluginDir, "plugin.json"));
	if (!isJsonObject(raw)) return undefined;
	if (raw.distribution !== BUILTIN_DISTRIBUTION) return undefined;
	if (!isValidNameSegment(id)) return undefined;

	// `package.json` carries the version this plugin is published and distributed
	// at; `plugin.json` may override it, matching the marketplace version rules.
	const pkg = readJsonFile(path.join(pluginDir, "package.json"));
	const pkgVersion = isJsonObject(pkg) && typeof pkg.version === "string" ? pkg.version : undefined;
	const declaredVersion = typeof raw.version === "string" && raw.version.length > 0 ? raw.version : undefined;
	const version = declaredVersion ?? (pkgVersion && pkgVersion.length > 0 ? pkgVersion : "0.0.0");

	const manifest: BuiltinPluginManifest = { id, dir: pluginDir, version };
	if (typeof raw.name === "string" && raw.name.length > 0) manifest.name = raw.name;
	if (typeof raw.description === "string" && raw.description.length > 0) manifest.description = raw.description;
	if (typeof raw.publish === "string" && raw.publish.length > 0) manifest.publish = raw.publish;
	if (typeof raw.install === "string" && raw.install.length > 0) manifest.install = raw.install;
	if (typeof raw.category === "string" && raw.category.length > 0) manifest.category = raw.category;
	if (typeof raw.source === "string" && raw.source.length > 0) manifest.source = raw.source;
	return manifest;
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readJsonFile(filePath: string): unknown {
	try {
		return JSON.parse(readFileSync(filePath, "utf8")) as unknown;
	} catch {
		return null;
	}
}

function readSnapshotText(text: string): BuiltinSnapshotFile | null {
	try {
		return normalizeSnapshot(JSON.parse(text) as unknown);
	} catch {
		return null;
	}
}

function readGeneratedSnapshot(): BuiltinSnapshotFile | null {
	const override = process.env[BUILTIN_PLUGINS_DIR_ENV];
	if (override !== undefined) return null;
	let fromDir = import.meta.dir;
	for (let depth = 0; depth < 8; depth++) {
		const parsed = readJsonFile(path.join(fromDir, "dist", BUILTIN_CATALOG_FILE));
		if (parsed !== null) return normalizeSnapshot(parsed);
		const parent = path.dirname(fromDir);
		if (parent === fromDir) break;
		fromDir = parent;
	}
	const exeDir = path.dirname(process.execPath);
	return normalizeSnapshot(readJsonFile(path.join(exeDir, "dist", BUILTIN_CATALOG_FILE)));
}

function normalizeSnapshot(value: unknown): BuiltinSnapshotFile | null {
	if (!isJsonObject(value) || !Array.isArray(value.plugins)) return null;
	const plugins: BuiltinPluginSnapshot[] = [];
	for (const raw of value.plugins) {
		if (!isJsonObject(raw) || typeof raw.id !== "string" || raw.id.length === 0) continue;
		const plugin: BuiltinPluginSnapshot = {
			id: raw.id,
			version: typeof raw.version === "string" && raw.version.length > 0 ? raw.version : "0.0.0",
		};
		if (typeof raw.name === "string") plugin.name = raw.name;
		if (typeof raw.description === "string") plugin.description = raw.description;
		if (typeof raw.publish === "string") plugin.publish = raw.publish;
		if (typeof raw.install === "string") plugin.install = raw.install;
		if (typeof raw.category === "string") plugin.category = raw.category;
		if (typeof raw.source === "string") plugin.source = raw.source;
		plugins.push(plugin);
	}
	return { version: 1, plugins };
}

/**
 * Catalog entries for the built-in marketplace.
 *
 * A plugin with an on-disk directory gets a relative source, so installing it is
 * the ordinary offline marketplace install. A plugin this build ships only as a
 * manifest advertises its published npm package instead — the install then fails
 * with the npm-source message rather than pretending a directory exists.
 */
export function builtinCatalogEntries(
	manifests: readonly BuiltinPluginManifest[] = readBuiltinPluginManifests(),
): MarketplacePluginEntry[] {
	return manifests.map(manifest => {
		const entry: MarketplacePluginEntry = {
			name: manifest.id,
			source: manifest.dir
				? `./${manifest.id}`
				: {
						source: "npm" as const,
						package: manifest.publish ?? manifest.id,
						version: manifest.version,
					},
			version: manifest.version,
			...(manifest.description !== undefined && { description: manifest.description }),
			category: manifest.category ?? "builtin",
		};
		if (manifest.source !== undefined) entry.homepage = manifest.source;
		return entry;
	});
}
