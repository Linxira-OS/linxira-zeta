/** @jsxImportSource @linxiraos/pi-tui */
/**
 * Chinese locale regression coverage for the chrome that used to stay in
 * English: fullscreen transcript search, move/MCP/usage/context overlays,
 * shared selector chrome and segmented selectors.
 */
import { afterEach, describe, expect, it } from "bun:test";
import { setTuiTextSource } from "@linxiraos/pi-tui";
import { createTestTerminal } from "@linxiraos/pi-tui/testing/terminal";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";
import { currentTheme } from "@linxiraos/pi-tui/theme/runtime";
import { setLanguage } from "../../src/i18n";
import { wireTuiTexts } from "../../src/i18n/wire-tui";
import { fullscreenMenuView, usageDashboardView } from "../../src/modes/controllers/selector-views";
import type { ContextViewData } from "../../src/session/context-view-model";
import { ContextViewer, ContextViewerModel, contextHead } from "../../src/ui/overlays/panels/context-viewer";
import { MCPAddWizard } from "../../src/ui/overlays/panels/mcp-add-wizard";
import { MCPAddWizardModel } from "../../src/ui/overlays/panels/mcp-add-wizard-model";
import { MoveOverlay } from "../../src/ui/overlays/panels/move-overlay";
import { SelectCard } from "../../src/ui/overlays/panels/select-card";
import { UsageDashboard } from "../../src/ui/overlays/panels/usage-dashboard";
import { UsageDashboardModel } from "../../src/ui/overlays/panels/usage-dashboard-model";
import { SelectSheet } from "../../src/ui/overlays/pickers/select-sheet";
import { initTheme } from "../../src/ui/theme/service";
import { mountSessionSelector, sessionEntry } from "../helpers/session-selector";
import { nativeShell } from "../helpers/native-shell";
import { findKind, mountOverlay } from "../helpers/overlay-terminal";

afterEach(() => {
	setLanguage("en");
	setTuiTextSource(undefined);
});

describe("Chinese chrome", () => {
	it("localizes the fullscreen transcript search bar", () => {
		setLanguage("zh");
		wireTuiTexts();
		const term = createTestTerminal(
			() => ({
				main: <rows lines={["alpha", "beta"]} />,
				dock: <rows lines={["draft"]} />,
			}),
			{ screen: () => "fullscreen", columns: 100, rows: 8 },
		);
		try {
			term.render();
			expect(term.backend.openSearch()).toBe(true);
			term.type("zzz");
			term.render();
			const bar = term.screen().at(-1) ?? "";
			expect(bar).toContain("查找：");
			expect(bar).toContain("无匹配");
			expect(bar).toContain("下一个");
			expect(bar).toContain("取消");
			expect(bar).not.toContain("Find:");
			expect(bar).not.toContain("No matches");
		} finally {
			term.dispose();
		}
	});

	it("localizes the move dialog title, prompt, hint and empty state", () => {
		setLanguage("zh");
		const term = mountOverlay(() => <MoveOverlay cwd="/work" source={{ search: () => [] }} onDone={() => {}} />, {
			columns: 90,
			rows: 20,
		});
		try {
			const text = () => term.screen().join("\n");
			expect(text()).toContain("移动到目录");
			expect(text()).toContain("路径：");
			expect(text()).toContain("输入过滤");
			expect(text()).toContain("接受");
			expect(text()).toContain("确认");
			expect(text()).toContain("取消");
			term.type("zzz");
			expect(text()).toContain("没有匹配的目录");
		} finally {
			term.dispose();
		}
	});

	it("localizes context viewer title and Back/Close actions", async () => {
		setLanguage("zh");
		const data = {
			breakdown: {
				contextWindow: 1_000,
				usedTokens: 100,
				freeTokens: 900,
				autoCompactBufferTokens: 0,
				categories: [],
			},
			notices: [],
			categories: [
				{
					id: "system-prompt",
					label: "System Prompt",
					tokens: 100,
					entries: [{ id: "entry-1", label: "entry", tokens: 100, text: "body" }],
				},
			],
		} as unknown as ContextViewData;
		const model = new ContextViewerModel(
			data,
			() => 20,
			() => {},
		);
		await using ui = await nativeShell();
		ui.shell.overlays.show(() => fullscreenMenuView("context", <ContextViewer model={model} />));
		expect(ui.node("button", "close").p.text).toBe("关闭");
		expect(
			contextHead(model)
				.map(span => span.t)
				.join(""),
		).toContain("上下文");
		model.activate();
		model.touch();
		expect(ui.node("button", "back").p.text).toBe("返回");
	});

	it("localizes the native usage sheet head, tabs and Close action", async () => {
		setLanguage("zh");
		const model = new UsageDashboardModel({
			reports: [],
			renderDetail: () => "",
			loadActivity: async push => push([]),
			onClose: () => {},
			terminalRows: () => 30,
			now: () => 0,
		});
		await model.loaded;
		try {
			await using ui = await nativeShell();
			ui.shell.overlays.show(() =>
				usageDashboardView(true, <UsageDashboard model={model} />, key => model.key(key.id)),
			);
			expect(ui.node("overlay", "usage-dashboard").p.head).toBe("用量");
			const tabs = ui.node("tabs").p;
			const labels = Array.isArray(tabs.items)
				? tabs.items.map(item => (item && typeof item === "object" && "label" in item ? item.label : undefined))
				: [];
			expect(labels).toEqual(["概览", "详情"]);
			expect(ui.node("button", "close").p.text).toBe("关闭");
		} finally {
			model.close();
		}
	});

	it("localizes the MCP add sheet head and action buttons", async () => {
		setLanguage("zh");
		const model = new MCPAddWizardModel(
			{
				validateServerName: () => undefined,
				analyzeAuthError: () => ({ requiresAuth: false }),
				discoverOAuthEndpoints: async () => null,
				fetchResourceMetadataScopes: async () => undefined,
			},
			{ onComplete: () => {}, onCancel: () => {} },
			{ theme: currentTheme },
		);
		await using ui = await nativeShell();
		ui.shell.overlays.show(() => <MCPAddWizard model={model} />);
		expect(ui.node("overlay", "sheet").p.head).toBe("添加 MCP 服务器");
		expect(ui.node("button", "cancel").p.text).toBe("取消");
		expect(ui.node("button", "next").p.text).toBe("继续");
	});

	it("localizes small selector sheet defaults and select-card search chrome", async () => {
		setLanguage("zh");
		await using ui = await nativeShell();
		ui.shell.overlays.show(() => (
			<SelectSheet title="工具" items={[{ id: "a", label: "A" }]} onPick={() => {}} onCancel={() => {}} />
		));
		const picker = ui.node("picker").p;
		expect(picker.noun).toBe("选项");
		const actionLabels = Array.isArray(picker.actions)
			? picker.actions.map(action =>
					action && typeof action === "object" && "label" in action ? action.label : undefined,
				)
			: [];
		expect(actionLabels).toEqual(["选择", "关闭"]);
		ui.shell.overlays.closeAll();

		const term = createTestTerminal(
			() => ({
				main: (
					<SelectCard
						title="工具"
						items={[
							{ value: "a", label: "Tool A" },
							{ value: "b", label: "Tool B" },
							{ value: "c", label: "Tool C" },
						]}
						maxVisible={2}
						onPick={() => {}}
						onCancel={() => {}}
					/>
				),
			}),
			{ columns: 60, rows: 20, theme: loadThemeSync("dark") },
		);
		try {
			term.focus(findKind(term.surface.main()[0]!, "list") ?? null);
			term.render();
			expect(term.screen().join("\n")).toContain("输入以搜索");
			term.type("zzz");
			expect(term.screen().join("\n")).toContain("搜索：zzz");
			expect(term.screen().join("\n")).toContain("没有匹配的条目");
		} finally {
			term.dispose();
		}
	});

	it("shows singular English transcript segment copy", () => {
		initTheme();
		setLanguage("en");
		const picker = mountSessionSelector({
			sessions: [sessionEntry("one-segment", "First prompt", "2024-01-03T00:00:00Z", { continuationCount: 1 })],
		});
		try {
			expect(picker.screen()).toContain("1 segment");
			expect(picker.screen()).not.toContain("1 segments");
			setLanguage("zh");
			expect(picker.screen()).toContain("1 个分段");
		} finally {
			picker.term.dispose();
		}
	});
});
