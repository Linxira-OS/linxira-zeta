import { afterEach, describe, expect, it } from "bun:test";
import { setLanguage } from "../../../i18n";
import { runtimeText } from "./runtime-i18n";

afterEach(() => setLanguage("en"));

describe("runtime page localization", () => {
	it("translates the 2FA and IM chrome and leaves identifiers alone", () => {
		setLanguage("zh");
		expect(runtimeText("Authenticator")).toBe("认证器");
		expect(runtimeText("Enrollment state of this host's second factor")).toBe("本机双重认证的注册状态");
		expect(runtimeText("Agent Profile 12 · enabled · profile ops")).toBe("Agent 配置 12 · 启用 · 配置 ops");
		expect(runtimeText("Binding details")).toBe("绑定详情");
		expect(runtimeText("acme-bot")).toBe("acme-bot");
		setLanguage("en");
		expect(runtimeText("Authenticator")).toBe("Authenticator");
	});
});
