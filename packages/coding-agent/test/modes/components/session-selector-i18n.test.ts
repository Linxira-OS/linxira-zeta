import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { initTheme } from "../../../src/ui/theme/service";
import { setLanguage } from "../../../src/i18n";
import { mountSessionSelector, sessionEntry } from "../../helpers/session-selector";

beforeAll(() => initTheme());
afterAll(() => setLanguage("en"));

describe("Chinese resume picker", () => {
	it("uses the Chinese title, detail labels, and first Chinese prompt", () => {
		setLanguage("zh");
		const picker = mountSessionSelector({
			sessions: [
				sessionEntry("session-a", "English generated title", "2024-01-03T00:00:00Z", {
					firstMessage: "修复中文标题问题",
					allMessagesText: "修复中文标题问题",
				}),
			],
		});
		const screen = picker.screen();
		expect(screen).toContain("恢复会话");
		expect(screen).toContain("当前文件夹");
		expect(screen).toContain("普通");
		expect(screen).toContain("修复中文标题问题");
	});

	it("shows a localized default name without replacing a real first message", () => {
		setLanguage("zh");
		const picker = mountSessionSelector({
			sessions: [
				sessionEntry("empty", undefined, "2024-01-03T00:00:00Z", {
					firstMessage: "(no messages)",
					allMessagesText: "",
				}),
				sessionEntry("prompt", undefined, "2024-01-02T00:00:00Z", {
					firstMessage: "Review src/main.ts",
					allMessagesText: "Review src/main.ts",
				}),
			],
		});
		expect(picker.screen()).toContain("未命名会话");
		expect(picker.screen()).toContain("Review src/main.ts");
		expect(picker.screen()).not.toContain("(no messages)");
		setLanguage("en");
		expect(picker.screen()).toContain("Untitled");
	});
});
