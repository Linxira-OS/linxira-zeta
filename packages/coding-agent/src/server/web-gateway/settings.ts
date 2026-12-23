/**
 * Web Gateway settings handlers.
 *
 * GET /api/settings — schema metadata + current values for the web-ui
 * settings panel. The payload mirrors the CLI `/settings` surface (driven by
 * `settings-schema.ts` + `modes/components/settings-defs.ts`) so the panel
 * shows exactly what the CLI shows: 10 tabs, TAB_GROUPS ordering, the same 6
 * control types, condition-gated visibility, and credential masking.
 *
 * PUT /api/settings — persist a single setting through the same channel the
 * CLI uses (`Settings.set()` + `flush()`), so the next CLI/desktop session
 * sees the change without a restart. The write itself goes through an isolated
 * instance (it must not replay this process's runtime overrides into the file),
 * then the process-global instance and every live session re-read the layers —
 * a `serve` process holds both, so a saved value reaches the running session
 * immediately.
 *
 * GET reads with the caller's `x-zeta-cwd`, so the panel shows the effective
 * value for the workspace it is editing, project overrides included; PUT echoes
 * `provenance`/`overriddenBy` so the panel can flag a shadowing project layer.
 */

import { cfgAdvisorEnabled } from "../../advisor/settings";
import { detectInstallForm } from "../../autostart/install-form";
import { cfgAutolearnEnabled } from "../../autolearn/settings";
import { cfgDefaultThinkingLevel, cfgRetryUsageAwareFallback } from "../../session/settings";
import { cfgMemoryBackend } from "../../memory-backend/settings";
import { cfgPlanEnabled } from "../../plan-mode/settings";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { randomUUID } from "node:crypto";
import { YAML } from "bun";
import { getAgentDir, getProjectAgentDir } from "@linxiraos/pi-utils/dirs";
import { resolveYamlConfigReadPath } from "@linxiraos/pi-utils/yaml-config";
import { replaceFileAtomically } from "../../utils/atomic-file";
import { reloadLiveSettingsInstances, Settings, type SettingProvenance } from "../../config/settings";
import { SETTING_TABS, TAB_GROUPS, type SettingTab, type SubmenuOption } from "../../config/settings-defs";
import {
	getDefault,
	getEnumValues,
	getPathsForTab,
	getType,
	getUi,
	isCredential,
	SETTINGS_SCHEMA,
	type SettingPath,
} from "../../config/settings-schema";
import { orderedSettings } from "../../config/all-settings";
import { type AnySetting, lookup } from "../../config/registry";
import { ZH_GROUP_LABELS, ZH_OPTION_TEXTS, ZH_SETTING_TEXTS, ZH_TAB_LABELS } from "../../config/settings-zh";
import { getSharedAuthStorage, refreshSharedModelRegistry } from "./auth";
import { WebConfig } from "../../config/web-config";
import { publishStateInvalidation } from "../state-invalidation";

function json(data: unknown, status = 200): Response {
	return Response.json(data, { status });
}

/**
 * Every schema path, in declaration order — used for PUT path validation.
 * Computed lazily so the first PUT request pays for the scan once; the schema
 * module is fully evaluated by then regardless of import order.
 */
let knownPaths: SettingPath[] | null = null;

function isKnownSettingPath(value: unknown): value is SettingPath {
	if (typeof value !== "string") return false;
	if (knownPaths === null) {
		// v18.3.1 moved the schema into the distributed registry; the retained
		// settings-schema only carries the Zeta-owned keys now. Union both so the
		// panel keeps listing the local extensions alongside the registered ones.
		const ids = orderedSettings().map(setting => setting.id);
		knownPaths = [...new Set([...ids, ...(Object.keys(SETTINGS_SCHEMA) as SettingPath[])])] as SettingPath[];
	}
	return knownPaths.includes(value as SettingPath);
}

/**
 * Read one setting by dotted path. v18.3.1 removed `Settings.get(path)`; the
 * registry is the only place a value can come from now. Unknown paths read as
 * undefined so a stale caller cannot crash the panel.
 */
function readSetting(settings: Settings, path: SettingPath): unknown {
	return lookup(path)?.get(settings);
}

// ═══════════════════════════════════════════════════════════════════════════
// Response DTOs
// ═══════════════════════════════════════════════════════════════════════════

export type SettingsControlType =
	| "boolean"
	| "enum"
	| "submenu"
	| "text"
	| "providerLimits"
	| "modelRoles"
	| "multiselect";

export interface SettingsTabDto {
	id: SettingTab;
	label: string;
}

export interface SettingsOptionDto {
	value: string;
	label: string;
	description?: string;
}

export interface SettingsEntryDto {
	path: SettingPath;
	type: SettingsControlType;
	label: string;
	description?: string;
	tab: SettingTab;
	group?: string;
	/** Current effective value; masked as "••••" for credentials. */
	value: unknown;
	default?: unknown;
	/** Only for credentials — the value is masked and must never be revealed. */
	secret?: boolean;
	/** Submenu/multiselect choices, localized. */
	options?: SettingsOptionDto[];
	/** Condition result; `false` hides the row in the panel. */
	visible: boolean;
	/** For `enum` controls: the raw value list. */
	values?: string[];
}

export interface SettingsResponseDto {
	tabs: SettingsTabDto[];
	/** Localized group headings per tab, in TAB_GROUPS order. */
	groups: Record<SettingTab, string[]>;
	settings: SettingsEntryDto[];
}

// ═══════════════════════════════════════════════════════════════════════════
// Condition Predicates
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Visibility predicates ported from `modes/components/settings-defs.ts`.
 * They read effective values off the isolated Settings instance, so the web
 * panel and the CLI agree on what is shown.
 *
 * `hasImageProtocol` is terminal-only and can never be true in the web
 * gateway, mirroring `!!TERMINAL.imageProtocol` in a process with no TUI.
 *
 * A `ui.condition` name missing from this map resolves to always-visible —
 * the same fallback the CLI defs layer applies for unknown names.
 */
type SettingsCondition = (settings: Settings) => boolean;

const CONDITIONS: Record<string, SettingsCondition> = {
	hasImageProtocol: () => false,
	advisorEnabled: settings => cfgAdvisorEnabled.get(settings) === true,
	hindsightActive: settings => cfgMemoryBackend.get(settings) === "hindsight",
	mnemopiActive: settings => cfgMemoryBackend.get(settings) === "mnemopi",
	autolearnActive: settings => cfgAutolearnEnabled.get(settings) === true,
	autoThinkingActive: settings => cfgDefaultThinkingLevel.get(settings) === "auto",
	usageAwareFallbackEnabled: settings => cfgRetryUsageAwareFallback.get(settings) === true,
	planModeEnabled: settings => cfgPlanEnabled.get(settings),
};

// ═══════════════════════════════════════════════════════════════════════════
// Schema to DTO Conversion
// ═══════════════════════════════════════════════════════════════════════════

function localizedOptions(path: SettingPath, options: ReadonlyArray<SubmenuOption>, zh: boolean): SettingsOptionDto[] {
	return options.map(option => {
		const texts = zh ? ZH_OPTION_TEXTS[`${path}::${option.value}`] : undefined;
		return {
			value: option.value,
			label: texts?.label ?? option.label,
			description: texts?.description ?? option.description,
		};
	});
}

interface EntryBase {
	path: SettingPath;
	label: string;
	description: string;
	tab: SettingTab;
	group?: string;
	visible: boolean;
}

/**
 * Map one schema entry to a panel DTO. Mirrors `pathToSettingDef` in
 * `modes/components/settings-defs.ts`: number/array settings without
 * `ui.options` have no control representation and are skipped, records map to
 * `providerLimits` only for `providers.maxInFlightRequests` (other records
 * render as plain text, exactly like the CLI's text editor row).
 */
function pathToEntry(path: SettingPath, settings: Settings, zh: boolean): SettingsEntryDto | null {
	const ui = getUi(path);
	if (!ui) return null;

	const texts = zh ? ZH_SETTING_TEXTS[path] : undefined;
	const base: EntryBase = {
		path,
		label: texts?.label ?? ui.label,
		description: texts?.description ?? ui.description,
		tab: ui.tab,
		group: zh && ui.group ? (ZH_GROUP_LABELS[ui.group] ?? ui.group) : ui.group,
		visible: ui.condition ? (CONDITIONS[ui.condition]?.(settings) ?? true) : true,
	};

	const schemaType = getType(path);

	if (schemaType === "boolean") {
		return { ...base, type: "boolean", value: readSetting(settings, path), default: getDefault(path) };
	}

	const options = ui.options;

	if (schemaType === "enum") {
		if (options === undefined) {
			return {
				...base,
				type: "enum",
				values: [...(getEnumValues(path) ?? [])],
				value: readSetting(settings, path),
				default: getDefault(path),
			};
		}
		// "runtime" is not a valid sentinel for enums — schema types prevent
		// this, but treat defensively as an empty submenu.
		return {
			...base,
			type: "submenu",
			options: options === "runtime" ? [] : localizedOptions(path, options, zh),
			value: readSetting(settings, path),
			default: getDefault(path),
		};
	}

	if (schemaType === "number") {
		// Numbers without options are intentionally hidden from the UI.
		if (!options || options === "runtime") return null;
		return {
			...base,
			type: "submenu",
			options: localizedOptions(path, options, zh),
			value: readSetting(settings, path),
			default: getDefault(path),
		};
	}

	if (schemaType === "string") {
		if (options === "runtime") {
			// Choice list is populated by the runtime layer (theme registry, …);
			// the panel renders an empty submenu like the CLI does.
			return {
				...base,
				type: "submenu",
				options: [],
				value: readSetting(settings, path),
				default: getDefault(path),
			};
		}
		if (options) {
			return {
				...base,
				type: "submenu",
				options: localizedOptions(path, options, zh),
				value: readSetting(settings, path),
				default: getDefault(path),
			};
		}
		// One classification drives both surfaces: a credential masks here too,
		// so the panel cannot display a value only the CLI knows to redact.
		const secret = isCredential(path);
		return {
			...base,
			type: "text",
			secret,
			value: secret ? "••••" : readSetting(settings, path),
			default: getDefault(path),
		};
	}

	if (schemaType === "array") {
		// Arrays without declared options stay config-file only.
		if (!options || options === "runtime") return null;
		return {
			...base,
			type: "multiselect",
			options: localizedOptions(path, options, zh),
			value: readSetting(settings, path),
			default: getDefault(path),
		};
	}

	if (path === "providers.maxInFlightRequests") {
		return { ...base, type: "providerLimits", value: readSetting(settings, path), default: getDefault(path) };
	}

	if (path === "modelRoles") {
		return { ...base, type: "modelRoles", value: readSetting(settings, path), default: getDefault(path) };
	}

	return { ...base, type: "text", secret: false, value: readSetting(settings, path), default: getDefault(path) };
}

/** Group rank for TAB_GROUPS ordering; ungrouped settings sort first. */
function groupRank(entry: SettingsEntryDto, order: readonly string[]): number {
	const rawGroup = getUi(entry.path)?.group;
	if (!rawGroup) return -1;
	const index = order.indexOf(rawGroup);
	return index >= 0 ? index : order.length;
}

// ═══════════════════════════════════════════════════════════════════════════
// Handlers
// ═══════════════════════════════════════════════════════════════════════════

/**
 * GET /api/settings — full panel payload. `?lang=zh` (or an `Accept-Language`
 * header starting "zh") localizes tab/group/label/description/option text via
 * the zh overlay maps; any key missing from the overlay falls back to the
 * schema English text.
 */
/**
 * GET/PUT /api/settings/raw — the raw YAML layer editor.
 *
 * This stays in the settings family: one writer (the same isolated Settings
 * instance and live-reload path as PUT /api/settings), Bun's YAML parser (the
 * one Settings uses), an atomic temp+rename, and a `.bak` of the previous file.
 * Invalid YAML or a non-mapping document is rejected before anything is written.
 */
export type RawSettingsScope = "global" | "project";
const RAW_SETTINGS_PRECEDENCE = ["runtime", "overlay", "project", "global", "default"] as const;

function rawSettingsPath(scope: RawSettingsScope, cwd: string): string {
	return scope === "project"
		? path.join(getProjectAgentDir(cwd), "config.yml")
		: resolveYamlConfigReadPath(path.join(getAgentDir(), "config.yml"));
}

function parseRawSettings(contents: string): Record<string, unknown> {
	const parsed: unknown = YAML.parse(contents);
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new Error("config must be a YAML mapping");
	}
	return parsed as Record<string, unknown>;
}

export async function handleSettingsRawGet(req: Request): Promise<Response> {
	if (req.method !== "GET") return json({ error: "Method not allowed" }, 405);
	const url = new URL(req.url);
	const scope = url.searchParams.get("scope") === "project" ? "project" : "global";
	const cwd = req.headers.get("x-zeta-cwd") ?? process.cwd();
	const file = rawSettingsPath(scope, cwd);
	let contents = "";
	let exists = false;
	try {
		contents = await fs.readFile(file, "utf8");
		exists = true;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
			return json({ error: error instanceof Error ? error.message : String(error) }, 500);
		}
	}
	return json({ scope, path: file, contents, exists, precedence: RAW_SETTINGS_PRECEDENCE });
}

export async function handleSettingsRawPut(req: Request): Promise<Response> {
	if (req.method !== "PUT") return json({ error: "Method not allowed" }, 405);
	try {
		const body = (await req.json()) as { scope?: unknown; contents?: unknown };
		const scope: RawSettingsScope = body.scope === "project" ? "project" : "global";
		if (typeof body.contents !== "string") return json({ error: "contents must be a string" }, 400);
		// Validate with the same parser Settings uses; nothing is written on failure.
		try {
			parseRawSettings(body.contents);
		} catch (error) {
			return json({ error: error instanceof Error ? error.message : String(error) }, 400);
		}

		const cwd = req.headers.get("x-zeta-cwd") ?? process.cwd();
		const file = rawSettingsPath(scope, cwd);
		await fs.mkdir(path.dirname(file), { recursive: true });
		const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
		await fs.writeFile(temp, body.contents, { mode: 0o600, flag: "wx" });
		let backupPath: string | undefined;
		try {
			backupPath = `${file}.bak`;
			await fs.copyFile(file, backupPath);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
			backupPath = undefined;
		}
		try {
			await replaceFileAtomically(temp, file);
		} finally {
			await fs.rm(temp, { force: true }).catch(() => {});
		}
		await reloadLiveSettingsInstances();
		await refreshSharedModelRegistry(true);
		publishStateInvalidation({ domain: "settings", scope, cwd, detail: "settings.raw" });
		return json({
			ok: true,
			scope,
			path: file,
			...(backupPath ? { backupPath } : {}),
			precedence: RAW_SETTINGS_PRECEDENCE,
		});
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return json({ error: message }, /YAML|mapping|contents/.test(message) ? 400 : 500);
	}
}

export async function handleSettingsGet(req: Request): Promise<Response> {
	try {
		const url = new URL(req.url);
		const lang = url.searchParams.get("lang");
		const acceptLanguage = req.headers.get("accept-language") ?? "";
		const zh = lang === "zh" || (lang === null && acceptLanguage.toLowerCase().startsWith("zh"));

		const cwd = req.headers.get("x-zeta-cwd") ?? process.cwd();
		const agentDir = getAgentDir();
		const settings = await Settings.loadIsolated({ cwd, agentDir });

		const tabs: SettingsTabDto[] = SETTING_TABS.map(tab => ({
			id: tab,
			label: zh ? (ZH_TAB_LABELS[tab] ?? tab) : tab,
		}));

		const groups = Object.fromEntries(
			SETTING_TABS.map(tab => [tab, TAB_GROUPS[tab].map(group => (zh ? (ZH_GROUP_LABELS[group] ?? group) : group))]),
		) as Record<SettingTab, string[]>;

		const settingsList: SettingsEntryDto[] = [];
		// Backend lifecycle decisions are global-only; the panel shows the
		// global layer so a project override can never masquerade as the value
		// the installed unit will consult.
		const globalBackend = settings.getGlobalSettings() as {
			backend?: { autostart?: unknown; enabled?: unknown; workspace?: unknown };
		};
		const globalBackendValues: Record<string, unknown> = {
			"backend.autostart": globalBackend.backend?.autostart === true,
			"backend.enabled": globalBackend.backend?.enabled !== false,
			"backend.workspace":
				typeof globalBackend.backend?.workspace === "string" ? globalBackend.backend.workspace : "",
		};
		for (const tab of SETTING_TABS) {
			const order = TAB_GROUPS[tab];
			const entries = getPathsForTab(tab)
				.map(path => pathToEntry(path, settings, zh))
				.filter((entry): entry is SettingsEntryDto => entry !== null)
				.map(entry =>
					entry.path in globalBackendValues ? { ...entry, value: globalBackendValues[entry.path] } : entry,
				)
				.sort((a, b) => groupRank(a, order) - groupRank(b, order));
			settingsList.push(...entries);
		}

		// Autostart is a bundled-app capability: the npm/source form must not
		// offer a checkbox that cannot install anything. Same detector as the
		// installer refusal and `daemon status`.
		const filtered =
			detectInstallForm() === "bundled"
				? settingsList
				: settingsList.filter(entry => entry.path !== "backend.autostart");

		return json({ tabs, groups, settings: filtered });
	} catch (error) {
		return json({ error: error instanceof Error ? error.message : String(error) }, 500);
	}
}

/**
 * GET /api/settings/values?path=a&path=b — the current value of any REGISTERED
 * setting, with or without `ui` metadata.
 *
 * The panel payload (`GET /api/settings`) is a UI document: it lists only rows
 * the panel can render. Callers that compose state instead of rendering it —
 * the Pages host toggling one entry of `disabledProviders`, or carrying the
 * user's `cycleOrder` into a read model — need the stored value even when the
 * row is intentionally hidden. Unknown paths answer `null`.
 */
export async function handleSettingsValuesGet(req: Request): Promise<Response> {
	if (req.method !== "GET") return json({ error: "Method not allowed" }, 405);
	const url = new URL(req.url);
	const paths = url.searchParams.getAll("path");
	if (paths.length === 0) return json({ error: "path query parameter is required" }, 400);
	try {
		const cwd = req.headers.get("x-zeta-cwd") ?? process.cwd();
		const settings = await Settings.loadIsolated({ cwd, agentDir: getAgentDir() });
		const values: Record<string, unknown> = {};
		for (const path of paths) {
			const setting = lookup(path);
			values[path] = setting ? readSetting(settings, path) : null;
		}
		return json({ values });
	} catch (error) {
		return json({ error: error instanceof Error ? error.message : String(error) }, 500);
	}
}

/**
 * PUT /api/settings — body `{ path, value }`. Persists the setting through the
 * same `Settings.set()` + `flush()` channel the CLI uses. Unknown paths or
 * paths without a `ui:` block are rejected with 400; persistence failures are
 * 500 with the error message.
 */
export async function handleSettingsPut(req: Request): Promise<Response> {
	try {
		const body = (await req.json()) as { path?: unknown; value?: unknown };
		const path = body.path;
		if (!isKnownSettingPath(path)) {
			return json({ error: `Unknown setting path: ${String(path)}` }, 400);
		}
		const setting = lookup(path);
		if (!setting) {
			return json({ error: `Unknown setting path: ${path}` }, 400);
		}
		// `ui` metadata decides what the settings PANEL lists, not what an
		// authenticated caller may write: model provider order and the enabled
		// provider set are registered settings without a `ui` block, and the
		// Pages host writes them like any other setting.
		if (path === "backend.autostart" && detectInstallForm() !== "bundled") {
			return json({ error: "Autostart is only supported for the bundled Zeta desktop app." }, 400);
		}

		const cwd = req.headers.get("x-zeta-cwd") ?? process.cwd();
		const agentDir = getAgentDir();
		const settings = await Settings.loadIsolated({ cwd, agentDir });
		settings.writeValue(setting, body.value, "global");
		await settings.flush();
		// The file is written; make the running process observe it. The isolated
		// instance cannot tell us that on its own — its layers predate the reload
		// the live instances are about to do, so re-read before reporting.
		await reloadLiveSettingsInstances();
		// Settings feed the model composition (disabled providers, the legacy-OMP
		// overlay, catalog refresh): force one static reload so a toggle reaches
		// `/api/models` without a gateway restart.
		await refreshSharedModelRegistry(true);
		publishStateInvalidation({ domain: "settings", scope: "global", cwd, detail: path });
		const provenance = setting.provenance(settings);
		return json({
			ok: true,
			// Effective value for the caller's cwd, which may still be a project
			// override rather than the value just written to the global layer.
			value: readSetting(settings, path),
			provenance,
			overriddenBy: shadowedBy(setting, provenance),
		});
	} catch (error) {
		return json({ error: error instanceof Error ? error.message : String(error) }, 500);
	}
}

/**
 * The layer that still supplies the effective value after a global write, for
 * the panel's "project override" chip; `undefined` when the write applies.
 */
function shadowedBy(setting: AnySetting, provenance: SettingProvenance): string | undefined {
	switch (provenance) {
		case "env":
			return setting.envName ?? "env";
		case "project":
		case "overlay":
		case "runtime":
			return provenance;
		default:
			return undefined;
	}
}

/**
 * POST /api/settings/reload — force a fresh disk read of the CLI settings
 * layer, web.yml, the shared credential pool, and the model registry.
 *
 * The gateway caches one AuthStorage/ModelRegistry per process; without this
 * refresh, a login/logout/key change made by another process (CLI, another
 * desktop window) stays invisible to every auth/models handler until the
 * gateway restarts. The pool reload re-lists agent.db (soft-deleted rows are
 * excluded by the store query, so logouts become logouts), and the forced
 * static registry reload re-evaluates the OMP overlay against the new
 * credential state.
 */
export async function handleSettingsReload(req: Request): Promise<Response> {
	if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
	try {
		// Re-read the live instance(s), not a throwaway: the caller is asking the
		// running process — and every session it hosts — to pick up changes made
		// by another process or by hand.
		await reloadLiveSettingsInstances();
		const webConfig = await WebConfig.load();
		await webConfig.reload();
		const authStorage = await getSharedAuthStorage();
		await authStorage.credentials.reload();
		await refreshSharedModelRegistry(true);
		publishStateInvalidation({ domain: "settings", detail: "settings.reload" });
		return json({ ok: true });
	} catch (error) {
		return json({ error: error instanceof Error ? error.message : String(error) }, 500);
	}
}
