import { afterEach, describe, expect, it } from "vitest";
import { getLocale, setLocale, subscribeLocale, t } from "./index";

afterEach(() => setLocale("en"));

describe("terminal locale", () => {
	it("switches copy, notifies subscribers once per change, and keeps the key when unsubscribed", () => {
		let hits = 0;
		const off = subscribeLocale(() => hits++);
		setLocale("zh-CN");
		expect(getLocale()).toBe("zh-CN");
		expect(t("common.close")).toBe("关闭");
		expect(hits).toBe(1);

		setLocale("zh-CN");
		expect(hits).toBe(1);
		setLocale("en");
		expect(t("common.close")).toBe("Close");
		expect(hits).toBe(2);

		off();
		setLocale("zh-CN");
		expect(hits).toBe(2);
	});
});
