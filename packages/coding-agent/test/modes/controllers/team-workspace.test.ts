/**
 * Team workspace contracts:
 *
 * 1. The production source projects the Team database into the workspace snapshot.
 * 2. The overlay opens on a shell, loads its source, and Escape closes it and
 *    gives focus back to whatever held it before.
 * 3. InteractiveMode exposes the host hooks `/team` and `/team on|off` call, and
 *    the mode toggle enters/exits the session's Team mode.
 */
import { afterEach, beforeAll, describe, expect, test, vi } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { bubbleKey, pathTo } from "@linxiraos/pi-tui/dispatch";
import { InteractiveMode } from "@linxiraos/zeta/modes/interactive-mode";
import type { TeamWorkspaceSnapshot, TeamWorkspaceSource } from "@linxiraos/zeta/modes/view-model/overlays/team-workspace";
import { addPm, initTeam } from "@linxiraos/zeta/team/service";
import { createRoom } from "@linxiraos/zeta/team/rooms";
import { writeTeamPersona } from "@linxiraos/zeta/team/personas";
import { createTeamWorkspaceSource } from "@linxiraos/zeta/vibe/team-workspace-data";
import {
	presentTeamWorkspace,
	type TeamWorkspacePresentation,
} from "../../../src/modes/controllers/team-workspace";
import { initTheme } from "../../../src/ui/theme/service";
import { createInteractiveModeContext } from "../../helpers/interactive-mode-context";
import { keyEvent } from "../../helpers/input-harness";
import { createModeTerminal } from "../../helpers/mode-terminal";

const scratchDirs: string[] = [];

beforeAll(() => {
	initTheme();
});

afterEach(() => {
	for (const dir of scratchDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
	vi.restoreAllMocks();
});

const SNAPSHOT: TeamWorkspaceSnapshot = {
	teams: [{ id: "acme", name: "Acme", rootPath: "/tmp/acme" }],
	activeTeamId: "acme",
	team: { id: "acme", name: "Acme", rootPath: "/tmp/acme" },
	personas: [{ id: "reviewer", name: "Reviewer", role: "code-review", revision: 1 }],
	pms: [{ id: "pm-core", name: "core", role: "PM" }],
	engineers: [{ id: "eng-alice", name: "alice", role: "engineer", detail: "PM core · normal" }],
	rooms: [{ id: "room-core", name: "core", kind: "pm", memberCount: 2, lastSeq: 7 }],
	plans: [],
	taskCount: 3,
	memoryKeys: ["release-notes"],
};

describe("Team workspace source", () => {
	test("projects every registered Team and its contacts", async () => {
		const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "zeta-team-workspace-"));
		scratchDirs.push(scratch);
		const root = path.join(scratch, "acme");
		const dbPath = path.join(scratch, "team.db");
		await initTeam({ name: "Acme", root, dbPath });
		await addPm({ pm: "core", teamRoot: root, dbPath });
		await createRoom({ name: "core", pm: "core", teamRoot: root, dbPath });
		await writeTeamPersona(root, {
			schemaVersion: 1,
			id: "reviewer",
			revision: 1,
			name: "Reviewer",
			role: "code-review",
			permissions: {},
			memoryScope: "team",
		});

		const source = createTeamWorkspaceSource({ dbPath });
		const snapshot = await source.load();

		expect(snapshot.teams.map(team => team.name)).toEqual(["Acme"]);
		expect(snapshot.team?.id).toBe("acme");
		expect(snapshot.personas.map(persona => persona.id)).toEqual(["reviewer"]);
		expect(snapshot.pms.map(pm => pm.name)).toEqual(["core"]);
		expect(snapshot.rooms.map(room => room.name)).toEqual(["core"]);
		expect(snapshot).toMatchObject({
			plans: [],
			taskCount: 0,
			memoryKeys: [],
		});
	});
});

describe("Team workspace overlay", () => {
	test("opens, loads the source, and Escape closes it back onto the previous focus", async () => {
		const ctx = createInteractiveModeContext();
		const before = ctx.shell.focused();
		const source: TeamWorkspaceSource = { load: async () => SNAPSHOT };
		const presentation = presentTeamWorkspace(ctx, { source });
		await presentation.ready;

		expect(presentation.model.snapshot).toEqual(SNAPSHOT);
		expect(presentation.model.selectedId).toBe("team:acme");
		expect(ctx.shell.overlays.open()).toBe(true);
		const overlay = ctx.shell.overlays.top();
		const focused = ctx.shell.focused();
		if (!overlay || !focused) throw new Error("expected a focused workspace overlay");

		expect(bubbleKey(pathTo([overlay.node], focused), keyEvent("escape"))).toBe(true);
		expect(ctx.shell.overlays.open()).toBe(false);
		expect(ctx.shell.focused()).toBe(before);
	});

	test("paints as a fullscreen terminal page and Escape returns to the transcript", async () => {
		const term = createModeTerminal({ columns: 100, rows: 30 });
		await term.start();
		let presentation: TeamWorkspacePresentation | undefined;
		try {
			presentation = presentTeamWorkspace(
				{ shell: term.frame.shell },
				{ source: { load: async () => SNAPSHOT } },
			);
			await presentation.ready;
			await term.waitFor(screen => screen.some(row => row.includes("Acme")));
			expect(term.screen().join("\n")).toContain("Team");
			term.press("escape");
			await term.waitFor(screen => !screen.some(row => row.includes("Acme")));
			expect(term.frame.shell.overlays.open()).toBe(false);
		} finally {
			presentation?.handle.close();
			await term.frame.shell.stop();
			term.dispose();
		}
	});

	test("a repeat open raises the live workspace instead of stacking another", async () => {
		const ctx = createInteractiveModeContext();
		const source: TeamWorkspaceSource = { load: async () => SNAPSHOT };
		const first = presentTeamWorkspace(ctx, { source });
		await first.ready;
		const second = presentTeamWorkspace(ctx, { source });
		expect(second).toBe(first);
		expect(ctx.shell.overlays.open()).toBe(true);
		first.handle.close();
		expect(ctx.shell.overlays.open()).toBe(false);
	});
});

describe("InteractiveMode Team host hooks", () => {
	test("exposes the workspace and hub methods and toggles Team mode", async () => {
		let enabled = false;
		const enterTeamMode = vi.fn(async () => {
			enabled = true;
		});
		const exitTeamMode = vi.fn(async () => {
			enabled = false;
		});
		const host = Object.assign(Object.create(InteractiveMode.prototype), {
			session: {
				getTeamModeState: () => (enabled ? { enabled: true } : undefined),
				enterTeamMode,
				exitTeamMode,
			},
			showStatus: vi.fn(),
			showError: vi.fn(),
			lastAssistantUsage: undefined,
		}) as InteractiveMode;

		expect(typeof host.showTeamWorkspace).toBe("function");
		expect(typeof host.showTeamHub).toBe("function");
		// No argument toggles from the session's current state.
		expect(await host.handleTeamModeCommand()).toBe(true);
		expect(enterTeamMode).toHaveBeenCalledTimes(1);
		expect(await host.handleTeamModeCommand()).toBe(true);
		expect(exitTeamMode).toHaveBeenCalledTimes(1);
		// Explicit values enter and exit as asked.
		expect(await host.handleTeamModeCommand(true)).toBe(true);
		expect(enterTeamMode).toHaveBeenCalledTimes(2);
		expect(await host.handleTeamModeCommand(false)).toBe(true);
		expect(exitTeamMode).toHaveBeenCalledTimes(2);

		enterTeamMode.mockRejectedValueOnce(new Error("exit Vibe mode first"));
		expect(await host.handleTeamModeCommand(true)).toBe(false);
		expect(host.showError).toHaveBeenCalledWith(expect.stringContaining("exit Vibe mode first"));
	});
});
