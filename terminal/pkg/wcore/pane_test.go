// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
package wcore

import (
	"testing"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

func TestApplyPortableLayoutCreatesPaneTabs(t *testing.T) {
	ctx := initTestWStore(t)

	tabId := uuid.NewString()
	layoutId := uuid.NewString()
	if err := wstore.DBInsert(ctx, &waveobj.Tab{
		OID:         tabId,
		Name:        "T1",
		BlockIds:    []string{},
		LayoutState: layoutId,
	}); err != nil {
		t.Fatalf("insert tab: %v", err)
	}
	if err := wstore.DBInsert(ctx, &waveobj.LayoutState{OID: layoutId}); err != nil {
		t.Fatalf("insert layout: %v", err)
	}

	if err := ApplyPortableLayout(ctx, tabId, PortableLayout{
		{IndexArr: []int{0}, Focused: true, BlockDef: &waveobj.BlockDef{
			Meta: waveobj.MetaMapType{waveobj.MetaKey_View: "term", waveobj.MetaKey_Controller: "shell"},
		}},
	}, false); err != nil {
		t.Fatalf("ApplyPortableLayout: %v", err)
	}

	tab, err := wstore.DBMustGet[*waveobj.Tab](ctx, tabId)
	if err != nil {
		t.Fatal(err)
	}
	if len(tab.BlockIds) != 1 {
		t.Fatalf("tab.BlockIds = %v, want one pane", tab.BlockIds)
	}
	pane, err := wstore.DBMustGet[*waveobj.Block](ctx, tab.BlockIds[0])
	if err != nil {
		t.Fatal(err)
	}
	if pane.Meta.GetString(waveobj.MetaKey_View, "") != PaneView {
		t.Fatalf("starter layout leaf is %q, want pane", pane.Meta.GetString(waveobj.MetaKey_View, ""))
	}
	if len(pane.SubBlockIds) != 1 {
		t.Fatalf("pane subblocks = %v, want one tab", pane.SubBlockIds)
	}
	child, err := wstore.DBMustGet[*waveobj.Block](ctx, pane.SubBlockIds[0])
	if err != nil {
		t.Fatal(err)
	}
	if child.Meta.GetString(waveobj.MetaKey_View, "") != "term" {
		t.Fatalf("starter tab view = %q, want term", child.Meta.GetString(waveobj.MetaKey_View, ""))
	}
	if pane.Meta.GetString(PaneMetaActive, "") != child.OID {
		t.Fatalf("pane active = %q, want %q", pane.Meta.GetString(PaneMetaActive, ""), child.OID)
	}
	layout, err := wstore.DBMustGet[*waveobj.LayoutState](ctx, layoutId)
	if err != nil {
		t.Fatal(err)
	}
	if layout.PendingBackendActions == nil || len(*layout.PendingBackendActions) < 2 {
		t.Fatalf("layout actions = %+v, want clear + insert", layout.PendingBackendActions)
	}
	insert := (*layout.PendingBackendActions)[1]
	if insert.BlockId != pane.OID {
		t.Fatalf("layout insert block = %q, want pane %q", insert.BlockId, pane.OID)
	}
}

func TestConvertBlockToPaneIsIdempotent(t *testing.T) {
	ctx := initTestWStore(t)

	tabId := uuid.NewString()
	blockId := uuid.NewString()
	tab := &waveobj.Tab{OID: tabId, BlockIds: []string{blockId}}
	if err := wstore.DBInsert(ctx, tab); err != nil {
		t.Fatalf("insert tab: %v", err)
	}
	block := &waveobj.Block{
		OID:        blockId,
		ParentORef: waveobj.MakeORef(waveobj.OType_Tab, tabId).String(),
		Meta:       waveobj.MetaMapType{waveobj.MetaKey_View: "term"},
	}
	if err := wstore.DBInsert(ctx, block); err != nil {
		t.Fatalf("insert block: %v", err)
	}

	paneId, err := ConvertBlockToPane(ctx, tabId, blockId)
	if err != nil {
		t.Fatalf("ConvertBlockToPane: %v", err)
	}
	if paneId == "" || paneId == blockId {
		t.Fatalf("paneId = %q, want a new pane block", paneId)
	}

	updatedTab, err := wstore.DBMustGet[*waveobj.Tab](ctx, tabId)
	if err != nil {
		t.Fatal(err)
	}
	if len(updatedTab.BlockIds) != 1 || updatedTab.BlockIds[0] != paneId {
		t.Fatalf("tab.BlockIds = %v, want [%s]", updatedTab.BlockIds, paneId)
	}
	pane, err := wstore.DBMustGet[*waveobj.Block](ctx, paneId)
	if err != nil {
		t.Fatal(err)
	}
	if pane.Meta.GetString(waveobj.MetaKey_View, "") != PaneView {
		t.Fatalf("pane view = %q, want %q", pane.Meta.GetString(waveobj.MetaKey_View, ""), PaneView)
	}
	if pane.Meta.GetString(PaneMetaActive, "") != blockId {
		t.Fatalf("pane active = %q, want %q", pane.Meta.GetString(PaneMetaActive, ""), blockId)
	}
	if len(pane.SubBlockIds) != 1 || pane.SubBlockIds[0] != blockId {
		t.Fatalf("pane subblocks = %v, want [%s]", pane.SubBlockIds, blockId)
	}
	child, err := wstore.DBMustGet[*waveobj.Block](ctx, blockId)
	if err != nil {
		t.Fatal(err)
	}
	if child.ParentORef != waveobj.MakeORef(waveobj.OType_Block, paneId).String() {
		t.Fatalf("child parent = %q, want block:%s", child.ParentORef, paneId)
	}

	// A second conversion (for example from a concurrent tab-add path) returns
	// the existing pane instead of wrapping the child twice.
	again, err := ConvertBlockToPane(ctx, tabId, blockId)
	if err != nil {
		t.Fatalf("second ConvertBlockToPane: %v", err)
	}
	if again != paneId {
		t.Fatalf("second conversion paneId = %q, want %q", again, paneId)
	}
	// Converting a pane block itself is a no-op.
	same, err := ConvertBlockToPane(ctx, tabId, paneId)
	if err != nil {
		t.Fatalf("ConvertBlockToPane on pane: %v", err)
	}
	if same != paneId {
		t.Fatalf("pane conversion returned %q, want %q", same, paneId)
	}
}
