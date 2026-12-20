import { type VibeToolDetails } from "./details/vibe";
/**
 * Vibe mode tools — the director's entire non-read surface.
 *
 * Six thin tools over {@link VibeSessionRegistry}: spawn/send/goal/wait/kill/list
 * persistent worker sessions ("fast"/"good" CLIs). Spawns and sends return
 * immediately; turn results self-deliver through the async job manager.
 *
 * The TUI renderers lean into the "you are driving little CLIs" fiction:
 * spawn/send draw a mini composer (a message typed into a tiny Claude-Code-like
 * terminal), and wait/list draw the "TV wall" — one live screen per worker,
 * stacked, each showing its tool calls and streamed text as it works.
 */

import { type } from "@linxiraos/zeta-schema";
import type { AgentTool, AgentToolResult, AgentToolUpdateCallback } from "@linxiraos/pi-agent-core";

import { prompt } from "@linxiraos/pi-utils";

import vibeBroadcastDescription from "../prompts/tools/vibe-broadcast.md" with { type: "text" };
import vibeGoalDescription from "../prompts/tools/vibe-goal.md" with { type: "text" };
import vibeKillDescription from "../prompts/tools/vibe-kill.md" with { type: "text" };
import vibeListDescription from "../prompts/tools/vibe-list.md" with { type: "text" };
import vibeSendDescription from "../prompts/tools/vibe-send.md" with { type: "text" };
import vibeSpawnDescription from "../prompts/tools/vibe-spawn.md" with { type: "text" };
import vibeWaitDescription from "../prompts/tools/vibe-wait.md" with { type: "text" };

import {
	type VibeGoalOp,
	type VibeGoalOutcome,
	type VibeScreenSnapshot,
	type VibeSessionState,
	type VibeWaitOutcome,
} from "./details/vibe";
import { VibeSessionRegistry } from "../vibe/runtime";
import type { TeamCatalogMarker } from "../team/catalog";
import { assertTeamCatalogRoleSpawnable, resolveTeamSpawnCatalog } from "../team/scope";
import { TeamConfigTool } from "./team-config";
import type { Tool, ToolSession } from "./index";
import { ToolError } from "./tool-errors";

export const VIBE_TOOL_NAMES = [
	"vibe_spawn",
	"vibe_send",
	"vibe_broadcast",
	"vibe_goal",
	"vibe_wait",
	"vibe_kill",
	"vibe_list",
] as const;

const outputSchemaInputSchema = type("object | boolean | string | null");

const vibeSpawnSchema = type({
	cli: type("'fast' | 'good'").describe(
		"worker flavor: fast = low-latency model for mechanical work; good = strong model for hard work",
	),
	role: type("string <= 32").describe(
		"durable role id from the Team catalog (team_config role.list), never an assignment name; call vibe_list first",
	),
	"newGeneration?": type("boolean").describe(
		"start another generation only after the existing role's worker is idle or dead; prefer vibe_send",
	),
	"lifecycle?": type("'resident' | 'ephemeral'").describe(
		"retention policy; defaults to the catalog role lifecycle / policy.defaultLifecycle in Team mode",
	),
	"persona?": type("string <= 64").describe(
		"optional Team persona role-pack id (specializes the worker identity; never copies another role's persona)",
	),
	"name?": type("string <= 48").describe("optional display-id prefix; defaults to role-generation"),
	"cwd?": type("string > 0").describe(
		"optional worker working directory or worktree; defaults to the director's cwd. Workers in the same checkout may write concurrently, so give writers distinct worktrees when they need separate checkouts (concurrent same-file edits can overwrite).",
	),
	prompt: type("string > 0").describe("assignment brief; the worker starts with no other context"),
	"outputSchema?": outputSchemaInputSchema.describe(
		"optional structured verdict schema for this first turn; satisfies yield validation and publishes an agent://<id>/<field> sidecar",
	),
	"schemaMode?": type("'permissive' | 'strict'").describe(
		"validation policy for outputSchema: permissive warns after retries; strict fails (default permissive)",
	),
	"handoffTo?": type("string > 0").describe(
		"optional live direct verifier worker session id; when this first turn settles, its compact result is delivered there directly (one-shot, no chains)",
	),
});

const vibeSendSchema = type({
	session: type("string > 0").describe("session id from vibe_spawn / vibe_list"),
	message: type("string > 0").describe("message for the session; steers mid-turn, else runs as its next turn"),
	"outputSchema?": outputSchemaInputSchema.describe(
		"optional structured verdict schema for a new turn; omitted keeps the prose result contract",
	),
	"schemaMode?": type("'permissive' | 'strict'").describe(
		"validation policy for outputSchema: permissive warns after retries; strict fails (default permissive)",
	),
	"handoffTo?": type("string > 0").describe(
		"optional live direct verifier worker session id; when this new turn settles, its compact result is delivered there directly (rejected mid-turn; one-shot, no chains)",
	),
});

const vibeBroadcastSchema = type({
	message: type("string > 0").describe("message for every live direct worker"),
});

const vibeGoalSchema = type({
	session: type("string > 0").describe("direct first-level worker session id from vibe_spawn / vibe_list"),
	op: type("'set' | 'get' | 'clear'").describe("set or replace a goal, inspect it, or clear it"),
	"objective?": type("string > 0").describe("persistent goal objective; required for op=set"),
	"token_budget?": type("number.integer > 0").describe("optional token budget for the goal"),
});

const vibeWaitSchema = type({
	"sessions?": type("string[]").describe("session ids to watch; omit to watch every session with a turn in flight"),
	"timeout?": type("number > 0").describe("max seconds to wait (default 30)"),
});

const vibeKillSchema = type({
	session: type("string > 0").describe("session id to terminate"),
});

const vibeListSchema = type({});

/** Most recent killed ids named in `vibe_list`'s trailing line; older ones fold into `+N more`. */
const KILLED_IDS_LISTED = 8;

/**
 * TV-wall snapshot. Named `ids` show exactly those sessions. Otherwise
 * sessions the director killed are left off the wall and reported by id, so a
 * director that kills finished workers doesn't re-render every one on each
 * status check. Workers that died on their own stay visible. `keep` retains
 * ids already on the wall (a wait never drops a card mid-wait).
 */
function wallOf(
	session: ToolSession,
	ids?: string[],
	keep?: ReadonlySet<string>,
): Pick<VibeToolDetails, "screens" | "hiddenKilled"> {
	const all = VibeSessionRegistry.global().screens(session, ids);
	if (ids?.length) return { screens: all };
	const screens: VibeScreenSnapshot[] = [];
	const hiddenKilled: string[] = [];
	for (const screen of all) {
		if (screen.killed && !keep?.has(screen.id)) hiddenKilled.push(screen.id);
		else screens.push(screen);
	}
	return hiddenKilled.length > 0 ? { screens, hiddenKilled } : { screens };
}

function textResult(text: string, details: VibeToolDetails): AgentToolResult<VibeToolDetails> {
	return { content: [{ type: "text", text }], details: { ...details, capturedAt: Date.now() } };
}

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

export class VibeSpawnTool implements AgentTool<typeof vibeSpawnSchema, VibeToolDetails> {
	readonly name = "vibe_spawn";
	readonly approval = "exec" as const;
	readonly label = "Vibe Spawn";
	readonly summary = "Start a persistent fast/good worker session";
	readonly description: string;
	readonly parameters = vibeSpawnSchema;
	readonly strict = true;
	constructor(private readonly session: ToolSession) {
		this.description = prompt.render(vibeSpawnDescription);
	}

	async execute(_toolCallId: string, params: typeof vibeSpawnSchema.infer): Promise<AgentToolResult<VibeToolDetails>> {
		const role = params.role.trim().toLowerCase();
		const registry = VibeSessionRegistry.global();
		const resolution = resolveTeamSpawnCatalog(this.session.cwd);
		assertSpawnRole(role, registry.findRole(this.session, role), {
			newGeneration: params.newGeneration,
			...(resolution.kind === "catalog" ? { catalog: resolution.catalog } : {}),
			...(resolution.kind === "legacy" ? { legacyTeamId: resolution.teamId } : {}),
		});
		const { id, jobId } = await registry.spawn(this.session, {
			...params,
			role,
			prompt: params.prompt,
		});
		return textResult(
			`Spawned ${params.cli} session \`${id}\` (turn job \`${jobId}\`). The turn result will be delivered when it finishes — keep directing other sessions meanwhile.${params.handoffTo ? ` Its settled result will also hand off directly to \`${params.handoffTo}\`.` : ""} Continue this one with vibe_send \`${id}\`.`,
			{ op: "spawn", ...wallOf(this.session), spawned: { id, cli: params.cli, jobId } },
		);
	}
}

export class VibeBroadcastTool implements AgentTool<typeof vibeBroadcastSchema, VibeToolDetails> {
	readonly name = "vibe_broadcast";
	readonly approval = "exec" as const;
	readonly label = "Vibe Broadcast";
	readonly summary = "Send one message to every live direct worker";
	readonly description: string;
	readonly parameters = vibeBroadcastSchema;
	readonly strict = true;
	constructor(private readonly session: ToolSession) {
		this.description = prompt.render(vibeBroadcastDescription);
	}

	async execute(
		_toolCallId: string,
		params: typeof vibeBroadcastSchema.infer,
	): Promise<AgentToolResult<VibeToolDetails>> {
		const outcome = await VibeSessionRegistry.global().broadcast(this.session, params.message);
		const lines: string[] = [];
		if (outcome.delivered.length > 0) {
			lines.push(
				`Broadcast delivered to ${outcome.delivered.length} worker(s): ${outcome.delivered
					.map(item => `${item.id} (${item.mode})`)
					.join(", ")}.`,
			);
		} else if (outcome.roomEventSeq === undefined) {
			lines.push("No live direct workers to broadcast to.");
		}
		for (const failure of outcome.failed) lines.push(`- ${failure.id}: failed — ${failure.error}`);
		if (outcome.roomEventSeq !== undefined) {
			lines.push(`Recorded room-only fallback as #${outcome.roomEventSeq} in the Team room.`);
		}
		return textResult(lines.join("\n"), {
			op: "broadcast",
			...wallOf(this.session),
			broadcast: outcome,
		});
	}
}

export class VibeSendTool implements AgentTool<typeof vibeSendSchema, VibeToolDetails> {
	readonly name = "vibe_send";
	readonly approval = "exec" as const;
	readonly label = "Vibe Send";
	readonly summary = "Message a worker session (steer or next turn)";
	readonly description: string;
	readonly parameters = vibeSendSchema;
	readonly strict = true;
	constructor(private readonly session: ToolSession) {
		this.description = prompt.render(vibeSendDescription);
	}

	async execute(_toolCallId: string, params: typeof vibeSendSchema.infer): Promise<AgentToolResult<VibeToolDetails>> {
		const outcome = await VibeSessionRegistry.global().send(this.session, params);
		const handoffNote =
			params.handoffTo && outcome.mode === "turn"
				? ` Its settled result will also hand off directly to \`${params.handoffTo}\`.`
				: "";
		const ack =
			outcome.mode === "turn"
				? `Started a new turn on \`${outcome.id}\` (job \`${outcome.jobId}\`). Its result will be delivered when the turn finishes.${handoffNote}`
				: outcome.mode === "steered"
					? `Steered \`${outcome.id}\` mid-turn — the running turn sees your message at its next step.`
					: `\`${outcome.id}\` is mid-turn; your message is queued and runs automatically as the next turn.`;
		return textResult(ack, { op: "send", ...wallOf(this.session), send: outcome });
	}
}

/** One-line/short status text for a goal control outcome. */
function goalResultText(outcome: VibeGoalOutcome): string {
	const goal = outcome.goal;
	if (!goal) {
		return outcome.op === "clear" ? `No goal to clear on \`${outcome.id}\`.` : `No goal on \`${outcome.id}\`.`;
	}
	const lines: string[] = [];
	if (outcome.op === "clear") {
		lines.push(`Cleared goal on \`${outcome.id}\` (was ${goal.status}).`);
	} else {
		lines.push(`\`${outcome.id}\` goal: ${goal.status}${outcome.enabled ? " · mode active" : ""}.`);
	}
	lines.push(`Objective: ${goal.objective}`);
	if (goal.tokenBudget !== undefined) lines.push(`Tokens: ${goal.tokensUsed} / ${goal.tokenBudget} used`);
	if (outcome.remainingTokens !== null) lines.push(`Remaining tokens: ${outcome.remainingTokens}`);
	if (outcome.turnInFlight) lines.push("The worker is mid-turn; the goal applies to this turn and every later turn.");
	return lines.join("\n");
}

export class VibeGoalTool implements AgentTool<typeof vibeGoalSchema, VibeToolDetails> {
	readonly name = "vibe_goal";
	/** Reading the goal is a read; setting or clearing it mutates worker mode state. */
	readonly approval = (args: unknown): "read" | "write" =>
		args !== null && typeof args === "object" && "op" in args && args.op === "get" ? "read" : "write";
	readonly label = "Vibe Goal";
	readonly summary = "Set, inspect, or clear a direct worker's persistent goal";
	readonly description: string;
	readonly parameters = vibeGoalSchema;
	readonly strict = true;
	constructor(private readonly session: ToolSession) {
		this.description = prompt.render(vibeGoalDescription);
	}

	async execute(_toolCallId: string, params: typeof vibeGoalSchema.infer): Promise<AgentToolResult<VibeToolDetails>> {
		const op = params.op as VibeGoalOp;
		const outcome = await VibeSessionRegistry.global().goal(this.session, {
			session: params.session,
			op,
			objective: params.objective,
			tokenBudget: params.token_budget,
		});
		return textResult(goalResultText(outcome), { op: "goal", ...wallOf(this.session), goal: outcome });
	}
}

const WAIT_PROGRESS_INTERVAL_MS = 500;

export class VibeWaitTool implements AgentTool<typeof vibeWaitSchema, VibeToolDetails> {
	readonly name = "vibe_wait";
	readonly approval = "read" as const;
	readonly label = "Vibe Wait";
	readonly summary = "Block until a worker session finishes its turn";
	readonly description: string;
	readonly parameters = vibeWaitSchema;
	readonly strict = true;
	readonly interruptible = true;
	constructor(private readonly session: ToolSession) {
		this.description = prompt.render(vibeWaitDescription);
	}

	async execute(
		_toolCallId: string,
		params: typeof vibeWaitSchema.infer,
		signal?: AbortSignal,
		onUpdate?: AgentToolUpdateCallback<VibeToolDetails>,
	): Promise<AgentToolResult<VibeToolDetails>> {
		const registry = VibeSessionRegistry.global();
		// Live TV-wall frames while the wait blocks: each tick re-snapshots the
		// watched workers so their tool calls and streamed text play in place.
		// Cards on the wall when the wait starts stay for its duration, so a
		// worker killed mid-wait can't vanish from the frame that settles it.
		const shown = new Set(wallOf(this.session, params.sessions).screens.map(screen => screen.id));
		const emitProgress = (): void => {
			onUpdate?.({
				content: [{ type: "text", text: "" }],
				details: {
					op: "wait",
					...wallOf(this.session, params.sessions, shown),
					wait: { settled: [], stillRunning: [], timedOut: false, waiting: true },
				},
			});
		};
		const progressTimer = onUpdate ? setInterval(emitProgress, WAIT_PROGRESS_INTERVAL_MS) : undefined;
		emitProgress();
		let outcome: VibeWaitOutcome;
		try {
			outcome = await registry.wait(this.session, {
				sessions: params.sessions,
				timeoutMs: params.timeout !== undefined ? params.timeout * 1000 : undefined,
				signal,
			});
		} finally {
			clearInterval(progressTimer);
		}
		// A worker that died as its turn settled keeps its card for the settled footer.
		for (const entry of outcome.settled) shown.add(entry.id);
		const details: VibeToolDetails = {
			op: "wait",
			...wallOf(this.session, params.sessions, shown),
			wait: {
				settled: outcome.settled.map(({ id, jobId, status }) => ({ id, jobId, status })),
				stillRunning: outcome.stillRunning,
				timedOut: outcome.timedOut,
			},
		};
		if (outcome.settled.length === 0 && outcome.stillRunning.length === 0) {
			return { ...textResult("No turns in flight to wait for.", details), useless: true };
		}
		const lines: string[] = [];
		for (const entry of outcome.settled) {
			lines.push(`## \`${entry.id}\` — ${entry.status}`, entry.resultText, "");
		}
		if (outcome.stillRunning.length > 0) {
			lines.push(`Still running: ${outcome.stillRunning.map(id => `\`${id}\``).join(", ")}.`);
		}
		if (outcome.timedOut) {
			lines.push("Wait window elapsed before any turn settled — re-issue vibe_wait to keep waiting.");
		}
		const result = textResult(lines.join("\n").trimEnd(), details);
		// A pure "still waiting" frame is noise once a newer wait exists.
		return outcome.settled.length === 0 ? { ...result, useless: true } : result;
	}
}

export class VibeKillTool implements AgentTool<typeof vibeKillSchema, VibeToolDetails> {
	readonly name = "vibe_kill";
	readonly approval = "read" as const;
	readonly label = "Vibe Kill";
	readonly summary = "Terminate a worker session";
	readonly description: string;
	readonly parameters = vibeKillSchema;
	readonly strict = true;
	constructor(private readonly session: ToolSession) {
		this.description = prompt.render(vibeKillDescription);
	}

	async execute(_toolCallId: string, params: typeof vibeKillSchema.infer): Promise<AgentToolResult<VibeToolDetails>> {
		const outcome = await VibeSessionRegistry.global().kill(this.session, params.session);
		const cancelNote = outcome.cancelledTurn ? " Its in-flight turn was cancelled." : "";
		return textResult(
			`Killed session \`${outcome.id}\`.${cancelNote} Transcript remains at history://${outcome.id}.`,
			{
				op: "kill",
				...wallOf(this.session),
				killed: outcome,
			},
		);
	}
}

export class VibeListTool implements AgentTool<typeof vibeListSchema, VibeToolDetails> {
	readonly name = "vibe_list";
	readonly approval = "read" as const;
	readonly label = "Vibe List";
	readonly summary = "List worker sessions and their states";
	readonly description: string;
	readonly parameters = vibeListSchema;
	readonly strict = true;
	constructor(private readonly session: ToolSession) {
		this.description = prompt.render(vibeListDescription);
	}

	async execute(): Promise<AgentToolResult<VibeToolDetails>> {
		const { screens, hiddenKilled } = wallOf(this.session);
		const details: VibeToolDetails = { op: "list", screens, hiddenKilled };
		const lines = screens.map(screen => {
			const parts = [
				`- \`${screen.id}\` [${screen.cli}] ${screen.state}`,
				`${screen.turns} turn${screen.turns === 1 ? "" : "s"}`,
			];
			if (screen.queued > 0) parts.push(`${screen.queued} queued`);
			if (screen.role) parts.push(`role:${screen.role}`);
			if (screen.generation !== undefined) parts.push(`gen:${screen.generation}`);
			if (screen.lifecycle) parts.push(`lifecycle:${screen.lifecycle}`);
			if (screen.projectId) parts.push(`project:${screen.projectId}`);
			if (screen.modules?.length) parts.push(`modules:${screen.modules.join("+")}`);
			if (screen.lease) parts.push(`lease:${screen.lease}`);
			if (screen.model) parts.push(screen.model);
			if (screen.goal) parts.push(`goal:${screen.goal.status}`);
			if (screen.violations?.length) parts.push(`violations:${screen.violations.join(",")}`);
			if (screen.lastSummary) parts.push(`last:${screen.lastSummary}`);
			else if (screen.lastActivity) parts.push(`last: ${screen.lastActivity}`);
			return parts.join(" · ");
		});
		if (lines.length === 0) {
			lines.push(hiddenKilled ? "No live vibe sessions." : "No vibe sessions. Spawn one with vibe_spawn.");
		}
		if (hiddenKilled) {
			const recent = hiddenKilled.slice(-KILLED_IDS_LISTED).map(id => `\`${id}\``);
			const older = hiddenKilled.length - recent.length;
			if (older > 0) recent.push(`+${older} more`);
			lines.push(`Killed (${hiddenKilled.length}, transcripts at history://<id>): ${recent.join(", ")}`);
		}
		return textResult(lines.join("\n"), details);
	}
}

/** Creates the ephemeral worker-control tools used by Vibe and Team modes. */
const createWorkerControlTools = (session: ToolSession): Tool[] => [
	new VibeSpawnTool(session),
	new VibeSendTool(session),
	new VibeBroadcastTool(session),
	new VibeGoalTool(session),
	new VibeWaitTool(session),
	new VibeKillTool(session),
	new VibeListTool(session),
];

export function createVibeTools(session: ToolSession): Tool[] {
	return createWorkerControlTools(session);
}

export function createTeamTools(session: ToolSession): Tool[] {
	return [...createWorkerControlTools(session), new TeamConfigTool(session)];
}
