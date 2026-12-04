/**
 * Team read-model performance contracts: cached doctor, bounded task pages,
 * versioned graph cache, and cwd-name caching. Each case asserts the behavior
 * a large Team relies on, not implementation details.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { TeamDb } from "../src/team/db";
import { clearDoctorCache, diagnoseTeamCached } from "../src/team/doctor";
import { readTeamReadModel } from "../src/team/read-model";
import { TeamGraphVersionCache } from "../src/server/studio-host/ops/team-graph-cache";
import {
	clearWorkspaceLabelCache,
	workspaceLabelForCwd,
	workspaceNamesForCwds,
} from "../src/server/studio-host/ops/team-projection";

let tempRoot = "";

beforeEach(() => {
	clearDoctorCache();
	clearWorkspaceLabelCache();
});

afterEach(() => {
	if (tempRoot) fs.rmSync(tempRoot, { recursive: true, force: true });
	tempRoot = "";
});

interface TeamFixture {
	readonly root: string;
	readonly dbPath: string;
}

function createTeamFixture(): TeamFixture {
	tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-team-perf-"));
	const root = tempRoot;
	const dbPath = path.join(root, "team.db");
	fs.mkdirSync(path.join(root, ".zeta"), { recursive: true });
	fs.writeFileSync(
		path.join(root, ".zeta", "team.json"),
		JSON.stringify({ schemaVersion: 1, kind: "team", teamId: "acme", name: "Acme" }),
	);
	const db = new TeamDb(dbPath);
	try {
		db.insertTeam({ id: "acme", name: "Acme", rootPath: root, createdAt: 1 });
		db.insertPm({
			id: "acme:core",
			teamId: "acme",
			name: "core",
			workspacePath: path.join(root, "pms", "core"),
			createdAt: 1,
		});
	} finally {
		db.close();
	}
	return { root, dbPath };
}

function seedTasks(fixture: TeamFixture, count: number, eventsPerTask: number): void {
	const db = new TeamDb(fixture.dbPath);
	try {
		for (let index = 1; index <= count; index += 1) {
			const taskId = `acme:T-${index}`;
			db.insertTask({
				id: taskId,
				teamId: "acme",
				taskKey: `T-${index}`,
				title: `Task ${index}`,
				body: "b".repeat(2000),
				status: "pending",
				assignedPmId: "acme:core",
				assigneeAgentId: null,
				ownerAgentId: null,
				ownerRole: null,
				leaseExpiresAt: null,
				reqIds: [],
				revision: 0,
				createdAt: index,
				updatedAt: index,
			});
			for (let seq = 1; seq <= eventsPerTask; seq += 1) {
				db.insertTaskEvent({
					taskId,
					at: index * 100 + seq,
					actorAgentId: "acme:core",
					kind: "comment",
					body: `event ${seq}`,
					fromStatus: null,
					toStatus: null,
					reqIds: [],
					leaseExpiresAt: null,
				});
			}
		}
	} finally {
		db.close();
	}
}

describe("team doctor cache", () => {
	it("serves a row-stable report and only re-runs on refresh", async () => {
		const fixture = createTeamFixture();
		const first = await diagnoseTeamCached({ teamRoot: fixture.root, dbPath: fixture.dbPath });
		expect(first.cached).toBe(false);
		expect(first.checks.some(check => check.id === "pm.dir:core" && !check.ok)).toBe(true);

		const second = await diagnoseTeamCached({ teamRoot: fixture.root, dbPath: fixture.dbPath });
		expect(second.cached).toBe(true);
		expect(second.checkedAt).toBe(first.checkedAt);

		// Filesystem drift alone is intentionally invisible until refresh.
		fs.mkdirSync(path.join(fixture.root, "pms", "core", ".zeta"), { recursive: true });
		fs.writeFileSync(
			path.join(fixture.root, "pms", "core", ".zeta", "pm.json"),
			JSON.stringify({ schemaVersion: 1, kind: "pm", teamId: "acme", pmId: "core", name: "core" }),
		);
		const stale = await diagnoseTeamCached({ teamRoot: fixture.root, dbPath: fixture.dbPath });
		expect(stale.cached).toBe(true);
		expect(stale.checks.some(check => check.id === "pm.dir:core" && !check.ok)).toBe(true);

		const refreshed = await diagnoseTeamCached({ teamRoot: fixture.root, dbPath: fixture.dbPath, refresh: true });
		expect(refreshed.cached).toBe(false);
		expect(refreshed.checks.some(check => check.id === "pm.dir:core" && check.ok)).toBe(true);
	});
});

describe("team read pagination", () => {
	it("pages tasks by key and tails events in SQL", async () => {
		const fixture = createTeamFixture();
		seedTasks(fixture, 5, 8);

		const first = await readTeamReadModel({
			teamRoot: fixture.root,
			dbPath: fixture.dbPath,
			taskLimit: 2,
			taskEventLimit: 3,
		});
		expect(first.tasks.map(task => task.taskKey)).toEqual(["T-1", "T-2"]);
		expect(first.taskPage).toEqual({ nextCursor: "T-2", hasMore: true, total: 5 });
		expect(first.taskEvents["acme:T-1"]?.map(event => event.seq)).toEqual([6, 7, 8]);

		const second = await readTeamReadModel({
			teamRoot: fixture.root,
			dbPath: fixture.dbPath,
			taskLimit: 2,
			taskEventLimit: 3,
			taskCursor: first.taskPage.nextCursor ?? undefined,
		});
		expect(second.tasks.map(task => task.taskKey)).toEqual(["T-3", "T-4"]);
		expect(second.taskPage).toEqual({ nextCursor: "T-4", hasMore: true, total: 5 });
		expect(second.version).not.toBe(first.version);

		const last = await readTeamReadModel({
			teamRoot: fixture.root,
			dbPath: fixture.dbPath,
			taskLimit: 2,
			taskEventLimit: 3,
			taskCursor: second.taskPage.nextCursor ?? undefined,
		});
		expect(last.tasks.map(task => task.taskKey)).toEqual(["T-5"]);
		expect(last.taskPage).toEqual({ nextCursor: null, hasMore: false, total: 5 });
	});

	it("keeps the first page bounded even with a large queue", async () => {
		const fixture = createTeamFixture();
		seedTasks(fixture, 120, 2);
		const model = await readTeamReadModel({ teamRoot: fixture.root, dbPath: fixture.dbPath, taskEventLimit: 1 });
		expect(model.tasks).toHaveLength(100);
		expect(model.taskPage.total).toBe(120);
		expect(model.taskPage.hasMore).toBe(true);
		// The page carries task bodies plus one event each, not every event.
		expect(model.tasks.every(task => (model.taskEvents[task.id]?.length ?? 0) === 1)).toBe(true);
	});
});

describe("team graph poll cache", () => {
	it("reuses a projected model and returns an unchanged stub for the same version", () => {
		const cache = new TeamGraphVersionCache<string>(2);
		cache.store("query", "v1", "graph-1");
		expect(cache.lookup("query", "v1", undefined)).toBe("graph-1");
		expect(cache.lookup("query", "v1", "v1")).toBe("unchanged");
		expect(cache.lookup("query", "v2", "v1")).toBeUndefined();
		cache.store("query", "v2", "graph-2");
		cache.store("other", "v1", "graph-3");
		expect(cache.size).toBe(2);
	});
});

describe("workspace name cache", () => {
	it("derives names from cwds without rescanning the inventory", () => {
		const base = path.join("work", "zeta");
		const label = workspaceLabelForCwd(`${base}${path.sep}`);
		expect(label.workspaceName).toBe("zeta");
		// Same path (including trailing separators) reuses the cached object.
		expect(workspaceLabelForCwd(base)).toBe(label);
		const other = path.join("work", "other");
		const names = workspaceNamesForCwds([base, `${other}${path.sep}`, undefined]);
		expect([...names.values()].sort()).toEqual(["other", "zeta"]);
	});
});
