// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"math"
	"strconv"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

func layoutWeight(node *wavesrv.LayoutNode) float64 {
	if node == nil || node.Size <= 0 {
		return defaultLayoutNodeSize
	}
	return node.Size
}

// splitPercentFor returns the percentage of child idx against the remaining
// siblings, matching the nested SplitPercent tree built for a layout node.
func splitPercentFor(node *wavesrv.LayoutNode, idx int) float32 {
	if node == nil || idx < 0 || idx >= len(node.Children)-1 {
		return 50
	}
	total := 0.0
	for i := idx; i < len(node.Children); i++ {
		total += layoutWeight(node.Children[i])
	}
	if total <= 0 {
		return 50
	}
	pct := layoutWeight(node.Children[idx]) / total * 100
	if pct < 1 {
		pct = 1
	} else if pct > 99 {
		pct = 99
	}
	return float32(pct)
}

func (a *App) paneFocused(snap *wavesrv.Snapshot, nodeID string) bool {
	local := a.focusedNode.Get()
	if snap != nil && snap.Layout != nil {
		if local != "" && findLayoutNodeByID(snap.Layout.RootNode, local) != nil {
			return local == nodeID
		}
		return snap.Layout.FocusedNodeID == nodeID
	}
	return false
}

func (a *App) focusPane(nodeID string) {
	if nodeID == "" || a.focusedNode.Peek() == nodeID {
		return
	}
	a.focusedNode.Set(nodeID)
}

func splitResetPercent(node *wavesrv.LayoutNode, idx int) float32 {
	if node == nil || idx < 0 || idx >= len(node.Children)-1 {
		return 50
	}
	return 100 / float32(len(node.Children)-idx)
}

func splitSignalKey(node *wavesrv.LayoutNode, idx int) string {
	if node == nil || idx < 0 || idx >= len(node.Children) {
		return ""
	}
	return node.ID + "|" + strconv.Itoa(idx) + "|" + node.Children[idx].ID
}

func (a *App) splitSignal(node *wavesrv.LayoutNode, idx int) *ui.Signal[float32] {
	key := splitSignalKey(node, idx)
	if key == "" {
		return ui.NewSignal(float32(50))
	}
	if sig := a.splitSignals[key]; sig != nil {
		return sig
	}
	sig := ui.NewSignal(splitPercentFor(node, idx))
	a.splitSignals[key] = sig
	return sig
}

// applySplitPercent applies a divider drag to the persisted layout weights.
// Outer boundaries rescale the remaining siblings proportionally so nested
// split ratios remain stable.
func (a *App) applySplitPercent(snap *wavesrv.Snapshot, nodeID string, idx int, pct float32) {
	if snap == nil || snap.Layout == nil || snap.Layout.RootNode == nil || pct <= 0 || pct >= 100 {
		return
	}
	node := findLayoutNodeByID(snap.Layout.RootNode, nodeID)
	if node == nil || idx < 0 || idx+1 >= len(node.Children) {
		return
	}
	current := splitPercentFor(node, idx)
	if math.Abs(float64(pct-current)) < 0.05 {
		return
	}
	weights := make([]float64, len(node.Children))
	total := 0.0
	for i := idx; i < len(node.Children); i++ {
		weights[i] = layoutWeight(node.Children[i])
		total += weights[i]
	}
	if total <= 0 {
		return
	}
	first := total * float64(pct) / 100
	if first <= 0 {
		first = 0.1
	}
	rest := total - first
	restOld := total - weights[idx]
	node.Children[idx].Size = first
	if restOld <= 0 {
		share := rest / float64(len(node.Children)-idx-1)
		for i := idx + 1; i < len(node.Children); i++ {
			node.Children[i].Size = share
		}
	} else {
		scale := rest / restOld
		for i := idx + 1; i < len(node.Children); i++ {
			node.Children[i].Size = weights[i] * scale
		}
	}
	a.scheduleLayoutPersist(snap)
}
