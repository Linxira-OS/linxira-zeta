// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"errors"
	"time"

	"github.com/egoist/mygo/ui"
)

type tabDragID string

const (
	chordTimeout = 2 * time.Second
	chordSplit   = "split"
)

// registerShortcuts installs the window-scoped shortcuts. Terminal and text
// inputs keep keys they consume; the rest fall through to these.
func (a *App) registerShortcuts() {
	ui.Shortcut(ui.Cmd, ui.KeyT, a.createTab)
	ui.Shortcut(ui.Cmd, ui.KeyN, a.createBlock)
	ui.Shortcut(ui.Cmd, ui.KeyComma, a.openSettings)
	ui.Shortcut(ui.Cmd|ui.Shift, ui.KeyP, a.openCommandPalette)
	ui.Shortcut(ui.Cmd, ui.KeyF, a.openTerminalSearch)
	ui.Shortcut(ui.Cmd, ui.KeyD, func() { a.splitFocusedBlock("splitright") })
	ui.Shortcut(ui.Cmd|ui.Shift, ui.KeyD, func() { a.splitFocusedBlock("splitdown") })
	ui.Shortcut(ui.Cmd, ui.KeyM, a.magnifyToggle)
	ui.Shortcut(ui.Cmd, ui.KeyW, a.closeFocusedBlock)
	ui.Shortcut(ui.Cmd|ui.Shift, ui.KeyW, a.closeActiveTab)
	ui.Shortcut(ui.Cmd, ui.KeyI, a.refocusFocusedBlock)
	ui.Shortcut(ui.Cmd, ui.KeyG, a.openConnectionSelector)
	ui.Shortcut(ui.Cmd, ui.KeyTab, func() { a.cycleTab(1) })
	ui.Shortcut(ui.Cmd|ui.Shift, ui.KeyTab, func() { a.cycleTab(-1) })
	ui.Shortcut(ui.Cmd, ui.KeyBracketRight, func() { a.cycleTab(1) })
	ui.Shortcut(ui.Cmd|ui.Shift, ui.KeyBracketRight, func() { a.cycleTab(1) })
	ui.Shortcut(ui.Cmd, ui.KeyBracketLeft, func() { a.cycleTab(-1) })
	ui.Shortcut(ui.Cmd|ui.Shift, ui.KeyBracketLeft, func() { a.cycleTab(-1) })
	ui.Shortcut(0, ui.KeyF1, a.openHelp)
	ui.Shortcut(0, ui.KeyF2, a.beginRenameActiveTab)
	ui.Shortcut(ui.Cmd|ui.Shift, ui.KeyN, a.createWorkspace)
	ui.Shortcut(ui.Cmd|ui.Alt, ui.KeyM, a.minimizeWindow)
	ui.Shortcut(ui.Cmd|ui.Alt, ui.KeyS, a.openSessionSelector)
	ui.Shortcut(0, ui.KeyF11, func() {
		if a.Win != nil {
			a.Win.ToggleFullScreen()
		}
	})
	focusDir := func(direction string) func() {
		return func() {
			if a.disableCtrlShiftArrows() {
				return
			}
			a.focusDirection(direction)
		}
	}
	ui.Shortcut(ui.Ctrl|ui.Shift, ui.KeyLeft, focusDir(paneDirectionLeft))
	ui.Shortcut(ui.Ctrl|ui.Shift, ui.KeyRight, focusDir(paneDirectionRight))
	ui.Shortcut(ui.Ctrl|ui.Shift, ui.KeyUp, focusDir(paneDirectionUp))
	ui.Shortcut(ui.Ctrl|ui.Shift, ui.KeyDown, focusDir(paneDirectionDown))
	ui.Shortcut(ui.Ctrl|ui.Shift, ui.KeyH, focusDir(paneDirectionLeft))
	ui.Shortcut(ui.Ctrl|ui.Shift, ui.KeyJ, focusDir(paneDirectionDown))
	ui.Shortcut(ui.Ctrl|ui.Shift, ui.KeyK, focusDir(paneDirectionUp))
	ui.Shortcut(ui.Ctrl|ui.Shift, ui.KeyL, focusDir(paneDirectionRight))
	a.registerSplitChordShortcut()
	tabs := []ui.Key{ui.Key1, ui.Key2, ui.Key3, ui.Key4, ui.Key5, ui.Key6, ui.Key7, ui.Key8, ui.Key9}
	for i, key := range tabs {
		index := i
		ui.Shortcut(ui.Cmd, key, func() { a.activateTabIndex(index) })
		ui.Shortcut(ui.Ctrl|ui.Shift, key, func() { a.focusLeafIndex(index) })
	}
}

// registerSplitChordShortcut implements the two-step Ctrl+Shift+S chord
// (MyGo has no chord-keymap API): the first key arms chordMode and the next
// arrow key splits before or after the focused pane. The arrow shortcuts are
// installed only while the chord is active so plain arrows keep their normal
// focus/scroll behavior otherwise.
func (a *App) registerSplitChordShortcut() {
	ui.Shortcut(ui.Ctrl|ui.Shift, ui.KeyS, a.beginSplitChord)
	ui.Dynamic(func() {
		if a.chordMode == nil || a.chordMode.Get() != chordSplit {
			return
		}
		ui.Shortcut(0, ui.KeyLeft, func() { a.handleChordKey(0, ui.KeyLeft) })
		ui.Shortcut(0, ui.KeyRight, func() { a.handleChordKey(0, ui.KeyRight) })
		ui.Shortcut(0, ui.KeyUp, func() { a.handleChordKey(0, ui.KeyUp) })
		ui.Shortcut(0, ui.KeyDown, func() { a.handleChordKey(0, ui.KeyDown) })
	})
}

func (a *App) beginSplitChord() {
	if a.chordMode == nil {
		return
	}
	a.chordMu.Lock()
	if a.chordCancel != nil {
		a.chordCancel()
		a.chordCancel = nil
	}
	a.chordSeq++
	seq := a.chordSeq
	if c := currentUI(); c != nil {
		a.chordCancel = c.After(chordTimeout, func() { a.expireSplitChord(seq) })
	}
	a.chordMu.Unlock()
	a.chordMode.Set(chordSplit)
}

func (a *App) expireSplitChord(seq uint64) {
	a.chordMu.Lock()
	if a.chordSeq != seq {
		a.chordMu.Unlock()
		return
	}
	a.chordCancel = nil
	a.chordMu.Unlock()
	if a.chordMode != nil && a.chordMode.Peek() != "" {
		a.chordMode.Set("")
	}
}

func (a *App) clearSplitChord() {
	a.chordMu.Lock()
	a.chordSeq++
	if a.chordCancel != nil {
		a.chordCancel()
		a.chordCancel = nil
	}
	a.chordMu.Unlock()
	if a.chordMode != nil && a.chordMode.Peek() != "" {
		a.chordMode.Set("")
	}
}

func (a *App) chordActive() bool {
	return a.chordMode != nil && a.chordMode.Peek() == chordSplit
}

// handleChordKey consumes the second key of the split chord. An invalid
// second key clears the chord and is consumed, as the React chord map does.
func (a *App) handleChordKey(mods ui.Modifiers, key ui.Key) bool {
	if !a.chordActive() {
		return false
	}
	a.clearSplitChord()
	if mods != 0 {
		return true
	}
	switch key {
	case ui.KeyLeft:
		a.splitFocusedBlock("splitleft")
	case ui.KeyRight:
		a.splitFocusedBlock("splitright")
	case ui.KeyUp:
		a.splitFocusedBlock("splitup")
	case ui.KeyDown:
		a.splitFocusedBlock("splitdown")
	}
	return true
}

// refocusFocusedBlock restores keyboard focus to the focused layout leaf and
// its block's focusable view (for example the native terminal view).
func (a *App) refocusFocusedBlock() {
	snap := a.currentSnapshot()
	if snap == nil || snap.Layout == nil {
		return
	}
	leaf := focusedLeafNode(snap, a.focusedNode.Peek())
	if leaf == nil || leaf.ID == "" {
		return
	}
	if a.focusedNode.Peek() != leaf.ID {
		a.focusedNode.Set(leaf.ID)
	}
	blockID := activeBlockIDForLeaf(snap, leaf)
	if el, ok := a.focusTargets[blockID]; ok && el.ID() != 0 {
		el.Focus()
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

// registerLocaleWatch updates the native window title when the UI language
// changes through app:language. The in-window chrome is rebuilt by the
// Dynamic locale binding in View, with no native menu bar.
func (a *App) registerLocaleWatch() {
	if a.localeWatch {
		return
	}
	a.localeWatch = true
	ui.Watch(func() string {
		return a.locale.Get()
	}, func(locale, prev string) {
		if locale == prev {
			return
		}
		a.syncWindowTitle(a.Snapshot.Peek(), a.Workspaces.Peek())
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
