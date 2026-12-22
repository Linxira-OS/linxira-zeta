// Copyright 2026, Linxira-OS.
// SPDX-License-Identifier: Apache-2.0

package wcore

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/util/utilfn"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// MoveTabToNewWindowRtn is returned by workspace.MoveTabToNewWindow.
// SourceWindowID/SourceEmpty tell the native host to destroy the old window
// when its last tab was moved out.
type MoveTabToNewWindowRtn struct {
	WindowID          string `json:"windowid"`
	WorkspaceID       string `json:"workspaceid"`
	TabID             string `json:"tabid"`
	SourceWindowID    string `json:"sourcewindowid,omitempty"`
	SourceWorkspaceID string `json:"sourceworkspaceid,omitempty"`
	SourceEmpty       bool   `json:"sourceempty,omitempty"`
}

// MoveSubBlockToNewWindowRtn is returned by workspace.MoveSubBlockToNewWindow.
type MoveSubBlockToNewWindowRtn struct {
	WindowID          string `json:"windowid"`
	WorkspaceID       string `json:"workspaceid"`
	TabID             string `json:"tabid"`
	BlockID           string `json:"blockid"`
	PaneID            string `json:"paneid"`
	SourceWindowID    string `json:"sourcewindowid,omitempty"`
	SourceWorkspaceID string `json:"sourceworkspaceid,omitempty"`
	SourceTabID       string `json:"sourcetabid,omitempty"`
}

// createScratchWorkspace inserts an unsaved workspace without creating a
// default tab, so a moved tab can become its only tab.
func createScratchWorkspace(ctx context.Context, tabIDs []string, activeTabID string) (*waveobj.Workspace, error) {
	ws := &waveobj.Workspace{
		OID:         uuid.NewString(),
		TabIds:      append([]string{}, tabIDs...),
		ActiveTabId: activeTabID,
	}
	if err := wstore.DBInsert(ctx, ws); err != nil {
		return nil, fmt.Errorf("error inserting scratch workspace: %w", err)
	}
	return ws, nil
}

func insertWindowForWorkspace(ctx context.Context, workspaceID string, winSize *waveobj.WinSize) (*waveobj.Window, error) {
	if winSize == nil {
		winSize = &waveobj.WinSize{}
	}
	window := &waveobj.Window{
		OID:         uuid.NewString(),
		WorkspaceId: workspaceID,
		IsNew:       true,
		WinSize:     *winSize,
	}
	if err := wstore.DBInsert(ctx, window); err != nil {
		return nil, fmt.Errorf("error inserting window: %w", err)
	}
	client, err := wstore.DBGetSingleton[*waveobj.Client](ctx)
	if err != nil {
		return nil, fmt.Errorf("error getting client data: %w", err)
	}
	client.WindowIds = append(client.WindowIds, window.OID)
	if err := wstore.DBUpdate(ctx, client); err != nil {
		return nil, fmt.Errorf("error updating client windows: %w", err)
	}
	return window, nil
}

func detachSourceWindow(ctx context.Context, workspaceID, windowID string) error {
	client, err := wstore.DBGetSingleton[*waveobj.Client](ctx)
	if err != nil {
		return fmt.Errorf("error getting client data: %w", err)
	}
	client.WindowIds = utilfn.RemoveElemFromSlice(client.WindowIds, windowID)
	if err := wstore.DBUpdate(ctx, client); err != nil {
		return fmt.Errorf("error updating client windows: %w", err)
	}
	if err := wstore.DBDelete(ctx, waveobj.OType_Window, windowID); err != nil {
		return fmt.Errorf("error deleting empty window: %w", err)
	}
	if err := wstore.DBDelete(ctx, waveobj.OType_Workspace, workspaceID); err != nil {
		return fmt.Errorf("error deleting empty workspace: %w", err)
	}
	return nil
}

// MoveTabToNewWindow moves an existing tab (and its layout/blocks) into a new
// unsaved workspace and window. The tab and block objects keep their OIDs, so
// running controllers and terminal streams survive the move.
func MoveTabToNewWindow(ctx context.Context, workspaceID, tabID string, winSize *waveobj.WinSize) (*MoveTabToNewWindowRtn, error) {
	if workspaceID == "" || tabID == "" {
		return nil, fmt.Errorf("workspaceid and tabid are required")
	}
	rtn := &MoveTabToNewWindowRtn{
		TabID:             tabID,
		SourceWorkspaceID: workspaceID,
	}
	err := wstore.WithTx(ctx, func(tx *wstore.TxWrap) error {
		txCtx := tx.Context()
		srcWS, err := wstore.DBGet[*waveobj.Workspace](txCtx, workspaceID)
		if err != nil || srcWS == nil {
			return fmt.Errorf("workspace not found: %q", workspaceID)
		}
		idx := utilfn.FindStringInSlice(srcWS.TabIds, tabID)
		if idx < 0 {
			return fmt.Errorf("tab %q is not in workspace %q", tabID, workspaceID)
		}
		tab, err := wstore.DBGet[*waveobj.Tab](txCtx, tabID)
		if err != nil || tab == nil {
			return fmt.Errorf("tab not found: %q", tabID)
		}
		srcWindowID, err := wstore.DBFindWindowForWorkspaceId(txCtx, workspaceID)
		if err != nil {
			return fmt.Errorf("error finding source window: %w", err)
		}
		rtn.SourceWindowID = srcWindowID

		srcWS.TabIds = append(srcWS.TabIds[:idx], srcWS.TabIds[idx+1:]...)
		if srcWS.ActiveTabId == tabID {
			if len(srcWS.TabIds) == 0 {
				srcWS.ActiveTabId = ""
			} else if idx >= len(srcWS.TabIds) {
				srcWS.ActiveTabId = srcWS.TabIds[len(srcWS.TabIds)-1]
			} else {
				srcWS.ActiveTabId = srcWS.TabIds[idx]
			}
		}
		if err := wstore.DBUpdate(txCtx, srcWS); err != nil {
			return fmt.Errorf("error updating source workspace: %w", err)
		}

		dstWS, err := createScratchWorkspace(txCtx, []string{tabID}, tabID)
		if err != nil {
			return err
		}
		dstWindow, err := insertWindowForWorkspace(txCtx, dstWS.OID, winSize)
		if err != nil {
			return err
		}
		rtn.WorkspaceID = dstWS.OID
		rtn.WindowID = dstWindow.OID
		rtn.SourceEmpty = len(srcWS.TabIds) == 0
		if rtn.SourceEmpty && srcWindowID != "" {
			if err := detachSourceWindow(txCtx, workspaceID, srcWindowID); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return rtn, nil
}

func makeSingleBlockTab(blockID string) (*waveobj.Tab, *waveobj.LayoutState) {
	nodeID := uuid.NewString()
	layout := &waveobj.LayoutState{
		OID: uuid.NewString(),
		RootNode: map[string]any{
			"id":            nodeID,
			"data":          map[string]any{"blockId": blockID},
			"flexDirection": "row",
			"size":          float64(10),
		},
		FocusedNodeId: nodeID,
	}
	tab := &waveobj.Tab{
		OID:         uuid.NewString(),
		Name:        "T1",
		LayoutState: layout.OID,
		BlockIds:    []string{blockID},
	}
	return tab, layout
}

// MoveSubBlockToNewWindow moves one pane child block (a "small tab") out of a
// multi-tab pane into its own tab and new window. The pane keeps its remaining
// children and the moved block keeps its OID/controller, so a running terminal
// or browser keeps its process while the new native window attaches to it.
func MoveSubBlockToNewWindow(ctx context.Context, paneID, blockID string, winSize *waveobj.WinSize) (*MoveSubBlockToNewWindowRtn, error) {
	if paneID == "" || blockID == "" {
		return nil, fmt.Errorf("paneid and blockid are required")
	}
	rtn := &MoveSubBlockToNewWindowRtn{PaneID: paneID, BlockID: blockID}
	err := wstore.WithTx(ctx, func(tx *wstore.TxWrap) error {
		txCtx := tx.Context()
		pane, err := wstore.DBGet[*waveobj.Block](txCtx, paneID)
		if err != nil || pane == nil {
			return fmt.Errorf("pane block not found: %q", paneID)
		}
		if pane.Meta.GetString(waveobj.MetaKey_View, "") != PaneView {
			return fmt.Errorf("block %q is not a pane", paneID)
		}
		idx := utilfn.FindStringInSlice(pane.SubBlockIds, blockID)
		if idx < 0 {
			return fmt.Errorf("block %q is not a child of pane %q", blockID, paneID)
		}
		if len(pane.SubBlockIds) <= 1 {
			return fmt.Errorf("cannot move the only tab out of pane %q", paneID)
		}
		child, err := wstore.DBGet[*waveobj.Block](txCtx, blockID)
		if err != nil || child == nil {
			return fmt.Errorf("child block not found: %q", blockID)
		}

		srcTabID := ""
		if parentORef := waveobj.ParseORefNoErr(pane.ParentORef); parentORef != nil && parentORef.OType == waveobj.OType_Tab {
			srcTabID = parentORef.OID
		}
		if srcTabID == "" {
			srcTabID, err = wstore.DBFindTabForBlockId(txCtx, paneID)
			if err != nil {
				return fmt.Errorf("error finding source tab: %w", err)
			}
		}
		srcTab, err := wstore.DBGet[*waveobj.Tab](txCtx, srcTabID)
		if err != nil || srcTab == nil {
			return fmt.Errorf("source tab not found: %q", srcTabID)
		}
		srcWSID, err := wstore.DBFindWorkspaceForTabId(txCtx, srcTabID)
		if err != nil {
			return fmt.Errorf("error finding source workspace: %w", err)
		}
		srcWindowID, err := wstore.DBFindWindowForWorkspaceId(txCtx, srcWSID)
		if err != nil {
			return fmt.Errorf("error finding source window: %w", err)
		}
		rtn.SourceTabID = srcTabID
		rtn.SourceWorkspaceID = srcWSID
		rtn.SourceWindowID = srcWindowID

		// Remove the child from the pane and keep a valid active child.
		pane.SubBlockIds = append(pane.SubBlockIds[:idx], pane.SubBlockIds[idx+1:]...)
		if pane.Meta == nil {
			pane.Meta = waveobj.MetaMapType{}
		}
		active, _ := pane.Meta[PaneMetaActive].(string)
		if active == blockID || utilfn.FindStringInSlice(pane.SubBlockIds, active) < 0 {
			pane.Meta[PaneMetaActive] = pane.SubBlockIds[0]
		}
		if err := wstore.DBUpdate(txCtx, pane); err != nil {
			return fmt.Errorf("error updating pane: %w", err)
		}

		// The old tab should not keep a stale top-level reference.
		if oldIdx := utilfn.FindStringInSlice(srcTab.BlockIds, blockID); oldIdx >= 0 {
			srcTab.BlockIds = append(srcTab.BlockIds[:oldIdx], srcTab.BlockIds[oldIdx+1:]...)
			if err := wstore.DBUpdate(txCtx, srcTab); err != nil {
				return fmt.Errorf("error updating source tab: %w", err)
			}
		}

		dstTab, dstLayout := makeSingleBlockTab(blockID)
		if err := wstore.DBInsert(txCtx, dstLayout); err != nil {
			return fmt.Errorf("error inserting layout: %w", err)
		}
		if err := wstore.DBInsert(txCtx, dstTab); err != nil {
			return fmt.Errorf("error inserting tab: %w", err)
		}
		child.ParentORef = waveobj.MakeORef(waveobj.OType_Tab, dstTab.OID).String()
		if err := wstore.DBUpdate(txCtx, child); err != nil {
			return fmt.Errorf("error updating child block: %w", err)
		}

		dstWS, err := createScratchWorkspace(txCtx, []string{dstTab.OID}, dstTab.OID)
		if err != nil {
			return err
		}
		dstWindow, err := insertWindowForWorkspace(txCtx, dstWS.OID, winSize)
		if err != nil {
			return err
		}
		rtn.WorkspaceID = dstWS.OID
		rtn.TabID = dstTab.OID
		rtn.WindowID = dstWindow.OID
		return nil
	})
	if err != nil {
		return nil, err
	}
	return rtn, nil
}
