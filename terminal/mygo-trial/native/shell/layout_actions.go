// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"crypto/rand"
	"encoding/hex"
	"math"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

const defaultLayoutNodeSize = 10
const layoutMaxChildren = 5

type layoutWork struct {
	root      *wavesrv.LayoutNode
	focused   string
	magnified string
}

func newLayoutNodeID() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "node-" + hex.EncodeToString(b[:4])
	}
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	h := hex.EncodeToString(b[:])
	return h[:8] + "-" + h[8:12] + "-" + h[12:16] + "-" + h[16:20] + "-" + h[20:]
}

func newLeafNode(blockID string, size *uint) *wavesrv.LayoutNode {
	sz := float64(defaultLayoutNodeSize)
	if size != nil && *size > 0 {
		sz = float64(*size)
	}
	return &wavesrv.LayoutNode{
		ID:            newLayoutNodeID(),
		Data:          &wavesrv.LayoutData{BlockID: blockID},
		FlexDirection: "row",
		Size:          sz,
	}
}

func newGroupNode(dir string, size float64, children []*wavesrv.LayoutNode) *wavesrv.LayoutNode {
	if size <= 0 {
		size = defaultLayoutNodeSize
	}
	return &wavesrv.LayoutNode{
		ID:            newLayoutNodeID(),
		Children:      children,
		FlexDirection: dir,
		Size:          size,
	}
}

func reverseDirection(dir string) string {
	if dir == "row" {
		return "column"
	}
	return "row"
}

// applyLayoutActions mirrors the subset of frontend/layout action processing
// the backend queues for tabs (starter layout, createblock, split, delete).
func applyLayoutActions(state *wavesrv.LayoutState, actions []wavesrv.LayoutAction) {
	if state == nil {
		return
	}
	w := &layoutWork{root: state.RootNode, focused: state.FocusedNodeID, magnified: state.MagnifiedNodeID}
	for _, action := range actions {
		w.apply(action)
	}
	state.RootNode = w.root
	state.FocusedNodeID = w.focused
	state.MagnifiedNodeID = w.magnified
	state.PendingActions = nil
}

func (w *layoutWork) apply(a wavesrv.LayoutAction) {
	switch a.ActionType {
	case "clear":
		w.root = nil
		w.focused = ""
		w.magnified = ""
	case "insert":
		node := newLeafNode(a.BlockID, a.NodeSize)
		if w.root == nil {
			w.root = node
		} else {
			loc := findNextInsertLocation(w.root, layoutMaxChildren)
			if loc != nil {
				addChildAt(loc.node, loc.index, node)
			} else {
				w.root = node
			}
			if a.Magnified {
				w.magnified = node.ID
				w.focused = node.ID
			}
		}
		if a.Focused {
			w.focused = node.ID
		}
	case "insertatindex":
		if a.IndexArr == nil {
			return
		}
		node := newLeafNode(a.BlockID, a.NodeSize)
		if w.root == nil {
			w.root = node
		} else {
			loc := findInsertLocationFromIndexArr(w.root, append([]int(nil), (*a.IndexArr)...))
			if loc != nil {
				addChildAt(loc.node, loc.index+1, node)
			}
			if a.Magnified {
				w.magnified = node.ID
				w.focused = node.ID
			}
		}
		if a.Focused {
			w.focused = node.ID
		}
	case "replace":
		w.replace(a)
	case "splithorizontal":
		w.split(a, "row")
	case "splitvertical":
		w.split(a, "column")
	case "delete":
		if w.root == nil || a.BlockID == "" {
			return
		}
		target := findNodeByBlockID(w.root, a.BlockID)
		if target == nil {
			return
		}
		if w.root.ID == target.ID {
			w.root = nil
		} else {
			parent := findParentByID(w.root, target.ID)
			if parent != nil {
				removeChild(parent, target)
			}
		}
		if w.focused == target.ID {
			w.focused = ""
		}
		if w.magnified == target.ID {
			w.magnified = ""
		}
	}
}

func (w *layoutWork) replace(a wavesrv.LayoutAction) {
	if w.root == nil {
		return
	}
	target := findNodeByBlockID(w.root, a.TargetBlockID)
	if target == nil {
		return
	}
	node := newLeafNode(a.BlockID, nil)
	node.Size = target.Size
	if w.root.ID == target.ID {
		w.root = node
	} else if parent := findParentByID(w.root, target.ID); parent != nil {
		for i, child := range parent.Children {
			if child.ID == target.ID {
				parent.Children[i] = node
				break
			}
		}
	}
	if a.Focused {
		w.focused = node.ID
	}
}

func (w *layoutWork) split(a wavesrv.LayoutAction, dir string) {
	if w.root == nil {
		return
	}
	target := findNodeByBlockID(w.root, a.TargetBlockID)
	if target == nil {
		return
	}
	node := newLeafNode(a.BlockID, a.NodeSize)
	before := a.Position == "before"
	parent := findParentByID(w.root, target.ID)
	if parent != nil && parent.FlexDirection == dir {
		idx := -1
		for i, child := range parent.Children {
			if child.ID == target.ID {
				idx = i
				break
			}
		}
		if idx < 0 {
			return
		}
		insertAt := idx
		if !before {
			insertAt = idx + 1
		}
		parent.Children = append(parent.Children[:insertAt], append([]*wavesrv.LayoutNode{node}, parent.Children[insertAt:]...)...)
	} else {
		children := []*wavesrv.LayoutNode{target, node}
		if before {
			children = []*wavesrv.LayoutNode{node, target}
		}
		group := newGroupNode(dir, target.Size, children)
		if parent == nil {
			w.root = group
		} else {
			for i, child := range parent.Children {
				if child.ID == target.ID {
					parent.Children[i] = group
					break
				}
			}
		}
	}
	if a.Focused {
		w.focused = node.ID
	}
}

func addIntermediateNode(node *wavesrv.LayoutNode) {
	if node == nil {
		return
	}
	oldID := node.ID
	if node.Data != nil {
		intermediate := &wavesrv.LayoutNode{
			ID:            oldID,
			Data:          node.Data,
			FlexDirection: reverseDirection(node.FlexDirection),
			Size:          defaultLayoutNodeSize,
		}
		node.Data = nil
		node.Children = []*wavesrv.LayoutNode{intermediate}
		node.ID = newLayoutNodeID()
		return
	}
	inner := newGroupNode(node.FlexDirection, defaultLayoutNodeSize, node.Children)
	outer := newGroupNode(reverseDirection(node.FlexDirection), defaultLayoutNodeSize, []*wavesrv.LayoutNode{inner})
	outer.ID = oldID
	node.Children = []*wavesrv.LayoutNode{outer}
	node.ID = newLayoutNodeID()
}

func addChildAt(node *wavesrv.LayoutNode, idx int, children ...*wavesrv.LayoutNode) {
	if node == nil || len(children) == 0 {
		return
	}
	if len(node.Children) == 0 {
		addIntermediateNode(node)
	}
	toAdd := make([]*wavesrv.LayoutNode, 0, len(children))
	for _, child := range children {
		if child == nil {
			continue
		}
		if child.FlexDirection != node.FlexDirection {
			toAdd = append(toAdd, child)
		} else if len(child.Children) > 0 {
			toAdd = append(toAdd, child.Children...)
		} else {
			child.FlexDirection = reverseDirection(node.FlexDirection)
			toAdd = append(toAdd, child)
		}
	}
	if len(toAdd) == 0 {
		return
	}
	if idx >= len(node.Children) || idx < 0 {
		node.Children = append(node.Children, toAdd...)
		return
	}
	next := make([]*wavesrv.LayoutNode, 0, len(node.Children)+len(toAdd))
	next = append(next, node.Children[:idx]...)
	next = append(next, toAdd...)
	next = append(next, node.Children[idx:]...)
	node.Children = next
}

type insertLocation struct {
	node  *wavesrv.LayoutNode
	index int
	depth int
}

func findNextInsertLocation(node *wavesrv.LayoutNode, maxChildren int) *insertLocation {
	return findNextInsertLocationHelper(node, maxChildren, 1)
}

func findNextInsertLocationHelper(node *wavesrv.LayoutNode, maxChildren, depth int) *insertLocation {
	if node == nil {
		return nil
	}
	if len(node.Children) == 0 {
		return &insertLocation{node: node, index: 1, depth: depth}
	}
	var locs []*insertLocation
	if len(node.Children) < maxChildren {
		locs = append(locs, &insertLocation{node: node, index: len(node.Children), depth: depth})
	}
	for i := len(node.Children) - 1; i >= 0; i-- {
		if loc := findNextInsertLocationHelper(node.Children[i], maxChildren, depth+1); loc != nil {
			locs = append(locs, loc)
		}
	}
	if len(locs) == 0 {
		return nil
	}
	best := locs[0]
	bestScore := math.Pow(float64(best.depth), float64(best.index+maxChildren))
	for _, loc := range locs[1:] {
		score := math.Pow(float64(loc.depth), float64(loc.index+maxChildren))
		if score < bestScore {
			best, bestScore = loc, score
		}
	}
	return best
}

func findInsertLocationFromIndexArr(node *wavesrv.LayoutNode, indexArr []int) *insertLocation {
	if node == nil || len(indexArr) == 0 {
		return nil
	}
	childrenLen := len(node.Children)
	if childrenLen == 0 {
		childrenLen = 1
	}
	lastIdx := childrenLen - 1
	idx := indexArr[0]
	if idx < 0 {
		if -idx > childrenLen {
			idx = childrenLen
		}
		idx = childrenLen - -idx
	} else if idx > lastIdx {
		idx = lastIdx
	}
	if len(indexArr) == 1 || len(node.Children) == 0 {
		return &insertLocation{node: node, index: idx}
	}
	if idx < 0 || idx >= len(node.Children) {
		return &insertLocation{node: node, index: idx}
	}
	return findInsertLocationFromIndexArr(node.Children[idx], indexArr[1:])
}

func findNodeByBlockID(node *wavesrv.LayoutNode, blockID string) *wavesrv.LayoutNode {
	if node == nil {
		return nil
	}
	if node.Data != nil && node.Data.BlockID == blockID {
		return node
	}
	for _, child := range node.Children {
		if found := findNodeByBlockID(child, blockID); found != nil {
			return found
		}
	}
	return nil
}

func findLayoutNodeByID(node *wavesrv.LayoutNode, id string) *wavesrv.LayoutNode {
	if node == nil || id == "" {
		return nil
	}
	if node.ID == id {
		return node
	}
	for _, child := range node.Children {
		if found := findLayoutNodeByID(child, id); found != nil {
			return found
		}
	}
	return nil
}

func findParentByID(node *wavesrv.LayoutNode, id string) *wavesrv.LayoutNode {
	if node == nil || id == "" {
		return nil
	}
	for _, child := range node.Children {
		if child == nil {
			continue
		}
		if child.ID == id {
			return node
		}
		if parent := findParentByID(child, id); parent != nil {
			return parent
		}
	}
	return nil
}

func removeChild(parent *wavesrv.LayoutNode, child *wavesrv.LayoutNode) {
	if parent == nil || child == nil {
		return
	}
	for i, c := range parent.Children {
		if c == child || (c != nil && c.ID == child.ID) {
			parent.Children = append(parent.Children[:i], parent.Children[i+1:]...)
			return
		}
	}
}
