// Copyright 2026, Linxira-OS.
// SPDX-License-Identifier: Apache-2.0

package wcore

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

func seedWindowWorkspace(t *testing.T, ctx context.Context, workspaceID, windowID string, tabIDs []string, activeTabID string) {
	t.Helper()
	if err := wstore.DBInsert(ctx, &waveobj.Workspace{
		OID: workspaceID, TabIds: tabIDs, ActiveTabId: activeTabID,
	}); err != nil {
		t.Fatalf("insert workspace: %v", err)
	}
	if err := wstore.DBInsert(ctx, &waveobj.Window{
		OID: windowID, WorkspaceId: workspaceID,
	}); err != nil {
		t.Fatalf("insert window: %v", err)
	}
}

func TestMoveTabToNewWindowMovesTabAndCleansEmptySource(t *testing.T) {
	ctx := initTestWStore(t)
	wsID, winID := uuid.NewString(), uuid.NewString()
	client := &waveobj.Client{OID: uuid.NewString(), WindowIds: []string{winID}}
	if err := wstore.DBInsert(ctx, client); err != nil {
		t.Fatalf("insert client: %v", err)
	}
	t1, t2 := uuid.NewString(), uuid.NewString()
	for _, id := range []string{t1, t2} {
		if err := wstore.DBInsert(ctx, &waveobj.Tab{
			OID: id, Name: "T", LayoutState: uuid.NewString(),
		}); err != nil {
			t.Fatalf("insert tab: %v", err)
		}
	}
	seedWindowWorkspace(t, ctx, wsID, winID, []string{t1, t2}, t1)

	rtn, err := MoveTabToNewWindow(ctx, wsID, t1, nil)
	if err != nil {
		t.Fatalf("MoveTabToNewWindow: %v", err)
	}
	if rtn.TabID != t1 || rtn.WorkspaceID == "" || rtn.WindowID == "" || rtn.SourceEmpty {
		t.Fatalf("move result = %+v", rtn)
	}
	if rtn.SourceWindowID != winID || rtn.SourceWorkspaceID != wsID {
		t.Fatalf("source = %q/%q, want %q/%q", rtn.SourceWindowID, rtn.SourceWorkspaceID, winID, wsID)
	}
	srcWS, err := wstore.DBMustGet[*waveobj.Workspace](ctx, wsID)
	if err != nil {
		t.Fatal(err)
	}
	if len(srcWS.TabIds) != 1 || srcWS.TabIds[0] != t2 || srcWS.ActiveTabId != t2 {
		t.Fatalf("source workspace after move = %+v", srcWS)
	}
	dstWS, err := wstore.DBMustGet[*waveobj.Workspace](ctx, rtn.WorkspaceID)
	if err != nil {
		t.Fatal(err)
	}
	if len(dstWS.TabIds) != 1 || dstWS.TabIds[0] != t1 || dstWS.ActiveTabId != t1 {
		t.Fatalf("destination workspace = %+v", dstWS)
	}
	dstWin, err := wstore.DBMustGet[*waveobj.Window](ctx, rtn.WindowID)
	if err != nil {
		t.Fatal(err)
	}
	if dstWin.WorkspaceId != rtn.WorkspaceID {
		t.Fatalf("destination window workspace = %q", dstWin.WorkspaceId)
	}
	if _, err := wstore.DBMustGet[*waveobj.Tab](ctx, t1); err != nil {
		t.Fatalf("moved tab lost: %v", err)
	}
	gotClient, err := wstore.DBMustGet[*waveobj.Client](ctx, client.OID)
	if err != nil {
		t.Fatal(err)
	}
	if !containsWindowID(gotClient.WindowIds, winID) || !containsWindowID(gotClient.WindowIds, rtn.WindowID) {
		t.Fatalf("client windows after move = %v", gotClient.WindowIds)
	}

	last, err := MoveTabToNewWindow(ctx, wsID, t2, nil)
	if err != nil {
		t.Fatalf("move last tab: %v", err)
	}
	if !last.SourceEmpty || last.SourceWindowID != winID {
		t.Fatalf("last move result = %+v", last)
	}
	if _, err := wstore.DBMustGet[*waveobj.Window](ctx, winID); err == nil {
		t.Fatal("empty source window was not deleted")
	}
	if _, err := wstore.DBMustGet[*waveobj.Workspace](ctx, wsID); err == nil {
		t.Fatal("empty source workspace was not deleted")
	}
	gotClient, err = wstore.DBMustGet[*waveobj.Client](ctx, client.OID)
	if err != nil {
		t.Fatal(err)
	}
	if containsWindowID(gotClient.WindowIds, winID) {
		t.Fatalf("empty source window still in client list: %v", gotClient.WindowIds)
	}
}

func TestMoveTabToNewWindowRejectsUnknownTab(t *testing.T) {
	ctx := initTestWStore(t)
	client := &waveobj.Client{OID: uuid.NewString()}
	if err := wstore.DBInsert(ctx, client); err != nil {
		t.Fatal(err)
	}
	wsID, winID := uuid.NewString(), uuid.NewString()
	seedWindowWorkspace(t, ctx, wsID, winID, nil, "")
	if _, err := MoveTabToNewWindow(ctx, wsID, uuid.NewString(), nil); err == nil {
		t.Fatal("moving a tab not in the workspace should fail")
	}
	if _, err := MoveTabToNewWindow(ctx, "", "", nil); err == nil {
		t.Fatal("empty workspace/tab should fail")
	}
}

func TestMoveSubBlockToNewWindowKeepsPaneUsable(t *testing.T) {
	ctx := initTestWStore(t)
	client := &waveobj.Client{OID: uuid.NewString()}
	if err := wstore.DBInsert(ctx, client); err != nil {
		t.Fatal(err)
	}
	wsID, winID, tabID := uuid.NewString(), uuid.NewString(), uuid.NewString()
	paneID, b1, b2 := uuid.NewString(), uuid.NewString(), uuid.NewString()
	if err := wstore.DBInsert(ctx, &waveobj.Tab{
		OID: tabID, Name: "T1", BlockIds: []string{paneID}, LayoutState: uuid.NewString(),
	}); err != nil {
		t.Fatal(err)
	}
	if err := wstore.DBInsert(ctx, &waveobj.Block{
		OID: paneID, ParentORef: "tab:" + tabID,
		SubBlockIds: []string{b1, b2},
		Meta: waveobj.MetaMapType{
			waveobj.MetaKey_View: PaneView,
			PaneMetaActive:       b1,
		},
	}); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{b1, b2} {
		if err := wstore.DBInsert(ctx, &waveobj.Block{
			OID: id, ParentORef: "block:" + paneID,
			Meta: waveobj.MetaMapType{waveobj.MetaKey_View: "term"},
		}); err != nil {
			t.Fatal(err)
		}
	}
	seedWindowWorkspace(t, ctx, wsID, winID, []string{tabID}, tabID)

	rtn, err := MoveSubBlockToNewWindow(ctx, paneID, b1, nil)
	if err != nil {
		t.Fatalf("MoveSubBlockToNewWindow: %v", err)
	}
	if rtn.PaneID != paneID || rtn.BlockID != b1 || rtn.SourceTabID != tabID || rtn.WindowID == "" {
		t.Fatalf("move result = %+v", rtn)
	}
	pane, err := wstore.DBMustGet[*waveobj.Block](ctx, paneID)
	if err != nil {
		t.Fatal(err)
	}
	if len(pane.SubBlockIds) != 1 || pane.SubBlockIds[0] != b2 {
		t.Fatalf("pane subblocks = %v, want [%s]", pane.SubBlockIds, b2)
	}
	if active := pane.Meta.GetString(PaneMetaActive, ""); active != b2 {
		t.Fatalf("pane active = %q, want %q", active, b2)
	}
	child, err := wstore.DBMustGet[*waveobj.Block](ctx, b1)
	if err != nil {
		t.Fatal(err)
	}
	if child.ParentORef != "tab:"+rtn.TabID {
		t.Fatalf("moved child parent = %q, want tab:%s", child.ParentORef, rtn.TabID)
	}
	dstTab, err := wstore.DBMustGet[*waveobj.Tab](ctx, rtn.TabID)
	if err != nil {
		t.Fatal(err)
	}
	if len(dstTab.BlockIds) != 1 || dstTab.BlockIds[0] != b1 {
		t.Fatalf("destination tab blocks = %v", dstTab.BlockIds)
	}
	srcTab, err := wstore.DBMustGet[*waveobj.Tab](ctx, tabID)
	if err != nil {
		t.Fatal(err)
	}
	if len(srcTab.BlockIds) != 1 || srcTab.BlockIds[0] != paneID {
		t.Fatalf("source tab blocks = %v", srcTab.BlockIds)
	}
	if _, err := MoveSubBlockToNewWindow(ctx, paneID, b2, nil); err == nil {
		t.Fatal("moving the only remaining pane child should fail")
	}
	if _, err := MoveSubBlockToNewWindow(ctx, b1, b1, nil); err == nil {
		t.Fatal("moving from a non-pane block should fail")
	}
}

func containsWindowID(ids []string, target string) bool {
	for _, id := range ids {
		if id == target {
			return true
		}
	}
	return false
}
