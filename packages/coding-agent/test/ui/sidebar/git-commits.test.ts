/**
 * The sidebar's Git panel: every recent commit is a row that opens the existing
 * `/git` overlay pinned to that commit, and a sidebar without a repository (or
 * without an opener) exposes no clickable commit.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { UiNode } from "@linxiraos/pi-tui";
import { resetSettingsForTest, Settings } from "../../../src/config/settings";
import { SidebarComponent } from "../../../src/modes/components/sidebar";
import type { SidebarGitSnapshot } from "../../../src/modes/components/sidebar-git";
import type { SegmentContext } from "../../../src/modes/view-model/status-line/types";

const CONTEXT = { contextPercent: null, contextWindow: null, planMode: null } as unknown as SegmentContext;

const SNAPSHOT: SidebarGitSnapshot = {
	branch: "feat/sidebar-panels",
	ahead: 1,
	behind: 0,
	staged: 2,
	unstaged: 1,
	untracked: 0,
	commits: [
		{ shortSha: "abc1234", subject: "Draw the plan as a tree", age: "5m" },
		{ shortSha: "def5678", subject: "Open a commit from the rail", age: "2h" },
	],
};

/** The props the assertions read; a `UiNode`'s own props type is the union of every kind. */
interface ReadProps {
	role?: string;
	text?: string;
	title?: string;
	actions?: { click?: string };
}

function props(node: UiNode): ReadProps {
	return node.props() as ReadProps;
}

function findAll(node: UiNode, role: string, out: UiNode[] = []): UiNode[] {
	if (props(node).role === role) out.push(node);
	for (const child of node.children()) findAll(child, role, out);
	return out;
}

function build(sidebar: SidebarComponent): UiNode {
	const root = sidebar.build(CONTEXT);
	expect(root).not.toBeNull();
	return root!;
}

beforeEach(async () => {
	await Settings.init({ inMemory: true, overrides: { "startup.quiet": true } });
});

afterEach(() => {
	resetSettingsForTest();
});

describe("sidebar git panel", () => {
	it("makes each commit row open the git app at that commit", () => {
		const opened: string[] = [];
		const sidebar = new SidebarComponent({
			session: { getTodoPhases: () => [] },
			git: () => SNAPSHOT,
			openCommit: shortSha => opened.push(shortSha),
		});

		const rows = findAll(build(sidebar), "zeta.sidebar.git.commit");
		expect(rows.map(row => props(row).text)).toEqual([
			"abc1234 5m Draw the plan as a tree",
			"def5678 2h Open a commit from the rail",
		]);
		// Hover carries the untruncated row the 36-column rail clips.
		expect(props(rows[0]!).title).toBe("abc1234 5m Draw the plan as a tree");
		expect(props(rows[0]!).actions?.click).toBe("sidebar.git.commit");

		for (const row of rows) {
			row.handlers.onAction?.("sidebar.git.commit", {
				type: "action",
				key: "",
				act: "sidebar.git.commit",
				mods: [],
			});
		}
		expect(opened).toEqual(["abc1234", "def5678"]);
	});

	it("leaves the rows non-clickable without an opener", () => {
		const sidebar = new SidebarComponent({
			session: { getTodoPhases: () => [] },
			git: () => SNAPSHOT,
		});

		const rows = findAll(build(sidebar), "zeta.sidebar.git.commit");
		expect(rows).toHaveLength(2);
		for (const row of rows) expect(props(row).actions).toBeUndefined();
	});

	it("renders no git panel without a repository", () => {
		const sidebar = new SidebarComponent({
			session: { getTodoPhases: () => [] },
			git: () => null,
			openCommit: () => {
				throw new Error("no commit to open");
			},
		});

		// The Git widget is the only visible one here, so the rail is empty.
		expect(sidebar.build(CONTEXT)).toBeNull();
	});
});
