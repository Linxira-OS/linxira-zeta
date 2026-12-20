/**
 * Outbound IM peer authorization shared by the in-process `channel_send` tool
 * and the gateway `POST /api/channels/send` route.
 *
 * A target peer is permitted only when the instance's allowlist allows it
 * (`allow.mode: "all"` or an explicit `allow.peers` entry) or the peer is a
 * bound conversation of that instance (an `imBindings` row, or a WeChat
 * `peerTokens` context-token entry). Arbitrary platform ids are refused even
 * for a privileged operator caller: there is no bypass path.
 */

import type { ChannelInstanceConfig, ImBinding } from "./im-config";

export interface OutboundPeerPolicyInstance {
	id: string;
	allow: ChannelInstanceConfig["allow"];
	options?: ChannelInstanceConfig["options"];
}

export function isOutboundPeerAllowed(
	instance: OutboundPeerPolicyInstance,
	peer: string,
	bindings: readonly Pick<ImBinding, "instanceId" | "chatId">[],
): boolean {
	if (instance.allow.mode === "all") return true;
	if (instance.allow.peers.includes(peer)) return true;
	if (bindings.some(binding => binding.instanceId === instance.id && binding.chatId === peer)) return true;
	if (
		instance.options?.peerTokens !== undefined &&
		Object.prototype.hasOwnProperty.call(instance.options.peerTokens, peer)
	) {
		return true;
	}
	return false;
}

export function outboundPeerDeniedMessage(instanceId: string, peer: string): string {
	return `channel_send: peer "${peer}" is not bound or allowed for instance "${instanceId}"`;
}
