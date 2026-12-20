/**
 * Bundled agent definitions.
 *
 * Agents are embedded at build time via Bun's import with { type: "text" }.
 */
import { Effort } from "@linxiraos/pi-ai";
import { parseFrontmatter, prompt } from "@linxiraos/pi-utils";
import { parseAgentFields } from "../discovery/helpers";
// Embed agent markdown files at build time
import agentFrontmatterTemplate from "../prompts/agents/frontmatter.md" with { type: "text" };
import reviewerMd from "../prompts/agents/reviewer.md" with { type: "text" };
import scoutMd from "../prompts/agents/scout.md" with { type: "text" };
import architectMd from "../prompts/agents/architect.md" with { type: "text" };
import dataAnalystMd from "../prompts/agents/data-analyst.md" with { type: "text" };
import designerMd from "../prompts/agents/designer.md" with { type: "text" };
import modelerMd from "../prompts/agents/modeler.md" with { type: "text" };
import engineerMd from "../prompts/agents/engineer.md" with { type: "text" };
import productManagerMd from "../prompts/agents/product-manager.md" with { type: "text" };
import qaEngineerMd from "../prompts/agents/qa-engineer.md" with { type: "text" };
import releaseManagerMd from "../prompts/agents/release-manager.md" with { type: "text" };
import externalLiaisonMd from "../prompts/agents/external-liaison.md" with { type: "text" };
import securityReviewerMd from "../prompts/agents/security-reviewer.md" with { type: "text" };
import taskMd from "../prompts/agents/task.md" with { type: "text" };
import technicalWriterMd from "../prompts/agents/technical-writer.md" with { type: "text" };
import { AUTO_THINKING } from "../thinking/levels";

import type { AgentSource } from "./task-details";
import type { AgentDefinition } from "./types";

interface AgentFrontmatter {
	name: string;
	displayName?: string;
	description: string;
	groups?: string[];
	ownsTodo?: boolean;
	tools?: string[];
	spawns?: string;
	model?: string | string[];
	thinkingLevel?: string;
	blocking?: boolean;
	prewalk?: boolean | string;
	advisor?: boolean | string;
}

interface EmbeddedAgentDef {
	fileName: string;
	frontmatter?: AgentFrontmatter;
	template: string;
}

function buildAgentContent(def: EmbeddedAgentDef): string {
	const body = prompt.render(def.template);
	if (!def.frontmatter) return body;
	return prompt.render(agentFrontmatterTemplate, { ...def.frontmatter, body });
}

const EMBEDDED_AGENT_DEFS: EmbeddedAgentDef[] = [
	{ fileName: "scout.md", template: scoutMd },
	{ fileName: "reviewer.md", template: reviewerMd },
	{ fileName: "security-reviewer.md", template: securityReviewerMd },
	{ fileName: "product-manager.md", template: productManagerMd },
	{ fileName: "designer.md", template: designerMd },
	{ fileName: "modeler.md", template: modelerMd },
	{ fileName: "architect.md", template: architectMd },
	{ fileName: "engineer.md", template: engineerMd },
	{ fileName: "qa-engineer.md", template: qaEngineerMd },
	{ fileName: "release-manager.md", template: releaseManagerMd },
	{ fileName: "external-liaison.md", template: externalLiaisonMd },
	{ fileName: "technical-writer.md", template: technicalWriterMd },
	{ fileName: "data-analyst.md", template: dataAnalystMd },
	{
		fileName: "task.md",
		frontmatter: {
			name: "task",
			displayName: "通用执行员",
			description: "General-purpose subagent with full capabilities for delegated multi-step tasks",
			groups: ["ordinary:default"],
			spawns: "*",
			model: "@task",
			thinkingLevel: AUTO_THINKING,
			// No `prewalk` frontmatter: the generic task hand-off (strong model
			// plans, then hands off to the smol role) is armed by the
			// `task.prewalk` setting (default off) or per agent via /agents
			// (task.agentPrewalk).
		},
		template: taskMd,
	},
	{
		fileName: "sonic.md",
		frontmatter: {
			name: "sonic",
			displayName: "快速执行员",
			description: "Low-reasoning agent for strictly mechanical updates or data collection only",
			groups: ["ordinary:default"],
			model: "@smol",
			thinkingLevel: Effort.Medium,
		},
		template: taskMd,
	},
];

// Computed lazily on first loadBundledAgents() call to avoid eager prompt.render at module load.

export class AgentParsingError extends Error {
	constructor(
		error: Error,
		readonly source?: unknown,
	) {
		super(`Failed to parse agent: ${error.message}`, { cause: error });
		this.name = "AgentParsingError";
	}

	override toString(): string {
		const details: string[] = [this.message];
		if (this.source !== undefined) {
			details.push(`Source: ${JSON.stringify(this.source)}`);
		}
		if (this.cause && typeof this.cause === "object" && "stack" in this.cause && this.cause.stack) {
			details.push(`Stack:\n${this.cause.stack}`);
		} else if (this.stack) {
			details.push(`Stack:\n${this.stack}`);
		}
		return details.join("\n\n");
	}
}

/**
 * Parse an agent from embedded content.
 */
export function parseAgent(
	filePath: string,
	content: string,
	source: AgentSource,
	level: "fatal" | "warn" | "off" = "fatal",
): AgentDefinition {
	const { frontmatter, body } = parseFrontmatter(content, {
		location: filePath,
		level,
	});
	const fields = parseAgentFields(frontmatter);
	if (!fields) {
		throw new AgentParsingError(new Error(`Invalid agent field: ${filePath}\n${content}`), filePath);
	}
	return {
		...fields,
		systemPrompt: body,
		source,
		filePath,
	};
}

/** Cache for bundled agents */
let bundledAgentsCache: AgentDefinition[] | null = null;

/**
 * Load all bundled agents from embedded content.
 * Results are cached after first load.
 */
export function loadBundledAgents(): AgentDefinition[] {
	if (bundledAgentsCache !== null) {
		return bundledAgentsCache;
	}
	bundledAgentsCache = EMBEDDED_AGENT_DEFS.map(def =>
		parseAgent(`embedded:${def.fileName}`, buildAgentContent(def), "bundled"),
	);
	return bundledAgentsCache;
}

/**
 * Get a bundled agent by name.
 */
export function getBundledAgent(name: string): AgentDefinition | undefined {
	return loadBundledAgents().find(a => a.name === name);
}

/**
 * Get all bundled agents as a map keyed by name.
 */
export function getBundledAgentsMap(): Map<string, AgentDefinition> {
	const map = new Map<string, AgentDefinition>();
	for (const agent of loadBundledAgents()) {
		map.set(agent.name, agent);
	}
	return map;
}

/**
 * Clear the bundled agents cache (for testing).
 */
export function clearBundledAgentsCache(): void {
	bundledAgentsCache = null;
}

// Re-export for backward compatibility
export const BUNDLED_AGENTS = loadBundledAgents;
