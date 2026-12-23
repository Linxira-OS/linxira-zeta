import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { AgentMessage } from "@linxiraos/pi-agent-core";
import type { Model, ServiceTier } from "@linxiraos/pi-ai";
import { shortenPath } from "../utils/render-utils";
import { isEnoent, prompt } from "@linxiraos/pi-utils";
import { YAML } from "bun";
import type { EffectiveExtensionRoots } from "../capability/types";
import { getConfigDirs } from "../config";
import { cfgModelAgents } from "../config/model-settings";
import type { ModelRegistry } from "../config/model-registry";
import {
	resolveAgentAdvisorSelection,
	resolveAgentModelPatterns,
	resolveAgentPrewalkPattern,
	resolveConfiguredModelPatterns,
	resolveModelOverride,
} from "../config/model-resolver";
import type { Settings } from "../config/settings";
import agentCreationArchitectPrompt from "../prompts/system/agent-creation-architect.md" with { type: "text" };
import agentCreationUserPrompt from "../prompts/system/agent-creation-user.md" with { type: "text" };
import { createAgentSession } from "../sdk";
import { SessionManager } from "../session/session-manager";
import { refreshAgentDiscovery } from "../task";
import {
	builtinAgentGroups,
	JsonUserAgentGroupStore,
	USER_AGENT_GROUP_FILE,
	type AgentGroup,
	type UserAgentGroupParent,
} from "../task/agent-groups";
import { validateUserGroupDraft, writeAgentGroups, writeUserGroup } from "../task/agent-presets";
import { discoverAgents, type DiscoveryResult } from "../task/discovery";
import { effectiveAgentModelOverride, updateModelAgentEntry } from "../task/agent-identity";
import { resolveAgentPrewalkDefault } from "../task/prewalk";
import { createModelBrowserSource } from "./model-browser-source";
import {
	cfgTaskAgentAdvisor,
	cfgTaskAgentModelOverrides,
	cfgTaskAgentPrewalk,
	cfgTaskDisabledAgents,
	cfgTaskPrewalk,
} from "../task/settings";
import { DEFAULT_AGENT_GROUP_ID } from "../task/types";
import type { AgentsHubDeps } from "../ui/overlays/pickers/agents-hub";

function extractAssistantText(messages: AgentMessage[]): string | null {
	for (let i = messages.length - 1; i >= 0; i--) {
		const message = messages[i];
		if (message?.role !== "assistant") continue;
		const blocks = message.content;
		if (!Array.isArray(blocks)) continue;
		const text = blocks
			.map(block => {
				if (!block || typeof block !== "object") return "";
				if (!("type" in block) || block.type !== "text" || !("text" in block)) return "";
				const value = block.text;
				return typeof value === "string" ? value : "";
			})
			.join("\n")
			.trim();
		if (text.length > 0) return text;
	}
	return null;
}

export function createAgentsHubDeps(
	cwd: string,
	settings: Settings,
	modelRegistry: ModelRegistry,
	extensionRoots: () => EffectiveExtensionRoots,
	activeModelPattern?: string,
	defaultModelPattern?: string,
	sessionServiceTier?: (model: Model) => ServiceTier | undefined,
): AgentsHubDeps {
	return {
		browserSource: createModelBrowserSource(settings, sessionServiceTier),
		loadAgents: async () => {
			const { agents } = await discoverAgents(cwd, undefined, extensionRoots());
			const disabled = new Set(cfgTaskDisabledAgents.get(settings));
			const overrides = cfgTaskAgentModelOverrides.get(settings);
			const modelAgents = cfgModelAgents.get(settings);
			const prewalkOverrides = cfgTaskAgentPrewalk.get(settings);
			const advisorOverrides = cfgTaskAgentAdvisor.get(settings);
			return agents.map(agent => {
				const overrideModel = effectiveAgentModelOverride(modelAgents, overrides, agent.name);
				return {
					...agent,
					disabled: disabled.has(agent.name),
					overrideModel,
					prewalkOverride: prewalkOverrides[agent.name]?.trim() || undefined,
					advisorOverride: advisorOverrides[agent.name]?.trim() || undefined,
				};
			});
		},
		loadGroups: async () => {
			const groups = builtinAgentGroups();
			for (const dir of getConfigDirs("", { cwd })) {
				const store = new JsonUserAgentGroupStore(path.join(dir.path, USER_AGENT_GROUP_FILE));
				try {
					const loaded = await store.load();
					groups.push(...loaded.map(group => ({ ...group, scope: dir.level })));
				} catch {
					// A malformed user catalog collapses to built-ins; the hub stays usable.
				}
			}
			return groups;
		},
		createGroup: async ({ label, parentId, scope }) => {
			const existing = new Set<string>();
			for (const entry of getConfigDirs("", { cwd })) {
				const store = new JsonUserAgentGroupStore(path.join(entry.path, USER_AGENT_GROUP_FILE));
				for (const group of await store.load().catch(() => [])) existing.add(group.id);
			}
			// A deleted group's id may still be referenced by an agent's frontmatter.
			// Never recycle it into an unrelated group just because its catalog row is gone.
			try {
				let agents: DiscoveryResult["agents"];
				try {
					({ agents } = await discoverAgents(cwd, undefined, extensionRoots()));
				} catch {
					({ agents } = await discoverAgents(cwd));
				}
				for (const agent of agents) {
					for (const group of agent.groups ?? []) existing.add(group);
				}
			} catch {
				// Discovery failures keep the catalog check; allocation still fails closed on existing rows.
			}
			let index = 1;
			while (existing.has(`user:group-${index}`)) index++;
			const draft = validateUserGroupDraft({
				groupId: `user:group-${index}`,
				label,
				parentId,
				scope,
			});
			const { group } = await writeUserGroup(cwd, draft);
			return { ...group, scope };
		},
		renameGroup: async (id, label) => {
			for (const entry of getConfigDirs("", { cwd })) {
				const store = new JsonUserAgentGroupStore(path.join(entry.path, USER_AGENT_GROUP_FILE));
				const groups = await store.load();
				const found = groups.find(group => group.id === id);
				if (!found) continue;
				const parentId = (typeof found.parentId === "string" ? found.parentId : "ordinary") as UserAgentGroupParent;
				const draft = validateUserGroupDraft({ groupId: id, label, parentId, scope: entry.level });
				const next: AgentGroup[] = groups.map(group =>
					group.id === id ? { ...group, label: draft.label } : group,
				);
				await store.save(next);
				return { ...found, label: draft.label, scope: entry.level };
			}
			throw new Error(`User group not found: ${id}`);
		},
		deleteGroup: async id => {
			for (const entry of getConfigDirs("", { cwd })) {
				const store = new JsonUserAgentGroupStore(path.join(entry.path, USER_AGENT_GROUP_FILE));
				const groups = await store.load();
				if (!groups.some(group => group.id === id)) continue;
				await store.save(groups.filter(group => group.id !== id));
				return;
			}
			throw new Error(`User group not found: ${id}`);
		},
		setAgentGroups: async (name, groups) => {
			const { agents } = await discoverAgents(cwd, undefined, extensionRoots());
			const agent = agents.find(candidate => candidate.name === name);
			if (!agent) throw new Error(`Agent preset not found: ${name}`);
			await writeAgentGroups(cwd, agent, groups);
			await refreshAgentDiscovery(cwd, extensionRoots());
		},
		getAvailableModels: () => modelRegistry.getAvailable(),
		effectiveModelPatterns: agent =>
			resolveAgentModelPatterns({
				settingsOverride: agent.overrideModel,
				agentModel: agent.model,
				settings,
				activeModelPattern,
				fallbackModelPattern: defaultModelPattern,
			}),
		resolvePatterns: patterns => {
			if (patterns.length === 0) return undefined;
			const { model, thinkingLevel, explicitThinkingLevel } = resolveModelOverride(
				patterns,
				modelRegistry,
				settings,
			);
			if (!model) return undefined;
			const level = explicitThinkingLevel && thinkingLevel ? `:${thinkingLevel}` : "";
			return `${model.provider}/${model.id}${level}`;
		},
		effectivePrewalkPattern: agent =>
			resolveAgentPrewalkPattern({
				settingsOverride: agent.prewalkOverride,
				agentPrewalk: resolveAgentPrewalkDefault(agent, cfgTaskPrewalk.get(settings)),
			}),
		effectiveAdvisorPattern: agent => {
			const selection = resolveAgentAdvisorSelection({
				settingsOverride: agent.advisorOverride,
				agentAdvisor: agent.advisor,
			});
			return selection ? (selection.model ?? "@advisor") : undefined;
		},
		setAgentDisabled: (name, { disabled }) => cfgTaskDisabledAgents.setMember(settings, name, { member: disabled }),
		setAgentOverride: (property, name, value) => {
			if (property !== "model") {
				const setting = property === "prewalk" ? cfgTaskAgentPrewalk : cfgTaskAgentAdvisor;
				setting.setEntry(settings, name, value);
				return;
			}
			// Write the canonical per-agent identity, preserving its thinking/fallback fields.
			// A session-only pick (Alt+P) is a runtime override of the whole map and would mask
			// this saved entry. Drop the override for `name` only; other agents keep their picks.
			const activeAgents = cfgModelAgents.get(settings);
			const current = Object.hasOwn(activeAgents, name) ? activeAgents[name] : undefined;
			const nextEntry = updateModelAgentEntry(current, value);
			cfgModelAgents.setEntry(settings, name, nextEntry);
			cfgModelAgents.clearOverride(settings);
			const persistedAgents = cfgModelAgents.get(settings);
			const modelSessionPicks = Object.entries(activeAgents).filter(
				([agent, pick]) => agent !== name && JSON.stringify(pick) !== JSON.stringify(persistedAgents[agent]),
			);
			if (modelSessionPicks.length > 0) {
				cfgModelAgents.override(settings, { ...persistedAgents, ...Object.fromEntries(modelSessionPicks) });
			}
			// Migrate the legacy entry away so the canonical choice is the effective one.
			const activeLegacy = cfgTaskAgentModelOverrides.get(settings);
			cfgTaskAgentModelOverrides.setEntry(settings, name, undefined);
			cfgTaskAgentModelOverrides.clearOverride(settings);
			const persistedLegacy = cfgTaskAgentModelOverrides.get(settings);
			const legacySessionPicks = Object.entries(activeLegacy).filter(
				([agent, pick]) => agent !== name && JSON.stringify(pick) !== JSON.stringify(persistedLegacy[agent]),
			);
			if (legacySessionPicks.length > 0) {
				cfgTaskAgentModelOverrides.override(settings, {
					...persistedLegacy,
					...Object.fromEntries(legacySessionPicks),
				});
			}
		},
		generateAgent: async (description, onText) => {
			await modelRegistry.refresh();
			const patterns = resolveConfiguredModelPatterns(
				activeModelPattern ?? defaultModelPattern ?? settings.getModelRole("default"),
				settings,
			);
			const { model } = resolveModelOverride(patterns, modelRegistry, settings);
			const selectedModel = model ?? modelRegistry.getAvailable()[0];
			if (!selectedModel) throw new Error("No available model to generate agent specification.");
			const { session } = await createAgentSession({
				cwd,
				sessionManager: SessionManager.inMemory(cwd),
				authStorage: modelRegistry.authStorage,
				modelRegistry,
				settings,
				model: selectedModel,
				systemPrompt: [prompt.render(agentCreationArchitectPrompt, {})],
				hasUI: false,
				enableLsp: false,
				enableMCP: false,
				disableExtensionDiscovery: true,
				toolNames: ["__none__"],
				customTools: [],
				skills: [],
				contextFiles: [],
				promptTemplates: [],
				slashCommands: [],
				// A helper for the host session: the host keeps the process-wide effects and provider toggles.
				bindProcessState: false,
			});
			const unsubscribe = session.subscribe(event => {
				if (event.type === "message_update" && "assistantMessageEvent" in event) {
					const ame = event.assistantMessageEvent;
					if (ame.type === "text_delta") onText(ame.delta);
				}
			});
			try {
				await session.prompt(prompt.render(agentCreationUserPrompt, { request: description }), {
					expandPromptTemplates: false,
				});
				const raw = extractAssistantText(session.state.messages);
				if (!raw) throw new Error("No response returned by agent creation architect.");
				return raw;
			} finally {
				unsubscribe();
				await session.dispose();
			}
		},
		saveAgent: async (scope, spec, groupId) => {
			const dirs = getConfigDirs("agents", { user: scope === "user", project: scope === "project", cwd });
			const targetDir = dirs[0]?.path;
			if (!targetDir) throw new Error(`Cannot resolve ${scope} agents directory.`);
			const filePath = path.join(targetDir, `${spec.identifier}.md`);
			try {
				await fs.stat(filePath);
				throw new Error(`Agent file already exists: ${shortenPath(filePath)}`);
			} catch (error) {
				if (!isEnoent(error)) throw error;
			}
			const frontmatter = YAML.stringify(
				{
					name: spec.identifier,
					description: spec.whenToUse,
					groups: [groupId?.trim() || DEFAULT_AGENT_GROUP_ID],
				},
				null,
				2,
			).trimEnd();
			await Bun.write(filePath, `---\n${frontmatter}\n---\n\n${spec.systemPrompt.trim()}\n`);
			await refreshAgentDiscovery(cwd, extensionRoots());
			return filePath;
		},
	};
}
