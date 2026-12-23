/**
 * Web Gateway DTO types.
 *
 * Byte-compatible semantic port of the skill/plugin contracts from
 * `web-ui/lib/api-types.ts`. The gateway owns the runtime-side implementation
 * of the `/api/skills*` and `/api/plugins*` endpoints, so the web-ui must
 * never import zeta; these types keep both sides of the boundary in sync.
 */

/**
 * Agent id passed to the third-party `skills` CLI (`--agent`) when the web
 * panel installs or updates a skill. The value selects the install layout and
 * the CLI validates it against its own registry: zetacode is not a member (the CLI
 * answers "Invalid agents: omp" and installs nothing), while pi — this
 * project's upstream agent — targets `.agents/skills` (project) and
 * `~/.agents/skills` (global). Those are exactly the directories the `agents`
 * skill provider (`discovery/agents.ts`) walks and that the
 * `.skill-lock.json` reader (`skills-lock.ts`) annotates.
 */
export const SKILLS_CLI_AGENT = "pi";

export interface SkillSearchResult {
	package: string;
	installs: string;
	url: string;
}

export type SkillInstallScope = "global" | "project";

export interface SkillInstallInfo {
	package: string;
	scope: SkillInstallScope;
	source: string;
	sourceType?: string;
	skillsShUrl?: string;
	skillPath?: string;
	ref?: string;
	versionHash?: string;
	canCheckForUpdates: boolean;
}

export type SkillUpdateState = "up-to-date" | "update-available" | "unsupported" | "error";

export interface SkillUpdateResult {
	package: string;
	scope: SkillInstallScope;
	state: SkillUpdateState;
	currentVersion?: string;
	latestVersion?: string;
	message?: string;
}

export interface SkillInfo {
	name: string;
	description: string;
	filePath: string;
	baseDir: string;
	disableModelInvocation: boolean;
	sourceInfo: {
		source?: string;
		scope?: string;
	};
	install?: SkillInstallInfo;
}

export type PluginScope = "global" | "project";
export type PluginResourceKind = "extension" | "skill" | "prompt" | "theme";

export interface PluginResourceCounts {
	extensions: number;
	skills: number;
	prompts: number;
	themes: number;
}

export interface PluginDiagnostic {
	type: "warning" | "error";
	message: string;
	source?: string;
	path?: string;
}

export interface PluginResourceInfo {
	kind: PluginResourceKind;
	name: string;
	path: string;
	relativePath: string;
}

export interface PluginPackageInfo {
	source: string;
	scope: PluginScope;
	filtered: boolean;
	disabled: boolean;
	installedPath?: string;
	packageName?: string;
	version?: string;
	configuredVersion?: string;
	counts: PluginResourceCounts;
	resources: PluginResourceInfo[];
	status: "loaded" | "installed" | "missing" | "disabled";
}

/** How a Zeta-native plugin reached this machine. */
export type ZetaPluginSourceKind = "npm" | "marketplace" | "link" | "git";

/** One panel a plugin declares in `plugin.json` / `package.json#zeta.ui`. */
export interface ZetaPluginPanelInfo {
	id: string;
	title: string;
	kind: "list" | "form" | "chart" | "html";
}

/**
 * One plugin from the Zeta-native registry: the marketplace
 * `installed_plugins.json` plus the npm/git/link runtime lockfile, i.e. the
 * same store `zetacode plugin list` reads. `id` is the addressable key
 * (`name@marketplace` for marketplace installs, the package name otherwise).
 * Contribution lists are declarations from the package manifest, not
 * Runtime-registered tools.
 */
export interface ZetaPluginInfo {
	id: string;
	/** Display name from `plugin.json`, falling back to the package name. */
	name: string;
	version: string;
	sourceKind: ZetaPluginSourceKind;
	scope: "user" | "project";
	enabled: boolean;
	/** Set when an enabled project-scoped install overrides this user-scoped copy. */
	shadowedBy?: "project";
	toolItems: string[];
	commandItems: string[];
	hookItems: string[];
	panels: ZetaPluginPanelInfo[];
	/** Path-free installation problem, when there is one. */
	error?: string;
}

export interface PluginsResponse {
	packages: PluginPackageInfo[];
	/** The Zeta-native registry, independent of `settings.extensions`. */
	installed: ZetaPluginInfo[];
	totals: PluginResourceCounts;
	diagnostics: PluginDiagnostic[];
}
