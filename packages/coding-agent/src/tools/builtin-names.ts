import type { AgentTool } from "@linxiraos/pi-agent-core";

export const BUILTIN_TOOL_NAMES = [
	"read",
	"bash",
	"edit",
	"ast_grep",
	"ast_edit",
	"ask",
	"ask_session",
	"debug",
	"eval",
	"github",
	"gitlab",
	"tea",
	"glob",
	"grep",
	"find",
	"lsp",
	"checkpoint",
	"rewind",
	"context_notes",
	"new_context",
	"security_scan",
	"task",
	"wait",
	"todo",
	"mode",
	"time",
	"calendar",
	"board",
	"tracking_update",
	"web_search",
	"write",
	"memory_edit",
	"retain",
	"recall",
	"reflect",
	"learn",
	"manage_skill",
	"manage_agent",
	"persona_manage",
	"plugin_manager",
	"plugin_inspect",
	"mcp_manage",
	"local_room_read",
	"local_room_post",
	"local_room_reply",
	"local_room_forward",
	"im_control",
	"present",
] as const;

export type BuiltinToolName = (typeof BUILTIN_TOOL_NAMES)[number];

/** The minimal Pi-style core surface: also the `super-minimal` tool profile and safe-mode default. */
export const SUPER_MINIMAL_TOOL_NAMES = ["read", "write", "edit", "bash"] as const;

/**
 * CLI help entry for a built-in: its summary and whether default settings activate it. A
 * `detected` tool needs no setting change but appears only when `detectedWhen` holds.
 */
export type BuiltinToolHelp =
	| { summary: string; defaultState: "on" | "off" }
	| { summary: string; defaultState: "detected"; detectedWhen: string };

/**
 * Keyed by name so a new tool cannot ship without help; `test/tools/builtin-defaults.test.ts` checks
 * `defaultState`. Entry order is CLI help order: most-used tools first, specialized ones last.
 */
export const BUILTIN_TOOL_HELP: Record<BuiltinToolName, BuiltinToolHelp> = {
	read: { summary: "Read files, directories, URLs, archives, and databases", defaultState: "on" },
	edit: { summary: "Edit files in place", defaultState: "on" },
	write: { summary: "Create or overwrite files", defaultState: "on" },
	bash: { summary: "Execute shell commands", defaultState: "on" },
	grep: { summary: "Search file contents by regex", defaultState: "on" },
	glob: { summary: "Find files by glob pattern", defaultState: "on" },
	find: {
		summary: "Find code by describing what it does",
		defaultState: "detected",
		detectedWhen: "a native judge model is available",
	},
	eval: { summary: "Run Python/JS cells with browser, computer, and binary-analysis helpers", defaultState: "on" },
	task: { summary: "Launch subagents for parallel work", defaultState: "on" },
	wait: { summary: "Wait for background jobs", defaultState: "on" },
	todo: { summary: "Track a todo list", defaultState: "on" },
	mode: { summary: "Enter or leave a session mode", defaultState: "on" },
	time: { summary: "Report the current time and control time injection", defaultState: "on" },
	calendar: { summary: "Read and edit project calendar events", defaultState: "on" },
	board: { summary: "Read and edit project board cards", defaultState: "off" },
	tracking_update: { summary: "Update tracking Now/Next/Past timeline", defaultState: "off" },
	ask: { summary: "Ask the user questions (interactive mode only)", defaultState: "on" },
	ask_session: {
		summary: "Ask another session, including closed or past sessions, through zetecode serve",
		defaultState: "on",
	},
	web_search: { summary: "Search the web", defaultState: "on" },
	lsp: { summary: "Language server queries (code intelligence)", defaultState: "on" },
	ast_edit: { summary: "Rewrite code with AST patterns", defaultState: "on" },
	debug: { summary: "Debug a running process over DAP", defaultState: "on" },
	ast_grep: { summary: "Search code with AST patterns", defaultState: "off" },
	github: { summary: "Query and act on GitHub repositories, issues, and PRs", defaultState: "off" },
	gitlab: { summary: "Query and act on GitLab projects, issues, MRs, and CI pipelines", defaultState: "off" },
	tea: { summary: "Query and act on self-hosted Gitea repositories, issues, PRs, and Actions", defaultState: "off" },
	checkpoint: { summary: "Save a git-based checkpoint of session state", defaultState: "off" },
	rewind: { summary: "Rewind to a saved checkpoint", defaultState: "off" },
	context_notes: { summary: "Read or replace the session's persistent context notes", defaultState: "off" },
	new_context: { summary: "Request a fresh context window after the current turn", defaultState: "off" },
	retain: { summary: "Store facts in long-term memory", defaultState: "off" },
	recall: { summary: "Search long-term memory", defaultState: "off" },
	reflect: { summary: "Synthesize an answer from long-term memory", defaultState: "off" },
	memory_edit: { summary: "Edit or forget long-term memories", defaultState: "off" },
	learn: { summary: "Capture reusable lessons in long-term memory", defaultState: "off" },
	manage_skill: { summary: "Create, update, or delete managed skills", defaultState: "off" },
	manage_agent: {
		summary: "Create, enable/disable, or regroup a persistent agent preset, or create a user group",
		defaultState: "detected",
		detectedWhen: "the main session has an interactive form UI",
	},
	persona_manage: {
		summary: "Create, edit, enable/disable, or delete Team personas and their identity packs",
		defaultState: "on",
	},
	plugin_manager: {
		summary: "Manage installed plugins and create session-local development plugins and slash commands",
		defaultState: "on",
	},
	plugin_inspect: { summary: "Inspect one installed plugin's manifest and validation state", defaultState: "on" },
	mcp_manage: {
		summary: "Manage MCP presets/servers and admit on-demand MCP tools for this session",
		defaultState: "on",
	},
	local_room_read: { summary: "Read the durable local Super/Repo/Main room log", defaultState: "on" },
	local_room_post: { summary: "Post a message to a local room", defaultState: "on" },
	local_room_reply: { summary: "Reply to a local room event", defaultState: "on" },
	local_room_forward: { summary: "Forward a local room event with provenance", defaultState: "on" },
	im_control: {
		summary: "Control IM workspaces, sessions, language and model",
		defaultState: "detected",
		detectedWhen: "the session has an IM relay",
	},
	present: {
		summary: "Write a self-contained HTML report artifact and return a compact card",
		defaultState: "off",
	},
	security_scan: { summary: "Run security scans", defaultState: "off" },
};

export const HIDDEN_TOOL_NAMES = ["yield", "goal", "think"] as const;

export type HiddenToolName = (typeof HIDDEN_TOOL_NAMES)[number];

const LEGACY_BUILTIN_TOOL_NAME_ALIASES: ReadonlyMap<string, BuiltinToolName> = new Map([["search", "grep"]]);

const CANONICAL_TOOL_NAMES: Record<string, true> = Object.fromEntries(
	[...BUILTIN_TOOL_NAMES, ...HIDDEN_TOOL_NAMES].map(name => [name, true]),
);

/** Canonicalize built-in IDs and legacy aliases. Leave plugin names unchanged. */
export function normalizeToolName(name: string): string {
	const lower = name.toLowerCase();
	return LEGACY_BUILTIN_TOOL_NAME_ALIASES.get(lower) ?? (Object.hasOwn(CANONICAL_TOOL_NAMES, lower) ? lower : name);
}

/**
 * Claude Code tool names (lowercased) and the omp built-in that covers each. Only names with a real
 * equivalent are listed; Claude-only tools such as `ExitPlanMode` or `KillShell` have none.
 */
export const CLAUDE_CODE_TOOL_NAMES: ReadonlyMap<string, BuiltinToolName> = new Map([
	["task", "task"],
	["agent", "task"],
	["bash", "bash"],
	["read", "read"],
	["notebookread", "read"],
	["ls", "read"],
	["webfetch", "read"],
	["skill", "read"],
	["write", "write"],
	["edit", "edit"],
	["multiedit", "edit"],
	["notebookedit", "edit"],
	["glob", "glob"],
	["grep", "grep"],
	["websearch", "web_search"],
	["todowrite", "todo"],
	["todoread", "todo"],
	["askuserquestion", "ask"],
]);

/** Canonicalize a tool name written in the Claude Code dialect, falling back to {@link normalizeToolName}. */
export function normalizeClaudeCodeToolName(name: string): string {
	return CLAUDE_CODE_TOOL_NAMES.get(name.toLowerCase()) ?? normalizeToolName(name);
}

/** Normalize and deduplicate tool names while preserving first-seen order. */
export function normalizeToolNames(names: Iterable<string>): string[] {
	const out: string[] = [];
	const seen = new Set<string>();
	for (const name of names) {
		const normalized = normalizeToolName(name);
		if (seen.has(normalized)) continue;
		seen.add(normalized);
		out.push(normalized);
	}
	return out;
}

/**
 * Presentation order of an enabled tool set: built-ins keep their given order, then every other
 * tool sorted by name. MCP servers connect and extensions register tools at arbitrary times, so
 * arrival order would otherwise reach the provider tool array, `eval`'s tool-name list and the
 * tool-command docs, and change the cached request prefix between launches (issue #20327).
 * Applied by `SessionTools` on every tool-set change and by the SDK's initial presentation.
 */
export function presentationOrder(names: readonly string[], builtIns: ReadonlySet<string>): string[] {
	const others = names.filter(name => !builtIns.has(name)).sort();
	return [...names.filter(name => builtIns.has(name)), ...others];
}

/** The name the model calls tool `name` by (its custom wire name when it declares one), for prompts that reference it. */
export function toolWireName(registry: ReadonlyMap<string, AgentTool>, name: string): string {
	const tool = registry.get(name);
	return typeof tool?.customWireName === "string" ? tool.customWireName : name;
}

/** MCP tool names carry the `mcp__<server>_<tool>` prefix minted by `createMCPToolName`. */
export function isMCPToolName(name: string): boolean {
	return name.startsWith("mcp__");
}
