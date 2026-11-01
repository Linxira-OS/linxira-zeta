import { describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils";
import { diffSessionFiles } from "./fork-diff";
import { CURRENT_SESSION_VERSION, type SessionHeader } from "./session-entries";

interface RawEntry {
	type: "message";
	id: string;
	parentId: string | null;
	timestamp: string;
	message: { role: "user"; content: string; timestamp: number };
}

function header(id: string, cwd: string): SessionHeader {
	return { type: "session", version: CURRENT_SESSION_VERSION, id, timestamp: new Date().toISOString(), cwd };
}

function entry(id: string, parentId: string | null, content: string): RawEntry {
	return {
		type: "message",
		id,
		parentId,
		timestamp: new Date().toISOString(),
		message: { role: "user", content, timestamp: Date.now() },
	};
}

async function writeSession(file: string, h: SessionHeader, entries: RawEntry[]): Promise<void> {
	await fs.mkdir(path.dirname(file), { recursive: true });
	await Bun.write(file, `${[h, ...entries].map(record => JSON.stringify(record)).join("\n")}\n`);
}

describe("diffSessionFiles", () => {
	it("reports a fork's shared entries, its own entries, and the branch point", async () => {
		using tempDir = TempDir.createSync("@omp-sa-forkdiff-");
		const cwd = tempDir.path();
		const aFile = path.join(cwd, "a.jsonl");
		const bFile = path.join(cwd, "b.jsonl");
		const h = header("sess-a", cwd);
		await writeSession(aFile, h, [entry("e1", null, "one"), entry("e2", "e1", "two")]);
		await writeSession(bFile, { ...h, id: "sess-b", parentSessionId: "sess-a" }, [
			entry("e1", null, "one"),
			entry("e2", "e1", "two"),
			entry("e3", "e2", "three"),
		]);

		const diff = await diffSessionFiles(aFile, bFile);
		expect(diff.commonAncestorEntryId).toBe("e2");
		expect(diff.aOnly).toEqual([]);
		expect(diff.bOnly.map(item => item.id)).toEqual(["e3"]);
		expect(diff.changed).toEqual([]);
	});

	it("finds the shared ancestor across divergent branches and reports both sides", async () => {
		using tempDir = TempDir.createSync("@omp-sa-forkdiff-");
		const cwd = tempDir.path();
		const aFile = path.join(cwd, "a.jsonl");
		const bFile = path.join(cwd, "b.jsonl");
		await writeSession(aFile, header("sess-a", cwd), [entry("e1", null, "one"), entry("a2", "e1", "a two")]);
		await writeSession(bFile, header("sess-b", cwd), [entry("e1", null, "one"), entry("b2", "e1", "b two")]);

		const diff = await diffSessionFiles(aFile, bFile);
		expect(diff.commonAncestorEntryId).toBe("e1");
		expect(diff.aOnly.map(item => item.id)).toEqual(["a2"]);
		expect(diff.bOnly.map(item => item.id)).toEqual(["b2"]);
	});

	it("flags entries present on both sides with different content", async () => {
		using tempDir = TempDir.createSync("@omp-sa-forkdiff-");
		const cwd = tempDir.path();
		const aFile = path.join(cwd, "a.jsonl");
		const bFile = path.join(cwd, "b.jsonl");
		await writeSession(aFile, header("sess-a", cwd), [entry("e1", null, "original")]);
		await writeSession(bFile, header("sess-b", cwd), [entry("e1", null, "rewritten")]);

		const diff = await diffSessionFiles(aFile, bFile);
		expect(diff.changed.map(item => item.id)).toEqual(["e1"]);
		expect(diff.commonAncestorEntryId).toBe("e1");
		expect(diff.aOnly).toEqual([]);
		expect(diff.bOnly).toEqual([]);
	});

	it("reports no ancestor for unrelated sessions", async () => {
		using tempDir = TempDir.createSync("@omp-sa-forkdiff-");
		const cwd = tempDir.path();
		const aFile = path.join(cwd, "a.jsonl");
		const bFile = path.join(cwd, "b.jsonl");
		await writeSession(aFile, header("sess-a", cwd), [entry("a1", null, "a")]);
		await writeSession(bFile, header("sess-b", cwd), [entry("b1", null, "b")]);

		const diff = await diffSessionFiles(aFile, bFile);
		expect(diff.commonAncestorEntryId).toBeNull();
		expect(diff.aOnly.map(item => item.id)).toEqual(["a1"]);
		expect(diff.bOnly.map(item => item.id)).toEqual(["b1"]);
	});
});
