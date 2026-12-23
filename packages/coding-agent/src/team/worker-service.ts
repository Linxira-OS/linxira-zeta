/**
 * Shared Team worker spawn/configure service (ADR-0184).
 *
 * `vibe_spawn`, `/team spawn`, and the Pages `team.worker.spawn` operation all
 * go through this module so role-catalog admission, duplicate-role rules,
 * scope/lease validation, persona binding, and lifecycle persistence stay one
 * implementation. User-initiated spawns are always direct first-level workers.
 */
import type { AgentSession } from "../session/agent-session";
import type { StructuredSubagentSchemaMode } from "../task/task-details";
import type { VibeSessionState, VibeSpawnOutcome } from "../tools/details/vibe";
import type { ToolSession } from "../tools";
import { ToolError } from "../tools/tool-errors";
import { formatModelString } from "../config/model-resolver";
import {
	findCatalogRole,
	normalizeTeamModelSelector,
	normalizeTeamThinkingLevel,
	readTeamCatalogSync,
	type TeamCatalogMarker,
} from "./catalog";
import { TeamError } from "./errors";
import { readPersona, validatePersonaId } from "./personas";
import { assertTeamCatalogRoleSpawnable, resolveTeamSpawnCatalog } from "./scope";
import { installTeacherTemplate, TEACHER_PERSONA_ID, TEACHER_ROLE_ID } from "./templates";
import type { VibeLifecycleClass } from "../vibe/lifecycle";
import { VibeSessionRegistry, type VibeConfigureOutcome, type VibeOwnerScope } from "../vibe/runtime";

/** Refuse a spawn that would create a second worker for the same durable role. */
export function assertSpawnRole(
	role: string,
	existing: { id: string; state: VibeSessionState } | undefined,
	options: {
		newGeneration?: boolean;
		/** Team catalog governing the spawn; absent outside a Team-rooted session (plain Vibe). */
		catalog?: TeamCatalogMarker;
		/** Present when the Team marker is still v1; spawning requires `team.upgrade`. */
		legacyTeamId?: string;
	},
): void {
	if (options.legacyTeamId !== undefined) {
		throw new ToolError(
			`Team "${options.legacyTeamId}" uses schema v1. Run team_config { op: "team.upgrade" } (or /team upgrade) before spawning new workers; existing workers remain addressable.`,
		);
	}
	if (existing) {
		if (!options.newGeneration) {
			throw new ToolError(
				`Role "${role}" already belongs to ${existing.id} (${existing.state}). ` +
					`Use vibe_send "${existing.id}" for the next assignment; pass newGeneration:true only after that worker is idle or dead.`,
			);
		}
		if (existing.state === "starting" || existing.state === "running") {
			throw new ToolError(
				`Role "${role}" has a live turn in ${existing.id}. Wait for it or use vibe_send; a new generation cannot overlap it.`,
			);
		}
		return;
	}
	if (options.catalog) {
		assertTeamCatalogRoleSpawnable(options.catalog, role);
		return;
	}
	// Plain Vibe (no Team marker) keeps durable first-use roles without a free-form newRole flag.
}

export interface SpawnWorkerSessionArgs {
	readonly cli: "fast" | "good";
	readonly role: string;
	readonly lifecycle?: VibeLifecycleClass;
	readonly persona?: string;
	readonly model?: string;
	readonly thinking?: string;
	readonly name?: string;
	readonly cwd?: string;
	readonly prompt: string;
	readonly newGeneration?: boolean;
	readonly outputSchema?: unknown;
	readonly schemaMode?: StructuredSubagentSchemaMode;
	readonly handoffTo?: string;
}

/** Spawn one first-level worker through the shared Vibe/Team runtime service. */
export async function spawnWorkerSession(
	session: ToolSession,
	args: SpawnWorkerSessionArgs,
): Promise<VibeSpawnOutcome> {
	const role = args.role.trim().toLowerCase();
	const registry = VibeSessionRegistry.global();
	const resolution = resolveTeamSpawnCatalog(session.cwd);
	assertSpawnRole(role, registry.findRole(session, role), {
		...(args.newGeneration === undefined ? {} : { newGeneration: args.newGeneration }),
		...(resolution.kind === "catalog" ? { catalog: resolution.catalog } : {}),
		...(resolution.kind === "legacy" ? { legacyTeamId: resolution.teamId } : {}),
	});
	return registry.spawn(session, { ...args, role });
}

/** Configure model/thinking on an existing first-level worker through the runtime service. */
export function configureWorkerSession(
	session: ToolSession,
	args: { readonly session: string; readonly model?: string; readonly thinking?: string },
): Promise<VibeConfigureOutcome> {
	return VibeSessionRegistry.global().configure(session, args);
}

export const TEAM_SPAWN_USAGE =
	"Usage: /team spawn <role> [--lifecycle resident|ephemeral] [--persona id] [--model selector] [--thinking level] [--name name] [--prompt text]";

export interface ParsedTeamSpawnArgs {
	readonly role: string;
	readonly lifecycle?: VibeLifecycleClass;
	readonly persona?: string;
	readonly model?: string;
	readonly thinking?: string;
	readonly name?: string;
	readonly prompt?: string;
	readonly cli?: "fast" | "good";
}

const TEAM_SPAWN_FLAGS: ReadonlySet<string> = new Set([
	"--lifecycle",
	"--persona",
	"--model",
	"--thinking",
	"--name",
	"--prompt",
	"--cli",
]);

/** Parse `/team spawn` tokens; throws TeamError with usage on malformed input. */
export function parseTeamSpawnArgs(tokens: readonly string[]): ParsedTeamSpawnArgs {
	const first = tokens[0]?.trim().toLowerCase();
	if (!first || first.startsWith("--")) throw new TeamError(`Missing role. ${TEAM_SPAWN_USAGE}`);
	if (!/^[a-z][a-z0-9-]{0,31}$/.test(first)) {
		throw new TeamError(
			`Invalid role "${tokens[0]}": use a lowercase slug (1-32 letters, digits, hyphens; starts with a letter).`,
		);
	}
	let lifecycle: VibeLifecycleClass | undefined;
	let persona: string | undefined;
	let model: string | undefined;
	let thinking: string | undefined;
	let name: string | undefined;
	let prompt: string | undefined;
	let cli: "fast" | "good" | undefined;
	for (let index = 1; index < tokens.length; index++) {
		const token = tokens[index]!.trim();
		if (!token) continue;
		if (!TEAM_SPAWN_FLAGS.has(token)) {
			throw new TeamError(
				token.startsWith("--")
					? `Unknown option "${token}". ${TEAM_SPAWN_USAGE}`
					: `Unexpected argument "${token}". ${TEAM_SPAWN_USAGE}`,
			);
		}
		if (token === "--prompt") {
			const parts: string[] = [];
			while (index + 1 < tokens.length && !TEAM_SPAWN_FLAGS.has(tokens[index + 1]!.trim())) {
				const part = tokens[++index]!.trim();
				if (part) parts.push(part);
			}
			if (parts.length === 0) throw new TeamError(`--prompt requires text. ${TEAM_SPAWN_USAGE}`);
			prompt = parts.join(" ");
			continue;
		}
		const value = tokens[++index]?.trim();
		if (!value) throw new TeamError(`${token} requires a value. ${TEAM_SPAWN_USAGE}`);
		switch (token) {
			case "--lifecycle":
				if (value !== "resident" && value !== "ephemeral") {
					throw new TeamError(`--lifecycle must be "resident" or "ephemeral" (got "${value}").`);
				}
				lifecycle = value;
				break;
			case "--persona":
				persona = validatePersonaId(value, "persona id");
				break;
			case "--model":
				model = normalizeTeamModelSelector(value, "model");
				break;
			case "--thinking":
				thinking = normalizeTeamThinkingLevel(value, "thinking");
				break;
			case "--name":
				if (value.length > 48) throw new TeamError("--name must be at most 48 characters.");
				name = value;
				break;
			case "--cli":
				if (value !== "fast" && value !== "good") {
					throw new TeamError(`--cli must be "fast" or "good" (got "${value}").`);
				}
				cli = value;
				break;
		}
	}
	return {
		role: first,
		...(lifecycle === undefined ? {} : { lifecycle }),
		...(persona === undefined ? {} : { persona }),
		...(model === undefined ? {} : { model }),
		...(thinking === undefined ? {} : { thinking }),
		...(name === undefined ? {} : { name }),
		...(prompt === undefined ? {} : { prompt }),
		...(cli === undefined ? {} : { cli }),
	};
}

export const TEAM_CONFIGURE_USAGE = "Usage: --model selector --thinking level";

export interface ParsedTeamConfigureArgs {
	readonly model?: string;
	readonly thinking?: string;
}

/** Parse configure tokens shared by the TUI Team Hub and future worker controls. */
export function parseTeamConfigureArgs(tokens: readonly string[]): ParsedTeamConfigureArgs {
	let model: string | undefined;
	let thinking: string | undefined;
	for (let index = 0; index < tokens.length; index++) {
		const token = tokens[index]!.trim();
		if (!token) continue;
		if (token !== "--model" && token !== "--thinking") {
			throw new TeamError(
				token.startsWith("--")
					? `Unknown option "${token}". ${TEAM_CONFIGURE_USAGE}`
					: `Unexpected argument "${token}". ${TEAM_CONFIGURE_USAGE}`,
			);
		}
		const value = tokens[++index]?.trim();
		if (!value) throw new TeamError(`${token} requires a value. ${TEAM_CONFIGURE_USAGE}`);
		if (token === "--model") model = normalizeTeamModelSelector(value, "model");
		else thinking = normalizeTeamThinkingLevel(value, "thinking");
	}
	if (model === undefined && thinking === undefined) {
		throw new TeamError(`Specify --model and/or --thinking. ${TEAM_CONFIGURE_USAGE}`);
	}
	return {
		...(model === undefined ? {} : { model }),
		...(thinking === undefined ? {} : { thinking }),
	};
}

/** Default first-turn brief when `/team spawn` omits `--prompt`. */
export function defaultTeamSpawnPrompt(role: string, persona?: string): string {
	if (role === "teacher" || persona === "teacher") {
		return "Start as the read-only Team teacher. Report readiness and wait for questions from the lead or sibling workers.";
	}
	return `Start as the ${role} worker${persona ? ` (persona ${persona})` : ""} for this Team. Report readiness and wait for the lead's assignment.`;
}

/**
 * Build a ToolSession for the runtime from a live main AgentSession (TUI slash
 * commands and Pages operations do not carry the SDK's ToolSession closure).
 */
export function agentSessionToolSession(session: AgentSession): ToolSession {
	const toolSession = {
		get cwd() {
			return session.sessionManager.getCwd();
		},
		hasUI: false,
		canPromptUser: false,
		settings: session.settings,
		modelRegistry: session.modelRegistry,
		authStorage: session.modelRegistry.authStorage,
		asyncJobManager: session.asyncJobManager,
		costGate: session.costGate,
		getAgentId: () => session.getAgentId() ?? null,
		getSessionId: () => session.sessionManager.getSessionId(),
		getSessionFile: () => session.sessionManager.getSessionFile() ?? null,
		sessionManager: session.sessionManager,
		getArtifactsDir: () => session.sessionManager.getArtifactsDir?.() ?? null,
		getActiveModelString: () => (session.model ? formatModelString(session.model) : undefined),
		getModelString: () => (session.model ? formatModelString(session.model) : undefined),
		getSessionSpawns: () => "*",
		getSessionAgents: () => session.getSessionAgents(),
		getServiceTierByFamily: () => session.serviceTierByFamily,
		getPromptCacheKey: () =>
			session.model ? (session.getPromptCacheKeyForModel(session.model) ?? undefined) : undefined,
		getPlanModeState: () => session.getPlanModeState(),
		getGoalModeState: () => session.getGoalModeState(),
		getHindsightSessionState: () => session.getHindsightSessionState(),
		getMnemopiSessionState: () => session.getMnemopiSessionState(),
		promptTemplates: [...session.promptTemplates],
		skills: session.skills,
		preparedExtensions: session.preparedExtensions,
		extensionPaths: session.extensionPaths,
		additionalDirectories: session.sessionManager.getAdditionalDirectories?.() ?? [],
		taskDepth: 0,
		enableLsp: true,
	} as unknown as ToolSession;
	return toolSession;
}

export interface TeamWorkerSpawnSummary {
	readonly id: string;
	readonly jobId: string;
	readonly role: string;
	readonly cli: "fast" | "good";
	readonly lifecycle?: "resident" | "ephemeral";
	readonly personaId?: string;
	readonly model?: string;
	readonly thinking?: string;
}

export interface SpawnTeamWorkerOptions {
	/** Install the bundled teacher role/persona first when spawning the `teacher` role. */
	readonly ensureTeacherTemplate?: boolean;
}

async function ensureTeacherTemplateForSpawn(
	session: AgentSession,
	args: { readonly role: string; readonly model?: string; readonly thinking?: string },
): Promise<void> {
	if (args.role.trim().toLowerCase() !== TEACHER_ROLE_ID) return;
	const toolSession = agentSessionToolSession(session);
	const resolution = resolveTeamSpawnCatalog(toolSession.cwd);
	if (resolution.kind !== "catalog") return;
	const hasRole =
		findCatalogRole(readTeamCatalogSync(resolution.teamRoot)?.catalog ?? resolution.catalog, TEACHER_ROLE_ID) !==
		undefined;
	const hasPersona = readPersona(resolution.teamRoot, TEACHER_PERSONA_ID) !== null;
	if (hasRole && hasPersona) return;
	await installTeacherTemplate(resolution.teamRoot, {
		actor: session.getAgentId() ?? "team-main",
		...(args.model === undefined ? {} : { model: args.model }),
		...(args.thinking === undefined ? {} : { thinking: args.thinking }),
	});
}

/** Spawn a first-level worker as the main AgentSession does, returning projected facts. */
export async function spawnTeamWorkerFromAgentSession(
	session: AgentSession,
	args: Omit<ParsedTeamSpawnArgs, "role"> & { readonly role: string; readonly prompt?: string },
	options: SpawnTeamWorkerOptions = {},
): Promise<TeamWorkerSpawnSummary> {
	if (options.ensureTeacherTemplate) await ensureTeacherTemplateForSpawn(session, args);
	const toolSession = agentSessionToolSession(session);
	const registry = VibeSessionRegistry.global();
	const outcome = await spawnWorkerSession(toolSession, {
		cli: args.cli ?? "good",
		role: args.role,
		...(args.lifecycle === undefined ? {} : { lifecycle: args.lifecycle }),
		...(args.persona === undefined ? {} : { persona: args.persona }),
		...(args.model === undefined ? {} : { model: args.model }),
		...(args.thinking === undefined ? {} : { thinking: args.thinking }),
		...(args.name === undefined ? {} : { name: args.name }),
		prompt: args.prompt?.trim() || defaultTeamSpawnPrompt(args.role, args.persona),
	});
	const scope = registry.ownerScope(toolSession);
	const worker = registry.view(scope).find(candidate => candidate.id === outcome.id);
	return summarizeSpawnedWorker(outcome, worker, args);
}

function summarizeSpawnedWorker(
	outcome: VibeSpawnOutcome,
	worker:
		| {
				cli?: "fast" | "good";
				identity: { role?: string; lifecycle: "resident" | "ephemeral" };
				personaId?: string;
				model?: string;
				thinking?: string;
		  }
		| undefined,
	args: {
		readonly role: string;
		readonly cli?: "fast" | "good";
		readonly persona?: string;
		readonly model?: string;
		readonly thinking?: string;
	},
): TeamWorkerSpawnSummary {
	return {
		id: outcome.id,
		jobId: outcome.jobId,
		role: worker?.identity.role ?? args.role,
		cli: worker?.cli ?? args.cli ?? "good",
		...(worker ? { lifecycle: worker.identity.lifecycle } : {}),
		...(worker?.personaId ? { personaId: worker.personaId } : args.persona ? { personaId: args.persona } : {}),
		...(worker?.model ? { model: worker.model } : args.model ? { model: args.model } : {}),
		...(worker?.thinking ? { thinking: worker.thinking } : args.thinking ? { thinking: args.thinking } : {}),
	};
}

export interface TeamSpawnCommandOutcome {
	readonly ok: boolean;
	readonly text: string;
	readonly worker?: TeamWorkerSpawnSummary;
}

/** `/team spawn ...` dispatch; refuses Team mode off and always spawns a first-level child. */
export async function runTeamSpawnCommand(
	session: AgentSession,
	tokens: readonly string[],
): Promise<TeamSpawnCommandOutcome> {
	if (session.getTeamModeState?.()?.enabled !== true) {
		return { ok: false, text: "Enter Team mode first (/team on), then use /team spawn." };
	}
	try {
		const parsed = parseTeamSpawnArgs(tokens);
		const worker = await spawnTeamWorkerFromAgentSession(session, parsed);
		const details = [
			`role ${worker.role}`,
			worker.lifecycle ?? "default lifecycle",
			worker.personaId ? `persona ${worker.personaId}` : undefined,
			worker.model ? `model ${worker.model}` : undefined,
			worker.thinking ? `thinking ${worker.thinking}` : undefined,
		]
			.filter(Boolean)
			.join(", ");
		return {
			ok: true,
			text: `Spawned ${worker.cli} first-level worker \`${worker.id}\` (${details}; turn job \`${worker.jobId}\`). Continue it with vibe_send or address it in the Team room.`,
			worker,
		};
	} catch (error) {
		return { ok: false, text: error instanceof Error ? error.message : String(error) };
	}
}

/** Scope helper for Pages/tests: the live owner scope of an AgentSession-backed ToolSession. */
export function teamOwnerScopeForSession(session: ToolSession): VibeOwnerScope {
	return VibeSessionRegistry.global().ownerScope(session);
}
