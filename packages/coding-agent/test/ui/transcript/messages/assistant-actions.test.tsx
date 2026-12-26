/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The completed answer's one footer row: a Copy glyph leading it, the turn's
 * OMP telemetry, Retry and Rewind, then a Fork glyph at the row's end. Copy
 * reuses `copy-answer` with the answer text; Retry/Rewind/Fork run the turn
 * actions for the answer's message (whose timestamp the host uses to find the
 * turn); the hold menu keeps them as a long-press alternative.
 */
import { expect, test } from "bun:test";
import type { AssistantMessage } from "@linxiraos/pi-ai";
import { createRoot, signal, untrack, type UiNode } from "@linxiraos/pi-tui";
import { createTestTerminal, type TestTerminal } from "@linxiraos/pi-tui/testing/terminal";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";
import { visibleWidth } from "@linxiraos/pi-tui/text/width";
import type { TurnUsageSummary } from "../../../../src/modes/view-model/overlays/usage-row";
import "../../../../src/ui/styles/messages";
import {
	AssistantMessageBlock,
	type AssistantMessageModel,
} from "../../../../src/ui/transcript/messages/assistant-message";
import { single } from "./harness";

const THEME = loadThemeSync("dark");
const TS = 1_700_000_000_123;
const COPY_GLYPH = THEME.symbols.icon("copy");
const FORK_GLYPH = THEME.symbols.icon("branch");
const RETRY_GLYPH = THEME.symbols.icon("retry");
const REWIND_GLYPH = THEME.symbols.icon("rewind");
const SUMMARY: TurnUsageSummary = {
	elapsedMs: 1200,
	input: 10,
	output: 5,
	cost: 0,
	requests: 1,
	contextTokens: 15,
	requestMs: 1000,
	requestOutput: 5,
	tokensPerSecond: 5,
	turnTokensPerSecond: 4.2,
	completedAt: TS + 1200,
};

function reply(text: string): AssistantMessage {
	return {
		role: "assistant",
		content: [{ type: "text", text }],
		usage: {
			input: 10,
			output: 5,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 15,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop",
		provider: "p",
		model: "m",
		api: "x",
		timestamp: TS,
	} as AssistantMessage;
}

/** A node's role, when it declares one. */
function roleOf(node: UiNode): string | undefined {
	const props = node.props();
	if (!("role" in props)) return undefined;
	return typeof props.role === "string" ? props.role : undefined;
}

/** Every node under (and including) `node` whose role is `role`. */
function withRole(node: UiNode, role: string): UiNode[] {
	return untrack(() => {
		const own = roleOf(node) === role ? [node] : [];
		return [...own, ...node.children().flatMap(child => withRole(child, role))];
	});
}

/** Text buttons labelled `label` (the duplicate affordances this row replaced). */
function textButtons(node: UiNode, label: string): UiNode[] {
	return untrack(() =>
		node.children().flatMap(child => {
			const props = child.props();
			const own = child.kind === "button" && "text" in props && props.text === label ? [child] : [];
			return [...own, ...textButtons(child, label)];
		}),
	);
}

/** The hold-menu entry ids a message node declares. */
function holdIds(node: UiNode): string[] | undefined {
	const props = node.props();
	if (!("actions" in props) || props.actions === undefined || props.actions === null) return undefined;
	if (!("hold" in props.actions) || !Array.isArray(props.actions.hold)) return undefined;
	return props.actions.hold.map((entry: { id: string }) => entry.id);
}

/** The row holding the footer's glyphs, and the glyph columns on it. */
function footerRow(term: TestTerminal): { row: number; copy: number; fork: number } {
	const row = term.screen().findIndex(line => line.includes(COPY_GLYPH) && line.includes(FORK_GLYPH));
	const line = term.screen()[row] ?? "";
	return { row, copy: line.indexOf(COPY_GLYPH), fork: line.indexOf(FORK_GLYPH) };
}

test("one Copy glyph and one trailing Fork glyph run copy-answer and fork-turn", () => {
	const message = reply("Hello from the answer");
	const seen: { act: string; copyText?: string; at: number }[] = [];
	createRoot(dispose => {
		try {
			const node = single(
				<AssistantMessageBlock
					model={{
						message,
						finalized: true,
						actions: true,
						turnUsage: SUMMARY,
						onAction: (act, copyText) => seen.push({ act, copyText, at: message.timestamp }),
					}}
				/>,
			);
			const term = createTestTerminal(() => ({ main: [node] }), { columns: 80, rows: 12, theme: THEME });
			try {
				// Exactly one of each affordance, both glyphs (never the old text buttons).
				expect(withRole(node, "zeta.turn.copy")).toHaveLength(1);
				expect(withRole(node, "zeta.turn.retry")).toHaveLength(1);
				expect(withRole(node, "zeta.turn.rewind")).toHaveLength(1);
				expect(withRole(node, "zeta.turn.fork")).toHaveLength(1);
				expect(withRole(node, "zeta.turn.actions")).toHaveLength(0);
				expect(textButtons(node, "Copy")).toHaveLength(0);
				expect(textButtons(node, "Fork")).toHaveLength(0);

				// The fork is the footer row's last child, and the glyphs share its one row.
				const footer = withRole(node, "zeta.turn.usage")[0]!;
				expect(footer.children().at(-1)).toBe(withRole(node, "zeta.turn.fork")[0]!);
				const { row, copy, fork } = footerRow(term);
				const line = term.screen()[row] ?? "";
				// Emoji metrics are double-width, so a glyph's JS index is not its cell.
				const column = (glyph: string): number => visibleWidth(line.slice(0, line.indexOf(glyph)));
				const retry = column(RETRY_GLYPH);
				const rewind = column(REWIND_GLYPH);
				expect(row).toBeGreaterThanOrEqual(0);
				expect(copy).toBeGreaterThanOrEqual(0);
				expect(retry).toBeGreaterThan(copy);
				expect(rewind).toBeGreaterThan(retry);
				expect(fork).toBeGreaterThan(rewind);
				expect(line.trimEnd().endsWith(FORK_GLYPH)).toBe(true);

				term.mouse({ row, col: copy, button: "left", action: "press", mods: [] });
				expect(seen).toEqual([{ act: "copy-answer", copyText: "Hello from the answer", at: TS }]);
				term.mouse({ row, col: retry, button: "left", action: "press", mods: [] });
				expect(seen.at(-1)).toEqual({ act: "retry-turn", copyText: undefined, at: TS });
				term.mouse({ row, col: rewind, button: "left", action: "press", mods: [] });
				expect(seen.at(-1)).toEqual({ act: "rewind-turn", copyText: undefined, at: TS });
				term.mouse({ row, col: column(FORK_GLYPH), button: "left", action: "press", mods: [] });
				expect(seen.at(-1)).toEqual({ act: "fork-turn", copyText: undefined, at: TS });
			} finally {
				term.dispose();
			}
		} finally {
			dispose();
		}
	});
});

test("the footer and its telemetry show only on a completed, answered, non-rewound turn", () => {
	const message = reply("Done.");
	const finalized = signal(false);
	const rewound = signal(false);
	createRoot(dispose => {
		try {
			const model: AssistantMessageModel = {
				message,
				finalized,
				rewound,
				actions: true,
				turnUsage: SUMMARY,
			};
			const node = single(<AssistantMessageBlock model={model} />);
			const term = createTestTerminal(() => ({ main: [node] }), { columns: 80, rows: 14, theme: THEME });
			try {
				// Nothing shows until the turn is finalized.
				expect(withRole(node, "zeta.turn.copy")).toHaveLength(0);
				expect(withRole(node, "zeta.turn.fork")).toHaveLength(0);
				expect(term.screen().some(line => line.includes(COPY_GLYPH))).toBe(false);
				expect(term.screen().some(line => line.includes("Δ"))).toBe(false);
				expect(holdIds(node)).toBeUndefined();

				finalized.set(true);
				term.render();
				expect(withRole(node, "zeta.turn.copy")).toHaveLength(1);
				expect(withRole(node, "zeta.turn.retry")).toHaveLength(1);
				expect(withRole(node, "zeta.turn.rewind")).toHaveLength(1);
				expect(withRole(node, "zeta.turn.fork")).toHaveLength(1);
				expect(term.screen().some(line => line.includes("Δ"))).toBe(true);
				// The footer owns the turn actions; the hold menu keeps them too, as a long press.
				expect(holdIds(node)).toEqual(["retry-turn", "rewind-turn"]);

				rewound.set(true);
				term.render();
				expect(withRole(node, "zeta.turn.copy")).toHaveLength(0);
				expect(withRole(node, "zeta.turn.fork")).toHaveLength(0);
				expect(term.screen().some(line => line.includes(COPY_GLYPH))).toBe(false);
				expect(term.screen().some(line => line.includes("Δ"))).toBe(false);
			} finally {
				term.dispose();
			}
		} finally {
			dispose();
		}
	});
});
