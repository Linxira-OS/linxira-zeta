/**
 * Resume group order is stable: projects and workspaces sort by normalized
 * path (with pin/default precedence), never by newest activity, while
 * conversations inside each group remain pinned-first then newest.
 */
import { describe, expect, test } from "bun:test";
import { buildResumeDirectory, type ResumeProjectResolver } from "../../src/resume/directory";
import { resumePathKey } from "../../src/resume/paths";
import type { ResumePreferences, ResumeProjectRow, ResumeView, ResumeWorkspaceRow } from "../../src/resume/types";
import { buildResumeView } from "../../src/resume/view-model";
import type { SessionInfo } from "../../src/session/session-listing";

function session(id: string, cwd: string, modified: string, extra: Partial<SessionInfo> = {}): SessionInfo {
	return {
		path: `${cwd}/${id}.jsonl`,
		id,
		cwd,
		created: new Date(modified),
		modified: new Date(modified),
		messageCount: 2,
		assistantTurns: 1,
		size: 10,
		firstMessage: id,
		allMessagesText: id,
		...extra,
	};
}

/** Resolve each cwd to the given project root (linked worktrees map to their project). */
function projectResolver(roots: Record<string, string> = {}): ResumeProjectResolver {
	return cwd => {
		const projectRoot = roots[cwd] ?? cwd;
		return {
			projectRoot,
			branch: null,
			isWorktree: projectRoot !== cwd,
			isTopLevel: projectRoot === cwd,
		};
	};
}

function preferencesFor(
	projects: Record<string, { pinned?: boolean }> = {},
	workspaces: Record<string, { pinned?: boolean }> = {},
): ResumePreferences {
	return {
		version: 1,
		projects: Object.fromEntries(
			Object.entries(projects).map(([root, preference]) => [resumePathKey(root), { ...preference, path: root }]),
		),
		workspaces: Object.fromEntries(
			Object.entries(workspaces).map(([path, preference]) => [resumePathKey(path), preference]),
		),
	};
}

function projectKeys(view: ResumeView): string[] {
	return view.rows.filter((row): row is ResumeProjectRow => row.type === "project").map(row => row.key);
}

function workspaceKeys(view: ResumeView, projectKey?: string): string[] {
	return view.rows
		.filter((row): row is ResumeWorkspaceRow => row.type === "workspace")
		.filter(row => projectKey === undefined || row.projectKey === projectKey)
		.map(row => row.key);
}

describe("resume stable group order", () => {
	test("orders projects by normalized path when activity flips between them", async () => {
		const first = await buildResumeDirectory({
			sessions: [
				session("default", "/work/default", "2026-01-01T00:00:00Z"),
				session("zeta", "/work/zeta", "2026-12-12T12:00:00Z", { status: "running" }),
				session("alpha", "/work/alpha", "2026-01-01T00:00:00Z"),
				session("beta", "/work/beta", "2026-06-01T00:00:00Z"),
			],
			defaultWorkspace: "/work/default",
			resolveProject: projectResolver(),
		});
		const expected = ["/work/default", "/work/alpha", "/work/beta", "/work/zeta"];
		expect(first.projects.map(project => project.root)).toEqual(expected);

		const second = await buildResumeDirectory({
			sessions: [
				session("default", "/work/default", "2026-01-01T00:00:00Z"),
				session("zeta", "/work/zeta", "2026-01-01T00:00:00Z"),
				session("alpha", "/work/alpha", "2026-12-12T12:00:00Z", { status: "running" }),
				session("beta", "/work/beta", "2026-06-01T00:00:00Z"),
			],
			defaultWorkspace: "/work/default",
			resolveProject: projectResolver(),
		});
		expect(second.projects.map(project => project.root)).toEqual(expected);
	});

	test("keeps the default project first and pinned projects alphabetical before unpinned", async () => {
		const directory = await buildResumeDirectory({
			sessions: [
				session("default", "/work/middle", "2026-01-01T00:00:00Z"),
				session("zeta", "/work/zeta", "2026-02-01T00:00:00Z"),
				session("alpha", "/work/alpha", "2026-03-01T00:00:00Z"),
				session("beta", "/work/beta", "2026-12-01T00:00:00Z"),
				session("gamma", "/work/gamma", "2026-11-01T00:00:00Z"),
			],
			defaultWorkspace: "/work/middle",
			resolveProject: projectResolver(),
			preferences: preferencesFor({
				"/work/zeta": { pinned: true },
				"/work/alpha": { pinned: true },
			}),
		});
		expect(directory.projects.map(project => [project.root, project.isDefault, project.pinned])).toEqual([
			["/work/middle", true, true],
			["/work/alpha", false, true],
			["/work/zeta", false, true],
			["/work/beta", false, false],
			["/work/gamma", false, false],
		]);
		const view = buildResumeView(directory, { scope: "all" });
		expect(projectKeys(view)).toEqual(directory.projects.map(project => project.key));
	});

	test("keeps workspaces pinned-first then alphabetical by path as activity flips", async () => {
		const roots = {
			"/work/project": "/work/project",
			"/work/project/wt-a": "/work/project",
			"/work/project/wt-b": "/work/project",
		};
		const build = (newest: string, preferences?: ResumePreferences) =>
			buildResumeDirectory({
				sessions: [
					session("main", "/work/project", newest),
					session("wt-a", "/work/project/wt-a", "2026-02-01T00:00:00Z"),
					session("wt-b", "/work/project/wt-b", "2026-03-01T00:00:00Z", { status: "running" }),
				],
				defaultWorkspace: "/work/project",
				resolveProject: projectResolver(roots),
				...(preferences ? { preferences } : {}),
			});
		const expected = ["/work/project", "/work/project/wt-a", "/work/project/wt-b"];
		expect((await build("2026-01-01T00:00:00Z")).projects[0]!.workspaces.map(workspace => workspace.path)).toEqual(
			expected,
		);
		expect((await build("2026-12-01T00:00:00Z")).projects[0]!.workspaces.map(workspace => workspace.path)).toEqual(
			expected,
		);
		const pinned = await build(
			"2026-01-01T00:00:00Z",
			preferencesFor({}, { "/work/project/wt-b": { pinned: true } }),
		);
		expect(pinned.projects[0]!.workspaces.map(workspace => workspace.path)).toEqual([
			"/work/project/wt-b",
			"/work/project",
			"/work/project/wt-a",
		]);
	});

	test("keeps conversations pinned-first then newest inside each workspace/project", async () => {
		const root = "/work/repo";
		const directory = await buildResumeDirectory({
			sessions: [
				session("old", root, "2026-01-01T00:00:00Z"),
				session("newer", root, "2026-03-01T00:00:00Z"),
				session("pinned-oldest", root, "2025-01-01T00:00:00Z"),
			],
			pinnedIds: new Set(["pinned-oldest"]),
			defaultWorkspace: root,
			resolveProject: projectResolver(),
		});
		const expected = ["pinned-oldest", "newer", "old"];
		const project = directory.projects.find(candidate => candidate.root === root)!;
		expect(project.conversations.map(conversation => conversation.id)).toEqual(expected);
		expect(project.workspaces[0]!.conversations.map(conversation => conversation.id)).toEqual(expected);
		const view = buildResumeView(directory, { scope: { kind: "project", projectKey: project.key } });
		expect(view.conversations.map(row => row.conversation.id)).toEqual(expected);
	});

	test("buildResumeView sorts projects and workspaces by path despite activity and input order", async () => {
		const roots = {
			"/work/alpha": "/work/alpha",
			"/work/zeta": "/work/zeta",
			"/work/repo": "/work/repo",
			"/work/repo/wt-a": "/work/repo",
			"/work/repo/wt-b": "/work/repo",
		};
		const directory = await buildResumeDirectory({
			sessions: [
				session("alpha", "/work/alpha", "2026-01-01T00:00:00Z"),
				session("zeta", "/work/zeta", "2026-12-01T00:00:00Z", { status: "running" }),
				session("repo-main", "/work/repo", "2026-01-01T00:00:00Z"),
				session("repo-wta", "/work/repo/wt-a", "2026-02-01T00:00:00Z"),
				session("repo-wtb", "/work/repo/wt-b", "2026-12-01T00:00:00Z", { status: "running" }),
			],
			defaultWorkspace: "/work/alpha",
			resolveProject: projectResolver(roots),
		});
		const expectedProjects = [resumePathKey("/work/alpha"), resumePathKey("/work/repo"), resumePathKey("/work/zeta")];
		const expectedWorkspaces = [
			resumePathKey("/work/repo"),
			resumePathKey("/work/repo/wt-a"),
			resumePathKey("/work/repo/wt-b"),
		];
		const repoKey = resumePathKey("/work/repo");

		const allView = buildResumeView(directory, { scope: "all" });
		expect(projectKeys(allView)).toEqual(expectedProjects);
		expect(workspaceKeys(allView, repoKey)).toEqual(expectedWorkspaces);
		const projectView = buildResumeView(directory, { scope: { kind: "project", projectKey: repoKey } });
		expect(workspaceKeys(projectView)).toEqual(expectedWorkspaces);

		// Live update shape: reversed directory arrays with newest activity on
		// the last entries. The view must rebuild the same stable path order.
		const liveDirectory = {
			...directory,
			projects: [...directory.projects].reverse().map((project, projectIndex) => ({
				...project,
				lastActivity: new Date(Date.UTC(2030, 0, 10 - projectIndex)),
				workspaces: [...project.workspaces].reverse().map((workspace, workspaceIndex) => ({
					...workspace,
					lastActivity: new Date(Date.UTC(2030, 1, 10 - workspaceIndex)),
				})),
			})),
		};
		expect(projectKeys(buildResumeView(liveDirectory, { scope: "all" }))).toEqual(expectedProjects);
		expect(
			workspaceKeys(buildResumeView(liveDirectory, { scope: { kind: "project", projectKey: repoKey } }), repoKey),
		).toEqual(expectedWorkspaces);

		// Rebuilt with activity flipped to opposite projects/workspaces.
		const flipped = await buildResumeDirectory({
			sessions: [
				session("alpha", "/work/alpha", "2026-12-01T00:00:00Z", { status: "running" }),
				session("zeta", "/work/zeta", "2026-01-01T00:00:00Z"),
				session("repo-main", "/work/repo", "2026-12-01T00:00:00Z", { status: "running" }),
				session("repo-wta", "/work/repo/wt-a", "2026-02-01T00:00:00Z"),
				session("repo-wtb", "/work/repo/wt-b", "2025-01-01T00:00:00Z"),
			],
			defaultWorkspace: "/work/alpha",
			resolveProject: projectResolver(roots),
		});
		expect(projectKeys(buildResumeView(flipped, { scope: "all" }))).toEqual(expectedProjects);
		expect(workspaceKeys(buildResumeView(flipped, { scope: "all" }), repoKey)).toEqual(expectedWorkspaces);
	});
});
