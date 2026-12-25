/**
 * Contracts: `session://` reads a conversation's compaction segments.
 *
 * - Bare `session://` lists one collapsed row and names its segment files.
 * - `session://<segmentId>` reads that segment's own JSONL, so an early
 *   segment's prompt is reachable even when the newest segment retains only
 *   its tail. The root segment's id is the conversation id, so it reads the
 *   stitched conversation.
 * - `session://<conversationId>` stitches every segment, oldest first.
 */
import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import * as nodeFs from "node:fs";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { __resetDirsFromEnvForTests, removeWithRetries, setAgentDir } from "@linxiraos/pi-utils";
import { InternalUrlRouter } from "@linxiraos/zeta/internal-urls";
import { closeSessionIndex } from "@linxiraos/zeta/session/session-index";
import { sessionDirForCwd } from "@linxiraos/zeta/session/session-paths";
import { createSegmentedConversation, SEGMENT_PROMPTS, type SegmentedConversation } from "../helpers/segmented-session";
import { resourceText } from "../helpers/resource-text";

let root: string;
let cwd: string;
let conversation: SegmentedConversation;

async function readSession(url: string): Promise<string> {
	return resourceText(await InternalUrlRouter.instance().resolve(url, { cwd }));
}

/** The rendered transcript, without the heading and provenance block above it. */
function transcriptBody(content: string): string {
	const detail = /^Detail: .*$/m.exec(content);
	return detail ? content.slice(detail.index + detail[0].length) : content;
}

function occurrences(text: string, needle: string): number {
	return text.match(new RegExp(needle, "g"))?.length ?? 0;
}

/** Shortest prefix of `id` that no other id of the fixture starts with. */
function uniquePrefix(id: string, others: readonly string[]): string {
	for (let length = 4; length <= id.length; length++) {
		const prefix = id.slice(0, length);
		if (!others.some(other => other.startsWith(prefix))) return prefix;
	}
	return id;
}

beforeEach(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "session-protocol-"));
	__resetDirsFromEnvForTests();
	setAgentDir(path.join(root, "agent"));
	InternalUrlRouter.resetForTests();
	cwd = path.join(root, "project");
	conversation = await createSegmentedConversation(cwd, sessionDirForCwd(cwd));
});

afterEach(async () => {
	InternalUrlRouter.resetForTests();
	__resetDirsFromEnvForTests();
	closeSessionIndex();
	await removeWithRetries(root);
});

describe("session:// compaction segments", () => {
	it("lists one collapsed row that names every segment file", async () => {
		const content = await readSession("session://");

		expect(content.match(new RegExp(`\\| ${conversation.conversationId} \\|`, "g"))).toHaveLength(1);
		expect(content).toContain(`3 (${conversation.segments.map(segment => segment.id).join(" ")})`);
	});

	it("reads an earlier segment's own JSONL by segment id", async () => {
		const content = await readSession(`session://${conversation.segments[1]!.id}`);
		const body = transcriptBody(content);

		expect(content).toContain("segment 2/3");
		expect(body).toContain(SEGMENT_PROMPTS[1]);
		// Segment 2 retains the tail from the second prompt; the newest segment
		// keeps only the third onward, so reading it alone never has these.
		expect(body).not.toContain(SEGMENT_PROMPTS[0]);
		expect(body).not.toContain(SEGMENT_PROMPTS[3]);
	});

	it("reads the newest segment alone when its segment id is named", async () => {
		const content = await readSession(`session://${conversation.segments[2]!.id}`);
		const body = transcriptBody(content);

		expect(content).toContain("segment 3/3");
		expect(body).toContain(SEGMENT_PROMPTS[2]);
		expect(body).toContain(SEGMENT_PROMPTS[3]);
		expect(body).not.toContain(SEGMENT_PROMPTS[0]);
	});

	it("stitches every segment for the canonical conversation id", async () => {
		const content = await readSession(`session://${conversation.conversationId}`);
		const body = transcriptBody(content);

		for (const prompt of SEGMENT_PROMPTS) expect(occurrences(body, prompt)).toBe(1);
		expect(content).toContain("spans 3 segments");
		expect(content).toContain("This read stitches every segment in order.");
		for (const segment of conversation.segments) expect(content).toContain(segment.id);
	});

	it("reads the conversation when the root segment id names it", async () => {
		// The root segment's id is the immutable conversation id (ADR-0142).
		expect(conversation.segments[0]!.id).toBe(conversation.conversationId);
		const body = transcriptBody(await readSession(`session://${conversation.segments[0]!.id}`));

		for (const prompt of SEGMENT_PROMPTS) expect(occurrences(body, prompt)).toBe(1);
	});

	it("resolves a unique segment-id prefix to that segment", async () => {
		const second = conversation.segments[1]!.id;
		const others = [conversation.conversationId, conversation.segments[2]!.id];
		const content = await readSession(`session://${uniquePrefix(second, others)}`);

		expect(content).toContain("segment 2/3");
		expect(transcriptBody(content)).toContain(SEGMENT_PROMPTS[1]);
	});

	it("scans the conversation directory once across repeated reads", async () => {
		const readdirs: string[] = [];
		const realReaddir = nodeFs.promises.readdir;
		const spy = spyOn(nodeFs.promises, "readdir").mockImplementation((async (target: nodeFs.PathLike) => {
			readdirs.push(String(target));
			return realReaddir(target, { withFileTypes: true });
		}) as unknown as typeof nodeFs.promises.readdir);
		try {
			// One grep re-resolves the same URL several times; a header scan per
			// resolution would re-read every segment header each time.
			await readSession(`session://${conversation.conversationId}`);
			await readSession(`session://${conversation.conversationId}`);
			// An explicit segment id reads its own file without a chain walk.
			await readSession(`session://${conversation.segments[1]!.id}`);
		} finally {
			spy.mockRestore();
		}
		const dir = path.dirname(conversation.segments[0]!.path);
		expect(readdirs.filter(target => target === dir)).toHaveLength(1);
	});
});
