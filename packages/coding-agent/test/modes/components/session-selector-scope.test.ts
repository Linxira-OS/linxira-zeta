import { afterAll, describe, expect, it } from "bun:test";
import type { SessionSelectorEntry } from "@linxiraos/zeta/modes/view-model/overlays/session-selector";
import { mountSessionSelector, sessionEntry } from "../../helpers/session-selector";
import { currentTheme, setCurrentTheme } from "@linxiraos/pi-tui/theme/runtime";

const restoreTheme = currentTheme();
afterAll(() => setCurrentTheme(restoreTheme));

function createSession(id: string, title: string, cwd: string, parentSessionPath?: string): SessionSelectorEntry {
	return sessionEntry(id, title, "2024-01-02T00:00:00Z", {
		path: `${cwd}/${id}.jsonl`,
		cwd,
		firstMessage: `${title} first message`,
		allMessagesText: `${title} first message`,
		...(parentSessionPath ? { parentSessionPath } : {}),
	});
}

/** Let a scope switch's listing land. */
async function settle(): Promise<void> {
	for (let i = 0; i < 5; i++) await Promise.resolve();
}

describe("session selector scope toggle", () => {
	it("loads the all-projects list on Tab and surfaces each session's directory", async () => {
		const folder = [createSession("local", "Local", "/work/current")];
		const global = [
			createSession("local", "Local", "/work/current"),
			createSession("remote", "Remote", "/work/other-project"),
		];
		let loads = 0;
		const picker = mountSessionSelector({
			sessions: folder,
			loadAllSessions: async () => {
				loads++;
				return { sessions: global };
			},
		});
		try {
			// Folder scope: header says current folder, no foreign cwd column.
			expect(picker.screen()).toContain("(current folder)");
			expect(picker.screen()).not.toContain("other-project");

			picker.press("tab");
			await settle();
			const rendered = picker.screen();
			expect(rendered).toContain("(all projects)");
			expect(rendered).toContain("other-project");
			expect(loads).toBe(1);

			// Toggling back returns to folder scope without reloading.
			picker.press("tab");
			await settle();
			expect(picker.screen()).toContain("(current folder)");
			expect(loads).toBe(1);

			// Re-entering all scope reuses the cached global list.
			picker.press("tab");
			await settle();
			expect(loads).toBe(1);
		} finally {
			picker.term.dispose();
		}
	});

	it("orders project groups by path, keeps session recency inside each, and expands only the clicked path", async () => {
		const recent = Array.from({ length: 7 }, (_, index) =>
			sessionEntry(
				`recent-${index}`,
				`Recent conversation ${index}`,
				new Date(Date.UTC(2026, 11, 2, 12 - index)).toISOString(),
				{ cwd: "/work/recent" },
			),
		);
		const old = Array.from({ length: 6 }, (_, index) =>
			sessionEntry(
				`old-${index}`,
				`Old conversation ${index}`,
				new Date(Date.UTC(2026, 11, 1, 12 - index)).toISOString(),
				{ cwd: "/work/old" },
			),
		);
		const picker = mountSessionSelector({
			sessions: old,
			currentSessionPath: old[5]!.path,
			pinnedIds: new Set([old[5]!.id, recent[6]!.id]),
			loadAllSessions: async () => ({ sessions: [...old, ...recent].reverse() }),
		});
		try {
			picker.press("tab");
			await settle();
			const screen = picker.screen();
			const oldHeader = screen.indexOf("/work/old [6]");
			const recentHeader = screen.indexOf("/work/recent [7]");
			expect(oldHeader).toBeGreaterThanOrEqual(0);
			expect(recentHeader).toBeGreaterThan(oldHeader);
			// Newest activity is in a different project, but that changes only the
			// rows inside its group, never the project order.
			const newestRecent = screen.indexOf("Recent conversation 0", recentHeader);
			expect(newestRecent).toBeGreaterThanOrEqual(0);
			expect(screen.indexOf("Recent conversation 4", recentHeader)).toBeGreaterThan(newestRecent);
			expect(screen).toContain("Old conversation 0");
			expect(screen).not.toContain("Recent conversation 5");
			expect(screen).not.toContain("Recent conversation 6");
			expect(screen).not.toContain("Old conversation 5");
			const more = screen.split("\n").findIndex(line => line.includes("Show more (2)"));
			expect(more).toBeGreaterThanOrEqual(0);
			picker.term.mouse({ row: more, col: 6, button: "left", action: "press", mods: [] });
			expect(picker.picked).toEqual([]);
			expect(picker.screen()).toContain("Recent conversation 6");
			expect(picker.screen()).not.toContain("Old conversation 5");
			expect(picker.enter()?.id).toBe(recent[5]!.id);
		} finally {
			picker.term.dispose();
		}
	});

	it("keeps project groups in path order when live activity and status move between them", async () => {
		const alphaRunning = sessionEntry("alpha-running", "Alpha running", "2024-01-02T00:00:00Z", {
			path: "/work/alpha/alpha-running.jsonl",
			cwd: "/work/alpha",
			status: "running",
		});
		const alphaIdle = sessionEntry("alpha-idle", "Alpha idle", "2024-01-01T00:00:00Z", {
			path: "/work/alpha/alpha-idle.jsonl",
			cwd: "/work/alpha",
			status: "complete",
		});
		const betaIdle = sessionEntry("beta-idle", "Beta idle", "2024-01-03T00:00:00Z", {
			path: "/work/beta/beta-idle.jsonl",
			cwd: "/work/beta",
			status: "complete",
		});
		let liveLoads = 0;
		const picker = mountSessionSelector({
			sessions: [alphaRunning, alphaIdle],
			loadAllSessions: async () => ({ sessions: [alphaRunning, alphaIdle, betaIdle] }),
			loadLive: async scope => {
				liveLoads++;
				expect(scope).toBe("all");
				// Activity moves to beta and alpha's running session settles; neither
				// may swap the project groups.
				return [
					{ ...alphaRunning, status: "complete", modified: new Date("2024-01-02T00:00:00Z") },
					alphaIdle,
					{ ...betaIdle, status: "running", modified: new Date("2024-06-01T00:00:00Z") },
				];
			},
			onStop: async () => {},
		});
		try {
			picker.press("tab");
			await settle();
			const before = picker.screen();
			const alphaBefore = before.indexOf("/work/alpha [2]");
			expect(alphaBefore).toBeGreaterThanOrEqual(0);
			expect(before.indexOf("/work/beta [1]")).toBeGreaterThan(alphaBefore);

			picker.press("S");
			await settle();
			expect(liveLoads).toBe(1);
			const after = picker.screen();
			const alphaAfter = after.indexOf("/work/alpha [2]");
			expect(alphaAfter).toBeGreaterThanOrEqual(0);
			expect(after.indexOf("/work/beta [1]")).toBeGreaterThan(alphaAfter);
			// Selection stays on alpha's newest row instead of jumping to the newly
			// active project's group.
			expect(picker.enter()?.id).toBe("alpha-running");
		} finally {
			picker.term.dispose();
		}
	});

	it("shows directories in folder scope only when the list spans worktrees, across a Tab round-trip", async () => {
		const single = mountSessionSelector({
			sessions: [createSession("a", "Alpha", "/work/repo"), createSession("b", "Beta", "/work/repo")],
		});
		expect(single.screen()).not.toContain("/work/repo");
		single.term.dispose();

		const folder = [createSession("main", "Main", "/work/repo"), createSession("wt", "Moved", "/work/repo-wt")];
		const picker = mountSessionSelector({ sessions: folder, loadAllSessions: async () => ({ sessions: folder }) });
		try {
			expect(picker.screen()).toContain("/work/repo-wt");
			picker.press("tab");
			await settle();
			expect(picker.screen()).toContain("(all projects)");
			picker.press("tab");
			await settle();
			const rendered = picker.screen();
			expect(rendered).toContain("(current folder)");
			expect(rendered).toContain("/work/repo-wt");
		} finally {
			picker.term.dispose();
		}
	});

	it("returns the full selected session, including its cwd", async () => {
		const remote = createSession("remote", "Remote", "/work/other-project");
		const picker = mountSessionSelector({
			sessions: [createSession("local", "Local", "/work/current")],
			loadAllSessions: async () => ({ sessions: [remote] }),
		});
		try {
			picker.press("tab");
			await settle();
			const picked = picker.enter();
			expect(picked?.path).toBe(remote.path);
			expect(picked?.cwd).toBe("/work/other-project");
		} finally {
			picker.term.dispose();
		}
	});

	it("starts in current-folder scope even when the cwd is empty (#3099)", () => {
		const global = [createSession("remote", "Remote", "/work/other-project")];
		const picker = mountSessionSelector({ sessions: [], loadAllSessions: async () => ({ sessions: global }) });
		try {
			const rendered = picker.screen();
			// The header stays scoped to the cwd so the user is never silently shown
			// other projects' sessions just because the current folder is empty.
			expect(rendered).toContain("(current folder)");
			expect(rendered).not.toContain("(all projects)");
			expect(rendered).not.toContain("other-project");
		} finally {
			picker.term.dispose();
		}
	});

	it("opens directly in all-projects scope and honors the configured recent limit", async () => {
		const sessions = Array.from({ length: 5 }, (_, index) =>
			createSession(`recent-${index}`, `Recent conversation ${index}`, "/work/recent"),
		);
		let loads = 0;
		const picker = mountSessionSelector({
			sessions: [],
			initialScope: "all",
			recentLimit: 3,
			loadAllSessions: async () => {
				loads++;
				return { sessions };
			},
		});
		try {
			await settle();
			const rendered = picker.screen();
			expect(rendered).toContain("(all projects)");
			expect(loads).toBe(1);
			expect(rendered).toContain("Show more (2)");
			expect(rendered).toContain("Recent conversation 0");
			expect(rendered).not.toContain("Recent conversation 4");
		} finally {
			picker.term.dispose();
		}
	});

	it("marks forked child sessions", () => {
		const parent = createSession("root", "Incident", "/work/current");
		const child = createSession("child", "Incident", "/work/current", parent.path);
		const picker = mountSessionSelector({ sessions: [parent, child] });
		try {
			const forkLines = picker
				.screen()
				.split("\n")
				.filter(line => line.includes("fork"));
			expect(forkLines).toHaveLength(1);
		} finally {
			picker.term.dispose();
		}
	});
});
