/**
 * `tracking_update` tool — 项目追踪文档系统
 *
 * Agent 调用此工具维护项目级追踪文档，记录进展、决策、状态。
 * 文件存放在 `<project>/.zeta/tracking/` 目录下。
 */

import { randomUUID } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { AgentTool, AgentToolResult } from "@linxiraos/pi-agent-core";
import { type } from "@linxiraos/zeta-schema";
import { getProjectTrackingDir, getTrackingIndexPath, logger } from "@linxiraos/pi-utils";
import { withFileLock } from "@linxiraos/pi-utils/file-lock";
import type { Settings } from "../config/settings";
import { M } from "../i18n";
import trackingDescription from "../prompts/tools/tracking.md" with { type: "text" };
import indexTemplate from "../prompts/tracking/index-template.md" with { type: "text" };
import { MAIN_AGENT_ID } from "../registry/agent-hub-types";
import type { TodoPhase } from "./details/todo";
import type { ToolSession } from "../sdk";
import type { CompactionEntry } from "../session/session-entries";
import { replaceFileAtomically } from "../utils/atomic-file";
import { cfgTrackingEnabled } from "./settings";
import { ToolError } from "./tool-errors";
import { appendTrackingActionRow, readTrackingActionRows } from "./tracking-actions-log";

// =============================================================================
// Types
// =============================================================================

export type TrackingOperation = "update_status" | "update_index" | "log_action" | "sync_plan" | "sync_todo";

/** Mirrored todo-phase state (Tracking v2). */
export interface TrackingPhase {
	name: string;
	status: "pending" | "in_progress" | "completed";
}

export interface TrackingStatus {
	phase: string;
	progress: string;
	blockers: string[];
	decisions: string[];
	lastUpdated: string;
	/** Present: what is active right now, including live user amendments. */
	now?: string;
	/** Future: immediate next steps (not the long-term todo checklist). */
	next?: string[];
	/** Current todo phase name (legacy sync_todo mirror). */
	stage?: string;
	/** Ordered todo-phase mirror (legacy sync_todo mirror). */
	phases?: TrackingPhase[];
	/** Session that last wrote tracking state. */
	lastSessionId?: string | null;
}

/** Compact temporal view injected into the model after a mid-run user amendment. */
export interface TrackingTemporalSnapshot {
	now: string;
	next: string[];
	/** Newest action-log lines, formatted for a human/model; oldest first. */
	past: string[];
}

export interface TrackingAction {
	timestamp: string;
	action: string;
	detail?: string;
}

export interface TrackingToolDetails {
	op: TrackingOperation;
	path: string;
	message: string;
	/** Full status snapshot after `update_status` (for structured UI rendering). */
	readonly status?: TrackingStatus;
	/** Appended action entry after `log_action`. */
	readonly action?: TrackingAction;
	/** Mirrored stage after `sync_todo`. */
	readonly stage?: string;
	/** Mirrored todo phases after `sync_todo`. */
	readonly phases?: readonly TrackingPhase[];
	/** Index path after `update_index`. */
	readonly indexPath?: string;
	/** Synced plan name and destination after `sync_plan`. */
	readonly planName?: string;
	readonly planPath?: string;
}

// =============================================================================
// Schema
// =============================================================================

const trackingSchema = type({
	op: type('"update_status" | "update_index" | "log_action" | "sync_plan" | "sync_todo"').describe(
		"tracking operation to perform",
	),
	"content?": type("string").describe("content to write (markdown for update_index)"),
	"phase?": type("string").describe("durable project phase label (for update_status)"),
	"progress?": type("string").describe("durable progress summary (for update_status)"),
	"now?": type("string").describe(
		"present: what is being done right now and active user requirements (for update_status)",
	),
	"next?": type("string")
		.array()
		.describe("future: immediate next steps, not the long-term todo checklist (for update_status)"),
	"blockers?": type("string").array().describe("blocker items (for update_status)"),
	"decisions?": type("string").array().describe("decision items (for update_status)"),
	"action?": type("string").describe("action description (for log_action)"),
	"detail?": type("string").describe("action detail (for log_action)"),
	"plan_path?": type("string").describe("path to plan file to sync (for sync_plan)"),
	"current_phase?": type("string").describe("ignored; sync_todo derives the stage from the session todo list"),
	"phases?": type("string").array().describe("ignored; sync_todo derives phases from the session todo list"),
}).describe("update project tracking documents");

type TrackingSchema = typeof trackingSchema.infer;

// =============================================================================
// File helpers
// =============================================================================

const STATUS_FILE = "status.json";
const INDEX_FILE = "INDEX.md";
const SESSIONS_DIR = "sessions";
const SUMMARIES_DIR = "summaries";
const PLANS_DIR = "plans";

/**
 * Persists committed compaction summaries without changing the live session
 * or the existing tracking document semantics.
 */
export class TrackingRecorder {
	#settings: Settings;

	constructor(settings: Settings) {
		this.#settings = settings;
	}

	async recordCompaction(cwd: string, entry: CompactionEntry): Promise<void> {
		if (cfgTrackingEnabled.get(this.#settings) !== true) return;

		try {
			const trackingDir = getProjectTrackingDir(cwd);
			const summariesDir = path.join(trackingDir, SUMMARIES_DIR);
			await fs.mkdir(summariesDir, { recursive: true });

			const timestamp = entry.timestamp.replace(/[:.]/g, "-");
			const summaryPath = path.join(summariesDir, `compaction-${timestamp}.md`);
			try {
				await fs.writeFile(summaryPath, `${entry.summary}\n`, { flag: "wx" });
			} catch (error) {
				if (!isFileExistsError(error)) throw error;
				await Bun.write(
					path.join(summariesDir, `compaction-${timestamp}-${entry.id}.md`),
					`${entry.summary.trim()}\n`,
				);
			}
		} catch (error) {
			logger.warn("Failed to persist tracking compaction summary", {
				cwd,
				error: error instanceof Error ? error.message : String(error),
			});
		}
	}
}

function isFileExistsError(error: unknown): boolean {
	return error instanceof Error && "code" in error && error.code === "EEXIST";
}

/** One row of the global tracking index (`~/.zeta/agent/tracking-index.json`).
 *  v2 object shape; v1 stored a bare string[] of project paths. */
export interface TrackingIndexEntry {
	path: string;
	name: string;
	phase: string;
	progress: string;
	lastActiveSessionId: string | null;
	lastUpdated: string;
}

function trackingProjectName(cwd: string): string {
	const trimmed = cwd.replace(/[\\/]+$/, "");
	const base = path.basename(trimmed);
	return base === "" ? trimmed : base;
}

/** Migrate a v1 string entry (bare path) into a v2 object row. */
function trackingIndexEntryFromPath(cwd: string, lastUpdated: string): TrackingIndexEntry {
	return {
		path: cwd,
		name: trackingProjectName(cwd),
		phase: "",
		progress: "",
		lastActiveSessionId: null,
		lastUpdated,
	};
}

/** Seed INDEX.md from the fixed template on first use. */
async function ensureIndexTemplate(dir: string): Promise<void> {
	const indexPath = path.join(dir, INDEX_FILE);
	try {
		await fs.access(indexPath);
		return;
	} catch {
		// Not present yet — fall through and write the template.
	}
	const content = indexTemplate.replace("{{PROJECT}}", "Project Tracking");
	await Bun.write(indexPath, `${content}\n`);
}

async function ensureTrackingDir(cwd: string): Promise<string> {
	const dir = getProjectTrackingDir(cwd);
	await fs.mkdir(dir, { recursive: true });
	const sessionsDir = path.join(dir, SESSIONS_DIR);
	await fs.mkdir(sessionsDir, { recursive: true });
	await ensureIndexTemplate(dir);
	return dir;
}

/**
 * Lease key for one tracking directory's read-modify-write. The native lease
 * lives in process memory on Windows and Linux (named mutex / abstract socket)
 * and as `<tracking>/.lock.lock` under `flock(2)`; the path is the lease's
 * identity, so every writer of a project derives the same key.
 */
function trackingLockPath(dir: string): string {
	return path.join(dir, ".lock");
}

/**
 * Read the live temporal window (Now / Next / Recent Past) from the project
 * tracking documents. Never writes; missing or malformed inputs degrade to
 * empty values so a mid-run reminder cannot fail the turn.
 */
export async function readTrackingTemporalSnapshot(cwd: string): Promise<TrackingTemporalSnapshot> {
	const dir = getProjectTrackingDir(cwd);
	let raw: unknown;
	try {
		raw = await Bun.file(path.join(dir, STATUS_FILE)).json();
	} catch {
		raw = undefined;
	}
	const status: Partial<TrackingStatus> =
		raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Partial<TrackingStatus>) : {};
	const now = typeof status.now === "string" ? status.now : typeof status.progress === "string" ? status.progress : "";
	const next = Array.isArray(status.next)
		? status.next.filter((item): item is string => typeof item === "string")
		: [];

	const past: string[] = [];
	try {
		const rows = await readTrackingActionRows(dir);
		for (const line of rows.slice(-3)) {
			try {
				const parsed = JSON.parse(line) as Partial<TrackingAction>;
				if (!parsed || typeof parsed.action !== "string") continue;
				const stamp = typeof parsed.timestamp === "string" ? parsed.timestamp : "";
				const detail = typeof parsed.detail === "string" && parsed.detail ? ` · ${parsed.detail}` : "";
				past.push(`${stamp}${stamp ? " " : ""}${parsed.action}${detail}`.trim());
			} catch {
				// Ignore one malformed log line; the snapshot still reflects readable rows.
			}
		}
	} catch {
		// Missing/unreadable log is an empty past window, not an error.
	}
	return {
		now: now.trim(),
		next: next.map(item => item.trim()).filter(Boolean),
		past,
	};
}

/** Stage `value` as JSON beside `filePath`, then publish it in one rename. */
async function writeJsonFileAtomically(filePath: string, value: unknown): Promise<void> {
	const tempPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
	let removeTemp = false;
	try {
		const handle = await fs.open(tempPath, "wx", 0o600);
		removeTemp = true;
		try {
			await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`, "utf8");
			await handle.sync();
		} finally {
			await handle.close();
		}
		await replaceFileAtomically(tempPath, filePath);
		removeTemp = false;
	} finally {
		if (removeTemp) await fs.rm(tempPath, { force: true }).catch(() => {});
	}
}

/** Current `status.json`, or the empty status a first write starts from. */
async function readStatusOrDefault(statusPath: string): Promise<TrackingStatus> {
	try {
		return await Bun.file(statusPath).json();
	} catch {
		return {
			phase: "",
			progress: "",
			blockers: [],
			decisions: [],
			lastUpdated: new Date().toISOString(),
		};
	}
}

async function updateTrackingIndex(cwd: string): Promise<void> {
	const indexPath = getTrackingIndexPath();
	await fs.mkdir(path.dirname(indexPath), { recursive: true });
	// Projects share one index file: the whole read-merge-write runs under the
	// lease, or two projects registering at once drop each other's row.
	await withFileLock(indexPath, async () => {
		const lastUpdated = new Date().toISOString();
		const byPath = new Map<string, TrackingIndexEntry>();

		try {
			const existing: unknown = await Bun.file(indexPath).json();
			if (Array.isArray(existing)) {
				for (const row of existing) {
					// v1 rows are bare path strings; v2 rows are objects keyed by path.
					if (typeof row === "string") {
						byPath.set(row, trackingIndexEntryFromPath(row, lastUpdated));
					} else if (row && typeof row === "object" && typeof (row as TrackingIndexEntry).path === "string") {
						const entry = row as TrackingIndexEntry;
						byPath.set(entry.path, entry);
					}
				}
			}
		} catch {
			// Missing or corrupt index — rebuild from scratch.
		}

		const existingEntry = byPath.get(cwd);
		const refreshed: TrackingIndexEntry = existingEntry
			? { ...existingEntry, lastUpdated }
			: trackingIndexEntryFromPath(cwd, lastUpdated);

		// Merge live status fields when status.json already exists.
		try {
			const statusPath = path.join(getProjectTrackingDir(cwd), STATUS_FILE);
			const status: TrackingStatus = await Bun.file(statusPath).json();
			refreshed.phase = status.phase ?? refreshed.phase;
			refreshed.progress = status.progress ?? refreshed.progress;
			refreshed.lastActiveSessionId = status.lastSessionId ?? refreshed.lastActiveSessionId;
		} catch {
			// No status yet — keep defaults.
		}

		byPath.set(cwd, refreshed);
		await writeJsonFileAtomically(indexPath, [...byPath.values()]);
	});
}

/**
 * Read-modify-write `status.json` under the project's tracking lease.
 * `apply` runs inside the critical section, so it may also record what only a
 * serialized view of the previous status can decide (a stage advance).
 */
async function updateStatusLocked(
	dir: string,
	apply: (status: TrackingStatus) => void,
	sessionId: string | null,
): Promise<TrackingStatus> {
	const statusPath = path.join(dir, STATUS_FILE);
	return await withFileLock(trackingLockPath(dir), async () => {
		const status = await readStatusOrDefault(statusPath);
		apply(status);
		status.lastUpdated = new Date().toISOString();
		status.lastSessionId = sessionId;
		await writeJsonFileAtomically(statusPath, status);
		return status;
	});
}

async function handleUpdateStatus(
	cwd: string,
	params: TrackingSchema,
	sessionId: string | null,
): Promise<{ message: string; status: TrackingStatus }> {
	const dir = await ensureTrackingDir(cwd);

	const status = await updateStatusLocked(
		dir,
		current => {
			if (params.phase) current.phase = params.phase;
			if (params.progress) current.progress = params.progress;
			if (params.now !== undefined) current.now = params.now;
			if (params.next !== undefined) current.next = params.next;
			if (params.blockers) current.blockers = params.blockers;
			if (params.decisions) {
				current.decisions = [...new Set([...current.decisions, ...params.decisions])];
			}
		},
		sessionId,
	);
	await updateTrackingIndex(cwd);

	return {
		message: `Status updated: now="${status.now ?? ""}", next=[${(status.next ?? []).join(", ")}], phase="${status.phase}", progress="${status.progress}", blockers=[${status.blockers.join(", ")}]`,
		status,
	};
}

/** Mirrors todo phases into status.json and logs a phase_complete action when
 *  the stage advanced. Keeps the tracking docs aligned with the live todo list
 *  without the agent re-describing phases by hand. */
/** Derive the tracking mirror from the session todo; the todo list is the only source. */
export function todoTrackingMirror(todoPhases: readonly TodoPhase[]): {
	currentPhase: string;
	phases: TrackingPhase[];
} {
	if (todoPhases.length === 0) {
		throw new ToolError("sync_todo requires an active todo list; initialize it with the todo tool first.");
	}
	const phases = todoPhases.map(phase => ({
		name: phase.name,
		status:
			phase.tasks.length > 0 && phase.tasks.every(task => task.status === "completed" || task.status === "abandoned")
				? ("completed" as const)
				: phase.tasks.some(task => task.status === "in_progress")
					? ("in_progress" as const)
					: ("pending" as const),
	}));
	const currentPhase =
		phases.find(phase => phase.status === "in_progress")?.name ??
		phases.find(phase => phase.status === "pending")?.name ??
		phases.at(-1)?.name ??
		"";
	return { currentPhase, phases };
}

async function handleSyncTodo(
	cwd: string,
	todoPhases: readonly TodoPhase[],
	sessionId: string | null,
): Promise<{ message: string; stage: string; phases: readonly TrackingPhase[] }> {
	const { currentPhase, phases: mirrored } = todoTrackingMirror(todoPhases);
	const dir = await ensureTrackingDir(cwd);

	const status = await updateStatusLocked(
		dir,
		current => {
			const previousStage = current.stage ?? null;

			if (currentPhase) {
				current.stage = currentPhase;
				if (!current.phase) current.phase = currentPhase;
			}
			current.phases = mirrored;
			// Logged inside the critical section: only the serialized view of the
			// previous stage can tell a real advance from a repeat call.
			if (previousStage && currentPhase && previousStage !== currentPhase) {
				const entry: TrackingAction = {
					timestamp: new Date().toISOString(),
					action: "phase_complete",
					detail: previousStage,
				};
				appendTrackingActionRow(dir, JSON.stringify(entry));
			}
		},
		sessionId,
	);
	await updateTrackingIndex(cwd);

	return {
		message: `Todo synced: stage="${status.stage ?? ""}", phases=[${(status.phases ?? []).map(p => p.name).join(" → ")}]`,
		stage: status.stage ?? "",
		phases: status.phases ?? [],
	};
}

async function handleUpdateIndex(cwd: string, params: TrackingSchema): Promise<{ message: string; indexPath: string }> {
	const dir = await ensureTrackingDir(cwd);
	const indexPath = path.join(dir, INDEX_FILE);

	if (!params.content) {
		throw new Error("content is required for update_index operation");
	}

	await Bun.write(indexPath, `${params.content}\n`);
	await updateTrackingIndex(cwd);

	return { message: `INDEX.md updated at ${indexPath}`, indexPath };
}

async function handleLogAction(
	cwd: string,
	params: TrackingSchema,
): Promise<{ message: string; action: TrackingAction }> {
	const dir = await ensureTrackingDir(cwd);

	const entry: TrackingAction = {
		timestamp: new Date().toISOString(),
		action: params.action ?? "unknown",
		detail: params.detail,
	};

	appendTrackingActionRow(dir, JSON.stringify(entry));
	await updateTrackingIndex(cwd);

	return { message: `Action logged: ${entry.action}`, action: entry };
}

/** Best-effort mirror of an approved plan into `<project>/.zeta/tracking/plans/`.
 *  Read-only copy of the plan text; no-ops when tracking is disabled. Returns
 *  the mirror path, or null when disabled/empty/failed. */
export async function mirrorPlanToTracking(input: {
	settings: Settings;
	cwd: string;
	slug: string;
	planContent: string;
}): Promise<string | null> {
	if (cfgTrackingEnabled.get(input.settings) !== true) return null;
	if (input.planContent.trim() === "") return null;
	try {
		const trackingDir = getProjectTrackingDir(input.cwd);
		const plansDir = path.join(trackingDir, PLANS_DIR);
		await fs.mkdir(plansDir, { recursive: true });
		const stem = input.slug
			.normalize("NFC")
			.replace(/[^\p{L}\p{N}]+/gu, "-")
			.replace(/^-+|-+$/g, "")
			.toLowerCase();
		const safeStem = stem || "plan";
		const mirrorPath = path.join(plansDir, `${safeStem}-plan.md`);
		await Bun.write(mirrorPath, `${input.planContent.trim()}\n`);
		await updateTrackingIndex(input.cwd);
		return mirrorPath;
	} catch (error) {
		logger.warn("Failed to mirror plan into tracking", {
			cwd: input.cwd,
			error: error instanceof Error ? error.message : String(error),
		});
		return null;
	}
}

async function handleSyncPlan(
	cwd: string,
	params: TrackingSchema,
): Promise<{ message: string; planName: string; planPath: string }> {
	const dir = await ensureTrackingDir(cwd);
	const sessionsDir = path.join(dir, SESSIONS_DIR);

	if (!params.plan_path) {
		throw new Error("plan_path is required for sync_plan operation");
	}

	const planPath = params.plan_path;
	let content: string;
	try {
		content = await Bun.file(planPath).text();
	} catch (err) {
		throw new Error(`Failed to read plan file: ${err instanceof Error ? err.message : String(err)}`);
	}

	const basename = path.basename(planPath, ".md");
	const destPath = path.join(sessionsDir, `${basename}.md`);
	await Bun.write(destPath, content);
	await updateTrackingIndex(cwd);

	return { message: `Plan synced: ${basename} → ${destPath}`, planName: basename, planPath: destPath };
}

// =============================================================================
// Tool
// =============================================================================

export class TrackingTool implements AgentTool<typeof trackingSchema, TrackingToolDetails> {
	readonly name = "tracking_update";
	readonly label = M.toolTrackingLabel;
	readonly description = trackingDescription;
	readonly parameters = trackingSchema;
	readonly approval = "read" as const;
	readonly loadMode = "discoverable" as const;
	// Sibling calls in one batch would otherwise read-modify-write the same
	// status.json concurrently; the file lease covers other processes, this
	// covers the in-process batch.
	readonly concurrency = "exclusive";
	readonly summary = M.toolTrackingSummary;

	constructor(private readonly session: ToolSession) {}

	async execute(_id: string, params: TrackingSchema): Promise<AgentToolResult<TrackingToolDetails>> {
		const cwd = this.session.cwd;
		const sessionId = this.session.getSessionId?.() ?? null;

		try {
			// The main session owns the canonical documents. A worker may append
			// activity through log_action, but must never overwrite the main
			// session's status/index/plan state; the mode prompt says so, this enforces it.
			const writerId = this.session.getAgentId?.() ?? null;
			if (params.op !== "log_action" && writerId !== null && writerId !== MAIN_AGENT_ID) {
				throw new ToolError(
					`Only the main session may write canonical tracking documents; ` +
						`use \`log_action\` to append activity from ${writerId}.`,
				);
			}
			let message: string;
			let op: TrackingOperation = params.op;
			let extra: Partial<TrackingToolDetails> = {};
			switch (params.op) {
				case "update_status": {
					const outcome = await handleUpdateStatus(cwd, params, sessionId);
					message = outcome.message;
					extra = { status: outcome.status };
					break;
				}
				case "update_index": {
					const outcome = await handleUpdateIndex(cwd, params);
					message = outcome.message;
					extra = { indexPath: outcome.indexPath };
					break;
				}
				case "log_action": {
					const outcome = await handleLogAction(cwd, params);
					message = outcome.message;
					extra = { action: outcome.action };
					break;
				}
				case "sync_plan": {
					const outcome = await handleSyncPlan(cwd, params);
					message = outcome.message;
					extra = { planName: outcome.planName, planPath: outcome.planPath };
					break;
				}
				case "sync_todo": {
					const outcome = await handleSyncTodo(cwd, this.session.getTodoPhases?.() ?? [], sessionId);
					message = outcome.message;
					extra = { stage: outcome.stage, phases: outcome.phases };
					break;
				}
				default:
					op = params.op;
					throw new Error(`Unknown operation: ${params.op}`);
			}

			return {
				content: [{ type: "text", text: message }],
				details: {
					op,
					path: getProjectTrackingDir(cwd),
					message,
					...extra,
				},
			};
		} catch (err) {
			const errorMsg = err instanceof Error ? err.message : String(err);
			logger.error("tracking_update failed", { error: errorMsg, op: params.op });
			return {
				content: [{ type: "text", text: `tracking_update error: ${errorMsg}` }],
				isError: true,
				details: {
					op: params.op,
					path: getProjectTrackingDir(cwd),
					message: errorMsg,
				},
			};
		}
	}
}
