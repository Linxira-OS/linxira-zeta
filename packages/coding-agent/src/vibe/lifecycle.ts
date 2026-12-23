import { type } from "@linxiraos/zeta-schema";
import { type VibeCli } from "../tools/details/vibe";
/**
 * Vibe session lifecycle vocabulary: the persisted `vibe-session-lifecycle`
 * custom-entry schema and its parser.
 *
 * Deliberately a leaf module — it is consumed by persisted-roster scanning
 * ([`persistedVibeChildIds`] via `registry/persisted-agents`), which sits on
 * the internal-URL resolution path. Importing `vibe/runtime` from there would
 * drag the task executor and SDK into the render-utils module cycle.
 */

/** Custom-entry type tag for persisted Vibe lifecycle events. */
export const VIBE_LIFECYCLE_CUSTOM_TYPE = "vibe-session-lifecycle";
/** Schema version for persisted Vibe lifecycle events. */
export const VIBE_LIFECYCLE_VERSION = 1;

export type VibeTombstoneReason =
	| "explicit-kill"
	| "mode-exit"
	| "spawn-failed"
	| "unrecoverable"
	| "completed"
	| "ttl-exceeded";
export type VibeLifecycleClass = "resident" | "ephemeral";

export interface VibeWorkerIdentity {
	/** Stable module/persona identity; independent of the current task. */
	role?: string;
	/** Collision-free generation within the owning parent session. */
	generation: number;
	lifecycle: VibeLifecycleClass;
}

export interface VibeLifecycleBase {
	version: typeof VIBE_LIFECYCLE_VERSION;
	id: string;
	ownerId: string;
	parentSessionId: string;
}

/** Team catalog facts needed to reconstruct a worker's scope after a restart. */
export interface VibeWorkerTeamMetadata {
	readonly teamRoot: string;
	readonly projectId: string;
	readonly roleId: string;
	readonly personaId?: string;
	readonly workspaceRoot?: string;
	readonly inPlace?: boolean;
	readonly identityPrompt?: string;
	readonly identityApplied?: string;
	/** Configured model selector persisted with the Team worker for rehydrate. */
	readonly model?: string;
	/** Configured thinking selector persisted with the Team worker for rehydrate. */
	readonly thinking?: string;
}

export interface VibeSpawnLifecycleEvent extends VibeLifecycleBase {
	action: "spawn";
	cli: VibeCli;
	agent: string;
	childSessionFile: string;
	createdAt: number;
	/** Worker checkout cwd at spawn; restored for turn guards and cwd resolution after revival. */
	cwd?: string;
	/** Absolute retention deadline; persists the ephemeral bound across recovery. */
	expiresAt?: number;
	identity?: VibeWorkerIdentity;
	/** Model selector configured for the worker (args > persona > role > cli default). */
	model?: string;
	/** Thinking selector configured for the worker (args > persona > role > cli default). */
	thinking?: string;
	/** Team worker metadata; restored so guards survive a process restart. */
	team?: VibeWorkerTeamMetadata;
}

export interface VibeConfigureLifecycleEvent extends VibeLifecycleBase {
	action: "configure";
	/** Updated model selector; omitted keeps the previous model configuration. */
	model?: string;
	/** Updated thinking selector; omitted keeps the previous thinking configuration. */
	thinking?: string;
}

export interface VibeTurnLifecycleEvent extends VibeLifecycleBase {
	action: "turn-started" | "turn-settled";
	turn: number;
	/** A successful final turn with no queued follow-up; permits crash-safe ephemeral retirement. */
	accepted?: boolean;
}

export interface VibeTombstoneLifecycleEvent extends VibeLifecycleBase {
	action: "tombstone";
	reason: VibeTombstoneReason;
}

export interface VibeTombstoneRevocationEvent extends VibeLifecycleBase {
	action: "tombstone-revoked";
	reason: "mode-exit";
}

export type VibeLifecycleEvent =
	| VibeSpawnLifecycleEvent
	| VibeConfigureLifecycleEvent
	| VibeTurnLifecycleEvent
	| VibeTombstoneLifecycleEvent
	| VibeTombstoneRevocationEvent;

function objectRecord(value: unknown): Record<string, unknown> | undefined {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
	return value as Record<string, unknown>;
}

const lifecycleBase = {
	"+": "delete",
	version: type.unit(VIBE_LIFECYCLE_VERSION),
	id: "string > 0",
	ownerId: "string > 0",
	parentSessionId: "string > 0",
} as const;

const WorkerIdentity = type({
	role: "string > 0",
	generation: "number.integer >= 1",
	lifecycle: "'resident' | 'ephemeral'",
});

const WorkerTeamMetadata = type({
	teamRoot: "string > 0",
	projectId: "string > 0",
	roleId: "string > 0",
	"personaId?": "string > 0",
	"workspaceRoot?": "string > 0",
	"inPlace?": "boolean",
	"identityPrompt?": "string",
	"identityApplied?": "string",
	"model?": "string > 0",
	"thinking?": "string > 0",
});

const LifecycleEvent = type({
	...lifecycleBase,
	action: "'spawn'",
	cli: "'fast' | 'good'",
	agent: "string",
	childSessionFile: "string",
	createdAt: "number",
	"cwd?": "string > 0",
	"expiresAt?": "number",
	"identity?": WorkerIdentity,
	"model?": "string > 0",
	"thinking?": "string > 0",
	"team?": WorkerTeamMetadata,
})
	.or({
		...lifecycleBase,
		action: "'configure'",
		"model?": "string > 0",
		"thinking?": "string > 0",
	})
	.or({
		...lifecycleBase,
		action: "'turn-started' | 'turn-settled'",
		turn: "number.integer >= 1",
		"accepted?": "boolean",
	})
	.or({
		...lifecycleBase,
		action: "'tombstone'",
		reason: "'explicit-kill' | 'mode-exit' | 'spawn-failed' | 'unrecoverable' | 'completed' | 'ttl-exceeded'",
	})
	.or({ ...lifecycleBase, action: "'tombstone-revoked'", reason: "'mode-exit'" });

/** Parse one persisted lifecycle payload; `undefined` for foreign/malformed data. */
export function parseLifecycleEvent(value: unknown): VibeLifecycleEvent | undefined {
	const event = LifecycleEvent(value);
	return event instanceof type.errors ? undefined : event;
}

/** Child ids claimed by valid Vibe spawn records from untrusted persisted JSON. */
export function persistedVibeChildIds(entries: Iterable<unknown>): Set<string> {
	const ids = new Set<string>();
	for (const value of entries) {
		const entry = objectRecord(value);
		if (entry?.type !== "custom" || entry.customType !== VIBE_LIFECYCLE_CUSTOM_TYPE) continue;
		const event = parseLifecycleEvent(entry.data);
		if (
			event?.action === "spawn" &&
			/^[A-Za-z0-9_-]+$/.test(event.id) &&
			event.childSessionFile === `${event.id}.jsonl`
		) {
			ids.add(event.id);
		}
	}
	return ids;
}
