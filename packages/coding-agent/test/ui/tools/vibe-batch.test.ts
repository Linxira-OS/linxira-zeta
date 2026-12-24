/**
 * Batch receipts in the transcript: `vibe_send` / `vibe_kill` with `sessions`
 * collapse to one headline row and expand to one row per target (id, outcome,
 * failure text). A result whose `sendBatch`/`killBatch` is absent or does not
 * match the shape this build writes (an older transcript) keeps the generic
 * receipt instead of throwing.
 */
import { expect, test } from "bun:test";
import { createRoot, isUiNode } from "@linxiraos/pi-tui";
import { paintNode, type PaintEnvironment, staticEnvironment } from "@linxiraos/pi-tui/term/paint";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";
import { ToolBlock, ToolCall } from "../../../src/ui/transcript/tool-block";
import { vibeKillPresenter, vibeSendPresenter } from "../../../src/ui/tools/vibe";
import { plainToolRows } from "./screens";

const THEME = loadThemeSync("dark", { symbolPreset: "ascii" });
const ENV = staticEnvironment(THEME, { now: 1_700_000_000_000 });

/** The same rows with their ANSI escapes kept, for token assertions. */
function styledRows(call: ToolCall): string[] {
	return createRoot(dispose => {
		try {
			const node = ToolBlock({ call });
			if (!isUiNode(node)) throw new Error("Expected a transcript tool node");
			return paintNode(ENV as PaintEnvironment, node, 120).rows.map(row => row.trimEnd());
		} finally {
			dispose();
		}
	});
}

function call(
	name: "vibe_send" | "vibe_kill",
	presenter: typeof vibeSendPresenter,
	args: unknown,
	details: unknown,
): ToolCall {
	const call = new ToolCall({ id: `${name}-batch-1`, name, presenter, args });
	call.setExecutionStarted();
	call.updateResult({ content: [{ type: "text", text: "receipt" }], details: details as never }, false);
	return call;
}

function rows(call: ToolCall): string[] {
	return plainToolRows(call, ENV, 120);
}

const SEND_DETAILS = {
	op: "send",
	screens: [],
	sendBatch: {
		delivered: [
			{ id: "Steer", mode: "steered" },
			{ id: "Queue", mode: "queued" },
		],
		failed: [{ id: "Dead", error: 'Vibe session "Dead" is dead. Spawn a new one with vibe_spawn.' }],
	},
};

const KILL_DETAILS = {
	op: "kill",
	screens: [],
	killBatch: {
		killed: [
			{ id: "Alpha", cancelledTurn: false },
			{ id: "Beta", cancelledTurn: true },
		],
		failed: [{ id: "Gamma", error: 'Unknown vibe session "Gamma".' }],
	},
};

test("a mixed send batch collapses to its headline", () => {
	const text = rows(call("vibe_send", vibeSendPresenter, { sessions: ["Steer", "Queue", "Dead"] }, SEND_DETAILS));
	expect(text).toHaveLength(2);
	expect(text[0]).toContain("Sent to 2/3 workers: 1 steered, 1 queued, 1 failed");
	expect(text[1]).toContain("3 more lines");
	expect(text.join("\n")).not.toContain("Dead · failed");
});

test("an expanded send batch lists every target and its failure", () => {
	const send = call("vibe_send", vibeSendPresenter, { sessions: ["Steer", "Queue", "Dead"] }, SEND_DETAILS);
	send.setExpanded(true);
	const text = rows(send).join("\n");

	expect(text).toContain("Sent to 2/3 workers: 1 steered, 1 queued, 1 failed");
	expect(text).toContain("Steer · steered");
	expect(text).toContain("Queue · queued");
	expect(text).toContain('Dead · failed — Vibe session "Dead" is dead.');
	// The headline appears once: the expanded rows never repeat it.
	expect(text.match(/Sent to 2\/3 workers/g)).toHaveLength(1);
});

test("failure rows use the error token while successes stay muted", () => {
	const send = call("vibe_send", vibeSendPresenter, { sessions: ["Steer", "Queue", "Dead"] }, SEND_DETAILS);
	send.setExpanded(true);
	const styled = styledRows(send);
	const rowFor = (id: string): string => styled.find(row => row.includes(`${id} ·`)) ?? "";
	const sgr = (color: string): string => THEME.fg(color, "X").replace(/X\u001b\[39m$/, "");

	expect(rowFor("Dead")).toContain(sgr("error"));
	expect(rowFor("Steer")).not.toContain(sgr("error"));
	expect(rowFor("Steer")).toContain(sgr("muted"));
});

test("an expanded kill batch reports cancellation per target", () => {
	const kill = call("vibe_kill", vibeKillPresenter, { sessions: ["Alpha", "Beta", "Gamma"] }, KILL_DETAILS);
	kill.setExpanded(true);
	const text = rows(kill).join("\n");

	expect(text).toContain("Killed 2/3 sessions — 1 failed");
	expect(text).toContain("Alpha · killed");
	expect(text).toContain("Beta · killed (turn cancelled)");
	expect(text).toContain('Gamma · failed — Unknown vibe session "Gamma".');
});

test("an older or malformed batch payload keeps the generic receipt", () => {
	const send = call(
		"vibe_send",
		vibeSendPresenter,
		{ session: "Solo" },
		{
			op: "send",
			screens: [],
			sendBatch: { delivered: "nope" },
		},
	);
	expect(() => rows(send)).not.toThrow();
	expect(rows(send).join("\n")).toContain("turn started");

	const kill = call(
		"vibe_kill",
		vibeKillPresenter,
		{ session: "Solo" },
		{
			op: "kill",
			screens: [],
			killBatch: { killed: [{ id: 7 }], failed: [] },
		},
	);
	expect(() => rows(kill)).not.toThrow();
	expect(rows(kill).join("\n")).toContain("vibe kill Solo");
});
