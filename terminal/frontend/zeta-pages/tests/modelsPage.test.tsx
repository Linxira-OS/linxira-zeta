import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test } from "vitest";
import { setLocale } from "../../i18n";
import { AgentControlGraphView, TypedModelsBrowser } from "../ModelsPage";
import { buildAgentControlGraph } from "../modelsAgentGraph";
import { MODEL_BROWSER_PAGE_SIZE } from "../modelsCatalog";
import type { ModelsControlSnapshot } from "../modelsControl";

afterEach(() => setLocale("en"));

const largeModels = Array.from({ length: 603 }, (_, index) => ({
	provider: index % 2 === 0 ? "acme" : "beta",
	id: `chat-${index}`,
	name: `Chat ${index}`,
	kind: "chat" as const,
	catalogKind: "chat" as const,
	available: true,
	boundary: "public" as const,
}));

const snapshot: ModelsControlSnapshot = {
	schema: "models-control/1",
	readOnly: true,
	providers: [],
	roles: [],
	fallbackScopes: [],
	legacyRetry: [],
	agents: [],
	teamTargets: [
		{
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
			fallback: [],
			duplicates: [],
		},
	],
	vibeTargets: [],
	kinds: [{ kind: "chat", paused: false, models: largeModels, fallback: [] }],
	scenarios: [],
	catalogKinds: ["chat"],
	totals: {
		providers: 2,
		models: largeModels.length,
		roles: 0,
		agents: 0,
		targets: 1,
		fallbackChains: 0,
		scenarios: 0,
	},
};

describe("Models page performance guards", () => {
	test("typed-model browser mounts only one bounded page", () => {
		setLocale("en");
		const markup = renderToStaticMarkup(<TypedModelsBrowser sections={snapshot.kinds} />);
		expect(markup.match(/models-catalog-row/g)?.length ?? 0).toBe(MODEL_BROWSER_PAGE_SIZE);
		expect(markup).toContain("Showing 80 / 603");
		expect(markup).toContain("Load more");
	});

	test("agent control graph exposes a visible node example without catalog expansion", () => {
		setLocale("en");
		const graph = buildAgentControlGraph(snapshot);
		const markup = renderToStaticMarkup(<AgentControlGraphView snapshot={snapshot} graph={graph} />);
		expect(markup).toContain("Agent control graph");
		expect(markup).toContain("reviewer");
		expect(markup).toContain("@slow");
		expect(markup).toContain("Scenario example");
		expect(markup.match(/role="button"/g)?.length ?? 0).toBe(graph.nodes.length);
	});
});
