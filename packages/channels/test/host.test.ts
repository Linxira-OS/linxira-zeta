/**
 * Final-reply extraction for channel auto-send:
 *
 * A `turn_end` message that carries tool calls is still working, so any text
 * preamble in it is never the answer. Only a text-only final message may be
 * forwarded to the originating chat.
 */
import { describe, expect, test } from "bun:test";
import { ChannelHost } from "../src/host";
import type { ChannelSession, ChannelSessionEvent, IrcMessage } from "../src/types";

class FakeSession implements ChannelSession {
	readonly handlers = new Set<(event: ChannelSessionEvent) => void>();
	readonly delivered: IrcMessage[] = [];
	autoReply: ((msg: IrcMessage, replyText: string) => void) | null = null;
	wakeObserver: ((records: readonly unknown[]) => ((error?: unknown) => void | Promise<void>) | undefined) | undefined;
	getAgentId(): string | undefined {
		return "agent-1";
	}
	async deliverIrcMessage(msg: IrcMessage): Promise<unknown> {
		this.delivered.push(msg);
		return undefined;
	}
	setIrcWakeTurnObserver(observer: typeof this.wakeObserver): void {
		this.wakeObserver = observer;
	}
	subscribe(handler: (event: ChannelSessionEvent) => void): () => void {
		this.handlers.add(handler);
		return () => this.handlers.delete(handler);
	}
	setIrcAutoReplyListener(listener: ((msg: IrcMessage, replyText: string) => void) | null): void {
		this.autoReply = listener;
	}
	emit(event: ChannelSessionEvent): void {
		for (const handler of this.handlers) handler(event);
	}
	observe(records: readonly unknown[]): void {
		this.wakeObserver?.(records);
	}
}

function setup(): {
	session: FakeSession;
	host: ChannelHost;
	sent: Array<{ instanceId: string; to: string; text: string }>;
} {
	const session = new FakeSession();
	const sent: Array<{ instanceId: string; to: string; text: string }> = [];
	const host = new ChannelHost(
		session,
		async (instanceId, to, text) => {
			sent.push({ instanceId, to, text });
		},
		{ perInstance: { "feishu-main": { peers: ["chat-1"] } } },
	);
	host.start();
	return { session, host, sent };
}

function textMessage(text: string): unknown {
	return { role: "assistant", content: [{ type: "text", text }] };
}

function toolCallMessage(preamble: string): unknown {
	return {
		role: "assistant",
		content: [
			{ type: "text", text: preamble },
			{ type: "toolCall", id: "call-1", name: "read", arguments: { path: "README.md" } },
		],
	};
}

describe("channel final-reply extraction", () => {
	test("a tool-call message never auto-sends its text preamble", async () => {
		const { session, host, sent } = setup();
		try {
			await host.deliver("feishu-main", "chat-1", "hello", "om_1");
			session.observe([{ details: { id: session.delivered[0]!.id } }]);
			session.emit({ type: "turn_end", message: toolCallMessage("Let me check the workspace first.") });
			expect(sent).toEqual([]);
		} finally {
			host.stop();
		}
	});

	test("exposes the active turn's chat before the final reply", async () => {
		const { session, host } = setup();
		try {
			await host.deliver("feishu-main", "chat-1", "hello", "om_1");
			session.observe([{ details: { id: session.delivered[0]!.id } }]);
			expect(host.activeInbound).toEqual([{ instanceId: "feishu-main", peer: "chat-1" }]);
			session.emit({ type: "turn_end", message: textMessage("done") });
			expect(host.activeInbound).toEqual([]);
		} finally {
			host.stop();
		}
	});

	test("a text-only final message is delivered to the origin chat", async () => {
		const { session, host, sent } = setup();
		try {
			await host.deliver("feishu-main", "chat-1", "hello", "om_1");
			session.observe([{ details: { id: session.delivered[0]!.id } }]);
			session.emit({ type: "turn_end", message: textMessage("The workspace is clean.") });
			expect(sent).toEqual([{ instanceId: "feishu-main", to: "chat-1", text: "The workspace is clean." }]);
		} finally {
			host.stop();
		}
	});
});
