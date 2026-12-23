/**
 * Plugin management page: scope grouping, effective state and SSR markup.
 *
 * The page must keep user and project scopes separate, mark a user copy
 * shadowed by an enabled project install as not effective, render plugin text
 * as text (never HTML), and hide upgrade for local link installs.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test } from "vitest";
import { setLocale } from "../../i18n";
import type { PluginRecord } from "../contract/read-models";
import { groupPluginsByScope, pluginEffectiveEnabled, PluginList } from "../PluginsPage";

afterEach(() => setLocale("en"));

function plugin(overrides: Partial<PluginRecord> = {}): PluginRecord {
	return {
		name: "alpha",
		title: "Alpha",
		version: "1.2.3",
		sourceKind: "npm",
		srcLabel: "npm",
		scope: "user",
		enabled: true,
		status: "configured",
		tools: 1,
		commands: 2,
		hooks: 0,
		ui: false,
		toolItems: ["alpha-tool"],
		commandItems: ["alpha-command", "alpha-command-2"],
		hookItems: [],
		uiItems: [],
		panels: [],
		...overrides,
	};
}

const noop = () => {};

function render(
	plugins: readonly PluginRecord[],
	pendingUninstall: { readonly name: string; readonly scope: "user" | "project" } | null = null,
): string {
	return renderToStaticMarkup(
		<PluginList
			plugins={plugins}
			busyKey={null}
			pendingUninstall={pendingUninstall}
			onToggle={noop}
			onUpgrade={noop}
			onUninstall={noop}
			onConfirmUninstall={noop}
			onCancelUninstall={noop}
		/>,
	);
}

describe("plugin scope helpers", () => {
	test("groups user and project copies separately", () => {
		const grouped = groupPluginsByScope([
			plugin(),
			plugin({ name: "beta", scope: "project" }),
			plugin({ name: "gamma", scope: "user" }),
		]);
		expect(grouped.user.map(entry => entry.name)).toEqual(["alpha", "gamma"]);
		expect(grouped.project.map(entry => entry.name)).toEqual(["beta"]);
	});

	test("a user copy shadowed by project is not effectively enabled", () => {
		expect(pluginEffectiveEnabled(plugin())).toBe(true);
		expect(pluginEffectiveEnabled(plugin({ enabled: false }))).toBe(false);
		expect(pluginEffectiveEnabled(plugin({ shadowedBy: "project" }))).toBe(false);
	});
});

describe("plugins page rendering", () => {
	test("separates user and project scopes and renders plugin text as text", () => {
		setLocale("en");
		const markup = render([
			plugin({ name: "user-plugin", title: "<img src=x onerror=alert(1)>", version: "2.0.0" }),
			plugin({
				name: "proj-plugin",
				title: "Project Plugin",
				scope: "project",
				sourceKind: "marketplace",
				enabled: false,
			}),
			plugin({ name: "linked", title: "Linked", scope: "user", sourceKind: "link" }),
		]);
		expect(markup).toContain("User plugins");
		expect(markup).toContain("Project plugins");
		expect(markup).toContain("user-plugin");
		expect(markup).toContain("Project Plugin");
		expect(markup).toContain("Marketplace");
		expect(markup).toContain("Disabled");
		expect(markup).not.toContain("<img");
		expect(markup).toContain("&lt;img");
		expect(markup.match(/>Update</gu)?.length ?? 0).toBe(2);
		expect(markup).toContain("Uninstall");
	});

	test("local link installs have no update action", () => {
		setLocale("en");
		const markup = render([plugin({ name: "linked", title: "Linked", sourceKind: "link" })]);
		expect(markup).not.toContain(">Update<");
		expect(markup).toContain(">Uninstall<");
	});

	test("marks a shadowed user copy with its effective state", () => {
		setLocale("en");
		const markup = render([plugin({ name: "same", title: "Same", shadowedBy: "project" })]);
		expect(markup).toContain("Shadowed by project");
		expect(markup).toMatch(/plugins-row is-muted/u);
	});

	test("renders localized Chinese labels", () => {
		setLocale("zh-CN");
		const markup = render([plugin({ name: "user-plugin", title: "用户插件" })]);
		expect(markup).toContain("用户插件");
		expect(markup).toContain("项目插件");
		expect(markup).toContain("已启用");
		expect(markup).toContain("卸载");
	});

	test("shows the inline uninstall confirmation step", () => {
		setLocale("en");
		const markup = render([plugin()], { name: "alpha", scope: "user" });
		expect(markup).toContain("Uninstall this plugin?");
		expect(markup).toContain("Confirm uninstall");
		expect(markup).toContain("Cancel");
	});
});
