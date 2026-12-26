/**
 * Custom model/provider config file handle and validation.
 */

import { OmpErrors, type FluentType } from "@linxiraos/zeta-schema";
import type { Api, ModelSpec } from "@linxiraos/pi-ai/types";
import { AXES } from "@linxiraos/pi-catalog/compat/axes";
import { type ModelKind, servedKinds } from "@linxiraos/pi-catalog/types";
import { isRecord, once } from "@linxiraos/pi-utils";
import { M } from "../i18n";
import { ConfigFile } from "./config-file";
import type { ModelsConfig, ProviderAuthMode, ProviderDiscovery } from "./models-config-schema";
import {
	getModelsConfigSchema,
	getModelsConfigSchemaBundle,
	supportedInputModalities,
} from "./models-config-schema-bundle";

export type ProviderValidationMode = "models-config" | "runtime-register";

export interface ProviderValidationModel {
	id: string;
	api?: Api;
	kind?: ModelKind;
	contextWindow?: number;
	supportsTools?: boolean;
	maxTokens?: number;
}

export interface ProviderValidationConfig {
	baseUrl?: string;
	headers?: Record<string, string>;
	apiKey?: string;
	api?: Api;
	auth?: ProviderAuthMode;
	oauthConfigured?: boolean;
	discovery?: ProviderDiscovery;
	compat?: ModelSpec<Api>["compat"];
	remoteCompaction?: unknown;
	disableStrictTools?: boolean;
	guardrailIdentifier?: string;
	requestMetadata?: Record<string, string>;
	modelOverrides?: Record<string, { api?: Api; kind?: ModelKind }>;
	models: ProviderValidationModel[];
}

const KIND_LIST = new Intl.ListFormat("en", { type: "disjunction" });

/**
 * Drop the input modalities the catalog cannot honour and report each one.
 * A modality the catalog does not know (a `video` entry written against a
 * future-capable model) must not take the whole file down: the file loads
 * without it and the operator learns what was ignored. Non-string entries are
 * left alone so the schema still rejects a genuinely malformed list. The
 * accepted set is the catalog axis, the same list the schema enumerates.
 */
function normalizeModelInputModalities(
	model: Record<string, unknown>,
	owner: string,
	supportedModalities: ReadonlySet<string>,
	allowedLabel: string,
	report: (message: string) => void,
): void {
	const input = model.input;
	if (!Array.isArray(input)) return;
	const supported = input.filter(entry => typeof entry !== "string" || supportedModalities.has(entry)) as unknown[];
	if (supported.length === input.length) return;
	for (const entry of input) {
		if (typeof entry !== "string" || supportedModalities.has(entry)) continue;
		report(`${owner}: input modality "${entry}" is not supported yet (allowed: ${allowedLabel}) — ignoring`);
	}
	// An empty list would leave the model with no input modality at all: drop
	// the key so the catalog's own default applies.
	if (supported.length > 0) model.input = supported;
	else delete model.input;
}

/**
 * Normalize a parsed models.yml before schema validation: an input modality
 * the catalog cannot express is dropped with a warning instead of failing the
 * file (issue #16342), and a provider that fails the file schema or its
 * runtime rules is skipped with a warning instead of discarding every other
 * provider and model in the file.
 */
export function normalizeModelsConfig(value: unknown, report: (message: string) => void): unknown {
	if (!isRecord(value)) return value;
	const providers = value.providers;
	if (!isRecord(providers)) return value;
	const modalities = supportedInputModalities();
	const supportedModalities = new Set(modalities);
	const allowedLabel = modalities.join(", ");
	for (const [providerName, providerConfig] of Object.entries(providers)) {
		if (!isRecord(providerConfig)) continue;
		const models = providerConfig.models;
		if (Array.isArray(models)) {
			for (const model of models) {
				if (!isRecord(model)) continue;
				const id = typeof model.id === "string" ? model.id : "<unnamed>";
				normalizeModelInputModalities(
					model,
					`provider "${providerName}", model "${id}"`,
					supportedModalities,
					allowedLabel,
					report,
				);
			}
		}
		const overrides = providerConfig.modelOverrides;
		if (isRecord(overrides)) {
			for (const [modelId, override] of Object.entries(overrides)) {
				if (!isRecord(override)) continue;
				normalizeModelInputModalities(
					override,
					`provider "${providerName}", model override "${modelId}"`,
					supportedModalities,
					allowedLabel,
					report,
				);
			}
		}
	}
	// A provider the file schema or the runtime rules reject is dropped on its
	// own: one bad entry must not take unrelated providers and their models
	// down with it. The report names the skipped provider and what it got wrong.
	// With no usable provider left there is nothing to salvage, so the file
	// keeps its whole-file error instead of loading as empty.
	const rejected: Array<{ providerName: string; reason: string }> = [];
	for (const [providerName, providerConfig] of Object.entries(providers)) {
		const reason = providerRejectionReason(providerName, providerConfig);
		if (reason !== undefined) rejected.push({ providerName, reason });
	}
	if (rejected.length > 0 && rejected.length < Object.keys(providers).length) {
		for (const { providerName, reason } of rejected) {
			delete providers[providerName];
			report(formatProviderSkipWarning(providerName, reason));
		}
	}
	return value;
}

export function validateProviderConfiguration(
	providerName: string,
	config: ProviderValidationConfig,
	mode: ProviderValidationMode,
): void {
	const hasProviderApi = !!config.api;
	const models = config.models;

	if (models.length === 0) {
		if (mode === "models-config") {
			const hasModelOverrides = config.modelOverrides && Object.keys(config.modelOverrides).length > 0;
			if (
				!config.baseUrl &&
				!config.headers &&
				!config.compat &&
				!config.apiKey &&
				config.auth !== "none" &&
				!config.disableStrictTools &&
				!config.guardrailIdentifier &&
				!config.requestMetadata &&
				!config.remoteCompaction &&
				!hasModelOverrides &&
				!config.discovery
			) {
				throw new Error(
					`Provider ${providerName}: must specify "baseUrl", "headers", "apiKey", "auth: none", "compat", "disableStrictTools", "guardrailIdentifier", "requestMetadata", "remoteCompaction", "modelOverrides", "discovery", or "models"`,
				);
			}
		}
	} else {
		if (!config.baseUrl) {
			throw new Error(`Provider ${providerName}: "baseUrl" is required when defining custom models.`);
		}
		const requiresAuth =
			mode === "runtime-register"
				? !config.apiKey && !config.oauthConfigured
				: !config.apiKey && (config.auth ?? "apiKey") !== "none" && (config.auth ?? "apiKey") !== "oauth";
		if (requiresAuth) {
			throw new Error(
				mode === "runtime-register"
					? `Provider ${providerName}: "apiKey" or "oauth" is required when defining models.`
					: `Provider ${providerName}: "apiKey" is required when defining custom models unless auth is "none" or "oauth".`,
			);
		}
	}

	if (mode === "models-config" && config.discovery && !config.api && config.discovery.type !== "proxy") {
		throw new Error(`Provider ${providerName}: "api" is required when discovery is enabled at provider level.`);
	}

	// Runners dispatch on `api`, so an explicit `kind` must be one its api serves. An
	// omitted `kind` follows the api.
	const checkKind = (subject: string, kind: ModelKind, api: Api) => {
		const served = servedKinds(api);
		if (served === undefined || served.includes(kind)) return;
		throw new Error(
			`Provider ${providerName}, ${subject}: kind "${kind}" does not match api "${api}", which serves kind ${KIND_LIST.format(served.map(k => `"${k}"`))}.`,
		);
	};
	for (const modelDef of models) {
		if (!hasProviderApi && !modelDef.api) {
			throw new Error(
				mode === "runtime-register"
					? `Provider ${providerName}, model ${modelDef.id}: no "api" specified.`
					: `Provider ${providerName}, model ${modelDef.id}: no "api" specified. Set at provider or model level.`,
			);
		}
		if (!modelDef.id) {
			throw new Error(`Provider ${providerName}: model missing "id"`);
		}
		const api = modelDef.api ?? config.api;
		if (modelDef.kind !== undefined && api !== undefined) checkKind(`model ${modelDef.id}`, modelDef.kind, api);
		if (mode === "models-config") {
			if (modelDef.contextWindow !== undefined && modelDef.contextWindow <= 0) {
				throw new Error(`Provider ${providerName}, model ${modelDef.id}: invalid contextWindow`);
			}
			if (modelDef.maxTokens !== undefined && modelDef.maxTokens <= 0) {
				throw new Error(`Provider ${providerName}, model ${modelDef.id}: invalid maxTokens`);
			}
		}
	}

	// Only an api this file names is known here. Built-in, discovered, and `kind-apis`
	// rows get their api later, so `applyModelOverride` checks their kind against it.
	for (const [modelId, override] of Object.entries(config.modelOverrides ?? {})) {
		if (override.kind === undefined) continue;
		const declared = models.find(model => model.id === modelId);
		const api = override.api ?? (declared ? (declared.api ?? config.api) : undefined);
		if (api !== undefined) checkKind(`modelOverrides.${modelId}`, override.kind, api);
	}
}

type ModelsConfigProviders = NonNullable<ModelsConfig["providers"]>;

/** The runtime validation view of one schema-checked provider. */
function toProviderValidationConfig(providerConfig: ModelsConfigProviders[string]): ProviderValidationConfig {
	return {
		baseUrl: providerConfig.baseUrl,
		headers: providerConfig.headers,
		apiKey: providerConfig.apiKey,
		api: providerConfig.api as Api | undefined,
		auth: (providerConfig.auth ?? "apiKey") as ProviderAuthMode,
		discovery: providerConfig.discovery as ProviderDiscovery | undefined,
		compat: providerConfig.compat,
		remoteCompaction: providerConfig.remoteCompaction,
		disableStrictTools: providerConfig.disableStrictTools,
		guardrailIdentifier: providerConfig.guardrailIdentifier,
		requestMetadata: providerConfig.requestMetadata,
		modelOverrides: providerConfig.modelOverrides,
		models: (providerConfig.models ?? []) as ProviderValidationModel[],
	};
}

/** First schema failure and how many others followed, as one line. */
function formatProviderSchemaError(errors: OmpErrors): string {
	const first = errors[0];
	const path = first.path.length === 0 ? "root" : first.path.join(".");
	const rest = errors.length > 1 ? ` (and ${errors.length - 1} more)` : "";
	return `${path}: ${first.problem}${rest}`;
}

/**
 * Why one provider entry must be skipped, or undefined when it can load.
 * Schema failures are reported by path; runtime rule failures by their message.
 */
function providerRejectionReason(providerName: string, raw: unknown): string | undefined {
	const checked = getModelsConfigSchema()({ providers: { [providerName]: raw } });
	if (checked instanceof OmpErrors) return formatProviderSchemaError(checked);
	const providerConfig = checked.providers?.[providerName];
	if (!providerConfig) return "no provider configuration was produced";
	try {
		validateProviderConfiguration(providerName, toProviderValidationConfig(providerConfig), "models-config");
		return undefined;
	} catch (error) {
		return error instanceof Error ? error.message : String(error);
	}
}

/** `Provider "name" skipped: <reason>`, without repeating the provider prefix. */
function formatProviderSkipWarning(providerName: string, reason: string): string {
	const prefix = `Provider ${providerName}`;
	const detail = reason.startsWith(prefix) ? reason.slice(prefix.length).replace(/^[\s,:]+/, "") : reason;
	return `Provider "${providerName}" skipped: ${detail}`;
}

function isObjectSchema(
	schema: FluentType<unknown>,
): schema is FluentType<unknown> & FluentType<Record<string, unknown>, unknown> {
	return schema.ir.k === "object";
}

// The file schema validates a curated subset of the runtime compatibility fields.
const getRuntimeCompatKeys = once(
	() =>
		new Set(
			Object.values(AXES)
				.filter(axis => axis.set === "wire")
				.map(axis => axis.key),
		),
);

/**
 * One compat key the current vocabulary does not declare, together with every
 * path the file wrote it at.
 */
export interface UnknownCompatKey {
	/** Key as written (camelCase). */
	key: string;
	/** Dotted `providers.…compat` paths, in file order. */
	paths: string[];
}

/**
 * Compat keys renamed after the release that declared them.
 *
 * The published schema only declares the successor, so a `models.yml` written
 * for an older engine reports the stale spelling as unknown. Naming the
 * replacement keeps the diagnostic actionable instead of a dead end.
 *
 * `requiresReasoningContentOnAssistantMessages` and
 * `requiresReasoningContentForAllAssistantTurns` are the same contract (every
 * replayed assistant turn carries `reasoning_content` while reasoning is on);
 * the catalog renamed the axis and now also resolves the DeepSeek/MiMo
 * identity rules that require it on their own
 * (`packages/catalog/src/compat/axes.ts`,
 * `packages/catalog/src/compat/resolve.ts`).
 */
export const RENAMED_COMPAT_KEYS: Readonly<Record<string, string>> = {
	requiresReasoningContentOnAssistantMessages: "requiresReasoningContentForAllAssistantTurns",
};

/** Unknown keys are diagnostic only: keep newer-release configuration intact. */
export function getUnknownCompatKeys(config: ModelsConfig): UnknownCompatKey[] {
	const byKey = new Map<string, UnknownCompatKey>();
	const { ApiCompatSchema } = getModelsConfigSchemaBundle();
	const visit = <Input>(
		value: unknown,
		schema: FluentType<Record<string, unknown>, Input>,
		path: string,
		level: "compat" | "whenThinking" | "nested",
	): void => {
		if (!isRecord(value)) return;
		const keys = schema.keyof();
		const properties = schema.props;
		for (const [key, entry] of Object.entries(value)) {
			const keyPath = `${path}.${key}`;
			if (!keys.allows(key) && !(level !== "nested" && key !== "whenThinking" && getRuntimeCompatKeys().has(key))) {
				const existing = byKey.get(key);
				if (existing) existing.paths.push(keyPath);
				else byKey.set(key, { key, paths: [keyPath] });
				continue;
			}
			if (!isRecord(entry)) continue;
			const property = properties.find(property => property.key === key);
			// Open records (extraBody) have no declared properties to recurse into.
			if (property && isObjectSchema(property.value)) {
				visit(
					entry,
					property.value,
					keyPath,
					level === "compat" && key === "whenThinking" ? "whenThinking" : "nested",
				);
			}
		}
	};
	for (const [name, provider] of Object.entries(config.providers ?? {})) {
		const path = `providers.${name}`;
		visit(provider.compat, ApiCompatSchema, `${path}.compat`, "compat");
		for (const [index, model] of (provider.models ?? []).entries()) {
			visit(model.compat, ApiCompatSchema, `${path}.models.${index}.compat`, "compat");
		}
		for (const [id, override] of Object.entries(provider.modelOverrides ?? {})) {
			visit(override.compat, ApiCompatSchema, `${path}.modelOverrides.${id}.compat`, "compat");
		}
	}
	return [...byKey.values()];
}

/** Occurrences of one key summarized inline before the rest is left to the log. */
const UNKNOWN_COMPAT_PATH_SAMPLE = 3;
/** Distinct keys rendered before the remainder collapses into one summary line. */
const UNKNOWN_COMPAT_KEY_LIMIT = 8;

/**
 * Render one warning per unknown key, with every occurrence of that key folded
 * into it: one stale key repeated across four providers × two models is a
 * single line, not eight. Occurrences are listed as their `…compat` container
 * (the key itself is named once); the complete dotted paths for every key go to
 * the debug log at the call site, so nothing is lost.
 */
export function formatUnknownCompatKeyWarnings(file: string, unknown: readonly UnknownCompatKey[]): string[] {
	const lines: string[] = [];
	for (const entry of unknown.slice(0, UNKNOWN_COMPAT_KEY_LIMIT)) {
		const renamedTo = RENAMED_COMPAT_KEYS[entry.key];
		const hint = renamedTo === undefined ? "" : M.modelsUnknownCompatKeyRenamedFmt(renamedTo);
		if (entry.paths.length === 1 && hint === "") {
			lines.push(M.modelsUnknownCompatKeyFmt(file, entry.paths[0]));
			continue;
		}
		const suffixLength = entry.key.length + 1;
		const sample = entry.paths
			.slice(0, UNKNOWN_COMPAT_PATH_SAMPLE)
			.map(keyPath => keyPath.slice(0, -suffixLength))
			.join(", ");
		const rest = entry.paths.length - UNKNOWN_COMPAT_PATH_SAMPLE;
		const restSuffix = rest > 0 ? M.modelsUnknownCompatKeyMoreFmt(rest) : "";
		const where =
			entry.paths.length === 1
				? entry.paths[0]
				: `${M.modelsUnknownCompatKeyPlacesFmt(entry.key, entry.paths.length)} (${sample}${restSuffix})`;
		lines.push(M.modelsUnknownCompatKeyWhereFmt(file, where, hint));
	}
	const omitted = unknown.length - UNKNOWN_COMPAT_KEY_LIMIT;
	if (omitted > 0) {
		lines.push(M.modelsUnknownCompatKeyOmittedFmt(omitted, file));
	}
	return lines;
}

export const ModelsConfigFile = new ConfigFile<ModelsConfig>("models", {
	kind: "deferred",
	resolve: getModelsConfigSchema,
})
	.withNormalization("models", normalizeModelsConfig)
	.withValidation("models", config => {
		for (const [providerName, providerConfig] of Object.entries(config.providers ?? {})) {
			validateProviderConfiguration(providerName, toProviderValidationConfig(providerConfig), "models-config");
		}
	});
