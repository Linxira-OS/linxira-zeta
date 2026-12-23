import { afterEach, describe, expect, test } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { setLocale } from "../../i18n/index";
import { TeamHexView, TeamPage } from "../TeamPage";
import { buildTeamHexLayout, deriveTeamMessageArcs } from "../teamHex";
import { buildTeamDemoGraph, simulateDemoControl, teamDemoRequested } from "../teamDemo";

afterEach(() => setLocale("en"));

describe("Team Agent Hive demo fixture", () => {
	test("activates only for ?demo=1", () => {
		expect(teamDemoRequested("?demo=1")).toBe(true);
		expect(teamDemoRequested("?x=1&demo=1")).toBe(true);
		expect(teamDemoRequested("")).toBe(false);
		expect(teamDemoRequested("?demo=0")).toBe(false);
	});

	test("builds a complete local graph that lays out as hex without truncation", () => {
		const graph = buildTeamDemoGraph();
		expect(graph.nodes).toHaveLength(7);
		expect(graph.nodes.some(node => node.kind === "agent" && node.role === "owner")).toBe(true);
		expect(
			graph.nodes.some(node => node.kind === "subagent" && node.parentNodeId === "worker-builder"),
		).toBe(true);
		expect(graph.nodes.filter(node => node.kind === "db-room").map(node => node.displayName)).toEqual([
			"#team-hive",
			"#mains",
		]);
		expect(graph.clusters[0]?.memberCount).toBe(graph.nodes.length);

		const layout = buildTeamHexLayout(graph);
		expect(layout.truncated).toBe(false);
		expect(layout.nodes).toHaveLength(graph.nodes.length);
		const arcs = deriveTeamMessageArcs(graph, layout);
		expect(arcs.length).toBeGreaterThan(0);

		setLocale("en");
		const markup = renderToStaticMarkup(
			<TeamHexView
				graph={graph}
				layout={layout}
				arcs={arcs}
				showArcs
				selected="agent-main"
				onSelect={() => undefined}
			/>,
		);
		expect(markup).toContain("Main · 总控");
		expect(markup).toContain("Researcher");
		expect(markup).not.toContain("示例 #1");
	});

	test("simulated controls mutate only the local graph and keep spawn ids unique", () => {
		const graph = buildTeamDemoGraph();
		const now = "2026-12-20T13:00:00.000Z";

		const paused = simulateDemoControl(graph, "worker-researcher", "pause", now);
		expect(paused.nodes.find(node => node.nodeId === "worker-researcher")).toMatchObject({
			status: "parked",
			activity: expect.stringContaining("已暂停"),
		});
		expect(graph.nodes.find(node => node.nodeId === "worker-researcher")).toMatchObject({
			status: "running",
		});
		expect(simulateDemoControl(paused, "worker-researcher", "resume", now)).toMatchObject({
			nodes: expect.arrayContaining([
				expect.objectContaining({ nodeId: "worker-researcher", status: "running" }),
			]),
		});
		expect(simulateDemoControl(paused, "worker-researcher", "stop", now)).toMatchObject({
			nodes: expect.arrayContaining([
				expect.objectContaining({ nodeId: "worker-researcher", status: "aborted" }),
			]),
		});

		const messaged = simulateDemoControl(graph, "worker-builder", "message", now);
		const teamRoom = messaged.nodes.find(node => node.nodeId === "room-team");
		expect(teamRoom?.kind).toBe("db-room");
		if (teamRoom?.kind === "db-room") {
			expect(teamRoom.lastSeq).toBe(5);
			expect(teamRoom.events).toHaveLength(5);
			expect(teamRoom.events?.at(-1)).toMatchObject({
				seq: 5,
				senderId: "main",
				targets: ["builder"],
				body: expect.stringContaining("Builder"),
			});
		}
		expect(messaged.nodes.find(node => node.nodeId === "worker-builder")).toMatchObject({
			activity: expect.stringContaining("收到示例消息"),
		});

		const spawned = simulateDemoControl(graph, "worker-builder", "spawn", now);
		expect(spawned.nodes).toHaveLength(graph.nodes.length + 1);
		expect(spawned.edges).toHaveLength(graph.edges.length + 1);
		expect(spawned.nodes.at(-1)).toMatchObject({
			nodeId: "demo-worker-1",
			kind: "subagent",
			parentNodeId: "worker-builder",
			lifetime: "ephemeral",
		});
		expect(spawned.clusters[0]?.memberCount).toBe(graph.clusters[0]!.memberCount + 1);
		expect(simulateDemoControl(spawned, "worker-builder", "spawn", now).nodes.at(-1)).toMatchObject({
			nodeId: "demo-worker-2",
		});
		expect(simulateDemoControl(graph, "missing", "pause", now)).toBe(graph);
	});

	test("TeamPage exposes the demo toggle alongside the default lanes view", () => {
		setLocale("en");
		const markup = renderToStaticMarkup(<TeamPage client={{} as never} />);
		expect(markup).toContain("Demo data");
		expect(markup).toMatch(/aria-pressed="true"[^>]*>Lanes/);
	});
});
