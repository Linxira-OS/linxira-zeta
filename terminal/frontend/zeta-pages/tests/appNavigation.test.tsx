/**
 * App chrome navigation: the Settings page entry and the same-origin Stats
 * anchor must render in both locales with accessible labels.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test } from "vitest";
import type { PagesClient } from "@linxiraos/pages-contract";
import { setLocale } from "../../i18n";
import { App } from "../App";

afterEach(() => setLocale("en"));

function withFakeWindow<T>(action: () => T): T {
	const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
	Object.defineProperty(globalThis, "window", {
		value: { location: { pathname: "/", search: "" } },
		configurable: true,
		writable: true,
	});
	try {
		return action();
	} finally {
		if (previous !== undefined) Object.defineProperty(globalThis, "window", previous);
		else Reflect.deleteProperty(globalThis, "window");
	}
}

describe("App navigation", () => {
	test("renders the Settings page entry and same-origin Stats link", () => {
		withFakeWindow(() => {
			setLocale("en");
			const markup = renderToStaticMarkup(<App client={{} as PagesClient} pairCode={null} />);
			expect(markup).toContain('data-page-owner="settings"');
			expect(markup).toContain(">Settings</button>");
			expect(markup).toContain('href="/stats/"');
			expect(markup).toContain('aria-label="Stats"');
			expect(markup).toContain(">Stats</a>");
		});
	});

	test("renders localized Chinese Settings and Stats labels", () => {
		withFakeWindow(() => {
			setLocale("zh-CN");
			const markup = renderToStaticMarkup(<App client={{} as PagesClient} pairCode={null} />);
			expect(markup).toContain('data-page-owner="settings"');
			expect(markup).toContain(">设置</button>");
			expect(markup).toContain('href="/stats/"');
			expect(markup).toContain('aria-label="统计"');
			expect(markup).toContain(">统计</a>");
		});
	});
});
