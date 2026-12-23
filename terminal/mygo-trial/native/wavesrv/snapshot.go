// SPDX-License-Identifier: Apache-2.0

package wavesrv

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
)

// CloseTabRtn mirrors workspaceservice.CloseTabRtnType.
type CloseTabRtn struct {
	CloseWindow    bool   `json:"closewindow,omitempty"`
	NewActiveTabID string `json:"newactivetabid,omitempty"`
}

// WorkspaceListEntry is one entry returned by workspace.ListWorkspaces.
type WorkspaceListEntry struct {
	WorkspaceID string `json:"workspaceid"`
	WindowID    string `json:"windowid"`
}

// ClientData mirrors client.GetClientData.
type ClientData struct {
	ID        string   `json:"oid"`
	WindowIDs []string `json:"windowids"`
	TosAgreed int64    `json:"tosagreed,omitempty"`
}

// InitialView resolves the active client/window/workspace/tab.
func (c *Client) InitialView(ctx context.Context) (InitialView, error) {
	return c.InitialViewForWindow(ctx, "")
}

// InitialViewForWindow resolves the client/window/workspace/tab for a specific
// backend window. An empty windowID picks the client's first window (the
// historical single-window behavior).
func (c *Client) InitialViewForWindow(ctx context.Context, windowID string) (InitialView, error) {
	var data ClientData
	if err := c.Service(ctx, "client", "GetClientData", nil, &data); err != nil {
		return InitialView{}, err
	}
	if data.ID == "" || len(data.WindowIDs) == 0 || data.WindowIDs[0] == "" {
		return InitialView{}, fmt.Errorf("wavesrv returned no workspace window")
	}
	selected := data.WindowIDs[0]
	if windowID != "" {
		found := false
		for _, id := range data.WindowIDs {
			if id == windowID {
				found = true
				break
			}
		}
		if !found {
			return InitialView{}, fmt.Errorf("window %s is not attached to this client", windowID)
		}
		selected = windowID
	}
	var win Window
	if err := c.Service(ctx, "window", "GetWindow", nil, &win, selected); err != nil {
		return InitialView{}, err
	}
	if win.WorkspaceID == "" {
		return InitialView{}, fmt.Errorf("wavesrv returned a window without a workspace")
	}
	var ws Workspace
	if err := c.Service(ctx, "workspace", "GetWorkspace", nil, &ws, win.WorkspaceID); err != nil {
		return InitialView{}, err
	}
	if ws.ActiveTabID == "" {
		return InitialView{}, fmt.Errorf("wavesrv returned no active tab")
	}
	return InitialView{
		ClientID: data.ID, WindowID: selected, WorkspaceID: ws.OID,
		TabID: ws.ActiveTabID, Activate: true, TosAgreed: data.TosAgreed,
	}, nil
}

// WinSize is the backend window size payload.
type WinSize struct {
	Width  int `json:"width"`
	Height int `json:"height"`
}

// MoveTabToNewWindowRtn mirrors workspaceservice.MoveTabToNewWindow result.
type MoveTabToNewWindowRtn struct {
	WindowID          string `json:"windowid"`
	WorkspaceID       string `json:"workspaceid"`
	TabID             string `json:"tabid"`
	SourceWindowID    string `json:"sourcewindowid,omitempty"`
	SourceWorkspaceID string `json:"sourceworkspaceid,omitempty"`
	SourceEmpty       bool   `json:"sourceempty,omitempty"`
}

// MoveSubBlockToNewWindowRtn mirrors workspaceservice.MoveSubBlockToNewWindow result.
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

// CreateWindow creates a new backend window (and scratch workspace when
// workspaceID is empty).
func (c *Client) CreateWindow(ctx context.Context, winSize *WinSize, workspaceID string) (*Window, error) {
	var win Window
	var sizeArg any
	if winSize != nil {
		sizeArg = winSize
	}
	if err := c.Service(ctx, "window", "CreateWindow", nil, &win, sizeArg, workspaceID); err != nil {
		return nil, err
	}
	if win.OID == "" {
		return nil, fmt.Errorf("wavesrv returned an empty window id")
	}
	return &win, nil
}

// CloseWindow closes a backend window from the native host.
func (c *Client) CloseWindow(ctx context.Context, windowID string, fromNative bool) error {
	return c.Service(ctx, "window", "CloseWindow", nil, nil, windowID, fromNative)
}

// FocusWindow marks a backend window as the client's focused window.
func (c *Client) FocusWindow(ctx context.Context, windowID string) error {
	return c.Service(ctx, "client", "FocusWindow", nil, nil, windowID)
}

// MoveTabToNewWindow moves a big/workspace tab into its own new window.
func (c *Client) MoveTabToNewWindow(ctx context.Context, workspaceID, tabID string, winSize *WinSize) (*MoveTabToNewWindowRtn, error) {
	var out MoveTabToNewWindowRtn
	var sizeArg any
	if winSize != nil {
		sizeArg = winSize
	}
	if err := c.Service(ctx, "workspace", "MoveTabToNewWindow", nil, &out, workspaceID, tabID, sizeArg); err != nil {
		return nil, err
	}
	if out.WindowID == "" {
		return nil, fmt.Errorf("wavesrv returned no window for moved tab")
	}
	return &out, nil
}

// MoveSubBlockToNewWindow moves a small/pane tab into its own new window.
func (c *Client) MoveSubBlockToNewWindow(ctx context.Context, paneID, blockID string, winSize *WinSize) (*MoveSubBlockToNewWindowRtn, error) {
	var out MoveSubBlockToNewWindowRtn
	var sizeArg any
	if winSize != nil {
		sizeArg = winSize
	}
	if err := c.Service(ctx, "workspace", "MoveSubBlockToNewWindow", nil, &out, paneID, blockID, sizeArg); err != nil {
		return nil, err
	}
	if out.WindowID == "" {
		return nil, fmt.Errorf("wavesrv returned no window for moved pane tab")
	}
	return &out, nil
}

// ListAgentModels returns the raw JSON payload from `zetacode models --json`
// through the backend's agent service.
func (c *Client) ListAgentModels(ctx context.Context) (string, error) {
	var raw string
	if err := c.Service(ctx, "agent", "ListModels", nil, &raw); err != nil {
		return "", err
	}
	return raw, nil
}

// GetWindow fetches a window.
func (c *Client) GetWindow(ctx context.Context, id string) (*Window, error) {
	var w Window
	if err := c.Service(ctx, "window", "GetWindow", nil, &w, id); err != nil {
		return nil, err
	}
	return &w, nil
}

// GetWorkspace fetches a workspace.
func (c *Client) GetWorkspace(ctx context.Context, id string) (*Workspace, error) {
	var w Workspace
	if err := c.Service(ctx, "workspace", "GetWorkspace", nil, &w, id); err != nil {
		return nil, err
	}
	return &w, nil
}

// ListWorkspaces lists workspaces.
func (c *Client) ListWorkspaces(ctx context.Context) ([]WorkspaceListEntry, error) {
	var list []WorkspaceListEntry
	if err := c.Service(ctx, "workspace", "ListWorkspaces", nil, &list); err != nil {
		return nil, err
	}
	return list, nil
}

// GetObject fetches a raw wave object into dst.
func (c *Client) GetObject(ctx context.Context, oref string, dst any) error {
	return c.Service(ctx, "object", "GetObject", nil, dst, oref)
}

// GetObjects fetches raw wave objects for multiple orefs.
func (c *Client) GetObjects(ctx context.Context, orefs []string, dst any) error {
	return c.Service(ctx, "object", "GetObjects", nil, dst, orefs)
}

// GetTab fetches a tab.
func (c *Client) GetTab(ctx context.Context, id string) (*Tab, error) {
	var t Tab
	if err := c.GetObject(ctx, "tab:"+id, &t); err != nil {
		return nil, err
	}
	t.OID = id
	return &t, nil
}

// GetLayout fetches a layout state.
func (c *Client) GetLayout(ctx context.Context, id string) (*LayoutState, error) {
	var l LayoutState
	if err := c.GetObject(ctx, "layout:"+id, &l); err != nil {
		return nil, err
	}
	l.OID = id
	return &l, nil
}

// GetBlock fetches a block.
func (c *Client) GetBlock(ctx context.Context, id string) (*Block, error) {
	var b Block
	if err := c.GetObject(ctx, "block:"+id, &b); err != nil {
		return nil, err
	}
	b.OID = id
	return &b, nil
}

// Mutation wrappers around service/RPC calls, returning update lists when the
// service provides them.

func (c *Client) SetActiveTab(ctx context.Context, workspaceID, tabID string) error {
	return c.Service(ctx, "workspace", "SetActiveTab", nil, nil, workspaceID, tabID)
}

func (c *Client) SwitchWorkspace(ctx context.Context, windowID, workspaceID string) (*Workspace, error) {
	var ws Workspace
	if err := c.Service(ctx, "window", "SwitchWorkspace", nil, &ws, windowID, workspaceID); err != nil {
		return nil, err
	}
	return &ws, nil
}

func (c *Client) CreateTab(ctx context.Context, workspaceID, name string, activate bool) (string, error) {
	var id string
	if err := c.Service(ctx, "workspace", "CreateTab", nil, &id, workspaceID, name, activate); err != nil {
		return "", err
	}
	return id, nil
}

func (c *Client) CloseTab(ctx context.Context, workspaceID, tabID string, fromUI bool) (*CloseTabRtn, error) {
	var out CloseTabRtn
	if err := c.Service(ctx, "workspace", "CloseTab", nil, &out, workspaceID, tabID, fromUI); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) CreateWorkspace(ctx context.Context, name, icon, color string, applyDefaults bool) (string, error) {
	var id string
	if err := c.Service(ctx, "workspace", "CreateWorkspace", nil, &id, name, icon, color, applyDefaults); err != nil {
		return "", err
	}
	return id, nil
}

func (c *Client) DeleteWorkspace(ctx context.Context, workspaceID string) (string, error) {
	var replacement string
	if err := c.Service(ctx, "workspace", "DeleteWorkspace", nil, &replacement, workspaceID); err != nil {
		return "", err
	}
	return replacement, nil
}

// UpdateWorkspace renames a workspace while keeping its icon and color.
func (c *Client) UpdateWorkspace(ctx context.Context, workspaceID, name string) error {
	return c.Service(ctx, "workspace", "UpdateWorkspace", nil, nil, workspaceID, name, "", "", false)
}

// SaveWorkspace persists a blank workspace with its default name, icon and
// color; callers can rename it afterwards. This mirrors Wave's "Save
// workspace" action for the initial unsaved workspace.
func (c *Client) SaveWorkspace(ctx context.Context, workspaceID string) error {
	return c.Service(ctx, "workspace", "UpdateWorkspace", nil, nil, workspaceID, "", "", "", true)
}

func (c *Client) CreateBlock(ctx context.Context, windowID, tabID string, blockDef map[string]any, rtOpts map[string]any) (string, error) {
	ui := NewUIContext(windowID, tabID)
	var id string
	if err := c.Service(ctx, "object", "CreateBlock", ui, &id, blockDef, rtOpts); err != nil {
		return "", err
	}
	return id, nil
}

func (c *Client) DeleteBlock(ctx context.Context, windowID, tabID, blockID string) error {
	ui := NewUIContext(windowID, tabID)
	return c.Service(ctx, "object", "DeleteBlock", ui, nil, blockID)
}

func (c *Client) UpdateObjectMeta(ctx context.Context, windowID, tabID, oref string, meta map[string]any) error {
	ui := NewUIContext(windowID, tabID)
	return c.Service(ctx, "object", "UpdateObjectMeta", ui, nil, oref, meta)
}

// Snapshot is a fully resolved view of the current tab's layout and blocks.
type Snapshot struct {
	ClientID    string
	WindowID    string
	WorkspaceID string
	TabID       string
	Window      *Window
	Workspace   *Workspace
	Tab         *Tab
	Layout      *LayoutState
	Blocks      map[string]*Block
}

// LoadSnapshot resolves the current tab, layout tree and all referenced blocks.
func (c *Client) LoadSnapshot(ctx context.Context, view InitialView) (*Snapshot, error) {
	win, err := c.GetWindow(ctx, view.WindowID)
	if err != nil {
		return nil, err
	}
	ws, err := c.GetWorkspace(ctx, win.WorkspaceID)
	if err != nil {
		return nil, err
	}
	tabID := ws.ActiveTabID
	if tabID == "" {
		tabID = view.TabID
	}
	if tabID == "" {
		return nil, fmt.Errorf("no active tab")
	}
	tab, err := c.GetTab(ctx, tabID)
	if err != nil {
		return nil, err
	}
	var layout *LayoutState
	if tab.LayoutState != "" {
		layout, err = c.GetLayout(ctx, tab.LayoutState)
		if err != nil {
			return nil, err
		}
	}
	snap := &Snapshot{
		ClientID: view.ClientID, WindowID: view.WindowID, WorkspaceID: win.WorkspaceID,
		TabID: tabID, Window: win, Workspace: ws, Tab: tab, Layout: layout,
		Blocks: make(map[string]*Block),
	}
	seen := map[string]bool{}
	queue := make([]string, 0, 8)
	enqueue := func(id string) {
		id = strings.TrimSpace(id)
		if id != "" && !seen[id] {
			seen[id] = true
			queue = append(queue, id)
		}
	}
	if layout != nil && layout.RootNode != nil {
		walkLayoutBlocks(layout.RootNode, enqueue)
	}
	for _, id := range tab.BlockIDs {
		enqueue(id)
	}
	for len(queue) > 0 {
		id := queue[0]
		queue = queue[1:]
		b, err := c.GetBlock(ctx, id)
		if err != nil {
			return nil, err
		}
		snap.Blocks[id] = b
		for _, sub := range b.SubBlockIDs {
			enqueue(sub)
		}
	}
	return snap, nil
}

func walkLayoutBlocks(node *LayoutNode, add func(string)) {
	if node == nil {
		return
	}
	if node.Data != nil {
		add(node.Data.BlockID)
	}
	for _, child := range node.Children {
		walkLayoutBlocks(child, add)
	}
}

// ActiveBlockInPane resolves the active tab block inside a pane block.
func ActiveBlockInPane(pane *Block) string {
	if pane == nil || len(pane.SubBlockIDs) == 0 {
		return ""
	}
	if pane.Meta != nil {
		if active, ok := pane.Meta["pane:active"].(string); ok {
			for _, id := range pane.SubBlockIDs {
				if id == active {
					return active
				}
			}
		}
	}
	return pane.SubBlockIDs[0]
}

// BlockContains reports whether the block (or its active pane tab) matches id.
func SnapshotBlockForLeaf(snap *Snapshot, leafBlockID string) *Block {
	if snap == nil {
		return nil
	}
	b := snap.Blocks[leafBlockID]
	if b == nil {
		return nil
	}
	if view, _ := b.Meta["view"].(string); view == "pane" {
		if active := ActiveBlockInPane(b); active != "" {
			if child := snap.Blocks[active]; child != nil {
				return child
			}
		}
	}
	return b
}

// DecodeRawObject decodes a JSON object into a map, useful for unknown views.
func DecodeRawObject(data []byte) (map[string]any, error) {
	var m map[string]any
	if err := json.Unmarshal(data, &m); err != nil {
		return nil, err
	}
	return m, nil
}
