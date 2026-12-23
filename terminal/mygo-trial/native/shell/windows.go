// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"time"

	"github.com/egoist/mygo/ui"
)

// paneTabDragID identifies a small tab (pane child) dragged in the native UI.
type paneTabDragID struct {
	PaneID  string
	ChildID string
}

func (a *App) closeWindowAfterBackendClosed() {
	if a == nil {
		return
	}
	if a.Hooks.DestroyWindow != nil {
		a.Hooks.DestroyWindow()
		return
	}
	if a.Win != nil {
		a.Win.Destroy()
	}
}

func (a *App) pointOutsideWindow(at ui.Point) bool {
	c := a.context()
	if c == nil {
		return false
	}
	size := c.Size().Get()
	return at.X < 0 || at.Y < 0 || at.X > float32(size.Width) || at.Y > float32(size.Height)
}

func (a *App) screenDropPoint(at ui.Point) (int, int) {
	if a.Win == nil {
		return -1, -1
	}
	bounds := a.Win.Bounds()
	return bounds.X + int(at.X), bounds.Y + int(at.Y)
}

// dragMissedBigTab tears a big/workspace tab into a new window when released
// past the edge of this window.
func (a *App) dragMissedBigTab(tabID string, at ui.Point) {
	if tabID == "" || !a.pointOutsideWindow(at) {
		return
	}
	x, y := a.screenDropPoint(at)
	a.detachTabToNewWindow(tabID, x, y)
}

// dragMissedSmallTab tears a small/pane tab into a full new window.
func (a *App) dragMissedSmallTab(paneID, childID string, at ui.Point) {
	if paneID == "" || childID == "" || !a.pointOutsideWindow(at) {
		return
	}
	x, y := a.screenDropPoint(at)
	a.detachPaneChildToNewWindow(paneID, childID, x, y)
}

// detachTabToNewWindow moves a big tab into its own backend workspace/window
// and asks the native host to open a MyGo window bound to it.
func (a *App) detachTabToNewWindow(tabID string, screenX, screenY int) {
	snap := a.currentSnapshot()
	if snap == nil || snap.WorkspaceID == "" || tabID == "" || a.Client == nil {
		return
	}
	workspaceID := snap.WorkspaceID
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		res, err := a.Client.MoveTabToNewWindow(ctx, workspaceID, tabID, nil)
		if err != nil {
			a.post(func() { a.setError(err) })
			return
		}
		a.post(func() {
			a.Error.Set("")
			if a.Hooks.OpenWindow != nil {
				a.Hooks.OpenWindow(res.WindowID, screenX, screenY)
			}
			if res.SourceEmpty {
				a.closeWindowAfterBackendClosed()
			}
		})
		a.requestRefresh()
	}()
}

// detachPaneChildToNewWindow moves a small/pane tab into a new backend tab and
// window, preserving its running controller.
func (a *App) detachPaneChildToNewWindow(paneID, childID string, screenX, screenY int) {
	snap := a.currentSnapshot()
	if snap == nil || paneID == "" || childID == "" || a.Client == nil {
		return
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		res, err := a.Client.MoveSubBlockToNewWindow(ctx, paneID, childID, nil)
		if err != nil {
			a.post(func() { a.setError(err) })
			return
		}
		a.post(func() {
			a.Error.Set("")
			if a.Hooks.OpenWindow != nil {
				a.Hooks.OpenWindow(res.WindowID, screenX, screenY)
			}
		})
		a.requestRefresh()
	}()
}

// detachTabFromMenu is the menu fallback for tear-out (no drop point).
func (a *App) detachTabFromMenu(tabID string) {
	a.detachTabToNewWindow(tabID, -1, -1)
}

func (a *App) detachPaneChildFromMenu(paneID, childID string) {
	a.detachPaneChildToNewWindow(paneID, childID, -1, -1)
}

func (a *App) minimizeWindow() {
	if a.Win != nil {
		a.Win.Minimize()
	}
}

func (a *App) toggleMaximizeWindow() {
	if a.Win != nil {
		a.Win.ToggleMaximize()
	}
}

func (a *App) closeWindow() {
	if a.Win != nil {
		a.Win.Close()
	}
}
