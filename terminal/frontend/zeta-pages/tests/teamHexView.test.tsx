import { afterEach, describe, expect, test } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { TeamGraphReadModel } from "@linxiraos/pages-contract";
import { setLocale } from "../../i18n/index";
import { TeamHexView, TeamPage } from "../TeamPage";
import { buildTeamHexLayout, deriveTeamMessageArcs } from "../teamHex";

const base = {
  clusterId: "team:a",
  createdAt: "2026-12-20T10:00:00Z",
  lastActivityAt: "2026-12-20T10:00:00Z",
};

const graph: TeamGraphReadModel = {
  generatedAt: base.createdAt,
  gaps: [],
  clusters: [{ clusterId: "team:a", kind: "team", teamId: "a", label: "Owner", memberCount: 4 }],
  nodes: [
    { ...base, nodeId: "owner", kind: "agent", agentId: "owner" as never, displayName: "Owner", role: "owner", status: "idle", executionMode: "team", lifetime: "persistent" },
    { ...base, nodeId: "worker-a", parentNodeId: "owner", kind: "subagent", agentId: "worker-a" as never, displayName: "Worker A", role: "worker", worker: { generation: 1 }, status: "parked", executionMode: "vibe", lifetime: "persistent" },
    { ...base, nodeId: "worker-b", parentNodeId: "owner", kind: "subagent", agentId: "worker-b" as never, displayName: "Worker B", role: "worker", worker: { generation: 1 }, status: "running", executionMode: "vibe", lifetime: "ephemeral" },
    {
      ...base,
      nodeId: "room",
      kind: "db-room",
      displayName: "#Team",
      roomKind: "team",
      memberCount: 3,
      lastSeq: 1,
      events: [
        { seq: 1, sentAt: base.createdAt, senderId: "owner", senderName: "Owner", body: "TOP SECRET BODY", targets: ["worker-a"] },
      ],
    },
  ],
  edges: [
    { edgeId: "spawn", kind: "spawn", from: "owner", to: "worker-a" },
    { edgeId: "room", kind: "room", from: "owner", to: "room" },
  ],
};

afterEach(() => setLocale("en"));

describe("Team hex view rendering semantics", () => {
  test("renders focusable read-only node buttons, arcs without bodies, and a keyboard list", () => {
    setLocale("en");
    const layout = buildTeamHexLayout(graph);
    const arcs = deriveTeamMessageArcs(graph, layout);
    const markup = renderToStaticMarkup(
      <TeamHexView
        graph={graph}
        layout={layout}
        arcs={arcs}
        showArcs
        selected="worker-a"
        onSelect={() => undefined}
      />,
    );
    expect(markup).toContain("<svg");
    expect(markup).toContain('role="group"');
    expect(markup).toContain('role="button"');
    expect(markup).toContain('tabindex="0"');
    expect(markup).toContain('aria-pressed="true"');
    expect(markup).toContain("Owner → Worker A");
    expect(markup).toContain("Keyboard list");
    expect(markup).not.toContain("TOP SECRET BODY");
    expect(markup).not.toMatch(/revive|steer|delete/i);
  });

  test("marks a teacher first-level worker in the graph accessibility label and keyboard list", () => {
    setLocale("en");
    const teacherGraph: TeamGraphReadModel = {
      ...graph,
      nodes: [
        ...graph.nodes,
        {
          ...base,
          nodeId: "teacher",
          parentNodeId: "owner",
          kind: "subagent",
          agentId: "teacher-1" as never,
          displayName: "Prof",
          role: "worker",
          worker: {
            role: "teacher",
            personaId: "teacher",
            lifecycle: "resident",
            model: "strong-model",
            thinking: "high",
          },
          status: "running",
          executionMode: "vibe",
          lifetime: "persistent",
        },
      ],
    };
    const layout = buildTeamHexLayout(teacherGraph);
    const markup = renderToStaticMarkup(
      <TeamHexView
        graph={teacherGraph}
        layout={layout}
        arcs={deriveTeamMessageArcs(teacherGraph, layout)}
        showArcs={false}
        selected={undefined}
        onSelect={() => undefined}
      />,
    );
    expect(markup).toContain("VIBE WORKER · Teacher");
    expect(markup).toContain("Prof · VIBE WORKER · Teacher · Running");
  });

  test("TeamPage defaults to the lanes view and exposes the Lanes | Hex toggle", () => {
    setLocale("en");
    const markup = renderToStaticMarkup(<TeamPage client={{} as never} />);
    expect(markup).toContain("Lanes");
    expect(markup).toContain("Hex");
    expect(markup).toMatch(/aria-pressed="true"[^>]*>Lanes/);
    expect(markup).toMatch(/aria-pressed="false"[^>]*>Hex/);
  });
});
