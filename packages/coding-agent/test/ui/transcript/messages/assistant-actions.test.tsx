/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The completed answer's one footer row: a Copy glyph leading it, the turn's
 * metrics, then a Fork glyph at the row's end. Copy reuses `copy-answer` with
 * the answer text; Fork runs `fork-turn` for the answer's message (whose
 * timestamp the host uses to find the turn); the hold menu keeps Retry/Rewind.
 */
import { expect, test } from "bun:test";
import type { AssistantMessage } from "@linxiraos/pi-ai";
import { createRoot, signal, untrack, type UiNode } from "@linxiraos/pi-tui";
import { createTestTerminal, type TestTerminal } from "@linxiraos/pi-tui/testing/terminal";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";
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
						turnUsage: { elapsedMs: 1200, input: 10, output: 5, cost: 0, requests: 1 },
						onAction: (act, copyText) => seen.push({ act, copyText, at: message.timestamp }),
					}}
				/>,
			);
			const term = createTestTerminal(() => ({ main: [node] }), { columns: 80, rows: 12, theme: THEME });
			try {
				// Exactly one of each affordance, both glyphs (never the old text buttons).
				expect(withRole(node, "zeta.turn.copy")).toHaveLength(1);
				expect(withRole(node, "zeta.turn.fork")).toHaveLength(1);
				expect(withRole(node, "zeta.turn.actions")).toHaveLength(0);
				expect(textButtons(node, "Copy")).toHaveLength(0);
				expect(textButtons(node, "Fork")).toHaveLength(0);

				// The fork is the footer row's last child, and both glyphs share its one row.
				const footer = withRole(node, "zeta.turn.usage")[0]!;
				expect(footer.children().at(-1)).toBe(withRole(node, "zeta.turn.fork")[0]!);
				const { row, copy, fork } = footerRow(term);
				expect(row).toBeGreaterThanOrEqual(0);
				expect(copy).toBeGreaterThanOrEqual(0);
				expect(fork).toBeGreaterThan(copy);
				expect(term.screen()[row]!.trimEnd().endsWith(FORK_GLYPH)).toBe(true);
				expect(term.screen()[row]).toContain("1.2s");

				term.mouse({ row, col: copy, button: "left", action: "press", mods: [] });
				expect(seen).toEqual([{ act: "copy-answer", copyText: "Hello from the answer", at: TS }]);
				term.mouse({ row, col: fork, button: "left", action: "press", mods: [] });
				expect(seen.at(-1)).toEqual({ act: "fork-turn", copyText: undefined, at: TS });
			} finally {
				term.dispose();
			}
		} finally {
			dispose();
		}
	});
});

test("the footer controls show only on a completed, answered, non-rewound turn with actions", () => {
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
				turnUsage: { elapsedMs: 1200, input: 10, output: 5, cost: 0, requests: 1 },
			};
			const node = single(<AssistantMessageBlock model={model} />);
			const term = createTestTerminal(() => ({ main: [node] }), { columns: 80, rows: 14, theme: THEME });
			try {
				// The metrics show from the start; the controls wait for the finalized turn.
				expect(term.screen().some(line => line.includes("1.2s"))).toBe(true);
				expect(withRole(node, "zeta.turn.copy")).toHaveLength(0);
				expect(withRole(node, "zeta.turn.fork")).toHaveLength(0);
				expect(term.screen().some(line => line.includes(COPY_GLYPH))).toBe(false);
				expect(holdIds(node)).toBeUndefined();

				finalized.set(true);
				term.render();
				expect(withRole(node, "zeta.turn.copy")).toHaveLength(1);
				expect(withRole(node, "zeta.turn.fork")).toHaveLength(1);
				// The footer owns Copy/Fork; the hold menu keeps only the rest.
				expect(holdIds(node)).toEqual(["retry-turn", "rewind-turn"]);

				rewound.set(true);
				term.render();
				expect(withRole(node, "zeta.turn.copy")).toHaveLength(0);
				expect(withRole(node, "zeta.turn.fork")).toHaveLength(0);
				expect(term.screen().some(line => line.includes(COPY_GLYPH))).toBe(false);
			} finally {
				term.dispose();
			}
		} finally {
			dispose();
		}
	});
});
