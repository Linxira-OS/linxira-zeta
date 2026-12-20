import { describe, expect, test } from "vitest";
import {
	buildAgentControlGraph,
	buildAgentGraphExample,
	layoutAgentControlGraph,
	MAX_AGENT_GRAPH_EDGES,
	MAX_AGENT_GRAPH_NODES,
} from "../modelsAgentGraph";
import type { ModelControlTarget, ModelsControlSnapshot } from "../modelsControl";

function target(
	overrides: Partial<ModelControlTarget> & Pick<ModelControlTarget, "target" | "kind">,
): ModelControlTarget {
	return {
		role: "task",
		selector: "@task",
		source: "default",
		fallback: [],
		duplicates: [],
		...overrides,
	};
}

const snapshot: ModelsControlSnapshot = {
	schema: "models-control/1",
	readOnly: true,
	providers: [],
	roles: [],
	fallbackScopes: [],
	legacyRetry: [],
	agents: [
		target({
			target: "researcher",
			kind: "agent",
			role: "slow",
			selector: "openai-codex/gpt-5.6-sol",
			source: "agent",
			resolved: {
				provider: "openai-codex",
				id: "gpt-5.6-sol",
				name: "GPT-5.6 Sol",
				kind: "chat",
				catalogKind: "chat",
			},
			fallback: ["acme/fallback"],
		}),
	],
	teamTargets: [
		target({ target: "worker", kind: "team" }),
		target({
			target: "reviewer",
			kind: "team",
			role: "slow",
			selector: "@slow",
			source: "default",
			resolved: {
				provider: "openai-codex",
				id: "gpt-5.6-sol",
				name: "GPT-5.6 Sol",
				kind: "chat",
				catalogKind: "chat",
			},
		}),
	],
	vibeTargets: [
		target({
			target: "worker",
			kind: "team",
			role: "task",
			selector: "@task",
			source: "default",
		}),
	],
	scenarios: [
		{
			name: "local-review",
			boundary: "local",
			failClosed: true,
			allowedAgents: ["reviewer", "researcher"],
			appliesToAll: false,
			targets: [],
		},
	],
	kinds: [],
	catalogKinds: [],
	totals: {
		providers: 0,
		models: 0,
		roles: 0,
		agents: 1,
		targets: 3,
		fallbackChains: 0,
		scenarios: 1,
	},
};

describe("agent control graph", () => {
	test("projects agent, team, vibe, role, model, fallback and scenario layers", () => {
		const graph = buildAgentControlGraph(snapshot);
		const byId = new Map(graph.nodes.map(node => [node.id, node]));
		expect(byId.get("agent:researcher")).toMatchObject({ kind: "agent", source: "agent", role: "slow" });
		expect(byId.get("team:worker")).toMatchObject({ kind: "team", source: "default" });
		expect(byId.get("team:reviewer")).toMatchObject({ kind: "team", role: "slow" });
		expect(byId.get("vibe:worker")).toMatchObject({ kind: "vibe" });
		expect(byId.get("role:slow")).toMatchObject({ kind: "role" });
		expect(byId.get("role:task")).toMatchObject({ kind: "role" });
		expect(byId.get("model:openai-codex/gpt-5.6-sol")).toMatchObject({ kind: "model" });
		expect(byId.get("scenario:local-review")).toMatchObject({ kind: "scenario" });
		expect(graph.edges).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ from: "agent:researcher", to: "role:slow", label: "uses" }),
				expect.objectContaining({
					from: "agent:researcher",
					to: "model:openai-codex/gpt-5.6-sol",
					label: "override",
				}),
				expect.objectContaining({
					from: "team:reviewer",
					to: "role:slow",
					label: "uses",
				}),
				expect.objectContaining({
					from: "role:slow",
					to: "model:openai-codex/gpt-5.6-sol",
					label: "resolves",
				}),
				expect.objectContaining({ from: "agent:researcher", to: "model:acme/fallback", label: "fallback" }),
				expect.objectContaining({ from: "scenario:local-review", to: "team:reviewer", label: "constrains" }),
				expect.objectContaining({ from: "scenario:local-review", to: "agent:researcher", label: "constrains" }),
			]),
		);
		// Only the referenced model is projected — the catalog is never expanded.
		expect(graph.nodes.filter(node => node.kind === "model")).toHaveLength(2);
	});

	test("picks an actual target → role → model example", () => {
		const graph = buildAgentControlGraph(snapshot);
		const example = buildAgentGraphExample(graph);
		expect(example).toBeDefined();
		expect(example?.rule).toBe("agent");
		expect(example?.steps.map(step => step.kind)).toEqual(["agent", "role", "model"]);
		expect(example?.steps.map(step => step.label)).toContain("researcher");
	});

	test("lays out active columns deterministically and draws bounded edges", () => {
		const graph = buildAgentControlGraph(snapshot);
		const layout = layoutAgentControlGraph(graph);
		expect(layout.nodes).toHaveLength(graph.nodes.length);
		expect(layout.edges).toHaveLength(graph.edges.length);
		expect(layout.width).toBeGreaterThan(0);
		expect(layout.height).toBeGreaterThan(0);
		for (const node of layout.nodes) {
			expect(node.x).toBeGreaterThanOrEqual(24);
			expect(node.y).toBeGreaterThanOrEqual(24);
		}
		expect(layout.edges.every(edge => edge.path.startsWith("M "))).toBe(true);
	});

	test("caps a pathological agent list instead of growing the graph unbounded", () => {
		const agents = Array.from({ length: 400 }, (_, index) =>
			target({
				target: `agent-${index}`,
				kind: "agent",
				selector: `acme/model-${index}`,
				source: "agent",
				resolved: {
					provider: "acme",
					id: `model-${index}`,
					name: `Model ${index}`,
					kind: "chat",
					catalogKind: "chat",
				},
			}),
		);
		const graph = buildAgentControlGraph({
			...snapshot,
			agents,
			teamTargets: [],
			vibeTargets: [],
			scenarios: [],
		});
		expect(graph.truncated).toBe(true);
		expect(graph.nodes.length).toBeLessThanOrEqual(MAX_AGENT_GRAPH_NODES);
		expect(graph.edges.length).toBeLessThanOrEqual(MAX_AGENT_GRAPH_EDGES);
	});
});
