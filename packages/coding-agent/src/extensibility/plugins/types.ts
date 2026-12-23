// =============================================================================
// Plugin Manifest Types (from the package.json zeta/pi field)
// =============================================================================

/**
 * Feature definition for selective plugin installation.
 * Features allow plugins to expose optional functionality.
 */
export interface PluginFeature {
	/** Human-readable description */
	description?: string;
	/** Whether this feature is enabled by default */
	default?: boolean;
	/** Additional extension entry points provided by this feature */
	extensions?: string[];
	/** Additional tool entry points provided by this feature */
	tools?: string[];
	/** Additional hook entry points provided by this feature */
	hooks?: string[];
	/** Additional command files provided by this feature */
	commands?: string[];
}

/**
 * Plugin manifest from the package.json `zeta`/`pi` field.
 */
export interface PluginManifest {
	/** Plugin display name (defaults to package name) */
	name?: string;
	/** Plugin version (copied from package.json version) */
	version: string;
	/** Human-readable description */
	description?: string;

	/** Entry point for base tools (relative path from package root) */
	tools?: string;
	/** Entry point for base hooks (relative path from package root) */
	hooks?: string;
	/** Extension entry points (relative paths from package root) */
	extensions?: string[];
	/** Command files (relative paths from package root) */
	commands?: string[];

	/** Feature definitions for selective installation */
	features?: Record<string, PluginFeature>;

	/** Settings schema for plugin configuration */
	settings?: Record<string, PluginSettingSchema>;

	/**
	 * Message catalogues exposed to this plugin's extensions as `ctx.t()`.
	 *
	 * Each value is a path (relative to the plugin root) to a flat
	 * `Record<string, string>` JSON file. Declaring an entry overrides the
	 * conventional `locales/<tag>.json` location; omitting this field entirely
	 * falls back to those conventional files when they exist.
	 */
	locales?: PluginLocalePaths;

	/**
	 * Declarative UI: the panels a host with a native renderer may draw.
	 *
	 * A panel is either declarative (`list`/`form`/`chart`, data from one tool
	 * call the host makes) or a web page (`html`, the plugin's own file served
	 * by the web-ui page host). The native renderer is the desktop's property:
	 * the manifest only says *what* to render, never how — so a plugin written
	 * in any language gets a native panel exactly when its panel is
	 * declarative.
	 *
	 * Omitting `ui` keeps a plugin byte-for-byte what it is today: no panel,
	 * no rendering path.
	 */
	ui?: PluginUi;
}

/** Catalogue file paths per host language for a plugin's `ctx.t()` strings. */
export interface PluginLocalePaths {
	zh?: string;
	en?: string;
}

/**
 * The `ui` block of a plugin manifest: what the host may draw for this plugin.
 */
export interface PluginUi {
	/** Panels in declaration order; the host shows them in that order. */
	panels?: PluginPanel[];
}

/**
 * How a declarative panel gets its data: one tool call the host makes.
 *
 * A tool call — not an HTTP route — because the data producer already exists
 * as a tool registration, and because a panel must render without `zetacode
 * serve` running (the desktop's layer contract: front ends do not depend on
 * the HTTP adapter). The gateway stays the browser's path to the same plugin;
 * it is not a prerequisite for the desktop's own panels.
 */
export interface PluginPanelToolSource {
	/** Name of the tool the plugin registers (e.g. `example_panel_data`). */
	tool: string;
	/** Arguments passed to that tool; omitted means `{}`. */
	args?: Record<string, unknown>;
}

/** Panel kinds the native renderer understands. */
export type PluginPanelKind = "list" | "form" | "chart" | "html";

/** The fields every panel declares. */
interface PluginPanelBase {
	/** Stable id, `[a-z0-9][a-z0-9-]*`, unique within the plugin. */
	id: string;
	/** Panel head text, already localized by the plugin when it has locales. */
	title: string;
}

/** A table: one row per result, one cell per declared column. */
export interface PluginListPanel extends PluginPanelBase {
	kind: "list";
	source: PluginPanelToolSource;
	/** Ordered keys, one column each; omitted means the row's own key order. */
	columns?: string[];
}

/** A read-only key/value form: labels the host draws, values from the tool. */
export interface PluginFormPanel extends PluginPanelBase {
	kind: "form";
	source: PluginPanelToolSource;
}

/** A bar chart over `{ label, value }` points. */
export interface PluginChartPanel extends PluginPanelBase {
	kind: "chart";
	source: PluginPanelToolSource;
}

/**
 * A web page: the host opens `/plugins/view/<plugin>/<path>` for this plugin.
 *
 * `entry` is the page path the gateway already serves (`/api/plugin-assets/`
 * serves the same package file), so an html panel adds no second URL scheme —
 * it points at the one that exists.
 */
export interface PluginHtmlPanel extends PluginPanelBase {
	kind: "html";
	/** Path to the `.html` file inside the plugin package, POSIX separators. */
	entry: string;
}

/** One declared panel. */
export type PluginPanel = PluginListPanel | PluginFormPanel | PluginChartPanel | PluginHtmlPanel;

/** Kinds whose data comes from a tool call (`source`). */
export const PLUGIN_DECLARATIVE_PANEL_KINDS = ["list", "form", "chart"] as const;

/** Every panel kind a manifest may declare. */
export const PLUGIN_PANEL_KINDS = [...PLUGIN_DECLARATIVE_PANEL_KINDS, "html"] as const;

/**
 * The `package.json` keys a plugin may declare its manifest under, most
 * specific first: Zeta's own `zeta` key, then the legacy `pi` spelling kept so
 * an older extension package still loads. Every manifest reader — session
 * loading, listing, installation, extension-directory resolution, discovery —
 * goes through {@link readPluginManifest} so the accepted set cannot drift
 * between the surface that lists a plugin and the surface that loads it.
 */
export const PLUGIN_MANIFEST_KEYS = ["zeta", "pi"] as const;

/** One of {@link PLUGIN_MANIFEST_KEYS}. */
export type PluginManifestKey = (typeof PLUGIN_MANIFEST_KEYS)[number];

/** A package.json carrying any of {@link PLUGIN_MANIFEST_KEYS}. */
export type PluginPackageJson = Partial<Record<PluginManifestKey, PluginManifest>>;

/**
 * The manifest block of a plugin's `package.json`, or `undefined` when the
 * package ships none (and is therefore not a plugin). Key order is
 * {@link PLUGIN_MANIFEST_KEYS}: a package declaring both `zeta` and `pi` is
 * read as a Zeta plugin.
 *
 * Generic over the block shape so a caller that reads only part of a manifest
 * (discovery reads `extensions`) still shares the key list and its order.
 */
export function readPluginManifest<M = PluginManifest>(
	pkg: Partial<Record<PluginManifestKey, M>> | null | undefined,
): M | undefined {
	if (!pkg) return undefined;
	for (const key of PLUGIN_MANIFEST_KEYS) {
		const manifest = pkg[key];
		if (manifest) return manifest;
	}
	return undefined;
}

// =============================================================================
// Plugin Settings Schema Types
// =============================================================================

export type PluginSettingType = "string" | "number" | "boolean" | "enum";

interface PluginSettingBase {
	/** Setting type */
	type: PluginSettingType;
	/** Human-readable description */
	description?: string;
	/** If true, mask value in UI and logs */
	secret?: boolean;
	/** Environment variable to use as fallback value */
	env?: string;
}

export interface StringSetting extends PluginSettingBase {
	type: "string";
	default?: string;
}

export interface NumberSetting extends PluginSettingBase {
	type: "number";
	default?: number;
	min?: number;
	max?: number;
	step?: number;
}

export interface BooleanSetting extends PluginSettingBase {
	type: "boolean";
	default?: boolean;
}

export interface EnumSetting extends PluginSettingBase {
	type: "enum";
	/** Allowed values */
	values: string[];
	default?: string;
}

export type PluginSettingSchema = StringSetting | NumberSetting | BooleanSetting | EnumSetting;

// =============================================================================
// Installed Plugin Types
// =============================================================================

/**
 * Host-managed per-plugin storage roots (spec §4.3). The host creates the
 * three directories lazily when the plugin is loaded; plugins must write
 * only inside them (or project-local `.zeta/`), never elsewhere under
 * `~/.zeta` (§4.4).
 */
export interface PluginStorage {
	/** Persistent user data. Cleared on uninstall, kept across upgrades. */
	dataDir: string;
	/** Rebuildable cache. May be wiped by GC at any time. */
	cacheDir: string;
	/** Runtime state (locks, cursors, migration markers). */
	stateDir: string;
}

/**
 * Represents an installed plugin with full metadata.
 */
export interface InstalledPlugin {
	/** npm package name */
	name: string;
	/** Installed version */
	version: string;
	/** Absolute path to package directory */
	path: string;
	/** Parsed zeta/pi manifest */
	manifest: PluginManifest;
	/**
	 * Enabled features:
	 * - null: use defaults (all features with default: true)
	 * - string[]: specific features enabled
	 */
	enabledFeatures: string[] | null;
	/** Whether the plugin is enabled */
	enabled: boolean;
	/** Live-session owner when the plugin was installed for one session only. */
	sessionId?: string;
	/** Host-managed storage roots for this plugin (spec §4.3). */
	storage?: PluginStorage;
}

// =============================================================================
// Runtime Config Types (stored in zeta-plugins.lock.json)
// =============================================================================

/**
 * Per-plugin runtime state stored in lock file.
 */
export interface PluginRuntimeState {
	/** Installed version */
	version: string;
	/** Enabled features (null = defaults) */
	enabledFeatures: string[] | null;
	/** Whether the plugin is enabled */
	enabled: boolean;
	/**
	 * Live-session owner when the plugin was installed for one session only.
	 * Entries without this field are global and visible to every session.
	 */
	sessionId?: string;
}

/**
 * Runtime configuration persisted to zeta-plugins.lock.json.
 * Tracks plugin states and settings across sessions.
 */
export interface PluginRuntimeConfig {
	/** Plugin states keyed by package name */
	plugins: Record<string, PluginRuntimeState>;
	/** Plugin settings keyed by package name, then setting key */
	settings: Record<string, Record<string, unknown>>;
}

// =============================================================================
// Project Override Types
// =============================================================================

/**
 * Project-local plugin overrides (stored in .zeta/plugin-overrides.json).
 * Allows per-project plugin configuration without modifying global state.
 */
export interface ProjectPluginOverrides {
	/** Plugins to disable in this project */
	disabled?: string[];
	/** Per-plugin feature overrides */
	features?: Record<string, string[]>;
	/** Per-plugin setting overrides */
	settings?: Record<string, Record<string, unknown>>;
}

// =============================================================================
// Doctor Types
// =============================================================================

export interface DoctorCheck {
	/** Check identifier */
	name: string;
	/** Check result status */
	status: "ok" | "warning" | "error";
	/** Human-readable message */
	message: string;
	/** Whether --fix resolved this issue */
	fixed?: boolean;
}

// =============================================================================
// Install Options Types
// =============================================================================

export interface InstallOptions {
	/** Overwrite existing without prompting */
	force?: boolean;
	/** Preview changes without applying */
	dryRun?: boolean;
	/**
	 * Runtime state to keep instead of the fresh-install default (enabled, default
	 * features). Used by upgrades so the lock file is written once, inside the
	 * install's rollback scope. Features no longer offered by the new version drop out.
	 */
	preserveState?: Pick<PluginRuntimeState, "enabled" | "enabledFeatures">;
}

export interface DoctorOptions {
	/** Attempt automatic fixes */
	fix?: boolean;
}
