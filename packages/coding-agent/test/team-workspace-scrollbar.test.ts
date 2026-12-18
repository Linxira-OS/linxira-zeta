import { describe, expect, test } from "bun:test";
import { signal, type UiNode } from "@linxiraos/pi-tui";
import type { MouseEvent } from "@linxiraos/pi-tui/driver/contract";
import type { TestTerminal } from "@linxiraos/pi-tui/testing/terminal";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";
import { activeTeamWorkspaceView } from "../src/modes/controllers/active-team-workspace";
import {
	ActiveTeamHubModel,
	type ActiveTeamHubSnapshot,
	type ActiveTeamHubSource,
} from "../src/modes/view-model/overlays/active-team-hub";
import {
	TEAM_AGENT_PALETTE,
	TEAM_AGENT_WORKER_COLOR_TOKENS,
	teamAgentColorToken,
} from "../src/modes/view-model/overlays/team-agent-colors";
import { verticalScrollbarRows } from "../src/ui/components/vertical-scrollbar";
import { mountOverlay } from "./helpers/overlay-terminal";

const now = new Date("2026-12-04T09:30:00Z").toISOString();

function findAll(root: UiNode, match: (node: UiNode) => boolean): UiNode[] {
	const found = match(root) ? [root] : [];
	for (const child of root.children()) found.push(...findAll(child, match));
	return found;
}

function propsOf(node: UiNode | undefined): Record<string, unknown> {
	return (node?.props() ?? {}) as Record<string, unknown>;
}

function layerRoot(term: { surface: { layer(): readonly UiNode[] } }): UiNode {
	const root = term.surface.layer()[0];
	if (!root) throw new Error("empty layer");
	return root;
}

function crowdedSnapshot(): ActiveTeamHubSnapshot {
	return {
		teamKey: "team",
		label: "Linxira",
		ownerId: "Main",
		agents: [
			{ id: "Main", label: "Main", kind: "main", status: "running", canObserve: true },
			{ id: "WorkerA", label: "WorkerA", kind: "worker", parentId: "Main", status: "running", canObserve: true },
			{ id: "WorkerB", label: "WorkerB", kind: "worker", parentId: "Main", status: "running", canObserve: true },
		],
		rooms: [
			{
				id: "team",
				room: "team",
				name: "team",
				members: [
					{ agentId: "Main", label: "Main" },
					{ agentId: "WorkerA", label: "WorkerA" },
					{ agentId: "WorkerB", label: "WorkerB" },
				],
				events: Array.from({ length: 8 }, (_, index) => ({
					seq: index + 1,
					sentAt: now,
					senderId: index % 2 === 0 ? "Main" : "WorkerA",
					senderName: index % 2 === 0 ? "Main" : "WorkerA",
					body: `event ${index + 1}`,
				})),
				lastSeq: 8,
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

function source(snapshot: ActiveTeamHubSnapshot): ActiveTeamHubSource {
	return { load: async () => snapshot, post: async () => ({ seq: 1 }) };
}

async function mountCrowded(): Promise<{ term: TestTerminal; model: ActiveTeamHubModel }> {
	const rev = signal(0);
	const model = new ActiveTeamHubModel({
		source: source(crowdedSnapshot()),
		refreshMs: 1_000_000,
		requestRender: () => rev.set(rev() + 1),
	});
	await model.ready;
	const term = mountOverlay(
		() =>
			activeTeamWorkspaceView({
				model,
				rev,
				size: () => ({ columns: 120, rows: 16 }),
				onClose: () => {},
			}),
		{ columns: 120, rows: 16, focusKind: "col" },
	);
	return { term, model };
}

function wheel(button: MouseEvent["button"]): MouseEvent {
	return { row: 0, col: 0, button, action: "press", mods: [] };
}

describe("Team agent color tokens", () => {
	test("main and user have fixed tokens and worker colors are stable", () => {
		expect(teamAgentColorToken("Main", "Main")).toBe("main");
		expect(teamAgentColorToken("user", "Main")).toBe("user");
		const tokens = new Set<string>();
		for (const id of ["WorkerA", "WorkerB", "WorkerC", "WorkerD", "WorkerE", "WorkerF", "WorkerG", "WorkerH"]) {
			const token = teamAgentColorToken(id, "Main");
			expect(token).toBe(teamAgentColorToken(id, "Main"));
			expect(TEAM_AGENT_WORKER_COLOR_TOKENS).toContain(token as never);
			tokens.add(token);
		}
		expect(tokens.size).toBeGreaterThan(1);
		for (const token of TEAM_AGENT_WORKER_COLOR_TOKENS) {
			expect(TEAM_AGENT_PALETTE[token].light).not.toBe(TEAM_AGENT_PALETTE[token].dark);
		}
	});
});

describe("Team workspace internal scrollbars", () => {
	test("verticalScrollbarRows moves the thumb with the offset", () => {
		const theme = loadThemeSync("dark");
		const top = verticalScrollbarRows(theme, 20, 5, 0, 6);
		const bottom = verticalScrollbarRows(theme, 20, 5, 15, 6);
		expect(top).toHaveLength(6);
		expect(bottom).toHaveLength(6);
		expect(top[0]).not.toBe(top[5]);
		expect(top[0]).not.toBe(bottom[0]);
		expect(top[5]).not.toBe(bottom[5]);
		expect(bottom[5]).not.toBe(bottom[0]);
	});

	test("room history scrolls with the internal scrollbar wheel and stays clamped", async () => {
		const { term, model } = await mountCrowded();
		try {
			term.render();
			const bars = findAll(
				layerRoot(term),
				node => node.kind === "canvas" && propsOf(node).role === "zeta.team.workspace.timeline-scrollbar",
			);
			expect(bars).toHaveLength(1);
			const onMouse = propsOf(bars[0]).onMouse as (event: MouseEvent) => boolean;
			expect(onMouse(wheel("wheel-up"))).toBe(true);
			expect(model.scroll).toBe(3);
			term.render();
			let screen = term.screen().join("\n");
			expect(screen).toContain("event 5");
			expect(screen).not.toContain("event 8");
			expect(onMouse(wheel("wheel-down"))).toBe(true);
			expect(model.scroll).toBe(0);
			for (let i = 0; i < 10; i++) onMouse(wheel("wheel-up"));
			expect(model.scroll).toBe(7);
			term.render();
			screen = term.screen().join("\n");
			expect(screen).toContain("event 1");
			// Keyboard body scroll also clamps against the same bounds.
			model.togglePane();
			model.moveSelection(1);
			expect(model.scroll).toBe(6);
			model.scrollBy(100);
			expect(model.scroll).toBe(7);
		} finally {
			term.dispose();
			model.dispose();
		}
	});

	test("overflowing roster list renders a scrollbar and wheel moves the selection", async () => {
		const { term, model } = await mountCrowded();
		try {
			term.render();
			const bars = findAll(
				layerRoot(term),
				node => node.kind === "canvas" && propsOf(node).role === "zeta.team.workspace.list-scrollbar",
			);
			expect(bars).toHaveLength(1);
			const onMouse = propsOf(bars[0]).onMouse as (event: MouseEvent) => boolean;
			const before = model.selectedId;
			expect(onMouse(wheel("wheel-down"))).toBe(true);
			expect(model.selectedId).not.toBe(before);
			term.render();
			const list = findAll(layerRoot(term), node => node.kind === "list")[0];
			expect(list.children().map(child => child.key())).toContain(model.selectedId);
		} finally {
			term.dispose();
			model.dispose();
		}
	});
});
