/**
 * Team Hub contracts:
 *
 * 1. The overlay is backed by the injected Team Hub source, opens one panel
 *    per shell and restores focus when Escape closes it.
 * 2. Rooms, filter, composer and task actions keep their source contract:
 *    posts carry the selected sender, task actions name the task actor, and
 *    source warnings/errors stay visible.
 * 3. The panel mounts both as a fullscreen terminal page and as a native
 *    Tern screen.
 */
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { bubbleKey, pathTo } from "@linxiraos/pi-tui/dispatch";
import type { TeamHubSnapshot, TeamHubTaskAction } from "@linxiraos/zeta/modes/view-model/overlays/team-hub";
import type { TeamHubSource } from "@linxiraos/zeta/team/hub-data";
import { createRoom } from "@linxiraos/zeta/team/rooms";
import { addPm, initTeam } from "@linxiraos/zeta/team/service";
import {
	presentTeamHub,
	presentTeamHubFromCwd,
	type TeamHubPresentation,
} from "../../../src/modes/controllers/team-hub";
import type { InteractiveModeContext } from "../../../src/modes/types";
import { teamHubKey } from "../../../src/ui/overlays/panels/team-hub-panel";
import { initTheme } from "../../../src/ui/theme/service";
import { createInteractiveModeContext } from "../../helpers/interactive-mode-context";
import { keyEvent } from "../../helpers/input-harness";
import { createModeTerminal } from "../../helpers/mode-terminal";
import { nativeShell } from "../../helpers/native-shell";

beforeAll(() => {
	initTheme();
});

const scratchDirs: string[] = [];

afterEach(() => {
	initTheme();
	for (const dir of scratchDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const ROOM = {
	id: "room-core",
	name: "core",
	kind: "pm" as const,
	pmId: "pm-core",
	pmName: "core",
	memberCount: 2,
	lastSeq: 2,
	lastSentAt: 1_700_000_100,
};

const SHARED = {
	id: "room-shared",
	name: "coordination",
	kind: "coordination" as const,
	pmId: null,
	pmName: null,
	memberCount: 2,
	lastSeq: 1,
	lastSentAt: 1_700_000_000,
};

const EVENTS = [
	{
		seq: 1,
		sentAt: 1_700_000_000,
		senderAgentId: "pm-core",
		senderLabel: "core",
		kind: "message",
		body: "kickoff",
		replyTo: null,
	},
	{
		seq: 2,
		sentAt: 1_700_000_100,
		senderAgentId: "eng-alice",
		senderLabel: "core/alice",
		kind: "message",
		body: "alice: reviewer task done",
		replyTo: 1,
	},
];

const MEMBERS = [
	{ agentId: "pm-core", role: "pm", label: "core" },
	{ agentId: "eng-alice", role: "engineer", label: "core/alice" },
];

const TASK = {
	id: "task-1",
	taskKey: "T-101",
	title: "Review the room delivery",
	status: "pending" as const,
	assignedPmId: "pm-core",
	assigneeAgentId: null,
	ownerAgentId: null,
	leaseExpiresAt: null,
	reqIds: ["REQ-1"],
};

function snapshot(room = "core", warning?: string): TeamHubSnapshot {
	const selected = room === "coordination" ? SHARED : ROOM;
	return {
		teamId: "acme",
		teamName: "Acme",
		dbAvailable: true,
		warning,
		pms: [{ id: "pm-core", name: "core", engineerCount: 1 }],
		engineers: [
			{
				id: "eng-alice",
				name: "alice",
				pmId: "pm-core",
				pmName: "core",
				execution: "normal",
				worktrees: [],
			},
		],
		rooms: [SHARED, ROOM],
		tasks: [TASK],
		selectedRoom: {
			room: selected,
			members: MEMBERS,
			events: selected === ROOM ? EVENTS : [],
		},
	};
}

interface FakeSource {
	readonly source: TeamHubSource;
	readonly loads: { room?: string; preferPmId?: string }[];
	readonly posts: { room: string; body: string; sender?: string }[];
	readonly actions: { task: string; action: TeamHubTaskAction; agent?: string; pm?: string }[];
}

function createFakeSource(options: { warning?: string; postError?: string; onTaskAction?: () => void } = {}): FakeSource {
	const loads: FakeSource["loads"] = [];
	const posts: FakeSource["posts"] = [];
	const actions: FakeSource["actions"] = [];
	const source: TeamHubSource = {
		async load(loadOptions = {}) {
			loads.push(loadOptions);
			return snapshot(loadOptions.room, options.warning);
		},
		async post(input) {
			posts.push(input);
			if (options.postError) throw new Error(options.postError);
			return { seq: 9 };
		},
		async taskAction(input) {
			actions.push(input);
			options.onTaskAction?.();
			return { message: `${input.action} ${input.task}` };
		},
	};
	return { source, loads, posts, actions };
}

function pressOverlayKey(ctx: InteractiveModeContext, id: string): boolean {
	const overlay = ctx.shell.overlays.top();
	const focused = ctx.shell.focused();
	if (!overlay || !focused) return false;
	return bubbleKey(pathTo([overlay.node], focused), keyEvent(id));
}

describe("Team Hub source wiring", () => {
	test("loads the injected source and selects its room", async () => {
		const ctx = createInteractiveModeContext();
		const fake = createFakeSource();
		const presentation = presentTeamHub(ctx, { source: fake.source });
		await presentation.ready;

		expect(presentation.model.snapshot?.teamName).toBe("Acme");
		expect(presentation.model.selectedId).toBe("room:core");
		expect(fake.loads).toHaveLength(1);
		expect(fake.loads[0]?.room).toBeUndefined();
		expect(ctx.shell.overlays.open()).toBe(true);
	});

	test("builds the real database source from the Team entry's root and id", async () => {
		const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-team-hub-panel-"));
		scratchDirs.push(scratch);
		const teamRoot = path.join(scratch, "acme");
		const dbPath = path.join(scratch, "team.db");
		await initTeam({ name: "Acme", root: teamRoot, dbPath });
		await addPm({ pm: "core", displayName: "Core", teamRoot, dbPath });
		await createRoom({ teamRoot, dbPath, name: "core", pm: "core" });

		const ctx = createInteractiveModeContext();
		const presentation = presentTeamHub(ctx, { teamRoot, teamId: "acme", teamName: "Acme", dbPath });
		await presentation.ready;

		expect(presentation.model.snapshot?.dbAvailable).toBe(true);
		expect(presentation.model.snapshot?.teamName).toBe("Acme");
		expect(presentation.model.snapshot?.rooms.map(room => room.name)).toEqual(["core"]);
		expect(presentation.model.selectedRoom?.room.name).toBe("core");
		presentation.handle.close();
	});

	test("resolves the Team entry and mounts its Hub", async () => {
		const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-team-hub-entry-"));
		scratchDirs.push(scratch);
		const teamRoot = path.join(scratch, "acme");
		const dbPath = path.join(scratch, "team.db");
		await initTeam({ name: "Acme", root: teamRoot, dbPath });
		await addPm({ pm: "core", displayName: "Core", teamRoot, dbPath });
		await createRoom({ teamRoot, dbPath, name: "core", pm: "core" });

		const previousDb = process.env.ZETA_TEAM_DB;
		process.env.ZETA_TEAM_DB = dbPath;
		const ctx = createInteractiveModeContext();
		try {
			const presentation = await presentTeamHubFromCwd(ctx, teamRoot);
			if (!presentation) throw new Error("expected a Team Hub presentation");
			await presentation.ready;
			expect(presentation.model.snapshot?.teamName).toBe("Acme");
			expect(presentation.model.snapshot?.rooms.map(room => room.name)).toEqual(["core"]);
			presentation.handle.close();
		} finally {
			if (previousDb === undefined) delete process.env.ZETA_TEAM_DB;
			else process.env.ZETA_TEAM_DB = previousDb;
		}
	});
});

describe("Team Hub open, close and focus", () => {
	test("Escape closes the Hub and restores the focus it took", async () => {
		const ctx = createInteractiveModeContext();
		const before = ctx.shell.focused();
		const presentation = presentTeamHub(ctx, { source: createFakeSource().source });
		await presentation.ready;

		const focused = ctx.shell.focused();
		expect(focused).not.toBe(before);
		expect(presentation.model.selectedId).toBe("room:core");
		expect(pressOverlayKey(ctx, "escape")).toBe(true);
		expect(ctx.shell.overlays.open()).toBe(false);
		expect(ctx.shell.focused()).toBe(before);
	});

	test("a repeat open raises the live Hub instead of stacking another", async () => {
		const ctx = createInteractiveModeContext();
		const fake = createFakeSource();
		const first = presentTeamHub(ctx, { source: fake.source });
		await first.ready;
		const second = presentTeamHub(ctx, { source: fake.source });
		expect(second).toBe(first);
		expect(ctx.shell.overlays.top()).toBe(first.handle);
		first.handle.close();
		expect(ctx.shell.overlays.open()).toBe(false);
	});
});

describe("Team Hub rooms, filter and fields", () => {
	test("g opens the shared room and loads its events", async () => {
		const ctx = createInteractiveModeContext();
		const fake = createFakeSource();
		const presentation = presentTeamHub(ctx, { source: fake.source });
		await presentation.ready;

		expect(teamHubKey(presentation.model, keyEvent("g"))).toBe(true);
		await presentation.model.ready;
		expect(presentation.model.selectedId).toBe("room:coordination");
		expect(presentation.model.selectedRoom?.room.name).toBe("coordination");
		expect(fake.loads.at(-1)?.room).toBe("coordination");
	});

	test("the filter hides section labels and matches real roster rows", async () => {
		const fake = createFakeSource();
		const ctx = createInteractiveModeContext();
		const presentation = presentTeamHub(ctx, { source: fake.source });
		await presentation.ready;

		expect(teamHubKey(presentation.model, keyEvent("/"))).toBe(true);
		expect(presentation.model.filterEditing).toBe(true);
		presentation.model.editFilter({ from: 0, to: 0, text: "alice", cursor: 5, len: 0 });
		expect(presentation.model.filter).toBe("alice");
		expect(presentation.model.entries.every(entry => entry.kind !== "label")).toBe(true);
		expect(presentation.model.entries.some(entry => entry.id === "engineer:eng-alice")).toBe(true);
		expect(teamHubKey(presentation.model, keyEvent("escape"))).toBe(true);
		expect(presentation.model.filterEditing).toBe(false);
		expect(presentation.model.filter).toBe("");
	});

	test("a post uses the selected room member and the source's sequence", async () => {
		const fake = createFakeSource();
		const ctx = createInteractiveModeContext();
		const presentation = presentTeamHub(ctx, { source: fake.source });
		await presentation.ready;

		expect(teamHubKey(presentation.model, keyEvent("s"))).toBe(true);
		const composer = presentation.model.composer;
		expect(composer?.room).toBe("core");
		presentation.model.editComposer({ from: 0, to: 0, text: "hello hub", cursor: 9, len: 0 });
		expect(await presentation.model.submitComposer(presentation.model.composer?.draft ?? "")).toBe(true);
		expect(fake.posts).toEqual([{ room: "core", body: "hello hub", sender: "pm-core" }]);
		expect(presentation.model.composer).toBeUndefined();
		expect(fake.loads.at(-1)?.room).toBe("core");
	});
});

describe("Team Hub task actions and source failures", () => {
	test("c claims the selected task as its PM's first engineer", async () => {
		const called = Promise.withResolvers<void>();
		const fake = createFakeSource({ onTaskAction: () => called.resolve() });
		const ctx = createInteractiveModeContext();
		const presentation = presentTeamHub(ctx, { source: fake.source });
		await presentation.ready;
		await presentation.model.select("task:T-101");
		expect(presentation.model.detailTask?.taskKey).toBe("T-101");

		expect(teamHubKey(presentation.model, keyEvent("c"))).toBe(true);
		await called.promise;
		expect(fake.actions).toEqual([
			{ task: "T-101", action: "claim", agent: "eng-alice", pm: "pm-core" },
		]);
		await presentation.model.runTaskAction("renew");
		expect(presentation.model.notice).toBe("renew T-101");
	});

	test("offers every task action the source supports", async () => {
		const fake = createFakeSource();
		const ctx = createInteractiveModeContext();
		const presentation = presentTeamHub(ctx, { source: fake.source });
		await presentation.ready;
		await presentation.model.select("task:T-101");

		const actions: TeamHubTaskAction[] = ["claim", "renew", "release", "submit", "complete", "reject", "cancel"];
		for (const action of actions) expect(await presentation.model.runTaskAction(action)).toBe(true);
		expect(fake.actions.map(entry => entry.action)).toEqual(actions);
		expect(fake.actions.every(entry => entry.agent === "eng-alice" && entry.pm === "pm-core")).toBe(true);
	});

	test("source warnings and post errors stay visible", async () => {
		const fake = createFakeSource({ warning: "marker without a database row", postError: "database is locked" });
		const ctx = createInteractiveModeContext();
		const presentation = presentTeamHub(ctx, { source: fake.source });
		await presentation.ready;

		expect(presentation.model.warning).toBe("marker without a database row");
		presentation.model.openComposer();
		presentation.model.editComposer({ from: 0, to: 0, text: "blocked", cursor: 7, len: 0 });
		expect(await presentation.model.submitComposer(presentation.model.composer?.draft ?? "")).toBe(false);
		expect(presentation.model.notice).toBe("database is locked");
	});
});

describe("Team Hub screen smoke", () => {
	test("paints as a fullscreen terminal page and Escape returns to the session", async () => {
		const term = createModeTerminal({ columns: 100, rows: 30 });
		await term.start();
		let presentation: TeamHubPresentation | undefined;
		try {
			presentation = presentTeamHub({ shell: term.frame.shell }, { source: createFakeSource().source });
			await presentation.ready;
			await term.waitFor(screen => screen.some(row => row.includes("Team Hub")));
			expect(term.screen().join("\n")).toContain("#core");
			expect(term.screen().join("\n")).toContain("kickoff");
			term.press("s");
			await term.waitFor(screen => screen.join("\n").includes("to #core"));
			term.type("hello hub");
			await term.waitFor(screen => screen.join("\n").includes("hello hub"));
			term.press("enter");
			await term.waitFor(screen => screen.join("\n").includes("Posted #9 to #core"));
			term.press("escape");
			await term.waitFor(screen => !screen.some(row => row.includes("Team Hub")));
			expect(term.frame.shell.overlays.open()).toBe(false);
		} finally {
			presentation?.handle.close();
			await term.frame.shell.stop();
			term.dispose();
		}
	});

	test("mounts as a native screen with the room list and team name", async () => {
		await using ui = await nativeShell();
		const presentation = presentTeamHub({ shell: ui.shell }, { source: createFakeSource().source });
		await presentation.ready;

		const page = ui.surface("screen");
		expect(page?.mode).toBe("screen");
		const list = ui.node("list", "entries");
		expect(list.k).toBe("list");
		expect(ui.children(list).length).toBeGreaterThan(0);
		expect(JSON.stringify(ui.tree(ui.surface("screen")!.id))).toContain("Acme");
		presentation.handle.close();
		expect(ui.surface("screen")).toBeUndefined();
	});
});
