// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"strings"

	"github.com/egoist/mygo"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

// buildMenu constructs the native window menu bar. Menu accelerators mirror
// the window-scoped shortcuts so commands remain discoverable and work even
// when a surface does not hand the key through.
func (a *App) buildMenu() *mygo.Menu {
	return mygo.NewMenu([]*mygo.MenuItem{
		{Label: a.t(i18n.MenuFile), Submenu: []*mygo.MenuItem{
			{Label: a.t(i18n.MenuNewTab), Accelerator: "CmdOrCtrl+T", Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.createTab() }},
			{Label: a.t(i18n.MenuNewBlock), Accelerator: "CmdOrCtrl+N", Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.createBlock() }, Submenu: []*mygo.MenuItem{
				{Label: a.t(i18n.BlockTerminal), Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.createBlockOfView("term") }},
				{Label: a.t(i18n.BlockBrowser), Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.createBlockOfView("web") }},
				{Label: a.t(i18n.BlockPreview), Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.createBlockOfView("preview") }},
				{Label: a.t(i18n.BlockSysinfo), Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.createBlockOfView("sysinfo") }},
				{Label: a.t(i18n.BlockProcessviewer), Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.createBlockOfView("processviewer") }},
				mygo.Separator(),
				{Label: a.t(i18n.BlockSettings), Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.createBlockOfView("waveconfig") }},
				{Label: a.t(i18n.BlockHelp), Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.createBlockOfView("help") }},
			}},
			{Label: a.t(i18n.MenuNewWorkspace), Accelerator: "CmdOrCtrl+Shift+N", Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.createWorkspace() }},
			{Label: a.t(i18n.RemoteSSHTitle), Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.openRemoteSSHSelector() }},
			mygo.Separator(),
			{Label: a.t(i18n.MenuSettings), Accelerator: "CmdOrCtrl+,", Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.openSettings() }},
			mygo.Separator(),
			{Label: a.t(i18n.MenuRenameTab), Accelerator: "F2", Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.beginRenameActiveTab() }},
			{Label: a.t(i18n.MenuClosePane), Accelerator: "CmdOrCtrl+W", Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.closeFocusedBlock() }},
			{Label: a.t(i18n.MenuCloseTab), Accelerator: "CmdOrCtrl+Shift+W", Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.closeActiveTab() }},
			mygo.Separator(),
			{Label: a.t(i18n.MenuCloseWindow), Click: func(_ *mygo.MenuItem, win *mygo.Window) {
				if win == nil {
					win = a.Win
				}
				if win != nil {
					win.Close()
				}
			}},
		}},
		{Label: a.t(i18n.MenuEdit), Submenu: []*mygo.MenuItem{
			{Role: mygo.RoleUndo, Label: a.t(i18n.MenuUndo)},
			{Role: mygo.RoleRedo, Label: a.t(i18n.MenuRedo)},
			mygo.Separator(),
			{Role: mygo.RoleCut, Label: a.t(i18n.MenuCut)},
			{Role: mygo.RoleCopy, Label: a.t(i18n.MenuCopy)},
			{Role: mygo.RolePaste, Label: a.t(i18n.MenuPaste)},
			mygo.Separator(),
			{Role: mygo.RoleSelectAll, Label: a.t(i18n.MenuSelectAll)},
		}},
		{Label: a.t(i18n.MenuView), Submenu: []*mygo.MenuItem{
			{Label: a.t(i18n.MenuNextTab), Accelerator: "Ctrl+Tab", Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.cycleTab(1) }},
			{Label: a.t(i18n.MenuPreviousTab), Accelerator: "Ctrl+Shift+Tab", Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.cycleTab(-1) }},
			mygo.Separator(),
			{Label: a.t(i18n.MenuSplitRight), Accelerator: "CmdOrCtrl+D", Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.splitFocusedBlock("splitright") }},
			{Label: a.t(i18n.MenuSplitDown), Accelerator: "CmdOrCtrl+Shift+D", Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.splitFocusedBlock("splitdown") }},
			{Label: a.t(i18n.MenuMagnifyPane), Accelerator: "CmdOrCtrl+M", Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.magnifyToggle() }},
			mygo.Separator(),
			{Label: a.t(i18n.MenuRefocus), Accelerator: "CmdOrCtrl+I", Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.refocusFocusedBlock() }},
			{Label: a.t(i18n.MenuSwitchConnection), Accelerator: "CmdOrCtrl+G", Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.openConnectionSelector() }},
			{Label: a.t(i18n.SessionSelectorTitle), Accelerator: "CmdOrCtrl+Alt+S", Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.openSessionSelector() }},
			mygo.Separator(),
			{Label: a.t(i18n.MenuReconnect), Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.RefreshAsync() }},
		}},
		{Label: a.t(i18n.MenuWindow), Submenu: []*mygo.MenuItem{
			{Role: mygo.RoleMinimize, Label: a.t(i18n.MenuMinimize), Accelerator: "CmdOrCtrl+Alt+M"},
			{Role: mygo.RoleToggleFullScreen, Label: a.t(i18n.MenuToggleFullScrn)},
		}},
		{Label: a.t(i18n.MenuHelp), Submenu: []*mygo.MenuItem{
			{Label: a.t(i18n.MenuUserGuide), Accelerator: "F1", Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.openHelp() }},
			{Label: a.t(i18n.MenuDocumentation), Click: func(_ *mygo.MenuItem, _ *mygo.Window) {
				_ = mygo.Shell.OpenExternal("https://linxira-os.github.io/zh/docs/")
			}},
			mygo.Separator(),
			{Label: a.t(i18n.MenuAbout), Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.openAbout() }},
		}},
	})
}

func windowTitleForLocale(snap *wavesrv.Snapshot, workspaces []WorkspaceEntry, locale string) string {
	title := i18n.T(locale, i18n.AppName)
	if snap == nil {
		return title
	}
	name := ""
	for _, ws := range workspaces {
		if ws.ID == snap.WorkspaceID {
			name = ws.Name
			break
		}
	}
	if strings.TrimSpace(name) == "" && snap.Workspace != nil {
		name = snap.Workspace.Name
	}
	if strings.TrimSpace(name) == "Starter workspace" {
		name = i18n.T(locale, i18n.WorkspaceStarterName)
	}
	if name = strings.TrimSpace(name); name != "" {
		title += " — " + name
	}
	return title
}

// windowTitleFor builds the English OS title bar text for the active
// workspace so multiple Terminal windows remain distinguishable at a glance.
func windowTitleFor(snap *wavesrv.Snapshot, workspaces []WorkspaceEntry) string {
	return windowTitleForLocale(snap, workspaces, i18n.DefaultLocale)
}

func (a *App) windowTitleFor(snap *wavesrv.Snapshot, workspaces []WorkspaceEntry) string {
	return windowTitleForLocale(snap, workspaces, a.currentLocale())
}

func (a *App) syncWindowTitle(snap *wavesrv.Snapshot, workspaces []WorkspaceEntry) {
	if a.Win == nil {
		return
	}
	title := a.windowTitleFor(snap, workspaces)
	if title == a.lastWindowTitle {
		return
	}
	a.lastWindowTitle = title
	a.Win.SetTitle(title)
}
