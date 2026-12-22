// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"
)

func nextWorkspaceName(workspaces []WorkspaceEntry) string {
	used := make(map[string]bool, len(workspaces))
	for _, ws := range workspaces {
		used[strings.ToLower(strings.TrimSpace(ws.Name))] = true
	}
	if !used["workspace"] {
		return "Workspace"
	}
	for n := 2; ; n++ {
		name := fmt.Sprintf("Workspace %d", n)
		if !used[strings.ToLower(name)] {
			return name
		}
	}
}

func (a *App) currentWorkspaceID() string {
	snap := a.currentSnapshot()
	if snap == nil {
		return ""
	}
	return snap.WorkspaceID
}

func (a *App) createWorkspace() {
	snap := a.currentSnapshot()
	if snap == nil || snap.WindowID == "" {
		return
	}
	name := nextWorkspaceName(a.Workspaces.Peek())
	a.runAsync(func(ctx context.Context) error {
		id, err := a.Client.CreateWorkspace(ctx, name, "", "", true)
		if err != nil {
			return err
		}
		if id == "" {
			return nil
		}
		_, err = a.Client.SwitchWorkspace(ctx, snap.WindowID, id)
		return err
	})
}

// saveWorkspace persists the current blank workspace with backend defaults.
// Naming remains a separate Rename workspace action, matching Wave's flow.
func (a *App) saveWorkspace(id string) {
	if id == "" {
		return
	}
	a.runAsync(func(ctx context.Context) error {
		return a.Client.SaveWorkspace(ctx, id)
	})
}

func (a *App) deleteWorkspace(id string) {
	snap := a.currentSnapshot()
	workspaces := a.Workspaces.Peek()
	if snap == nil || id == "" || len(workspaces) <= 1 {
		return
	}
	fallback := ""
	for _, ws := range workspaces {
		if ws.ID != id {
			fallback = ws.ID
			break
		}
	}
	if fallback == "" {
		return
	}
	a.runAsync(func(ctx context.Context) error {
		if snap.WorkspaceID == id {
			if _, err := a.Client.SwitchWorkspace(ctx, snap.WindowID, fallback); err != nil {
				return err
			}
		}
		_, err := a.Client.DeleteWorkspace(ctx, id)
		return err
	})
}

func (a *App) beginRenameWorkspace(id string) {
	if id == "" {
		return
	}
	name := ""
	for _, ws := range a.Workspaces.Peek() {
		if ws.ID == id {
			name = ws.Name
			break
		}
	}
	if name == "" {
		return
	}
	a.cancelRenameTab()
	a.workspaceRenameDraft.Set(name)
	a.renamingWorkspaceID.Set(id)
}

func (a *App) cancelRenameWorkspace() {
	a.renamingWorkspaceID.Set("")
	a.workspaceRenameDraft.Set("")
}

func (a *App) commitWorkspaceRename() {
	id := a.renamingWorkspaceID.Peek()
	if id == "" {
		return
	}
	name := strings.TrimSpace(a.workspaceRenameDraft.Peek())
	a.cancelRenameWorkspace()
	if name == "" {
		return
	}
	workspaces := a.Workspaces.Peek()
	old := ""
	found := false
	for _, ws := range workspaces {
		if ws.ID == id {
			old = ws.Name
			found = true
			break
		}
	}
	if !found || old == name {
		return
	}
	next := append([]WorkspaceEntry(nil), workspaces...)
	for i := range next {
		if next[i].ID == id {
			next[i].Name = name
			break
		}
	}
	sort.SliceStable(next, func(i, j int) bool { return next[i].Name < next[j].Name })
	a.Workspaces.Set(next)
	a.syncWindowTitle(a.currentSnapshot(), next)
	a.runAsync(func(ctx context.Context) error {
		return a.Client.UpdateWorkspace(ctx, id, name)
	})
}

func (a *App) beginRenameTab(id string) {
	if id == "" {
		return
	}
	name := ""
	for _, tab := range a.Tabs.Peek() {
		if tab.ID == id {
			name = tab.Name
			break
		}
	}
	if name == "" {
		return
	}
	a.cancelRenameWorkspace()
	a.tabRenameDraft.Set(name)
	a.renamingTabID.Set(id)
}

func (a *App) beginRenameActiveTab() {
	snap := a.currentSnapshot()
	if snap != nil && snap.TabID != "" {
		a.beginRenameTab(snap.TabID)
	}
}

func (a *App) cancelRenameTab() {
	a.renamingTabID.Set("")
	a.tabRenameDraft.Set("")
}

func (a *App) commitRenameTab() {
	id := a.renamingTabID.Peek()
	if id == "" {
		return
	}
	name := strings.TrimSpace(a.tabRenameDraft.Peek())
	a.cancelRenameTab()
	if name == "" {
		return
	}
	tabs := a.Tabs.Peek()
	old := ""
	found := false
	for _, tab := range tabs {
		if tab.ID == id {
			old = tab.Name
			found = true
			break
		}
	}
	if !found || old == name {
		return
	}
	next := append([]TabEntry(nil), tabs...)
	for i := range next {
		if next[i].ID == id {
			next[i].Name = name
			break
		}
	}
	a.Tabs.Set(next)
	a.runAsync(func(ctx context.Context) error {
		rpc := a.rpcClient()
		if rpc == nil {
			return errors.New("wavesrv connection is not ready")
		}
		return rpc.UpdateTabName(ctx, id, name)
	})
}

func (a *App) reconcileRenameState(tabs []TabEntry, workspaces []WorkspaceEntry) {
	if id := a.renamingTabID.Peek(); id != "" {
		found := false
		for _, tab := range tabs {
			if tab.ID == id {
				found = true
				break
			}
		}
		if !found {
			a.cancelRenameTab()
		}
	}
	if id := a.renamingWorkspaceID.Peek(); id != "" {
		found := false
		for _, ws := range workspaces {
			if ws.ID == id {
				found = true
				break
			}
		}
		if !found {
			a.cancelRenameWorkspace()
		}
	}
}
