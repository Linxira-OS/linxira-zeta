// SPDX-License-Identifier: Apache-2.0

package main

import (
	"context"
	"testing"
	"time"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

func TestBackendWorkspaceAndTabRenameRPC(t *testing.T) {
	dist, bin, profile := testBackendPaths(t)
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	b, err := startBackend(ctx, bin, dist, profile)
	if err != nil {
		t.Fatal(err)
	}
	defer b.close()
	c := wavesrv.NewClient(b.web, b.ws, b.key)
	initial, err := c.InitialView(ctx)
	if err != nil {
		t.Fatal(err)
	}
	workspaceID, err := c.CreateWorkspace(ctx, "Scratch Space", "", "", true)
	if err != nil {
		t.Fatalf("CreateWorkspace: %v", err)
	}
	if _, err := c.SwitchWorkspace(ctx, initial.WindowID, workspaceID); err != nil {
		t.Fatalf("SwitchWorkspace: %v", err)
	}
	workspace, err := c.GetWorkspace(ctx, workspaceID)
	if err != nil || workspace.Name != "Scratch Space" {
		t.Fatalf("created workspace = %+v err=%v", workspace, err)
	}
	if err := c.UpdateWorkspace(ctx, workspaceID, "Renamed Space"); err != nil {
		t.Fatalf("UpdateWorkspace: %v", err)
	}
	workspace, err = c.GetWorkspace(ctx, workspaceID)
	if err != nil || workspace.Name != "Renamed Space" {
		t.Fatalf("renamed workspace = %+v err=%v", workspace, err)
	}
	tabID, err := c.CreateTab(ctx, workspaceID, "", true)
	if err != nil {
		t.Fatalf("CreateTab: %v", err)
	}
	rpc, err := c.Dial(ctx, "tab:"+tabID)
	if err != nil {
		t.Fatalf("Dial: %v", err)
	}
	if err := rpc.UpdateTabName(ctx, tabID, "Focus Tab"); err != nil {
		t.Fatalf("UpdateTabName: %v", err)
	}
	_ = rpc.Close()
	tab, err := c.GetTab(ctx, tabID)
	if err != nil || tab.Name != "Focus Tab" {
		t.Fatalf("renamed tab = %+v err=%v", tab, err)
	}
	if _, err := c.SwitchWorkspace(ctx, initial.WindowID, initial.WorkspaceID); err != nil {
		t.Fatalf("switch back: %v", err)
	}
	if _, err := c.DeleteWorkspace(ctx, workspaceID); err != nil {
		t.Fatalf("DeleteWorkspace: %v", err)
	}
	listed, err := c.ListWorkspaces(ctx)
	if err != nil {
		t.Fatalf("ListWorkspaces: %v", err)
	}
	for _, entry := range listed {
		if entry.WorkspaceID == workspaceID {
			t.Fatalf("deleted workspace %s still listed", workspaceID)
		}
	}
}
