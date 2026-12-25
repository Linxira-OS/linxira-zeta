// SPDX-License-Identifier: Apache-2.0

// Package i18n holds the native MyGo shell's message catalog. English is the
// source of truth; zh-CN covers the same keys. Unknown locales and missing
// keys fall back to English so the native chrome always renders.
package i18n

import (
	"fmt"
	"strings"
)

// Locale tags used by Zeta Terminal.
const (
	LocaleEnglish = "en"
	LocaleChinese = "zh-CN"
	DefaultLocale = LocaleEnglish
)

// Key identifies one user-visible native message.
type Key string

const (
	// Application and common actions.
	AppName       Key = "app.name"
	CommonClose   Key = "common.close"
	CommonRetry   Key = "common.retry"
	CommonDismiss Key = "common.dismiss"

	// Connection status.
	StatusConnecting   Key = "status.connecting"
	StatusWaiting      Key = "status.waiting"
	StatusLoading      Key = "status.loading"
	StatusReconnecting Key = "status.reconnecting"
	StatusUnavailable  Key = "status.unavailable"

	// Native menu bar.
	MenuFile             Key = "menu.file"
	MenuEdit             Key = "menu.edit"
	MenuView             Key = "menu.view"
	MenuWindow           Key = "menu.window"
	MenuHelp             Key = "menu.help"
	MenuNewTab           Key = "menu.newTab"
	MenuNewBlock         Key = "menu.newBlock"
	MenuNewWorkspace     Key = "menu.newWorkspace"
	MenuRenameTab        Key = "menu.renameTab"
	MenuClosePane        Key = "menu.closePane"
	MenuCloseTab         Key = "menu.closeTab"
	MenuCloseWindow      Key = "menu.closeWindow"
	MenuSettings         Key = "menu.settings"
	MenuToggleSidebar    Key = "menu.toggleSidebar"
	MenuNextTab          Key = "menu.nextTab"
	MenuPreviousTab      Key = "menu.previousTab"
	MenuSplitRight       Key = "menu.splitRight"
	MenuSplitDown        Key = "menu.splitDown"
	MenuMagnifyPane      Key = "menu.magnifyPane"
	MenuRefocus          Key = "menu.refocus"
	MenuSwitchConnection Key = "menu.switchConnection"
	MenuReconnect        Key = "menu.reconnect"
	MenuMinimize         Key = "menu.minimize"
	MenuToggleFullScrn   Key = "menu.toggleFullScreen"
	MenuUserGuide        Key = "menu.userGuide"
	MenuDocumentation    Key = "menu.documentation"
	MenuAbout            Key = "menu.about"
	MenuUndo             Key = "menu.undo"
	MenuRedo             Key = "menu.redo"
	MenuCut              Key = "menu.cut"
	MenuCopy             Key = "menu.copy"
	MenuPaste            Key = "menu.paste"
	MenuSelectAll        Key = "menu.selectAll"

	// Block titles and new-block actions.
	BlockTerminal       Key = "block.terminal"
	BlockBrowser        Key = "block.browser"
	BlockPreview        Key = "block.preview"
	BlockPane           Key = "block.pane"
	BlockSettings       Key = "block.settings"
	BlockSysinfo        Key = "block.sysinfo"
	BlockProcessviewer  Key = "block.processviewer"
	BlockHelp           Key = "block.help"
	BlockTips           Key = "block.tips"
	BlockFallbackFormat Key = "block.blockFormat"
	BlockNewTerminal    Key = "block.newTerminal"
	BlockNewBrowser     Key = "block.newBrowser"
	BlockNewPreview     Key = "block.newPreview"
	BlockNewSettings    Key = "block.newSettings"
	BlockNewHelp        Key = "block.newHelp"

	// Shell chrome.
	ChromeCollapseSidebar        Key = "chrome.collapseSidebar"
	ChromeShowSidebar            Key = "chrome.showSidebar"
	ChromeWorkspaces             Key = "chrome.workspaces"
	WorkspaceStarterName         Key = "workspace.starterName"
	ChromeNewWorkspace           Key = "chrome.newWorkspace"
	ChromeNoWorkspaces           Key = "chrome.noWorkspaces"
	ChromeRenameWorkspace        Key = "chrome.renameWorkspace"
	ChromeDeleteWorkspace        Key = "chrome.deleteWorkspace"
	ChromeRenameTab              Key = "chrome.renameTab"
	ChromeCloseTab               Key = "chrome.closeTab"
	ChromeCloseOtherTabs         Key = "chrome.closeOtherTabs"
	ChromeNewTab                 Key = "chrome.newTab"
	ChromeTabs                   Key = "chrome.tabs"
	ChromePaneTabs               Key = "chrome.paneTabs"
	ChromeNewPaneTab             Key = "chrome.newPaneTab"
	ChromeEmptyWorkspace         Key = "chrome.emptyWorkspaceTitle"
	ChromeEmptyWorkspaceTip      Key = "chrome.emptyWorkspaceHint"
	ChromeStartBannerLabel       Key = "chrome.startBannerLabel"
	ChromeStartBannerProjectFmt  Key = "chrome.startBannerProject"
	ChromeStartBannerNoRepo      Key = "chrome.startBannerNoRepo"
	ChromeMissingBlock           Key = "chrome.missingBlockTitle"
	ChromeMissingBlockTip        Key = "chrome.missingBlockHint"
	ChromeEmptyPane              Key = "chrome.emptyPaneTitle"
	ChromeEmptyPaneTip           Key = "chrome.emptyPaneHint"
	ChromeUnavailableView        Key = "chrome.unavailableView"
	ChromeUnavailableHint        Key = "chrome.unavailableViewHint"
	ChromeOpenSettings           Key = "chrome.openSettings"
	ChromeNewBlock               Key = "chrome.newBlock"
	ChromeSplitRight             Key = "chrome.splitRight"
	ChromeSplitDown              Key = "chrome.splitDown"
	ChromeSplitLeft              Key = "chrome.splitLeft"
	ChromeSplitUp                Key = "chrome.splitUp"
	ChromeUnmagnifyPane          Key = "chrome.unmagnifyPane"
	ChromeMoveTabToNewWindow     Key = "chrome.moveTabToNewWindow"
	ChromeMovePaneTabToNewWindow Key = "chrome.movePaneTabToNewWindow"
	ChromeMinimizeWindow         Key = "chrome.minimizeWindow"
	ChromeMaximizeWindow         Key = "chrome.maximizeWindow"
	ChromeRestoreWindow          Key = "chrome.restoreWindow"
	ChromeCloseWindow            Key = "chrome.closeWindow"
	ChromeSidebarWorktree        Key = "chrome.sidebar.worktree"
	ChromeSidebarFiles           Key = "chrome.sidebar.files"
	ChromeSidebarBranches        Key = "chrome.sidebar.branches"
	ChromeSidebarWorkspaces      Key = "chrome.sidebar.workspaces"
	ChromeFileTree               Key = "chrome.fileTree"
	ChromeGitWorktree            Key = "chrome.gitWorktree"
	ChromeGitBranches            Key = "chrome.gitBranches"
	ChromeGitGraph               Key = "chrome.gitGraph"

	// Native git and file tree.
	GitWorktreeTitle           Key = "git.worktreeTitle"
	GitRefresh                 Key = "git.refresh"
	GitStageAll                Key = "git.stageAll"
	GitUnstageAll              Key = "git.unstageAll"
	GitCommit                  Key = "git.commit"
	GitCommitPlaceholder       Key = "git.commitPlaceholder"
	GitCommitMessageRequired   Key = "git.commitMessageRequired"
	GitNoChanges               Key = "git.noChanges"
	GitNotRepo                 Key = "git.notRepo"
	GitDetachedHead            Key = "git.detachedHead"
	GitBranchSwitch            Key = "git.branchSwitch"
	GitBranchCurrent           Key = "git.branchCurrent"
	GitBranchFilterPlaceholder Key = "git.branchFilterPlaceholder"
	GitNoBranches              Key = "git.noBranches"
	GitCountsFmt               Key = "git.countsFormat"
	GitHistoryTab              Key = "git.historyTab"
	GitDiffTab                 Key = "git.diffTab"
	GitNoCommits               Key = "git.noCommits"
	GitSelectCommit            Key = "git.selectCommit"
	GitSelectFile              Key = "git.selectFile"
	GitStagedLabel             Key = "git.stagedLabel"

	// System tray.
	TrayTooltip      Key = "tray.tooltip"
	TrayOpen         Key = "tray.open"
	TrayNewWindow    Key = "tray.newWindow"
	TraySettings     Key = "tray.settings"
	TrayStartAtLogin Key = "tray.startAtLogin"
	TrayCloseToTray  Key = "tray.closeToTray"
	TrayServeRefresh Key = "tray.serveRefresh"
	TrayServeRestart Key = "tray.serveRestart"
	TrayServeStop    Key = "tray.serveStop"
	TrayQuit         Key = "tray.quit"

	// Remote SSH.
	RemoteSSHTitle       Key = "remote.ssh.title"
	RemoteSSHLoading     Key = "remote.ssh.loading"
	RemoteSSHEmpty       Key = "remote.ssh.empty"
	RemoteSSHUnavailable Key = "remote.ssh.unavailable"
	RemoteSSHRetry       Key = "remote.ssh.retry"
	RemoteSSHAttachHint  Key = "remote.ssh.attachHint"

	// Remote SSH host inventory (add/edit/remove through the CLI registry).
	RemoteSSHAddHost             Key = "remote.ssh.addHost"
	RemoteSSHEdit                Key = "remote.ssh.edit"
	RemoteSSHRemove              Key = "remote.ssh.remove"
	RemoteSSHEditHostFormat      Key = "remote.ssh.editHostFormat"
	RemoteSSHRemoveHostFormat    Key = "remote.ssh.removeHostFormat"
	RemoteSSHFormAddTitle        Key = "remote.ssh.formAddTitle"
	RemoteSSHFormEditTitleFormat Key = "remote.ssh.formEditTitleFormat"
	RemoteSSHFormHint            Key = "remote.ssh.formHint"
	RemoteSSHNameLabel           Key = "remote.ssh.nameLabel"
	RemoteSSHHostLabel           Key = "remote.ssh.hostLabel"
	RemoteSSHUserLabel           Key = "remote.ssh.userLabel"
	RemoteSSHPortLabel           Key = "remote.ssh.portLabel"
	RemoteSSHKeyPathLabel        Key = "remote.ssh.keyPathLabel"
	RemoteSSHKeyPlaceholder      Key = "remote.ssh.keyPlaceholder"
	RemoteSSHCwdLabel            Key = "remote.ssh.cwdLabel"
	RemoteSSHStoredHint          Key = "remote.ssh.storedHint"
	RemoteSSHInvalidName         Key = "remote.ssh.invalidName"
	RemoteSSHInvalidHost         Key = "remote.ssh.invalidHost"
	RemoteSSHInvalidUser         Key = "remote.ssh.invalidUser"
	RemoteSSHInvalidPort         Key = "remote.ssh.invalidPort"
	RemoteSSHInvalidPath         Key = "remote.ssh.invalidPath"
	RemoteSSHMutationFailed      Key = "remote.ssh.mutationFailed"
	RemoteSSHRemoveTitle         Key = "remote.ssh.removeTitle"
	RemoteSSHRemoveConfirmFormat Key = "remote.ssh.removeConfirmFormat"
	RemoteSSHRemoveAction        Key = "remote.ssh.removeAction"

	// Close confirmation.
	DialogCloseRunningTitle Key = "dialog.closeRunning.title"
	DialogCloseRunningBody  Key = "dialog.closeRunning.body"
	DialogCloseAndHide      Key = "dialog.closeAndHide"
	DialogKeepOpen          Key = "dialog.keepOpen"

	// Settings surface.
	SettingsTitle                      Key = "settings.title"
	SettingsSubtitle                   Key = "settings.subtitle"
	SettingsSave                       Key = "settings.save"
	SettingsFilter                     Key = "settings.filter"
	SettingsNoMatches                  Key = "settings.noMatches"
	SettingsUnsaved                    Key = "settings.unsaved"
	SettingsReset                      Key = "settings.reset"
	SettingsUnavailable                Key = "settings.unavailable"
	SettingsLoading                    Key = "settings.loading"
	SettingsRPCNotReady                Key = "settings.rpcNotReady"
	SettingsInvalidNumber              Key = "settings.invalidNumber"
	SettingsLanguage                   Key = "settings.language"
	SettingsLanguageDescription        Key = "settings.languageDescription"
	SettingsLanguageEn                 Key = "settings.languageEn"
	SettingsLanguageZh                 Key = "settings.languageZh"
	SettingsAgentRenderer              Key = "settings.agentRenderer"
	SettingsAgentRendererDesc          Key = "settings.agentRendererDescription"
	SettingsAgentRendererTui           Key = "settings.agentRendererTui"
	SettingsAgentRendererTsp           Key = "settings.agentRendererTsp"
	SettingsCustomValue                Key = "settings.customValue"
	SettingsSectionGeneral             Key = "settings.section.general"
	SettingsSectionApplication         Key = "settings.section.application"
	SettingsSectionAgent               Key = "settings.section.agent"
	SettingsSectionTerminal            Key = "settings.section.terminal"
	SettingsSectionWindow              Key = "settings.section.window"
	SettingsSectionWeb                 Key = "settings.section.web"
	SettingsSectionEditor              Key = "settings.section.editor"
	SettingsSectionMarkdown            Key = "settings.section.markdown"
	SettingsSectionPreview             Key = "settings.section.preview"
	SettingsSectionAutoUpdate          Key = "settings.section.autoupdate"
	SettingsSectionConnections         Key = "settings.section.connections"
	SettingsSectionTelemetry           Key = "settings.section.telemetry"
	SettingsSectionDebug               Key = "settings.section.debug"
	SettingsSectionOther               Key = "settings.section.other"
	SettingsSectionReadOnly            Key = "settings.section.readonly"
	SettingsSaveFailed                 Key = "settings.saveFailed"
	SettingsSaved                      Key = "settings.saved"
	SettingsReload                     Key = "settings.reload"
	SettingsSearch                     Key = "settings.search"
	SettingsNavTerminal                Key = "settings.nav.terminal"
	SettingsNavZeta                    Key = "settings.nav.zeta"
	SettingsNavTerminalGeneral         Key = "settings.nav.terminalGeneral"
	SettingsNavTerminalTerminal        Key = "settings.nav.terminalTerminal"
	SettingsNavTerminalBrowser         Key = "settings.nav.terminalBrowser"
	SettingsNavZetaAgent               Key = "settings.nav.zetaAgent"
	SettingsNavZetaModels              Key = "settings.nav.zetaModels"
	SettingsStartAtLogin               Key = "settings.startAtLogin"
	SettingsStartAtLoginDesc           Key = "settings.startAtLoginDesc"
	SettingsCloseToTray                Key = "settings.closeToTray"
	SettingsCloseToTrayDesc            Key = "settings.closeToTrayDesc"
	SettingsDefaultNewBlock            Key = "settings.defaultNewBlock"
	SettingsDefaultNewBlockDesc        Key = "settings.defaultNewBlockDesc"
	SettingsDefaultNewBlockTerminal    Key = "settings.defaultNewBlockTerminal"
	SettingsDefaultNewBlockBrowser     Key = "settings.defaultNewBlockBrowser"
	SettingsDefaultNewBlockPreview     Key = "settings.defaultNewBlockPreview"
	SettingsAddMenuDelay               Key = "settings.addMenuDelay"
	SettingsAddMenuDelayDesc           Key = "settings.addMenuDelayDesc"
	SettingsShellPath                  Key = "settings.shellPath"
	SettingsShellPathDesc              Key = "settings.shellPathDesc"
	SettingsScrollback                 Key = "settings.scrollback"
	SettingsScrollbackDesc             Key = "settings.scrollbackDesc"
	SettingsCopyOnSelect               Key = "settings.copyOnSelect"
	SettingsCopyOnSelectDesc           Key = "settings.copyOnSelectDesc"
	SettingsShiftEnterNewline          Key = "settings.shiftEnterNewline"
	SettingsShiftEnterNewlineDesc      Key = "settings.shiftEnterNewlineDesc"
	SettingsInlineImages               Key = "settings.inlineImages"
	SettingsInlineImagesDesc           Key = "settings.inlineImagesDesc"
	SettingsDurableTerminal            Key = "settings.durableTerminal"
	SettingsDurableTerminalDesc        Key = "settings.durableTerminalDesc"
	SettingsCtrlVPaste                 Key = "settings.ctrlVPaste"
	SettingsCtrlVPasteDesc             Key = "settings.ctrlVPasteDesc"
	SettingsBellSound                  Key = "settings.bellSound"
	SettingsBellSoundDesc              Key = "settings.bellSoundDesc"
	SettingsBellIndicator              Key = "settings.bellIndicator"
	SettingsBellIndicatorDesc          Key = "settings.bellIndicatorDesc"
	SettingsDesktopNotifications       Key = "settings.desktopNotifications"
	SettingsDesktopNotificationsDesc   Key = "settings.desktopNotificationsDesc"
	SettingsCursorShape                Key = "settings.cursorShape"
	SettingsCursorShapeDesc            Key = "settings.cursorShapeDesc"
	SettingsCursorBlock                Key = "settings.cursorBlock"
	SettingsCursorBar                  Key = "settings.cursorBar"
	SettingsCursorUnderline            Key = "settings.cursorUnderline"
	SettingsCursorBlink                Key = "settings.cursorBlink"
	SettingsCursorBlinkDesc            Key = "settings.cursorBlinkDesc"
	SettingsTrimTrailingWhitespace     Key = "settings.trimTrailingWhitespace"
	SettingsTrimTrailingWhitespaceDesc Key = "settings.trimTrailingWhitespaceDesc"
	SettingsReduceMotion               Key = "settings.reduceMotion"
	SettingsReduceMotionDesc           Key = "settings.reduceMotionDesc"
	SettingsWindowLayout               Key = "settings.windowLayout"
	SettingsWindowLayoutDesc           Key = "settings.windowLayoutDesc"
	SettingsWindowLayoutTiled          Key = "settings.windowLayoutTiled"
	SettingsWindowLayoutSidebar        Key = "settings.windowLayoutSidebar"
	SettingsWindowLayoutStudio         Key = "settings.windowLayoutStudio"
	SettingsWindowLayoutFloating       Key = "settings.windowLayoutFloating"
	SettingsWindowLayoutDock           Key = "settings.windowLayoutDock"
	SettingsWindowLayoutReserved       Key = "settings.windowLayoutReserved"
	SettingsBrowserEngine              Key = "settings.browserEngine"
	SettingsBrowserEngineDesc          Key = "settings.browserEngineDesc"
	SettingsBrowserAvailable           Key = "settings.browserAvailable"
	SettingsBrowserUnavailable         Key = "settings.browserUnavailable"
	SettingsBrowserEngineWindows       Key = "settings.browserEngineWindows"
	SettingsBrowserEngineLinux         Key = "settings.browserEngineLinux"
	SettingsBrowserHome                Key = "settings.browserHome"
	SettingsBrowserHomeDesc            Key = "settings.browserHomeDesc"
	SettingsBrowserSearch              Key = "settings.browserSearch"
	SettingsBrowserSearchDesc          Key = "settings.browserSearchDesc"
	SettingsTerminalSectionDesc        Key = "settings.terminalSectionDesc"
	SettingsZetaSectionDesc            Key = "settings.zetaSectionDesc"
	SettingsAgentFilesDescription      Key = "settings.agentFilesDescription"
	SettingsAgentFilesSave             Key = "settings.agentFilesSave"
	SettingsAgentFilesSaved            Key = "settings.agentFilesSaved"
	SettingsAgentFilesSaveFailed       Key = "settings.agentFilesSaveFailed"
	SettingsAgentFilesUnavailable      Key = "settings.agentFilesUnavailable"
	SettingsAgentFilesMissing          Key = "settings.agentFilesMissing"
	SettingsAgentModelsLabel           Key = "settings.agentModelsLabel"
	SettingsAgentModelsPlaceholder     Key = "settings.agentModelsPlaceholder"
	SettingsAgentEnvEmpty              Key = "settings.agentEnvEmpty"
	SettingsAgentEnvValueSet           Key = "settings.agentEnvValueSet"
	SettingsAgentEnvValueLabel         Key = "settings.agentEnvValueLabel"
	SettingsAgentEnvValueLabelNamed    Key = "settings.agentEnvValueLabelNamed"
	SettingsAgentEnvValuePlaceholder   Key = "settings.agentEnvValuePlaceholder"
	SettingsAgentEnvReplace            Key = "settings.agentEnvReplace"
	SettingsAgentEnvCancel             Key = "settings.agentEnvCancel"
	SettingsAgentEnvAdd                Key = "settings.agentEnvAdd"
	SettingsAgentEnvNewKey             Key = "settings.agentEnvNewKey"
	SettingsAgentEnvInvalidKey         Key = "settings.agentEnvInvalidKey"
	SettingsAgentEnvInvalidKeyNamed    Key = "settings.agentEnvInvalidKeyNamed"
	SettingsAgentEnvHint               Key = "settings.agentEnvHint"
	SettingsBlockMovedTitle            Key = "settings.blockMovedTitle"
	SettingsBlockMovedDesc             Key = "settings.blockMovedDesc"
	SettingsOpen                       Key = "settings.open"

	// Help dialog and blocks.
	GuideLanguage Key = "guide.language"

	// About dialog.
	AboutTitle           Key = "about.title"
	AboutVersionFormat   Key = "about.versionFormat"
	AboutBuildTimeFormat Key = "about.buildTimeFormat"
	AboutDescription     Key = "about.description"
	AboutPlatformFormat  Key = "about.platformFormat"
	AboutGoFormat        Key = "about.goFormat"
	AboutDocumentation   Key = "about.documentation"
	AboutGitHub          Key = "about.github"

	// Tips block.
	TipsSubtitle   Key = "tips.subtitle"
	TipsShortcuts  Key = "tips.shortcuts"
	TipsEveryday   Key = "tips.everyday"
	TipsTabMenu    Key = "tips.tipTabMenu"
	TipsSettings   Key = "tips.tipSettings"
	TipsHelp       Key = "tips.tipHelp"
	TipsSplitChord Key = "tips.splitChord"

	// Terminal block status bar and actions.
	TerminalActions          Key = "terminal.actions"
	TerminalConnection       Key = "terminal.connection"
	TerminalConnectionLocal  Key = "terminal.connectionLocal"
	TerminalConnectionSwitch Key = "terminal.connectionSwitch"
	TerminalClear            Key = "terminal.clear"
	TerminalRestart          Key = "terminal.restart"
	TerminalDurableAwaiting  Key = "terminal.durableAwaiting"
	TerminalDurableAttached  Key = "terminal.durableAttached"
	TerminalDurableDetached  Key = "terminal.durableDetached"
	TerminalDurableStarting  Key = "terminal.durableStarting"
	TerminalDurableEnded     Key = "terminal.durableEnded"
	TerminalStandardSession  Key = "terminal.standardSession"
	TerminalRestartDurable   Key = "terminal.restartDurable"
	TerminalRestartStandard  Key = "terminal.restartStandard"
	TerminalJobStatusFormat  Key = "terminal.jobStatusFormat"

	// Sysinfo / Performance block.
	SysinfoSubtitle               Key = "sysinfo.subtitle"
	SysinfoCPU                    Key = "sysinfo.cpu"
	SysinfoMemory                 Key = "sysinfo.memory"
	SysinfoGPU                    Key = "sysinfo.gpu"
	SysinfoVRAM                   Key = "sysinfo.vram"
	SysinfoFan                    Key = "sysinfo.fan"
	SysinfoTemperature            Key = "sysinfo.temperature"
	SysinfoCores                  Key = "sysinfo.cores"
	SysinfoCoreFormat             Key = "sysinfo.coreFormat"
	SysinfoThreadFormat           Key = "sysinfo.threadFormat"
	SysinfoCoresFormat            Key = "sysinfo.coresFormat"
	SysinfoThreadsFormat          Key = "sysinfo.threadsFormat"
	SysinfoViewCores              Key = "sysinfo.viewCores"
	SysinfoViewThreads            Key = "sysinfo.viewThreads"
	SysinfoShowUnavailableSensors Key = "sysinfo.showUnavailableSensors"
	SysinfoLoadFormat             Key = "sysinfo.loadFormat"
	SysinfoHostname               Key = "sysinfo.hostname"
	SysinfoOS                     Key = "sysinfo.os"
	SysinfoArch                   Key = "sysinfo.arch"
	SysinfoLogicalCPUs            Key = "sysinfo.logicalCPUs"
	SysinfoProcessMemory          Key = "sysinfo.processMemory"
	SysinfoGoroutines             Key = "sysinfo.goroutines"
	SysinfoUpdatedFormat          Key = "sysinfo.updatedFormat"
	SysinfoWaiting                Key = "sysinfo.waiting"
	SysinfoLocalFallback          Key = "sysinfo.localFallback"
	SysinfoAvailableFormat        Key = "sysinfo.availableFormat"
	SysinfoUnavailable            Key = "sysinfo.unavailable"
	SysinfoFanRPMFormat           Key = "sysinfo.fanRPMFormat"

	// Process viewer block.
	ProcessSubtitle         Key = "process.subtitle"
	ProcessPID              Key = "process.pid"
	ProcessName             Key = "process.name"
	ProcessState            Key = "process.state"
	ProcessThreads          Key = "process.threads"
	ProcessMemory           Key = "process.memory"
	ProcessCPU              Key = "process.cpu"
	ProcessRefresh          Key = "process.refresh"
	ProcessCurrent          Key = "process.current"
	ProcessUnavailable      Key = "process.unavailable"
	ProcessEmpty            Key = "process.empty"
	ProcessSearch           Key = "process.search"
	ProcessEnd              Key = "process.end"
	ProcessEndTitle         Key = "process.endTitle"
	ProcessEndConfirmFormat Key = "process.endConfirmFormat"
	ProcessEndConfirm       Key = "process.endConfirm"
	ProcessEndFailed        Key = "process.endFailed"
	ProcessSummaryFormat    Key = "process.summaryFormat"

	// Preview fallback.
	PreviewRemoteTitle  Key = "preview.remoteTitle"
	PreviewRemoteHint   Key = "preview.remoteHint"
	PreviewCannotOpen   Key = "preview.cannotPreview"
	PreviewParentFolder Key = "preview.parentFolder"

	// TSP detached pages and surface chrome.
	TspPage               Key = "tsp.page"
	TspPages              Key = "tsp.pages"
	TspOpenInPane         Key = "tsp.openPageInPane"
	TspCloseSurface       Key = "tsp.closeSurface"
	TspPageClosed         Key = "tsp.pageClosed"
	TspPageUnbound        Key = "tsp.pageUnbound"
	TspPageOwnedElsewhere Key = "tsp.pageOwnedElsewhere"
	TspPageNotDetachable  Key = "tsp.pageNotDetachable"
	TspPageClose          Key = "tsp.pageClose"
	TspPageHint           Key = "tsp.pageHint"
	TspPageOpen           Key = "tsp.pageOpen"
	TspPageFocus          Key = "tsp.pageFocus"
	TspGitPage            Key = "tsp.gitPage"
	TspResumePage         Key = "tsp.resumePage"
	TspTeamWorkspace      Key = "tsp.teamWorkspace"
	TspInspectPage        Key = "tsp.inspectPage"
	TspImageViewer        Key = "tsp.image.viewer"
	TspImageUnavailable   Key = "tsp.image.unavailable"
	TspImagePrevious      Key = "tsp.image.previous"
	TspImageNext          Key = "tsp.image.next"
	TspImageFallback      Key = "tsp.image.label"
)

var catalog = map[string]map[Key]string{
	LocaleEnglish: {
		AppName:       "Zeta Terminal",
		CommonClose:   "Close",
		CommonRetry:   "Retry",
		CommonDismiss: "Dismiss",

		StatusConnecting:   "Connecting to wavesrv…",
		StatusWaiting:      "Waiting for wavesrv…",
		StatusLoading:      "Loading workspace…",
		StatusReconnecting: "Reconnecting to wavesrv…",
		StatusUnavailable:  "wavesrv unavailable",

		MenuFile:             "File",
		MenuEdit:             "Edit",
		MenuView:             "View",
		MenuWindow:           "Window",
		MenuHelp:             "Help",
		MenuNewTab:           "New Tab",
		MenuNewBlock:         "New Block",
		MenuNewWorkspace:     "New Workspace",
		MenuRenameTab:        "Rename Tab",
		MenuClosePane:        "Close Pane",
		MenuCloseTab:         "Close Tab",
		MenuCloseWindow:      "Close Window",
		MenuSettings:         "Settings",
		MenuToggleSidebar:    "Toggle Sidebar",
		MenuNextTab:          "Next Tab",
		MenuPreviousTab:      "Previous Tab",
		MenuSplitRight:       "Split Right",
		MenuSplitDown:        "Split Down",
		MenuMagnifyPane:      "Magnify Pane",
		MenuRefocus:          "Refocus Block",
		MenuSwitchConnection: "Switch Connection…",
		MenuReconnect:        "Reconnect",
		MenuMinimize:         "Minimize",
		MenuToggleFullScrn:   "Toggle Full Screen",
		MenuUserGuide:        "User Guide",
		MenuDocumentation:    "Zeta Documentation",
		MenuAbout:            "About Zeta Terminal",
		MenuUndo:             "Undo",
		MenuRedo:             "Redo",
		MenuCut:              "Cut",
		MenuCopy:             "Copy",
		MenuPaste:            "Paste",
		MenuSelectAll:        "Select All",

		BlockTerminal:       "Terminal",
		BlockBrowser:        "Browser",
		BlockPreview:        "Preview",
		BlockPane:           "Pane",
		BlockSettings:       "Settings",
		BlockSysinfo:        "System Info",
		BlockProcessviewer:  "Resource Manager",
		BlockHelp:           "Help",
		BlockTips:           "Tips",
		BlockFallbackFormat: "Block %s",
		BlockNewTerminal:    "New terminal block",
		BlockNewBrowser:     "New browser block",
		BlockNewPreview:     "New preview block",
		BlockNewSettings:    "Settings block",
		BlockNewHelp:        "New help block",

		ChromeCollapseSidebar:        "Collapse sidebar",
		ChromeShowSidebar:            "Show sidebar",
		ChromeWorkspaces:             "Workspaces",
		WorkspaceStarterName:         "Starter workspace",
		ChromeNewWorkspace:           "New workspace",
		ChromeNoWorkspaces:           "No workspaces",
		ChromeRenameWorkspace:        "Rename workspace",
		ChromeDeleteWorkspace:        "Delete workspace",
		ChromeRenameTab:              "Rename tab",
		ChromeCloseTab:               "Close tab",
		ChromeCloseOtherTabs:         "Close other tabs",
		ChromeNewTab:                 "New tab",
		ChromeTabs:                   "Tabs",
		ChromePaneTabs:               "Pane tabs",
		ChromeNewPaneTab:             "New pane tab",
		ChromeEmptyWorkspace:         "Empty workspace",
		ChromeEmptyWorkspaceTip:      "Open a terminal to start working.",
		ChromeStartBannerLabel:       "Project",
		ChromeStartBannerProjectFmt:  "Project: %s",
		ChromeStartBannerNoRepo:      "no Git repository",
		ChromeMissingBlock:           "Missing block",
		ChromeMissingBlockTip:        "This workspace item no longer exists.",
		ChromeEmptyPane:              "Empty pane",
		ChromeEmptyPaneTip:           "Open a terminal or split the workspace.",
		ChromeUnavailableView:        "Unavailable view",
		ChromeUnavailableHint:        "This view is not available in the native host yet.",
		ChromeOpenSettings:           "Settings",
		ChromeNewBlock:               "New block",
		ChromeSplitRight:             "Split Right",
		ChromeSplitDown:              "Split Down",
		ChromeSplitLeft:              "Split Left",
		ChromeSplitUp:                "Split Up",
		ChromeUnmagnifyPane:          "Unmagnify Pane",
		ChromeMoveTabToNewWindow:     "Move tab to new window",
		ChromeMovePaneTabToNewWindow: "Move pane tab to new window",
		ChromeMinimizeWindow:         "Minimize window",
		ChromeMaximizeWindow:         "Maximize window",
		ChromeRestoreWindow:          "Restore window",
		ChromeCloseWindow:            "Close window",
		ChromeSidebarWorktree:        "Working tree",
		ChromeSidebarFiles:           "Files",
		ChromeSidebarBranches:        "Branches",
		ChromeSidebarWorkspaces:      "Workspaces",
		ChromeFileTree:               "File tree",
		ChromeGitWorktree:            "Working tree",
		ChromeGitBranches:            "Branches",
		ChromeGitGraph:               "Git history and diff",
		GitWorktreeTitle:             "Working tree",
		GitRefresh:                   "Refresh",
		GitStageAll:                  "Stage all",
		GitUnstageAll:                "Unstage all",
		GitCommit:                    "Commit",
		GitCommitPlaceholder:         "Describe this change…",
		GitCommitMessageRequired:     "Enter a commit message first.",
		GitNoChanges:                 "No uncommitted changes",
		GitNotRepo:                   "This workspace is not a git repository.",
		GitDetachedHead:              "detached HEAD",
		GitBranchSwitch:              "Switch branch",
		GitBranchCurrent:             "current",
		GitBranchFilterPlaceholder:   "Filter branches",
		GitNoBranches:                "No matching branches",
		GitCountsFmt:                 "Staged %d · Unstaged %d · Untracked %d",
		GitHistoryTab:                "History",
		GitDiffTab:                   "Diff",
		GitNoCommits:                 "No commits yet",
		GitSelectCommit:              "Select a commit to view its diff.",
		GitSelectFile:                "Select a changed file to view its diff.",
		GitStagedLabel:               "staged",

		TrayTooltip:      "Zeta Terminal",
		TrayOpen:         "Open Zeta Terminal",
		TrayNewWindow:    "New Window",
		TraySettings:     "Settings…",
		TrayStartAtLogin: "Start at login",
		TrayCloseToTray:  "Close window to tray",
		TrayServeRefresh: "Refresh backend",
		TrayServeRestart: "Restart backend",
		TrayServeStop:    "Stop backend",
		TrayQuit:         "Quit Zeta Terminal",

		RemoteSSHTitle:       "Remote SSH",
		RemoteSSHLoading:     "Loading Remote SSH hosts…",
		RemoteSSHEmpty:       "No Remote SSH hosts yet. Add one below; it is stored in the zetacode host registry.",
		RemoteSSHUnavailable: "Could not load Remote SSH hosts: %s",
		RemoteSSHRetry:       "Retry",
		RemoteSSHAttachHint:  "Attach through a managed SSH tunnel; the remote host owns sessions and execution.",

		RemoteSSHAddHost:             "Add host",
		RemoteSSHEdit:                "Edit",
		RemoteSSHRemove:              "Remove",
		RemoteSSHEditHostFormat:      "Edit host %s",
		RemoteSSHRemoveHostFormat:    "Remove host %s",
		RemoteSSHFormAddTitle:        "Add Remote SSH host",
		RemoteSSHFormEditTitleFormat: "Edit Remote SSH host %s",
		RemoteSSHFormHint:            "Host settings are written to ssh.json through `zetacode remote add`. Empty optional fields keep their stored value; identity key files are never read or printed.",
		RemoteSSHNameLabel:           "Host name",
		RemoteSSHHostLabel:           "SSH address",
		RemoteSSHUserLabel:           "SSH user",
		RemoteSSHPortLabel:           "SSH port",
		RemoteSSHKeyPathLabel:        "Identity key path",
		RemoteSSHKeyPlaceholder:      "Path only, e.g. ~/.ssh/id_ed25519",
		RemoteSSHCwdLabel:            "Remote working directory",
		RemoteSSHStoredHint:          "Keys stay on disk; MyGo stores no credentials.",
		RemoteSSHInvalidName:         "Host names may only use letters, numbers, dash, underscore and dot (max 100 characters).",
		RemoteSSHInvalidHost:         "Enter an SSH address or alias without spaces, not starting with '-'.",
		RemoteSSHInvalidUser:         "Enter an SSH user name without spaces, not starting with '-'.",
		RemoteSSHInvalidPort:         "SSH port must be a whole number between 1 and 65535.",
		RemoteSSHInvalidPath:         "Paths cannot contain control characters.",
		RemoteSSHMutationFailed:      "Could not update Remote SSH hosts: %s",
		RemoteSSHRemoveTitle:         "Remove Remote SSH host",
		RemoteSSHRemoveConfirmFormat: "Remove host %s? Its ssh.json entry is deleted; no files or sessions on either machine are touched.",
		RemoteSSHRemoveAction:        "Remove host",

		DialogCloseRunningTitle: "Terminal is running",
		DialogCloseRunningBody:  "A terminal session is still running. Hide Zeta Terminal to the tray, or keep this window open?",
		DialogCloseAndHide:      "Hide to tray",
		DialogKeepOpen:          "Keep open",

		SettingsTitle:                      "Settings",
		SettingsSubtitle:                   "Terminal and Zeta Code preferences",
		SettingsSave:                       "Save settings",
		SettingsFilter:                     "Filter settings",
		SettingsNoMatches:                  "No settings match",
		SettingsUnsaved:                    "Unsaved changes",
		SettingsReset:                      "Reset",
		SettingsUnavailable:                "Settings unavailable",
		SettingsLoading:                    "Loading settings…",
		SettingsRPCNotReady:                "The Terminal service is not ready",
		SettingsInvalidNumber:              "Invalid number for %s",
		SettingsLanguage:                   "Language",
		SettingsLanguageDescription:        "Language for the whole application; running agent sessions are switched at the same time.",
		SettingsLanguageEn:                 "English",
		SettingsLanguageZh:                 "中文",
		SettingsAgentRenderer:              "Agent rendering",
		SettingsAgentRendererDesc:          "How Zeta Code sessions render in terminals; applies to newly started sessions.",
		SettingsAgentRendererTui:           "TUI",
		SettingsAgentRendererTsp:           "TSP",
		SettingsCustomValue:                "custom",
		SettingsSectionGeneral:             "General",
		SettingsSectionApplication:         "Application",
		SettingsSectionAgent:               "Agent",
		SettingsSectionTerminal:            "Terminal",
		SettingsSectionWindow:              "Window",
		SettingsSectionWeb:                 "Web",
		SettingsSectionEditor:              "Editor",
		SettingsSectionMarkdown:            "Markdown",
		SettingsSectionPreview:             "Preview",
		SettingsSectionAutoUpdate:          "Auto-update",
		SettingsSectionConnections:         "Connections",
		SettingsSectionTelemetry:           "Telemetry",
		SettingsSectionDebug:               "Debug",
		SettingsSectionOther:               "Other",
		SettingsSectionReadOnly:            "Read-only values",
		SettingsSaveFailed:                 "Could not save settings: %s",
		SettingsSaved:                      "Settings saved",
		SettingsReload:                     "Reload",
		SettingsSearch:                     "Search settings",
		SettingsNavTerminal:                "TERMINAL",
		SettingsNavZeta:                    "ZETA CODE",
		SettingsNavTerminalGeneral:         "General",
		SettingsNavTerminalTerminal:        "Terminal",
		SettingsNavTerminalBrowser:         "Browser",
		SettingsNavZetaAgent:               "Agent",
		SettingsNavZetaModels:              "Models",
		SettingsStartAtLogin:               "Start at login",
		SettingsStartAtLoginDesc:           "Launch Zeta Terminal minimized to the system tray when you sign in.",
		SettingsCloseToTray:                "Close window to tray",
		SettingsCloseToTrayDesc:            "Keep Zeta Terminal and its sessions running when you close the window. Quit from the tray menu to exit.",
		SettingsDefaultNewBlock:            "New block type",
		SettingsDefaultNewBlockDesc:        "Block opened by the New block action and its shortcut.",
		SettingsDefaultNewBlockTerminal:    "Terminal",
		SettingsDefaultNewBlockBrowser:     "Browser",
		SettingsDefaultNewBlockPreview:     "Preview",
		SettingsAddMenuDelay:               "New-tab menu hover delay",
		SettingsAddMenuDelayDesc:           "Milliseconds the pointer rests on + before the add menu opens (0 opens it immediately).",
		SettingsShellPath:                  "Default shell",
		SettingsShellPathDesc:              "Program started in new terminal tabs. Leave empty to detect Nushell, then PowerShell 7+ on Windows.",
		SettingsScrollback:                 "Scrollback lines",
		SettingsScrollbackDesc:             "Number of terminal lines kept in scrollback history.",
		SettingsCopyOnSelect:               "Copy on select",
		SettingsCopyOnSelectDesc:           "Copy selected terminal text to the clipboard immediately.",
		SettingsShiftEnterNewline:          "Shift+Enter inserts newline",
		SettingsShiftEnterNewlineDesc:      "Send a newline instead of submitting when pressing Shift+Enter in a terminal program.",
		SettingsInlineImages:               "Inline images",
		SettingsInlineImagesDesc:           "Allow terminal programs to draw images inline in the terminal.",
		SettingsDurableTerminal:            "Durable terminal sessions",
		SettingsDurableTerminalDesc:        "Keep terminal processes attached across window reloads and reconnects.",
		SettingsCtrlVPaste:                 "Ctrl+V pastes",
		SettingsCtrlVPasteDesc:             "Use Ctrl+V for paste in addition to the platform paste shortcut.",
		SettingsBellSound:                  "Bell sound",
		SettingsBellSoundDesc:              "Play a sound when a terminal program rings the bell.",
		SettingsBellIndicator:              "Bell indicator",
		SettingsBellIndicatorDesc:          "Show a visual indicator when a terminal program rings the bell.",
		SettingsDesktopNotifications:       "Desktop notifications",
		SettingsDesktopNotificationsDesc:   "Show system notifications for agent completion, input requests and errors reported through OSC 9/99.",
		SettingsCursorShape:                "Cursor shape",
		SettingsCursorShapeDesc:            "Cursor drawn in terminal panes.",
		SettingsCursorBlock:                "Block",
		SettingsCursorBar:                  "Bar",
		SettingsCursorUnderline:            "Underline",
		SettingsCursorBlink:                "Blinking cursor",
		SettingsCursorBlinkDesc:            "Make the terminal cursor blink.",
		SettingsTrimTrailingWhitespace:     "Trim trailing whitespace",
		SettingsTrimTrailingWhitespaceDesc: "Remove trailing spaces from copied or saved terminal lines.",
		SettingsReduceMotion:               "Reduce motion",
		SettingsReduceMotionDesc:           "Disable non-essential animations and UI transitions.",
		SettingsWindowLayout:               "Window layout",
		SettingsWindowLayoutDesc:           "Tiled keeps terminal tabs in the top strip; Sidebar and Studio move them into the left rail. Switching layout opens the rail, and closing it returns to Tiled.",
		SettingsWindowLayoutTiled:          "Tiled",
		SettingsWindowLayoutSidebar:        "Sidebar",
		SettingsWindowLayoutStudio:         "Studio",
		SettingsWindowLayoutFloating:       "Floating (reserved)",
		SettingsWindowLayoutDock:           "Dock (reserved)",
		SettingsWindowLayoutReserved:       "Floating and Dock are reserved and open as Tiled.",
		SettingsBrowserEngine:              "Browser engine",
		SettingsBrowserEngineDesc:          "Built-in browser blocks use the operating system's WebView; Zeta Terminal does not bundle Chromium.",
		SettingsBrowserAvailable:           "Available",
		SettingsBrowserUnavailable:         "Unavailable",
		SettingsBrowserEngineWindows:       "Microsoft Edge WebView2",
		SettingsBrowserEngineLinux:         "WebKitGTK 6.0",
		SettingsBrowserHome:                "Default browser page",
		SettingsBrowserHomeDesc:            "Address opened when a new browser block is created. Set it to about:blank for a blank start page.",
		SettingsBrowserSearch:              "Search URL",
		SettingsBrowserSearchDesc:          "Search template used by browser blocks; {query} is replaced by the search text. When this remains the built-in Google template, Chinese uses Bing and English uses Google; custom templates are used as-is.",
		SettingsTerminalSectionDesc:        "Control terminal sessions, startup behavior, and the system browser engine.",
		SettingsZetaSectionDesc:            "Control Zeta Code sessions and edit the user-level model configuration files.",
		SettingsAgentFilesDescription:      "These are the user-level model configuration files that Zeta Code reads: models.yml defines custom providers and models, and .env holds provider keys. Values in .env stay hidden; replace one explicitly to change it.",
		SettingsAgentFilesSave:             "Save files",
		SettingsAgentFilesSaved:            "Configuration files saved",
		SettingsAgentFilesSaveFailed:       "Could not save %s: %s",
		SettingsAgentFilesUnavailable:      "Could not read the model configuration: %s",
		SettingsAgentFilesMissing:          "This file does not exist yet; saving creates it.",
		SettingsAgentModelsLabel:           "models.yml contents",
		SettingsAgentModelsPlaceholder:     "# Custom providers and models for Zeta Code",
		SettingsAgentEnvEmpty:              "No variables yet.",
		SettingsAgentEnvValueSet:           "Set",
		SettingsAgentEnvValueLabel:         "Value",
		SettingsAgentEnvValueLabelNamed:    "Value of %s",
		SettingsAgentEnvValuePlaceholder:   "Value",
		SettingsAgentEnvReplace:            "Replace",
		SettingsAgentEnvCancel:             "Cancel",
		SettingsAgentEnvAdd:                "Add variable",
		SettingsAgentEnvNewKey:             "KEY",
		SettingsAgentEnvInvalidKey:         "Variable names use letters, digits, dots, dashes and underscores.",
		SettingsAgentEnvInvalidKeyNamed:    "%s is not a valid variable name; it uses letters, digits, dots, dashes and underscores.",
		SettingsAgentEnvHint:               "Values are never shown. Saving keeps untouched values exactly as they are.",
		SettingsBlockMovedTitle:            "Settings opens in a window",
		SettingsBlockMovedDesc:             "Use the Settings button to open Terminal and Zeta Code preferences.",
		SettingsOpen:                       "Open settings",

		GuideLanguage: "Guide language",

		AboutTitle:           "About Zeta Terminal",
		AboutVersionFormat:   "Version %s",
		AboutBuildTimeFormat: "Build time %s",
		AboutDescription:     "Native workspace UI for Zeta Terminal.",
		AboutPlatformFormat:  "Platform %s",
		AboutGoFormat:        "Go %s",
		AboutDocumentation:   "Documentation",
		AboutGitHub:          "GitHub",

		TipsSubtitle:   "Keyboard shortcuts and everyday tips",
		TipsShortcuts:  "Keyboard shortcuts",
		TipsEveryday:   "Everyday tips",
		TipsTabMenu:    "Right-click tabs, workspaces and panes for rename, close and layout actions.",
		TipsSettings:   "Use Settings (Ctrl+,) to change language, agent rendering and other options.",
		TipsHelp:       "Press F1 or open Help → User Guide at any time.",
		TipsSplitChord: "Press Ctrl+Shift+S then an arrow key to split before or after the focused pane.",

		TerminalActions:          "Terminal actions",
		TerminalConnection:       "Connection",
		TerminalConnectionLocal:  "Local",
		TerminalConnectionSwitch: "Switch connection…",
		TerminalClear:            "Clear terminal",
		TerminalRestart:          "Restart terminal",
		TerminalDurableAwaiting:  "Durable session (awaiting start)",
		TerminalDurableAttached:  "Durable session (attached)",
		TerminalDurableDetached:  "Durable session (detached)",
		TerminalDurableStarting:  "Durable session (starting)",
		TerminalDurableEnded:     "Durable session (ended)",
		TerminalStandardSession:  "Standard session",
		TerminalRestartDurable:   "Restart as durable session",
		TerminalRestartStandard:  "Restart as standard session",
		TerminalJobStatusFormat:  "Job %s",

		SysinfoSubtitle:               "Live CPU, memory, GPU and process metrics",
		SysinfoCPU:                    "CPU",
		SysinfoMemory:                 "Memory",
		SysinfoGPU:                    "GPU",
		SysinfoVRAM:                   "VRAM",
		SysinfoFan:                    "Fan",
		SysinfoTemperature:            "Temperature",
		SysinfoCores:                  "CPU cores",
		SysinfoCoreFormat:             "Core %d",
		SysinfoThreadFormat:           "Thread %d",
		SysinfoCoresFormat:            "%d cores",
		SysinfoThreadsFormat:          "%d cores / %d threads",
		SysinfoViewCores:              "Cores",
		SysinfoViewThreads:            "Threads",
		SysinfoShowUnavailableSensors: "Show unavailable GPU sensors",
		SysinfoLoadFormat:             "Load %.2f %.2f %.2f",
		SysinfoHostname:               "Hostname",
		SysinfoOS:                     "Operating system",
		SysinfoArch:                   "Architecture",
		SysinfoLogicalCPUs:            "Logical CPUs",
		SysinfoProcessMemory:          "Process memory",
		SysinfoGoroutines:             "Goroutines",
		SysinfoUpdatedFormat:          "Updated %s",
		SysinfoWaiting:                "Collecting live system metrics…",
		SysinfoLocalFallback:          "Sampling this computer directly.",
		SysinfoAvailableFormat:        "Available %s",
		SysinfoUnavailable:            "Unavailable",
		SysinfoFanRPMFormat:           "%d RPM",

		ProcessSubtitle:         "Local processes",
		ProcessPID:              "PID",
		ProcessName:             "Name",
		ProcessState:            "State",
		ProcessThreads:          "Threads",
		ProcessMemory:           "Memory",
		ProcessCPU:              "CPU",
		ProcessRefresh:          "Refresh",
		ProcessCurrent:          "Current process",
		ProcessUnavailable:      "Process list is not available on this platform.",
		ProcessEmpty:            "No processes found.",
		ProcessSearch:           "Filter processes",
		ProcessEnd:              "End",
		ProcessEndTitle:         "End process?",
		ProcessEndConfirmFormat: "End %s (PID %d)? Unsaved work in that process will be lost.",
		ProcessEndConfirm:       "End process",
		ProcessEndFailed:        "Could not end process: %s",
		ProcessSummaryFormat:    "%d processes · CPU %.0f%% · Memory %.1f GB",

		PreviewRemoteTitle:  "Remote preview",
		PreviewRemoteHint:   "Open remote files in the connected terminal or IDE.",
		PreviewCannotOpen:   "Cannot preview file",
		PreviewParentFolder: "Parent folder",

		TspPage:               "TSP page",
		TspPages:              "Terminal program pages",
		TspOpenInPane:         "Open %s in a separate pane",
		TspCloseSurface:       "Close %s",
		TspPageClosed:         "The detached TSP page has closed.",
		TspPageUnbound:        "This TSP page has no host binding.",
		TspPageOwnedElsewhere: "This TSP page is open in another pane.",
		TspPageNotDetachable:  "This TSP surface cannot be opened in a separate pane.",
		TspPageClose:          "Close page",
		TspPageHint:           "Detached from terminal",
		TspPageOpen:           "Open page",
		TspPageFocus:          "Focus page",
		TspGitPage:            "Git",
		TspResumePage:         "Resume conversation",
		TspTeamWorkspace:      "Team workspace",
		TspInspectPage:        "Inspect",
		TspImageViewer:        "Image viewer",
		TspImageUnavailable:   "Image unavailable",
		TspImagePrevious:      "Previous image",
		TspImageNext:          "Next image",
		TspImageFallback:      "Image",
	},
	LocaleChinese: {
		AppName:       "Zeta 终端",
		CommonClose:   "关闭",
		CommonRetry:   "重试",
		CommonDismiss: "忽略",

		StatusConnecting:   "正在连接 wavesrv…",
		StatusWaiting:      "正在等待 wavesrv…",
		StatusLoading:      "正在加载工作区…",
		StatusReconnecting: "正在重新连接 wavesrv…",
		StatusUnavailable:  "wavesrv 不可用",

		MenuFile:             "文件",
		MenuEdit:             "编辑",
		MenuView:             "视图",
		MenuWindow:           "窗口",
		MenuHelp:             "帮助",
		MenuNewTab:           "新建标签页",
		MenuNewBlock:         "新建区块",
		MenuNewWorkspace:     "新建工作区",
		MenuRenameTab:        "重命名标签页",
		MenuClosePane:        "关闭窗格",
		MenuCloseTab:         "关闭标签页",
		MenuCloseWindow:      "关闭窗口",
		MenuSettings:         "设置",
		MenuToggleSidebar:    "显示/隐藏侧栏",
		MenuNextTab:          "下一个标签页",
		MenuPreviousTab:      "上一个标签页",
		MenuSplitRight:       "向右拆分",
		MenuSplitDown:        "向下拆分",
		MenuMagnifyPane:      "放大窗格",
		MenuRefocus:          "重新聚焦区块",
		MenuSwitchConnection: "切换连接…",
		MenuReconnect:        "重新连接",
		MenuMinimize:         "最小化",
		MenuToggleFullScrn:   "切换全屏",
		MenuUserGuide:        "用户指南",
		MenuDocumentation:    "Zeta 文档",
		MenuAbout:            "关于 Zeta 终端",
		MenuUndo:             "撤销",
		MenuRedo:             "重做",
		MenuCut:              "剪切",
		MenuCopy:             "复制",
		MenuPaste:            "粘贴",
		MenuSelectAll:        "全选",

		BlockTerminal:       "终端",
		BlockBrowser:        "浏览器",
		BlockPreview:        "预览",
		BlockPane:           "窗格",
		BlockSettings:       "设置",
		BlockSysinfo:        "系统信息",
		BlockProcessviewer:  "资源管理器",
		BlockHelp:           "帮助",
		BlockTips:           "提示",
		BlockFallbackFormat: "区块 %s",
		BlockNewTerminal:    "新建终端区块",
		BlockNewBrowser:     "新建浏览器区块",
		BlockNewPreview:     "新建预览区块",
		BlockNewSettings:    "设置区块",
		BlockNewHelp:        "新建帮助区块",

		ChromeCollapseSidebar:        "折叠侧栏",
		ChromeShowSidebar:            "显示侧栏",
		ChromeWorkspaces:             "工作区",
		WorkspaceStarterName:         "起始工作区",
		ChromeNewWorkspace:           "新建工作区",
		ChromeNoWorkspaces:           "没有工作区",
		ChromeRenameWorkspace:        "重命名工作区",
		ChromeDeleteWorkspace:        "删除工作区",
		ChromeRenameTab:              "重命名标签页",
		ChromeCloseTab:               "关闭标签页",
		ChromeCloseOtherTabs:         "关闭其他标签页",
		ChromeNewTab:                 "新建标签页",
		ChromeTabs:                   "标签页",
		ChromePaneTabs:               "窗格标签页",
		ChromeNewPaneTab:             "新建窗格标签页",
		ChromeEmptyWorkspace:         "空工作区",
		ChromeEmptyWorkspaceTip:      "打开一个终端开始工作。",
		ChromeStartBannerLabel:       "项目",
		ChromeStartBannerProjectFmt:  "项目：%s",
		ChromeStartBannerNoRepo:      "无 Git 仓库",
		ChromeMissingBlock:           "区块不存在",
		ChromeMissingBlockTip:        "此工作区项目已不存在。",
		ChromeEmptyPane:              "空窗格",
		ChromeEmptyPaneTip:           "打开终端或拆分工作区。",
		ChromeUnavailableView:        "不可用的视图",
		ChromeUnavailableHint:        "原生宿主尚不支持此视图。",
		ChromeOpenSettings:           "设置",
		ChromeNewBlock:               "新建区块",
		ChromeSplitRight:             "向右拆分",
		ChromeSplitDown:              "向下拆分",
		ChromeSplitLeft:              "向左拆分",
		ChromeSplitUp:                "向上拆分",
		ChromeUnmagnifyPane:          "还原窗格",
		ChromeMoveTabToNewWindow:     "将标签页移到新窗口",
		ChromeMovePaneTabToNewWindow: "将窗格标签页移到新窗口",
		ChromeMinimizeWindow:         "最小化窗口",
		ChromeMaximizeWindow:         "最大化窗口",
		ChromeRestoreWindow:          "还原窗口",
		ChromeCloseWindow:            "关闭窗口",
		ChromeSidebarWorktree:        "工作树",
		ChromeSidebarFiles:           "文件",
		ChromeSidebarBranches:        "分支",
		ChromeSidebarWorkspaces:      "工作区",
		ChromeFileTree:               "文件树",
		ChromeGitWorktree:            "工作树",
		ChromeGitBranches:            "分支",
		ChromeGitGraph:               "Git 历史与差异",
		GitWorktreeTitle:             "工作树",
		GitRefresh:                   "刷新",
		GitStageAll:                  "全部暂存",
		GitUnstageAll:                "全部取消暂存",
		GitCommit:                    "提交",
		GitCommitPlaceholder:         "描述本次更改…",
		GitCommitMessageRequired:     "请先输入提交说明。",
		GitNoChanges:                 "没有未提交的更改",
		GitNotRepo:                   "当前工作区不是 Git 仓库。",
		GitDetachedHead:              "分离 HEAD",
		GitBranchSwitch:              "切换分支",
		GitBranchCurrent:             "当前",
		GitBranchFilterPlaceholder:   "筛选分支",
		GitNoBranches:                "没有匹配的分支",
		GitCountsFmt:                 "已暂存 %d · 未暂存 %d · 未跟踪 %d",
		GitHistoryTab:                "历史",
		GitDiffTab:                   "差异",
		GitNoCommits:                 "暂无提交",
		GitSelectCommit:              "选择一个提交查看差异。",
		GitSelectFile:                "选择一个更改文件查看差异。",
		GitStagedLabel:               "已暂存",

		TrayTooltip:      "Zeta 终端",
		TrayOpen:         "打开 Zeta 终端",
		TrayNewWindow:    "新建窗口",
		TraySettings:     "设置…",
		TrayStartAtLogin: "开机自启",
		TrayCloseToTray:  "关闭窗口时最小化到托盘",
		TrayServeRefresh: "刷新后端",
		TrayServeRestart: "重启后端",
		TrayServeStop:    "停止后端",
		TrayQuit:         "退出 Zeta 终端",

		RemoteSSHTitle:       "远程 SSH",
		RemoteSSHLoading:     "正在加载远程 SSH 主机…",
		RemoteSSHEmpty:       "还没有远程 SSH 主机。在下方添加，主机记录写入 zetacode 主机登记表。",
		RemoteSSHUnavailable: "无法加载远程 SSH 主机：%s",
		RemoteSSHRetry:       "重试",
		RemoteSSHAttachHint:  "通过受控 SSH 隧道连接；会话与执行都在远程主机上。",

		RemoteSSHAddHost:             "添加主机",
		RemoteSSHEdit:                "编辑",
		RemoteSSHRemove:              "删除",
		RemoteSSHEditHostFormat:      "编辑主机 %s",
		RemoteSSHRemoveHostFormat:    "删除主机 %s",
		RemoteSSHFormAddTitle:        "添加远程 SSH 主机",
		RemoteSSHFormEditTitleFormat: "编辑远程 SSH 主机 %s",
		RemoteSSHFormHint:            "主机设置通过 `zetacode remote add` 写入 ssh.json。可选字段留空表示保留原值；身份密钥文件不会被读取或显示。",
		RemoteSSHNameLabel:           "主机名称",
		RemoteSSHHostLabel:           "SSH 地址",
		RemoteSSHUserLabel:           "SSH 用户",
		RemoteSSHPortLabel:           "SSH 端口",
		RemoteSSHKeyPathLabel:        "身份密钥路径",
		RemoteSSHKeyPlaceholder:      "仅填写路径，例如 ~/.ssh/id_ed25519",
		RemoteSSHCwdLabel:            "远程工作目录",
		RemoteSSHStoredHint:          "密钥保留在磁盘上；MyGo 不保存任何凭据。",
		RemoteSSHInvalidName:         "主机名称只能包含字母、数字、短横线、下划线和点（最多 100 个字符）。",
		RemoteSSHInvalidHost:         "请输入不含空格、且不以 '-' 开头的 SSH 地址或别名。",
		RemoteSSHInvalidUser:         "请输入不含空格、且不以 '-' 开头的 SSH 用户名。",
		RemoteSSHInvalidPort:         "SSH 端口必须是 1 到 65535 之间的整数。",
		RemoteSSHInvalidPath:         "路径不能包含控制字符。",
		RemoteSSHMutationFailed:      "无法更新远程 SSH 主机：%s",
		RemoteSSHRemoveTitle:         "删除远程 SSH 主机",
		RemoteSSHRemoveConfirmFormat: "删除主机 %s？仅删除 ssh.json 中的记录，不会改动两台机器上的文件或会话。",
		RemoteSSHRemoveAction:        "删除主机",

		DialogCloseRunningTitle: "终端正在运行",
		DialogCloseRunningBody:  "仍有终端会话在运行。要隐藏 Zeta 终端到托盘，还是保持窗口打开？",
		DialogCloseAndHide:      "隐藏到托盘",
		DialogKeepOpen:          "保持打开",

		SettingsTitle:                      "设置",
		SettingsSubtitle:                   "终端与 Zeta Code 偏好设置",
		SettingsSave:                       "保存设置",
		SettingsFilter:                     "筛选设置",
		SettingsNoMatches:                  "没有匹配的设置",
		SettingsUnsaved:                    "未保存的更改",
		SettingsReset:                      "重置",
		SettingsUnavailable:                "设置不可用",
		SettingsLoading:                    "正在加载设置…",
		SettingsRPCNotReady:                "Terminal 服务尚未就绪",
		SettingsInvalidNumber:              "%s 的数值无效",
		SettingsLanguage:                   "语言",
		SettingsLanguageDescription:        "整个应用的语言；正在运行的代理会话会同时切换。",
		SettingsLanguageEn:                 "英文",
		SettingsLanguageZh:                 "中文",
		SettingsAgentRenderer:              "Agent 渲染",
		SettingsAgentRendererDesc:          "终端中 Zeta Code 会话的渲染方式；对之后启动的会话生效。",
		SettingsAgentRendererTui:           "TUI",
		SettingsAgentRendererTsp:           "TSP",
		SettingsCustomValue:                "自定义",
		SettingsSectionGeneral:             "常规",
		SettingsSectionApplication:         "应用",
		SettingsSectionAgent:               "Agent",
		SettingsSectionTerminal:            "终端",
		SettingsSectionWindow:              "窗口",
		SettingsSectionWeb:                 "网页",
		SettingsSectionEditor:              "编辑器",
		SettingsSectionMarkdown:            "Markdown",
		SettingsSectionPreview:             "预览",
		SettingsSectionAutoUpdate:          "自动更新",
		SettingsSectionConnections:         "连接",
		SettingsSectionTelemetry:           "遥测",
		SettingsSectionDebug:               "调试",
		SettingsSectionOther:               "其他",
		SettingsSectionReadOnly:            "只读值",
		SettingsSaveFailed:                 "无法保存设置：%s",
		SettingsSaved:                      "设置已保存",
		SettingsReload:                     "重新加载",
		SettingsSearch:                     "搜索设置",
		SettingsNavTerminal:                "终端",
		SettingsNavZeta:                    "ZETA CODE",
		SettingsNavTerminalGeneral:         "常规",
		SettingsNavTerminalTerminal:        "终端",
		SettingsNavTerminalBrowser:         "浏览器",
		SettingsNavZetaAgent:               "Agent",
		SettingsNavZetaModels:              "模型",
		SettingsStartAtLogin:               "开机自启",
		SettingsStartAtLoginDesc:           "登录系统时以最小化到系统托盘的方式启动 Zeta 终端。",
		SettingsCloseToTray:                "关闭窗口时最小化到托盘",
		SettingsCloseToTrayDesc:            "关闭窗口后保留 Zeta 终端及其会话进程；可从托盘菜单退出。",
		SettingsDefaultNewBlock:            "新建区块类型",
		SettingsDefaultNewBlockDesc:        "“新建区块”操作及其快捷键默认打开的区块。",
		SettingsDefaultNewBlockTerminal:    "终端",
		SettingsDefaultNewBlockBrowser:     "浏览器",
		SettingsDefaultNewBlockPreview:     "预览",
		SettingsAddMenuDelay:               "新建菜单悬停延迟",
		SettingsAddMenuDelayDesc:           "指针在 + 上停留多少毫秒后展开新建菜单（0 表示立即展开）。",
		SettingsShellPath:                  "默认 Shell",
		SettingsShellPathDesc:              "新建终端标签页时启动的程序；留空则自动检测 Nushell，在 Windows 上随后检测 PowerShell 7+。",
		SettingsScrollback:                 "回滚行数",
		SettingsScrollbackDesc:             "终端历史中保留的行数。",
		SettingsCopyOnSelect:               "选中即复制",
		SettingsCopyOnSelectDesc:           "选中终端文本后立即复制到剪贴板。",
		SettingsShiftEnterNewline:          "Shift+Enter 换行",
		SettingsShiftEnterNewlineDesc:      "在终端程序中按 Shift+Enter 时发送换行而不是提交。",
		SettingsInlineImages:               "内联图片",
		SettingsInlineImagesDesc:           "允许终端程序在终端中内联绘制图片。",
		SettingsDurableTerminal:            "持久终端会话",
		SettingsDurableTerminalDesc:        "窗口重载或重新连接后保持终端进程连接。",
		SettingsCtrlVPaste:                 "Ctrl+V 粘贴",
		SettingsCtrlVPasteDesc:             "除平台默认粘贴快捷键外，也使用 Ctrl+V 粘贴。",
		SettingsBellSound:                  "终端响铃",
		SettingsBellSoundDesc:              "终端程序响铃时播放提示音。",
		SettingsBellIndicator:              "响铃提示",
		SettingsBellIndicatorDesc:          "终端程序响铃时显示可视提示。",
		SettingsDesktopNotifications:       "桌面通知",
		SettingsDesktopNotificationsDesc:   "为 agent 完成、等待输入和错误显示系统通知（通过 OSC 9/99 上报）。",
		SettingsCursorShape:                "光标形状",
		SettingsCursorShapeDesc:            "终端窗格中的光标样式。",
		SettingsCursorBlock:                "方块",
		SettingsCursorBar:                  "竖线",
		SettingsCursorUnderline:            "下划线",
		SettingsCursorBlink:                "光标闪烁",
		SettingsCursorBlinkDesc:            "让终端光标闪烁。",
		SettingsTrimTrailingWhitespace:     "去除行尾空白",
		SettingsTrimTrailingWhitespaceDesc: "复制或保存终端行时去除行尾空格。",
		SettingsReduceMotion:               "减少动画",
		SettingsReduceMotionDesc:           "关闭非必要的动画与界面过渡。",
		SettingsWindowLayout:               "窗口布局",
		SettingsWindowLayoutDesc:           "平铺把终端标签页放在顶部标签栏；侧栏与工作室把标签页移入左侧栏。切换布局会打开左侧栏，关闭左侧栏则回到平铺。",
		SettingsWindowLayoutTiled:          "平铺",
		SettingsWindowLayoutSidebar:        "侧栏",
		SettingsWindowLayoutStudio:         "工作室",
		SettingsWindowLayoutFloating:       "浮动（预留）",
		SettingsWindowLayoutDock:           "停靠栏（预留）",
		SettingsWindowLayoutReserved:       "浮动与停靠栏为预留模式，目前按平铺显示。",
		SettingsBrowserEngine:              "浏览器内核",
		SettingsBrowserEngineDesc:          "内置浏览器区块使用操作系统 WebView；Zeta 终端不随包携带 Chromium。",
		SettingsBrowserAvailable:           "可用",
		SettingsBrowserUnavailable:         "不可用",
		SettingsBrowserEngineWindows:       "Microsoft Edge WebView2",
		SettingsBrowserEngineLinux:         "WebKitGTK 6.0",
		SettingsBrowserHome:                "默认浏览器页面",
		SettingsBrowserHomeDesc:            "新建浏览器区块时打开的地址。设为 about:blank 可打开空白页。",
		SettingsBrowserSearch:              "搜索 URL",
		SettingsBrowserSearchDesc:          "浏览器区块使用的搜索模板；{query} 会替换为搜索文本。保持内置 Google 模板时，中文默认使用必应、英文使用 Google；自定义模板按原样使用。",
		SettingsTerminalSectionDesc:        "控制系统终端、启动行为与系统浏览器内核。",
		SettingsZetaSectionDesc:            "控制 Zeta Code 会话，并编辑用户级模型配置文件。",
		SettingsAgentFilesDescription:      "这里是 Zeta Code 读取的用户级模型配置文件：models.yml 定义自定义提供商与模型，.env 保存提供商密钥。.env 中的值始终隐藏，需要替换时请显式操作。",
		SettingsAgentFilesSave:             "保存文件",
		SettingsAgentFilesSaved:            "配置文件已保存",
		SettingsAgentFilesSaveFailed:       "无法保存 %s：%s",
		SettingsAgentFilesUnavailable:      "无法读取模型配置：%s",
		SettingsAgentFilesMissing:          "该文件尚不存在，保存时会创建。",
		SettingsAgentModelsLabel:           "models.yml 内容",
		SettingsAgentModelsPlaceholder:     "# 为 Zeta Code 自定义提供商与模型",
		SettingsAgentEnvEmpty:              "还没有变量。",
		SettingsAgentEnvValueSet:           "已设置",
		SettingsAgentEnvValueLabel:         "值",
		SettingsAgentEnvValueLabelNamed:    "%s 的值",
		SettingsAgentEnvValuePlaceholder:   "值",
		SettingsAgentEnvReplace:            "替换",
		SettingsAgentEnvCancel:             "取消",
		SettingsAgentEnvAdd:                "添加变量",
		SettingsAgentEnvNewKey:             "键名",
		SettingsAgentEnvInvalidKey:         "变量名只能包含字母、数字、点、短横线和下划线。",
		SettingsAgentEnvInvalidKeyNamed:    "%s 不是有效的变量名；变量名只能包含字母、数字、点、短横线和下划线。",
		SettingsAgentEnvHint:               "值不会显示。保存时未修改的值会原样保留。",
		SettingsBlockMovedTitle:            "设置在窗口中打开",
		SettingsBlockMovedDesc:             "使用“设置”按钮打开终端与 Zeta Code 偏好设置。",
		SettingsOpen:                       "打开设置",

		GuideLanguage: "指南语言",

		AboutTitle:           "关于 Zeta 终端",
		AboutVersionFormat:   "版本 %s",
		AboutBuildTimeFormat: "构建时间 %s",
		AboutDescription:     "Zeta Terminal 的原生工作区界面。",
		AboutPlatformFormat:  "平台 %s",
		AboutGoFormat:        "Go %s",
		AboutDocumentation:   "文档",
		AboutGitHub:          "GitHub",

		TipsSubtitle:   "键盘快捷键与日常技巧",
		TipsShortcuts:  "键盘快捷键",
		TipsEveryday:   "日常技巧",
		TipsTabMenu:    "右键点击标签页、工作区和窗格可重命名、关闭及调整布局。",
		TipsSettings:   "在设置中更改语言、Agent 渲染和其他选项（Ctrl+,）。",
		TipsHelp:       "随时按 F1 或打开 帮助 → 用户指南。",
		TipsSplitChord: "按 Ctrl+Shift+S 后再按方向键，可在当前窗格前或后拆分。",

		TerminalActions:          "终端操作",
		TerminalConnection:       "连接",
		TerminalConnectionLocal:  "本机",
		TerminalConnectionSwitch: "切换连接…",
		TerminalClear:            "清空终端",
		TerminalRestart:          "重启终端",
		TerminalDurableAwaiting:  "持久会话（等待启动）",
		TerminalDurableAttached:  "持久会话（已连接）",
		TerminalDurableDetached:  "持久会话（已分离）",
		TerminalDurableStarting:  "持久会话（启动中）",
		TerminalDurableEnded:     "持久会话（已结束）",
		TerminalStandardSession:  "标准会话",
		TerminalRestartDurable:   "重启为持久会话",
		TerminalRestartStandard:  "重启为标准会话",
		TerminalJobStatusFormat:  "任务 %s",

		SysinfoSubtitle:               "实时 CPU、内存、GPU 与进程指标",
		SysinfoCPU:                    "CPU",
		SysinfoMemory:                 "内存",
		SysinfoGPU:                    "GPU",
		SysinfoVRAM:                   "显存",
		SysinfoFan:                    "风扇",
		SysinfoTemperature:            "温度",
		SysinfoCores:                  "CPU 核心",
		SysinfoCoreFormat:             "核心 %d",
		SysinfoThreadFormat:           "线程 %d",
		SysinfoCoresFormat:            "%d 核心",
		SysinfoThreadsFormat:          "%d 核心 / %d 线程",
		SysinfoViewCores:              "核心",
		SysinfoViewThreads:            "线程",
		SysinfoShowUnavailableSensors: "显示不可用的 GPU 传感器",
		SysinfoLoadFormat:             "负载 %.2f %.2f %.2f",
		SysinfoHostname:               "主机名",
		SysinfoOS:                     "操作系统",
		SysinfoArch:                   "架构",
		SysinfoLogicalCPUs:            "逻辑 CPU",
		SysinfoProcessMemory:          "进程内存",
		SysinfoGoroutines:             "Goroutine 数量",
		SysinfoUpdatedFormat:          "更新于 %s",
		SysinfoWaiting:                "正在采集实时系统指标…",
		SysinfoLocalFallback:          "直接采样本机数据。",
		SysinfoAvailableFormat:        "可用 %s",
		SysinfoUnavailable:            "不可用",
		SysinfoFanRPMFormat:           "%d RPM",

		ProcessSubtitle:         "本地进程",
		ProcessPID:              "PID",
		ProcessName:             "名称",
		ProcessState:            "状态",
		ProcessThreads:          "线程",
		ProcessMemory:           "内存",
		ProcessCPU:              "CPU",
		ProcessRefresh:          "刷新",
		ProcessCurrent:          "当前进程",
		ProcessUnavailable:      "当前平台暂不支持进程列表。",
		ProcessEmpty:            "未找到进程。",
		ProcessSearch:           "筛选进程",
		ProcessEnd:              "结束",
		ProcessEndTitle:         "结束进程？",
		ProcessEndConfirmFormat: "结束 %s（PID %d）？该进程中未保存的工作会丢失。",
		ProcessEndConfirm:       "结束进程",
		ProcessEndFailed:        "无法结束进程：%s",
		ProcessSummaryFormat:    "%d 个进程 · CPU %.0f%% · 内存 %.1f GB",

		PreviewRemoteTitle:  "远程预览",
		PreviewRemoteHint:   "请在已连接的终端或 IDE 中打开远程文件。",
		PreviewCannotOpen:   "无法预览文件",
		PreviewParentFolder: "上级文件夹",

		TspPage:               "TSP 页面",
		TspPages:              "终端程序页面",
		TspOpenInPane:         "在独立窗格中打开 %s",
		TspCloseSurface:       "关闭 %s",
		TspPageClosed:         "独立 TSP 页面已关闭。",
		TspPageUnbound:        "此 TSP 页面未关联宿主。",
		TspPageOwnedElsewhere: "此 TSP 页面已在其他窗格中打开。",
		TspPageNotDetachable:  "此 TSP 表面无法在独立窗格中打开。",
		TspPageClose:          "关闭页面",
		TspPageHint:           "已从终端分离",
		TspPageOpen:           "打开页面",
		TspPageFocus:          "聚焦页面",
		TspGitPage:            "Git",
		TspResumePage:         "恢复会话",
		TspTeamWorkspace:      "团队工作区",
		TspInspectPage:        "检查",
		TspImageViewer:        "图片查看器",
		TspImageUnavailable:   "图片不可用",
		TspImagePrevious:      "上一张图片",
		TspImageNext:          "下一张图片",
		TspImageFallback:      "图片",
	},
}

// Normalize maps a language tag to one of the shipped locales. Unknown tags
// return "" so callers can distinguish "unsupported" from "English".
func Normalize(tag string) string {
	tag = strings.ToLower(strings.TrimSpace(strings.ReplaceAll(tag, "_", "-")))
	switch {
	case tag == "zh" || strings.HasPrefix(tag, "zh-"):
		return LocaleChinese
	case tag == "en" || strings.HasPrefix(tag, "en-"):
		return LocaleEnglish
	default:
		return ""
	}
}

// Resolve maps any tag to a shipped locale, falling back to English.
func Resolve(tag string) string {
	if normalized := Normalize(tag); normalized != "" {
		return normalized
	}
	return DefaultLocale
}

// IsSupported reports whether tag normalizes to a shipped locale.
func IsSupported(tag string) bool {
	return Normalize(tag) != ""
}

// AgentLanguage returns the short language tag passed to agent sessions.
// Unsupported locales return "" so callers do not overwrite the agent language.
func AgentLanguage(tag string) string {
	switch Normalize(tag) {
	case LocaleChinese:
		return "zh"
	case LocaleEnglish:
		return "en"
	default:
		return ""
	}
}

// T returns the localized message for key. Unknown locales and missing
// messages fall back to English; an unknown key returns the key itself.
func T(locale string, key Key) string {
	if messages, ok := catalog[Resolve(locale)]; ok {
		if text, ok := messages[key]; ok && text != "" {
			return text
		}
	}
	if text, ok := catalog[DefaultLocale][key]; ok && text != "" {
		return text
	}
	return string(key)
}

// Tf formats a localized message with fmt.Sprintf.
func Tf(locale string, key Key, args ...any) string {
	format := T(locale, key)
	if len(args) == 0 {
		return format
	}
	return fmt.Sprintf(format, args...)
}
