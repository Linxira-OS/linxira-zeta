import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ArchiveReplay, ArchiveReplayFile } from "@linxiraos/zeta/archive/replay";
import { createArchivePrelude } from "@linxiraos/zeta/archive/prelude-definition";
import { Settings } from "@linxiraos/zeta/config/settings";
import { sessionDirForCwd } from "@linxiraos/zeta/session/session-paths";
import type { ToolSession } from "@linxiraos/zeta/tools";
import { getConfigRootDir, removeSyncWithRetries, setAgentDir } from "@linxiraos/pi-utils";

const originalAgentDir = process.env.ZETA_CODING_AGENT_DIR;
let root: string;
let app: string;

function stamp(seconds: number): string {
	return new Date(Date.UTC(2024, 5, 1, 10, 0, seconds)).toISOString();
}

function messageEntry(
	id: string,
	parentId: string | null,
	time: string,
	message: Record<string, unknown>,
	extra: Record<string, unknown> = {},
): Record<string, unknown> {
	return {
		type: "message",
		id,
		parentId,
		timestamp: time,
		message: { timestamp: Date.parse(time), ...message },
		...extra,
	};
}

function user(id: string, parentId: string | null, time: string, text: string): Record<string, unknown> {
	return messageEntry(id, parentId, time, { role: "user", content: text });
}

function assistant(
	id: string,
	parentId: string | null,
	time: string,
	content: unknown[],
	extra: Record<string, unknown> = {},
): Record<string, unknown> {
	return messageEntry(
		id,
		parentId,
		time,
		{
			role: "assistant",
			content,
			api: "test",
			provider: "test",
			model: "model-a",
			usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { total: 0 } },
			stopReason: "stop",
		},
		extra,
	);
}

function toolCall(id: string, name: string, args: Record<string, unknown>): Record<string, unknown> {
	return { type: "toolCall", id, name, arguments: args };
}

function toolResult(
	id: string,
	parentId: string | null,
	time: string,
	callId: string,
	tool: string,
	options: { details?: unknown; isError?: boolean; text?: string } = {},
): Record<string, unknown> {
	return messageEntry(id, parentId, time, {
		role: "toolResult",
		toolCallId: callId,
		toolName: tool,
		content: [{ type: "text", text: options.text ?? "ok" }],
		isError: options.isError ?? false,
		...(options.details === undefined ? {} : { details: options.details }),
	});
}

function segmentFile(stampText: string, id: string): string {
	const safe = stampText.replace(/[:.]/g, "-");
	return path.join(sessionDirForCwd(app), `${safe}_${id}.jsonl`);
}

function writeSegment(file: string, header: Record<string, unknown>, entries: Record<string, unknown>[]): string {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const lines = [
		JSON.stringify({ type: "session", version: 4, cwd: app, timestamp: stamp(0), ...header }),
		...entries.map(entry => JSON.stringify(entry)),
	];
	fs.writeFileSync(file, `${lines.join("\n")}\n`);
	const last = entries.at(-1)?.timestamp;
	const mtime = new Date(typeof last === "string" ? last : stamp(0));
	fs.utimesSync(file, mtime, mtime);
	return file;
}

async function replay(params: Record<string, unknown>): Promise<ArchiveReplay> {
	const session = { cwd: app, settings: Settings.isolated() } as unknown as ToolSession;
	const result = await createArchivePrelude(session).invoke(
		{ action: "replay", ...params },
		{ session, toolCallId: "archive-replay-test" },
	);
	return result.details as ArchiveReplay;
}

function fileByPath(records: ArchiveReplay, suffix: string): ArchiveReplayFile | undefined {
	return records.files.find(file => file.path === path.resolve(app, suffix));
}

beforeEach(() => {
	root = fs.mkdtempSync(path.join(os.tmpdir(), "omp-archive-replay-"));
	app = path.join(root, "app");
	fs.mkdirSync(app, { recursive: true });
	setAgentDir(path.join(root, "agent"));
});

afterEach(() => {
	if (originalAgentDir) {
		setAgentDir(originalAgentDir);
	} else {
		setAgentDir(path.join(getConfigRootDir(), "agent"));
		delete process.env.ZETA_CODING_AGENT_DIR;
	}
	if (process.platform === "win32") {
		try {
			fs.rmSync(root, { recursive: true, force: true });
		} catch {}
	} else {
		removeSyncWithRetries(root);
	}
});

describe("archive.replay", () => {
	it("describes replay status and rejects unknown options", async () => {
		const session = { cwd: app, settings: Settings.isolated() } as unknown as ToolSession;
		const prelude = createArchivePrelude(session);
		expect(
			prelude.status?.(
				{ action: "replay", id: "abc" },
				{ content: [{ type: "text", text: "" }], details: undefined },
			),
		).toBe("archive.replay(abc)");
		await expect(
			prelude.invoke({ action: "replay", id: "abc", limit: 1 }, { session, toolCallId: "archive-replay-test" }),
		).rejects.toThrow("invalid arguments");
	});

	it("merges continuation segments by canonical id or path and dedupes retained entries", async () => {
		const seg1Id = `conv-root-${crypto.randomUUID()}`;
		const seg2Id = `conv-next-${crypto.randomUUID()}`;
		const conversationId = `conversation-${crypto.randomUUID()}`;
		const file1 = segmentFile(stamp(0), seg1Id);
		const file2 = segmentFile(stamp(10), seg2Id);
		const retained = [
			user("u1", null, stamp(1), "start"),
			assistant("a1", "u1", stamp(2), [toolCall("c1", "write", { path: "notes/a.txt", content: "one" })]),
			toolResult("r1", "a1", stamp(3), "c1", "write", { details: {} }),
		];
		const label = {
			type: "label",
			id: "label1",
			parentId: "r1",
			timestamp: stamp(3),
			label: "checkpoint",
		};
		writeSegment(file1, { id: seg1Id, conversationId, createdAt: stamp(0) }, [...retained, label]);
		writeSegment(
			file2,
			{ id: seg2Id, conversationId, createdAt: stamp(0), continuationOf: seg1Id, timestamp: stamp(10) },
			[
				// Retained history is copied into the continuation; deduping must keep one write operation.
				...retained,
				label,
				user("u2", "label1", stamp(11), "continue"),
				assistant("a2", "u2", stamp(12), [
					toolCall("c2", "edit", {
						path: "notes/a.txt",
						old_string: "one",
						new_string: "two",
					}),
				]),
				toolResult("r2", "a2", stamp(13), "c2", "edit", {
					details: { path: path.resolve(app, "notes/a.txt"), op: "update", newText: "two" },
				}),
			],
		);

		const byCanonical = await replay({ id: conversationId });
		expect(byCanonical.session).toBe(conversationId);
		expect(byCanonical.segments).toEqual([file1, file2]);
		const file = fileByPath(byCanonical, "notes/a.txt");
		expect(file?.status).toBe("complete");
		expect(file?.content).toBe("two");
		expect(file?.operations.map(operation => [operation.callId, operation.tool, operation.status])).toEqual([
			["c1", "write", "applied"],
			["c2", "edit", "applied"],
		]);

		// Naming the older segment (by id prefix or path) follows forward to the newest copy.
		const byOldPrefix = await replay({ id: seg1Id.slice(0, 12) });
		expect(byOldPrefix.segments).toEqual([file1, file2]);
		expect(fileByPath(byOldPrefix, "notes/a.txt")?.content).toBe("two");
		const byOldPath = await replay({ id: file1 });
		expect(byOldPath.segments).toEqual([file1, file2]);
		expect(byOldPath.session).toBe(conversationId);
		const byNewPath = await replay({ id: file2 });
		expect(byNewPath.segments).toEqual([file1, file2]);
		expect(fileByPath(byNewPath, "notes/a.txt")?.content).toBe("two");
	});

	it("never includes thinking, reply, or result text in records or the text rendering", async () => {
		const segId = `think-${crypto.randomUUID()}`;
		const file = segmentFile(stamp(0), segId);
		writeSegment(file, { id: segId, conversationId: segId, createdAt: stamp(0) }, [
			user("u1", null, stamp(1), "SECRET_USER_TEXT"),
			assistant("a1", "u1", stamp(2), [
				{ type: "thinking", thinking: "SECRET_THINKING_BLOCK" },
				{ type: "text", text: "SECRET_REPLY_BLOCK" },
				toolCall("c1", "write", { path: "visible.txt", content: "visible content" }),
			]),
			toolResult("r1", "a1", stamp(3), "c1", "write", { text: "SECRET_RESULT_TEXT" }),
		]);
		const session = { cwd: app, settings: Settings.isolated() } as unknown as ToolSession;
		const result = await createArchivePrelude(session).invoke(
			{ action: "replay", id: segId },
			{ session, toolCallId: "archive-replay-test" },
		);
		const serialized = JSON.stringify(result.details);
		const text = result.content[0]?.type === "text" ? result.content[0].text : "";
		for (const secret of ["SECRET_THINKING_BLOCK", "SECRET_REPLY_BLOCK", "SECRET_RESULT_TEXT", "SECRET_USER_TEXT"]) {
			expect(serialized).not.toContain(secret);
			expect(text).not.toContain(secret);
		}
		expect(serialized).toContain("visible content");
	});

	it("reconstructs writes and edits from authoritative result details, keeping failed edits from changing content", async () => {
		const segId = `edit-${crypto.randomUUID()}`;
		const file = segmentFile(stamp(0), segId);
		const absA = path.resolve(app, "a.txt");
		const absB = path.resolve(app, "b.txt");
		const absC = path.resolve(app, "c.txt");
		const absD = path.resolve(app, "moved/d.txt");
		const absE = path.resolve(app, "e.txt");
		const absX = path.resolve(app, "x.txt");
		const absY = path.resolve(app, "y.txt");
		writeSegment(file, { id: segId, conversationId: segId, createdAt: stamp(0) }, [
			user("u1", null, stamp(1), "work"),
			assistant("a1", "u1", stamp(2), [
				toolCall("c1", "write", { path: "a.txt", content: "v1" }),
				toolCall("c2", "write", { path: "b.txt", content: "bee" }),
				toolCall("c3", "write", { path: "c.txt", content: "cee" }),
				toolCall("c4", "write", { path: "e.txt", content: "old" }),
				toolCall("c5", "write", { path: "x.txt", content: "x0" }),
				toolCall("c6", "write", { path: "y.txt", content: "y0" }),
			]),
			toolResult("r1", "a1", stamp(3), "c1", "write"),
			toolResult("r2", "r1", stamp(4), "c2", "write"),
			toolResult("r3", "r2", stamp(5), "c3", "write"),
			toolResult("r4", "r3", stamp(6), "c4", "write"),
			toolResult("r5", "r4", stamp(7), "c5", "write"),
			toolResult("r6", "r5", stamp(8), "c6", "write"),
			assistant("a2", "r6", stamp(9), [
				toolCall("c7", "edit", { path: "a.txt", old_string: "v1", new_string: "v2" }),
				toolCall("c8", "edit", { path: "a.txt", old_string: "v2", new_string: "broken" }),
				toolCall("c9", "edit", { path: "b.txt", old_string: "bee", new_string: "gone" }),
				toolCall("c10", "edit", { path: "c.txt", old_string: "cee", new_string: "dee" }),
				toolCall("c11", "edit", { path: "e.txt", old_string: "old", new_string: "partial" }),
				toolCall("c12", "edit", {
					path: "x.txt",
					edits: [{ op: "update", diff: "@@\n-x0\n+x1\n" }],
				}),
			]),
			toolResult("r7", "a2", stamp(10), "c7", "edit", { details: { path: absA, op: "update", newText: "v2" } }),
			toolResult("r8", "r7", stamp(11), "c8", "edit", { isError: true, text: "edit failed" }),
			toolResult("r9", "r8", stamp(12), "c9", "edit", { details: { path: absB, op: "delete" } }),
			toolResult("r10", "r9", stamp(13), "c10", "edit", {
				details: { path: absD, sourcePath: absC, move: absD, op: "update", newText: "dee" },
			}),
			toolResult("r11", "r10", stamp(14), "c11", "edit", {
				isError: true,
				details: { path: absE, op: "update", newText: "partial" },
			}),
			toolResult("r12", "r11", stamp(15), "c12", "edit", {
				details: {
					perFileResults: [
						{ path: absX, op: "update", newText: "x1" },
						{ path: absY, op: "delete" },
					],
				},
			}),
		]);

		const records = await replay({ id: segId });
		const a = fileByPath(records, "a.txt")!;
		expect([a.status, a.content]).toEqual(["complete", "v2"]);
		expect(a.operations.map(operation => operation.status)).toEqual(["applied", "applied", "failed"]);
		const b = fileByPath(records, "b.txt")!;
		expect([b.status, b.content, b.bytes]).toEqual(["deleted", null, null]);
		expect(b.operations.at(-1)?.status).toBe("applied");
		const c = fileByPath(records, "c.txt")!;
		expect([c.status, c.content]).toEqual(["deleted", null]);
		const d = fileByPath(records, "moved/d.txt")!;
		expect([d.status, d.content]).toEqual(["complete", "dee"]);
		expect(d.operations.at(-1)?.note).toContain("moved from");
		const e = fileByPath(records, "e.txt")!;
		expect([e.status, e.content]).toEqual(["complete", "partial"]);
		expect(e.operations.at(-1)?.status).toBe("partial");
		const x = fileByPath(records, "x.txt")!;
		expect([x.status, x.content]).toEqual(["complete", "x1"]);
		const y = fileByPath(records, "y.txt")!;
		expect([y.status, y.content]).toEqual(["deleted", null]);
	});

	it("excludes abandoned branches and rewind leftovers selected off the active leaf", async () => {
		const segId = `branch-${crypto.randomUUID()}`;
		const file = segmentFile(stamp(0), segId);
		writeSegment(file, { id: segId, conversationId: segId, createdAt: stamp(0) }, [
			user("u1", null, stamp(1), "start"),
			assistant("a1", "u1", stamp(2), [toolCall("c1", "write", { path: "active.txt", content: "one" })]),
			toolResult("r1", "a1", stamp(3), "c1", "write"),
			// A branch that was abandoned: parented to u1 rather than continuing r1.
			assistant("a-old", "u1", stamp(4), [toolCall("c-old", "write", { path: "abandoned.txt", content: "nope" })]),
			toolResult("r-old", "a-old", stamp(5), "c-old", "write"),
			assistant("a-active", "r1", stamp(7), [
				toolCall("c2", "edit", { path: "active.txt", old_string: "one", new_string: "two" }),
			]),
			toolResult("r2", "a-active", stamp(8), "c2", "edit", {
				details: { path: path.resolve(app, "active.txt"), op: "update", newText: "two" },
			}),
			// An entry written off the active branch, restoring the active leaf it captured.
			assistant("a-off", "r2", stamp(9), [toolCall("c-off", "write", { path: "offbranch.txt", content: "nope" })], {
				activeLeafId: "r2",
			}),
		]);
		const records = await replay({ id: segId });
		const active = fileByPath(records, "active.txt")!;
		expect(active.content).toBe("two");
		expect(active.operations.map(operation => operation.callId)).toEqual(["c1", "c2"]);
		expect(fileByPath(records, "abandoned.txt")).toBeUndefined();
		expect(fileByPath(records, "offbranch.txt")).toBeUndefined();
	});

	it("records bash, ssh_exec, and eval as dry-run commands without executing any side effect", async () => {
		const segId = `cmd-${crypto.randomUUID()}`;
		const file = segmentFile(stamp(0), segId);
		const sentinel = path.join(root, "sentinel.txt");
		const command = `touch "${sentinel}"`;
		writeSegment(file, { id: segId, conversationId: segId, createdAt: stamp(0) }, [
			user("u1", null, stamp(1), "run"),
			assistant("a1", "u1", stamp(2), [
				toolCall("b1", "bash", { command }),
				toolCall("s1", "ssh_exec", { host: "build-box", command: "systemctl restart app" }),
				toolCall("e1", "eval", { language: "js", code: "1 + 1" }),
				toolCall("b2", "bash", { command: "false" }),
			]),
			toolResult("r1", "a1", stamp(3), "b1", "bash", { isError: false }),
			toolResult("r2", "r1", stamp(4), "s1", "ssh_exec", { isError: false }),
			toolResult("r3", "r2", stamp(5), "e1", "eval", { isError: false }),
			toolResult("r4", "r3", stamp(6), "b2", "bash", { isError: true }),
		]);
		const records = await replay({ id: segId });
		expect(records.files).toEqual([]);
		expect(records.commands).toEqual([
			{
				tool: "bash",
				command,
				host: null,
				at: stamp(2),
				entry: "a1",
				callId: "b1",
				status: "dry-run",
				isError: false,
			},
			{
				tool: "ssh_exec",
				command: "systemctl restart app",
				host: "build-box",
				at: stamp(2),
				entry: "a1",
				callId: "s1",
				status: "dry-run",
				isError: false,
			},
			{
				tool: "eval",
				command: "1 + 1",
				host: null,
				at: stamp(2),
				entry: "a1",
				callId: "e1",
				status: "dry-run",
				isError: false,
			},
			{
				tool: "bash",
				command: "false",
				host: null,
				at: stamp(2),
				entry: "a1",
				callId: "b2",
				status: "dry-run",
				isError: true,
			},
		]);
		expect(fs.existsSync(sentinel)).toBe(false);
	});

	it("filters files, operations, and commands by the window while content reflects the full branch", async () => {
		const segId = `window-${crypto.randomUUID()}`;
		const file = segmentFile(stamp(0), segId);
		writeSegment(file, { id: segId, conversationId: segId, createdAt: stamp(0) }, [
			user("u1", null, stamp(1), "work"),
			assistant("a1", "u1", stamp(2), [
				toolCall("c1", "write", { path: "early.txt", content: "early" }),
				toolCall("c2", "write", { path: "main.txt", content: "hello world" }),
				toolCall("c3", "bash", { command: "echo early" }),
			]),
			toolResult("r1", "a1", stamp(3), "c1", "write"),
			toolResult("r2", "r1", stamp(4), "c2", "write"),
			toolResult("r3", "r2", stamp(5), "c3", "bash"),
			assistant("a2", "r3", stamp(6), [
				toolCall("c4", "edit", { path: "main.txt", old_string: "hello", new_string: "goodbye" }),
				toolCall("c5", "bash", { command: "echo late" }),
			]),
			toolResult("r4", "a2", stamp(7), "c4", "edit"),
			toolResult("r5", "r4", stamp(8), "c5", "bash"),
		]);

		const records = await replay({ id: segId, since: stamp(6), until: stamp(9) });
		// early.txt was only touched before the window; main.txt keeps content from the full branch.
		expect(fileByPath(records, "early.txt")).toBeUndefined();
		const main = fileByPath(records, "main.txt")!;
		expect(main.content).toBe("goodbye world");
		expect(main.operations.map(operation => operation.callId)).toEqual(["c4"]);
		expect(records.commands.map(command => command.command)).toEqual(["echo late"]);
		// until is exclusive: the edit at stamp(6) is outside this window.
		const earlier = await replay({ id: segId, until: stamp(6) });
		expect(earlier.commands.map(command => command.command)).toEqual(["echo early"]);
		const mainEarlier = fileByPath(earlier, "main.txt")!;
		expect(mainEarlier.content).toBe("goodbye world");
		expect(mainEarlier.operations.map(operation => operation.callId)).toEqual(["c2"]);
	});

	it("falls back to simple replace when details are absent and marks pruned or unknown edits partial", async () => {
		const segId = `fallback-${crypto.randomUUID()}`;
		const file = segmentFile(stamp(0), segId);
		const absB = path.resolve(app, "b.txt");
		const absD = path.resolve(app, "d.txt");
		writeSegment(file, { id: segId, conversationId: segId, createdAt: stamp(0) }, [
			user("u1", null, stamp(1), "edit"),
			assistant("a1", "u1", stamp(2), [
				toolCall("w1", "write", { path: "a.txt", content: "alpha beta alpha" }),
				toolCall("w2", "write", { path: "b.txt", content: "keep" }),
				toolCall("w3", "write", { path: "d.txt", content: "d0" }),
				toolCall("w4", "write", { path: "c.txt", content: "c0" }),
			]),
			toolResult("r1", "a1", stamp(3), "w1", "write"),
			toolResult("r2", "r1", stamp(4), "w2", "write"),
			toolResult("r3", "r2", stamp(5), "w3", "write"),
			toolResult("r4", "r3", stamp(6), "w4", "write"),
			assistant("a2", "r4", stamp(7), [
				// Details absent, simple replace shape: reconstructs both occurrences.
				toolCall("e1", "edit", {
					path: "a.txt",
					old_string: "alpha",
					new_string: "gamma",
					replace_all: true,
				}),
				// Details absent, simple replace cannot find the old text.
				toolCall("e2", "edit", { path: "a.txt", old_string: "missing", new_string: "nope" }),
				// Pruned hashline edit: never parse or fake its content.
				toolCall("e3", "edit", { input: `[${absB}#ABCD]\n1:1:keep\n` }),
				// ast_edit only exposes touched paths.
				toolCall("e4", "ast_edit", { ops: [{ pat: "a", out: "b" }], paths: ["d.txt"] }),
				// Unknown file-mutating tool carrying a path.
				toolCall("e5", "custom_write", { path: "c.txt" }),
			]),
			toolResult("r5", "a2", stamp(8), "e1", "edit"),
			toolResult("r6", "r5", stamp(9), "e2", "edit"),
			toolResult("r7", "r6", stamp(10), "e3", "edit", {
				details: { path: absB, snapshotsPruned: true },
			}),
			toolResult("r8", "r7", stamp(11), "e4", "ast_edit", {
				details: { files: [absD], fileReplacements: [{ path: absD, count: 1 }] },
			}),
			toolResult("r9", "r8", stamp(12), "e5", "custom_write"),
		]);

		const records = await replay({ id: segId });
		const a = fileByPath(records, "a.txt")!;
		expect(a.status).toBe("partial");
		expect(a.content).toBe("gamma beta gamma");
		expect(a.operations.map(operation => operation.status)).toEqual(["applied", "applied", "unknown"]);
		const b = fileByPath(records, "b.txt")!;
		expect([b.status, b.content]).toEqual(["partial", "keep"]);
		expect(b.operations.at(-1)?.status).toBe("unknown");
		expect(b.operations.at(-1)?.note).toContain("pruned");
		const d = fileByPath(records, "d.txt")!;
		expect([d.status, d.content]).toEqual(["partial", "d0"]);
		expect(d.operations.at(-1)?.note).toContain("ast_edit");
		const c = fileByPath(records, "c.txt")!;
		expect([c.status, c.content, c.operations.at(-1)?.status]).toEqual(["partial", "c0", "unknown"]);
	});

	it("resolves each entry's relative paths against its own segment header cwd", async () => {
		const seg1Id = `cwd-a-${crypto.randomUUID()}`;
		const seg2Id = `cwd-b-${crypto.randomUUID()}`;
		const other = path.join(root, "other");
		fs.mkdirSync(other, { recursive: true });
		const file1 = segmentFile(stamp(0), seg1Id);
		const file2 = segmentFile(stamp(10), seg2Id);
		const absOther = path.resolve(other, "sub/shared.txt");
		writeSegment(file1, { id: seg1Id, conversationId: seg1Id, createdAt: stamp(0), cwd: app }, [
			user("u1", null, stamp(1), "write"),
			assistant("a1", "u1", stamp(2), [toolCall("c1", "write", { path: "sub/shared.txt", content: "from-app" })]),
			toolResult("r1", "a1", stamp(3), "c1", "write"),
		]);
		writeSegment(
			file2,
			{ id: seg2Id, conversationId: seg1Id, createdAt: stamp(0), continuationOf: seg1Id, cwd: other },
			[
				user("u2", "r1", stamp(11), "edit"),
				assistant("a2", "u2", stamp(12), [
					toolCall("c2", "edit", { path: "sub/shared.txt", old_string: "from-app", new_string: "from-other" }),
				]),
				toolResult("r2", "a2", stamp(13), "c2", "edit", {
					details: { path: absOther, op: "update", newText: "from-other" },
				}),
			],
		);
		const records = await replay({ id: seg1Id });
		const appFile = fileByPath(records, "sub/shared.txt")!;
		expect([appFile.status, appFile.content]).toEqual(["complete", "from-app"]);
		const otherFile = records.files.find(file => file.path === absOther)!;
		expect([otherFile.status, otherFile.content]).toEqual(["complete", "from-other"]);
	});

	it("marks hashline edits partial without details and preserves null keys on pending or failed writes", async () => {
		const segId = `hashline-${crypto.randomUUID()}`;
		const file = segmentFile(stamp(0), segId);
		writeSegment(file, { id: segId, conversationId: segId, createdAt: stamp(0) }, [
			user("u1", null, stamp(1), "edit"),
			assistant("a1", "u1", stamp(2), [
				toolCall("w1", "write", { path: "h.txt", content: "hash-old" }),
				toolCall("w2", "write", { path: "pending.txt", content: "never" }),
			]),
			toolResult("r1", "a1", stamp(3), "w1", "write"),
			assistant("a2", "r1", stamp(4), [
				toolCall("e1", "edit", { input: `[${path.resolve(app, "h.txt")}#ABCD]\n1:1:hash-new\n` }),
			]),
			toolResult("r2", "a2", stamp(5), "e1", "edit"),
		]);
		const records = await replay({ id: segId });
		const h = fileByPath(records, "h.txt")!;
		expect([h.status, h.content]).toEqual(["partial", "hash-old"]);
		expect(h.operations.at(-1)?.status).toBe("unknown");
		const pendingWrite = fileByPath(records, "pending.txt")!;
		// The second write never had a result on the active branch: pending, with null content/bytes.
		expect([pendingWrite.status, pendingWrite.content, pendingWrite.bytes]).toEqual(["unknown", null, null]);
		expect(pendingWrite.operations.map(operation => operation.status)).toEqual(["pending"]);
	});
});
