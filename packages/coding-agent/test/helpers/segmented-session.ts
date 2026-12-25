import * as fs from "node:fs/promises";
import { SessionManager } from "@linxiraos/zeta/session/session-manager";

/** Prompts of the segmented fixture, in conversation order. */
export const SEGMENT_PROMPTS = [
	"morning question",
	"midday question",
	"afternoon question",
	"evening question",
] as const;

export interface SegmentedConversation {
	/** Canonical conversation id shared by every segment. */
	conversationId: string;
	/** Segment files oldest → newest, with the segment id each header records. */
	segments: { id: string; path: string }[];
}

/**
 * A three-segment conversation: the first compaction retains the tail from the
 * second prompt and the second compaction from the third, so the first prompt
 * exists only in segment 1 and the last only in segment 3. This is the
 * tail-only rotation `segmentAfterCompaction` writes.
 */
export async function createSegmentedConversation(cwd: string, sessionDir: string): Promise<SegmentedConversation> {
	await fs.mkdir(sessionDir, { recursive: true });
	const manager = SessionManager.create(cwd, sessionDir);
	const segments: { id: string; path: string }[] = [];
	const prompt = (text: string) => manager.appendMessage({ role: "user", content: text, timestamp: Date.now() });
	const reply = (text: string) =>
		manager.appendMessage({
			role: "assistant",
			content: [{ type: "text", text }],
			stopReason: "stop",
			timestamp: Date.now(),
		} as never);
	const recordSegment = () => {
		const file = manager.getSessionFile();
		if (!file) throw new Error("Expected a session file");
		segments.push({ id: manager.getSegmentId(), path: file });
	};

	prompt(SEGMENT_PROMPTS[0]);
	reply("morning answer");
	const second = prompt(SEGMENT_PROMPTS[1]);
	reply("midday answer");
	manager.appendCompaction("summary one", undefined, second, 1000);
	await manager.flush();
	recordSegment();
	manager.segmentAfterCompaction();

	const third = prompt(SEGMENT_PROMPTS[2]);
	reply("afternoon answer");
	manager.appendCompaction("summary two", undefined, third, 1000);
	await manager.flush();
	recordSegment();
	manager.segmentAfterCompaction();

	prompt(SEGMENT_PROMPTS[3]);
	reply("evening answer");
	await manager.flush();
	recordSegment();
	const conversationId = manager.getSessionId();
	await manager.close?.();
	return { conversationId, segments };
}
