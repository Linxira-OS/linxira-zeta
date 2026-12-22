/**
 * Web Settings page (ADR-0183): normalized panel rendering, honest read-only /
 * secret / complex rows, localized copy, and the `settings.panel.set` flow.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test } from "vitest";
import type {
	ClientError,
	PagesClient,
	SettingsPanelEntry,
	SettingsPanelReadModel,
	SettingsPanelSetResult,
} from "@linxiraos/pages-contract";
import { setLocale } from "../../i18n";
import {
	SettingsPanelView,
	formatSettingValue,
	isEditableSetting,
	loadSettingsPanel,
	sameSettingDraft,
	saveSettingsPanel,
	settingDraftFromEntry,
	settingOptions,
	settingsGroupsForTab,
	settingsPanelLanguage,
	settingsValueFromDraft,
	toggleMultiselectValue,
} from "../SettingsPage";

afterEach(() => setLocale("en"));

const T0 = "2026-12-21T10:00:00.000Z";

const entryDefaults = {
	visible: true,
	secret: false,
	redacted: false,
	readonly: false,
	scopes: ["global"] as const,
};

const samplePanel: SettingsPanelReadModel = {
	lang: "en",
	updatedAt: T0,
	tabs: [
		{ id: "appearance", label: "Appearance" },
		{ id: "general", label: "General" },
	],
	groups: {
		appearance: ["Display"],
		general: ["Basics", "Advanced"],
	},
	settings: [
		{
			...entryDefaults,
			path: "appearance.theme",
			label: "Theme",
			description: "Choose light, dark or system.",
			type: "enum",
			tab: "appearance",
			group: "Display",
			value: "system",
			default: "system",
			options: [
				{ value: "system", label: "System" },
				{ value: "light", label: "Light" },
				{ value: "dark", label: "Dark" },
			],
		},
		{
			...entryDefaults,
			path: "general.autoStart",
			label: "Start automatically",
			type: "boolean",
			tab: "general",
			group: "Basics",
			value: false,
			default: false,
		},
		{
			...entryDefaults,
			path: "general.maxItems",
			label: "Maximum items",
			type: "text",
			tab: "general",
			group: "Basics",
			value: 5,
			default: 5,
		},
		{
			...entryDefaults,
			path: "tools.allowed",
			label: "Allowed tools",
			type: "multiselect",
			tab: "general",
			group: "Advanced",
			value: ["read"],
			options: [
				{ value: "read", label: "Read" },
				{ value: "write", label: "Write" },
			],
		},
		{
			...entryDefaults,
			path: "hindsight.apiToken",
			label: "API token",
			type: "text",
			tab: "general",
			group: "Advanced",
			value: "••••",
			secret: true,
			redacted: true,
			readonly: true,
		},
		{
			...entryDefaults,
			path: "general.readonlyFlag",
			label: "Read only flag",
			type: "boolean",
			tab: "general",
			group: "Advanced",
			value: true,
			readonly: true,
			scopes: ["global", "project"],
		},
		{
			...entryDefaults,
			path: "modelRoles",
			label: "Model roles",
			type: "modelRoles",
			tab: "general",
			group: "Advanced",
			value: { main: "openai/gpt" },
		},
		{
			...entryDefaults,
			path: "general.hidden",
			label: "Hidden row",
			type: "boolean",
			tab: "general",
			group: "Basics",
			value: true,
			visible: false,
		},
	],
};

function rowMarkup(markup: string, path: string): string {
	const marker = `data-path="${path}"`;
	const start = markup.indexOf(marker);
	expect(start, `row ${path} missing`).toBeGreaterThanOrEqual(0);
	const next = markup.indexOf("<article", start + marker.length);
	return markup.slice(start, next < 0 ? undefined : next);
}

function receiptClient(options: { readonly result?: unknown; readonly error?: ClientError }): {
	readonly client: PagesClient;
	readonly calls: Array<{ readonly name: string; readonly input: unknown }>;
} {
	const calls: Array<{ readonly name: string; readonly input: unknown }> = [];
	let state: { commands: Record<string, unknown> } = { commands: {} };
	let sequence = 0;
	const client = {
		async command(name: string, input: unknown) {
			calls.push({ name, input });
			sequence += 1;
			const requestId = `req-${sequence}`;
			state = {
				commands: {
					[requestId]:
						options.error !== undefined
							? {
									requestId,
									commandName: name,
									status: "failed",
									error: options.error,
									observedAt: T0,
								}
							: {
									requestId,
									commandName: name,
									status: "completed",
									result: options.result,
									observedAt: T0,
								},
				},
			};
			return {
				requestId,
				commandName: name,
				status: "local_pending",
				idempotencyKey: `idem-${sequence}`,
				issuedAt: T0,
			};
		},
		async query() {
			throw new Error("unexpected query");
		},
		getState: () => state,
		subscribe: () => () => {},
	} as unknown as PagesClient;
	return { client, calls };
}

describe("settings helpers", () => {
	test("maps UI locales to panel languages", () => {
		expect(settingsPanelLanguage("zh-CN")).toBe("zh");
		expect(settingsPanelLanguage("zh")).toBe("zh");
		expect(settingsPanelLanguage("en")).toBe("en");
		expect(settingsPanelLanguage("fr")).toBe("en");
	});

	test("groups visible settings by the panel's declared group order", () => {
		const groups = settingsGroupsForTab(samplePanel, "general");
		expect(groups.map(group => group.heading)).toEqual(["Basics", "Advanced"]);
		expect(groups[0]?.entries.map(entry => entry.path)).toEqual(["general.autoStart", "general.maxItems"]);
		expect(groups[1]?.entries.map(entry => entry.path)).toEqual([
			"tools.allowed",
			"hindsight.apiToken",
			"general.readonlyFlag",
			"modelRoles",
		]);
		expect(groups.flatMap(group => group.entries).some(entry => entry.path === "general.hidden")).toBe(false);
	});

	test("recognizes editable and complex controls and converts drafts", () => {
		const booleanEntry = samplePanel.settings.find(entry => entry.path === "general.autoStart")!;
		const numberEntry = samplePanel.settings.find(entry => entry.path === "general.maxItems")!;
		const multiEntry = samplePanel.settings.find(entry => entry.path === "tools.allowed")!;
		const secretEntry = samplePanel.settings.find(entry => entry.path === "hindsight.apiToken")!;
		const complexEntry = samplePanel.settings.find(entry => entry.path === "modelRoles")!;

		expect(isEditableSetting(booleanEntry)).toBe(true);
		expect(isEditableSetting(numberEntry)).toBe(true);
		expect(isEditableSetting(multiEntry)).toBe(true);
		expect(isEditableSetting(secretEntry)).toBe(false);
		expect(isEditableSetting(complexEntry)).toBe(false);

		expect(settingDraftFromEntry(booleanEntry)).toBe(false);
		expect(settingDraftFromEntry(numberEntry)).toBe("5");
		expect(settingsValueFromDraft(booleanEntry, true)).toBe(true);
		expect(settingsValueFromDraft(numberEntry, "12")).toBe(12);
		expect(() => settingsValueFromDraft(numberEntry, "not-a-number")).toThrow();
		expect(settingsValueFromDraft(multiEntry, ["read", "write"])).toEqual(["read", "write"]);
		expect(settingOptions(multiEntry).map(option => option.value)).toEqual(["read", "write"]);
		expect(sameSettingDraft(multiEntry, ["write", "read"], ["read", "write"])).toBe(true);
		expect(sameSettingDraft(numberEntry, "5", "5")).toBe(true);
	});

	test("toggles multiselect values in option order and keeps unknown values", () => {
		expect(toggleMultiselectValue(["read", "write"], ["read"], "write", true)).toEqual(["read", "write"]);
		expect(toggleMultiselectValue(["read", "write"], ["read", "write"], "read", false)).toEqual(["write"]);
		expect(toggleMultiselectValue(["read"], ["read", "extra"], "write", true)).toEqual(["read", "extra", "write"]);
	});

	test("formats scalar and structured values without dropping data", () => {
		expect(formatSettingValue(undefined)).toBe("—");
		expect(formatSettingValue(null)).toBe("null");
		expect(formatSettingValue("••••")).toBe("••••");
		expect(formatSettingValue(3)).toBe("3");
		expect(formatSettingValue({ main: "openai/gpt" })).toContain('"main": "openai/gpt"');
	});
});

describe("SettingsPanelView", () => {
	test("renders tabs, declared groups, visible editable controls and hides invisible rows", () => {
		setLocale("en");
		const markup = renderToStaticMarkup(
			<SettingsPanelView panel={samplePanel} selectedTabId="general" onSave={() => {}} />,
		);
		expect(markup).toContain("Appearance");
		expect(markup).toContain("General");
		expect(markup).toContain("Basics");
		expect(markup).toContain("Advanced");
		expect(markup).toContain("Start automatically");
		expect(markup).toContain("Maximum items");
		expect(markup).toContain("Allowed tools");
		expect(markup).not.toContain("Hidden row");
		expect(markup).toContain('role="tab"');
		const booleanRow = rowMarkup(markup, "general.autoStart");
		expect(booleanRow).toContain('type="checkbox"');
		expect(booleanRow).toContain("Save");
		const numberRow = rowMarkup(markup, "general.maxItems");
		expect(numberRow).toContain('type="number"');
		expect(numberRow).toContain('value="5"');
		const multiRow = rowMarkup(markup, "tools.allowed");
		expect(multiRow).toContain("Read");
		expect(multiRow).toContain("Write");
		expect(multiRow).toContain("checked");
	});

	test("renders enum options on the selected appearance tab", () => {
		setLocale("en");
		const markup = renderToStaticMarkup(
			<SettingsPanelView panel={samplePanel} selectedTabId="appearance" onSave={() => {}} />,
		);
		const themeRow = rowMarkup(markup, "appearance.theme");
		expect(themeRow).toContain("<select");
		expect(themeRow).toContain("System");
		expect(themeRow).toContain("Light");
		expect(themeRow).toContain("Dark");
		expect(markup).not.toContain("Start automatically");
	});

	test("labels secret and read-only rows clearly and never renders editable controls for them", () => {
		setLocale("en");
		const markup = renderToStaticMarkup(
			<SettingsPanelView panel={samplePanel} selectedTabId="general" onSave={() => {}} />,
		);
		const secretRow = rowMarkup(markup, "hindsight.apiToken");
		expect(secretRow).toContain("Secret");
		expect(secretRow).toContain("Read-only");
		expect(secretRow).toContain("Credential values are masked and cannot be edited here.");
		expect(secretRow).toContain("••••");
		expect(secretRow).not.toContain("<input");
		expect(secretRow).not.toContain("<select");
		expect(secretRow).not.toContain(">Save<");

		const readonlyRow = rowMarkup(markup, "general.readonlyFlag");
		expect(readonlyRow).toContain("Read-only");
		expect(readonlyRow).toContain("This setting is read-only in the web panel.");
		expect(readonlyRow).toContain("Global");
		expect(readonlyRow).toContain("Project");
		expect(readonlyRow).not.toContain("<input");
		expect(readonlyRow).not.toContain(">Save<");
	});

	test("shows an honest read-only fallback for complex controls instead of losing data", () => {
		setLocale("en");
		const markup = renderToStaticMarkup(
			<SettingsPanelView panel={samplePanel} selectedTabId="general" onSave={() => {}} />,
		);
		const complexRow = rowMarkup(markup, "modelRoles");
		expect(complexRow).toContain("The modelRoles control has no web editor here");
		expect(complexRow).toContain("openai/gpt");
		expect(complexRow).not.toContain("<input");
		expect(complexRow).not.toContain(">Save<");
	});

	test("renders load errors, save errors and overriddenBy warnings honestly", () => {
		setLocale("en");
		const failed = renderToStaticMarkup(
			<SettingsPanelView panel={null} loading={false} error="Host rejected the Read" onRetry={() => {}} />,
		);
		expect(failed).toContain("Settings failed to load");
		expect(failed).toContain("Host rejected the Read");
		expect(failed).toContain("Retry");

		const withErrors = renderToStaticMarkup(
			<SettingsPanelView
				panel={samplePanel}
				selectedTabId="general"
				error="Refresh failed"
				warning="tools.approvalMode was saved, but the effective value is shadowed by the project layer."
				rowErrors={{ "general.autoStart": "Invalid value for general.autoStart" }}
				onSave={() => {}}
			/>,
		);
		expect(withErrors).toContain("Refresh failed");
		expect(withErrors).toContain("shadowed by the project layer");
		expect(withErrors).toContain("Invalid value for general.autoStart");
	});

	test("uses bilingual UI copy for the settings panel", () => {
		setLocale("zh-CN");
		const markup = renderToStaticMarkup(
			<SettingsPanelView
				panel={samplePanel}
				selectedTabId="general"
				onSave={() => {}}
				onRefresh={() => {}}
			/>,
		);
		expect(markup).toContain("设置");
		expect(markup).toContain("设置分组");
		expect(markup).toContain("刷新");
		expect(markup).toContain("敏感");
		expect(markup).toContain("只读");
		expect(markup).toContain("控件在网页端没有编辑器");
	});
});

describe("settings operations", () => {
	test("loads the localized panel through settings.panel.get", async () => {
		const queries: Array<{ readonly name: string; readonly input: unknown }> = [];
		const client = {
			async query(name: string, input: unknown) {
				queries.push({ name, input });
				return samplePanel;
			},
		} as unknown as PagesClient;
		const result = await loadSettingsPanel(client, "zh");
		expect(result).toBe(samplePanel);
		expect(queries).toEqual([{ name: "settings.panel.get", input: { lang: "zh" } }]);
	});

	test("saves through settings.panel.set with path/value/lang and returns the refreshed panel", async () => {
		const refreshed: SettingsPanelReadModel = {
			...samplePanel,
			updatedAt: "2026-12-21T10:01:00.000Z",
		};
		const result: SettingsPanelSetResult = {
			ok: true,
			path: "general.autoStart",
			value: true,
			panel: refreshed,
		};
		const { client, calls } = receiptClient({ result });
		const saved = await saveSettingsPanel(client, {
			path: "general.autoStart",
			value: true,
			lang: "zh",
		});
		expect(saved.panel).toBe(refreshed);
		expect(saved.value).toBe(true);
		expect(calls).toEqual([
			{
				name: "settings.panel.set",
				input: { path: "general.autoStart", value: true, lang: "zh" },
			},
		]);
	});

	test("propagates Host errors from settings.panel.set", async () => {
		const { client } = receiptClient({
			error: { code: "INVALID_ARGUMENT", message: "Invalid value for general.autoStart" },
		});
		await expect(
			saveSettingsPanel(client, { path: "general.autoStart", value: "yes" }),
		).rejects.toMatchObject({
			code: "INVALID_ARGUMENT",
			message: "Invalid value for general.autoStart",
		});
	});
});
