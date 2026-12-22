// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"errors"
	"math"
	"os"
	"strings"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

const (
	paneDirectionLeft  = "left"
	paneDirectionRight = "right"
	paneDirectionUp    = "up"
	paneDirectionDown  = "down"
)

func leafNodes(root *wavesrv.LayoutNode) []*wavesrv.LayoutNode {
	var out []*wavesrv.LayoutNode
	var walk func(*wavesrv.LayoutNode)
	walk = func(node *wavesrv.LayoutNode) {
		if node == nil {
			return
		}
		if len(node.Children) == 0 {
			out = append(out, node)
			return
		}
		for _, child := range node.Children {
			walk(child)
		}
	}
	walk(root)
	return out
}

func focusedLeafNode(snap *wavesrv.Snapshot, preferred string) *wavesrv.LayoutNode {
	if snap == nil || snap.Layout == nil || snap.Layout.RootNode == nil {
		return nil
	}
	for _, id := range []string{preferred, snap.Layout.FocusedNodeID} {
		if id == "" {
			continue
		}
		if node := findLayoutNodeByID(snap.Layout.RootNode, id); node != nil && len(node.Children) == 0 {
			return node
		}
	}
	leaves := leafNodes(snap.Layout.RootNode)
	if len(leaves) == 0 {
		return nil
	}
	return leaves[0]
}

func leafBlockID(node *wavesrv.LayoutNode) string {
	if node == nil || node.Data == nil {
		return ""
	}
	return node.Data.BlockID
}

func activeBlockIDForLeaf(snap *wavesrv.Snapshot, node *wavesrv.LayoutNode) string {
	id := leafBlockID(node)
	if snap == nil || id == "" {
		return id
	}
	block := snap.Blocks[id]
	if block != nil {
		if view, _ := block.Meta["view"].(string); view == "pane" {
			if active := wavesrv.ActiveBlockInPane(block); active != "" {
				return active
			}
		}
	}
	return id
}

func focusedActiveBlockID(snap *wavesrv.Snapshot, preferred string) string {
	return activeBlockIDForLeaf(snap, focusedLeafNode(snap, preferred))
}

func newTermBlockMeta(snap *wavesrv.Snapshot, preferred string) map[string]any {
	meta := map[string]any{"view": "term", "controller": "shell"}
	if snap == nil {
		return meta
	}
	id := focusedActiveBlockID(snap, preferred)
	block := snap.Blocks[id]
	if block == nil {
		return meta
	}
	if view, _ := block.Meta["view"].(string); view != "term" {
		return meta
	}
	if cwd, ok := block.Meta["cmd:cwd"].(string); ok && strings.TrimSpace(cwd) != "" {
		meta["cmd:cwd"] = cwd
	}
	if conn, ok := block.Meta["connection"].(string); ok && strings.TrimSpace(conn) != "" {
		meta["connection"] = conn
	}
	return meta
}

func (a *App) defaultPreviewPath() string {
	if wd := strings.TrimSpace(a.WorkingDir()); wd != "" {
		return wd
	}
	if wd, err := os.Getwd(); err == nil && strings.TrimSpace(wd) != "" {
		return wd
	}
	return ""
}

func (a *App) blockMetaForView(snap *wavesrv.Snapshot, preferred, view string) map[string]any {
	switch strings.ToLower(strings.TrimSpace(view)) {
	case "", "term", "terminal":
		return newTermBlockMeta(snap, preferred)
	case "web", "browser":
		meta := map[string]any{"view": "web"}
		if home := a.browserHomepage(); home != "" {
			meta["url"] = home
		}
		return meta
	case "preview":
		meta := map[string]any{"view": "preview"}
		if path := a.defaultPreviewPath(); path != "" {
			meta["file"] = path
		}
		return meta
	case "waveconfig", "settings":
		return map[string]any{"view": "waveconfig"}
	case "sysinfo", "cpuplot", "performance":
		return map[string]any{"view": "sysinfo"}
	case "processviewer", "processes":
		return map[string]any{"view": "processviewer"}
	case "help":
		return map[string]any{"view": "help"}
	case "tips":
		return map[string]any{"view": "tips"}
	case NotesViewID:
		return NotesBlockMeta()
	case NotebookViewID:
		return NotebookBlockMeta()
	case KanbanView:
		return a.NewKanbanBlockMeta()
	case CanvasView:
		return a.NewCanvasBlockMeta()
	case DatabaseViewName:
		return DatabaseMeta("", "")
	default:
		return newTermBlockMeta(snap, preferred)
	}
}

func (a *App) newDefaultBlockMeta(snap *wavesrv.Snapshot, preferred string) map[string]any {
	return a.blockMetaForView(snap, preferred, a.defaultNewBlockView())
}

// filesFollowCwdMeta builds the directory preview opened by the right-rail
// Files entry: rooted at workspaceDir() and tagged so the cwd integration can
// keep its file meta following the focused workspace directory.
func (a *App) filesFollowCwdMeta() map[string]any {
	meta := map[string]any{"view": "preview", "files:followcwd": true}
	root := strings.TrimSpace(a.workspaceDir())
	if root == "" {
		root = strings.TrimSpace(a.defaultPreviewPath())
	}
	if root != "" {
		meta["file"] = root
	}
	return meta
}

// openFilesPreview opens the follow-cwd directory preview in the active tab.
func (a *App) openFilesPreview() {
	snap := a.currentSnapshot()
	if snap == nil || snap.TabID == "" {
		return
	}
	a.createBlockWithTarget("", "", a.filesFollowCwdMeta())
}

func (a *App) createBlock() {
	snap := a.currentSnapshot()
	a.createBlockWithTarget("", "", a.newDefaultBlockMeta(snap, a.focusedNode.Peek()))
}

func (a *App) createBlockOfView(view string) {
	snap := a.currentSnapshot()
	if snap == nil {
		return
	}
	a.createBlockWithTarget("", "", a.blockMetaForView(snap, a.focusedNode.Peek(), view))
}

func (a *App) splitFocusedBlock(targetAction string) {
	switch targetAction {
	case "splitright", "splitdown", "splitleft", "splitup":
	default:
		return
	}
	snap := a.currentSnapshot()
	leaf := focusedLeafNode(snap, a.focusedNode.Peek())
	targetBlockID := leafBlockID(leaf)
	if snap == nil || snap.TabID == "" || targetBlockID == "" {
		return
	}
	a.createBlockWithTarget(targetBlockID, targetAction, a.newDefaultBlockMeta(snap, a.focusedNode.Peek()))
}

func (a *App) createBlockWithTarget(targetBlockID, targetAction string, meta map[string]any) {
	snap := a.currentSnapshot()
	if snap == nil || snap.TabID == "" {
		return
	}
	a.runAsync(func(ctx context.Context) error {
		rpc := a.rpcClient()
		if rpc == nil {
			return errors.New("wavesrv connection is not ready")
		}
		_, err := rpc.CreateBlock(ctx, snap.TabID, map[string]any{"meta": meta}, targetBlockID, targetAction)
		return err
	})
}

func (a *App) deleteBlockByID(blockID string) {
	if blockID == "" {
		return
	}
	a.runAsync(func(ctx context.Context) error {
		rpc := a.rpcClient()
		if rpc == nil {
			return errors.New("wavesrv connection is not ready")
		}
		return rpc.DeleteBlock(ctx, blockID)
	})
}

// closeBlockByID closes one page/tile whether it is a leaf or the active child
// of a pane. The standardized tile close buttons use it so they do not depend
// on which pane happened to hold focus.
func (a *App) closeBlockByID(blockID string) {
	snap := a.currentSnapshot()
	if snap == nil || blockID == "" {
		return
	}
	if block := snap.Blocks[blockID]; block != nil {
		if view, _ := block.Meta["view"].(string); view == "pane" {
			a.deleteBlockByID(blockID)
			return
		}
	}
	for _, block := range snap.Blocks {
		if block == nil {
			continue
		}
		view, _ := block.Meta["view"].(string)
		if view != "pane" {
			continue
		}
		for _, childID := range block.SubBlockIDs {
			if childID == blockID {
				a.closePaneChild(block.OID, blockID)
				return
			}
		}
	}
	a.deleteBlockByID(blockID)
}

func (a *App) closeFocusedBlock() {
	snap := a.currentSnapshot()
	leaf := focusedLeafNode(snap, a.focusedNode.Peek())
	blockID := leafBlockID(leaf)
	if snap == nil || blockID == "" {
		return
	}
	block := snap.Blocks[blockID]
	if block != nil {
		if view, _ := block.Meta["view"].(string); view == "pane" {
			if len(block.SubBlockIDs) > 1 {
				if active := wavesrv.ActiveBlockInPane(block); active != "" {
					a.closePaneChild(blockID, active)
					return
				}
			}
			a.deleteBlockByID(blockID)
			return
		}
	}
	a.deleteBlockByID(blockID)
}

func siblingAfterRemoval(pane *wavesrv.Block, childID string) string {
	if pane == nil || len(pane.SubBlockIDs) <= 1 {
		return ""
	}
	index := -1
	for i, id := range pane.SubBlockIDs {
		if id == childID {
			index = i
			break
		}
	}
	if index < 0 {
		return ""
	}
	if index+1 < len(pane.SubBlockIDs) {
		return pane.SubBlockIDs[index+1]
	}
	if index > 0 {
		return pane.SubBlockIDs[index-1]
	}
	return ""
}

func (a *App) closePaneChild(paneID, childID string) {
	snap := a.currentSnapshot()
	if snap == nil || paneID == "" || childID == "" {
		return
	}
	pane := snap.Blocks[paneID]
	if pane == nil {
		return
	}
	if len(pane.SubBlockIDs) <= 1 {
		a.deleteBlockByID(paneID)
		return
	}
	active := wavesrv.ActiveBlockInPane(pane)
	next := siblingAfterRemoval(pane, childID)
	a.runAsync(func(ctx context.Context) error {
		rpc := a.rpcClient()
		if rpc == nil {
			return errors.New("wavesrv connection is not ready")
		}
		if active == childID && next != "" {
			if err := rpc.SetMeta(ctx, "block:"+paneID, map[string]any{"pane:active": next}); err != nil {
				return err
			}
		}
		return rpc.DeleteSubBlock(ctx, childID)
	})
}

func (a *App) addPaneBlock(paneID string) {
	snap := a.currentSnapshot()
	if snap == nil || paneID == "" {
		return
	}
	meta := newTermBlockMeta(snap, a.focusedNode.Peek())
	leafID := ""
	if snap.Layout != nil {
		leafID = findPaneLeafID(snap.Layout.RootNode, paneID)
	}
	a.runAsync(func(ctx context.Context) error {
		rpc := a.rpcClient()
		if rpc == nil {
			return errors.New("wavesrv connection is not ready")
		}
		childID, err := rpc.CreateSubBlock(ctx, paneID, &wavesrv.BlockDef{Meta: meta})
		if err != nil {
			return err
		}
		if leafID != "" {
			a.post(func() { a.focusPane(leafID) })
		}
		if childID == "" {
			return nil
		}
		return rpc.SetMeta(ctx, "block:"+paneID, map[string]any{"pane:active": childID})
	})
}

func findPaneLeafID(root *wavesrv.LayoutNode, paneID string) string {
	if root == nil || paneID == "" {
		return ""
	}
	if node := findNodeByBlockID(root, paneID); node != nil {
		return node.ID
	}
	return ""
}

func (a *App) magnifyToggle() {
	snap := a.currentSnapshot()
	if snap == nil || snap.Layout == nil || snap.Layout.RootNode == nil {
		return
	}
	leaf := focusedLeafNode(snap, a.focusedNode.Peek())
	if leaf == nil || leaf.ID == "" {
		return
	}
	nextLayout := *snap.Layout
	if nextLayout.MagnifiedNodeID == leaf.ID {
		nextLayout.MagnifiedNodeID = ""
	} else {
		nextLayout.MagnifiedNodeID = leaf.ID
		nextLayout.FocusedNodeID = leaf.ID
	}
	next := *snap
	next.Layout = &nextLayout
	a.Snapshot.Set(&next)
	if nextLayout.MagnifiedNodeID != "" {
		a.focusPane(leaf.ID)
	}
	a.scheduleLayoutPersist(&next)
}

type paneRect struct {
	x float64
	y float64
	w float64
	h float64
}

func collectLeafRects(node *wavesrv.LayoutNode, rect paneRect, out map[string]paneRect) {
	if node == nil {
		return
	}
	if len(node.Children) == 0 {
		if node.ID != "" {
			out[node.ID] = rect
		}
		return
	}
	total := 0.0
	for _, child := range node.Children {
		total += layoutWeight(child)
	}
	if total <= 0 {
		total = float64(len(node.Children))
	}
	vertical := node.FlexDirection == "column" || node.FlexDirection == "vertical"
	offset := 0.0
	for _, child := range node.Children {
		fraction := layoutWeight(child) / total
		if fraction <= 0 {
			continue
		}
		next := rect
		if vertical {
			next.y += rect.h * offset
			next.h = rect.h * fraction
		} else {
			next.x += rect.w * offset
			next.w = rect.w * fraction
		}
		collectLeafRects(child, next, out)
		offset += fraction
	}
}

func paneNeighbor(root *wavesrv.LayoutNode, currentID, direction string) string {
	if root == nil || currentID == "" {
		return ""
	}
	rects := make(map[string]paneRect)
	collectLeafRects(root, paneRect{x: 0, y: 0, w: 1000, h: 1000}, rects)
	current, ok := rects[currentID]
	if !ok {
		return ""
	}
	currentX := current.x + current.w/2
	currentY := current.y + current.h/2
	bestID := ""
	bestScore := math.Inf(1)
	for _, leaf := range leafNodes(root) {
		if leaf.ID == "" || leaf.ID == currentID {
			continue
		}
		rect, ok := rects[leaf.ID]
		if !ok {
			continue
		}
		centerX := rect.x + rect.w/2
		centerY := rect.y + rect.h/2
		dx := centerX - currentX
		dy := centerY - currentY
		var primary, cross float64
		var overlap float64
		switch direction {
		case paneDirectionLeft:
			if dx >= -0.5 {
				continue
			}
			primary, cross = -dx, dy
			overlap = math.Min(current.y+current.h, rect.y+rect.h) - math.Max(current.y, rect.y)
		case paneDirectionRight:
			if dx <= 0.5 {
				continue
			}
			primary, cross = dx, dy
			overlap = math.Min(current.y+current.h, rect.y+rect.h) - math.Max(current.y, rect.y)
		case paneDirectionUp:
			if dy >= -0.5 {
				continue
			}
			primary, cross = -dy, dx
			overlap = math.Min(current.x+current.w, rect.x+rect.w) - math.Max(current.x, rect.x)
		case paneDirectionDown:
			if dy <= 0.5 {
				continue
			}
			primary, cross = dy, dx
			overlap = math.Min(current.x+current.w, rect.x+rect.w) - math.Max(current.x, rect.x)
		default:
			return ""
		}
		penalty := 0.0
		if overlap <= 0 {
			penalty = 10000
		}
		score := primary + math.Abs(cross)*0.25 + penalty
		if score < bestScore {
			bestScore = score
			bestID = leaf.ID
		}
	}
	return bestID
}

func (a *App) focusDirection(direction string) {
	snap := a.currentSnapshot()
	leaf := focusedLeafNode(snap, a.focusedNode.Peek())
	if snap == nil || snap.Layout == nil || leaf == nil {
		return
	}
	if neighbor := paneNeighbor(snap.Layout.RootNode, leaf.ID, direction); neighbor != "" {
		a.focusPane(neighbor)
	}
}

func (a *App) focusLeafIndex(index int) {
	snap := a.currentSnapshot()
	if snap == nil || snap.Layout == nil {
		return
	}
	leaves := leafNodes(snap.Layout.RootNode)
	if index < 0 || index >= len(leaves) || leaves[index].ID == "" {
		return
	}
	a.focusPane(leaves[index].ID)
}
