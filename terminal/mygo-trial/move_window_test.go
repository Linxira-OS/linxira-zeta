// SPDX-License-Identifier: Apache-2.0

package main

import (
	"context"
	"testing"
	"time"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

func TestBackendCreateAndCloseWindow(t *testing.T) {
	dist, bin, profile := testBackendPaths(t)
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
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
	win, err := c.CreateWindow(ctx, nil, "")
	if err != nil {
		t.Fatalf("CreateWindow: %v", err)
	}
	if win.OID == "" || win.OID == initial.WindowID || win.WorkspaceID == "" {
		t.Fatalf("CreateWindow = %+v", win)
	}
	bound, err := c.InitialViewForWindow(ctx, win.OID)
	if err != nil {
		t.Fatalf("InitialViewForWindow: %v", err)
	}
	if bound.WindowID != win.OID || bound.WorkspaceID != win.WorkspaceID || bound.TabID == "" {
		t.Fatalf("bound initial view = %+v", bound)
	}
	snap, err := c.LoadSnapshot(ctx, bound)
	if err != nil {
		t.Fatalf("LoadSnapshot new window: %v", err)
	}
	if snap.Tab == nil || snap.Tab.OID != bound.TabID {
		t.Fatalf("new window snapshot tab = %+v, want %s", snap.Tab, bound.TabID)
	}
	if err := c.CloseWindow(ctx, win.OID, true); err != nil {
		t.Fatalf("CloseWindow: %v", err)
	}
	if got, err := c.GetWindow(ctx, win.OID); err == nil && got.OID != "" {
		t.Fatalf("closed window still exists: %+v", got)
	}
}

func TestBackendMoveTabToNewWindow(t *testing.T) {
	dist, bin, profile := testBackendPaths(t)
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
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
	extraTab, err := c.CreateTab(ctx, initial.WorkspaceID, "Move Me", true)
	if err != nil {
		t.Fatalf("CreateTab: %v", err)
	}
	res, err := c.MoveTabToNewWindow(ctx, initial.WorkspaceID, extraTab, nil)
	if err != nil {
		t.Fatalf("MoveTabToNewWindow: %v", err)
	}
	if res.WindowID == "" || res.WorkspaceID == "" || res.TabID != extraTab || res.SourceEmpty {
		t.Fatalf("move result = %+v", res)
	}
	win, err := c.GetWindow(ctx, res.WindowID)
	if err != nil || win.WorkspaceID != res.WorkspaceID {
		t.Fatalf("new window = %+v err=%v", win, err)
	}
	dstWS, err := c.GetWorkspace(ctx, res.WorkspaceID)
	if err != nil || len(dstWS.TabIDs) != 1 || dstWS.TabIDs[0] != extraTab {
		t.Fatalf("new workspace = %+v err=%v", dstWS, err)
	}
	srcWS, err := c.GetWorkspace(ctx, initial.WorkspaceID)
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range srcWS.TabIDs {
		if id == extraTab {
			t.Fatalf("source workspace still contains moved tab: %+v", srcWS)
		}
	}
	bound, err := c.InitialViewForWindow(ctx, res.WindowID)
	if err != nil || bound.TabID != extraTab || bound.WindowID != res.WindowID {
		t.Fatalf("InitialViewForWindow = %+v err=%v", bound, err)
	}
	// Moving the last tab leaves the source window empty and removes it.
	lastTab := bound.TabID
	lastRes, err := c.MoveTabToNewWindow(ctx, res.WorkspaceID, lastTab, nil)
	if err != nil {
		t.Fatalf("move last tab: %v", err)
	}
	if !lastRes.SourceEmpty || lastRes.SourceWindowID != res.WindowID {
		t.Fatalf("last move = %+v, want source empty window %s", lastRes, res.WindowID)
	}
	if win, err := c.GetWindow(ctx, res.WindowID); err == nil && win.OID != "" {
		t.Fatalf("empty source window still exists: %+v", win)
	}
}

func TestBackendMoveSubBlockToNewWindow(t *testing.T) {
	dist, bin, profile := testBackendPaths(t)
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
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
	tabID, err := c.CreateTab(ctx, initial.WorkspaceID, "Pane Test", true)
	if err != nil {
		t.Fatal(err)
	}
	snap, err := c.LoadSnapshot(ctx, wavesrv.InitialView{
		ClientID: initial.ClientID, WindowID: initial.WindowID,
		WorkspaceID: initial.WorkspaceID, TabID: tabID,
	})
	if err != nil {
		t.Fatal(err)
	}
	var paneID string
	for id, block := range snap.Blocks {
		if view, _ := block.Meta["view"].(string); view == "pane" {
			paneID = id
			break
		}
	}
	if paneID == "" {
		t.Fatal("new tab has no pane block")
	}
	rpc, err := c.Dial(ctx, "tab:"+tabID)
	if err != nil {
		t.Fatal(err)
	}
	defer rpc.Close()
	childID, err := rpc.CreateSubBlock(ctx, paneID, &wavesrv.BlockDef{
		Meta: map[string]any{"view": "sysinfo"},
	})
	if err != nil {
		t.Fatalf("CreateSubBlock: %v", err)
	}
	res, err := c.MoveSubBlockToNewWindow(ctx, paneID, childID, nil)
	if err != nil {
		t.Fatalf("MoveSubBlockToNewWindow: %v", err)
	}
	if res.WindowID == "" || res.BlockID != childID || res.PaneID != paneID || res.SourceTabID != tabID {
		t.Fatalf("move result = %+v", res)
	}
	bound, err := c.InitialViewForWindow(ctx, res.WindowID)
	if err != nil {
		t.Fatalf("InitialViewForWindow: %v", err)
	}
	newSnap, err := c.LoadSnapshot(ctx, bound)
	if err != nil {
		t.Fatalf("LoadSnapshot new window: %v", err)
	}
	moved := newSnap.Blocks[childID]
	if moved == nil {
		t.Fatalf("moved block %s missing from new window snapshot", childID)
	}
	if moved.ParentORef != "tab:"+bound.TabID {
		t.Fatalf("moved block parent = %q, want tab:%s", moved.ParentORef, bound.TabID)
	}
	oldSnap, err := c.LoadSnapshot(ctx, wavesrv.InitialView{
		ClientID: initial.ClientID, WindowID: initial.WindowID,
		WorkspaceID: initial.WorkspaceID, TabID: tabID,
	})
	if err != nil {
		t.Fatal(err)
	}
	if oldPane := oldSnap.Blocks[paneID]; oldPane != nil {
		for _, id := range oldPane.SubBlockIDs {
			if id == childID {
				t.Fatalf("moved block still listed in source pane: %+v", oldPane.SubBlockIDs)
			}
		}
	}
	if err := c.CloseWindow(ctx, res.WindowID, true); err != nil {
		t.Fatalf("CloseWindow: %v", err)
	}
}
