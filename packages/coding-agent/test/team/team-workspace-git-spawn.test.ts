import { describe, expect, test } from "bun:test";
import { runTeamGit, type TeamGitSpawner } from "../../src/team/workspace";

describe("runTeamGit", () => {
	test("spawns git with windowsHide so team worktree commands never open a console", async () => {
		const calls: Array<{ cmd: string[]; options: Record<string, unknown> }> = [];
		const spawn: TeamGitSpawner = (cmd, options) => {
			calls.push({ cmd, options });
			return {
				stdout: new Response("ok\n").body,
				stderr: new Response("warn\n").body,
				exited: Promise.resolve(0),
			};
		};

		const result = await runTeamGit(["-C", "/repo", "worktree", "add", "/wt", "HEAD"], "/parent", spawn);

		expect(result).toEqual({ code: 0, stdout: "ok\n", stderr: "warn\n" });
		expect(calls).toEqual([
			{
				cmd: ["git", "-C", "/repo", "worktree", "add", "/wt", "HEAD"],
				options: { cwd: "/parent", stdout: "pipe", stderr: "pipe", windowsHide: true },
			},
		]);
	});
});
