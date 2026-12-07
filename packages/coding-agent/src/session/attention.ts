import type { SessionEntry } from "./session-entries";

/** What happened in a session while the view was somewhere else. Derived only. */
export interface ReturnDigest {
	readonly requests: number;
	readonly answers: number;
	/** Last assistant text, shortened for a one-line status. */
	readonly finalAnswer?: string;
}

function textOf(message: { content?: unknown }): string {
	const content = message.content;
	if (typeof content === "string") return content.trim();
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const part of content) {
		if (part && typeof part === "object" && "text" in part && typeof part.text === "string") {
			parts.push(part.text);
		}
	}
	return parts.join(" ").trim();
}

/**
 * Count user requests and assistant answers appended after `since` in the
 * session branch. A queue entry is not counted: it appears when delivered.
 */
export function returnDigest(entries: readonly SessionEntry[], since: number): ReturnDigest {
	let requests = 0;
	let answers = 0;
	let finalAnswer: string | undefined;
	for (const entry of entries.slice(Math.max(0, since))) {
		if (entry.type !== "message") continue;
		if (entry.message.role === "user") requests++;
		if (entry.message.role === "assistant") {
			const text = textOf(entry.message);
			if (text.length > 0) {
				answers++;
				finalAnswer = text.length > 160 ? `${text.slice(0, 157)}…` : text;
			}
		}
	}
	return { requests, answers, ...(finalAnswer ? { finalAnswer } : {}) };
}

/** One status line, or undefined when nothing arrived. */
export function returnDigestLine(digest: ReturnDigest): string | undefined {
	if (digest.requests === 0 && digest.answers === 0) return undefined;
	const counts = [
		digest.requests === 1 ? "1 new request" : `${digest.requests} new requests`,
		digest.answers === 1 ? "1 answer" : `${digest.answers} answers`,
	].join(", ");
	return digest.finalAnswer ? `While away: ${counts} — ${digest.finalAnswer}` : `While away: ${counts}`;
}
