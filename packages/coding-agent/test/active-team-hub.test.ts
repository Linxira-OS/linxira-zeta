import { describe, expect, test } from "bun:test";
import { signal } from "@linxiraos/pi-tui";
import { presentActiveTeamWorkspace } from "../src/modes/controllers/active-team-workspace";
import { ActiveTeamWorkspacePanel } from "../src/ui/overlays/panels/active-team-workspace-panel";
import { mountOverlay } from "./helpers/overlay-terminal";
import { createInteractiveModeContext } from "./helpers/interactive-mode-context";
import {
	ActiveTeamHubModel,
	activeTeamEntries,
	type ActiveTeamHubSnapshot,
	type ActiveTeamHubSource,
} from "@linxiraos/zeta/modes/view-model/overlays/active-team-hub";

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

function source(): ActiveTeamHubSource & { posted: Array<{ body: string; room: "team" | "mains" }> } {
	const posted: Array<{ body: string; room: "team" | "mains" }> = [];
	return {
		posted,
		load: async () => snapshot(),
		post: async (body, room) => {
			posted.push({ body, room });
			return { seq: 2 };
		},
	};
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

	test("section labels are not selectable and filtering keeps rooms", () => {
		const entries = activeTeamEntries(snapshot(), "worker");
		expect(entries.some(entry => entry.kind === "room")).toBe(true);
		expect(entries.map(entry => entry.id)).toContain("agent:Worker");
		expect(entries.map(entry => entry.id)).not.toContain("agent:Main");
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

	test("draws the three-column workspace and opens the room composer", async () => {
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
				ActiveTeamWorkspacePanel({
					model,
					rev,
					onClose: () => {
						closed++;
					},
				}),
			{ columns: 120, rows: 40, focusKind: "col" },
		);
		term.render();
		const screen = term.screen().join("\n");
		expect(screen).toContain("Linxira");
		expect(screen).toContain("#team");
		expect(screen).toContain("Worker");
		expect(screen).toContain("INSPECTOR");

		term.press("s");
		term.render();
		expect(term.screen().join("\n")).toContain("Write a message");
		term.type("x");
		term.render();
		expect(term.screen().join("\n")).toContain("x");
		term.press("escape");
		term.press("escape");
		expect(closed).toBe(1);
		term.dispose();
		model.dispose();
	});
});
