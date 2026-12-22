import { describe, expect, test } from "bun:test";
import { signal, type UiNode } from "@linxiraos/pi-tui";
import {
	activeTeamWorkspaceView,
	presentActiveTeamWorkspace,
	presentAttachedTeamWorkspace,
} from "../src/modes/controllers/active-team-workspace";
import { M } from "../src/i18n";
import { mountOverlay } from "./helpers/overlay-terminal";
import { createInteractiveModeContext } from "./helpers/interactive-mode-context";
import {
	ActiveTeamHubModel,
	ACTIVE_TEAM_REPO_LIMIT,
	activeTeamEntries,
	activeTeamMentionMembers,
	activeTeamMentionTrigger,
	activeTeamRepoEntries,
	applyActiveTeamMention,
	filterActiveTeamMentionMembers,
	type ActiveTeamHubSnapshot,
	type ActiveTeamHubSource,
	type ActiveTeamRepoRow,
	type ActiveTeamRepoSnapshot,
} from "../src/modes/view-model/overlays/active-team-hub";

const now = new Date("2026-12-04T09:30:00Z").toISOString();

function snapshot(): ActiveTeamHubSnapshot {
	return {
		teamKey: "team",
		label: "Linxira",
		ownerId: "Main",
		agents: [
			{ id: "Main", label: "Main", kind: "main", status: "running", canObserve: true, activity: "planning" },
			{
				id: "Worker",
				label: "Worker",
				kind: "worker",
				status: "idle",
				canObserve: true,
				role: "builder",
				generation: 2,
				lifecycle: "resident",
			},
		],
		rooms: [
			{
				id: "team",
				room: "team",
				name: "team",
				members: [
					{ agentId: "Main", label: "Main" },
					{ agentId: "Worker", label: "Worker" },
				],
				events: [{ seq: 1, sentAt: now, senderId: "Main", senderName: "Main", body: "hello" }],
				lastSeq: 1,
			},
			{
				id: "mains",
				room: "mains",
				name: "mains",
				members: [{ agentId: "Main", label: "Main" }],
				events: [],
				lastSeq: 0,
			},
		],
	};
}

function source(): ActiveTeamHubSource & { posted: Array<{ body: string; room: "team" | "mains" | "leader" }> } {
	const posted: Array<{ body: string; room: "team" | "mains" | "leader" }> = [];
	return {
		posted,
		load: async () => snapshot(),
		post: async (body, room) => {
			posted.push({ body, room });
			return { seq: 2 };
		},
	};
}

function repo(
	patch: Partial<ActiveTeamRepoRow> & Pick<ActiveTeamRepoRow, "path" | "name">,
	summary: Partial<NonNullable<ActiveTeamRepoRow["summary"]>> = {},
): ActiveTeamRepoRow {
	return {
		kind: "worktree",
		readOnly: false,
		summary: {
			branch: "feature",
			staged: 0,
			unstaged: 0,
			untracked: 0,
			headShortSha: "abc1234",
			headSubject: "initial",
			error: null,
			...summary,
		},
		...patch,
	};
}

function repoSource(
	repos: readonly ActiveTeamRepoRow[],
	truncated = false,
): ActiveTeamHubSource & { repoLoads: number } {
	const base = source();
	const result = {
		...base,
		repoLoads: 0,
		loadRepos: async () => {
			result.repoLoads++;
			return { repos, truncated };
		},
	};
	return result;
}

function findNode(root: UiNode, match: (node: UiNode) => boolean): UiNode | undefined {
	if (match(root)) return root;
	for (const child of root.children()) {
		const hit = findNode(child, match);
		if (hit) return hit;
	}
	return undefined;
}

function findAll(root: UiNode, match: (node: UiNode) => boolean): UiNode[] {
	const found = match(root) ? [root] : [];
	for (const child of root.children()) found.push(...findAll(child, match));
	return found;
}

function layerRoot(term: { surface: { layer(): readonly UiNode[] } }): UiNode {
	const root = term.surface.layer()[0];
	if (!root) throw new Error("empty layer");
	return root;
}

function postButton(term: { surface: { layer(): readonly UiNode[] } }): UiNode | undefined {
	return findNode(layerRoot(term), node => node.key() === "post");
}

/** Props of a node as a plain record: `UiProps` is a kind union and these tests read optional fields. */
function propsOf(node: UiNode | undefined): Record<string, unknown> {
	return (node?.props() ?? {}) as Record<string, unknown>;
}

/** Let model.post's awaited source/refresh chain settle without wall-clock waits. */
async function settle(): Promise<void> {
	for (let i = 0; i < 20; i++) await Promise.resolve();
}

describe("active Team hub", () => {
	test("lists rooms and live agents, observes an agent, and posts as the captured owner", async () => {
		const team = source();
		const observed: string[] = [];
		const model = new ActiveTeamHubModel({
			source: team,
			refreshMs: 1_000_000,
			observeAgent: async agent => {
				observed.push(agent.id);
			},
		});
		await model.ready;

		expect(model.entries.map(entry => entry.id)).toEqual([
			"rooms",
			"room:team",
			"room:mains",
			"agents",
			"agent:Main",
			"agent:Worker",
		]);
		expect(model.selectedId).toBe("room:team");

		model.select("agent:Worker");
		expect(model.selectedAgent?.label).toBe("Worker");
		expect(model.activation()).toMatchObject({ kind: "observe", agent: { id: "Worker" } });
		await model.activate();
		expect(observed).toEqual(["Worker"]);

		model.select("room:team");
		expect(model.beginCompose()).toBe(true);
		model.setDraft("status?");
		await model.post(model.draft());
		expect(team.posted).toEqual([{ body: "status?", room: "team" }]);
		expect(model.draft()).toBe("");
		model.dispose();
	});

	test("applies ranged draft edits with the caret and blocks agent rows from posting", async () => {
		const model = new ActiveTeamHubModel({ source: source(), refreshMs: 1_000_000 });
		await model.ready;

		model.select("agent:Worker");
		expect(model.composeBlockedReason()).toBe(M.activeTeamHubSelectRoom);
		expect(model.beginCompose()).toBe(false);
		expect(model.error).toBe(M.activeTeamHubSelectRoom);

		model.select("room:team");
		expect(model.beginCompose()).toBe(true);
		expect(model.composeBlockedReason()).toBe(M.activeTeamHubComposing);
		model.editDraft({ from: 0, to: 0, text: "hello", cursor: 5, len: 0 });
		model.editDraft({ from: 5, to: 5, text: " world", cursor: 11, len: 5 });
		expect(model.draft()).toBe("hello world");
		expect(model.draftCursor()).toBe(11);
		model.editDraft({ from: 5, to: 11, text: "", cursor: 5, len: 11 });
		expect(model.draft()).toBe("hello");
		expect(model.draftCursor()).toBe(5);
		model.editDraft({ from: 0, to: 0, text: "stale", cursor: 5, len: 999 });
		expect(model.draft()).toBe("hello");
		model.dispose();
	});

	test("section labels are not selectable and filtering keeps rooms", () => {
		const entries = activeTeamEntries(snapshot(), "worker");
		expect(entries.some(entry => entry.kind === "room")).toBe(true);
		expect(entries.map(entry => entry.id)).toContain("agent:Worker");
		expect(entries.map(entry => entry.id)).not.toContain("agent:Main");
	});

	test("attached Team Hub keeps Enter wired to Agent Hub", async () => {
		const ctx = createInteractiveModeContext();
		const opened: Array<string | undefined> = [];
		const presentation = await presentAttachedTeamWorkspace(
			{ shell: ctx.shell, focusAgentSession: ctx.focusAgentSession },
			{
				readTeamHub: async () => ({ active: true, snapshot: snapshot() }),
				postTeamRoom: async () => ({ seq: 1 }),
			},
			{ openAgentHub: id => opened.push(id) },
		);
		if (presentation.kind !== "opened") throw new Error("expected opened");
		presentation.presentation.model.select("agent:Worker");
		expect(presentation.presentation.model.activation()).toMatchObject({ kind: "observe" });
		await presentation.presentation.model.activate();
		expect(opened).toEqual(["Worker"]);
	});

	test("standalone Enter focuses a worker as a direct chat", async () => {
		const ctx = createInteractiveModeContext();
		const focused: string[] = [];
		const host = {
			shell: ctx.shell,
			focusAgentSession: async (id: string) => {
				focused.push(id);
			},
		};
		const presentation = presentActiveTeamWorkspace(host, { source: source() });
		await presentation.ready;
		presentation.model.select("agent:Worker");
		await presentation.model.activate();
		expect(focused).toEqual(["Worker"]);
	});

	test("opens as a zeta.team.workspace TSP page", async () => {
		const ctx = createInteractiveModeContext();
		const presentation = presentActiveTeamWorkspace(
			{ shell: ctx.shell, focusAgentSession: ctx.focusAgentSession },
			{ source: source() },
		);
		await presentation.ready;
		const layer = ctx.shell.surface.layer();
		const overlay = layer.at(-1);
		expect(overlay?.kind).toBe("overlay");
		const props: unknown = overlay?.props();
		if (props === null || typeof props !== "object" || !("page" in props)) throw new Error("missing page props");
		const page: unknown = props.page;
		if (page === null || typeof page !== "object" || !("role" in page)) throw new Error("missing page role");
		expect(page.role).toBe("zeta.team.workspace");
		presentation.handle.close();
	});

	test("renders through the real TSP wrapper, edits, and submits", async () => {
		const rev = signal(0);
		const team = source();
		let closed = 0;
		const model = new ActiveTeamHubModel({
			source: team,
			refreshMs: 1_000_000,
			requestRender: () => rev.set(rev() + 1),
			onDone: () => {
				closed++;
			},
		});
		await model.ready;
		const term = mountOverlay(
			() =>
				activeTeamWorkspaceView({
					model,
					rev,
					size: () => ({ columns: 120, rows: 40 }),
					onClose: () => {
						closed++;
					},
				}),
			{ columns: 120, rows: 40, focusKind: "col" },
		);
		try {
			term.render();
			const screen = term.screen().join("\n");
			expect(screen).toContain("Linxira");
			expect(screen).toContain("#team");
			expect(screen).toContain("Worker");
			expect(screen).toContain("INSPECTOR");
			expect(findNode(layerRoot(term), node => propsOf(node).role === "zeta.team.workspace.active")).toBeDefined();
			expect(
				findNode(layerRoot(term), node => node.kind === "col" && propsOf(node).role === "zeta.team.workspace"),
			).toBeUndefined();

			// Post is enabled exactly on a room row, before composing.
			expect(propsOf(postButton(term)).disabled).toBeUndefined();
			model.select("agent:Worker");
			term.render();
			expect(model.composeBlockedReason()).toBe(M.activeTeamHubSelectRoom);
			expect(propsOf(postButton(term)).disabled).toBe(M.activeTeamHubSelectRoom);
			term.press("s");
			term.render();
			expect(model.composerOpen).toBe(false);
			expect(model.error).toBe(M.activeTeamHubSelectRoom);
			expect(term.screen().join("\n")).toContain(M.activeTeamHubSelectRoom);

			// Post on a room row opens the composer; it disables while composing.
			model.select("room:team");
			term.render();
			expect(propsOf(postButton(term)).disabled).toBeUndefined();
			const panel = findNode(layerRoot(term), node => propsOf(node).role === "zeta.team.workspace.active");
			panel?.handlers.onAction?.("post", { type: "action", key: "post", act: "post", mods: [] });
			expect(model.composerOpen).toBe(true);
			expect(model.composeBlockedReason()).toBe(M.activeTeamHubComposing);
			term.render();
			expect(propsOf(postButton(term)).disabled).toBe(M.activeTeamHubComposing);

			// Ranged typing, paste, caret moves and deletion go through the real root handler.
			term.type("hel");
			expect(model.draft()).toBe("hel");
			expect(model.draftCursor()).toBe(3);
			term.paste("lo world");
			expect(model.draft()).toBe("hello world");
			expect(model.draftCursor()).toBe(11);
			term.press("left");
			expect(model.draftCursor()).toBe(10);
			term.type("X");
			expect(model.draft()).toBe("hello worlXd");
			expect(model.draftCursor()).toBe(11);
			term.press("backspace");
			expect(model.draft()).toBe("hello world");
			expect(model.draftCursor()).toBe(10);

			// The field is a TSP composer (`zeta.editor…`) with an explicit send path.
			const editor = findNode(layerRoot(term), node => node.kind === "editor");
			expect(propsOf(editor).role).toBe("zeta.editor.team-workspace.composer");
			expect(propsOf(editor).sendable).toBe(true);
			editor?.handlers.onSend?.("sent from TSP", { type: "send", key: "input", text: "sent from TSP" });
			expect(team.posted.at(-1)).toEqual({ body: "sent from TSP", room: "team" });
			await settle();
			expect(model.composerOpen).toBe(false);
			expect(model.draft()).toBe("");

			// Enter submits the next draft.
			term.press("s");
			term.type("enter post");
			term.press("enter");
			expect(team.posted.at(-1)).toEqual({ body: "enter post", room: "team" });
			await settle();
			term.render();
			expect(model.composerOpen).toBe(false);
			expect(model.draft()).toBe("");
			term.press("escape");
			expect(closed).toBe(1);
		} finally {
			term.dispose();
			model.dispose();
		}
	});

	test("renders each room message as a sender/time/text chat bubble", async () => {
		const base = snapshot();
		const data: ActiveTeamHubSnapshot = {
			...base,
			rooms: base.rooms.map((room, index) =>
				index === 0
					? {
							...room,
							events: [
								{ seq: 1, sentAt: now, senderId: "user", senderName: "Alice", body: "message from IM" },
								{ seq: 2, sentAt: now, senderId: "Main", senderName: "Main", body: "reply in room" },
							],
							lastSeq: 2,
						}
					: room,
			),
		};
		const rev = signal(0);
		const model = new ActiveTeamHubModel({
			source: { ...source(), load: async () => data },
			refreshMs: 1_000_000,
			requestRender: () => rev.set(rev() + 1),
		});
		await model.ready;
		const term = mountOverlay(
			() =>
				activeTeamWorkspaceView({
					model,
					rev,
					size: () => ({ columns: 120, rows: 40 }),
					onClose: () => {},
				}),
			{ columns: 120, rows: 40, focusKind: "col" },
		);
		try {
			term.render();
			const screen = term.screen().join("\n");
			const time = new Date(now).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
			expect(screen).toContain("Alice");
			expect(screen).toContain("message from IM");
			expect(screen).toContain("reply in room");
			expect(screen).toContain(time);
			const bubbles = findAll(
				layerRoot(term),
				node => node.kind === "card" && propsOf(node).role === "zeta.team.workspace.message",
			);
			expect(bubbles).toHaveLength(2);
			expect(propsOf(bubbles[0]).head).toContain("Alice");
			expect(propsOf(bubbles[1]).head).toContain("Main");
		} finally {
			term.dispose();
			model.dispose();
		}
	});

	test("bounds Team repo rows and opens the selected base through /git", async () => {
		const base = repo(
			{ path: "/team/repos/api", name: "api", kind: "base", readOnly: true },
			{ branch: "main", staged: 1, unstaged: 2, untracked: 3 },
		);
		const worktree = repo({ path: "/team/worktrees/api/eng/home", name: "api/eng/home" });
		const many = Array.from({ length: 200 }, (_, index) => repo({ path: `/repos/r${index}`, name: `r${index}` }));

		const bounded = activeTeamRepoEntries(many);
		expect(bounded.filter(row => row.kind === "repo")).toHaveLength(ACTIVE_TEAM_REPO_LIMIT);
		expect(bounded[0]?.annotation).toBe(M.activeTeamHubReposMoreFmt(many.length - ACTIVE_TEAM_REPO_LIMIT));
		const sourceCapped = activeTeamRepoEntries(many.slice(0, ACTIVE_TEAM_REPO_LIMIT), ACTIVE_TEAM_REPO_LIMIT, true);
		expect(sourceCapped[0]?.annotation).toBe(M.activeTeamHubReposTruncated);

		const overfull = new ActiveTeamHubModel({ source: repoSource(many), refreshMs: 1_000_000 });
		await overfull.ready;
		await overfull.loadRepos();
		expect(overfull.repos).toHaveLength(ACTIVE_TEAM_REPO_LIMIT);
		overfull.dispose();
		expect(
			activeTeamEntries(snapshot(), "", [base, worktree])
				.filter(row => row.kind === "repo")
				.map(row => row.label),
		).toEqual(["api", "api/eng/home"]);

		const opened: ActiveTeamRepoRow[] = [];
		const team = repoSource([base, worktree]);
		const model = new ActiveTeamHubModel({
			source: team,
			refreshMs: 1_000_000,
			openGit: async target => {
				opened.push(target);
			},
		});
		await model.ready;
		await model.loadRepos();

		expect(model.repos).toEqual([base, worktree]);
		expect(team.repoLoads).toBe(1);
		await model.refresh();
		expect(team.repoLoads).toBe(1);

		model.select(`repo:${base.path}`);
		expect(model.activation()).toMatchObject({ kind: "repo", repo: { path: base.path, readOnly: true } });
		expect(model.openRepoBlockedReason()).toBeUndefined();
		await model.activate();
		expect(opened).toEqual([base]);

		model.dispose();
	});

	test("opens a discovered worktree before summary scans finish and keeps the selection when they do", async () => {
		const target = repo({ path: "/team/worktrees/api/eng/home", name: "api/eng/home" });
		const summaries = Promise.withResolvers<ActiveTeamRepoSnapshot>();
		const opened: string[] = [];
		const model = new ActiveTeamHubModel({
			source: {
				...source(),
				loadRepos: publish => {
					publish({ repos: [{ ...target, summary: null }], truncated: false });
					return summaries.promise;
				},
			},
			openGit: row => {
				opened.push(row.path);
			},
		});
		try {
			await model.ready;
			model.select(`repo:${target.path}`);
			expect(model.selectedRepo?.summary).toBeNull();
			await model.activate();
			expect(opened).toEqual([target.path]);

			summaries.resolve({ repos: [target], truncated: false });
			await model.loadRepos();
			expect(model.selectedRepo).toEqual(target);
		} finally {
			model.dispose();
		}
	});

	test("exposes the repo path when the host has no /git action", async () => {
		const base = repo({ path: "/team/repos/api", name: "api", kind: "base", readOnly: true }, { branch: "main" });
		const model = new ActiveTeamHubModel({ source: repoSource([base]), refreshMs: 1_000_000 });
		await model.ready;
		await model.loadRepos();

		model.select(`repo:${base.path}`);
		await model.activate();

		expect(model.error).toBe(M.activeTeamHubRepoNoGitFmt(base.path));
		model.dispose();
	});

	test("renders the Repos section, read-only base facts, and the Open /git action", async () => {
		const base = repo(
			{ path: "/team/repos/api", name: "api", kind: "base", readOnly: true },
			{ branch: "main", staged: 1, unstaged: 2, untracked: 3 },
		);
		const worktree = repo({ path: "/team/worktrees/api/eng/home", name: "api/eng/home" });
		const opened: string[] = [];
		const rev = signal(0);
		const model = new ActiveTeamHubModel({
			source: repoSource([base, worktree]),
			refreshMs: 1_000_000,
			requestRender: () => rev.set(rev() + 1),
			openGit: async target => {
				opened.push(target.path);
			},
		});
		await model.ready;
		await model.loadRepos();
		const term = mountOverlay(
			() =>
				activeTeamWorkspaceView({
					model,
					rev,
					size: () => ({ columns: 120, rows: 40 }),
					onClose: () => {},
				}),
			{ columns: 120, rows: 40, focusKind: "col" },
		);
		try {
			term.render();
			const sidebar = term.screen().join("\n");
			expect(sidebar).toContain(M.activeTeamHubReposLabel);
			expect(sidebar).toContain("api");
			expect(sidebar).toContain("api/eng/home");
			expect(activeTeamRepoEntries([base])[1]?.annotation).toBe("base · main · +1 ~2 ?3 · read-only");

			model.select(`repo:${base.path}`);
			term.render();
			const detail = term.screen().join("\n");
			expect(detail).toContain(M.activeTeamHubRepoReadOnly);
			expect(detail).toContain(M.activeTeamHubRepoStatusFmt(1, 2, 3));
			expect(detail).toContain(base.path);
			expect(detail).toContain("abc1234 initial");
			expect(findNode(layerRoot(term), node => propsOf(node).role === "zeta.team.workspace.repo")).toBeDefined();

			const openButton = findNode(layerRoot(term), node => node.key() === "open-repo");
			expect(propsOf(openButton).disabled).toBeUndefined();
			const panel = findNode(layerRoot(term), node => propsOf(node).role === "zeta.team.workspace.active");
			panel?.handlers.onAction?.("open-repo", { type: "action", key: "open-repo", act: "open-repo", mods: [] });
			await settle();
			expect(opened).toEqual([base.path]);
		} finally {
			term.dispose();
			model.dispose();
		}
	});
});

describe("active Team composer mentions", () => {
	function mentionSnapshot(): ActiveTeamHubSnapshot {
		return {
			teamKey: "team",
			label: "Linxira",
			ownerId: "Main",
			agents: [
				{ id: "Main", label: "Main", kind: "main", status: "running", canObserve: true },
				{ id: "WorkerA", label: "Worker A", kind: "worker", parentId: "Main", status: "idle", canObserve: true },
				{ id: "WorkerB", label: "Worker B", kind: "worker", parentId: "Main", status: "idle", canObserve: true },
				{ id: "Nested", label: "Nested", kind: "worker", parentId: "WorkerA", status: "idle", canObserve: false },
			],
			rooms: [
				{
					id: "team",
					room: "team",
					name: "team",
					members: [
						{ agentId: "Main", label: "Main" },
						{ agentId: "WorkerA", label: "Worker A" },
						{ agentId: "WorkerB", label: "Worker B" },
						{ agentId: "Nested", label: "Nested" },
						{ agentId: "Ghost", label: "Ghost" },
					],
					events: [],
					lastSeq: 0,
				},
				{
					id: "mains",
					room: "mains",
					name: "mains",
					members: [
						{ agentId: "Main", label: "Main" },
						{ agentId: "Peer", label: "Peer" },
					],
					events: [],
					lastSeq: 0,
				},
			],
		};
	}

	function mentionSource(): ActiveTeamHubSource & {
		posted: Array<{ body: string; room: "team" | "mains" | "leader"; targets?: readonly string[] }>;
	} {
		const posted: Array<{ body: string; room: "team" | "mains" | "leader"; targets?: readonly string[] }> = [];
		return {
			posted,
			load: async () => mentionSnapshot(),
			post: async (body, room, targets) => {
				posted.push({ body, room, ...(targets === undefined ? {} : { targets: [...targets] }) });
				return { seq: 1 };
			},
		};
	}

	test("lists only first-level room members and filters by label or id", () => {
		const snap = mentionSnapshot();
		const members = activeTeamMentionMembers(snap, "team");
		expect(members.map(member => [member.agentId, member.kind])).toEqual([
			["Main", "main"],
			["WorkerA", "worker"],
			["WorkerB", "worker"],
		]);
		expect(filterActiveTeamMentionMembers(members, "worker").map(member => member.agentId)).toEqual([
			"WorkerA",
			"WorkerB",
		]);
		expect(filterActiveTeamMentionMembers(members, "MAIN").map(member => member.agentId)).toEqual(["Main"]);
		expect(activeTeamMentionMembers(snap, "mains").map(member => member.agentId)).toEqual(["Main", "Peer"]);
		expect(activeTeamMentionTrigger("hello @Wor", 10)).toEqual({ start: 6, query: "Wor" });
		expect(activeTeamMentionTrigger("mail me@host", 12)).toBeUndefined();
		expect(applyActiveTeamMention("hello @Wor", 10, members[1]!).value).toBe("hello @Worker A ");
	});

	test("selects multiple exact recipients and routes them on post", async () => {
		const team = mentionSource();
		const model = new ActiveTeamHubModel({ source: team, refreshMs: 1_000_000 });
		await model.ready;
		model.select("room:team");
		expect(model.beginCompose()).toBe(true);
		model.setDraft("@");
		expect(model.mentionOpen).toBe(true);
		expect(model.mentionCandidates.map(member => member.agentId)).toEqual(["Main", "WorkerA", "WorkerB"]);
		model.setDraft("@Work");
		expect(model.mentionCandidates.map(member => member.agentId)).toEqual(["WorkerA", "WorkerB"]);
		expect(model.acceptMention()).toBe(true);
		expect(model.draft()).toBe("@Worker A ");
		expect(model.mentionTargets.map(member => member.agentId)).toEqual(["WorkerA"]);
		model.setDraft(`${model.draft()}@`);
		expect(model.acceptMention(0)).toBe(true);
		expect(model.mentionTargets.map(member => member.agentId)).toEqual(["WorkerA", "Main"]);
		model.setDraft(`${model.draft()}hello`);
		await model.post(model.draft());
		expect(team.posted).toEqual([{ body: "@Worker A @Main hello", room: "team", targets: ["WorkerA", "Main"] }]);
		model.dispose();
	});

	test("posts without explicit targets when no member was selected", async () => {
		const team = mentionSource();
		const model = new ActiveTeamHubModel({ source: team, refreshMs: 1_000_000 });
		await model.ready;
		model.select("room:team");
		model.beginCompose();
		model.setDraft("room default");
		await model.post(model.draft());
		expect(team.posted).toEqual([{ body: "room default", room: "team" }]);
		model.dispose();
	});

	test("keeps @ completion keyboard-accessible in the real overlay", async () => {
		const rev = signal(0);
		const team = mentionSource();
		const model = new ActiveTeamHubModel({
			source: team,
			refreshMs: 1_000_000,
			requestRender: () => rev.set(rev() + 1),
		});
		await model.ready;
		const term = mountOverlay(
			() =>
				activeTeamWorkspaceView({
					model,
					rev,
					size: () => ({ columns: 120, rows: 40 }),
					onClose: () => {},
				}),
			{ columns: 120, rows: 40, focusKind: "col" },
		);
		try {
			model.select("room:team");
			model.beginCompose();
			term.render();
			term.type("@WorkerA");
			term.render();
			expect(model.mentionOpen).toBe(true);
			expect(model.mentionCandidates.map(member => member.agentId)).toEqual(["WorkerA"]);
			expect(term.screen().join("\n")).toContain("Worker A");
			term.press("enter");
			expect(model.draft()).toBe("@Worker A ");
			expect(model.mentionOpen).toBe(false);
			expect(model.composerOpen).toBe(true);
			term.type("hi");
			term.press("enter");
			await settle();
			expect(team.posted.at(-1)).toEqual({ body: "@Worker A hi", room: "team", targets: ["WorkerA"] });
			term.press("s");
			term.render();
			expect(model.composerOpen).toBe(true);
			term.type("@");
			term.press("escape");
			expect(model.mentionOpen).toBe(false);
			expect(model.composerOpen).toBe(true);
		} finally {
			term.dispose();
			model.dispose();
		}
	});
});

describe("active Team Hub worker controls", () => {
	function controlSource() {
		let current: ActiveTeamHubSnapshot = snapshot();
		const calls = {
			spawn: [] as string[],
			configure: [] as Array<{ workerId: string; command: string }>,
		};
		const base = source();
		const team: ActiveTeamHubSource = {
			...base,
			load: async () => current,
			spawnWorker: async command => {
				calls.spawn.push(command);
				const id = `New${calls.spawn.length}`;
				current = {
					...current,
					agents: [
						...current.agents,
						{
							id,
							label: id,
							kind: "worker",
							parentId: "Main",
							status: "idle",
							canObserve: true,
							role: command.startsWith("teacher") ? "teacher" : "explicit",
							...(command.startsWith("teacher") ? { personaId: "teacher" } : {}),
							...(command.includes("anthropic/claude-opus-4-6") ? { model: "anthropic/claude-opus-4-6" } : {}),
							...(command.includes("high") ? { thinking: "high" } : {}),
						},
					],
				};
				return {
					id,
					role: command.startsWith("teacher") ? "teacher" : "explicit",
					cli: "good",
					lifecycle: "ephemeral",
					...(command.startsWith("teacher") ? { personaId: "teacher" } : {}),
					...(command.includes("anthropic/claude-opus-4-6") ? { model: "anthropic/claude-opus-4-6" } : {}),
					...(command.includes("high") ? { thinking: "high" } : {}),
				};
			},
			configureWorker: async (workerId, command) => {
				calls.configure.push({ workerId, command });
				const model = /--model\s+(\S+)/u.exec(command)?.[1];
				const thinking = /--thinking\s+(\S+)/u.exec(command)?.[1];
				current = {
					...current,
					agents: current.agents.map(agent =>
						agent.id === workerId
							? {
									...agent,
									...(model === undefined ? {} : { model }),
									...(thinking === undefined ? {} : { thinking }),
								}
							: agent,
					),
				};
				return {
					id: workerId,
					...(model === undefined ? {} : { model }),
					...(thinking === undefined ? {} : { thinking }),
					liveUpdated: true,
				};
			},
		};
		return { source: team, calls, current: () => current };
	}

	test("n/t/c prompts drive spawn and configure through the source", async () => {
		const team = controlSource();
		const model = new ActiveTeamHubModel({
			source: team.source,
			refreshMs: 1_000_000,
			requestRender: () => {},
		});
		await model.ready;
		expect(model.spawnBlockedReason()).toBeUndefined();
		expect(model.configureBlockedReason()).toBe(M.activeTeamHubConfigureSelectWorker);

		expect(model.beginSpawnWorker()).toBe(true);
		expect(model.actionOpen).toBe(true);
		expect(model.actionKind).toBe("spawn");
		expect(model.actionTitle).toBe(M.activeTeamHubSpawnTitle);
		model.setActionDraft("explicit --lifecycle ephemeral --model anthropic/claude-opus-4-6 --thinking high");
		expect(await model.submitAction()).toBe(true);
		expect(team.calls.spawn).toEqual([
			"explicit --lifecycle ephemeral --model anthropic/claude-opus-4-6 --thinking high",
		]);
		expect(model.actionOpen).toBe(false);
		expect(model.notice).toContain("Spawned first-level worker New1");
		expect(model.notice).toContain("model:anthropic/claude-opus-4-6");
		expect(model.notice).toContain("thinking:high");
		expect(model.selectedAgent?.id).toBe("New1");

		model.beginSpawnWorker("teacher --model anthropic/claude-opus-4-6 --thinking high");
		expect(await model.submitAction()).toBe(true);
		expect(team.calls.spawn.at(-1)).toContain("teacher");
		expect(model.notice).toContain("persona:teacher");

		// Configure the selected direct first-level worker.
		model.select("agent:Worker");
		expect(model.configureBlockedReason()).toBeUndefined();
		expect(model.beginConfigureWorker()).toBe(true);
		expect(model.actionKind).toBe("configure");
		expect(model.actionWorkerId).toBe("Worker");
		expect(model.actionTitle).toContain("Worker");
		model.setActionDraft("--model anthropic/claude-opus-4-6 --thinking high");
		expect(await model.submitAction()).toBe(true);
		expect(team.calls.configure).toEqual([
			{ workerId: "Worker", command: "--model anthropic/claude-opus-4-6 --thinking high" },
		]);
		expect(model.notice).toContain("live session updated");
		expect(model.selectedAgent).toMatchObject({
			model: "anthropic/claude-opus-4-6",
			thinking: "high",
		});

		// A room or main cannot be configured; empty prompts and source errors stay visible.
		model.select("room:team");
		expect(model.beginConfigureWorker()).toBe(false);
		expect(model.error).toBe(M.activeTeamHubConfigureSelectWorker);
		model.select("agent:Main");
		expect(model.configureBlockedReason()).toBe(M.activeTeamHubConfigureSelectWorker);
		model.beginSpawnWorker();
		model.setActionDraft("");
		expect(await model.submitAction()).toBe(false);
		expect(model.error).toBe(M.activeTeamHubSpawnRequired);
		expect(model.actionOpen).toBe(true);
		expect(model.cancelAction()).toBe(true);
		expect(model.actionOpen).toBe(false);
		model.dispose();
	});

	test("source errors stay in the prompt and cancel leaves the Hub usable", async () => {
		const team = controlSource();
		const erroring: ActiveTeamHubSource = {
			...team.source,
			spawnWorker: async () => {
				throw new Error("Role nope is not in the team catalog.");
			},
		};
		const model = new ActiveTeamHubModel({ source: erroring, refreshMs: 1_000_000 });
		await model.ready;
		model.beginSpawnWorker("nope");
		expect(await model.submitAction()).toBe(false);
		expect(model.error).toBe("Role nope is not in the team catalog.");
		expect(model.actionOpen).toBe(true);
		expect(model.actionDraft()).toBe("nope");
		model.cancelAction();
		expect(model.actionOpen).toBe(false);
		expect(model.error).toBeUndefined();
		model.dispose();
	});

	test("attached/read-only sources refuse worker controls honestly", async () => {
		const ctx = createInteractiveModeContext();
		const presentation = await presentAttachedTeamWorkspace(
			{ shell: ctx.shell, focusAgentSession: ctx.focusAgentSession },
			{
				readTeamHub: async () => ({ active: true, snapshot: snapshot() }),
				postTeamRoom: async () => ({ seq: 1 }),
			},
			{},
		);
		if (presentation.kind !== "opened") throw new Error("expected opened");
		const { model } = presentation.presentation;
		expect(model.spawnBlockedReason()).toBe(M.activeTeamHubWorkerUnavailable);
		expect(model.configureBlockedReason()).toBe(M.activeTeamHubWorkerUnavailable);
		expect(model.beginSpawnWorker()).toBe(false);
		expect(model.error).toBe(M.activeTeamHubWorkerUnavailable);
		expect(model.actionOpen).toBe(false);
		presentation.presentation.handle.close();
	});

	test("real overlay prompts accept typing, send, cancel and footer actions", async () => {
		const team = controlSource();
		const rev = signal(0);
		const model = new ActiveTeamHubModel({
			source: team.source,
			refreshMs: 1_000_000,
			requestRender: () => rev.set(rev() + 1),
		});
		await model.ready;
		const term = mountOverlay(
			() =>
				activeTeamWorkspaceView({
					model,
					rev,
					size: () => ({ columns: 140, rows: 44 }),
					onClose: () => {},
				}),
			{ columns: 140, rows: 44, focusKind: "col" },
		);
		try {
			term.render();
			const screen = term.screen().join("\n");
			expect(screen).toContain(M.activeTeamHubSpawnAction);
			expect(screen).toContain(M.activeTeamHubConfigureAction);
			expect(screen).toContain("n spawn");
			expect(screen).toContain("t teacher");
			const spawnButton = findNode(layerRoot(term), node => node.key() === "spawn-worker");
			expect(propsOf(spawnButton).disabled).toBeUndefined();
			const configureButton = findNode(layerRoot(term), node => node.key() === "configure-worker");
			expect(propsOf(configureButton).disabled).toBe(M.activeTeamHubConfigureSelectWorker);

			// Quick teacher prompt via `t`, edited through the real action editor.
			term.press("t");
			term.render();
			expect(model.actionOpen).toBe(true);
			expect(model.actionDraft()).toBe("teacher");
			expect(term.screen().join("\n")).toContain(M.activeTeamHubSpawnTitle);
			const editor = findNode(layerRoot(term), node => propsOf(node).role === "zeta.editor.team-workspace.action");
			expect(propsOf(editor).sendable).toBe(true);
			term.type(" --lifecycle resident");
			expect(model.actionDraft()).toBe("teacher --lifecycle resident");
			term.press("enter");
			await settle();
			expect(team.calls.spawn).toEqual(["teacher --lifecycle resident"]);
			expect(model.actionOpen).toBe(false);
			term.render();
			expect(term.screen().join("\n")).toContain("Spawned first-level worker New1");

			// Configure the selected worker from the footer button.
			model.select("agent:Worker");
			term.render();
			const configureReady = findNode(layerRoot(term), node => node.key() === "configure-worker");
			expect(propsOf(configureReady).disabled).toBeUndefined();
			const panel = findNode(layerRoot(term), node => propsOf(node).role === "zeta.team.workspace.active");
			panel?.handlers.onAction?.("configure-worker", {
				type: "action",
				key: "configure-worker",
				act: "configure-worker",
				mods: [],
			});
			expect(model.actionOpen).toBe(true);
			term.render();
			expect(term.screen().join("\n")).toContain("CONFIGURE WORKER · Worker");
			term.type("--thinking low");
			term.press("enter");
			await settle();
			expect(team.calls.configure).toEqual([{ workerId: "Worker", command: "--thinking low" }]);
			expect(model.notice).toContain("Configured Worker: model unchanged · thinking:low");

			// Escape cancels an open prompt without closing the workspace.
			term.press("n");
			term.render();
			expect(model.actionOpen).toBe(true);
			term.press("escape");
			expect(model.actionOpen).toBe(false);
			term.render();
		} finally {
			term.dispose();
			model.dispose();
		}
	});

	test("inspector and rows show persona/model/thinking/teacher fields", async () => {
		const rev = signal(0);
		const live = new ActiveTeamHubModel({
			source: {
				...source(),
				load: async () => ({
					...snapshot(),
					agents: snapshot().agents.map(agent =>
						agent.id === "Worker"
							? {
									...agent,
									role: "teacher",
									personaId: "teacher",
									model: "anthropic/claude-opus-4-6",
									thinking: "high",
								}
							: agent,
					),
				}),
			},
			refreshMs: 1_000_000,
			requestRender: () => rev.set(rev() + 1),
		});
		await live.ready;
		live.select("agent:Worker");
		const term = mountOverlay(
			() =>
				activeTeamWorkspaceView({
					model: live,
					rev,
					size: () => ({ columns: 130, rows: 40 }),
					onClose: () => {},
				}),
			{ columns: 130, rows: 40, focusKind: "col" },
		);
		try {
			term.render();
			const screen = term.screen().join("\n");
			expect(screen).toContain("teacher");
			expect(screen).toContain("role:teacher");
			expect(screen).toContain("persona:teacher");
			expect(screen).toContain("anthropic/claude-opus-4-6");
			expect(screen).toContain("thinking:high");
			const row = live.entries.find(entry => entry.id === "agent:Worker");
			expect(row?.annotation).toContain("persona:teacher");
			expect(row?.annotation).toContain("thinking:high");
		} finally {
			term.dispose();
			live.dispose();
		}
	});
});
