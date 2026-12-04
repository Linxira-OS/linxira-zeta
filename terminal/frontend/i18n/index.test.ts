import { afterEach, describe, expect, it } from "vitest";
import { getLocale, setLocale, subscribeLocale, t } from "./index";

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
});
