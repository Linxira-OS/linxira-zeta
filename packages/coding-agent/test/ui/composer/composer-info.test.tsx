/** @jsxImportSource @linxiraos/pi-tui */
import { afterEach, describe, expect, it } from "bun:test";
import { signal, type UiNode } from "@linxiraos/pi-tui";
import type { StatusLineSettings } from "../../../src/modes/view-model/status-line/types";
import type { ComposerBarRoutes } from "../../../src/ui/status/composer-facts";
import type { StatusFacts } from "../../../src/ui/status/facts";
import { createModeTerminal, type ModeTerminal } from "../../helpers/mode-terminal";
import { corpusStatusFacts } from "../status/fixture";

let term: ModeTerminal | undefined;

afterEach(async () => {
	if (term) {
		await term.frame.shell.stop().catch(() => undefined);
		term.dispose();
		term = undefined;
	}
});

function infoFacts(): StatusFacts {
	return {
		...corpusStatusFacts(),
		model: { id: "model-x", name: "Test Model", provider: "test", thinking: true, contextWindow: 200_000 },
		cwd: "/work/repo",
		home: "/home/me",
		now: 10_000,
		turnStartedAt: 7_000,
		activeMs: 3_000,
		usage: { input: 1_000, output: 500, cacheRead: 7_000, cacheWrite: 0, premiumRequests: 0, cost: 0 },
		context: { tokens: 50_000, window: 200_000, percent: 25 },
	};
}

function routes(seen: string[]): ComposerBarRoutes {
	return {
		"status.model": () => void seen.push("status.model"),
		"status.context": () => void seen.push("status.context"),
		"status.git": () => void seen.push("status.git"),
		"status.cost": () => void seen.push("status.cost"),
		"status.usage": () => void seen.push("status.usage"),
		"status.cache": () => void seen.push("status.cache"),
		"status.path": () => void seen.push("status.path"),
		"status.tree": () => void seen.push("status.tree"),
		"thinking.cycle": () => void seen.push("thinking.cycle"),
		"thinking.set": value => void seen.push(`thinking.set:${value ?? ""}`),
		"dictation.toggle": () => void seen.push("dictation.toggle"),
	};
}

function infoNode(node: UiNode): UiNode | undefined {
	const props = node.props();
	if ("role" in props && props.role === "zeta.composer.info") return node;
	for (const child of node.children()) {
		const found = infoNode(child);
		if (found) return found;
	}
	return undefined;
}

function interactiveDescendant(node: UiNode): boolean {
	const props = node.props();
	if ("actions" in props && props.actions !== undefined) return true;
	if (node.kind === "editor" || node.kind === "input" || node.kind === "button" || node.kind === "list") return true;
	return node.children().some(interactiveDescendant);
}

describe("composer info row", () => {
	it("shows turn elapsed, tokens, cache rate and enabled generation rate without a hit target", async () => {
		term = createModeTerminal({ columns: 120, rows: 24 });
		term.frame.setShape("pi");
		const seen: string[] = [];
		term.frame.setStatusLine(
			{
				settings: signal({
					preset: "custom",
					leftSegments: ["model"],
					rightSegments: [],
				} satisfies StatusLineSettings),
				facts: signal(infoFacts()),
			},
			{ actions: routes(seen), rate: () => 42.5 },
		);
		await term.start();
		term.frame.shell.setInlineMouse("any");
		await term.waitFor(
			rows =>
				rows.some(row => row.includes("Test Model")) &&
				rows.some(row => row.includes("cache 87.5%")) &&
				rows.some(row => row.includes("8.5K tok")) &&
				rows.some(row => row.includes("42.5 tok/s")) &&
				rows.some(row => row.includes("3.0s")),
		);
		const info = infoNode(term.frame.composer.node);
		expect(info).toBeDefined();
		expect(interactiveDescendant(info!)).toBe(false);

		const focused = term.frame.shell.focused();
		const infoRow = term.screen().findIndex(row => row.includes("cache 87.5%"));
		expect(infoRow).toBeGreaterThanOrEqual(0);
		term.mouse({ x: 3, y: infoRow });
		await term.settle();
		expect(seen).toEqual([]);
		expect(term.frame.shell.focused()).toBe(focused);

		// The existing clickable status bar below still owns its hit boxes.
		const statusRow = term.screen().findIndex(row => row.includes("Test Model"));
		expect(statusRow).toBeGreaterThan(infoRow);
		const modelCol = term.screen()[statusRow]!.indexOf("Test Model") + 2;
		term.mouse({ x: modelCol, y: statusRow });
		await term.waitFor(() => seen.includes("status.model"));
	});

	it("omits the generation rate while its readout is disabled", async () => {
		term = createModeTerminal({ columns: 120, rows: 24 });
		term.frame.setShape("pi");
		term.frame.setStatusLine(
			{
				settings: signal({
					preset: "custom",
					leftSegments: ["model"],
					rightSegments: [],
				} satisfies StatusLineSettings),
				facts: signal(infoFacts()),
			},
			{ actions: routes([]) },
		);
		await term.start();
		await term.waitFor(rows => rows.some(row => row.includes("cache 87.5%")));
		expect(term.screen().some(row => row.includes("tok/s"))).toBe(false);
	});
});
