import { describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils";
import { readSessionInfo } from "./session-listing";
import { SessionManager } from "./session-manager";
import { FileSessionStorage } from "./session-storage";

function userMessage(text: string) {
	return { role: "user" as const, content: text, timestamp: Date.now() };
}

async function makeManager(root: string) {
	const cwd = path.join(root, "project");
	const sessionDir = path.join(root, "sessions");
	await fs.mkdir(cwd, { recursive: true });
	await fs.mkdir(sessionDir, { recursive: true });
	const manager = SessionManager.create(cwd, sessionDir, new FileSessionStorage(), {
		superagent: { role: "router", threadId: "thr_0000aaaa" },
	});
	return { manager, sessionDir, cwd };
}

describe("session super-agent lineage", () => {
	it("fork keeps the role stamp and records the parent id and fork point", async () => {
		using tempDir = TempDir.createSync("@omp-sa-lineage-");
		const { manager } = await makeManager(tempDir.path());
		manager.appendMessage(userMessage("first"));
		manager.appendMessage(userMessage("second"));
		const sourceId = manager.getHeader()!.id;
		const leafId = manager.getLeafId()!;

		const forked = await manager.fork();
		expect(forked).toBeDefined();
		const header = manager.getHeader()!;
		expect(header.superagent).toEqual({ role: "router", threadId: "thr_0000aaaa" });
		expect(header.parentSessionId).toBe(sourceId);
		expect(header.forkPointEntryId).toBe(leafId);
		expect(header.id).not.toBe(sourceId);
	});

	it("a branched session records the branch point and preserves the stamp", async () => {
		using tempDir = TempDir.createSync("@omp-sa-lineage-");
		const { manager } = await makeManager(tempDir.path());
		const firstId = manager.appendMessage(userMessage("first"));
		manager.appendMessage(userMessage("second"));
		const sourceId = manager.getHeader()!.id;

		const branchFile = manager.createBranchedSession(firstId);
		expect(branchFile).toBeDefined();
		const branch = await SessionManager.open(branchFile!, undefined, new FileSessionStorage(), {
			suppressBreadcrumb: true,
		});
		const header = branch.getHeader()!;
		expect(header.superagent).toEqual({ role: "router", threadId: "thr_0000aaaa" });
		expect(header.parentSessionId).toBe(sourceId);
		expect(header.forkPointEntryId).toBe(firstId);
		expect(header.parentSession).toBe(manager.sessionFile);
	});

	it("newSession inherits the role stamp when the caller passes none", async () => {
		using tempDir = TempDir.createSync("@omp-sa-lineage-");
		const { manager } = await makeManager(tempDir.path());
		manager.appendMessage(userMessage("first"));
		const previousId = manager.getHeader()!.id;

		await manager.newSession();
		const header = manager.getHeader()!;
		expect(header.id).not.toBe(previousId);
		expect(header.superagent).toEqual({ role: "router", threadId: "thr_0000aaaa" });
		expect(header.parentSessionId).toBeUndefined();
		expect(header.forkPointEntryId).toBeUndefined();
	});

	it("session listings surface the stamp and fork lineage", async () => {
		using tempDir = TempDir.createSync("@omp-sa-lineage-");
		const { manager } = await makeManager(tempDir.path());
		manager.appendMessage(userMessage("first"));
		const parentId = manager.getHeader()!.id;
		const leafId = manager.getLeafId()!;
		await manager.fork();
		const forkFile = manager.sessionFile!;

		const info = await readSessionInfo(forkFile);
		expect(info?.superagent).toEqual({ role: "router", threadId: "thr_0000aaaa" });
		expect(info?.parentSessionId).toBe(parentId);
		expect(info?.forkPointEntryId).toBe(leafId);
	});
});
