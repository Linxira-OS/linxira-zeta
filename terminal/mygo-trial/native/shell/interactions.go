// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"errors"

	"github.com/egoist/mygo/ui"
)

type tabDragID string

// registerShortcuts installs the window-scoped P2 shortcuts. Terminal and
// text inputs keep keys they consume; the rest fall through to these.
func (a *App) registerShortcuts() {
	ui.Shortcut(ui.Cmd, ui.KeyT, a.createTab)
	ui.Shortcut(ui.Cmd, ui.KeyN, a.createBlock)
	ui.Shortcut(ui.Cmd, ui.KeyD, func() { a.splitFocusedBlock("splitright") })
	ui.Shortcut(ui.Cmd|ui.Shift, ui.KeyD, func() { a.splitFocusedBlock("splitdown") })
	ui.Shortcut(ui.Cmd, ui.KeyM, a.magnifyToggle)
	ui.Shortcut(ui.Cmd, ui.KeyW, a.closeFocusedBlock)
	ui.Shortcut(ui.Cmd|ui.Shift, ui.KeyW, a.closeActiveTab)
	ui.Shortcut(ui.Cmd, ui.KeyB, a.toggleSidebar)
	ui.Shortcut(ui.Cmd, ui.KeyTab, func() { a.cycleTab(1) })
	ui.Shortcut(ui.Cmd|ui.Shift, ui.KeyTab, func() { a.cycleTab(-1) })
	ui.Shortcut(ui.Cmd, ui.KeyBracketRight, func() { a.cycleTab(1) })
	ui.Shortcut(ui.Cmd|ui.Shift, ui.KeyBracketRight, func() { a.cycleTab(1) })
	ui.Shortcut(ui.Cmd, ui.KeyBracketLeft, func() { a.cycleTab(-1) })
	ui.Shortcut(ui.Cmd|ui.Shift, ui.KeyBracketLeft, func() { a.cycleTab(-1) })
	ui.Shortcut(0, ui.KeyF2, a.beginRenameActiveTab)
	ui.Shortcut(ui.Cmd|ui.Shift, ui.KeyN, a.createWorkspace)
	ui.Shortcut(ui.Ctrl|ui.Shift, ui.KeyLeft, func() { a.focusDirection(paneDirectionLeft) })
	ui.Shortcut(ui.Ctrl|ui.Shift, ui.KeyRight, func() { a.focusDirection(paneDirectionRight) })
	ui.Shortcut(ui.Ctrl|ui.Shift, ui.KeyUp, func() { a.focusDirection(paneDirectionUp) })
	ui.Shortcut(ui.Ctrl|ui.Shift, ui.KeyDown, func() { a.focusDirection(paneDirectionDown) })
	ui.Shortcut(ui.Ctrl|ui.Shift, ui.KeyH, func() { a.focusDirection(paneDirectionLeft) })
	ui.Shortcut(ui.Ctrl|ui.Shift, ui.KeyJ, func() { a.focusDirection(paneDirectionDown) })
	ui.Shortcut(ui.Ctrl|ui.Shift, ui.KeyK, func() { a.focusDirection(paneDirectionUp) })
	ui.Shortcut(ui.Ctrl|ui.Shift, ui.KeyL, func() { a.focusDirection(paneDirectionRight) })
	tabs := []ui.Key{ui.Key1, ui.Key2, ui.Key3, ui.Key4, ui.Key5, ui.Key6, ui.Key7, ui.Key8, ui.Key9}
	for i, key := range tabs {
		index := i
		ui.Shortcut(ui.Cmd, key, func() { a.activateTabIndex(index) })
		ui.Shortcut(ui.Ctrl|ui.Shift, key, func() { a.focusLeafIndex(index) })
	}
}

func (a *App) registerThemeWatch() {
	if a.themeWatch {
		return
	}
	a.themeWatch = true
	ui.Watch(func() bool {
		c := ui.Current()
		return c != nil && c.Theme().Dark
	}, func(dark, _ bool) {
		for _, host := range a.tspHosts {
			if host != nil {
				host.SetTheme(dark)
			}
		}
	})
}

func (a *App) activateTabIndex(index int) {
	tabs := a.Tabs.Peek()
	if index < 0 || index >= len(tabs) {
		return
	}
	a.setActiveTab(tabs[index].ID)
}

func (a *App) closeActiveTab() {
	snap := a.currentSnapshot()
	if snap == nil || snap.TabID == "" {
		return
	}
	a.closeTab(snap.TabID)
}

func (a *App) cycleTab(delta int) {
	tabs := a.Tabs.Peek()
	if len(tabs) == 0 {
		return
	}
	snap := a.currentSnapshot()
	active := ""
	if snap != nil {
		active = snap.TabID
	}
	index := -1
	for i, tab := range tabs {
		if tab.ID == active {
			index = i
			break
		}
	}
	if index < 0 {
		index = 0
	} else {
		index = (index + delta + len(tabs)) % len(tabs)
	}
	a.setActiveTab(tabs[index].ID)
}

func (a *App) moveTab(sourceID, targetID string, before bool) {
	tabs := a.Tabs.Peek()
	reordered, ok := reorderTabs(tabs, sourceID, targetID, before)
	if !ok {
		return
	}
	a.Tabs.Set(reordered)
	snap := a.currentSnapshot()
	if snap == nil || a.rpcClient() == nil {
		return
	}
	ids := make([]string, len(reordered))
	for i, tab := range reordered {
		ids[i] = tab.ID
	}
	a.runAsync(func(ctx context.Context) error {
		rpc := a.rpcClient()
		if rpc == nil {
			return errors.New("wavesrv connection is not ready")
		}
		return rpc.UpdateWorkspaceTabIDs(ctx, snap.WorkspaceID, ids)
	})
}

func reorderTabs(tabs []TabEntry, sourceID, targetID string, before bool) ([]TabEntry, bool) {
	if sourceID == "" || targetID == "" || sourceID == targetID {
		return tabs, false
	}
	srcIdx, targetIdx := -1, -1
	for i, tab := range tabs {
		if tab.ID == sourceID {
			srcIdx = i
		}
		if tab.ID == targetID {
			targetIdx = i
		}
	}
	if srcIdx < 0 || targetIdx < 0 {
		return tabs, false
	}
	item := tabs[srcIdx]
	out := make([]TabEntry, 0, len(tabs))
	for _, tab := range tabs {
		if tab.ID == sourceID {
			continue
		}
		if tab.ID == targetID && before {
			out = append(out, item)
		}
		out = append(out, tab)
		if tab.ID == targetID && !before {
			out = append(out, item)
		}
	}
	return out, true
}
