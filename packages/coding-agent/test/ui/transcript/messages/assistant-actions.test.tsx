/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The completed answer's Copy/Fork action row: Copy reuses `copy-answer` with
 * the answer text; Fork runs `fork-turn` for the answer's message (whose
 * timestamp the host uses to find the turn); the hold menu keeps Retry/Rewind.
 */
import { expect, test } from "bun:test";
import type { AssistantMessage } from "@linxiraos/pi-ai";
import { createRoot, signal } from "@linxiraos/pi-tui";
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

function findRow(term: TestTerminal, needle: string): number {
	return term.screen().findIndex(line => line.includes(needle));
}

function clickText(term: TestTerminal, row: number, label: string): void {
	const col = term.screen()[row]!.indexOf(label) + 2;
	term.mouse({ row, col, button: "left", action: "press", mods: [] });
}

test("Copy reuses copy-answer and Fork runs fork-turn for this answer's timestamp", () => {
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
						onAction: (act, copyText) => seen.push({ act, copyText, at: message.timestamp }),
					}}
				/>,
			);
			const term = createTestTerminal(() => ({ main: [node] }), { columns: 80, rows: 12, theme: THEME });
			try {
				const row = term.screen().findIndex(line => line.includes("[ Copy ]") && line.includes("[ Fork ]"));
				expect(row).toBeGreaterThanOrEqual(0);
				clickText(term, row, "[ Copy ]");
				expect(seen).toEqual([{ act: "copy-answer", copyText: "Hello from the answer", at: TS }]);
				clickText(term, row, "[ Fork ]");
				expect(seen.at(-1)).toEqual({ act: "fork-turn", copyText: undefined, at: TS });
			} finally {
				term.dispose();
			}
		} finally {
			dispose();
		}
	});
});

test("the action row shows only on a completed, answered, non-rewound turn with actions", () => {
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
				expect(findRow(term, "[ Copy ]")).toBe(-1);
				finalized.set(true);
				term.render();
				expect(findRow(term, "[ Copy ]")).toBeGreaterThanOrEqual(0);
				expect(findRow(term, "[ Fork ]")).toBeGreaterThanOrEqual(0);
				// The hold menu keeps the remaining turn actions.
				const hold = (node.props().actions as { hold?: { id: string }[] } | undefined)?.hold?.map(
					entry => entry.id,
				);
				expect(hold).toEqual(["copy-answer", "retry-turn", "rewind-turn", "fork-turn"]);
				rewound.set(true);
				term.render();
				expect(findRow(term, "[ Copy ]")).toBe(-1);
				expect(findRow(term, "[ Fork ]")).toBe(-1);
			} finally {
				term.dispose();
			}
		} finally {
			dispose();
		}
	});
});
