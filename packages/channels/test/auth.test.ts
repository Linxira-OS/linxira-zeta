import { describe, expect, test } from "bun:test";
import { CHANNEL_PEER_REFUSED_TEXT, isAllowlistEmpty, isPeerAllowedFor } from "../src/auth";

describe("instance allowlist", () => {
	test("an unknown instance and an empty list both deny", () => {
		expect(isPeerAllowedFor("wechat", { peer: "anyone" }, { perInstance: {} })).toBe(false);
		expect(isPeerAllowedFor("wechat", { peer: "anyone" }, { perInstance: { wechat: { peers: [] } } })).toBe(false);
		expect(isPeerAllowedFor("telegram", { peer: "1001" }, { perInstance: { wechat: { peers: ["x"] } } })).toBe(
			false,
		);
		expect(isAllowlistEmpty("wechat", { perInstance: { wechat: { peers: [] } } })).toBe(true);
	});
});

describe("instance-scoped allowlist", () => {
	test("two accounts of one platform never share a rule", () => {
		const allow = { perInstance: { "discord-main": { peers: ["c1"] } } };
		expect(isPeerAllowedFor("discord-main", { peer: "c1" }, allow)).toBe(true);
		// Same platform, different instance: not authorized by the other's rule.
		expect(isPeerAllowedFor("discord-roleplay", { peer: "c1" }, allow)).toBe(false);
		expect(isAllowlistEmpty("discord-roleplay", allow)).toBe(true);
	});

	test("matches the peer id and a guild allow key", () => {
		const allow = {
			perInstance: { discord: { peers: ["guild:g1"] } },
		};
		expect(isPeerAllowedFor("discord", { peer: "c9", allowKeys: ["c9", "guild:g1"] }, allow)).toBe(true);
		expect(isPeerAllowedFor("discord", { peer: "c9", allowKeys: ["c9", "guild:g2"] }, allow)).toBe(false);
	});

	test("a user list narrows an allowed conversation to those senders", () => {
		const allow = {
			perInstance: { discord: { peers: ["c1"], users: ["u1"] } },
		};
		expect(isPeerAllowedFor("discord", { peer: "c1", senderId: "u1" }, allow)).toBe(true);
		expect(isPeerAllowedFor("discord", { peer: "c1", senderId: "u2" }, allow)).toBe(false);
		expect(isPeerAllowedFor("discord", { peer: "c1" }, allow)).toBe(false);
	});

	test("QQ group and user peers are distinct", () => {
		const allow = {
			perInstance: { qq: { peers: ["group:42"] } },
		};
		expect(isPeerAllowedFor("qq", { peer: "group:42" }, allow)).toBe(true);
		expect(isPeerAllowedFor("qq", { peer: "user:42" }, allow)).toBe(false);
	});

	test("the refusal text stays channel-neutral and bilingual", () => {
		expect(CHANNEL_PEER_REFUSED_TEXT).toContain("未授权");
		expect(CHANNEL_PEER_REFUSED_TEXT).toContain("Not authorized");
	});
});
