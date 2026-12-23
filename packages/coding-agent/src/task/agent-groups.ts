/**
 * Built-in and user agent groups, Chinese display labels, and the persistent
 * user-group catalog seam.
 *
 * Internal preset names and group ids stay stable English slugs; labels shown
 * to users are localized. Built-in groups are immutable; user groups are
 * stored as JSON and can be attached under ordinary, Vibe, or Team.
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { AgentDefinition } from "./types";
import { DEFAULT_AGENT_GROUP_ID } from "./types";

export const AGENT_GROUP_IDS = {
	ordinary: "ordinary",
	ordinaryDefault: DEFAULT_AGENT_GROUP_ID,
	vibe: "vibe",
	vibeDefault: "vibe:default",
	vibeEnhanced: "vibe:enhanced",
	team: "team",
	teamDefault: "team:default",
	teamEnhanced: "team:enhanced",
	user: "user",
} as const;

export type AgentGroupMode = "ordinary" | "vibe" | "team";
export type UserAgentGroupParent = AgentGroupMode;

/** A first-level or second-level group. Built-in groups are immutable. */
export interface AgentGroup {
	readonly id: string;
	readonly label: string;
	readonly mode: AgentGroupMode | "user";
	readonly parentId?: string;
	readonly builtin: boolean;
	/** Enhanced groups are opt-in, never active by default. */
	readonly optIn?: boolean;
	/** Configuration scope for user-created groups (project vs user). */
	readonly scope?: "project" | "user";
}

/** Stable capability preset slugs covered by the built-in groups. */
export const ORDINARY_DEFAULT_PRESETS = ["scout", "reviewer", "security-reviewer", "sonic", "task"] as const;

export const ENHANCED_PRESETS = [
	"product-manager",
	"designer",
	"modeler",
	"architect",
	"engineer",
	"qa-engineer",
	"technical-writer",
	"data-analyst",
	"release-manager",
	"external-liaison",
] as const;

/** User-facing Chinese labels for built-in capability presets. */
export const BUILTIN_PRESET_LABELS: Readonly<Record<string, string>> = {
	"product-manager": "产品经理",
	designer: "设计师",
	modeler: "三维建模师",
	architect: "架构师",
	engineer: "工程师",
	"qa-engineer": "测试工程师",
	"technical-writer": "文档编辑",
	"data-analyst": "数据分析师",
	"release-manager": "发布管理员",
	"external-liaison": "对外联络员",
	scout: "调研员",
	reviewer: "代码审查员",
	"security-reviewer": "安全审查员",
	sonic: "快速执行员",
	task: "通用执行员",
};

/** Built-in groups: first-level parents and second-level leaf groups. */
export const BUILTIN_AGENT_GROUPS: readonly AgentGroup[] = [
	{ id: AGENT_GROUP_IDS.ordinary, label: "普通子代理", mode: "ordinary", builtin: true },
	{
		id: AGENT_GROUP_IDS.ordinaryDefault,
		label: "默认",
		mode: "ordinary",
		parentId: AGENT_GROUP_IDS.ordinary,
		builtin: true,
	},
	{ id: AGENT_GROUP_IDS.vibe, label: "Vibe", mode: "vibe", builtin: true },
	{
		id: AGENT_GROUP_IDS.vibeDefault,
		label: "默认",
		mode: "vibe",
		parentId: AGENT_GROUP_IDS.vibe,
		builtin: true,
	},
	{
		id: AGENT_GROUP_IDS.vibeEnhanced,
		label: "增强团队",
		mode: "vibe",
		parentId: AGENT_GROUP_IDS.vibe,
		builtin: true,
		optIn: true,
	},
	{ id: AGENT_GROUP_IDS.team, label: "Team", mode: "team", builtin: true },
	{
		id: AGENT_GROUP_IDS.teamDefault,
		label: "默认",
		mode: "team",
		parentId: AGENT_GROUP_IDS.team,
		builtin: true,
	},
	{
		id: AGENT_GROUP_IDS.teamEnhanced,
		label: "增强团队",
		mode: "team",
		parentId: AGENT_GROUP_IDS.team,
		builtin: true,
		optIn: true,
	},
	{ id: AGENT_GROUP_IDS.user, label: "用户自定义", mode: "user", builtin: true },
];

/** One membership entry. Mode defaults are mode-specific copies of the ordinary defaults. */
export interface AgentGroupMember {
	readonly id: string;
	readonly groupId: string;
	readonly preset: string;
	/** Source preset slug when this entry is a mode-specific copy. */
	readonly copyOf?: string;
}

export const BUILTIN_GROUP_MEMBERS: readonly AgentGroupMember[] = [
	...ORDINARY_DEFAULT_PRESETS.map((preset): AgentGroupMember => ({
		id: `${AGENT_GROUP_IDS.ordinaryDefault}:${preset}`,
		groupId: AGENT_GROUP_IDS.ordinaryDefault,
		preset,
	})),
	...ORDINARY_DEFAULT_PRESETS.flatMap((preset): AgentGroupMember[] => [
		{
			id: `${AGENT_GROUP_IDS.vibeDefault}:${preset}`,
			groupId: AGENT_GROUP_IDS.vibeDefault,
			preset,
			copyOf: preset,
		},
		{
			id: `${AGENT_GROUP_IDS.teamDefault}:${preset}`,
			groupId: AGENT_GROUP_IDS.teamDefault,
			preset,
			copyOf: preset,
		},
	]),
	...ENHANCED_PRESETS.flatMap((preset): AgentGroupMember[] => [
		{
			id: `${AGENT_GROUP_IDS.vibeEnhanced}:${preset}`,
			groupId: AGENT_GROUP_IDS.vibeEnhanced,
			preset,
			copyOf: preset,
		},
		{
			id: `${AGENT_GROUP_IDS.teamEnhanced}:${preset}`,
			groupId: AGENT_GROUP_IDS.teamEnhanced,
			preset,
			copyOf: preset,
		},
	]),
];

export const USER_AGENT_GROUP_FILE = "agent-groups.json";
const USER_AGENT_GROUP_ID_PATTERN = /^user:[a-z0-9][a-z0-9-]*$/;
const USER_AGENT_GROUP_PARENTS: readonly UserAgentGroupParent[] = ["ordinary", "vibe", "team"];

export function builtinAgentGroups(): AgentGroup[] {
	return [...BUILTIN_AGENT_GROUPS];
}

export function isBuiltinGroupId(id: string): boolean {
	return BUILTIN_AGENT_GROUPS.some(group => group.id === id);
}

/** Merge immutable built-in groups with user-defined groups (built-in ids always win). */
export function allAgentGroups(userGroups: readonly AgentGroup[] = []): AgentGroup[] {
	const seen = new Set(BUILTIN_AGENT_GROUPS.map(group => group.id));
	const merged = [...BUILTIN_AGENT_GROUPS];
	for (const group of userGroups) {
		if (group.builtin || seen.has(group.id)) continue;
		seen.add(group.id);
		merged.push(group);
	}
	return merged;
}

export function findAgentGroup(
	id: string,
	catalog: readonly AgentGroup[] = BUILTIN_AGENT_GROUPS,
): AgentGroup | undefined {
	return catalog.find(group => group.id === id);
}

/** Path-qualified Chinese label for a group (e.g. `Vibe / 默认`). */
export function groupDisplayLabel(id: string, catalog: readonly AgentGroup[] = BUILTIN_AGENT_GROUPS): string {
	const group = findAgentGroup(id, catalog);
	if (!group) return id;
	if (!group.parentId) return group.label;
	const parent = findAgentGroup(group.parentId, catalog);
	return parent && parent.id !== AGENT_GROUP_IDS.user ? `${parent.label} / ${group.label}` : group.label;
}

export function presetDisplayName(name: string, displayName?: string): string {
	const explicit = displayName?.trim();
	return explicit || BUILTIN_PRESET_LABELS[name] || name;
}

export function agentDisplayName(agent: Pick<AgentDefinition, "name" | "displayName">): string {
	return presetDisplayName(agent.name, agent.displayName);
}

/** Stable group ids of an agent; absent frontmatter membership defaults to ordinary default. */
export function agentGroupIds(agent: Pick<AgentDefinition, "groups">): string[] {
	return agent.groups && agent.groups.length > 0 ? [...agent.groups] : [DEFAULT_AGENT_GROUP_ID];
}

function descendantGroupIds(groupId: string, catalog: readonly AgentGroup[]): string[] {
	const children = catalog.filter(group => group.parentId === groupId);
	return children.flatMap(child => [child.id, ...descendantGroupIds(child.id, catalog)]);
}

/**
 * Whether an agent belongs to a group. Built-in mode groups use their explicit
 * member entries (including mode-specific copies); custom groups match the
 * agent's frontmatter `groups`; parent groups aggregate their descendants.
 */
export function agentBelongsToGroup(
	agent: Pick<AgentDefinition, "name" | "groups">,
	groupId: string,
	catalog: readonly AgentGroup[] = BUILTIN_AGENT_GROUPS,
): boolean {
	if (groupId === AGENT_GROUP_IDS.user) {
		const userIds = new Set(catalog.filter(group => !group.builtin).map(group => group.id));
		if (userIds.size === 0) return false;
		return agentGroupIds(agent).some(id => userIds.has(id));
	}
	const explicit = BUILTIN_GROUP_MEMBERS.filter(member => member.groupId === groupId);
	if (explicit.length > 0) {
		return explicit.some(member => member.preset === agent.name) || agentGroupIds(agent).includes(groupId);
	}
	const inherited = descendantGroupIds(groupId, catalog);
	if (inherited.length > 0) return inherited.some(id => agentBelongsToGroup(agent, id, catalog));
	return agentGroupIds(agent).includes(groupId);
}

export function agentGroupsOf(
	agent: Pick<AgentDefinition, "name" | "groups">,
	catalog: readonly AgentGroup[] = BUILTIN_AGENT_GROUPS,
): string[] {
	return catalog.filter(group => agentBelongsToGroup(agent, group.id, catalog)).map(group => group.id);
}

/** Minimal persistence seam for user-created groups. */
export interface UserAgentGroupStore {
	load(): Promise<AgentGroup[]>;
	save(groups: readonly AgentGroup[]): Promise<void>;
}

function normalizeUserGroupParent(parentId: unknown): UserAgentGroupParent {
	if (typeof parentId === "string" && (USER_AGENT_GROUP_PARENTS as readonly string[]).includes(parentId)) {
		return parentId as UserAgentGroupParent;
	}
	throw new Error(`Invalid user agent group parent: ${String(parentId)}`);
}

function normalizeUserGroup(value: unknown): AgentGroup {
	if (!value || typeof value !== "object") throw new Error("User agent group must be an object.");
	const record = value as Record<string, unknown>;
	if (typeof record.id !== "string") {
		throw new Error(`Invalid user agent group id: ${String(record.id)}`);
	}
	if (isBuiltinGroupId(record.id)) throw new Error(`Built-in agent group is immutable: ${record.id}`);
	if (!USER_AGENT_GROUP_ID_PATTERN.test(record.id)) {
		throw new Error(`Invalid user agent group id: ${record.id}`);
	}
	if (typeof record.label !== "string" || record.label.trim().length === 0) {
		throw new Error(`User agent group ${record.id} needs a display label.`);
	}
	const parentId = normalizeUserGroupParent(record.parentId);
	return {
		id: record.id,
		label: record.label.trim(),
		mode: parentId,
		parentId,
		builtin: false,
	};
}

/** JSON-backed user group store. Missing files load as an empty list. */
export class JsonUserAgentGroupStore implements UserAgentGroupStore {
	constructor(readonly filePath: string) {}

	async load(): Promise<AgentGroup[]> {
		let raw: string;
		try {
			raw = await fs.readFile(this.filePath, "utf8");
		} catch (error) {
			if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return [];
			throw error;
		}
		const parsed: unknown = JSON.parse(raw);
		let records: unknown[] = [];
		if (Array.isArray(parsed)) records = parsed;
		else if (parsed && typeof parsed === "object" && "groups" in parsed && Array.isArray(parsed.groups)) {
			records = parsed.groups;
		}
		const seen = new Set<string>();
		const groups: AgentGroup[] = [];
		for (const record of records) {
			const group = normalizeUserGroup(record);
			if (seen.has(group.id)) continue;
			seen.add(group.id);
			groups.push(group);
		}
		return groups;
	}

	async save(groups: readonly AgentGroup[]): Promise<void> {
		const normalized = groups.map(normalizeUserGroup);
		await fs.mkdir(path.dirname(this.filePath), { recursive: true });
		await fs.writeFile(this.filePath, `${JSON.stringify({ version: 1, groups: normalized }, null, 2)}\n`, "utf8");
	}
}

export function createUserAgentGroupStore(filePath: string): UserAgentGroupStore {
	return new JsonUserAgentGroupStore(filePath);
}
