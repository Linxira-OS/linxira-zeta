import { afterEach, describe, expect, it } from "vitest";
import {
	agentLanguageToLocale,
	applyConfigLanguage,
	en,
	getLocale,
	LOCALES,
	localeLabel,
	localeToAgentLanguage,
	LOCALE_AGENT_TAGS,
	setLocale,
	subscribeLocale,
	syncLocaleFromAgentLanguage,
	t,
	zhCN,
} from "./index";

afterEach(() => setLocale("en"));

describe("terminal locale", () => {
	it("localizes the Team and Rooms labels that the fallback pages show", () => {
		setLocale("zh-CN");
		expect(t("team.nodeKind.agent")).toBe("代理");
		expect(t("team.agentRole.worker")).toBe("工作者");
		expect(t("team.detail.agent")).toBe("代理");
		expect(t("rooms.kind.repo")).toBe("仓库");
		expect(t("rooms.memberId")).toBe("代理 ID");
		expect(t("rooms.park")).toBe("挂起");
		expect(t("rooms.revive")).toBe("恢复");
		expect(t("teamWorkspace.roomKindCoordination")).toBe("协作");
		expect(t("teamWorkspace.taskStatusPending")).toBe("待处理");
		expect(t("teamWorkspace.leaseLive")).toBe("有效");
		expect(t("teamWorkspace.planStatusAwaitingApproval")).toBe("等待批准");
		expect(t("teamWorkspace.planStatusInProgress")).toBe("进行中");
		expect(t("teamWorkspace.runStatusRolledBack")).toBe("已回滚");
		expect(t("teamWorkspace.stepStatusCompensated")).toBe("已补偿");
		expect(t("teamWorkspace.bootstrapModeEngineer")).toBe("工程师");
		expect(t("teamWorkspace.adoptExisting")).toBe("接手目录中已有的仓库");
		expect(t("teamWorkspace.rollbackOnFailure")).toBe("失败时自动回滚");
		expect(t("teamWorkspace.stepKindInitTeam")).toBe("创建团队根目录");
		expect(t("teamWorkspace.existingTeamHint")).toContain("该 Team 已存在");
	});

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

	it("keeps both catalogues on the same key set with non-empty values", () => {
		const keys = Object.keys(en).sort();
		expect(Object.keys(zhCN).sort()).toEqual(keys);
		for (const key of keys) {
			expect(en[key as keyof typeof en], key).not.toBe("");
			expect(zhCN[key as keyof typeof zhCN], key).not.toBe("");
		}
	});

	it("maps terminal locales to agent tags and back", () => {
		expect(localeToAgentLanguage("zh-CN")).toBe("zh");
		expect(localeToAgentLanguage("en")).toBe("en");
		expect(agentLanguageToLocale("zh")).toBe("zh-CN");
		expect(agentLanguageToLocale("zh-CN")).toBe("zh-CN");
		expect(agentLanguageToLocale("en")).toBe("en");
		expect(agentLanguageToLocale("en-US")).toBe("en");
		expect(Object.keys(LOCALE_AGENT_TAGS).sort()).toEqual([...LOCALES].sort());
	});

	it("applies an agent language change to the TSP chrome without a restart", () => {
		expect(syncLocaleFromAgentLanguage("zh")).toBe(true);
		expect(getLocale()).toBe("zh-CN");
		expect(t("common.close")).toBe("关闭");
		expect(localeLabel()).toBe("中文");

		expect(syncLocaleFromAgentLanguage("en")).toBe(true);
		expect(getLocale()).toBe("en");
		expect(t("common.close")).toBe("Close");
	});

	it("ignores an unsupported agent locale instead of falling back to English", () => {
		setLocale("zh-CN");
		expect(syncLocaleFromAgentLanguage("fr")).toBe(false);
		expect(syncLocaleFromAgentLanguage("")).toBe(false);
		expect(syncLocaleFromAgentLanguage(null)).toBe(false);
		expect(getLocale()).toBe("zh-CN");
	});

	it("applies the global app:language setting and ignores unknown values", () => {
		expect(applyConfigLanguage("zh-CN")).toBe(true);
		expect(getLocale()).toBe("zh-CN");
		expect(applyConfigLanguage("en")).toBe(true);
		expect(getLocale()).toBe("en");
		expect(applyConfigLanguage("fr")).toBe(false);
		expect(applyConfigLanguage(undefined)).toBe(false);
		expect(getLocale()).toBe("en");
	});
});
