/**
 * channel_send — agent-initiated push to an IM channel.
 *
 * The agent decides which information is worth forwarding; working tool
 * output (read/write/bash/…) is NOT automatically sent. Available when the
 * session hosts a channel runtime: `zetacode serve --channels`, a channel
 * enabled in web.yml, or a normal session started with `--channels`.
 */

import type { AgentTool, AgentToolResult } from "@linxiraos/pi-agent-core";
import { type } from "@linxiraos/zeta-schema";
import channelSendDescription from "../prompts/tools/channel-send.md" with { type: "text" };
import type { ToolSession } from "./index";

const channelSendSchema = type({
	text: type("string > 0").describe("Text to send to the IM channel."),
	"to?": type("string").describe(
		"Target peer identifier (user/group id). Defaults to the current turn's origin chat.",
	),
	"instance?": type("string").describe(
		"Exact channel instance id. Use it to pick one of several bots on the same platform; defaults to the current turn's origin instance.",
	),
	"channel?": type("'wechat' | 'feishu' | 'telegram' | 'discord' | 'qq'").describe(
		"Platform to use. Defaults to the current turn's origin platform.",
	),
});

export type ChannelSendParams = typeof channelSendSchema.infer;

export class ChannelSendTool implements AgentTool<typeof channelSendSchema> {
	readonly name = "channel_send";
	readonly approval = "write" as const;
	readonly label = "Channel Send";
	readonly summary = "Send a message to the remote user through the IM channel (WeChat/Feishu/Telegram/Discord/QQ)";
	readonly description = channelSendDescription;
	readonly parameters = channelSendSchema;
	readonly strict = true;
	readonly loadMode = "discoverable";

	constructor(private readonly session: ToolSession) {}

	async execute(_id: string, params: ChannelSendParams): Promise<AgentToolResult> {
		const send = this.session.channelSend;
		if (!send) {
			return {
				content: [
					{
						type: "text",
						text: "channel_send is not available in this session (CLI mode or no channel runtime).",
					},
				],
				isError: true,
			};
		}
		try {
			await send({ text: params.text, to: params.to, instance: params.instance, channel: params.channel });
			return { content: [{ type: "text", text: "Sent." }] };
		} catch (error: unknown) {
			const msg = error instanceof Error ? error.message : String(error);
			return { content: [{ type: "text", text: `channel_send failed: ${msg}` }], isError: true };
		}
	}
}
