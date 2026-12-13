/**
 * Resume is a snapshot, not a picker: the indexed-title pre-scan is a subset,
 * so the loader must consume the `complete` promise or older untitled sessions
 * silently disappear until a later refresh.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { TempDir } from "@linxiraos/pi-utils";
import { loadResumeDirectory } from "../src/resume/directory";
import type { SessionInfo } from "../src/session/session-listing";

const tempDirs: TempDir[] = [];

afterEach(() => {
	for (const dir of tempDirs.splice(0)) dir.removeSync();
});

function session(id: string, cwd: string, modified: string): SessionInfo {
	return {
		path: `${cwd}/${id}.jsonl`,
		id,
		cwd,
		created: new Date(modified),
		modified: new Date(modified),
		messageCount: 2,
		assistantTurns: 1,
		size: 10,
		firstMessage: id,
		allMessagesText: id,
	};
}

describe("loadResumeDirectory", () => {
	test("waits for the complete two-pass listing", async () => {
		const temp = TempDir.createSync("@pi-resume-complete-");
		tempDirs.push(temp);
		const cwd = temp.path();
		const indexed = session("indexed", cwd, "2026-12-12T12:00:00Z");
		const older = session("older", cwd, "2026-12-01T12:00:00Z");
		const directory = await loadResumeDirectory({
			agentDir: cwd,
			defaultWorkspace: cwd,
			pinnedIds: new Set(),
			hiddenIds: new Set(),
			listSessions: async () => ({
				sessions: [indexed],
				complete: Promise.resolve([indexed, older]),
			}),
			resolveProject: projectCwd => ({
				projectRoot: projectCwd,
				branch: null,
				isWorktree: false,
				isTopLevel: true,
			}),
		});
		expect(directory.conversations.map(conversation => conversation.id).sort()).toEqual(["indexed", "older"]);
		expect(directory.counts.conversations).toBe(2);
	});
});
