/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The Resume picker labels every resumable session with exactly one primary
 * Normal/Vibe/Team badge, in ungrouped rows, grouped project rows, the current
 * session, and the side preview's facts. Plan/Goal stay secondary.
 */
import { describe, expect, test } from "bun:test";
import type { UiNode } from "@linxiraos/pi-tui";
import { corpusEnvironment, describeTree } from "@linxiraos/pi-tui/testing/corpus";
import { createTestTerminal } from "@linxiraos/pi-tui/testing/terminal";
import type { SessionSelectorEntry } from "../../../../src/modes/view-model/overlays/session-selector";
import { SessionSelector, type SessionSelectorProps } from "../../../../src/ui/overlays/pickers/session-selector";

const NOW = Date.parse("2026-11-23T12:00:00Z");
const PRIMARY: Record<string, true> = { Normal: true, Vibe: true, Team: true };

interface Described {
	readonly k: string;
	readonly p?: Record<string, unknown>;
	readonly c?: readonly Described[];
}

function entry(id: string, extra: Partial<SessionSelectorEntry> = {}): SessionSelectorEntry {
	return {
		path: `/w/${id}.jsonl`,
		id,
		cwd: "/w/a",
		title: id,
		modified: new Date(NOW),
		created: new Date(NOW - 60_000),
		size: 100,
		firstMessage: `prompt ${id}`,
		allMessagesText: `prompt ${id}`,
		...extra,
	};
}

function mount(sessions: SessionSelectorEntry[], props: Partial<SessionSelectorProps> = {}) {
	const env = corpusEnvironment("dark");
	const term = createTestTerminal(
		() => ({
			layer: (
				<SessionSelector
					sessions={sessions}
					onSelect={() => {}}
					onCancel={() => {}}
					terminalRows={30}
					now={() => NOW}
					{...props}
				/>
			),
		}),
		{ columns: 120, rows: 30 },
	);
	term.render();
	const find = (at: UiNode): UiNode | undefined =>
		at.kind === "picker"
			? at
			: at
					.children()
					.map(find)
					.find(found => found !== undefined);
	const pickerNode = find(term.surface.layer()[0]!)!;
	term.focus(pickerNode);
	return {
		picker: () => describeTree(pickerNode, env) as Described,
		screen: (): string[] => {
			term.render();
			return term.screen();
		},
		press(key: string): void {
			term.press(key);
			term.render();
		},
		dispose: (): void => term.dispose(),
	};
}

function badgesByPath(tree: Described): Map<string, string[]> {
	const items = (tree.p?.items ?? []) as { id: string; badges?: { text: string }[] }[];
	return new Map(items.map(item => [item.id, (item.badges ?? []).map(badge => badge.text)]));
}

function kvFact(tree: Described, label: string): string | undefined {
	const kv = tree.c?.find(child => child.k === "kv");
	const items = (kv?.p?.items ?? []) as { k: { t: string }[]; v: string | { t: string }[] }[];
	const item = items.find(entry => entry.k[0]?.t === label);
	if (!item) return undefined;
	return typeof item.v === "string" ? item.v : item.v.map(span => span.t).join("");
}

function modeFact(tree: Described): string | undefined {
	return kvFact(tree, "Mode");
}

async function settle(): Promise<void> {
	for (let i = 0; i < 5; i++) await Promise.resolve();
}

describe("session picker mode badges", () => {
	test("every ungrouped row carries exactly one primary badge, including a legacy row with no journal", () => {
		const sessions = [
			entry("plain", { mode: "normal" }),
			entry("vibe", { mode: "vibe" }),
			entry("team", { mode: "team" }),
			entry("plan", { mode: "normal", modeDetail: "plan" }),
			entry("legacy"),
		];
		const picker = mount(sessions);
		try {
			const badges = badgesByPath(picker.picker());
			for (const labels of badges.values()) {
				expect(labels.filter(text => PRIMARY[text] === true)).toHaveLength(1);
			}
			expect(badges.get("/w/plain.jsonl")).toEqual(["Normal"]);
			expect(badges.get("/w/vibe.jsonl")).toEqual(["Vibe"]);
			expect(badges.get("/w/team.jsonl")).toEqual(["Team"]);
			expect(badges.get("/w/plan.jsonl")).toEqual(["Normal", "Plan"]);
			expect(badges.get("/w/legacy.jsonl")).toEqual(["Normal"]);
		} finally {
			picker.dispose();
		}
	});

	test("grouped project rows keep the primary badge", async () => {
		const folder = [entry("local", { cwd: "/w/current", mode: "vibe", model: "anthropic/claude-opus-4-6" })];
		const global = [
			entry("local", { cwd: "/w/current", mode: "vibe", model: "anthropic/claude-opus-4-6" }),
			entry("team", { cwd: "/w/other", mode: "team" }),
			entry("plain", { cwd: "/w/third", mode: "normal" }),
		];
		const picker = mount(folder, { loadAllSessions: async () => ({ sessions: global }) });
		try {
			picker.press("tab");
			await settle();
			const badges = badgesByPath(picker.picker());
			expect(badges.get("/w/local.jsonl")).toEqual(["Vibe"]);
			expect(badges.get("/w/team.jsonl")).toEqual(["Team"]);
			expect(badges.get("/w/plain.jsonl")).toEqual(["Normal"]);
			const screen = picker.screen();
			expect(screen.some(row => row.includes("/w/current") && row.includes("[1]"))).toBe(true);
			for (const [title, mode] of [
				["local", "Vibe"],
				["team", "Team"],
				["plain", "Normal"],
			] as const) {
				const line = screen.findIndex(row => row.includes(title));
				expect(line).toBeGreaterThanOrEqual(0);
				expect(screen[line + 1]).toContain(mode);
				if (title === "local") expect(screen[line + 1]).toContain("anthropic/claude-opus-4-6");
			}
		} finally {
			picker.dispose();
		}
	});

	test("the current session still shows its primary mode beside the current marker", () => {
		const sessions = [entry("current", { mode: "team" }), entry("other", { mode: "normal" })];
		const picker = mount(sessions, { currentSessionPath: "/w/current.jsonl" });
		try {
			const badges = badgesByPath(picker.picker());
			expect(badges.get("/w/current.jsonl")).toEqual(["Team", "current"]);
			const screen = picker.screen();
			expect(screen.some(row => row.includes("Team") && row.includes("current"))).toBe(true);
			expect(screen.some(row => row.includes("Normal"))).toBe(true);
		} finally {
			picker.dispose();
		}
	});

	test("the preview names the model of the newest assistant reply", () => {
		const picker = mount([entry("modeled", { model: "anthropic/claude-opus-4-6" })]);
		try {
			expect(kvFact(picker.picker(), "Model")).toBe("anthropic/claude-opus-4-6");
		} finally {
			picker.dispose();
		}
	});

	test("the preview repeats the same primary mode and a secondary Plan annotation", async () => {
		const sessions = [
			entry("vibe", { mode: "vibe" }),
			entry("team", { mode: "team" }),
			entry("plan", { mode: "normal", modeDetail: "plan" }),
			entry("plain"),
		];
		const picker = mount(sessions);
		try {
			expect(modeFact(picker.picker())).toBe("Vibe");
			picker.press("down");
			await Bun.sleep(90);
			expect(modeFact(picker.picker())).toBe("Team");
			picker.press("down");
			await Bun.sleep(90);
			expect(modeFact(picker.picker())).toBe("Normal · Plan");
			picker.press("down");
			await Bun.sleep(90);
			expect(modeFact(picker.picker())).toBe("Normal");
		} finally {
			picker.dispose();
		}
	});
});
