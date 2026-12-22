/**
 * Target selectors shared by the `channel_send` tool, its session hooks, and
 * the router/host sinks they call.
 *
 * `channel` names a platform (wechat/feishu/telegram/discord/qq/slack) while
 * `instance` names one bot credential. With several bots of one platform the
 * instance is what disambiguates them; when omitted, a call resolves to the
 * current turn's origin instance.
 */
export interface ChannelSendTarget {
	/** Target peer/chat identifier; defaults to the current turn's origin chat. */
	to?: string;
	/** Exact channel instance id (see channel status); disambiguates one platform's bots. */
	instance?: string;
	/** Platform selector; defaults to the current turn's origin platform. */
	channel?: string;
}

/** One agent-initiated push: body plus its optional target selectors. */
export interface ChannelSendRequest extends ChannelSendTarget {
	text: string;
}
