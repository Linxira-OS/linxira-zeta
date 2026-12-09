/**
 * Custom command loader - loads TypeScript command modules using native Bun import.
 *
 * Dependencies (the arktype validation and pi-coding-agent) are injected via the
 * CustomCommandAPI to avoid import resolution issues with custom commands loaded from user directories.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { type } from "@linxiraos/zeta-schema";
import * as zod from "@linxiraos/zeta-schema/zod";
import {
	getAgentDir,
	getProjectDir,
	isEnoent,
	logger,
	stripWindowsExtendedLengthPathPrefix,
} from "@linxiraos/pi-utils";
import { getConfigDirs } from "../../config";

import { execCommand } from "../../exec/exec";
import { getCodingAgentApi } from "../host-api";
import * as typebox from "../legacy-typebox";
import { assertBunCanImport } from "../module-path";
import { GreenCommand } from "./bundled/ci-green";
import { AnnotateCommand } from "./bundled/annotate/command";
import { RelayCommand } from "./bundled/relay";
import { ReviewCommand } from "./bundled/review";
import type {
	CustomCommand,
	CustomCommandAPI,
	CustomCommandFactory,
	CustomCommandSource,
	CustomCommandsLoadResult,
	LoadedCustomCommand,
} from "./types";

const arktype = Object.assign(Function.prototype.bind.call(type, undefined) as typeof type, type, { type });

/**
 * Import specifier that re-reads an edited command module inside this process.
 *
 * The `?mtime` tag rewrites the module's cache key, so a hot reload observes the
 * edited file instead of Bun's cached evaluation. Bun keys query strings for
 * bare filesystem-path specifiers but ignores them on `file://` URLs (see the
 * documented Windows caveat in docs/extension-loading.md), so the tag rides a
 * forward-slashed path rather than a file URL.
 */
async function commandImportSpecifier(commandPath: string): Promise<string> {
	try {
		const stats = await fs.promises.stat(commandPath);
		// mtime alone collides for edits inside one filesystem timestamp tick;
		// the size distinguishes them.
		const tag = `${stats.mtimeMs}-${stats.size}`;
		return `${stripWindowsExtendedLengthPathPrefix(commandPath).replaceAll("\\", "/")}?mtime=${tag}`;
	} catch {
		// Unreadable or missing: import the bare path and let the caller report it.
		return commandPath;
	}
}

/**
 * Load a single command module using native Bun import.
 */
async function loadCommandModule(
	commandPath: string,
	_cwd: string,
	sharedApi: CustomCommandAPI,
): Promise<{ commands: CustomCommand[] | null; error: string | null }> {
	try {
		await assertBunCanImport(commandPath);
		// Dynamic import is required: the module path is chosen at runtime from the
		// user's command directories and its cache-buster changes with each edit.
		const module = await import(await commandImportSpecifier(commandPath));
		const factory = (module.default ?? module) as CustomCommandFactory;

		if (typeof factory !== "function") {
			return { commands: null, error: "Command must export a default function" };
		}

		const result = await factory(sharedApi);
		const commands = Array.isArray(result) ? result : [result];

		// Validate commands
		for (const cmd of commands) {
			if (!cmd.name || typeof cmd.name !== "string") {
				return { commands: null, error: "Command must have a name" };
			}
			if (!cmd.description || (typeof cmd.description !== "string" && typeof cmd.description !== "function")) {
				return { commands: null, error: `Command "${cmd.name}" must have a description` };
			}
			for (const [field, value] of [
				["agent", cmd.agent],
				["model", cmd.model],
				["template", cmd.template],
			] as const) {
				if (value !== undefined && (typeof value !== "string" || !value.trim())) {
					return { commands: null, error: `Command "${cmd.name}" ${field} must be a non-empty string` };
				}
			}
			if (cmd.execute !== undefined && typeof cmd.execute !== "function") {
				return { commands: null, error: `Command "${cmd.name}" execute must be a function` };
			}
			if (cmd.execute === undefined && cmd.template === undefined) {
				return { commands: null, error: `Command "${cmd.name}" must have an execute function or template` };
			}
		}

		return { commands, error: null };
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		return { commands: null, error: `Failed to load command: ${message}` };
	}
}

export interface DiscoverCustomCommandsOptions {
	/** Current working directory. Default: getProjectDir() */
	cwd?: string;
	/** Agent config directory. Default: from getAgentDir() */
	agentDir?: string;
}

export interface DiscoverCustomCommandsResult {
	/** Paths to command modules */
	paths: Array<{ path: string; source: CustomCommandSource }>;
	/**
	 * Command roots that were scanned, in precedence order, existing directories
	 * only. Reported so the hot-reload watcher can watch exactly the directories
	 * discovery reads from, including roots that currently hold no command.
	 */
	dirs: Array<{ path: string; source: CustomCommandSource }>;
}

/** Index filenames a command directory may expose, in precedence order. */
export const CUSTOM_COMMAND_INDEX_FILENAMES = ["index.ts", "index.js", "index.mjs", "index.cjs"] as const;

/**
 * Discover custom command modules (TypeScript slash commands).
 * Markdown slash commands are handled by core/slash-commands.ts.
 */
export async function discoverCustomCommands(
	options: DiscoverCustomCommandsOptions = {},
): Promise<DiscoverCustomCommandsResult> {
	const cwd = options.cwd ?? getProjectDir();
	const agentDir = options.agentDir ?? getAgentDir();
	const paths: Array<{ path: string; source: CustomCommandSource }> = [];
	const seen = new Set<string>();

	const addPath = (commandPath: string, source: CustomCommandSource): void => {
		const resolved = path.resolve(commandPath);
		if (seen.has(resolved)) return;
		seen.add(resolved);
		paths.push({ path: resolved, source });
	};

	const commandDirs: Array<{ path: string; source: CustomCommandSource }> = [];
	if (agentDir) {
		const userCommandsDir = path.join(agentDir, "commands");
		if (fs.existsSync(userCommandsDir)) {
			commandDirs.push({ path: userCommandsDir, source: "user" });
		}
	}

	for (const entry of getConfigDirs("commands", { cwd, existingOnly: true })) {
		const source = entry.level === "user" ? "user" : "project";
		if (!commandDirs.some(d => d.path === entry.path)) {
			commandDirs.push({ path: entry.path, source });
		}
	}

	for (const { path: commandsDir, source } of commandDirs) {
		let entries: fs.Dirent[];
		try {
			entries = await fs.promises.readdir(commandsDir, { withFileTypes: true });
		} catch (error) {
			if (!isEnoent(error)) {
				logger.warn("Failed to read custom commands directory", { path: commandsDir, error: String(error) });
			}
			continue;
		}
		for (const entry of entries) {
			if (entry.name.startsWith(".")) continue;
			// A plain `readdir(withFileTypes)` reports a symlink as a link rather than the
			// type it points at, so linking a shared command package into the commands dir
			// would drop it silently. Match the skill loader and the hook loader and accept
			// links here; the index.* probe below narrows it back to a real directory.
			if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
			const commandDir = path.join(commandsDir, entry.name);

			for (const filename of CUSTOM_COMMAND_INDEX_FILENAMES) {
				const candidate = path.join(commandDir, filename);
				if (fs.existsSync(candidate)) {
					addPath(candidate, source);
					break;
				}
			}
		}
	}

	return { paths, dirs: commandDirs };
}

export interface LoadCustomCommandsOptions {
	/** Current working directory. Default: getProjectDir() */
	cwd?: string;
	/** Agent config directory. Default: from getAgentDir() */
	agentDir?: string;
}

/**
 * Load bundled commands (shipped with pi-coding-agent).
 */
function loadBundledCommands(sharedApi: CustomCommandAPI): LoadedCustomCommand[] {
	const bundled: LoadedCustomCommand[] = [];

	// Add bundled commands here
	bundled.push({
		path: "bundled:green",
		resolvedPath: "bundled:green",
		command: new GreenCommand(sharedApi),
		source: "bundled",
	});
	bundled.push({
		path: "bundled:review",
		resolvedPath: "bundled:review",
		command: new ReviewCommand(sharedApi),
		source: "bundled",
	});
	bundled.push({
		path: "bundled:annotate",
		resolvedPath: "bundled:annotate",
		command: new AnnotateCommand(sharedApi),
		source: "bundled",
	});
	bundled.push({
		path: "bundled:relay",
		resolvedPath: "bundled:relay",
		command: new RelayCommand(sharedApi),
		source: "bundled",
	});

	return bundled;
}

/**
 * Discover and load custom commands from standard locations.
 */
export async function loadCustomCommands(options: LoadCustomCommandsOptions = {}): Promise<CustomCommandsLoadResult> {
	const cwd = options.cwd ?? getProjectDir();
	const agentDir = options.agentDir ?? getAgentDir();

	const { paths } = await discoverCustomCommands({ cwd, agentDir });

	const commands: LoadedCustomCommand[] = [];
	const errors: Array<{ path: string; error: string }> = [];
	const seenNames = new Set<string>();

	// Shared API object - all commands get the same instance
	const sharedApi: CustomCommandAPI = {
		cwd,
		exec: (command: string, args: string[], execOptions) =>
			execCommand(command, args, execOptions?.cwd ?? cwd, execOptions),
		typebox,
		arktype,
		zod,
		get pi() {
			return getCodingAgentApi();
		},
	};

	// 1. Load bundled commands first (lowest priority - can be overridden)
	for (const loaded of loadBundledCommands(sharedApi)) {
		seenNames.add(loaded.command.name);
		commands.push(loaded);
	}

	// 2. Load user/project commands (can override bundled)
	for (const { path: commandPath, source } of paths) {
		const { commands: loadedCommands, error } = await loadCommandModule(commandPath, cwd, sharedApi);

		if (error) {
			errors.push({ path: commandPath, error });
			continue;
		}

		if (loadedCommands) {
			for (const command of loadedCommands) {
				// Allow overriding bundled commands, but not user/project conflicts
				const existingIdx = commands.findIndex(c => c.command.name === command.name);
				if (existingIdx !== -1) {
					const existing = commands[existingIdx];
					if (existing.source === "bundled") {
						// Override bundled command
						commands.splice(existingIdx, 1);
						seenNames.delete(command.name);
					} else {
						// Conflict between user/project commands
						errors.push({
							path: commandPath,
							error: `Command name "${command.name}" conflicts with existing command`,
						});
						continue;
					}
				}

				seenNames.add(command.name);
				commands.push({
					path: commandPath,
					resolvedPath: path.resolve(commandPath),
					command,
					source,
				});
			}
		}
	}

	return { commands, errors };
}
