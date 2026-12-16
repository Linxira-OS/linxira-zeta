import { afterEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { SessionManager } from "../../src/session/session-manager";
import { findSessionContinuation } from "../../src/session/session-listing";

const dirs: string[] = [];
afterEach(async () => {
	for (const dir of dirs.splice(0)) await fs.rm(dir, { recursive: true, force: true });
});

function assistant(text: string, timestamp: number): never {
	return {
		role: "assistant",
		content: [{ type: "text", text }],
		stopReason: "stop",
		timestamp,
	} as never;
}

function assistantWithCost(text: string, cost: number, timestamp: number): never {
	return {
		role: "assistant",
		content: [{ type: "text", text }],
		api: "anthropic-messages",
		provider: "anthropic",
		model: "test",
		usage: {
			input: 10,
			output: 5,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 15,
			cost: { input: cost, output: 0, cacheRead: 0, cacheWrite: 0, total: cost },
		},
		stopReason: "stop",
		timestamp,
	} as never;
}

describe("compaction transcript segments", () => {
	it("moves the next segment to a sibling and records continuationOf", async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-segment-"));
		dirs.push(dir);
		const manager = SessionManager.create(dir, dir);
		const oldId = manager.getSessionId();
		const oldFile = manager.getSessionFile();
		if (!oldFile) throw new Error("Expected a session file");
		manager.appendMessage({ role: "user", content: "before compaction", timestamp: Date.now() });
		await manager.flush();
		const nextFile = manager.segmentAfterCompaction();
		expect(nextFile).toBeDefined();
		expect(nextFile).not.toBe(oldFile);
		expect(manager.getSessionFile()).not.toBe(oldFile);
		manager.appendMessage({ role: "user", content: "after compaction", timestamp: Date.now() });
		manager.appendMessage(assistant("continued", Date.now()));
		manager.flushSync();
		const lines = (await fs.readFile(nextFile!, "utf8"))
			.split("\n")
			.filter(Boolean)
			.map(line => JSON.parse(line));
		const header = lines.find(line => line.type === "session");
		expect(header?.continuationOf).toBe(oldId);
		await manager.close?.();
	});

	it("carries the compaction count across segment rotations", async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-segment-count-"));
		dirs.push(dir);
		const manager = SessionManager.create(dir, dir);
		const user = manager.appendMessage({ role: "user", content: "first", timestamp: Date.now() });
		manager.appendCompaction("summary one", undefined, user, 1000);
		await manager.flush();
		expect(manager.getCompactionCount()).toBe(1);
		manager.segmentAfterCompaction();
		const secondUser = manager.appendMessage({ role: "user", content: "second", timestamp: Date.now() });
		manager.appendCompaction("summary two", undefined, secondUser, 1000);
		await manager.flush();
		expect(manager.getCompactionCount()).toBe(2);
		if (!manager.getSessionFile()) throw new Error("Expected a current segment");
		manager.segmentAfterCompaction();
		const latestFile = manager.getSessionFile();
		if (!latestFile) throw new Error("Expected the latest segment");
		manager.appendMessage({ role: "user", content: "third segment", timestamp: Date.now() });
		await manager.ensureOnDisk();
		await manager.flush();
		await manager.close?.();

		// The later segment contains only the latest compaction entry; the
		// header base keeps the status line at 2, not 1.
		const reopened = await SessionManager.open(latestFile);
		expect(reopened.getCompactionCount()).toBe(2);
		await reopened.close?.();
	});

	it("preserves cumulative usage and live compaction counts across rotations and legacy reopen", async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-segment-usage-"));
		dirs.push(dir);
		const manager = SessionManager.create(dir, dir);
		const firstUser = manager.appendMessage({ role: "user", content: "first", timestamp: 1 });
		manager.appendMessage(assistantWithCost("first answer", 6, 2));
		manager.appendCompaction("summary one", undefined, firstUser, 1000);
		await manager.flush();
		expect(manager.getUsageStatistics().cost).toBeCloseTo(6, 8);
		manager.segmentAfterCompaction();
		expect(manager.getCompactionCount()).toBe(1);

		const secondUser = manager.appendMessage({ role: "user", content: "second", timestamp: 3 });
		manager.appendMessage(assistantWithCost("second answer", 7, 4));
		manager.appendCompaction("summary two", undefined, secondUser, 1000);
		await manager.flush();
		expect(manager.getUsageStatistics().cost).toBeCloseTo(13, 8);
		// The live index still holds the discarded prefix; rotation must not
		// double-count its compactions before persisting the new header base.
		expect(manager.getCompactionCount()).toBe(2);
		manager.segmentAfterCompaction();
		expect(manager.getCompactionCount()).toBe(2);
		const latestFile = manager.getSessionFile();
		if (!latestFile) throw new Error("Expected the latest segment");
		manager.appendMessage(assistantWithCost("third answer", 3, 5));
		await manager.flush();
		expect(manager.getUsageStatistics().cost).toBeCloseTo(16, 8);
		await manager.close?.();

		const reopened = await SessionManager.open(latestFile);
		try {
			expect(reopened.getUsageStatistics().cost).toBeCloseTo(16, 8);
			expect(reopened.getCompactionCount()).toBe(2);
		} finally {
			await reopened.close();
		}

		// Simulate a pre-usageBase continuation chain: the legacy fallback
		// walks ancestors and de-duplicates copied tail entries.
		for (const name of await fs.readdir(dir)) {
			if (!name.endsWith(".jsonl")) continue;
			const file = path.join(dir, name);
			const lines = (await fs.readFile(file, "utf8")).split("\n").filter(Boolean);
			const rewritten = lines.map(line => {
				const parsed = JSON.parse(line) as Record<string, unknown>;
				if (parsed.type === "session") delete parsed.usageBase;
				return JSON.stringify(parsed);
			});
			await fs.writeFile(file, `${rewritten.join("\n")}\n`);
		}
		const legacy = await SessionManager.open(latestFile);
		try {
			expect(legacy.getUsageStatistics().cost).toBeCloseTo(16, 8);
			expect(legacy.getCompactionCount()).toBe(2);
		} finally {
			await legacy.close();
		}
	});

	it("carries source usage and compaction baselines into forks and honors cost reset", async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-segment-fork-"));
		dirs.push(dir);
		const manager = SessionManager.create(dir, dir);
		const firstUser = manager.appendMessage({ role: "user", content: "first", timestamp: 1 });
		manager.appendMessage(assistantWithCost("first answer", 6, 2));
		manager.appendCompaction("summary one", undefined, firstUser, 1000);
		await manager.flush();
		manager.segmentAfterCompaction();
		const secondUser = manager.appendMessage({ role: "user", content: "second", timestamp: 3 });
		manager.appendMessage(assistantWithCost("second answer", 7, 4));
		manager.appendCompaction("summary two", undefined, secondUser, 1000);
		await manager.flush();
		manager.segmentAfterCompaction();
		await manager.ensureOnDisk();
		const sourceFile = manager.getSessionFile();
		if (!sourceFile) throw new Error("Expected the source segment");
		await manager.close?.();

		const preserved = await SessionManager.forkFrom(sourceFile, dir, path.join(dir, "keep"), undefined, {
			suppressBreadcrumb: true,
			copyArtifacts: false,
		});
		try {
			expect(preserved.getUsageStatistics().cost).toBeCloseTo(13, 8);
			expect(preserved.getCompactionCount()).toBe(2);
		} finally {
			await preserved.close();
		}

		const reset = await SessionManager.forkFrom(sourceFile, dir, path.join(dir, "reset"), undefined, {
			suppressBreadcrumb: true,
			copyArtifacts: false,
			resetInheritedCost: true,
		});
		try {
			expect(reset.getUsageStatistics().cost).toBe(0);
			expect(reset.getUsageStatistics().totalTokens).toBe(30);
			expect(reset.getCompactionCount()).toBe(2);
		} finally {
			await reset.close();
		}
	});

	it("writes only the post-compaction tail and leaves the old segment intact", async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), "zeta-segment-tail-"));
		dirs.push(dir);
		const manager = SessionManager.create(dir, dir);
		const oldId = manager.getSessionId();
		const oldFile = manager.getSessionFile();
		if (!oldFile) throw new Error("Expected a session file");
		let clock = Date.now();

		for (let index = 0; index < 24; index++) {
			manager.appendMessage({
				role: "user",
				content: `discarded-prefix-${index} ${"D".repeat(2048)}`,
				timestamp: ++clock,
			});
		}
		const retainedId = manager.appendMessage({
			role: "user",
			content: `retained-tail marker ${"R".repeat(256)}`,
			timestamp: ++clock,
		});
		manager.appendMessage(assistant("pre-compaction answer", ++clock));
		await manager.flush();

		const compactionId = manager.appendCompaction("compaction summary marker", undefined, retainedId, 50_000);
		await manager.flush();
		const oldBytes = await fs.readFile(oldFile, "utf8");
		const oldSize = Buffer.byteLength(oldBytes, "utf8");

		const nextFile = manager.segmentAfterCompaction();
		if (!nextFile) throw new Error("Expected a sibling segment");
		manager.appendMessage({ role: "user", content: "post-compaction marker", timestamp: ++clock });
		manager.appendMessage(assistant("continued after the segment", ++clock));
		manager.flushSync();

		const lines = (await fs.readFile(nextFile, "utf8"))
			.split("\n")
			.filter(Boolean)
			.map(line => JSON.parse(line));
		const headerIndex = lines.findIndex(line => line.type === "session");
		expect(headerIndex).toBeGreaterThanOrEqual(0);
		const header = lines[headerIndex]!;
		expect(header.id).not.toBe(oldId);
		expect(header.parentSession).toBe(oldId);
		expect(header.continuationOf).toBe(oldId);

		// The new file starts at the compaction's retained boundary: the whole
		// discarded prefix exists only in the previous segment.
		const entries = lines.slice(headerIndex + 1);
		const serialized = JSON.stringify(entries);
		expect(serialized).not.toContain("discarded-prefix-");
		expect(serialized).toContain("retained-tail marker");
		expect(serialized).toContain("compaction summary marker");
		expect(serialized).toContain("post-compaction marker");
		expect(serialized).toContain("continued after the segment");
		expect(entries[0]?.id).toBe(retainedId);
		expect(entries.some(entry => entry.id === compactionId)).toBe(true);

		// The live journal keeps the prefix for context/stats; only persistence is
		// segmented.
		const live = JSON.stringify(manager.getEntries());
		expect(live).toContain("discarded-prefix-0");
		expect(live).toContain("discarded-prefix-23");

		// The old file remains the previous segment, untouched by later writes.
		expect(await fs.readFile(oldFile, "utf8")).toBe(oldBytes);
		const newSize = (await fs.stat(nextFile)).size;
		expect(newSize).toBeLessThan(oldSize / 4);

		// Resume-by-old-file follows the continuation to the new segment.
		const continuation = await findSessionContinuation(oldFile);
		expect(continuation?.session.path).toBe(nextFile);

		// The segment is self-contained enough to open: it keeps the compaction
		// summary and its retained tail, and never resurrects the discarded
		// prefix from the live journal.
		const resumed = await SessionManager.open(nextFile, dir);
		try {
			const reopened = JSON.stringify(resumed.getEntries());
			expect(reopened).not.toContain("discarded-prefix-");
			expect(reopened).toContain("retained-tail marker");
			expect(reopened).toContain("compaction summary marker");
			expect(resumed.getBranch().some(entry => entry.type === "compaction")).toBe(true);
		} finally {
			await resumed.close();
		}

		await manager.close();
	});
});
