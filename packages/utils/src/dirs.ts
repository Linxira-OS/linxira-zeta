/**
 * Centralized path helpers for zetacode config directories.
 *
 * Uses ZETA_CONFIG_DIR (default ".zeta") for the config root and
 * ZETA_CODING_AGENT_DIR to override the agent directory.
 *
 * On Linux, if XDG_DATA_HOME / XDG_STATE_HOME / XDG_CACHE_HOME environment
 * variables are set, paths are redirected to XDG-compliant locations under
 * $XDG_*_HOME/zeta/. This requires running `zetacode config migrate` first to
 * move data to the new locations. No filesystem existence checks are performed
 * — if the env var is set, zeta trusts that the migration has been done.
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expandWindowsLongPath } from "@linxiraos/pi-natives/path";
import { engines, version } from "../package.json" with { type: "json" };
import { isEnoent, isEnotdir } from "./fs-error";
import { isBunTestRuntime } from "./test-runtime";

/** App name (e.g. "zeta") — product-level identity: config-dir root, log file
 * names, provider attribution headers, splash wordmark. NOT the CLI command. */
export const APP_NAME: string = "zeta";

/** Read `primary`, falling back to the pre-rename `legacy` spelling. */
function readAliasedEnv(primary: string, legacy: string): string | undefined {
	const value = process.env[primary]?.trim();
	if (value) return value;
	return process.env[legacy]?.trim() || undefined;
}

/** CLI binary name (`npm i -g @linxiraos/zeta` installs exactly one bin,
 * `zetacode` — the retired `zeta-c`/`zeta-cli` aliases are gone). Every
 * user-facing "run this command" string and process title uses this; the
 * bare `zeta` name belongs to the @linxiraos/main workbench product, where it
 * prints the suite index, not this package. */
export const CLI_BIN_NAME: string = "zetacode";

/** Public homepage that inference gateways (OpenRouter, Vercel AI Gateway) credit our traffic to. */
export const APP_URL: string = "https://linxira-os.github.io/zeta/";

/** Config directory name (e.g. ".zeta") */
export const CONFIG_DIR_NAME: string = ".zeta";

/** Ordered main settings filenames: canonical write target first, legacy-compatible YAML fallback second. */
export const MAIN_CONFIG_FILENAMES = ["config.yml", "config.yaml"] as const;

/** Version (e.g. "1.0.0") */
export const VERSION: string = version;

/** Default User-Agent header string (e.g. "zeta/17.2.12") */
export const USER_AGENT = `zeta/${VERSION}`;

/** Minimum Bun version */
export const MIN_BUN_VERSION: string = engines.bun.replace(/[^0-9.]/g, "");

const PROFILE_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const PROFILE_ENV_KEYS = ["ZETA_PROFILE"] as const;

/**
 * Names Windows treats as reserved device aliases. Matches the basename
 * itself as well as any `BASENAME.<anything>` form, because Windows reserves
 * `CON.foo`/`PRN.txt`/etc. too — using them as a profile name would let
 * `setProfile` accept the input only for directory creation to fail later
 * with a confusing `ENOENT`/`EINVAL`. Case-insensitive: NTFS treats `CON`
 * and `con` identically.
 */
const WINDOWS_RESERVED_BASENAME_RE = /^(?:CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(?:\..*)?$/i;

/**
 * Normalize and validate a profile name. Returns `undefined` for the implicit
 * default (empty string, whitespace, or the explicit "default" sentinel) and
 * throws for syntactically invalid or platform-reserved names.
 *
 * Exported so consumers of `@linxiraos/pi-utils/dirs` (CLI bootstrap, tests,
 * downstream tools) can validate user input without re-deriving the rules.
 */
export function normalizeProfileName(profile: string | undefined): string | undefined {
	const normalized = profile?.trim();
	if (!normalized || normalized === "default") return undefined;
	if (
		normalized === "." ||
		normalized === ".." ||
		normalized.endsWith(".") ||
		!PROFILE_NAME_RE.test(normalized) ||
		WINDOWS_RESERVED_BASENAME_RE.test(normalized)
	) {
		throw new Error(
			`Invalid Zeta profile "${profile}". Profile names must match ${PROFILE_NAME_RE.source}, ` +
				`cannot be "." or "..", cannot end with ".", and cannot be a Windows reserved device name ` +
				`(CON, PRN, AUX, NUL, COM0-9, LPT0-9, or any of those with an extension).`,
		);
	}
	return normalized;
}

/**
 * Resolve the active profile from `ZETA_PROFILE`, falling back to the legacy
 * `PI_PROFILE` when the former is unset. Delegates validation/normalization to
 * {@link normalizeProfileName} (which throws on a syntactically invalid value).
 */
export function resolveProfileEnv(zeta: string | undefined, pi?: string | undefined): string | undefined {
	return normalizeProfileName(zeta !== undefined ? zeta : pi);
}

function getProfileFromEnv(): string | undefined {
	return resolveProfileEnv(process.env.ZETA_PROFILE, process.env.PI_PROFILE);
}

/**
 * Module-load profile resolution. Unlike {@link getProfileFromEnv}, an invalid
 * ZETA_PROFILE value does NOT throw here — a bad env var must not
 * crash a bare `import` of this module with an uncaught stack trace before the
 * CLI's error handling is in scope. The default profile is used instead; the
 * CLI re-validates the env (see `runCli` in coding-agent/src/cli.ts) so the
 * user still gets a clean "Invalid Zeta profile" message.
 */
function readProfileFromEnvSafe(): string | undefined {
	try {
		return getProfileFromEnv();
	} catch {
		return undefined;
	}
}

/** Profile-independent config root (~/.zeta), shared by every zeta profile. */
export function getBaseConfigRoot(): string {
	return path.join(os.homedir(), getConfigDirName());
}

function getProfileConfigRoot(profile: string | undefined): string {
	const root = getBaseConfigRoot();
	return profile ? path.join(root, "profiles", profile) : root;
}

function getProfileAgentDir(profile: string): string {
	return path.join(getProfileConfigRoot(profile), "agent");
}

function isProfileDerivedAgentDir(profile: string | undefined, agentDirEnv: string | undefined): boolean {
	return profile !== undefined && agentDirEnv === getProfileAgentDir(profile);
}
// =============================================================================
// Project directory
// =============================================================================

/**
 * On macOS, strip /private prefix only when both paths resolve to the same location.
 * This preserves aliases like /private/tmp -> /tmp without rewriting unrelated paths.
 */
function standardizeMacOSPath(p: string): string {
	if (process.platform !== "darwin" || !p.startsWith("/private/")) return p;
	const stripped = p.slice("/private".length);
	try {
		if (fs.realpathSync(p) === fs.realpathSync(stripped)) {
			return stripped;
		}
	} catch {}
	return p;
}

/** Keep the current directory's spelling while expanding Windows 8.3 aliases. */
function standardizeProjectPath(p: string): string {
	return process.platform === "win32" ? expandWindowsLongPath(p) : standardizeMacOSPath(p);
}

export interface EquivalentPathOptions {
	/**
	 * Resolve a path that does not exist yet through its deepest existing ancestor, keeping the
	 * missing suffix, so a symlinked parent canonicalizes the same before and after the path appears.
	 */
	throughMissing?: boolean;
}

export function resolveEquivalentPath(inputPath: string, options?: EquivalentPathOptions): string {
	const resolvedPath = path.resolve(inputPath);
	try {
		return fs.realpathSync(resolvedPath);
	} catch {
		if (!options?.throughMissing) return resolvedPath;
	}
	const missing: string[] = [];
	let current = resolvedPath;
	for (;;) {
		const parent = path.dirname(current);
		if (parent === current) return resolvedPath;
		missing.unshift(path.basename(current));
		current = parent;
		try {
			return path.join(fs.realpathSync(current), ...missing);
		} catch {
			// Keep walking: a higher ancestor may exist.
		}
	}
}

function comparablePath(inputPath: string, options?: EquivalentPathOptions): string {
	const resolvedPath = resolveEquivalentPath(inputPath, options);
	return process.platform === "win32" ? resolvedPath.toLowerCase() : resolvedPath;
}

export function normalizePathForComparison(inputPath: string): string {
	return comparablePath(inputPath);
}

/**
 * Compare paths already normalized by {@link normalizePathForComparison}.
 *
 * Returns the relative path (an empty string when the paths are equal), or
 * `null` when the candidate is outside the root. Callers classifying one
 * candidate against several static roots can normalize each side once and
 * reuse the public helpers' containment semantics without repeating realpath
 * work.
 *
 * The comparison itself is lexical: it never resolves symlinks. Callers that
 * want a purely lexical check may pass `path.resolve()`d paths instead, as long
 * as both sides are prepared the same way.
 */
export function relativePathWithinNormalizedRoot(normalizedRoot: string, normalizedCandidate: string): string | null {
	const relative = path.relative(normalizedRoot, normalizedCandidate);
	// `..name` is a child; only a `..` segment leaves the root.
	if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return null;
	return relative;
}

/**
 * Lexical containment: `candidate` is `root` itself or below it. Symlinks are not resolved; the
 * comparison is `path.relative`'s, so it follows the platform (case-insensitive on Windows).
 * Callers resolve or normalize both sides first. Use {@link pathIsWithin} to compare through
 * symlinks.
 */
export function pathIsWithinLexical(root: string, candidate: string): boolean {
	return relativePathWithinNormalizedRoot(root, candidate) !== null;
}

/** `options` apply to `candidate` only. */
export function pathIsWithin(root: string, candidate: string, options?: EquivalentPathOptions): boolean {
	const normalizedRoot = normalizePathForComparison(root);
	const normalizedCandidate = comparablePath(candidate, options);
	return relativePathWithinNormalizedRoot(normalizedRoot, normalizedCandidate) !== null;
}

export function relativePathWithinRoot(root: string, candidate: string): string | null {
	const normalizedRoot = normalizePathForComparison(root);
	const normalizedCandidate = normalizePathForComparison(candidate);
	return relativePathWithinNormalizedRoot(normalizedRoot, normalizedCandidate) || null;
}

let projectDir: string | undefined;

/** Get the project directory. */
export function getProjectDir(): string {
	if (projectDir === undefined) {
		let cwd: string | undefined;
		try {
			cwd = process.cwd();
		} catch {
			const candidates = [process.env.PWD, os.homedir(), os.tmpdir()];
			for (const candidate of candidates) {
				if (!candidate || !path.isAbsolute(candidate)) continue;
				try {
					process.chdir(candidate);
					cwd = candidate;
					break;
				} catch {}
			}
			if (cwd === undefined) {
				throw new Error("Unable to determine an accessible working directory");
			}
		}
		// Normalize outside the fallback: a native-addon failure is not an inaccessible cwd,
		// and must surface as itself instead of relocating the process.
		projectDir = standardizeProjectPath(cwd);
	}
	return projectDir;
}

/** Set the project directory. */
export function setProjectDir(dir: string): void {
	const resolved = standardizeProjectPath(path.resolve(dir));
	process.chdir(resolved);
	projectDir = resolved;
}

/** Reset the cached project directory (test seam). */
export function __resetProjectDirCacheForTests(): void {
	projectDir = undefined;
}

/** Whether a path is absent or not a directory; `strict` propagates non-missing stat failures. */
export async function directoryIsMissing(dir: string, options?: { strict?: boolean }): Promise<boolean> {
	try {
		return !(await fs.promises.stat(dir)).isDirectory();
	} catch (error) {
		if (isEnoent(error) || isEnotdir(error)) return true;
		if (options?.strict) throw error;
		return false;
	}
}

/** Whether a path is an existing directory; `strict` propagates non-missing stat failures. */
export async function directoryExists(dir: string, options?: { strict?: boolean }): Promise<boolean> {
	try {
		return (await fs.promises.stat(dir)).isDirectory();
	} catch (error) {
		if (options?.strict && !isEnoent(error) && !isEnotdir(error)) throw error;
		return false;
	}
}

/**
 * Whether `dir` both exists and can be entered. POSIX `stat` succeeds for a
 * directory whose own search/execute permission is denied (it only needs
 * +x on the parent chain), so existence alone does not imply `chdir` works.
 * Callers that adopt a directory as a working directory must check this
 * rather than {@link directoryExists} alone.
 */
export async function directoryIsEnterable(dir: string): Promise<boolean> {
	try {
		const [stats] = await Promise.all([fs.promises.stat(dir), fs.promises.access(dir, fs.constants.X_OK)]);
		return stats.isDirectory();
	} catch {
		return false;
	}
}

/** Whether `dir` is enterable, synchronous variant. See {@link directoryIsEnterable}. */
export function directoryIsEnterableSync(dir: string): boolean {
	try {
		fs.accessSync(dir, fs.constants.X_OK);
		return fs.statSync(dir).isDirectory();
	} catch {
		return false;
	}
}

/**
 * Project directory when it is enterable, otherwise a safe fallback.
 * Used by spawns that must preserve project-relative behavior when healthy.
 */
export function getSafeProjectCwd(): string {
	try {
		const dir = getProjectDir();
		if (directoryIsEnterableSync(dir)) return dir;
	} catch {}
	return os.homedir();
}

/** Get the config directory name relative to home (e.g. ".zeta" or ZETA_CONFIG_DIR override). */
export function getConfigDirName(): string {
	const configured = process.env.ZETA_CONFIG_DIR;
	if (!configured) return CONFIG_DIR_NAME;
	// This value is a *relative* path under the user's home, never a path to
	// adopt directly. Absolute paths would be re-joined to home by every
	// consumer (`getBaseConfigRoot`, project discovery, plugin roots) and
	// produce inconsistent trees; reject them at the boundary instead of
	// scattering files. `..` stays legal: the result is still the one path
	// every consumer joins to home, and callers relocate the root under a temp
	// or sibling directory that way.
	if (path.isAbsolute(configured) || path.parse(configured).root !== "") {
		throw new Error("ZETA_CONFIG_DIR must be a relative directory name under the home directory");
	}
	const normalized = path.normalize(configured);
	if (normalized === ".") {
		throw new Error("ZETA_CONFIG_DIR must name a directory under the home directory");
	}
	return normalized;
}

/** Get the config agent directory name relative to home (e.g. ".zeta/agent" or ZETA_CONFIG_DIR + "/agent"). */
export function getConfigAgentDirName(): string {
	const profile = getActiveProfile();
	return profile ? path.join(getConfigDirName(), "profiles", profile, "agent") : `${getConfigDirName()}/agent`;
}

// =============================================================================
// DirResolver — cached, XDG-aware path resolution
// =============================================================================

type XdgCategory = "data" | "state" | "cache";

/**
 * Resolves and caches all zeta directory paths. On Linux, when XDG environment
 * variables are set, paths are redirected under $XDG_*_HOME/zeta/. A new
 * instance is created whenever the agent directory changes, which naturally
 * invalidates all cached paths.
 */
class DirResolver {
	readonly configRoot: string;
	readonly agentDir: string;

	// Per-category base dirs. Without XDG, all three equal configRoot / agentDir.
	// With XDG on Linux, they point to $XDG_*_HOME/zeta/.
	readonly #rootDirs: Record<XdgCategory, string>;
	readonly #agentDirs: Record<XdgCategory, string>;
	readonly #baseRootDirs: Record<XdgCategory, string>;

	readonly #rootCache = new Map<string, string>();
	readonly #agentCache = new Map<string, string>();

	constructor(options: { agentDirOverride?: string; profile?: string } = {}) {
		const profile = normalizeProfileName(options.profile);
		this.configRoot = getProfileConfigRoot(profile);

		const defaultAgent = path.join(this.configRoot, "agent");
		const agentDirOverride = profile ? undefined : options.agentDirOverride;
		this.agentDir = agentDirOverride ? path.resolve(agentDirOverride) : defaultAgent;
		const isDefault = this.agentDir === defaultAgent;

		// XDG is a Linux convention. On supported platforms, default profile state
		// resolves under $XDG_*_HOME/zeta once `zetacode config init-xdg` has migrated
		// the user's data. Named profiles follow a stricter rule: the XDG choice
		// is keyed on the profile-specific XDG path, never the base app root.
		//
		// Why: if we consulted the base app root for named profiles too, the same
		// profile could resolve to `~/.zeta/profiles/<name>` on first activation
		// (when no $XDG_*_HOME/zeta exists yet) and then silently move to
		// `$XDG_*_HOME/zeta/profiles/<name>` the moment the base appeared, orphaning
		// the earlier state. Pinning on the profile path means a profile's location
		// is decided at first activation and stays put until the user explicitly
		// migrates it (e.g. by mkdir'ing the XDG profile dir).
		let xdgData: string | undefined;
		let xdgState: string | undefined;
		let xdgCache: string | undefined;
		const xdgPlatform = process.platform === "linux" || process.platform === "darwin";
		if (xdgPlatform && isDefault) {
			const resolveIf = (envVar: string) => {
				const value = process.env[envVar];
				if (!value) return undefined;
				try {
					const appRoot = path.join(value, APP_NAME);
					if (profile) {
						const profilePath = path.join(appRoot, "profiles", profile);
						if (fs.existsSync(profilePath)) return profilePath;
						return undefined;
					}
					return fs.existsSync(appRoot) ? appRoot : undefined;
				} catch {}
				return undefined;
			};
			xdgData = resolveIf("XDG_DATA_HOME");
			xdgState = resolveIf("XDG_STATE_HOME");
			xdgCache = resolveIf("XDG_CACHE_HOME");
		}

		// XDG choice for machine-global paths (daemon scopes shared by every
		// process): keyed only on the base app root, independent of both the
		// profile and any agent-dir override, so every zeta process on the machine
		// agrees on one location. These hold process-scoped runtime state
		// (sockets, tokens), so there is no migration to protect.
		const resolveBase = (envVar: string) => {
			if (!xdgPlatform) return undefined;
			const value = process.env[envVar];
			if (!value) return undefined;
			try {
				const appRoot = path.join(value, APP_NAME);
				return fs.existsSync(appRoot) ? appRoot : undefined;
			} catch {}
			return undefined;
		};

		this.#rootDirs = {
			data: xdgData ?? this.configRoot,
			state: xdgState ?? this.configRoot,
			cache: xdgCache ?? this.configRoot,
		};
		// XDG flattens the agent/ prefix: ~/.zeta/agent/sessions → $XDG_DATA_HOME/zeta/sessions
		this.#agentDirs = {
			data: xdgData ?? this.agentDir,
			state: xdgState ?? this.agentDir,
			cache: xdgCache ?? this.agentDir,
		};
		const baseRoot = getBaseConfigRoot();
		this.#baseRootDirs = {
			data: resolveBase("XDG_DATA_HOME") ?? baseRoot,
			state: resolveBase("XDG_STATE_HOME") ?? baseRoot,
			cache: resolveBase("XDG_CACHE_HOME") ?? baseRoot,
		};
	}

	/** Profile-independent config-root subdirectory, with optional XDG override. Shared across profiles. */
	baseRootSubdir(subdir: string, xdg?: XdgCategory): string {
		return path.join(xdg ? this.#baseRootDirs[xdg] : getBaseConfigRoot(), subdir);
	}

	/** Config-root subdirectory, with optional XDG override. */
	rootSubdir(subdir: string, xdg?: XdgCategory): string {
		const cached = this.#rootCache.get(subdir);
		if (cached) return cached;
		const base = xdg ? this.#rootDirs[xdg] : this.configRoot;
		const result = path.join(base, subdir);
		this.#rootCache.set(subdir, result);
		return result;
	}

	/** Agent subdirectory, with optional XDG override. */
	agentSubdir(userAgentDir: string | undefined, subdir: string, xdg?: XdgCategory): string {
		if (!userAgentDir || userAgentDir === this.agentDir) {
			const cached = this.#agentCache.get(subdir);
			if (cached) return cached;
			const base = xdg ? this.#agentDirs[xdg] : this.agentDir;
			const result = path.join(base, subdir);
			this.#agentCache.set(subdir, result);
			return result;
		}
		return path.join(userAgentDir, subdir);
	}
}

/**
 * Decide which `ZETA_CODING_AGENT_DIR` value to capture as the pre-profile
 * baseline. A value equal to a profile's derived agent dir is profile-derived
 * (propagated by a parent's `setProfile`), so it must NOT be snapshotted as the
 * default-mode baseline — otherwise default mode would resolve to the profile's
 * agent dir. The profile source can be the active profile or an inherited
 * `ZETA_PROFILE` (for example a parent CLI process that resolved a profile
 * without exporting it). Returns `undefined` in those cases so reset falls back
 * to the standard `~/.zeta/agent`.
 */
function resolvePreProfileAgentDir(
	profile: string | undefined,
	agentDirEnv: string | undefined,
	profileAgentDirSource: string | undefined = profile,
): string | undefined {
	return isProfileDerivedAgentDir(profile ?? profileAgentDirSource, agentDirEnv) ? undefined : agentDirEnv;
}

let activeProfile = readProfileFromEnvSafe();

/**
 * Resolve the agent-dir override for the current `activeProfile` from the live
 * environment. A named profile derives its own agent dir (no override); default
 * mode honors a non-profile `ZETA_CODING_AGENT_DIR` (see
 * {@link resolvePreProfileAgentDir}). Shared by the module-load resolver and
 * {@link refreshDirsFromEnv} so both apply identical logic.
 */
function resolveActiveAgentDirOverride(): string | undefined {
	if (activeProfile) return undefined;
	// A ZETA_CODING_AGENT_DIR pointing under a profile subtree
	// (`profiles/<name>/agent`) is derived state inherited from a parent that
	// activated a profile — with a single profile key there is no second env var
	// to consult, so the directory shape is the only witness. Treat it as absent
	// for default-mode resolution (and the pre-profile snapshot), or default mode
	// would silently resolve into a profile's agent dir.
	const env = process.env.ZETA_CODING_AGENT_DIR;
	if (env && /[/\\]profiles[/\\][^/\\]+[/\\]agent$/.test(env.replace(/\\/g, "/"))) return undefined;
	return resolvePreProfileAgentDir(undefined, env);
}

let dirs = new DirResolver({
	agentDirOverride: resolveActiveAgentDirOverride(),
	profile: activeProfile,
});
/**
 * Snapshot of `ZETA_CODING_AGENT_DIR` from before the first named-profile
 * activation. Reset paths restore this value (or its absence) instead of
 * unconditionally deleting the env var. Without the snapshot, a process started
 * with `ZETA_CODING_AGENT_DIR=/custom` then `setProfile("work")` then
 * `setProfile(undefined)` would silently lose `/custom` and fall back to
 * `~/.zeta/agent`. Captured at module load — ignoring a profile-derived value
 * inherited from a parent's `setProfile` (see {@link resolvePreProfileAgentDir})
 * — and refreshed on `setAgentDir`, since that call is the user explicitly
 * redefining the baseline.
 */
let preProfileAgentDirEnv: string | undefined = resolvePreProfileAgentDir(
	activeProfile,
	process.env.ZETA_CODING_AGENT_DIR,
	activeProfile ?? readProfileFromEnvSafe(),
);
// Anchor home for the resolver. Captured at module load to stay stable across
// test mocks of `os.homedir()`. `getPluginsDir(home)` compares against this so
// production callers (`home === RESOLVER_HOME`) hit the XDG-aware resolver while
// tests passing a temp HOME short-circuit to a deterministic path.
const RESOLVER_HOME = os.homedir();

/**
 * Rebuild the dirs resolver from the current environment, reusing the profile
 * resolved at module load. Directory-affecting keys (XDG_*_HOME and, in default
 * mode, `ZETA_CODING_AGENT_DIR`) loaded from a profile/agent `.env` only reach
 * `process.env` *after* this module froze the resolver at import time, so
 * `env.ts` calls this once after applying its `.env` files. The agent `.env`
 * location derives from the profile name + home before this runs, so the
 * rebuild re-reads only the directory vars, never the profile selection. The
 * `preProfileAgentDirEnv` snapshot is intentionally left untouched.
 */
export function refreshDirsFromEnv(): void {
	dirs = new DirResolver({
		agentDirOverride: resolveActiveAgentDirOverride(),
		profile: activeProfile,
	});
}

// =============================================================================
// Root directories
// =============================================================================

/** Get the config root directory (~/.zeta). */
export function getConfigRootDir(): string {
	return dirs.configRoot;
}

/** Set the coding agent directory. Creates a fresh resolver, invalidating all cached paths. */
export function setAgentDir(dir: string): void {
	activeProfile = undefined;
	dirs = new DirResolver({ agentDirOverride: dir });
	process.env.ZETA_CODING_AGENT_DIR = dir;
	preProfileAgentDirEnv = dir;
	for (const key of PROFILE_ENV_KEYS) {
		delete process.env[key];
	}
}

/**
 * Test-only: reset the pre-profile `ZETA_CODING_AGENT_DIR` snapshot to whatever
 * the current environment looks like. Cross-suite test pollution can otherwise
 * leak a stale snapshot through `setAgentDir` and corrupt `setProfile(undefined)`
 * restore semantics. Production code MUST NOT call this — the snapshot's
 * lifecycle is owned by `setAgentDir` / `setProfile` and a runtime caller has
 * no business clearing it.
 */
export function __resetProfileSnapshotForTests(): void {
	preProfileAgentDirEnv = resolvePreProfileAgentDir(
		activeProfile,
		process.env.ZETA_CODING_AGENT_DIR,
		activeProfile ?? readProfileFromEnvSafe(),
	);
}

/**
 * Test-only: rebuild profile + directory state from the current process env.
 * Production code keeps the module-load profile stable; tests that mutate
 * `setAgentDir`/`setProfile` need an exact restore point after they put env vars
 * back.
 */
export function __resetDirsFromEnvForTests(): void {
	activeProfile = readProfileFromEnvSafe();
	__resetProfileSnapshotForTests();
	refreshDirsFromEnv();
}

/** Activate a named profile. Passing undefined or "default" returns to the default profile. */
export function setProfile(profile: string | undefined): void {
	const next = normalizeProfileName(profile);
	if (next && !activeProfile) {
		// First activation of a named profile in this process: snapshot the
		// current ZETA_CODING_AGENT_DIR so a later reset can restore the user's
		// explicit override. Subsequent profile switches keep the original
		// snapshot — the "pre-profile" baseline is the state before profiles
		// entered the picture, not the state between two activations.
		preProfileAgentDirEnv = resolveActiveAgentDirOverride();
	}
	activeProfile = next;
	if (activeProfile) {
		dirs = new DirResolver({ profile: activeProfile });
		process.env.ZETA_PROFILE = activeProfile;
		process.env.ZETA_CODING_AGENT_DIR = dirs.agentDir;
	} else {
		for (const key of PROFILE_ENV_KEYS) {
			delete process.env[key];
		}
		if (preProfileAgentDirEnv === undefined) {
			delete process.env.ZETA_CODING_AGENT_DIR;
		} else {
			process.env.ZETA_CODING_AGENT_DIR = preProfileAgentDirEnv;
		}
		dirs = new DirResolver({ agentDirOverride: preProfileAgentDirEnv });
	}
}

/** Get the active named profile. Undefined means the default profile. */
export function getActiveProfile(): string | undefined {
	return activeProfile;
}

/** Resolve the config root that backs a profile without activating it. */
export function getProfileRootDir(profile: string | undefined): string {
	return getProfileConfigRoot(normalizeProfileName(profile));
}
/** Get the agent config directory (~/.zeta/agent). */
export function getAgentDir(): string {
	return dirs.agentDir;
}

/** Get the project-local config directory (.zeta). */
export function getProjectAgentDir(cwd: string = getProjectDir()): string {
	return path.join(cwd, CONFIG_DIR_NAME);
}

// =============================================================================
// Config-root subdirectories (~/.zeta/*)
// =============================================================================

/** Get the reports directory (~/.zeta/reports). */
export function getReportsDir(): string {
	return dirs.rootSubdir("reports", "state");
}

/**
 * Get the self-update state directory (~/.zeta/update): the background
 * auto-update's status file and worker log, and the lock that keeps two
 * installs (`zetacode update`, auto-update) from running at once.
 */
export function getUpdateStateDir(): string {
	return dirs.rootSubdir("update", "state");
}

/**
 * Return a per-user directory (`<tmpdir>/<prefix>-<uid>`) under the OS temp dir.
 */
export function getTestTempDir(prefix: string): string {
	const uid = typeof process.getuid === "function" ? process.getuid() : os.userInfo().username;
	return path.join(os.tmpdir(), `${prefix}-${uid}`);
}

/**
 * Get the logs directory (~/.zeta/logs). `bun test` processes get
 * `<tmpdir>/zetacode-test-logs-<uid>` instead, so suites never write into the
 * developer's real logs; the uid suffix (as for the test session-owners dir)
 * keeps users of a shared `/tmp` from owning each other's directory.
 */
export function getLogsDir(): string {
	if (isBunTestRuntime()) {
		return getTestTempDir("zetacode-test-logs");
	}
	return dirs.rootSubdir("logs", "state");
}

/**
 * Local-timezone `YYYY-MM-DD` day key (zero-padded), formatted exactly like
 * the rotating log sink's file naming: log files are named `zeta.<day>.<pid>.log`
 * with the LOCAL day, not the UTC day `toISOString()` yields. Anything that
 * computes "today's" log path or matches same-day log files by name must use
 * this key, or between local midnight and UTC midnight it points at files that
 * do not exist (e.g. 00:00–08:00 in UTC+8).
 */
export function localDay(date: Date): string {
	return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** Get this process's dated log path (~/.zeta/logs/zeta.YYYY-MM-DD.PID.log, local-day named like the rotating sink). */
export function getLogPath(date = new Date(), pid = process.pid): string {
	return path.join(getLogsDir(), `${APP_NAME}.${localDay(date)}.${pid}.log`);
}

/**
 * Get the plugins directory (~/.zeta/plugins or its XDG equivalent).
 *
 * No-arg form (production callers) goes through the XDG-aware DirResolver so
 * reads and writes always agree. The optional `home` parameter is for test
 * isolation: when it differs from `os.homedir()` it short-circuits the resolver
 * and returns `<home>/<configDir>/plugins` so tests with a temp HOME get a
 * deterministic path. Passing `os.homedir()` explicitly is identical to the
 * no-arg form — XDG semantics are preserved.
 */
export function getPluginsDir(home?: string): string {
	if (home !== undefined && home !== RESOLVER_HOME) {
		return path.join(home, getConfigDirName(), "plugins");
	}
	return dirs.rootSubdir("plugins", "data");
}

/** Where npm installs packages (~/.zeta/plugins/node_modules). */
export function getPluginsNodeModules(home?: string): string {
	return path.join(getPluginsDir(home), "node_modules");
}

/** Plugin manifest (~/.zeta/plugins/package.json). */
export function getPluginsPackageJson(home?: string): string {
	return path.join(getPluginsDir(home), "package.json");
}

/**
 * Zeta plugin lockfile name. Every lockfile name in the tree comes from this
 * constant — a writer on one spelling and a reader on the other is what once
 * emptied `zetacode plugin list`.
 */
export const PLUGINS_LOCKFILE_CANONICAL = "zeta-plugins.lock.json";

/**
 * Plugin lock file (~/.zeta/plugins/zeta-plugins.lock.json) — the path every
 * writer targets and every reader asks for.
 *
 * It carries per-plugin runtime state (enabled flag, enabled features,
 * version).
 */
export function getPluginsLockfile(home?: string): string {
	return path.join(getPluginsDir(home), PLUGINS_LOCKFILE_CANONICAL);
}

/**
 * Normalize a plugin id into a safe single path segment (spec §4.2): lowercased,
 * every character outside `[a-z0-9._-]` (including `/` and `\`, so scoped npm
 * names like `@scope/name` collapse to `-scope-name`) replaced with `-`.
 * Guarantees the result cannot traverse: it never contains a separator, and
 * degenerate segments (`.`, `..`, empty) throw instead of escaping.
 */
export function normalizePluginId(pluginId: string): string {
	const normalized = pluginId.toLowerCase().replace(/[^a-z0-9._-]/g, "-");
	if (normalized.length === 0 || normalized === "." || normalized === "..") {
		throw new TypeError(`Invalid plugin id: "${pluginId}"`);
	}
	return normalized;
}

function getPluginTierDir(tier: "data" | "cache" | "state", pluginId: string, home?: string): string {
	return path.join(getPluginsDir(home), tier, normalizePluginId(pluginId));
}

/** Per-plugin persistent data dir (~/.zeta/plugins/data/<id>). User data: cleared on uninstall, kept across upgrades. */
export function getPluginDataDir(pluginId: string, home?: string): string {
	return getPluginTierDir("data", pluginId, home);
}

/** Per-plugin rebuildable cache dir (~/.zeta/plugins/cache/<id>). May be wiped by GC at any time. */
export function getPluginCacheDir(pluginId: string, home?: string): string {
	return getPluginTierDir("cache", pluginId, home);
}

/** Per-plugin runtime state dir (~/.zeta/plugins/state/<id>). Locks, cursors, migration markers. */
export function getPluginStateDir(pluginId: string, home?: string): string {
	return getPluginTierDir("state", pluginId, home);
}

/**
 * Adopt a legacy config file into its new home: one-shot best-effort copy
 * (spec §4.5). Copies only when the target does not exist yet and the legacy
 * file does; the legacy file is left in place for older versions sharing the
 * profile. Returns whether a copy happened this call. Opportunistic: a copy
 * race or unwritable target dir falls back to a fresh file at the new path.
 */
export function adoptLegacyFile(legacyPath: string, targetPath: string): boolean {
	if (targetPath === legacyPath) return false;
	try {
		if (fs.existsSync(targetPath) || !fs.existsSync(legacyPath)) return false;
		fs.mkdirSync(path.dirname(targetPath), { recursive: true });
		fs.copyFileSync(legacyPath, targetPath, fs.constants.COPYFILE_EXCL);
		return true;
	} catch {
		// Opportunistic: a copy race or unwritable XDG dir falls back to a fresh
		// file at the new path — the pre-adoption behavior.
		return false;
	}
}

/**
 * One-shot legacy migration with a marker file (spec §4.5, generalized):
 * the first call copies
 * `legacyPath` → `targetPath` (when legacy data exists) and writes a
 * `migratedAt` marker at `markerPath`; every later call is a no-op regardless
 * of filesystem state. Returns whether a copy happened this call.
 */
export function adoptLegacyFileOnce(legacyPath: string, targetPath: string, markerPath: string): boolean {
	try {
		if (fs.existsSync(markerPath)) return false;
		const adopted = adoptLegacyFile(legacyPath, targetPath);
		fs.mkdirSync(path.dirname(markerPath), { recursive: true });
		fs.writeFileSync(markerPath, `${JSON.stringify({ migratedAt: new Date().toISOString() })}\n`);
		return adopted;
	} catch {
		// Opportunistic: an unwritable marker dir must not crash callers; the
		// next run retries the migration (still idempotent via COPYFILE_EXCL).
		return false;
	}
}

/** Get the remote mount directory (~/.zeta/remote). */
export function getRemoteDir(): string {
	return dirs.rootSubdir("remote", "data");
}

/**
 * Expand a leading `~` and require an absolute result. Returns `undefined` for
 * empty/whitespace input or a path that is still relative after expansion.
 *
 * A worktree base is process-global and consumed by both creation
 * (PR checkout, task isolation) and cleanup (`zetacode worktree`). A relative value
 * would resolve against whatever cwd happened to launch `zeta`, so checkout and
 * cleanup could disagree — we refuse it rather than silently bind it to cwd.
 * Worktree bases and the natives directory are process-global: a worktree base
 * is consumed by both creation (PR checkout, task isolation) and cleanup
 * (`zetacode worktree`), and every launch extracts or loads the native addon from
 * the same natives directory. A relative value would resolve against whatever
 * cwd happened to launch `zetacode`, so those readers could disagree — we refuse it
 * rather than silently bind it to cwd.
 */
function resolveAbsoluteDir(value: string | undefined): string | undefined {
	const trimmed = value?.trim();
	if (!trimmed) return undefined;
	let p = trimmed;
	if (p === "~") p = os.homedir();
	else if (p.startsWith("~/") || p.startsWith("~\\")) p = os.homedir() + p.slice(1);
	return path.isAbsolute(p) ? path.normalize(p) : undefined;
}

let worktreesDirOverride: string | undefined;

/**
 * Relocate the base directory for agent-managed worktrees (PR checkouts, task
 * isolation, and `zetacode worktree` cleanup all read the same base). Driven by the
 * `worktree.base` setting in coding-agent; pass `undefined`/empty to clear and
 * fall back to `ZETA_WORKTREE_DIR` or the `~/.zeta/wt` default.
 *
 * `~` is expanded and a relative path is rejected (see {@link resolveAbsoluteDir}).
 * Returns the absolute path that took effect, or `undefined` if the input was
 * cleared or rejected — callers can warn on a non-empty input that returns
 * `undefined`.
 */
export function setWorktreesDir(dir: string | undefined): string | undefined {
	worktreesDirOverride = resolveAbsoluteDir(dir);
	return worktreesDirOverride;
}

/**
 * Get the agent-managed worktrees directory. Resolution order: the
 * `ZETA_WORKTREE_DIR` env var, then the {@link setWorktreesDir} override (the
 * `worktree.base` setting), then the `~/.zeta/wt` default. The env var and the
 * override are both `~`-expanded and must be absolute; a relative value is
 * ignored and resolution falls through.
 */
export function getWorktreesDir(): string {
	return resolveAbsoluteDir(process.env.ZETA_WORKTREE_DIR) ?? worktreesDirOverride ?? dirs.rootSubdir("wt", "data");
}

/** Get the SSH control socket directory (~/.zeta/ssh-control). */
export function getSshControlDir(): string {
	return dirs.rootSubdir("ssh-control", "state");
}

/** Get the remote host info directory (~/.zeta/remote-host). */
export function getRemoteHostDir(): string {
	return dirs.rootSubdir("remote-host", "data");
}

/** Get the managed Python venv directory (~/.zeta/python-env). */
export function getPythonEnvDir(): string {
	return dirs.rootSubdir("python-env", "data");
}

/** Get managed Ghidra installs, JDK, PyGhidra venv and Gradle cache (~/.zeta/ghidra). */
export function getGhidraDir(): string {
	return dirs.rootSubdir("ghidra", "data");
}

/** Get the shared Python gateway state directory (~/.zeta/agent/python-gateway; XDG default: $XDG_STATE_HOME/zeta/python-gateway). */
export function getPythonGatewayDir(): string {
	return dirs.agentSubdir(undefined, "python-gateway", "state");
}

/** Get the managed Antigravity CLI directory (~/.zeta/antigravity-cli): the `agy` binary and its isolated state. */
export function getAntigravityCliDir(): string {
	return dirs.rootSubdir("antigravity-cli", "data");
}

/** Get the puppeteer sandbox directory (~/.zeta/puppeteer). */
export function getPuppeteerDir(): string {
	return dirs.rootSubdir("puppeteer", "cache");
}

/**
 * Get where the WebKit browser engine's host executable is installed: `ABHost` (`ABHost.exe` on Windows)
 * in the ABKit engine directory `~/.o2/lib/abkit`.
 */
export function getWebKitHostPath(platform: NodeJS.Platform = process.platform): string {
	return path.join(os.homedir(), ".o2", "lib", "abkit", platform === "win32" ? "ABHost.exe" : "ABHost");
}

/** Get the browser relay extension install directory (~/.zeta/browser-relay). */
export function getBrowserRelayDir(): string {
	return dirs.rootSubdir("browser-relay", "data");
}

/** Get the install registry shared by every zeta profile and browser. */
export function getBrowserRelayInstallRegistryFile(): string {
	return dirs.baseRootSubdir(path.join("browser-relay", "installs.json"));
}

/** Get the profile root for Chromium browsers the browser tool spawns via `app.path` (~/.zeta/browser-profiles). */
export function getBrowserProfilesDir(): string {
	return dirs.rootSubdir("browser-profiles", "state");
}

/** Get DOCS_RS cache directory () */
export function getDocsRsCacheDir(): string {
	return dirs.rootSubdir("webcache", "cache");
}

/** Get the auto-QA grievances SQLite database path (~/.zeta/autoqa.db; XDG: $XDG_DATA_HOME/zeta/autoqa.db). */
export function getAutoQaDbPath(): string {
	return dirs.rootSubdir("autoqa.db", "data");
}
/**
 * Stable 7-character hex digest of an absolute filesystem path.
 *
 * Used to pack the project identity into a single short fs-safe segment
 * (e.g. PR-checkout and task-isolation worktree dirs under `~/.zeta/wt/`).
 * Bun.hash is non-cryptographic — collision space is ~2^28, which is fine
 * for naming a handful of repos on a single machine. Same input on the
 * same Bun runtime yields the same output.
 */
export function hashPath(absPath: string): string {
	return Bun.hash(path.resolve(absPath)).toString(16).padStart(16, "0").slice(-7);
}

/** Get the path to a single worktree directory (~/.zeta/wt/<segment>). */
export function getWorktreeDir(segment: string): string {
	return path.join(getWorktreesDir(), segment);
}

/**
 * Get the GitHub view cache database path (~/.zeta/cache/github-cache.db).
 * Honors the `ZETA_GITHUB_CACHE_DB` env var (`ZETA_GITHUB_CACHE_DB` kept as a
 * read alias) when set so tests can isolate the cache file without touching
 * the rest of the config root.
 */
export function getGithubCacheDbPath(): string {
	const override = readAliasedEnv("ZETA_GITHUB_CACHE_DB", "ZETA_GITHUB_CACHE_DB");
	if (override) return override;
	return dirs.rootSubdir(path.join("cache", "github-cache.db"), "cache");
}
/**
 * Get the conventional commit inference cache database path (~/.zeta/cache/commit-inference.db).
 * Honors `ZETA_COMMIT_CACHE_DB` (`ZETA_COMMIT_CACHE_DB` kept as a read alias)
 * so tests and operators can isolate the cache.
 */
export function getCommitCacheDbPath(): string {
	const override = readAliasedEnv("ZETA_COMMIT_CACHE_DB", "ZETA_COMMIT_CACHE_DB");
	if (override) return override;
	return dirs.rootSubdir(path.join("cache", "commit-inference.db"), "cache");
}

/**
 * Get the judgment answer cache database path (~/.zeta/cache/judgment-cache.db).
 * Honors `ZETA_JUDGMENT_CACHE_DB` (`ZETA_JUDGMENT_CACHE_DB` kept as a read
 * alias) so tests and operators can isolate the cache.
 */
export function getJudgmentCacheDbPath(): string {
	const override = readAliasedEnv("ZETA_JUDGMENT_CACHE_DB", "ZETA_JUDGMENT_CACHE_DB");
	if (override) return override;
	return dirs.rootSubdir(path.join("cache", "judgment-cache.db"), "cache");
}

/** Get the legacy Pi extension parse cache database path. */
export function getLegacyPiExtensionCacheDbPath(): string {
	return dirs.rootSubdir(path.join("cache", "legacy-pi-extension-cache.db"), "cache");
}

/**
 * Get the encrypted auth-broker snapshot cache path (~/.zeta/cache/auth-broker-snapshot.enc).
 * Honors the `ZETA_AUTH_BROKER_SNAPSHOT_CACHE` env var when set so tests and
 * operators can isolate or relocate the cache file.
 */
export function getAuthBrokerSnapshotCachePath(): string {
	const override = process.env.ZETA_AUTH_BROKER_SNAPSHOT_CACHE;
	if (override) return override;
	return dirs.rootSubdir(path.join("cache", "auth-broker-snapshot.enc"), "cache");
}

/**
 * Get the cached OpenAI Codex client version record
 * (~/.zeta/agent/codex-client-version.json; XDG default: $XDG_CACHE_HOME/zeta/codex-client-version.json).
 * It is a refetchable cache, not config, so it belongs under the cache dir.
 */
export function getCodexClientVersionPath(agentDir?: string): string {
	return dirs.agentSubdir(agentDir, "codex-client-version.json", "cache");
}

/** Get the commit-author avatar cache directory (~/.zeta/cache/avatars). */
export function getAvatarCacheDir(): string {
	return dirs.rootSubdir(path.join("cache", "avatars"), "cache");
}

/** Get the directory holding the `bun` stub a compiled zetacode appends to its JS eval kernel's PATH (~/.zeta/cache/bun-stub). */
export function getBunStubDir(): string {
	return dirs.rootSubdir(path.join("cache", "bun-stub"), "cache");
}

/** Get the local FastEmbed model cache directory (~/.zeta/cache/fastembed). */
export function getFastembedCacheDir(): string {
	return dirs.rootSubdir(path.join("cache", "fastembed"), "cache");
}

/** Get the on-demand fastembed runtime install root (~/.zeta/cache/fastembed-runtime). */
export function getFastembedRuntimeDir(): string {
	return dirs.rootSubdir(path.join("cache", "fastembed-runtime"), "cache");
}

/** Get the natives directory (~/.zeta/natives). */
/**
 * Get the directory the native addon loads downloaded tree-sitter wasm
 * grammars from (`<natives dir>/grammars`, `~/.zeta/natives/grammars`). The
 * natives loader configures the addon with the same path.
 */
export function getNativeGrammarsDir(): string {
	return path.join(getNativesDir(), "grammars");
}

/** Get the natives directory. ZETA_NATIVES_DIR overrides the usual cache root; relative values are ignored. */
export function getNativesDir(): string {
	return resolveAbsoluteDir(process.env.ZETA_NATIVES_DIR) ?? dirs.rootSubdir("natives", "cache");
}

/** Get the stats database path (~/.zeta/stats.db). */
export function getStatsDbPath(): string {
	return dirs.rootSubdir("stats.db", "data");
}

/**
 * Get the global team database path (~/.zeta/data/zeta.db).
 *
 * One database for every team, PM, repo binding, engineer and worktree. It
 * must never live inside a team root, a repository, or a workspace: markers
 * on disk are discovery hints, this file is the authority.
 */
export function getZetaDbPath(): string {
	return dirs.rootSubdir(path.join("data", "zeta.db"), "data");
}

/** Get the autoresearch state directory (~/.zeta/autoresearch). */
export function getAutoresearchDir(): string {
	return dirs.rootSubdir("autoresearch", "state");
}

/** Get the per-project autoresearch state directory (~/.zeta/autoresearch/<encoded-project>). */
export function getAutoresearchProjectDir(encodedProject: string): string {
	return path.join(getAutoresearchDir(), encodedProject);
}

/** Get the per-project autoresearch SQLite database path (~/.zeta/autoresearch/<encoded-project>.db). */
export function getAutoresearchDbPath(encodedProject: string): string {
	return path.join(getAutoresearchDir(), `${encodedProject}.db`);
}

/** Get the per-run artifact directory (~/.zeta/autoresearch/<encoded-project>/runs/<runId>). */
export function getAutoresearchRunDir(encodedProject: string, runId: number): string {
	return path.join(getAutoresearchProjectDir(encodedProject), "runs", String(runId).padStart(4, "0"));
}

/** Get the security-analysis state directory (~/.zeta/security). */
export function getSecurityDir(): string {
	return dirs.rootSubdir("security", "state");
}

/** Get one project's security-analysis state directory (~/.zeta/security/<project-key>). */
export function getSecurityProjectDir(projectKey: string): string {
	return path.join(getSecurityDir(), projectKey);
}

// =============================================================================
// Agent subdirectories (~/.zeta/agent/*)
// =============================================================================

/** Get the path to agent.db (SQLite database for settings and auth storage). */
export function getAgentDbPath(agentDir?: string): string {
	return dirs.agentSubdir(agentDir, "agent.db", "data");
}

/** Get the last-seen-changelog-version marker file (~/.zeta/agent/last-changelog-version). */
export function getLastChangelogVersionPath(agentDir?: string): string {
	return dirs.agentSubdir(agentDir, "last-changelog-version", "state");
}

/** Get the path to history.db (SQLite database for session history). */
export function getHistoryDbPath(agentDir?: string): string {
	return dirs.agentSubdir(agentDir, "history.db", "data");
}

/** Get the path to transcripts.db (full-text index of session transcripts). */
export function getTranscriptIndexDbPath(agentDir?: string): string {
	return dirs.agentSubdir(agentDir, "transcripts.db", "data");
}

/** Get the path to models.db (model cache database). */
export function getModelDbPath(agentDir?: string): string {
	return dirs.agentSubdir(agentDir, "models.db", "data");
}

/** Get the tiny title model cache directory (~/.zeta/agent/cache/tiny-models). */
export function getTinyModelsCacheDir(agentDir?: string): string {
	return dirs.agentSubdir(agentDir, path.join("cache", "tiny-models"), "cache");
}

/** Get the document conversion cache directory (~/.zeta/agent/cache/document-conversions; XDG default: $XDG_CACHE_HOME/zeta/cache/document-conversions). */
export function getDocumentConversionCacheDir(agentDir?: string): string {
	return dirs.agentSubdir(agentDir, path.join("cache", "document-conversions"), "cache");
}
/** Get the composer speculative cache database (~/.zeta/agent/cache/composer.db; XDG default: $XDG_CACHE_HOME/zeta/cache/composer.db). */
export function getComposerCacheDbPath(agentDir?: string): string {
	return dirs.agentSubdir(agentDir, path.join("cache", "composer.db"), "cache");
}
/** Get the skill descriptions database (~/.zeta/agent/skill-descriptions.db; XDG default: $XDG_DATA_HOME/zeta/skill-descriptions.db). */
export function getSkillDescriptionsDbPath(agentDir?: string): string {
	return dirs.agentSubdir(agentDir, "skill-descriptions.db", "data");
}
/** Get the text-predict engine state directory (~/.zeta/agent/predict/<method>; XDG default: $XDG_DATA_HOME/zeta/predict/<method>). Adopts legacy engine state on first XDG resolution. */
export function getPredictStateDir(agentDir: string | undefined, method: string): string {
	const subdir = path.join("predict", method);
	const stateDir = dirs.agentSubdir(agentDir, subdir, "data");
	adoptLegacyDir(path.join(agentDir ?? dirs.agentDir, subdir), stateDir);
	return stateDir;
}

/** Get the sessions directory (~/.zeta/agent/sessions). */
export function getSessionsDir(agentDir?: string): string {
	return dirs.agentSubdir(agentDir, "sessions", "data");
}

/** Get the content-addressed blob store directory (~/.zeta/agent/blobs). */
export function getBlobsDir(agentDir?: string): string {
	return dirs.agentSubdir(agentDir, "blobs", "data");
}

/** Get the custom themes directory (~/.zeta/agent/themes). */
export function getCustomThemesDir(agentDir?: string): string {
	return dirs.agentSubdir(agentDir, "themes");
}

/** Get the slash commands directory (~/.zeta/agent/commands). */
export function getCommandsDir(agentDir?: string): string {
	return dirs.agentSubdir(agentDir, "commands");
}

/** Get the prompts directory (~/.zeta/agent/prompts). */
export function getPromptsDir(agentDir?: string): string {
	return dirs.agentSubdir(agentDir, "prompts");
}

/** Get the user-level Python modules directory (~/.zeta/agent/modules). */
export function getAgentModulesDir(agentDir?: string): string {
	return dirs.agentSubdir(agentDir, "modules");
}

/** Get the memories directory (~/.zeta/agent/memories). */
export function getMemoriesDir(agentDir?: string): string {
	return dirs.agentSubdir(agentDir, "memories", "state");
}

/** Get the terminal sessions directory (~/.zeta/agent/terminal-sessions). */
export function getTerminalSessionsDir(agentDir?: string): string {
	return dirs.agentSubdir(agentDir, "terminal-sessions", "state");
}

/**
 * Get the persistent registry of custom session files
 * (~/.zeta/agent/custom-session-files). Each `--session-dir`/`--session`
 * transcript is recorded here as one marker file so storage GC can scan its
 * exact path after its terminal breadcrumb is overwritten by a later session.
 */
export function getCustomSessionFilesDir(agentDir?: string): string {
	return dirs.agentSubdir(agentDir, "custom-session-files", "state");
}

/** Get the crash log path (~/.zeta/agent/zeta-crash.log). */
export function getCrashLogPath(agentDir?: string): string {
	return dirs.agentSubdir(agentDir, "zeta-crash.log", "state");
}

/** Get the debug log path (~/.zeta/agent/zeta-debug.log). */
export function getDebugLogPath(agentDir?: string): string {
	return dirs.agentSubdir(agentDir, `${APP_NAME}-debug.log`, "state");
}

/**
 * Best-effort one-time copy of a legacy config-root file to its redirected XDG
 * location. Existing installs that enable XDG after the file was created keep
 * their data (e.g. a placeholder key whose loss would break deobfuscation of
 * persisted transcripts). The legacy file is left in place for older zeta
 * versions sharing the profile.
 */
function adoptLegacyFileViaStaging(legacyPath: string, targetPath: string): void {
	if (targetPath === legacyPath) return;
	try {
		if (fs.existsSync(targetPath) || !fs.existsSync(legacyPath)) return;
		fs.mkdirSync(path.dirname(targetPath), { recursive: true });
		fs.copyFileSync(legacyPath, targetPath, fs.constants.COPYFILE_EXCL);
	} catch {
		// Opportunistic: a copy race or unwritable XDG dir falls back to a fresh
		// file at the new path — the pre-adoption behavior.
	}
}

/**
 * Best-effort one-time copy of a legacy directory to its redirected XDG
 * location, so learned state survives enabling XDG. The copy is staged next to
 * the target and renamed into place, so a reader never sees a partial tree and
 * a concurrent adopter cannot clobber a finished one. The legacy directory is
 * left in place for older zeta versions sharing the profile.
 */
function adoptLegacyDir(legacyPath: string, targetPath: string): void {
	if (targetPath === legacyPath) return;
	const staging = `${targetPath}.adopt-${process.pid}`;
	try {
		if (fs.existsSync(targetPath) || !fs.statSync(legacyPath, { throwIfNoEntry: false })?.isDirectory()) return;
		fs.mkdirSync(path.dirname(targetPath), { recursive: true });
		fs.rmSync(staging, { recursive: true, force: true });
		fs.cpSync(legacyPath, staging, { recursive: true });
		fs.renameSync(staging, targetPath);
	} catch {
		// Opportunistic: a lost race or unwritable XDG dir falls back to fresh
		// state at the new path — the pre-adoption behavior.
		fs.rmSync(staging, { recursive: true, force: true });
	}
}

/** Get the secret placeholder key path (~/.zeta/agent/secret-placeholder.key; XDG default: $XDG_STATE_HOME/zeta/secret-placeholder.key). Adopts a legacy key on first XDG resolution. */
export function getSecretPlaceholderKeyPath(): string {
	const keyPath = dirs.agentSubdir(undefined, "secret-placeholder.key", "state");
	adoptLegacyFileViaStaging(path.join(dirs.agentDir, "secret-placeholder.key"), keyPath);
	return keyPath;
}

/** Directory holding the per-model tiny-worker sockets and logs (~/.zeta/run/tiny; XDG default: $XDG_STATE_HOME/zeta/run/tiny). */
export function getTinyWorkerRuntimeDir(): string {
	return dirs.rootSubdir(path.join("run", "tiny"), "state");
}

/** Directory holding the per-model mnemopi embedding server endpoints and logs (~/.zeta/run/mnemopi; XDG default: $XDG_STATE_HOME/zeta/run/mnemopi). */
export function getMnemopiEmbedRuntimeDir(): string {
	return dirs.rootSubdir(path.join("run", "mnemopi"), "state");
}

/** Runtime directory of the single per-user zeta daemon (~/.zeta/run/daemon; XDG default: $XDG_STATE_HOME/zeta/run/daemon). Shared across profiles; holds its socket, token, sqlite store and unit logs. */
export function getDaemonDir(): string {
	return dirs.baseRootSubdir(path.join("run", "daemon"), "state");
}

/** Root directory containing every per-project daemon runtime scope (~/.zeta/run/daemons; XDG default: $XDG_STATE_HOME/zeta/run/daemons). */
export function getDaemonRuntimeRoot(): string {
	return dirs.rootSubdir(path.join("run", "daemons"), "state");
}

/** Get the daemon runtime directory for a project (~/.zeta/run/daemons/<hash>; XDG default: $XDG_STATE_HOME/zeta/run/daemons/<hash>). */
export function getDaemonRuntimeDir(projectDir: string): string {
	const key = Bun.hash.wyhash(path.resolve(projectDir)).toString(16).padStart(16, "0");
	return path.join(getDaemonRuntimeRoot(), key);
}

/** Root directory containing every machine-global daemon service scope (~/.zeta/run/daemons/global; XDG default: $XDG_STATE_HOME/zeta/run/daemons/global). Shared across profiles. */
export function getGlobalDaemonRuntimeRoot(): string {
	return dirs.baseRootSubdir(path.join("run", "daemons", "global"), "state");
}

/** Get a profile-independent runtime directory for a machine-global daemon service. */
export function getGlobalDaemonRuntimeDir(service: string): string {
	if (!/^[a-z0-9][a-z0-9._-]*$/i.test(service)) {
		throw new Error(`Invalid global daemon service name: ${JSON.stringify(service)}`);
	}
	return path.join(getGlobalDaemonRuntimeRoot(), service);
}

/**
 * Directory naming session ownership leases (~/.zeta/run/session-owners; XDG
 * default: $XDG_STATE_HOME/zeta/run/session-owners). Shared across profiles:
 * every zetacode process that opens a session must meet the same lease.
 */
export function getSessionOwnersDir(): string {
	return dirs.baseRootSubdir(path.join("run", "session-owners"), "state");
}

/**
 * Directory naming IM account ownership leases (~/.zeta/run/channel-accounts;
 * XDG default: $XDG_STATE_HOME/zeta/run/channel-accounts). One lease per
 * external bot credential fingerprint, shared across profiles and config
 * roots so two processes can never long-poll the same external account.
 */
export function getChannelAccountsDir(): string {
	return dirs.baseRootSubdir(path.join("run", "channel-accounts"), "state");
}

/** Get the provider in-flight root directory (~/.zeta/run/provider-inflight; XDG default: $XDG_STATE_HOME/zeta/run/provider-inflight). */
export function getProviderInFlightRoot(): string {
	return dirs.rootSubdir(path.join("run", "provider-inflight"), "state");
}

/** Get the marketplaces registry path (~/.zeta/marketplaces.json; XDG default: $XDG_DATA_HOME/zeta/marketplaces.json). Adopts a legacy registry on first XDG resolution. */
export function getMarketplacesRegistryPath(): string {
	const registryPath = dirs.rootSubdir("marketplaces.json", "data");
	adoptLegacyFileViaStaging(path.join(dirs.configRoot, "marketplaces.json"), registryPath);
	return registryPath;
}

// =============================================================================
// Project subdirectories (.zeta/*)
// =============================================================================

/** Get the project-level Python modules directory (.zeta/modules). */
export function getProjectModulesDir(cwd: string = getProjectDir()): string {
	return path.join(getProjectAgentDir(cwd), "modules");
}

/** Get the project-level tracking directory (<project>/.zeta/tracking). */
export function getProjectTrackingDir(cwd: string = getProjectDir()): string {
	return path.join(getProjectAgentDir(cwd), "tracking");
}

/** Get the global tracking index path (~/.zeta/agent/tracking-index.json). */
export function getTrackingIndexPath(agentDir?: string): string {
	return path.join(agentDir ?? getAgentDir(), "tracking-index.json");
}

/** Get the project-level prompts directory (.zeta/prompts). */
export function getProjectPromptsDir(cwd: string = getProjectDir()): string {
	return path.join(getProjectAgentDir(cwd), "prompts");
}

/** Get the project-level plugin overrides path (.zeta/plugin-overrides.json). */
export function getProjectPluginOverridesPath(cwd: string = getProjectDir()): string {
	return path.join(getProjectAgentDir(cwd), "plugin-overrides.json");
}

// =============================================================================
// MCP config paths
// =============================================================================

/** Get the primary MCP config file path (first candidate). */
export function getMCPConfigPath(scope: "user" | "project", cwd: string = getProjectDir()): string {
	if (scope === "user") {
		return path.join(getAgentDir(), "mcp.json");
	}
	return path.join(getProjectAgentDir(cwd), "mcp.json");
}

/** Get the SSH config file path. */
export function getSSHConfigPath(scope: "user" | "project", cwd: string = getProjectDir()): string {
	if (scope === "user") {
		return path.join(getAgentDir(), "ssh.json");
	}
	return path.join(getProjectAgentDir(cwd), "ssh.json");
}

// =============================================================================
// Install identity
// =============================================================================

let cachedInstallId: string | null = null;

const INSTALL_ID_FILE = "install-id";
/**
 * Application label for usage attribution (`ZETA_APP_NAME`, with
 * `ZETA_APP_NAME` kept as a read alias), defaulting to `zeta`. Embedders that
 * drive zeta programmatically (robzeta, CI bots, …) set the env var so
 * broker-side per-client burn tracking can answer "what did app X use" instead
 * of folding everything into one install-wide bucket.
 */
export function getAppName(): string {
	const value = readAliasedEnv("ZETA_APP_NAME", "ZETA_APP_NAME");
	return value ? value : "zeta";
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Persistent per-install UUID stored at `~/.zeta/install-id`.
 *
 * Generated lazily on first call and persisted with `O_CREAT|O_EXCL` so
 * concurrent first-call races don't clobber each other (loser re-reads the
 * winner's id). Survives independently of agent state: deleting
 * `~/.zeta/agent/` does not regenerate it. Server-side dedup for grievance
 * pushes (and similar telemetry) keys on this id.
 *
 * Anchored to the base config root (`~/.zeta/install-id`) regardless of the
 * active profile: install identity is per-install, not per-profile, so every
 * profile shares one id and the global cache stays correct no matter the
 * profile / `getInstallId` call order.
 */
export function getInstallId(): string {
	if (cachedInstallId) return cachedInstallId;
	const filePath = path.join(getBaseConfigRoot(), INSTALL_ID_FILE);

	let observedInvalid = false;
	try {
		const existing = fs.readFileSync(filePath, "utf8").trim();
		if (UUID_RE.test(existing)) {
			cachedInstallId = existing;
			return existing;
		}
		// File present but unparseable — fall through and overwrite below.
		observedInvalid = existing.length > 0;
	} catch {}

	const next = crypto.randomUUID();
	try {
		fs.mkdirSync(path.dirname(filePath), { recursive: true });
		// If we already saw garbage in the file, unlink first so O_EXCL doesn't
		// trip on it. Ignored if the unlink races against another writer.
		if (observedInvalid) {
			try {
				fs.unlinkSync(filePath);
			} catch {}
		}
		const fd = fs.openSync(filePath, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600);
		try {
			fs.writeSync(fd, `${next}\n`);
		} finally {
			fs.closeSync(fd);
		}
	} catch (err) {
		// Lost the create race — re-read whatever the winner wrote.
		if ((err as NodeJS.ErrnoException).code === "EEXIST") {
			try {
				const existing = fs.readFileSync(filePath, "utf8").trim();
				if (UUID_RE.test(existing)) {
					cachedInstallId = existing;
					return existing;
				}
			} catch {}
		}
		// Any other failure: keep the generated id in-memory so the rest of
		// this process has a stable value; future processes will retry.
	}

	cachedInstallId = next;
	return next;
}

/** Test-only: clear cached install id. Never call from production code. */
export function __resetInstallIdCacheForTests(): void {
	cachedInstallId = null;
}
