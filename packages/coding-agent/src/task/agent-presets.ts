/**
 * Main-agent-assisted preset and group drafts: validation, frontmatter rendering,
 * and project/user-scope persistence shared by the `manage_agent` tool.
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { YAML } from "bun";
import { CONFIG_DIR_NAME, getAgentDir, parseFrontmatter } from "@linxiraos/pi-utils";
import { isMap, isScalar, isSeq, parseDocument } from "yaml";
import { getConfigDirs } from "../config";
import { normalizeToolName } from "../tools/builtin-names";
import { parseArrayOrCSV } from "../discovery/helpers";
import { parseConfiguredThinkingLevel } from "../thinking/levels";
import type { ConfiguredThinkingLevel } from "../utils/render-utils";
import { agentDefinitionFrontmatter } from "./agent-fields";
import {
	AGENT_GROUP_IDS,
	isBuiltinGroupId,
	JsonUserAgentGroupStore,
	USER_AGENT_GROUP_FILE,
	type AgentGroup,
	type UserAgentGroupParent,
} from "./agent-groups";
import { loadBundledAgents } from "./agents";
import { DEFAULT_AGENT_GROUP_ID, type AgentDefinition } from "./types";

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
	/** Agent names this preset may spawn (`"*"` unrestricted, `[]` none). */
	spawns?: string[] | "*";
	/** Prioritized model selectors; omitted inherits the session/default resolution. */
	model?: string[];
	/** Configured thinking selector (`auto`, `off`, `minimal`..`max`). */
	thinkingLevel?: ConfiguredThinkingLevel;
	/** Structured output contract carried in frontmatter `output`. */
	output?: unknown;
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

export function validateAgentPresetDraft(
	input: {
		name?: unknown;
		displayName?: unknown;
		description?: unknown;
		systemPrompt?: unknown;
		tools?: unknown;
		groups?: unknown;
		ownsTodo?: unknown;
		scope?: unknown;
		spawns?: unknown;
		model?: unknown;
		thinkingLevel?: unknown;
		output?: unknown;
	},
	options: { knownAgents?: readonly string[] } = {},
): AgentPresetDraft {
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
	const model = validatePresetModel(input.model);
	const thinkingLevel = validatePresetThinkingLevel(input.thinkingLevel);
	const knownAgents = new Set(options.knownAgents ?? loadBundledAgents().map(agent => agent.name));
	const spawns = validatePresetSpawns(input.spawns, knownAgents, name);
	return {
		name,
		displayName,
		description,
		systemPrompt,
		tools,
		groups,
		ownsTodo,
		scope: validateScope(input.scope),
		...(spawns !== undefined ? { spawns } : {}),
		...(model !== undefined ? { model } : {}),
		...(thinkingLevel !== undefined ? { thinkingLevel } : {}),
		...(input.output !== undefined && input.output !== null ? { output: input.output } : {}),
	};
}

function validatePresetModel(value: unknown): string[] | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "string" && !Array.isArray(value)) {
		throw new Error("model must be a string or an array of model selectors.");
	}
	if (Array.isArray(value) && value.some(entry => typeof entry !== "string")) {
		throw new Error("model must contain only strings.");
	}
	const parsed = parseArrayOrCSV(value) ?? [];
	const model = [...new Set(parsed.map(entry => entry.trim()).filter(Boolean))];
	return model.length > 0 ? model : undefined;
}

function validatePresetThinkingLevel(value: unknown): ConfiguredThinkingLevel | undefined {
	if (value === undefined || value === null || value === "") return undefined;
	if (typeof value !== "string") throw new Error("thinkingLevel must be a string.");
	const level = parseConfiguredThinkingLevel(value.trim());
	if (level === undefined) {
		throw new Error(
			`Unknown thinkingLevel "${value}". Expected one of: off, minimal, low, medium, high, xhigh, max, auto.`,
		);
	}
	return level;
}

function validatePresetSpawns(
	value: unknown,
	knownAgents: ReadonlySet<string>,
	presetName: string,
): string[] | "*" | undefined {
	if (value === undefined || value === null) return undefined;
	if (value === "*") return "*";
	let entries: string[];
	if (Array.isArray(value)) {
		if (value.some(entry => typeof entry !== "string")) {
			throw new Error('spawns must be "*" or an array of known agent names.');
		}
		if (value.length === 0) return [];
		entries = value as string[];
	} else if (typeof value === "string") {
		const trimmed = value.trim();
		if (trimmed === "*") return "*";
		const parsed = parseArrayOrCSV(trimmed) ?? [];
		if (parsed.length === 0) {
			throw new Error('spawns must be "*", an array of known agent names, or [].');
		}
		entries = parsed;
	} else {
		throw new Error('spawns must be "*" or an array of known agent names.');
	}
	const names = [...new Set(entries.map(entry => entry.trim()).filter(Boolean))];
	if (names.length === 0) return [];
	for (const agentName of names) {
		if (!/^[A-Za-z0-9_-]+$/.test(agentName)) {
			throw new Error(`Invalid spawn agent name: ${agentName}`);
		}
		if (!knownAgents.has(agentName) && agentName !== presetName) {
			throw new Error(`Unknown spawn agent: ${agentName}. Known agents: ${[...knownAgents].sort().join(", ")}.`);
		}
	}
	return names;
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
	const definition: AgentDefinition = {
		name: draft.name,
		displayName: draft.displayName,
		description: draft.description,
		systemPrompt: draft.systemPrompt,
		tools: draft.tools,
		groups: draft.groups,
		...(draft.ownsTodo ? { ownsTodo: true } : {}),
		...(draft.spawns !== undefined ? { spawns: draft.spawns } : {}),
		...(draft.model !== undefined ? { model: draft.model } : {}),
		...(draft.thinkingLevel !== undefined ? { thinkingLevel: draft.thinkingLevel } : {}),
		...(draft.output !== undefined ? { output: draft.output } : {}),
		source: "project",
	};
	const frontmatter = YAML.stringify(agentDefinitionFrontmatter(definition), null, 2).trimEnd();
	return `---\n${frontmatter}\n---\n\n${draft.systemPrompt}\n`;
}

/** Validate and deduplicate an edited group-membership list. */
export function validateAgentGroupMembership(groups: readonly string[]): string[] {
	const normalized = [...new Set(groups.map(group => group.trim()).filter(Boolean))];
	if (normalized.length === 0) throw new Error("groups must contain at least one group id.");
	for (const group of normalized) {
		if (!isBuiltinGroupId(group) && !USER_GROUP_ID_PATTERN.test(group)) {
			throw new Error(`Unknown group id: ${group}`);
		}
	}
	return normalized;
}

interface FrontmatterRange {
	metadataStart: number;
	metadataEnd: number;
}

/** Locate the raw frontmatter metadata block while preserving every byte around it. */
function locateFrontmatterRange(content: string): FrontmatterRange | undefined {
	let offset = 0;
	const leadingComments = /^(?:(?:\s*<!--[\s\S]*?-->)+)/.exec(content);
	if (leadingComments) {
		const rest = content.slice(leadingComments[0].length);
		const leadingWhitespace = /^\s+/.exec(rest)?.[0]?.length ?? 0;
		offset = leadingComments[0].length + leadingWhitespace;
		if (!content.startsWith("---", offset)) return undefined;
	} else if (!content.startsWith("---")) {
		return undefined;
	}
	const openingLineEnd = content.indexOf("\n", offset);
	if (openingLineEnd === -1) return undefined;
	const openingLine = content.slice(offset, openingLineEnd).replace(/\r$/, "");
	if (!/^---[ \t]*$/.test(openingLine)) return undefined;
	const metadataStart = openingLineEnd + 1;
	const rest = content.slice(metadataStart);
	if (/^---(?=[ \t]*(?:\r?\n|$))/.test(rest)) return { metadataStart, metadataEnd: metadataStart };
	const closingMatch = /\r?\n---(?=[ \t]*(?:\r?\n|$))/.exec(rest);
	if (!closingMatch) return undefined;
	return { metadataStart, metadataEnd: metadataStart + closingMatch.index };
}

/**
 * Patch only the `groups` value inside raw frontmatter. Unknown keys, kebab
 * spellings, comments, and ordering outside that value stay byte-for-byte.
 */
function patchFrontmatterGroups(
	content: string,
	range: FrontmatterRange,
	groups: readonly string[],
	filePath: string,
): string {
	const metadata = content.slice(range.metadataStart, range.metadataEnd);
	let patchedMetadata: string | undefined;
	const document = parseDocument(metadata, { keepSourceTokens: true });
	if (document.errors.length === 0 && isMap(document.contents)) {
		const pair = document.contents.items.filter(entry => isScalar(entry.key) && entry.key.value === "groups").at(-1);
		const inline = YAML.stringify(groups, null, 0).trim();
		if (!pair) {
			const eol = content.includes("\r\n") ? "\r\n" : "\n";
			const needsTrailingNewline = metadata.length === 0 && !/^(?:\r?\n)/.test(content.slice(range.metadataEnd));
			patchedMetadata =
				metadata.length === 0 || metadata.endsWith("\n")
					? `${metadata}groups: ${inline}${needsTrailingNewline ? eol : ""}`
					: `${metadata}${eol}groups: ${inline}`;
		} else {
			const node = pair.value;
			const nodeRange = node && typeof node === "object" && "range" in node ? node.range : undefined;
			if (node && nodeRange) {
				const [start, end] = nodeRange;
				const original = metadata.slice(start, end);
				const eol = metadata.includes("\r\n") ? "\r\n" : "\n";
				if (isSeq(node) && !node.flow) {
					const lineStart = metadata.lastIndexOf("\n", start - 1) + 1;
					const indent = /^[ \t]*/.exec(metadata.slice(lineStart, start))?.[0] ?? "";
					const lines = YAML.stringify(groups, null, 2).trimEnd().split("\n");
					const replacement = lines.map((line, index) => (index === 0 ? line : `${indent}${line}`)).join(eol);
					patchedMetadata =
						metadata.slice(0, start) + replacement + (/[\r\n]$/.test(original) ? eol : "") + metadata.slice(end);
				} else {
					patchedMetadata = metadata.slice(0, start) + inline + metadata.slice(end);
				}
			} else {
				Object.assign(pair, { value: document.createNode(groups) });
				patchedMetadata = document.toString({ lineWidth: 0 }).trimEnd();
			}
		}
	}
	if (patchedMetadata !== undefined) {
		const patched = content.slice(0, range.metadataStart) + patchedMetadata + content.slice(range.metadataEnd);
		// Anchors/aliases or unusual YAML could make an in-place edit alter
		// another value; only accept it when the groups array round-trips.
		try {
			const parsed = parseFrontmatter(patched, { location: filePath, level: "fatal" });
			if (Array.isArray(parsed.frontmatter.groups) && Bun.deepEquals(parsed.frontmatter.groups, groups)) {
				return patched;
			}
		} catch {
			// Fall through to the conservative full-frontmatter rewrite.
		}
	}
	const { frontmatter, body } = parseFrontmatter(content, { location: filePath, level: "fatal" });
	const rendered = YAML.stringify({ ...frontmatter, groups }, null, 2).trimEnd();
	const bodyText = body.replace(/^\r?\n+/, "").trimEnd();
	return `---\n${rendered}\n---\n\n${bodyText}\n`;
}

/** Persist a new group membership for an existing project/user preset file. */
export async function updateAgentGroupsInFile(filePath: string, groups: readonly string[]): Promise<string[]> {
	const normalized = validateAgentGroupMembership(groups);
	const content = await fs.readFile(filePath, "utf8");
	// Validate first so malformed frontmatter always fails with the parser error.
	parseFrontmatter(content, { location: filePath, level: "fatal" });
	const range = locateFrontmatterRange(content);
	if (!range) {
		if (content.trimStart().startsWith("---")) {
			throw new Error(`Malformed frontmatter in ${filePath}: missing closing --- delimiter.`);
		}
		const { frontmatter, body } = parseFrontmatter(content, { location: filePath, level: "fatal" });
		const rendered = YAML.stringify({ ...frontmatter, groups: normalized }, null, 2).trimEnd();
		const bodyText = body.replace(/^\r?\n+/, "").trimEnd();
		await fs.writeFile(filePath, `---\n${rendered}\n---\n\n${bodyText}\n`, "utf8");
		return normalized;
	}
	const patched = patchFrontmatterGroups(content, range, normalized, filePath);
	await fs.writeFile(filePath, patched, "utf8");
	return normalized;
}

/** Serialize a bundled/definition agent as a project override with edited groups. */
export function renderAgentDefinitionMarkdown(agent: AgentDefinition, groups: readonly string[]): string {
	const normalized = validateAgentGroupMembership(groups);
	const frontmatter = agentDefinitionFrontmatter(agent, { groups: normalized });
	const rendered = YAML.stringify(frontmatter, null, 2).trimEnd();
	return `---\n${rendered}\n---\n\n${agent.systemPrompt.trim()}\n`;
}

/** Load the persistent user-group catalog from project and user scopes. Malformed rows are skipped. */
export async function listUserAgentGroups(cwd: string): Promise<AgentGroup[]> {
	const groups: AgentGroup[] = [];
	for (const dir of getConfigDirs("", { cwd })) {
		const store = new JsonUserAgentGroupStore(path.join(dir.path, USER_AGENT_GROUP_FILE));
		try {
			groups.push(...(await store.load()));
		} catch {
			// A malformed user catalog never hides built-in groups or valid rows from the other scope.
		}
	}
	return groups;
}

/**
 * Update an existing preset's group membership. Editable project/user files are
 * patched in place (preserving unknown keys and body); bundled/plugin presets
 * get a project override carrying the full definition with the new groups.
 */
export async function writeAgentGroups(
	cwd: string,
	agent: AgentDefinition,
	groups: readonly string[],
): Promise<{ path: string; groups: string[] }> {
	const normalized = validateAgentGroupMembership(groups);
	const editableInPlace =
		agent.plugin !== true && (agent.source === "project" || agent.source === "user") && agent.filePath !== undefined;
	if (editableInPlace) {
		await updateAgentGroupsInFile(agent.filePath!, normalized);
		return { path: agent.filePath!, groups: normalized };
	}
	const targetDir = path.resolve(
		getConfigDirs("agents", { user: false, project: true, cwd })[0]?.path ??
			path.join(cwd, CONFIG_DIR_NAME, "agents"),
	);
	if (!agent.name || agent.name === "." || agent.name === ".." || /[\\/\0]/.test(agent.name)) {
		throw new Error(`Invalid agent name for project override: ${agent.name}`);
	}
	const overridePath = path.resolve(targetDir, `${agent.name}.md`);
	if (path.dirname(overridePath) !== targetDir) {
		throw new Error(`Invalid agent name for project override: ${agent.name}`);
	}
	await fs.mkdir(targetDir, { recursive: true });
	await fs.writeFile(overridePath, renderAgentDefinitionMarkdown(agent, normalized));
	return { path: overridePath, groups: normalized };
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
