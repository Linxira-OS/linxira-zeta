/**
 * Main-agent-assisted preset and group drafts: validation, frontmatter rendering,
 * and project/user-scope persistence shared by the `manage_agent` tool.
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { YAML } from "bun";
import { CONFIG_DIR_NAME, getAgentDir } from "@linxiraos/pi-utils";
import { normalizeToolName } from "../tools/builtin-names";
import {
	AGENT_GROUP_IDS,
	isBuiltinGroupId,
	JsonUserAgentGroupStore,
	USER_AGENT_GROUP_FILE,
	type AgentGroup,
	type UserAgentGroupParent,
} from "./agent-groups";
import { DEFAULT_AGENT_GROUP_ID } from "./types";

export type AgentPresetScope = "project" | "user";

export interface AgentPresetDraft {
	name: string;
	displayName: string;
	description: string;
	systemPrompt: string;
	tools: string[];
	groups: string[];
	ownsTodo: boolean;
	scope: AgentPresetScope;
}

export interface UserGroupDraft {
	id: string;
	label: string;
	parentId: UserAgentGroupParent;
	scope: AgentPresetScope;
}

const PRESET_NAME_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const USER_GROUP_ID_PATTERN = /^user:[a-z0-9][a-z0-9-]*$/;
const CJK_PATTERN = /[\u3400-\u9fff]/;
const USER_GROUP_PARENTS: ReadonlySet<string> = new Set([
	AGENT_GROUP_IDS.ordinary,
	AGENT_GROUP_IDS.vibe,
	AGENT_GROUP_IDS.team,
]);

function requireString(value: unknown, field: string): string {
	if (typeof value !== "string" || value.trim().length === 0) {
		throw new Error(`${field} is required.`);
	}
	return value.trim();
}

function requireOneLine(value: string, field: string): string {
	if (/[\r\n]/.test(value)) throw new Error(`${field} must be one line.`);
	return value;
}

function validateScope(value: unknown): AgentPresetScope {
	if (value === undefined || value === null || value === "") return "project";
	if (value === "project" || value === "user") return value;
	throw new Error('scope must be "project" or "user".');
}

function validateChineseLabel(value: string, field: string): string {
	const label = requireOneLine(requireString(value, field), field);
	if (!CJK_PATTERN.test(label)) throw new Error(`${field} must be a Chinese user-facing label.`);
	return label;
}

/**
 * Reject persona/identity prose such as "You are a senior designer…". Presets
 * carry capability contracts; role labels belong in UI metadata.
 */
export function assertTaskContractPrompt(prompt: string): void {
	const trimmed = prompt.trim();
	if (!trimmed) throw new Error("systemPrompt is required.");
	if (/\byou\s+are\b/i.test(trimmed) || /\byou're\b/i.test(trimmed)) {
		throw new Error('systemPrompt must be a task contract, not an identity claim (remove "You are ..." prose).');
	}
	if (/^\s*(?:act\s+as|pretend\s+to\s+be|be\s+an?\s+)\b/i.test(trimmed)) {
		throw new Error("systemPrompt must be a task contract, not a persona/identity prompt.");
	}
}

export function validateAgentPresetDraft(input: {
	name?: unknown;
	displayName?: unknown;
	description?: unknown;
	systemPrompt?: unknown;
	tools?: unknown;
	groups?: unknown;
	ownsTodo?: unknown;
	scope?: unknown;
}): AgentPresetDraft {
	const name = requireString(input.name, "name").toLowerCase();
	if (!PRESET_NAME_PATTERN.test(name) || name.length > 64) {
		throw new Error("name must be a lowercase kebab-case slug (letters, numbers, hyphens; max 64 chars).");
	}
	if (name === "main" || name === "sub") {
		throw new Error('The preset name "main"/"sub" is reserved.');
	}
	const displayName = validateChineseLabel(input.displayName as string, "displayName");
	const rawDescription = typeof input.description === "string" ? input.description.trim() : "";
	const description = requireOneLine(
		rawDescription || `Task contract preset for ${displayName}.`,
		"description",
	).slice(0, 240);
	if (typeof input.systemPrompt !== "string") throw new Error("systemPrompt is required.");
	const systemPrompt = input.systemPrompt.trim();
	assertTaskContractPrompt(systemPrompt);
	if (!Array.isArray(input.tools) || input.tools.some(tool => typeof tool !== "string")) {
		throw new Error("tools must be an array of tool names.");
	}
	const tools = [
		...new Set(
			input.tools
				.map(tool => tool.trim())
				.filter(Boolean)
				.map(tool => normalizeToolName(tool)),
		),
	];
	if (tools.length === 0) throw new Error("tools must name at least one allowed tool.");
	for (const tool of tools) {
		if (!/^[A-Za-z0-9_-]+$/.test(tool)) throw new Error(`Invalid tool name: ${tool}`);
		if (["yield", "goal", "think"].includes(tool)) throw new Error(`Tool "${tool}" is managed by the runner.`);
	}
	const rawGroups = input.groups;
	let groups: string[];
	if (rawGroups === undefined || rawGroups === null) {
		groups = [DEFAULT_AGENT_GROUP_ID];
	} else {
		if (!Array.isArray(rawGroups) || rawGroups.some(group => typeof group !== "string")) {
			throw new Error("groups must be an array of group ids.");
		}
		groups = [...new Set(rawGroups.map(group => group.trim()).filter(Boolean))];
		if (groups.length === 0) groups = [DEFAULT_AGENT_GROUP_ID];
	}
	for (const group of groups) {
		if (!isBuiltinGroupId(group) && !USER_GROUP_ID_PATTERN.test(group)) {
			throw new Error(`Unknown group id: ${group}`);
		}
	}
	const ownsTodo = input.ownsTodo === undefined ? false : input.ownsTodo;
	if (typeof ownsTodo !== "boolean") throw new Error("ownsTodo must be a boolean.");
	if (ownsTodo && !tools.includes("todo")) tools.push("todo");
	return {
		name,
		displayName,
		description,
		systemPrompt,
		tools,
		groups,
		ownsTodo,
		scope: validateScope(input.scope),
	};
}

export function validateUserGroupDraft(input: {
	groupId?: unknown;
	label?: unknown;
	parentId?: unknown;
	scope?: unknown;
}): UserGroupDraft {
	const rawId = requireString(input.groupId, "groupId").toLowerCase();
	const id = rawId.startsWith("user:") ? rawId : `user:${rawId}`;
	if (!USER_GROUP_ID_PATTERN.test(id)) {
		throw new Error("groupId must match user:<lowercase-kebab-slug>.");
	}
	if (isBuiltinGroupId(id)) throw new Error(`Built-in group is immutable: ${id}`);
	const label = validateChineseLabel(input.label as string, "label");
	const parentId = requireString(input.parentId, "parentId") as UserAgentGroupParent;
	if (!USER_GROUP_PARENTS.has(parentId)) {
		throw new Error('parentId must be "ordinary", "vibe", or "team".');
	}
	return { id, label, parentId, scope: validateScope(input.scope) };
}

/** Render the Markdown agent definition with generated frontmatter. */
export function renderAgentPresetMarkdown(draft: AgentPresetDraft): string {
	const frontmatter = YAML.stringify(
		{
			name: draft.name,
			"display-name": draft.displayName,
			description: draft.description,
			groups: draft.groups,
			tools: draft.tools,
			...(draft.ownsTodo ? { "owns-todo": true } : {}),
		},
		null,
		2,
	).trimEnd();
	return `---\n${frontmatter}\n---\n\n${draft.systemPrompt}\n`;
}

async function targetConfigDir(cwd: string, scope: AgentPresetScope, agents = true): Promise<string> {
	return scope === "user"
		? path.resolve(getAgentDir(), agents ? "agents" : "")
		: path.resolve(cwd, CONFIG_DIR_NAME, agents ? "agents" : "");
}

/** Persist a new agent preset file. Refuses to overwrite an existing definition. */
export async function writeAgentPreset(cwd: string, draft: AgentPresetDraft): Promise<string> {
	const dir = await targetConfigDir(cwd, draft.scope, true);
	await fs.mkdir(dir, { recursive: true });
	const filePath = path.join(dir, `${draft.name}.md`);
	try {
		await fs.stat(filePath);
		throw new Error(`Agent preset "${draft.name}" already exists at ${filePath}.`);
	} catch (error) {
		if (!(error && typeof error === "object" && "code" in error && error.code === "ENOENT")) throw error;
	}
	await fs.writeFile(filePath, renderAgentPresetMarkdown(draft), "utf8");
	return filePath;
}

function groupStorePath(cwd: string, scope: AgentPresetScope): Promise<string> {
	return targetConfigDir(cwd, scope, false).then(dir => path.join(dir, USER_AGENT_GROUP_FILE));
}

/** Create a persistent user group in the selected scope. */
export async function writeUserGroup(
	cwd: string,
	draft: UserGroupDraft,
): Promise<{ group: AgentGroup; filePath: string }> {
	const filePath = await groupStorePath(cwd, draft.scope);
	const store = new JsonUserAgentGroupStore(filePath);
	const groups = await store.load();
	if (groups.some(group => group.id === draft.id)) {
		throw new Error(`User group already exists: ${draft.id}`);
	}
	const group: AgentGroup = {
		id: draft.id,
		label: draft.label,
		mode: draft.parentId,
		parentId: draft.parentId,
		builtin: false,
	};
	await store.save([...groups, group]);
	return { group, filePath };
}
