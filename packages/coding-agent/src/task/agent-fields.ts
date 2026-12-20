/**
 * Canonical mapping between {@link AgentDefinition} fields and agent Markdown
 * frontmatter keys. Parsing (`discovery/helpers.ts`) reads through this map and
 * definition rendering (`task/agent-presets.ts`) writes through it, so every
 * field survives a round-trip when a preset's groups are edited or a bundled /
 * plugin definition is copied to a project override.
 */
import type { AgentDefinition } from "./types";

export type AgentFrontmatterField = Exclude<keyof AgentDefinition, "source" | "filePath" | "systemPrompt" | "plugin">;

interface AgentFieldSpec {
	readonly field: AgentFrontmatterField;
	/** Canonical key written to Markdown frontmatter. */
	readonly key: string;
	/** Alternate frontmatter spellings accepted when parsing. */
	readonly aliases?: readonly string[];
}

export const AGENT_FIELD_SPECS: readonly AgentFieldSpec[] = [
	{ field: "name", key: "name" },
	{ field: "displayName", key: "display-name" },
	{ field: "description", key: "description" },
	{ field: "groups", key: "groups" },
	{ field: "ownsTodo", key: "owns-todo" },
	{ field: "tools", key: "tools" },
	{ field: "spawns", key: "spawns" },
	{ field: "model", key: "model" },
	{ field: "output", key: "output" },
	{ field: "thinkingLevel", key: "thinking-level", aliases: ["thinking"] },
	{ field: "blocking", key: "blocking" },
	{ field: "structured", key: "structured" },
	{ field: "readSummarize", key: "read-summarize" },
	{ field: "prewalk", key: "prewalk" },
	{ field: "advisor", key: "advisor" },
	{ field: "autoloadSkills", key: "autoloadSkills", aliases: ["autoload-skills"] },
	{ field: "requiredHostGrants", key: "requires-host-grants", aliases: ["requiresHostGrants"] },
];

const specsByField = new Map<AgentFrontmatterField, AgentFieldSpec>(AGENT_FIELD_SPECS.map(spec => [spec.field, spec]));

/** Canonical frontmatter key for an agent definition field. */
export function agentFieldKey(field: AgentFrontmatterField): string {
	return specsByField.get(field)?.key ?? field;
}

/**
 * Every frontmatter key that maps to `field`: the TS property name first
 * (parseFrontmatter normalizes kebab-case to camelCase), then the canonical
 * spelling, then legacy aliases.
 */
export function agentFrontmatterKeys(field: AgentFrontmatterField): string[] {
	const spec = specsByField.get(field);
	if (!spec) return [field];
	return [...new Set([field, spec.key, ...(spec.aliases ?? [])])];
}

/** Read the first accepted value for `field` from raw or normalized frontmatter. */
export function readAgentFrontmatterField(
	frontmatter: Record<string, unknown>,
	field: AgentFrontmatterField,
	accept: (value: unknown) => boolean = value => value !== undefined && value !== null,
): unknown {
	for (const key of agentFrontmatterKeys(field)) {
		if (!Object.hasOwn(frontmatter, key)) continue;
		const value = frontmatter[key];
		if (accept(value)) return value;
	}
	return undefined;
}

/** Build the canonical frontmatter object for an agent definition. */
export function agentDefinitionFrontmatter(
	agent: AgentDefinition,
	overrides?: { groups?: readonly string[] },
): Record<string, unknown> {
	const frontmatter: Record<string, unknown> = {};
	for (const spec of AGENT_FIELD_SPECS) {
		const value = spec.field === "groups" && overrides?.groups !== undefined ? overrides.groups : agent[spec.field];
		if (value === undefined) continue;
		frontmatter[spec.key] = value;
	}
	return frontmatter;
}
