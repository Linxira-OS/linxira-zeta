/**
 * Read-only Team projection for the Team Hub and Studio host.
 *
 * It returns real database rows only (team, PMs, engineers, worktrees, rooms,
 * tasks, bounded task events, bootstrap runs). The caller supplies the team
 * root so the read model never guesses which team a global DB row belongs to.
 *
 * Task rows are keyset-paginated and only the newest events of each page row
 * are attached: a large queue must not turn one workspace read into a
 * multi-megabyte response. A selected task's full history is fetched through
 * `team.task.show` instead.
 */

import { createHash } from "node:crypto";
import type {
	BootstrapRunRecord,
	EngineerRecord,
	PmRecord,
	RoomRecord,
	RoomSummaryRecord,
	TaskEventRecord,
	TaskRecord,
	TeamRecord,
	WorktreeRecord,
} from "./db";
import { resolveTeamDbPath, TeamDb } from "./db";
import { canonicalPath } from "./paths";
import { loadContext, type TeamContextOptions } from "./service";

/** Default and maximum task rows in one workspace read. */
export const DEFAULT_TEAM_TASK_LIMIT = 100;
export const MAX_TEAM_TASK_LIMIT = 200;
/** Default number of newest events attached to each task row (0 omits them). */
export const DEFAULT_TEAM_TASK_EVENT_LIMIT = 10;
export const MAX_TEAM_TASK_EVENT_LIMIT = 50;

export interface TeamTaskPageInfo {
	/** `task_key` to pass as `taskCursor` for the next page; null at the end. */
	nextCursor: string | null;
	hasMore: boolean;
	/** Total task rows for the Team, independent of this page. */
	total: number;
}

export interface TeamReadModel {
	team: TeamRecord;
	pms: PmRecord[];
	engineers: EngineerRecord[];
	worktrees: WorktreeRecord[];
	rooms: RoomSummaryRecord[];
	tasks: TaskRecord[];
	taskEvents: Record<string, TaskEventRecord[]>;
	taskPage: TeamTaskPageInfo;
	/** Cheap DB row token for the page; changes when the queue/rooms change. */
	version: string;
	bootstrapRuns: BootstrapRunRecord[];
	/** Display-only room rows for surfaces that do not need summary counts. */
	roomRows: RoomRecord[];
	warnings: string[];
}

export interface TeamReadModelOptions extends TeamContextOptions {
	/** Newest events kept per task row; defaults to {@link DEFAULT_TEAM_TASK_EVENT_LIMIT}. */
	taskEventLimit?: number;
	/** Task rows per page; defaults to {@link DEFAULT_TEAM_TASK_LIMIT}. */
	taskLimit?: number;
	/** Exclusive `task_key` cursor from {@link TeamReadModel.taskPage}. */
	taskCursor?: string | null;
}

function clamp(value: number | undefined, fallback: number, minimum: number, maximum: number): number {
	if (value === undefined || !Number.isFinite(value)) return fallback;
	return Math.min(maximum, Math.max(minimum, Math.trunc(value)));
}

export async function readTeamReadModel(options: TeamReadModelOptions): Promise<TeamReadModel> {
	const dbPath = options.dbPath ?? resolveTeamDbPath();
	const ctx = await loadContext({ ...options, dbPath });
	try {
		const warnings: string[] = [];
		const taskLimit = clamp(options.taskLimit, DEFAULT_TEAM_TASK_LIMIT, 1, MAX_TEAM_TASK_LIMIT);
		const eventLimit = clamp(options.taskEventLimit, DEFAULT_TEAM_TASK_EVENT_LIMIT, 0, MAX_TEAM_TASK_EVENT_LIMIT);
		const cursor = options.taskCursor?.trim() || undefined;
		// One extra row decides `hasMore` without a second COUNT query.
		const rows = ctx.db.listTasksPage(ctx.team.id, taskLimit + 1, cursor);
		const hasMore = rows.length > taskLimit;
		const tasks = hasMore ? rows.slice(0, taskLimit) : rows;
		const taskEvents: Record<string, TaskEventRecord[]> = {};
		if (eventLimit > 0) {
			for (const task of tasks) taskEvents[task.id] = ctx.db.listTaskEventsTail(task.id, eventLimit);
		}
		const total = ctx.db.countTasks(ctx.team.id);
		const nextCursor = hasMore ? (tasks.at(-1)?.taskKey ?? null) : null;
		const version = createHash("sha256")
			.update(
				[
					ctx.team.id,
					ctx.db.readModelVersion(ctx.team.id),
					cursor ?? "",
					String(taskLimit),
					String(eventLimit),
					String(total),
				].join("\u0000"),
			)
			.digest("hex");
		return {
			team: ctx.team,
			pms: ctx.db.listPms(ctx.team.id),
			engineers: ctx.db.listEngineers(ctx.team.id),
			worktrees: ctx.db.listWorktrees(ctx.team.id),
			rooms: ctx.db.listRoomSummaries(ctx.team.id),
			tasks,
			taskEvents,
			taskPage: { nextCursor, hasMore, total },
			version,
			bootstrapRuns: ctx.db.listBootstrapRuns(ctx.teamRoot),
			roomRows: ctx.db.listRooms(ctx.team.id),
			warnings,
		};
	} finally {
		ctx.db.close();
	}
}

/** Task rows for a Hub pane; same database, no room/roster projection. */
export function listTeamTasks(teamRoot: string, options: TeamContextOptions = {}): TaskRecord[] {
	const db = new TeamDb(options.dbPath ?? resolveTeamDbPath());
	try {
		const team = db.getTeamByRoot(canonicalPath(teamRoot));
		return team ? db.listTasks(team.id) : [];
	} finally {
		db.close();
	}
}
