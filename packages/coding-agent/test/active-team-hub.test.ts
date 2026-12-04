import { describe, expect, test } from "bun:test";
import { signal, type UiNode } from "@linxiraos/pi-tui";
import { rolePainterRegistrations } from "@linxiraos/pi-tui/term/paint";
import { activeTeamWorkspaceView, presentActiveTeamWorkspace } from "../src/modes/controllers/active-team-workspace";
import { M } from "../src/i18n";
// Register the legacy `col|zeta.team.workspace` painter: the active panel must not blank under it.
import "../src/ui/styles/panels/team-workspace";
import { mountOverlay } from "./helpers/overlay-terminal";
import { createInteractiveModeContext } from "./helpers/interactive-mode-context";
import {
	ActiveTeamHubModel,
	activeTeamEntries,
	type ActiveTeamHubSnapshot,
	type ActiveTeamHubSource,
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

function findNode(root: UiNode, match: (node: UiNode) => boolean): UiNode | undefined {
	if (match(root)) return root;
	for (const child of root.children()) {
		const hit = findNode(child, match);
		if (hit) return hit;
	}
	return undefined;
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

	test("renders through the real TSP wrapper with the legacy painter, edits, and submits", async () => {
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
			expect(rolePainterRegistrations().get("col|zeta.team.workspace")).toBeGreaterThan(0);
			term.render();
			const screen = term.screen().join("\n");
			// The legacy `col|zeta.team.workspace` painter is registered; rows must not blank.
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
});
