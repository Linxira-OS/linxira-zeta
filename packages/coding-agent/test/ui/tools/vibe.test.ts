import { expect, test } from "bun:test";
import { staticEnvironment } from "@linxiraos/pi-tui/term/paint";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";
import "../../../src/ui/styles/tools/vibe";
import { ToolCall } from "../../../src/ui/transcript/tool-block";
import {
	vibeKillPresenter,
	vibeListPresenter,
	vibeSendPresenter,
	vibeSpawnPresenter,
	vibeWaitPresenter,
} from "../../../src/ui/tools/vibe";
import { type ToolScreen, toolScreenSuite } from "./screens";
import { plainToolRows } from "./screens";

export const vibeSpawnScreen: ToolScreen = {
	dir: "tools/vibe_spawn",
	name: "vibe_spawn",
	presenter: vibeSpawnPresenter,
};
export const vibeSendScreen: ToolScreen = {
	dir: "tools/vibe_send",
	name: "vibe_send",
	presenter: vibeSendPresenter,
};
export const vibeWaitScreen: ToolScreen = {
	dir: "tools/vibe_wait",
	name: "vibe_wait",
	presenter: vibeWaitPresenter,
};
export const vibeKillScreen: ToolScreen = {
	dir: "tools/vibe_kill",
	name: "vibe_kill",
	presenter: vibeKillPresenter,
};
export const vibeListScreen: ToolScreen = {
	dir: "tools/vibe_list",
	name: "vibe_list",
	presenter: vibeListPresenter,
};

toolScreenSuite(vibeSpawnScreen);
toolScreenSuite(vibeSendScreen);
toolScreenSuite(vibeWaitScreen);
toolScreenSuite(vibeKillScreen);
toolScreenSuite(vibeListScreen);

const RUNNING_SCREEN = {
	id: "omarchy-agent-root",
	cli: "fast",
	state: "running",
	turns: 1,
	queued: 0,
	turnStartedAt: 1_699_999_000_000,
	turnMessage: "research",
	currentTool: "bash",
	trace: ["bash(git status)"],
	outputTail: [],
	lastActivity: "working",
	lastActivityAt: 1_700_000_000_000,
} as const;

function waitToolCall(partial: boolean): { call: ToolCall; clockReads: () => number } {
	const base = staticEnvironment(loadThemeSync("dark", { symbolPreset: "ascii" }), { now: 1_700_000_000_000 });
	let reads = 0;
	const env = {
		...base,
		clock: (smooth?: boolean) => {
			reads += 1;
			return base.clock(smooth);
		},
	};
	const call = new ToolCall({
		id: "vibe-wait-1",
		name: "vibe_wait",
		presenter: vibeWaitPresenter,
		args: { i: "Waiting for research", sessions: [RUNNING_SCREEN.id] },
	});
	call.setExecutionStarted();
	call.updateResult(
		{
			content: [{ type: "text", text: partial ? "" : "Still running: omarchy-agent-root." }],
			details: {
				op: "wait",
				capturedAt: 1_700_000_000_000,
				screens: [RUNNING_SCREEN],
				wait: {
					settled: [],
					stillRunning: [RUNNING_SCREEN.id],
					timedOut: false,
					...(partial ? { waiting: true } : {}),
				},
			},
		},
		partial,
	);
	return {
		call,
		clockReads: () => {
			plainToolRows(call, env, 120);
			return reads;
		},
	};
}

test("a finalized Vibe wait card keeps its running snapshot static", () => {
	const { call, clockReads } = waitToolCall(false);
	expect(clockReads()).toBe(0);
	const text = plainToolRows(call, staticEnvironment(loadThemeSync("dark", { symbolPreset: "ascii" })), 120).join(
		"\n",
	);
	expect(text).toContain("omarchy-agent-root");
	expect(text).toContain("running");
	expect(text).not.toContain("on air");
});

test("a streaming Vibe wait card still animates", () => {
	const { call, clockReads } = waitToolCall(true);
	expect(clockReads()).toBeGreaterThan(0);
});
