// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"strings"

	"github.com/egoist/mygo"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

// buildMenu constructs the native window menu bar. Menu accelerators mirror
// the window-scoped shortcuts so commands remain discoverable and work even
// when a surface does not hand the key through.
func (a *App) buildMenu() *mygo.Menu {
	return mygo.NewMenu([]*mygo.MenuItem{
		{Label: "File", Submenu: []*mygo.MenuItem{
			{Label: "New Tab", Accelerator: "CmdOrCtrl+T", Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.createTab() }},
			{Label: "New Block", Accelerator: "CmdOrCtrl+N", Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.createBlock() }},
			{Label: "New Workspace", Accelerator: "CmdOrCtrl+Shift+N", Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.createWorkspace() }},
			mygo.Separator(),
			{Label: "Rename Tab", Accelerator: "F2", Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.beginRenameActiveTab() }},
			{Label: "Close Pane", Accelerator: "CmdOrCtrl+W", Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.closeFocusedBlock() }},
			{Label: "Close Tab", Accelerator: "CmdOrCtrl+Shift+W", Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.closeActiveTab() }},
			mygo.Separator(),
			{Label: "Close Window", Click: func(_ *mygo.MenuItem, win *mygo.Window) {
				if win == nil {
					win = a.Win
				}
				if win != nil {
					win.Close()
				}
			}},
		}},
		{Role: mygo.RoleEditMenu},
		{Label: "View", Submenu: []*mygo.MenuItem{
			{Label: "Toggle Sidebar", Accelerator: "CmdOrCtrl+B", Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.toggleSidebar() }},
			{Label: "Next Tab", Accelerator: "Ctrl+Tab", Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.cycleTab(1) }},
			{Label: "Previous Tab", Accelerator: "Ctrl+Shift+Tab", Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.cycleTab(-1) }},
			mygo.Separator(),
			{Label: "Split Right", Accelerator: "CmdOrCtrl+D", Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.splitFocusedBlock("splitright") }},
			{Label: "Split Down", Accelerator: "CmdOrCtrl+Shift+D", Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.splitFocusedBlock("splitdown") }},
			{Label: "Magnify Pane", Accelerator: "CmdOrCtrl+M", Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.magnifyToggle() }},
			mygo.Separator(),
			{Label: "Reconnect", Click: func(_ *mygo.MenuItem, _ *mygo.Window) { a.RefreshAsync() }},
		}},
		{Label: "Window", Submenu: []*mygo.MenuItem{
			{Role: mygo.RoleMinimize, Accelerator: "CmdOrCtrl+Alt+M"},
			{Role: mygo.RoleToggleFullScreen},
		}},
	})
}

// windowTitleFor builds the OS title bar text for the active workspace so
// multiple Terminal windows remain distinguishable at a glance.
func windowTitleFor(snap *wavesrv.Snapshot, workspaces []WorkspaceEntry) string {
	title := "Zeta Terminal"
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
	if name = strings.TrimSpace(name); name != "" {
		title += " — " + name
	}
	return title
}

func (a *App) syncWindowTitle(snap *wavesrv.Snapshot, workspaces []WorkspaceEntry) {
	if a.Win == nil {
		return
	}
	title := windowTitleFor(snap, workspaces)
	if title == a.lastWindowTitle {
		return
	}
	a.lastWindowTitle = title
	a.Win.SetTitle(title)
}
