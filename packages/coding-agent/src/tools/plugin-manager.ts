import * as os from "node:os";
import * as path from "node:path";
import type { AgentTool, AgentToolResult } from "@linxiraos/pi-agent-core";
import { type } from "@linxiraos/zeta-schema";
import { ToolError } from "./tool-errors";
import { isLocalPathSpec } from "../cli/classify-install-target";
import { clearPluginRootsAndCaches, resolveOrDefaultProjectRegistryPath } from "../discovery/helpers";
import { PluginManager } from "../extensibility/plugins/manager";
import {
	buildPluginId,
	getInstalledPluginsRegistryPath,
	getMarketplacesCacheDir,
	getMarketplacesRegistryPath,
	getPluginsCacheDir,
	MarketplaceManager,
	parsePluginId,
} from "../extensibility/plugins/marketplace";
import {
	activeSessionPluginScope,
	createSessionPluginScope,
	sessionPluginKeys,
	type SessionPluginScope,
} from "../extensibility/plugins/session-scope";
import type { InstalledPlugin } from "../extensibility/plugins/types";
import pluginManagerDescription from "../prompts/tools/plugin-manager.md" with { type: "text" };
import type { ToolSession } from ".";
import {
	assertMainAgentSession,
	PLUGIN_RESTART_REQUIRED,
	type PluginSummary,
	readInstalledPluginDependencies,
	resolvePluginSource,
} from "./plugin-tool-shared";

/** Lifecycle actions the plugin manager exposes to the main agent. */
export type PluginManagerAction =
	| "list"
	| "install"
	| "uninstall"
	| "set_enabled"
	| "list_dev"
	| "scaffold"
	| "validate"
	| "load_dev"
	| "reload"
	| "discard";

const pluginManagerSchema = type({
	action: type(
		'"list" | "install" | "uninstall" | "set_enabled" | "list_dev" | "scaffold" | "validate" | "load_dev" | "reload" | "discard"',
	).describe(
		"list/install/uninstall/set_enabled: installed plugins; list_dev/scaffold/validate/load_dev/reload/discard: this session's agent-authored dev plugins",
	),
	"target?": type("string").describe(
		"Required by install/uninstall/set_enabled: package name, package spec, git spec, or local plugin directory; by dev actions: the dev plugin name",
	),
	"enabled?": type("boolean").describe("Required by set_enabled: desired enabled state"),
	"description?": type("string").describe("scaffold: one-line description for the generated plugin"),
	"scope?": type('"session" | "all"').describe(
		'install/uninstall/set_enabled target: "session" (default) changes only this live session; "all" persists globally for every session',
	),
}).narrow(
	(p, ctx) =>
		p.action === "list" ||
		p.action === "list_dev" ||
		(p.target !== undefined &&
			p.target.trim().length > 0 &&
			(p.action !== "set_enabled" || p.enabled !== undefined)) ||
		ctx.mustBe(
			'used with "target" for install/uninstall/set_enabled and all dev actions, and with "target" and "enabled" for set_enabled',
		),
);

export type PluginManagerParams = typeof pluginManagerSchema.infer;

export interface PluginManagerDetails {
	action: PluginManagerAction;
	/** Populated by `list`. */
	plugins?: PluginSummary[];
	/** Populated by the mutation actions. */
	plugin?: PluginSummary;
	/** Requested mutation scope; `"session"` is the default. */
	scope?: "session" | "all";
	/** Live session id when the mutation was session-scoped. */
	sessionId?: string;
	restartRequired?: boolean;
	note?: string;
	/** Populated by the dev actions. */
	devPlugin?: {
		name: string;
		root: string;
		loaded: boolean;
		toolNames: string[];
		commandNames: string[];
	};
	devPlugins?: { name: string; loaded: boolean; toolNames: string[]; commandNames: string[] }[];
	validation?: {
		ok: boolean;
		errors: string[];
		warnings: string[];
		entry?: string;
		pages: { id: string; entry: string }[];
	};
}

/** Expand a leading `~` the shell would normally expand before the tool sees a path. */
function expandHome(spec: string): string {
	if (spec === "~") return os.homedir();
	if (spec.startsWith("~/") || spec.startsWith("~\\")) return path.join(os.homedir(), spec.slice(2));
	return spec;
}

function pluginSummary(plugin: InstalledPlugin, source: string): PluginSummary {
	return {
		name: plugin.name,
		version: plugin.version,
		source,
		enabled: plugin.enabled,
		path: plugin.path,
		ownership: plugin.sessionId === undefined ? "global" : "session",
		...(plugin.sessionId === undefined ? {} : { sessionId: plugin.sessionId }),
	};
}

/**
 * Main-agent-only plugin lifecycle tool. Every action delegates to the real
 * {@link PluginManager} — validation, build, rollback, and lockfile writes stay
 * exactly where they already live; this tool only formats the result.
 */
export class PluginManagerTool implements AgentTool<typeof pluginManagerSchema, PluginManagerDetails> {
	readonly name = "plugin_manager";
	readonly label = "Plugin Manager";
	readonly summary = "List, install, uninstall, or enable/disable agent plugins";
	readonly description = pluginManagerDescription;
	readonly parameters = pluginManagerSchema;
	readonly strict = true;
	/** `list` reads state; the mutation actions write the plugin lockfile and node_modules. */
	readonly approval = (args: unknown): "read" | "write" => {
		const action = typeof args === "object" && args !== null && "action" in args ? args.action : undefined;
		return action === undefined || action === "list" || action === "list_dev" || action === "validate"
			? "read"
			: "write";
	};

	#fallbackScope: SessionPluginScope | undefined;

	constructor(
		private readonly session: Pick<ToolSession, "cwd" | "taskDepth" | "devPlugins" | "teamPersona" | "pluginScope">,
	) {}

	static createIf(session: ToolSession): PluginManagerTool {
		return new PluginManagerTool(session);
	}

	#sessionScope(): SessionPluginScope | undefined {
		return this.session.pluginScope ?? activeSessionPluginScope();
	}

	#actionScope(scopeArg: "session" | "all"): SessionPluginScope | undefined {
		if (scopeArg === "all") return undefined;
		const sessionScope = this.#sessionScope();
		if (sessionScope) return sessionScope;
		this.#fallbackScope ??= createSessionPluginScope();
		return this.#fallbackScope;
	}

	async #createMarketplaceManager(pluginScope: SessionPluginScope | undefined): Promise<MarketplaceManager> {
		return new MarketplaceManager({
			marketplacesRegistryPath: getMarketplacesRegistryPath(),
			installedRegistryPath: getInstalledPluginsRegistryPath(),
			projectInstalledRegistryPath: await resolveOrDefaultProjectRegistryPath(this.session.cwd),
			marketplacesCacheDir: getMarketplacesCacheDir(),
			pluginsCacheDir: getPluginsCacheDir(),
			clearPluginRootsCache: clearPluginRootsAndCaches,
			pluginScope: pluginScope ?? null,
		});
	}

	async #resolveMarketplaceTarget(
		manager: MarketplaceManager,
		target: string,
	): Promise<{ name: string; marketplace: string; id: string } | null> {
		const parsed = parsePluginId(target);
		if (!parsed) return null;
		const installed = await manager.listInstalledPlugins().catch(() => []);
		if (installed.some(summary => summary.id === target)) return { ...parsed, id: target };
		const marketplaces = await manager.listAvailableMarketplaces().catch(() => []);
		if (!marketplaces.some(entry => entry.name === parsed.marketplace)) return null;
		return { name: parsed.name, marketplace: parsed.marketplace, id: buildPluginId(parsed.name, parsed.marketplace) };
	}

	async execute(_id: string, params: PluginManagerParams): Promise<AgentToolResult<PluginManagerDetails>> {
		const depth = this.session.taskDepth ?? 0;
		const personaSession = depth === 1 && this.session.teamPersona !== undefined;
		if (!personaSession && depth > 0) assertMainAgentSession(this.name, depth);
		const refusePersonaInstalledAction = (action: string): void => {
			if (!personaSession) return;
			throw new ToolError(
				`A first-level Team persona cannot run plugin_manager ${action}; it may only manage its own persona pack (scaffold/validate/load_dev/reload/discard). Installed plugins and promotion are Team-main or user CLI actions.`,
			);
		};
		const requestedScope = params.scope ?? "session";
		const actionScope = requestedScope === "all" ? undefined : this.#actionScope("session");
		const manager = new PluginManager(this.session.cwd, actionScope ?? null);
		const marketplace = await this.#createMarketplaceManager(actionScope);
		const lookupScope = this.#sessionScope();
		const lookupManager =
			lookupScope && requestedScope === "all" ? new PluginManager(this.session.cwd, lookupScope) : manager;
		const lookupMarketplace =
			lookupScope && requestedScope === "all" ? await this.#createMarketplaceManager(lookupScope) : marketplace;
		switch (params.action) {
			case "list":
				return this.#list(
					requestedScope === "all" ? manager : lookupManager,
					requestedScope === "all" ? marketplace : lookupMarketplace,
					requestedScope === "all" ? undefined : lookupScope,
				);
			case "install":
				refusePersonaInstalledAction("install");
				return this.#install(manager, marketplace, params.target!, requestedScope, actionScope);
			case "uninstall":
				refusePersonaInstalledAction("uninstall");
				return this.#uninstall(
					manager,
					marketplace,
					lookupManager,
					lookupMarketplace,
					params.target!,
					requestedScope,
					actionScope,
				);
			case "set_enabled":
				refusePersonaInstalledAction("set_enabled");
				return this.#setEnabled(
					manager,
					marketplace,
					lookupManager,
					lookupMarketplace,
					params.target!,
					params.enabled!,
					requestedScope,
					actionScope,
				);
			case "list_dev":
				return this.#listDev();
			case "scaffold":
				return this.#scaffold(params.target!, params.description);
			case "validate":
				return this.#validate(params.target!);
			case "load_dev":
				return this.#loadDev(params.target!);
			case "reload":
				return this.#reload(params.target!);
			case "discard":
				return this.#discard(params.target!);
		}
	}

	/**
	 * Dev-plugin actions need a live interactive main session, or a first-level
	 * Team persona session with its persona-scoped runtime (ADR-0094). Print,
	 * unbound headless, and nested-worker sessions refuse instead of creating
	 * plugin files nothing will load.
	 */
	#devRuntime() {
		const depth = this.session.taskDepth ?? 0;
		const personaSession = depth === 1 && this.session.teamPersona !== undefined;
		if (personaSession) {
			if (!this.session.devPlugins) {
				throw new ToolError(
					"This first-level Team persona has no live extension runner for its scoped plugin pack.",
				);
			}
			return this.session.devPlugins();
		}
		if (depth !== 0 || !this.session.devPlugins) {
			throw new ToolError(
				"Development plugins need an interactive main session or a first-level Team persona session; they are unavailable in this session.",
			);
		}
		return this.session.devPlugins();
	}

	#devSummary(plugin: {
		name: string;
		root: string;
		toolNames: readonly string[];
		commands: readonly string[];
	}): NonNullable<PluginManagerDetails["devPlugin"]> {
		return {
			name: plugin.name,
			root: plugin.root,
			loaded: true,
			toolNames: [...plugin.toolNames],
			commandNames: [...plugin.commands],
		};
	}

	async #listDev(): Promise<AgentToolResult<PluginManagerDetails>> {
		const runtime = this.#devRuntime();
		const loaded = new Map(runtime.list().map(plugin => [plugin.name, plugin]));
		const names = [...new Set([...runtime.listAvailable(), ...loaded.keys()])].sort();
		const rows: NonNullable<PluginManagerDetails["devPlugins"]> = names.map((name: string) => {
			const plugin = loaded.get(name);
			return {
				name,
				loaded: plugin !== undefined,
				toolNames: plugin ? [...plugin.toolNames] : [],
				commandNames: plugin ? [...plugin.commands] : [],
			};
		});
		return {
			content: [
				{
					type: "text",
					text:
						rows.length === 0
							? "No development plugins in this session."
							: [
									`Development plugins (${rows.length}, session root ${runtime.sessionRoot}):`,
									...rows.map(
										row =>
											`- ${row.name} [${row.loaded ? "loaded" : "validated"}] tools=${row.toolNames.join(",") || "none"} commands=${row.commandNames.join(",") || "none"}`,
									),
								].join("\n"),
				},
			],
			details: { action: "list_dev", devPlugins: rows },
		};
	}

	async #scaffold(name: string, description: string | undefined): Promise<AgentToolResult<PluginManagerDetails>> {
		const runtime = this.#devRuntime();
		const result = runtime.scaffold(name, description === undefined ? {} : { description });
		const validation = result.validation;
		return {
			content: [
				{
					type: "text",
					text: [
						`Scaffolded ${name} at ${result.root}.`,
						`Files: ${result.files.join(", ")}.`,
						`It registers a read-only example tool and slash command /${name}; edit index.ts to add your own tools, commands, hooks, or skills.`,
						validation.ok
							? "Validation passed; call load_dev to load it into this session."
							: `Validation failed:\n${validation.errors.join("\n")}`,
					].join("\n"),
				},
			],
			details: {
				action: "scaffold",
				devPlugin: { name, root: result.root, loaded: false, toolNames: [], commandNames: [] },
				validation: {
					ok: validation.ok,
					errors: [...validation.errors],
					warnings: [...validation.warnings],
					...(validation.entry === undefined ? {} : { entry: validation.entry }),
					pages: validation.pages.map((page: any) => ({ ...page })),
				},
			},
		};
	}

	async #validate(name: string): Promise<AgentToolResult<PluginManagerDetails>> {
		const validation = this.#devRuntime().validate(name);
		return {
			content: [
				{
					type: "text",
					text: validation.ok
						? `Validation passed for ${name}. Entry: ${validation.entry ?? "none"}. Pages: ${validation.pages.length}.`
						: `Validation failed for ${name}:\n${validation.errors.join("\n")}`,
				},
			],
			details: {
				action: "validate",
				validation: {
					ok: validation.ok,
					errors: [...validation.errors],
					warnings: [...validation.warnings],
					...(validation.entry === undefined ? {} : { entry: validation.entry }),
					pages: validation.pages.map((page: any) => ({ ...page })),
				},
			},
		};
	}

	async #loadDev(name: string): Promise<AgentToolResult<PluginManagerDetails>> {
		const result = await this.#devRuntime().loadDev(name);
		const tools = result.plugin.toolNames.join(", ") || "none";
		const commands = result.plugin.commands.join(", ") || "none";
		return {
			content: [
				{
					type: "text",
					text: `Loaded ${name} into this session. Tools: ${tools}. Commands: ${commands}. Edits reload at the end of the next turn.`,
				},
			],
			details: {
				action: "load_dev",
				devPlugin: this.#devSummary(result.plugin),
				validation: {
					ok: true,
					errors: [],
					warnings: [...result.warnings],
					...(result.validation.entry === undefined ? {} : { entry: result.validation.entry }),
					pages: result.validation.pages.map((page: any) => ({ ...page })),
				},
			},
		};
	}

	async #reload(name: string): Promise<AgentToolResult<PluginManagerDetails>> {
		const result = await this.#devRuntime().reload(name);
		if (!result) throw new ToolError(`Plugin "${name}" is not loaded.`);
		const tools = result.plugin.toolNames.join(", ") || "none";
		const commands = result.plugin.commands.join(", ") || "none";
		return {
			content: [{ type: "text", text: `Reloaded ${name}. Tools: ${tools}. Commands: ${commands}.` }],
			details: { action: "reload", devPlugin: this.#devSummary(result.plugin) },
		};
	}

	async #discard(name: string): Promise<AgentToolResult<PluginManagerDetails>> {
		const runtime = this.#devRuntime();
		await runtime.discard(name);
		return {
			content: [{ type: "text", text: `Discarded development plugin ${name}.` }],
			details: { action: "discard" },
		};
	}

	async #list(
		manager: PluginManager,
		marketplace: MarketplaceManager,
		sessionScope: SessionPluginScope | undefined,
	): Promise<AgentToolResult<PluginManagerDetails>> {
		const [plugins, dependencies, marketplaceSummaries] = await Promise.all([
			manager.list(),
			readInstalledPluginDependencies(),
			marketplace.listInstalledPlugins().catch(() => []),
		]);
		const summaries: PluginSummary[] = await Promise.all(
			plugins.map(async plugin =>
				pluginSummary(plugin, await resolvePluginSource(plugin.name, plugin, dependencies)),
			),
		);
		for (const summary of marketplaceSummaries) {
			const entry =
				summary.entries.find(candidate => sessionScope && candidate.sessionId === sessionScope.id) ??
				summary.entries.find(candidate => candidate.sessionId === undefined) ??
				summary.entries[0];
			if (!entry) continue;
			const parsed = parsePluginId(summary.id);
			summaries.push({
				name: parsed?.name ?? summary.id,
				version: entry.version,
				source: summary.id,
				enabled: entry.enabled !== false,
				path: entry.installPath,
				ownership: entry.sessionId === undefined ? "global" : "session",
				...(entry.sessionId === undefined ? {} : { sessionId: entry.sessionId }),
			});
		}
		const text =
			summaries.length === 0
				? "No plugins installed."
				: [
						`Installed plugins (${summaries.length}):`,
						...summaries.map(
							plugin =>
								`- ${plugin.name}@${plugin.version} [${plugin.enabled ? "enabled" : "disabled"}, ${plugin.ownership ?? "global"}] source=${plugin.source}`,
						),
					].join("\n");
		return { content: [{ type: "text", text }], details: { action: "list", plugins: summaries } };
	}

	async #install(
		manager: PluginManager,
		marketplace: MarketplaceManager,
		target: string,
		scopeArg: "session" | "all",
		scope: SessionPluginScope | undefined,
	): Promise<AgentToolResult<PluginManagerDetails>> {
		const spec = target.trim();
		if (spec.length === 0) throw new ToolError("install requires a non-empty target.");
		const sessionNote =
			scopeArg === "session" ? ` Installed for this session only${scope ? ` (session ${scope.id})` : ""}.` : "";
		const note = `${sessionNote.trim()}${sessionNote ? " " : ""}${PLUGIN_RESTART_REQUIRED}`.trim();
		if (!isLocalPathSpec(spec)) {
			const marketplaceTarget = await this.#resolveMarketplaceTarget(marketplace, spec);
			if (marketplaceTarget) {
				const entry = await marketplace.installPlugin(marketplaceTarget.name, marketplaceTarget.marketplace, {
					scope: "user",
				});
				const summary: PluginSummary = {
					name: marketplaceTarget.name,
					version: entry.version,
					source: marketplaceTarget.id,
					enabled: entry.enabled !== false || scopeArg === "session",
					path: entry.installPath,
					ownership: entry.sessionId === undefined ? "global" : "session",
					...(entry.sessionId === undefined ? {} : { sessionId: entry.sessionId }),
				};
				return {
					content: [
						{
							type: "text",
							text: `Installed ${summary.name}@${summary.version} from ${spec} (${summary.enabled ? "enabled" : "disabled"}).${sessionNote}\n${PLUGIN_RESTART_REQUIRED}`,
						},
					],
					details: {
						action: "install",
						plugin: summary,
						scope: scopeArg,
						...(scopeArg === "session" && scope ? { sessionId: scope.id } : {}),
						restartRequired: true,
						note,
					},
				};
			}
		}
		// Local directories go through `link()` — the same route `zetacode plugin
		// install <path>` takes. Package and git specs go through `install()`,
		// which owns validation, the bun build, and rollback.
		const plugin = isLocalPathSpec(spec)
			? await manager.link(path.resolve(this.session.cwd, expandHome(spec)))
			: await manager.install(spec);
		const summary = pluginSummary(plugin, spec);
		return {
			content: [
				{
					type: "text",
					text: `Installed ${summary.name}@${summary.version} from ${spec} (${summary.enabled ? "enabled" : "disabled"}).${sessionNote}\n${PLUGIN_RESTART_REQUIRED}`,
				},
			],
			details: {
				action: "install",
				plugin: summary,
				scope: scopeArg,
				...(scopeArg === "session" && scope ? { sessionId: scope.id } : {}),
				restartRequired: true,
				note,
			},
		};
	}

	async #uninstall(
		manager: PluginManager,
		marketplace: MarketplaceManager,
		lookupManager: PluginManager,
		lookupMarketplace: MarketplaceManager,
		target: string,
		scopeArg: "session" | "all",
		scope: SessionPluginScope | undefined,
	): Promise<AgentToolResult<PluginManagerDetails>> {
		const spec = target.trim();
		if (spec.length === 0) throw new ToolError("uninstall requires a non-empty target.");
		const effectiveLookupMarketplace = scopeArg === "session" ? marketplace : lookupMarketplace;
		const marketplaceTarget = await this.#resolveMarketplaceTarget(effectiveLookupMarketplace, spec);
		if (marketplaceTarget) {
			const summaries = await effectiveLookupMarketplace.listInstalledPlugins();
			const summary = summaries.find(candidate => candidate.id === marketplaceTarget.id);
			if (!summary) {
				throw new ToolError(
					`Plugin "${spec}" is not installed. Use action "list" to see installed plugins; install it first.`,
				);
			}
			const entry =
				summary.entries.find(candidate => scope && candidate.sessionId === scope.id) ??
				summary.entries.find(candidate => candidate.sessionId === undefined) ??
				summary.entries[0];
			if (!entry) throw new ToolError(`Plugin "${spec}" is not installed.`);
			const ownership = entry.sessionId === undefined ? "global" : "session";
			const baseSummary: PluginSummary = {
				name: marketplaceTarget.name,
				version: entry.version,
				source: summary.id,
				enabled: entry.enabled !== false,
				path: entry.installPath,
				ownership,
				...(entry.sessionId === undefined ? {} : { sessionId: entry.sessionId }),
			};
			if (scopeArg === "session") {
				if (ownership === "session" && scope && entry.sessionId === scope.id) {
					await marketplace.uninstallPlugin(summary.id);
					const resultSummary = { ...baseSummary, enabled: false };
					const note = `Uninstalled session-owned plugin ${resultSummary.name}.\n${PLUGIN_RESTART_REQUIRED}`;
					return {
						content: [{ type: "text", text: note }],
						details: {
							action: "uninstall",
							plugin: resultSummary,
							scope: scopeArg,
							sessionId: scope.id,
							restartRequired: true,
							note,
						},
					};
				}
				if (scope) await marketplace.setPluginEnabled(summary.id, false);
				const resultSummary: PluginSummary = { ...baseSummary, enabled: false, ownership: "global" };
				const note = `Plugin ${resultSummary.name} is globally installed; disabled for this session only (global installation unchanged).\n${PLUGIN_RESTART_REQUIRED}`;
				return {
					content: [{ type: "text", text: note }],
					details: {
						action: "uninstall",
						plugin: resultSummary,
						scope: scopeArg,
						...(scope ? { sessionId: scope.id } : {}),
						restartRequired: true,
						note,
					},
				};
			}
			await marketplace.uninstallPlugin(summary.id, undefined, { includeSessionOwned: true });
			const resultSummary = { ...baseSummary, enabled: false };
			const note = `Uninstalled ${resultSummary.name}.\n${PLUGIN_RESTART_REQUIRED}`;
			return {
				content: [{ type: "text", text: note }],
				details: {
					action: "uninstall",
					plugin: resultSummary,
					scope: scopeArg,
					restartRequired: true,
					note,
				},
			};
		}

		const effectiveLookupManager = scopeArg === "session" ? manager : lookupManager;
		const dependencies = await readInstalledPluginDependencies();
		const existing = await effectiveLookupManager.getPlugin(spec);
		if (!existing) {
			throw new ToolError(
				`Plugin "${spec}" is not installed. Use action "list" to see installed plugins; install it first.`,
			);
		}
		const source = await resolvePluginSource(existing.name, existing, dependencies);
		if (scopeArg === "session") {
			if (existing.sessionId !== undefined && scope && existing.sessionId === scope.id) {
				await manager.uninstall(existing.name);
				if (scope) scope.setOverride(sessionPluginKeys(existing.name, spec), undefined);
				const summary: PluginSummary = {
					name: existing.name,
					version: existing.version,
					source,
					enabled: false,
					path: existing.path,
					ownership: "session",
					sessionId: scope.id,
				};
				const note = `Uninstalled session-owned plugin ${summary.name}@${summary.version}.\n${PLUGIN_RESTART_REQUIRED}`;
				return {
					content: [{ type: "text", text: note }],
					details: {
						action: "uninstall",
						plugin: summary,
						scope: scopeArg,
						...(scope ? { sessionId: scope.id } : {}),
						restartRequired: true,
						note,
					},
				};
			}
			if (scope) scope.setOverride(sessionPluginKeys(existing.name, spec), false);
			const summary: PluginSummary = {
				name: existing.name,
				version: existing.version,
				source,
				enabled: false,
				path: existing.path,
				ownership: "global",
			};
			const note = `Plugin ${summary.name}@${summary.version} is globally installed; disabled for this session only (global installation unchanged).\n${PLUGIN_RESTART_REQUIRED}`;
			return {
				content: [{ type: "text", text: note }],
				details: {
					action: "uninstall",
					plugin: summary,
					scope: scopeArg,
					...(scope ? { sessionId: scope.id } : {}),
					restartRequired: true,
					note,
				},
			};
		}
		await manager.uninstall(existing.name);
		const currentScope = this.#sessionScope();
		if (currentScope) currentScope.setOverride(sessionPluginKeys(existing.name, spec), undefined);
		const summary: PluginSummary = {
			name: existing.name,
			version: existing.version,
			source,
			enabled: false,
			path: existing.path,
			ownership: existing.sessionId === undefined ? "global" : "session",
			...(existing.sessionId === undefined ? {} : { sessionId: existing.sessionId }),
		};
		const note = `Uninstalled ${summary.name}@${summary.version}.\n${PLUGIN_RESTART_REQUIRED}`;
		return {
			content: [{ type: "text", text: note }],
			details: {
				action: "uninstall",
				plugin: summary,
				scope: scopeArg,
				restartRequired: true,
				note,
			},
		};
	}

	async #setEnabled(
		manager: PluginManager,
		marketplace: MarketplaceManager,
		lookupManager: PluginManager,
		lookupMarketplace: MarketplaceManager,
		target: string,
		enabled: boolean,
		scopeArg: "session" | "all",
		scope: SessionPluginScope | undefined,
	): Promise<AgentToolResult<PluginManagerDetails>> {
		const spec = target.trim();
		if (spec.length === 0) throw new ToolError("set_enabled requires a non-empty target.");
		const effectiveLookupMarketplace = scopeArg === "session" ? marketplace : lookupMarketplace;
		const marketplaceTarget = await this.#resolveMarketplaceTarget(effectiveLookupMarketplace, spec);
		if (marketplaceTarget) {
			const summaries = await effectiveLookupMarketplace.listInstalledPlugins();
			const summary = summaries.find(candidate => candidate.id === marketplaceTarget.id);
			if (!summary) {
				throw new ToolError(
					`Plugin "${spec}" is not installed. Use action "list" to see installed plugins; install it first.`,
				);
			}
			await marketplace.setPluginEnabled(summary.id, enabled);
			const updatedSummaries = await marketplace.listInstalledPlugins().catch(() => []);
			const updated = updatedSummaries.find(candidate => candidate.id === summary.id) ?? summary;
			const entry =
				updated.entries.find(candidate => scope && candidate.sessionId === scope.id) ??
				updated.entries.find(candidate => candidate.sessionId === undefined) ??
				updated.entries[0];
			const ownership: "global" | "session" = entry?.sessionId === undefined ? "global" : "session";
			const resultSummary: PluginSummary = {
				name: marketplaceTarget.name,
				version: entry?.version ?? "unknown",
				source: summary.id,
				enabled: entry ? entry.enabled !== false : enabled,
				...(entry?.installPath ? { path: entry.installPath } : {}),
				ownership,
				...(entry?.sessionId ? { sessionId: entry.sessionId } : {}),
			};
			const note =
				scopeArg === "session"
					? `Plugin ${resultSummary.name}@${resultSummary.version} is now ${resultSummary.enabled ? "enabled" : "disabled"} for this session only (session override; persisted state unchanged).\n${PLUGIN_RESTART_REQUIRED}`
					: `Plugin ${resultSummary.name}@${resultSummary.version} is now ${resultSummary.enabled ? "enabled" : "disabled"} globally.\n${PLUGIN_RESTART_REQUIRED}`;
			return {
				content: [{ type: "text", text: note }],
				details: {
					action: "set_enabled",
					plugin: resultSummary,
					scope: scopeArg,
					...(scopeArg === "session" && scope ? { sessionId: scope.id } : {}),
					restartRequired: true,
					note,
				},
			};
		}

		const effectiveLookupManager = scopeArg === "session" ? manager : lookupManager;
		const existing = await effectiveLookupManager.getPlugin(spec);
		if (!existing) {
			throw new ToolError(
				`Plugin "${spec}" is not installed. Use action "list" to see installed plugins; install it first.`,
			);
		}
		await manager.setEnabled(existing.name, enabled);
		const dependencies = await readInstalledPluginDependencies();
		const effective =
			(scopeArg === "session"
				? await manager.getPlugin(existing.name)
				: await lookupManager.getPlugin(existing.name)
			)?.enabled ?? enabled;
		const summary = pluginSummary(
			{ ...existing, enabled: effective },
			await resolvePluginSource(existing.name, existing, dependencies),
		);
		const note =
			scopeArg === "session"
				? `Plugin ${summary.name}@${summary.version} is now ${enabled ? "enabled" : "disabled"} for this session only (session override; persisted state unchanged).\n${PLUGIN_RESTART_REQUIRED}`
				: `Plugin ${summary.name}@${summary.version} is now ${enabled ? "enabled" : "disabled"} globally.\n${PLUGIN_RESTART_REQUIRED}`;
		return {
			content: [{ type: "text", text: note }],
			details: {
				action: "set_enabled",
				plugin: summary,
				scope: scopeArg,
				...(scopeArg === "session" && scope ? { sessionId: scope.id } : {}),
				restartRequired: true,
				note,
			},
		};
	}
}
