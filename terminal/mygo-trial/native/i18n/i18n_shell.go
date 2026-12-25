// SPDX-License-Identifier: Apache-2.0

package i18n

// Keys added for the 1.6.0 shell chrome: right widget rail, workspace menu,
// Git dock and first-run welcome guide. English is the source of truth; both
// catalogs carry the same set.
const (
	// Right widget rail.
	RailLabel     Key = "rail.label"
	RailTerminal  Key = "rail.terminal"
	RailFiles     Key = "rail.files"
	RailWeb       Key = "rail.web"
	RailSystem    Key = "rail.system"
	RailResources Key = "rail.resources"
	RailGit       Key = "rail.git"
	RailSettings  Key = "rail.settings"

	// Terminal-owned left rail.
	LeftRailLabel                      Key = "leftRail.label"
	LeftRailTitle                      Key = "leftRail.title"
	LeftRailShow                       Key = "leftRail.show"
	LeftRailHide                       Key = "leftRail.hide"
	LeftRailRefresh                    Key = "leftRail.refresh"
	LeftRailWorkspaceSection           Key = "leftRail.workspaceSection"
	LeftRailTerminalSection            Key = "leftRail.terminalSection"
	LeftRailConversationsSection       Key = "leftRail.conversationsSection"
	LeftRailNewTab                     Key = "leftRail.newTab"
	LeftRailNoWorkspaces               Key = "leftRail.noWorkspaces"
	LeftRailNoTabs                     Key = "leftRail.noTabs"
	LeftRailConversationsLoading       Key = "leftRail.conversationsLoading"
	LeftRailConversationsUnavailable   Key = "leftRail.conversationsUnavailable"
	LeftRailConversationsStartServe    Key = "leftRail.conversationsStartServe"
	LeftRailConversationsOpenInBrowser Key = "leftRail.conversationsOpenInBrowser"
	LayoutStudioName                   Key = "layout.studioName"
	LayoutStudioStage                  Key = "layout.studioStage"

	// Workspace menu.
	WorkspaceMenuLabelFormat Key = "workspace.menuLabelFormat"
	WorkspaceSwitch          Key = "workspace.switch"
	WorkspaceOpen            Key = "workspace.open"
	WorkspaceSave            Key = "workspace.save"
	WorkspaceFallbackName    Key = "workspace.fallbackName"

	// Git right dock.
	GitDockTitle   Key = "git.dockTitle"
	GitChangesTab  Key = "git.changesTab"
	GitBranchesTab Key = "git.branchesTab"

	// Top chrome.
	ChromeCommandPalette Key = "chrome.commandPalette"
	ChromeSearchTerminal Key = "chrome.searchTerminal"
	ChromeNotifications  Key = "chrome.notifications"
	ChromeAddBlock       Key = "chrome.addBlock"
	ChromeSearchHint     Key = "chrome.searchHint"
	ChromeSearchEmpty    Key = "chrome.searchEmpty"
	ChromeSearchCount    Key = "chrome.searchCount"
	ChromeSearchNext     Key = "chrome.searchNext"
	ChromeSearchPrevious Key = "chrome.searchPrevious"
	ChromeNoFocusedTerm  Key = "chrome.noFocusedTerminal"
	ChromeAppSettings    Key = "chrome.appSettings"

	// First-run welcome guide.
	WelcomeTitle          Key = "welcome.title"
	WelcomeSubtitle       Key = "welcome.subtitle"
	WelcomeTabsTitle      Key = "welcome.tabsTitle"
	WelcomeTabsBody       Key = "welcome.tabsBody"
	WelcomePanesTitle     Key = "welcome.panesTitle"
	WelcomePanesBody      Key = "welcome.panesBody"
	WelcomeRailTitle      Key = "welcome.railTitle"
	WelcomeRailBody       Key = "welcome.railBody"
	WelcomeWorkspaceTitle Key = "welcome.workspaceTitle"
	WelcomeWorkspaceBody  Key = "welcome.workspaceBody"
	WelcomeHelpTitle      Key = "welcome.helpTitle"
	WelcomeHelpBody       Key = "welcome.helpBody"
	WelcomeDontShowAgain  Key = "welcome.dontShowAgain"
	WelcomeLanguage       Key = "welcome.language"
	WelcomeStar           Key = "welcome.star"

	// Shared dialog actions.
	CommonSaving Key = "common.saving"
	CommonCancel Key = "common.cancel"
	CommonSave   Key = "common.save"

	// Terminal session selector (terminal-owned durable jobs, not agent chat).
	SessionSelectorTitle          Key = "sessionSelector.title"
	SessionSelectorSubtitle       Key = "sessionSelector.subtitle"
	SessionSelectorClose          Key = "sessionSelector.close"
	SessionSelectorReload         Key = "sessionSelector.reload"
	SessionSelectorLoading        Key = "sessionSelector.loading"
	SessionSelectorEmptyTitle     Key = "sessionSelector.emptyTitle"
	SessionSelectorEmptyBody      Key = "sessionSelector.emptyBody"
	SessionSelectorErrorTitle     Key = "sessionSelector.errorTitle"
	SessionSelectorUnavailable    Key = "sessionSelector.unavailable"
	SessionSelectorUnknownCommand Key = "sessionSelector.unknownCommand"
	SessionSelectorCount          Key = "sessionSelector.count"
	SessionSelectorNewTerminal    Key = "sessionSelector.newTerminal"
	SessionSelectorWorking        Key = "sessionSelector.working"
	SessionStateRunning           Key = "sessionSelector.stateRunning"
	SessionStateAttached          Key = "sessionSelector.stateAttached"
	SessionStateStopped           Key = "sessionSelector.stateStopped"
	SessionKindShell              Key = "sessionSelector.kindShell"
	SessionKindTask               Key = "sessionSelector.kindTask"
	SessionFocus                  Key = "sessionSelector.focus"
	SessionRestart                Key = "sessionSelector.restart"
	SessionReattach               Key = "sessionSelector.reattach"
	SessionTerminate              Key = "sessionSelector.terminate"
	SessionTerminateTitle         Key = "sessionSelector.terminateTitle"
	SessionTerminateBody          Key = "sessionSelector.terminateBody"
	SessionTerminateBodyFallback  Key = "sessionSelector.terminateBodyFallback"
	SessionTerminateConfirm       Key = "sessionSelector.terminateConfirm"
	SessionAttachedBlock          Key = "sessionSelector.attachedBlock"

	// Built-in Kanban document view.
	BlockKanban               Key = "block.kanban"
	KanbanSubtitle            Key = "kanban.subtitle"
	KanbanAddColumn           Key = "kanban.addColumn"
	KanbanAddCardFormat       Key = "kanban.addCardFormat"
	KanbanColumnActionsFormat Key = "kanban.columnActionsFormat"
	KanbanCardActionsFormat   Key = "kanban.cardActionsFormat"
	KanbanColumnLabelFormat   Key = "kanban.columnLabelFormat"
	KanbanCardLabelFormat     Key = "kanban.cardLabelFormat"
	KanbanBoardSummaryFormat  Key = "kanban.boardSummaryFormat"
	KanbanCardCountFormat     Key = "kanban.cardCountFormat"
	KanbanNewColumnTitle      Key = "kanban.newColumnTitle"
	KanbanRenameColumnTitle   Key = "kanban.renameColumnTitle"
	KanbanAddCardTitle        Key = "kanban.addCardTitle"
	KanbanEditCardTitle       Key = "kanban.editCardTitle"
	KanbanColumnName          Key = "kanban.columnName"
	KanbanCardText            Key = "kanban.cardText"
	KanbanEditCard            Key = "kanban.editCard"
	KanbanDeleteCard          Key = "kanban.deleteCard"
	KanbanRenameColumn        Key = "kanban.renameColumn"
	KanbanDeleteColumn        Key = "kanban.deleteColumn"
	KanbanMoveLeft            Key = "kanban.moveLeft"
	KanbanMoveRight           Key = "kanban.moveRight"
	KanbanEmptyTitle          Key = "kanban.emptyTitle"
	KanbanEmptyBody           Key = "kanban.emptyBody"
	KanbanErrorTitle          Key = "kanban.errorTitle"
	KanbanErrorBody           Key = "kanban.errorBody"
	KanbanReset               Key = "kanban.reset"
	KanbanUntitledColumn      Key = "kanban.untitledColumn"
	KanbanUntitledCard        Key = "kanban.untitledCard"
	KanbanDefaultToDo         Key = "kanban.defaultToDo"
	KanbanDefaultInProgress   Key = "kanban.defaultInProgress"
	KanbanDefaultDone         Key = "kanban.defaultDone"
	KanbanLimitReached        Key = "kanban.limitReached"
	KanbanSaveFailed          Key = "kanban.saveFailed"

	// Built-in Canvas document view.
	BlockCanvas             Key = "block.canvas"
	CanvasSubtitle          Key = "canvas.subtitle"
	CanvasHint              Key = "canvas.hint"
	CanvasAddNote           Key = "canvas.addNote"
	CanvasAddShape          Key = "canvas.addShape"
	CanvasFit               Key = "canvas.fit"
	CanvasReset             Key = "canvas.reset"
	CanvasResetTitle        Key = "canvas.resetTitle"
	CanvasResetBody         Key = "canvas.resetBody"
	CanvasResetConfirm      Key = "canvas.resetConfirm"
	CanvasItemActionsFormat Key = "canvas.itemActionsFormat"
	CanvasItemLabelFormat   Key = "canvas.itemLabelFormat"
	CanvasKindNote          Key = "canvas.kindNote"
	CanvasKindShape         Key = "canvas.kindShape"
	CanvasEditText          Key = "canvas.editText"
	CanvasDeleteItem        Key = "canvas.deleteItem"
	CanvasTextLabel         Key = "canvas.textLabel"
	CanvasEmptyTitle        Key = "canvas.emptyTitle"
	CanvasEmptyBody         Key = "canvas.emptyBody"
	CanvasErrorTitle        Key = "canvas.errorTitle"
	CanvasErrorBody         Key = "canvas.errorBody"
	CanvasErrorReset        Key = "canvas.errorReset"
	CanvasSaveFailed        Key = "canvas.saveFailed"
	CanvasLimitReached      Key = "canvas.limitReached"
	CanvasUntitled          Key = "canvas.untitled"
	CanvasItemCountFormat   Key = "canvas.itemCountFormat"
)

func init() {
	messages := map[Key][2]string{
		// Rail.
		RailLabel:     {"Widget rail", "组件栏"},
		RailTerminal:  {"Terminal", "终端"},
		RailFiles:     {"Files", "文件"},
		RailWeb:       {"Web", "网页"},
		RailSystem:    {"System", "系统"},
		RailResources: {"Resources", "资源"},
		RailGit:       {"Git", "Git"},
		RailSettings:  {"Settings", "设置"},

		// Left rail.
		LeftRailLabel:                      {"Left rail", "左侧栏"},
		LeftRailTitle:                      {"Navigator", "导航"},
		LeftRailShow:                       {"Show left rail", "显示左侧栏"},
		LeftRailHide:                       {"Hide left rail", "隐藏左侧栏"},
		LeftRailRefresh:                    {"Refresh conversations", "刷新会话列表"},
		LeftRailWorkspaceSection:           {"Workspace", "工作区"},
		LeftRailTerminalSection:            {"Terminal tabs", "终端标签页"},
		LeftRailConversationsSection:       {"Conversations", "会话"},
		LeftRailNewTab:                     {"New terminal tab", "新建终端标签页"},
		LeftRailNoWorkspaces:               {"No saved workspaces", "没有已保存的工作区"},
		LeftRailNoTabs:                     {"No terminal tabs", "没有终端标签页"},
		LeftRailConversationsLoading:       {"Loading conversations…", "正在加载会话…"},
		LeftRailConversationsUnavailable:   {"Conversations are unavailable. Check that zetacode serve is running.", "会话暂不可用。请确认 zetacode serve 正在运行。"},
		LeftRailConversationsStartServe:    {"Start zetacode serve to list conversations.", "请启动 zetacode serve 以列出会话。"},
		LeftRailConversationsOpenInBrowser: {"Open in browser", "在浏览器中打开"},
		LayoutStudioName:                   {"Studio", "工作室"},
		LayoutStudioStage:                  {"Terminal stage", "终端舞台"},

		// Workspace menu.
		WorkspaceMenuLabelFormat: {"Workspace: %s", "工作区：%s"},
		WorkspaceSwitch:          {"Switch workspace", "切换工作区"},
		WorkspaceOpen:            {"Open workspace", "打开工作区"},
		WorkspaceSave:            {"Save workspace", "保存工作区"},
		WorkspaceFallbackName:    {"Workspace", "工作区"},

		// Git dock.
		GitDockTitle:   {"Git", "Git"},
		GitChangesTab:  {"Changes", "更改"},
		GitBranchesTab: {"Branches", "分支"},

		// Top chrome.
		ChromeCommandPalette: {"Command palette", "命令面板"},
		ChromeSearchTerminal: {"Search terminal", "搜索终端"},
		ChromeNotifications:  {"Notification settings", "通知设置"},
		ChromeAddBlock:       {"Add a tab or pane", "添加标签页或窗格"},
		ChromeSearchHint:     {"Search this terminal's output", "搜索当前终端输出"},
		ChromeSearchEmpty:    {"No matches", "没有匹配项"},
		ChromeSearchCount:    {"%d of %d", "第 %d 个，共 %d 个"},
		ChromeSearchNext:     {"Next match", "下一个匹配"},
		ChromeSearchPrevious: {"Previous match", "上一个匹配"},
		ChromeNoFocusedTerm:  {"Focus a terminal to search its output.", "请先聚焦一个终端再搜索输出。"},
		ChromeAppSettings:    {"App settings", "应用设置"},

		// Welcome guide.
		WelcomeTitle:     {"Welcome to Zeta Terminal", "欢迎使用 Zeta 终端"},
		WelcomeSubtitle:  {"A quick tour of the native workspace.", "原生工作区快速导览。"},
		WelcomeTabsTitle: {"Tabs and tear-out", "标签页与拆分"},
		WelcomeTabsBody: {
			"Use the top tab strip to switch tabs or press + for a new tab. Drag a tab to reorder it, or pull it past the window edge to tear it out into its own window.",
			"使用顶部标签栏切换标签页，或点击 + 新建标签页。拖动标签页可重新排序，拖出窗口即可拆分为独立窗口。",
		},
		WelcomePanesTitle: {"Tiles and pane tabs", "平铺与窗格标签页"},
		WelcomePanesBody: {
			"Split the focused tile from its right-click menu or with Ctrl+D / Ctrl+Shift+D. Add pane tabs with + in the pane tab strip, and drag a pane tab out to open it in a new window.",
			"通过右键菜单或 Ctrl+D / Ctrl+Shift+D 拆分当前平铺。使用窗格标签栏的 + 添加窗格标签，拖出窗格标签可新建窗口。",
		},
		WelcomeRailTitle: {"Right widget rail", "右侧组件栏"},
		WelcomeRailBody: {
			"The right rail opens Terminal, Files, Web, System Info, Resource Manager, Git and Settings. Files opens a directory preview that follows the focused workspace directory.",
			"右侧组件栏可打开终端、文件、网页、系统信息、资源管理器、Git 与设置。文件预览会跟随当前工作区目录。",
		},
		WelcomeWorkspaceTitle: {"Workspace menu", "工作区菜单"},
		WelcomeWorkspaceBody: {
			"Click the workspace name at the top-left to open/switch workspaces or create a new one. Right-click it for open/switch, save, new, rename and delete actions.",
			"点击左上角的工作区名称可打开/切换或新建工作区。右键点击该名称可打开/切换、保存、新建、重命名或删除工作区。",
		},
		WelcomeHelpTitle: {"Help and shortcuts", "帮助与快捷键"},
		WelcomeHelpBody: {
			"Press F1 at any time for the full guide. Drag the empty top chrome to move the window; the buttons on the right minimize, maximize or close it.",
			"随时按 F1 查看完整指南。拖动顶部空白区域可移动窗口；右上角按钮可最小化、最大化或关闭窗口。",
		},
		WelcomeDontShowAgain: {"Don't show again", "不再显示"},
		WelcomeLanguage:      {"Language", "语言"},
		WelcomeStar:          {"Star on GitHub", "在 GitHub 上加星"},

		// Shared dialog actions.
		CommonSaving: {"Saving…", "正在保存…"},
		CommonCancel: {"Cancel", "取消"},
		CommonSave:   {"Save", "保存"},

		// Kanban.
		BlockKanban:               {"Kanban", "看板"},
		KanbanSubtitle:            {"Columns and cards saved in this block", "列与卡片保存在此区块中"},
		KanbanAddColumn:           {"Add column", "添加列"},
		KanbanAddCardFormat:       {"Add card to %s", "向 %s 添加卡片"},
		KanbanColumnActionsFormat: {"Column actions for %s", "%s 的列操作"},
		KanbanCardActionsFormat:   {"Card actions for %s", "%s 的卡片操作"},
		KanbanColumnLabelFormat:   {"Column: %s", "列：%s"},
		KanbanCardLabelFormat:     {"Card: %s", "卡片：%s"},
		KanbanBoardSummaryFormat:  {"Columns: %d · Cards: %d", "列：%d · 卡片：%d"},
		KanbanCardCountFormat:     {"Cards: %d", "卡片：%d"},
		KanbanNewColumnTitle:      {"New column", "新建列"},
		KanbanRenameColumnTitle:   {"Rename column", "重命名列"},
		KanbanAddCardTitle:        {"Add card", "添加卡片"},
		KanbanEditCardTitle:       {"Edit card", "编辑卡片"},
		KanbanColumnName:          {"Column name", "列名称"},
		KanbanCardText:            {"Card text", "卡片文本"},
		KanbanEditCard:            {"Edit card text", "编辑卡片文本"},
		KanbanDeleteCard:          {"Delete card", "删除卡片"},
		KanbanRenameColumn:        {"Rename column", "重命名列"},
		KanbanDeleteColumn:        {"Delete column and its cards", "删除列及其卡片"},
		KanbanMoveLeft:            {"Move left", "向左移动"},
		KanbanMoveRight:           {"Move right", "向右移动"},
		KanbanEmptyTitle:          {"No columns yet", "还没有列"},
		KanbanEmptyBody:           {"Add a column to start planning in this block.", "添加一列，在此区块中开始规划。"},
		KanbanErrorTitle:          {"Kanban data could not be read", "无法读取看板数据"},
		KanbanErrorBody:           {"The saved board is invalid, too large, or from an unknown version. The original data is kept until you add a column or reset the board.", "保存的看板无效、过大或版本未知。在你添加列或重置看板之前，原始数据会保留。"},
		KanbanReset:               {"Reset board", "重置看板"},
		KanbanUntitledColumn:      {"Untitled column", "未命名列"},
		KanbanUntitledCard:        {"Untitled card", "未命名卡片"},
		KanbanDefaultToDo:         {"To do", "待办"},
		KanbanDefaultInProgress:   {"In progress", "进行中"},
		KanbanDefaultDone:         {"Done", "已完成"},
		KanbanLimitReached:        {"This board has reached its column, card, or size limit.", "此看板已达到列数、卡片数或大小上限。"},
		KanbanSaveFailed:          {"Could not save Kanban changes; the last saved board is shown.", "无法保存看板更改；已显示上次保存的看板。"},

		// Terminal session selector.
		SessionSelectorTitle:          {"Terminal sessions", "终端会话"},
		SessionSelectorSubtitle:       {"Durable shell jobs this terminal manages", "此终端管理的持久化 Shell 任务"},
		SessionSelectorClose:          {"Close terminal sessions", "关闭终端会话"},
		SessionSelectorReload:         {"Reload terminal sessions", "重新加载终端会话"},
		SessionSelectorLoading:        {"Loading terminal sessions…", "正在加载终端会话…"},
		SessionSelectorEmptyTitle:     {"No terminal sessions", "没有终端会话"},
		SessionSelectorEmptyBody:      {"Durable shell jobs started on a remote connection show here.", "在远程连接上启动的持久化 Shell 任务会显示在这里。"},
		SessionSelectorErrorTitle:     {"Could not load terminal sessions", "无法加载终端会话"},
		SessionSelectorUnavailable:    {"The terminal backend is not connected.", "终端后端未连接。"},
		SessionSelectorUnknownCommand: {"Unknown command", "未知命令"},
		SessionSelectorCount:          {"%d sessions", "%d 个会话"},
		SessionSelectorNewTerminal:    {"New terminal", "新建终端"},
		SessionSelectorWorking:        {"Working…", "处理中…"},
		SessionStateRunning:           {"Running", "运行中"},
		SessionStateAttached:          {"Attached", "已附加"},
		SessionStateStopped:           {"Stopped", "已停止"},
		SessionKindShell:              {"Shell", "Shell"},
		SessionKindTask:               {"Task", "任务"},
		SessionFocus:                  {"Focus block", "聚焦区块"},
		SessionRestart:                {"Restart session", "重启会话"},
		SessionReattach:               {"Re-attach session", "重新附加会话"},
		SessionTerminate:              {"Terminate session", "终止会话"},
		SessionTerminateTitle:         {"Terminate session?", "终止会话？"},
		SessionTerminateBody:          {"This ends “%s” and removes it from the list.", "这会结束“%s”并将其从列表中移除。"},
		SessionTerminateBodyFallback:  {"This ends the session and removes it from the list.", "这会结束该会话并将其从列表中移除。"},
		SessionTerminateConfirm:       {"Terminate", "终止"},
		SessionAttachedBlock:          {"Block %s", "区块 %s"},

		// Canvas.
		BlockCanvas:             {"Canvas", "画布"},
		CanvasSubtitle:          {"Freeform notes and shapes saved in this block", "自由便签与图形保存在此区块中"},
		CanvasHint:              {"Drag an item to move it. Focus an item and use the arrow keys to nudge it; Delete removes it.", "拖动项目可移动。聚焦项目后用方向键微调，按 Delete 删除。"},
		CanvasAddNote:           {"Add note", "添加便签"},
		CanvasAddShape:          {"Add shape", "添加形状"},
		CanvasFit:               {"Fit to canvas", "适应画布"},
		CanvasReset:             {"Reset canvas", "重置画布"},
		CanvasResetTitle:        {"Reset canvas?", "重置画布？"},
		CanvasResetBody:         {"This removes every note and shape from this canvas.", "这会从此画布中移除所有便签和图形。"},
		CanvasResetConfirm:      {"Reset", "重置"},
		CanvasItemActionsFormat: {"Item actions for %s", "%s 的项目操作"},
		CanvasItemLabelFormat:   {"%s: %s at %d, %d", "%s：%s，位置 %d，%d"},
		CanvasKindNote:          {"Note", "便签"},
		CanvasKindShape:         {"Shape", "图形"},
		CanvasEditText:          {"Edit text", "编辑文本"},
		CanvasDeleteItem:        {"Delete item", "删除项目"},
		CanvasTextLabel:         {"Text", "文本"},
		CanvasEmptyTitle:        {"Canvas is empty", "画布为空"},
		CanvasEmptyBody:         {"Add a note or shape to start drawing in this block.", "添加便签或图形，在此区块中开始绘制。"},
		CanvasErrorTitle:        {"Canvas data could not be read", "无法读取画布数据"},
		CanvasErrorBody:         {"The saved scene is invalid, too large, or from an unknown version. The original data is kept until you add an item or reset the canvas.", "保存的场景无效、过大或版本未知。在你添加项目或重置画布之前，原始数据会保留。"},
		CanvasErrorReset:        {"Discard and reset", "丢弃并重置"},
		CanvasSaveFailed:        {"Could not save canvas changes; the last saved scene is shown.", "无法保存画布更改；已显示上次保存的场景。"},
		CanvasLimitReached:      {"This canvas has reached its item or size limit.", "此画布已达到项目数或大小上限。"},
		CanvasUntitled:          {"Untitled", "未命名"},
		CanvasItemCountFormat:   {"Items: %d", "项目：%d"},
	}
	for key, pair := range messages {
		catalog[LocaleEnglish][key] = pair[0]
		catalog[LocaleChinese][key] = pair[1]
	}
}
