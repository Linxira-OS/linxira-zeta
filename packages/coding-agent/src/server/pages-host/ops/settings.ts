/**
 * Pages operations — environment facts and the tool-approval mode.
 *
 * Owned operations and their Zeta source:
 * - `environment.get` → host facts: the authority/version/runtime blocks come
 *   from the same builder `/api/v1/bootstrap` answers with (`serveIdentity()`
 *   underneath), platform/arch from the running process. `GET /api/settings`
 *   carries no environment field today (spec: "partial today"), so this read
 *   makes no gateway call rather than inventing one; it returns no path and no
 *   pid.
 * - `permissions.mode.set` → `GET /api/settings` (which modes the schema
 *   advertises for `tools.approvalMode`) then `PUT /api/settings`
 *   `{ path, value }`.
 *
 * A handler takes the contract input and returns the contract result; it
 * reaches Zeta state only through `../gateway.js` (`callGateway`,
 * `gatewayJson`, `gatewayOk`, `invalid`, `unavailable`). A name this file does
 * not export is simply not advertised in the capability manifest, so leaving
 * an operation out hides its surface in the Renderer — never answer with made
 * up data.
 */
import { isRecord, stringProperty } from "@linxiraos/pi-utils";
import type {
	ArchId,
	ClientBootstrap,
	CommandInput,
	CommandResult,
	EnvironmentReadModel,
	PlatformId,
	RuntimeInstallState,
	PagesRuntimeSettingsGetResult,
	PagesRuntimeSettingsSetResult,
	SettingsPanelControlType,
	SettingsPanelEntry,
	SettingsPanelLanguage,
	SettingsPanelOption,
	SettingsPanelReadModel,
	SettingsPanelScope,
	SettingsPanelSetResult,
	SettingsPanelTab,
} from "../contract/index.js";
import { callGateway, gatewayJson, invalid, requiredString, unavailable } from "../gateway.js";
import type { ApprovalMode, OperatorStateSnapshot } from "../protocol/index.js";
import type { PagesFamily, PagesHostContext } from "../registry.js";
import { getAgentDir } from "@linxiraos/pi-utils/dirs";
import { Settings } from "../../../config/settings";
import { lookup, type AnySetting } from "../../../config/registry";
import { isCredential } from "../../../config/settings-schema";
import { cfgMemoryBackend } from "../../../memory-backend/settings";
import { loadHindsightConfig } from "../../../hindsight/config";
import { createHindsightClient, HindsightError } from "../../../hindsight/client";
import { getRpcSession } from "../../web-gateway/agents";
import { currentPagesSelection } from "../selection";
import { resolveWorkspacePath } from "./workspace";
import { PAGES_RUNTIME_SETTING_KEYS, type PagesRuntimeSettingKey } from "../protocol/contracts/runtime-settings";
import { validateRuntimeSettingValue } from "../protocol/validation";
import { computeBankScope } from "../../../hindsight/bank";
import { runtimeSettingsFor } from "../services/runtime-settings";
import { sessionCompactionCommands } from "./compaction.js";

/** The setting behind the Renderer's approval-mode picker (Zeta's own YOLO default). */
const APPROVAL_MODE_PATH = "tools.approvalMode";
const SETTINGS_ROUTE = "/api/settings";

/** Read only the public settings allowlist; credentials never enter state or receipts. */
async function readRuntimeSettings(input: {
	readonly keys?: readonly string[];
	readonly checkHindsight?: boolean;
}): Promise<PagesRuntimeSettingsGetResult> {
	if (input.checkHindsight !== undefined && typeof input.checkHindsight !== "boolean")
		throw invalid("checkHindsight must be boolean");
	const selection = currentPagesSelection();
	const live = selection?.sessionId ? getRpcSession(selection.sessionId)?.getSession() : undefined;
	const settings =
		live?.settings ??
		(await Settings.loadReadOnly({
			agentDir: getAgentDir(),
			cwd: selection ? await resolveWorkspacePath(selection.workspaceId) : process.cwd(),
		}));
	const result = runtimeSettingsFor(settings, input.keys);
	if (input.checkHindsight) {
		if (cfgMemoryBackend.get(settings) !== "hindsight") result.hindsightStatus = "inactive";
		else {
			const state = live?.getHindsightSessionState();
			const config = loadHindsightConfig(settings);
			if (!config.hindsightApiUrl) result.hindsightStatus = "unavailable";
			else
				try {
					await (
						state?.client ?? createHindsightClient({ ...config, hindsightApiUrl: config.hindsightApiUrl })
					).listMemories(state?.bankId ?? computeBankScope(config, settings.getCwd()).bankId, {
						limit: 1,
						signal: AbortSignal.timeout(8_000),
					});
					result.hindsightStatus = "ready";
				} catch (error) {
					result.hindsightStatus =
						error instanceof HindsightError && [401, 403].includes(error.statusCode ?? 0)
							? "authentication-failed"
							: error instanceof HindsightError && error.statusCode === 404
								? "not-found"
								: "unavailable";
				}
		}
	}
	return result;
}

/** `approvals.forget` → the existing per-agent approval cache. */
async function forgetApprovals(): Promise<{ snapshot: OperatorStateSnapshot; result: { cleared: true } }> {
	// Lazy: approval-cache and the session family pull the tool/session graph,
	// which must not run while the host family registry is still assembling.
	const { clearApprovalGrants } = await import("../../../tools/approval-cache.js");
	clearApprovalGrants();
	const { sessionOps } = await import("./session.js");
	const readSnapshot = sessionOps.queries?.["session.state"] as
		| ((input: unknown, context: unknown) => Promise<OperatorStateSnapshot>)
		| undefined;
	if (readSnapshot === undefined) throw unavailable("session.state is not available");
	return { snapshot: await readSnapshot({}, {}), result: { cleared: true } };
}

/** `runtime.settings.set` → the same isolated settings writer the CLI uses. */
async function writeRuntimeSetting(
	input: CommandInput<"runtime.settings.set">,
): Promise<PagesRuntimeSettingsSetResult> {
	const key = requiredString(input, "key");
	if (!(PAGES_RUNTIME_SETTING_KEYS as readonly string[]).includes(key) || lookup(key)?.isCredential)
		throw invalid("Unsupported Runtime setting key");
	if (key === "providers.openai-codex.codeMode")
		throw invalid("Codex Code Mode was removed upstream; Codex uses direct tools");
	validateRuntimeSettingValue(key as PagesRuntimeSettingKey, input.value, "runtime.settings.set.value");
	if (typeof input.persist !== "boolean") throw invalid("persist must be boolean");
	const selection = currentPagesSelection();
	const live = selection?.sessionId ? getRpcSession(selection.sessionId)?.getSession() : undefined;
	if (!input.persist) {
		if (!live) throw unavailable("Session-only settings require an active conversation");
		if (key === "compaction.experimentalContextManagement")
			throw invalid("This setting must be saved and requires a Runtime restart");
		if (key === "modelRoles.judge")
			live.settings.writeValue(
				lookup("modelRoles")!,
				{ ...live.settings.getModelRoles(), judge: input.value },
				"override",
			);
		else live.settings.writeValue(lookup(key)!, input.value, "override");
		return { key: input.key, value: input.value, persisted: false };
	}
	const cwd = selection ? await resolveWorkspacePath(selection.workspaceId) : process.cwd();
	const roles =
		key === "modelRoles.judge"
			? (live?.settings ?? (await Settings.loadReadOnly({ cwd, agentDir: getAgentDir() }))).getModelRoles()
			: undefined;
	const written = await gatewayJson<unknown>(SETTINGS_ROUTE, {
		method: "PUT",
		cwd,
		body: roles ? { path: "modelRoles", value: { ...roles, judge: input.value } } : { path: key, value: input.value },
	});
	const effective = isRecord(written)
		? roles && isRecord(written["value"])
			? written["value"]["judge"]
			: written["value"]
		: undefined;
	return {
		key: key as PagesRuntimeSettingsSetResult["key"],
		value: input.value,
		persisted: true,
		...(effective === undefined
			? {}
			: { effectiveValue: effective as PagesRuntimeSettingsSetResult["effectiveValue"] }),
	};
}

/** Contract approval modes → membership lookup for untrusted gateway strings. */
const APPROVAL_MODES: Record<string, ApprovalMode> = {
	"always-ask": "always-ask",
	"always-ask-cached": "always-ask-cached",
	write: "write",
	yolo: "yolo",
};

function isApprovalMode(value: string): value is ApprovalMode {
	return Object.prototype.hasOwnProperty.call(APPROVAL_MODES, value);
}

/** The settings panel payload, indexed by setting path. */
type SettingsPanel = ReadonlyMap<string, Readonly<Record<string, unknown>>>;

/** The raw panel rows from `GET /api/settings`. */
function settingsPanelEntries(payload: unknown): ReadonlyArray<Readonly<Record<string, unknown>>> {
	if (!isRecord(payload)) throw unavailable("GET /api/settings did not answer with a settings object");
	const rawEntries = payload["settings"];
	if (!Array.isArray(rawEntries)) throw unavailable("GET /api/settings did not answer with a settings list");
	return rawEntries.filter(isRecord);
}

/**
 * Index the `GET /api/settings` panel payload (`{ settings: [{ path, value,
 * … }] }`) by setting path, so a handler reads one row instead of scanning the
 * whole panel list.
 */
function indexSettingsPanel(payload: unknown): SettingsPanel {
	const index = new Map<string, Readonly<Record<string, unknown>>>();
	for (const entry of settingsPanelEntries(payload)) {
		const path = stringProperty(entry, "path");
		if (path !== undefined) index.set(path, entry);
	}
	return index;
}

/**
 * The values the panel advertises for one row. `web-gateway/settings.ts`
 * carries them as `values` for option-less enums and as `options[].value` when
 * the schema attaches labels — `tools.approvalMode` is the labelled form.
 */
function advertisedValues(entry: Readonly<Record<string, unknown>>): readonly string[] {
	const values: string[] = [];
	const rawValues: unknown = entry["values"];
	if (Array.isArray(rawValues)) {
		const listed: readonly unknown[] = rawValues;
		for (const value of listed) {
			if (typeof value === "string") values.push(value);
		}
	}
	const rawOptions: unknown = entry["options"];
	if (Array.isArray(rawOptions)) {
		const options: readonly unknown[] = rawOptions;
		for (const option of options) {
			if (!isRecord(option)) continue;
			const value = stringProperty(option, "value");
			if (value !== undefined) values.push(value);
		}
	}
	return values;
}

/** Platform family of this process; anything the contract cannot name is a host fact we must not bend. */
function platformId(): PlatformId {
	const platform = process.platform;
	if (platform === "win32" || platform === "darwin" || platform === "linux") return platform;
	throw unavailable(`Zeta runs on ${platform}, which the pages host contract cannot represent`);
}

/** CPU architecture of this process; same rule as {@link platformId}. */
function archId(): ArchId {
	const arch = process.arch;
	if (arch === "x64" || arch === "arm64") return arch;
	throw unavailable(`Zeta runs on ${arch}, which the pages host contract cannot represent`);
}

/**
 * Zeta is its own `compatible-system` runtime: there is no managed runtime
 * artifact, and every `runtime.*` operation (install, ensure, pause, resume) is
 * outside this host's capability set. "not-installed" is the installer's word
 * for "no managed artifact present", so the signature stays `unknown` — the
 * environment page never claims a signed install Zeta did not verify.
 */
const NO_MANAGED_RUNTIME: RuntimeInstallState = { status: "not-installed", signature: "unknown" };

let mountPayload: Promise<ClientBootstrap> | undefined;

/**
 * Authority and runtime blocks, taken from the builder `GET /api/v1/bootstrap`
 * serves so the environment page and the mount payload cannot drift. Memoised:
 * both blocks are fixed for the life of the process, while the builder hashes
 * the operation set on the way. Imported lazily because `registry.ts` merges the
 * families that include this file.
 */
function hostMountPayload(): Promise<ClientBootstrap> {
	mountPayload ??= (async () => {
		const [{ buildBootstrap }, { PagesOperations }] = await Promise.all([
			import("../bootstrap.js"),
			import("../registry.js"),
		]);
		return buildBootstrap(new PagesOperations());
	})();
	return mountPayload;
}

/**
 * `environment.get` → host facts only: process platform/arch, plus the
 * authority and runtime blocks `/api/v1/bootstrap` reports. The settings panel
 * payload carries none of these fields, so this read makes no gateway call and
 * never exposes a path or pid.
 */
async function readEnvironment(): Promise<EnvironmentReadModel> {
	const mount = await hostMountPayload();
	return {
		platform: platformId(),
		arch: archId(),
		authority: mount.authority,
		runtime: mount.runtime,
		installer: NO_MANAGED_RUNTIME,
	};
}

/**
 * `permissions.mode.set` → `GET /api/settings` for the modes the schema
 * advertises for `tools.approvalMode`, then `PUT /api/settings`
 * `{ path, value }` to persist the requested mode unchanged (no confirmation
 * layer: Zeta's own default is YOLO). An input outside the advertised values is
 * `invalid`; a rejected write is `unavailable` carrying the gateway's sentence.
 */
async function setApprovalMode(
	input: CommandInput<"permissions.mode.set">,
): Promise<CommandResult<"permissions.mode.set">> {
	const requested = requiredString(input, "mode");
	if (!isApprovalMode(requested)) {
		throw invalid(`mode must be one of ${Object.keys(APPROVAL_MODES).join(", ")}`);
	}
	const panel = indexSettingsPanel(await gatewayJson<unknown>("/api/settings"));
	const entry = panel.get(APPROVAL_MODE_PATH);
	if (entry === undefined) {
		throw unavailable(`GET /api/settings does not list ${APPROVAL_MODE_PATH}`);
	}
	const advertised = advertisedValues(entry);
	if (advertised.length === 0) {
		throw unavailable(`GET /api/settings lists no values for ${APPROVAL_MODE_PATH}`);
	}
	if (!advertised.includes(requested)) {
		throw invalid(`${APPROVAL_MODE_PATH} accepts ${advertised.join(", ")}, not ${requested}`);
	}
	const written = await gatewayJson<unknown>("/api/settings", {
		method: "PUT",
		body: { path: APPROVAL_MODE_PATH, value: requested },
	});
	const effective = isRecord(written) ? stringProperty(written, "value") : undefined;
	if (effective === undefined || !isApprovalMode(effective)) {
		throw unavailable(`PUT /api/settings answered without an effective ${APPROVAL_MODE_PATH} value`);
	}
	// A project or env layer can shadow the global write (the gateway echoes the
	// layer in `overriddenBy`); reporting the requested mode would be a lie.
	if (effective !== requested) {
		const override = isRecord(written) ? stringProperty(written, "overriddenBy") : undefined;
		const suffix = override === undefined ? "" : ` (overridden by ${override})`;
		throw unavailable(`${APPROVAL_MODE_PATH} is ${effective} after writing ${requested}${suffix}`);
	}
	// Zeta holds one approval mode in the process-global settings store and every
	// live session reads it on its next approval decision: there is no
	// per-session fan-out, so no session was applied individually and none failed.
	return { mode: effective, syncStatus: "complete", appliedSessions: 0, failedSessions: 0 };
}

// ---------------------------------------------------------------------------
// Web Settings panel (ADR-0183): normalized panel read + validated path write
// ---------------------------------------------------------------------------

const SETTINGS_PANEL_CONTROL_TYPES: Readonly<Record<string, true>> = {
	boolean: true,
	enum: true,
	submenu: true,
	text: true,
	providerLimits: true,
	modelRoles: true,
	multiselect: true,
};

function panelInputRecord(input: unknown, op: string): Readonly<Record<string, unknown>> {
	if (!isRecord(input)) throw invalid(`${op} input must be an object`);
	return input;
}

function panelLanguage(record: Readonly<Record<string, unknown>>): SettingsPanelLanguage {
	const lang = record["lang"];
	if (lang === undefined) return "en";
	if (lang !== "en" && lang !== "zh") throw invalid('lang must be "en" or "zh"');
	return lang;
}

/** Selected workspace cwd (or process cwd outside a conversation context). */
async function settingsPanelCwd(context?: PagesHostContext): Promise<string> {
	const selection = context?.selection ?? currentPagesSelection();
	if (selection?.closed) throw unavailable("conversation context is closed");
	return selection ? await resolveWorkspacePath(selection.workspaceId) : process.cwd();
}

function normalizePanelOptions(value: unknown): SettingsPanelOption[] | undefined {
	if (!Array.isArray(value)) return undefined;
	const options: SettingsPanelOption[] = [];
	for (const option of value) {
		if (!isRecord(option)) continue;
		const optionValue = stringProperty(option, "value");
		const optionLabel = stringProperty(option, "label");
		if (optionValue === undefined || optionLabel === undefined) continue;
		const description = stringProperty(option, "description");
		options.push({
			value: optionValue,
			label: optionLabel,
			...(description === undefined ? {} : { description }),
		});
	}
	return options.length > 0 ? options : undefined;
}

/** Normalize one gateway panel row; never allow a credential value to cross. */
function normalizeSettingsPanelEntry(raw: Readonly<Record<string, unknown>>): SettingsPanelEntry | null {
	const path = stringProperty(raw, "path");
	if (path === undefined || path === "") return null;
	const rawType = stringProperty(raw, "type");
	const type: SettingsPanelControlType =
		rawType !== undefined && SETTINGS_PANEL_CONTROL_TYPES[rawType] === true
			? (rawType as SettingsPanelControlType)
			: "text";
	const label = stringProperty(raw, "label") ?? path;
	const description = stringProperty(raw, "description");
	const tab = stringProperty(raw, "tab") ?? "";
	const group = stringProperty(raw, "group");
	const secret = raw["secret"] === true || isCredential(path) || lookup(path)?.isCredential === true;
	const value = secret ? "••••" : raw["value"];
	const rawDefault = raw["default"];
	const options = normalizePanelOptions(raw["options"]);
	const rawValues = raw["values"];
	const values = Array.isArray(rawValues)
		? rawValues.filter((entry): entry is string => typeof entry === "string")
		: undefined;
	const visible = typeof raw["visible"] === "boolean" ? raw["visible"] : true;
	const readonlyRow = secret || raw["readonly"] === true;
	// The web panel reads the effective value for the selected workspace and
	// persists through PUT /api/settings, which writes the global layer.
	const scopes: ReadonlyArray<SettingsPanelScope> = ["global"];
	return {
		path,
		label,
		...(description === undefined ? {} : { description }),
		type,
		tab,
		...(group === undefined ? {} : { group }),
		value,
		...(rawDefault === undefined || secret ? {} : { default: rawDefault }),
		...(options === undefined ? {} : { options }),
		...(values === undefined ? {} : { values }),
		visible,
		secret,
		redacted: secret,
		readonly: readonlyRow,
		scopes,
	};
}

function normalizeSettingsPanel(payload: unknown, lang: SettingsPanelLanguage): SettingsPanelReadModel {
	if (!isRecord(payload)) throw unavailable("GET /api/settings did not answer with a settings object");
	const rawTabs = payload["tabs"];
	if (!Array.isArray(rawTabs)) throw unavailable("GET /api/settings did not answer with a tabs list");
	const tabs: SettingsPanelTab[] = [];
	for (const rawTab of rawTabs) {
		if (!isRecord(rawTab)) continue;
		const id = stringProperty(rawTab, "id");
		const label = stringProperty(rawTab, "label");
		if (id !== undefined && label !== undefined) tabs.push({ id, label });
	}
	const groups: Record<string, ReadonlyArray<string>> = {};
	const rawGroups = payload["groups"];
	if (isRecord(rawGroups)) {
		for (const [tabId, value] of Object.entries(rawGroups)) {
			if (!Array.isArray(value)) continue;
			groups[tabId] = value.filter((entry): entry is string => typeof entry === "string");
		}
	}
	const settings: SettingsPanelEntry[] = [];
	for (const rawEntry of settingsPanelEntries(payload)) {
		const normalized = normalizeSettingsPanelEntry(rawEntry);
		if (normalized !== null) settings.push(normalized);
	}
	return { lang, tabs, groups, settings, updatedAt: new Date().toISOString() };
}

async function fetchSettingsPanel(lang: SettingsPanelLanguage, cwd: string): Promise<SettingsPanelReadModel> {
	const reply = await callGateway(SETTINGS_ROUTE, { query: `lang=${lang}`, cwd });
	if (reply.status < 200 || reply.status >= 300) {
		throw unavailable(`GET ${SETTINGS_ROUTE} → ${reply.status}`);
	}
	return normalizeSettingsPanel(reply.body, lang);
}

function describeSettingType(setting: AnySetting): string {
	switch (setting.type) {
		case "boolean":
			return "a boolean";
		case "number":
			return "a finite number";
		case "string":
			return "a string";
		case "enum":
			return setting.enumValues && setting.enumValues.length > 0
				? `one of ${setting.enumValues.join(", ")}`
				: "an allowed value";
		case "array":
			return "an array";
		case "record":
			return "an object";
	}
}

/** Validate through the registry's own writer rules, reporting only sanitized copy. */
function validateSettingsPanelValue(setting: AnySetting, path: string, value: unknown): void {
	try {
		setting.assertWritable(value);
		return;
	} catch {
		// Re-check the type to distinguish "wrong type" from a custom rule failure
		// without echoing the caller's raw value back in the error.
		if (!setting.accepts(value)) {
			throw invalid(`Invalid value for ${path}: expected ${describeSettingType(setting)}`);
		}
		throw invalid(`Invalid value for ${path}`);
	}
}

function sanitizedGatewayError(body: unknown): string | undefined {
	if (!isRecord(body)) return undefined;
	const raw = body["error"];
	if (typeof raw !== "string") return undefined;
	const cleaned = raw
		.replace(/[\u0000-\u001f\u007f]/gu, " ")
		.trim()
		.slice(0, 200);
	return cleaned === "" ? undefined : cleaned;
}

/** `settings.panel.get` → normalized `GET /api/settings` payload for the selected cwd. */
async function readSettingsPanel(input: unknown, context?: PagesHostContext): Promise<SettingsPanelReadModel> {
	const record = panelInputRecord(input, "settings.panel.get");
	const lang = panelLanguage(record);
	const cwd = await settingsPanelCwd(context);
	return await fetchSettingsPanel(lang, cwd);
}

/**
 * `settings.panel.set` → validate a registered non-credential path through the
 * registry's writer rules, then persist through `PUT /api/settings` (same
 * writer/reload/invalidation path as the gateway), returning the effective
 * value and refreshed panel.
 */
async function writeSettingsPanel(input: unknown, context?: PagesHostContext): Promise<SettingsPanelSetResult> {
	const record = panelInputRecord(input, "settings.panel.set");
	const rawPath = record["path"];
	if (
		typeof rawPath !== "string" ||
		rawPath.trim() === "" ||
		rawPath.length > 512 ||
		/[\u0000-\u001f]/u.test(rawPath)
	) {
		throw invalid("path must be a non-empty setting path");
	}
	const path = rawPath;
	const lang = panelLanguage(record);
	const setting = lookup(path);
	if (setting === undefined) throw invalid(`Unknown setting path: ${path}`);
	if (setting.isCredential || isCredential(path)) {
		throw invalid("Credential settings are read-only in the settings panel");
	}
	const value = record["value"];
	validateSettingsPanelValue(setting, path, value);
	const cwd = await settingsPanelCwd(context);
	const reply = await callGateway(SETTINGS_ROUTE, {
		method: "PUT",
		cwd,
		body: { path, value },
	});
	if (reply.status === 400) {
		throw invalid(sanitizedGatewayError(reply.body) ?? "The setting value was rejected");
	}
	if (reply.status < 200 || reply.status >= 300) {
		throw unavailable(`PUT ${SETTINGS_ROUTE} → ${reply.status}`);
	}
	if (!isRecord(reply.body) || reply.body["ok"] !== true) {
		throw unavailable(`PUT ${SETTINGS_ROUTE} did not apply ${path}`);
	}
	const effective = reply.body["value"] === undefined ? value : reply.body["value"];
	const overriddenBy = stringProperty(reply.body, "overriddenBy");
	const panel = await fetchSettingsPanel(lang, cwd);
	return {
		ok: true,
		path,
		value: effective,
		...(overriddenBy === undefined ? {} : { overriddenBy }),
		panel,
	};
}

/** Pages family for the environment page, Settings panel and approval-mode picker. */
export const settingsOps: PagesFamily = {
	id: "settings",
	queries: {
		"environment.get": readEnvironment,
		"settings.panel.get": readSettingsPanel,
	},
	commands: {
		...sessionCompactionCommands,
		"permissions.mode.set": setApprovalMode,
		"runtime.settings.get": readRuntimeSettings,
		"runtime.settings.set": writeRuntimeSetting,
		"settings.panel.set": writeSettingsPanel,
		"approvals.forget": forgetApprovals,
	},
};
