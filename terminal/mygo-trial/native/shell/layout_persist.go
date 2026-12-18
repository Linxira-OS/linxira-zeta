// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"fmt"
	"time"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

// shouldBootstrapStarter matches the native shell's first-launch path: the
// React onboarding calls client.AgreeTos to apply the starter layout. The
// native shell auto-bootstraps only when the first tab is still empty and the
// client has not agreed before, so a user who intentionally closed all panes
// does not get the starter layout resurrected.
func shouldBootstrapStarter(view wavesrv.InitialView, snap *wavesrv.Snapshot) bool {
	if view.TosAgreed != 0 || snap == nil || snap.Tab == nil {
		return false
	}
	if len(snap.Tab.BlockIDs) > 0 {
		return false
	}
	if snap.Layout == nil {
		return true
	}
	return snap.Layout.RootNode == nil && len(snap.Layout.PendingActions) == 0
}

func layoutObject(snap *wavesrv.Snapshot, root *wavesrv.LayoutNode) map[string]any {
	obj := map[string]any{
		"otype":                 "layout",
		"oid":                   snap.Layout.OID,
		"version":               snap.Layout.Version,
		"rootnode":              root,
		"focusednodeid":         snap.Layout.FocusedNodeID,
		"magnifiednodeid":       snap.Layout.MagnifiedNodeID,
		"pendingbackendactions": nil,
	}
	if snap.Layout.Meta != nil {
		obj["meta"] = snap.Layout.Meta
	}
	return obj
}

func cloneLayoutNode(node *wavesrv.LayoutNode) *wavesrv.LayoutNode {
	if node == nil {
		return nil
	}
	out := &wavesrv.LayoutNode{
		ID:            node.ID,
		FlexDirection: node.FlexDirection,
		Size:          node.Size,
	}
	if node.Data != nil {
		data := *node.Data
		out.Data = &data
	}
	if len(node.Children) > 0 {
		out.Children = make([]*wavesrv.LayoutNode, len(node.Children))
		for i, child := range node.Children {
			out.Children[i] = cloneLayoutNode(child)
		}
	}
	return out
}

func (a *App) persistLayout(ctx context.Context, snap *wavesrv.Snapshot) error {
	if snap == nil || snap.Layout == nil || snap.Layout.OID == "" {
		return fmt.Errorf("layout state has no oid")
	}
	obj := layoutObject(snap, cloneLayoutNode(snap.Layout.RootNode))
	uiCtx := wavesrv.NewUIContext(snap.WindowID, snap.TabID)
	return a.Client.Service(ctx, "object", "UpdateObject", uiCtx, nil, obj, false)
}

func (a *App) scheduleLayoutPersist(snap *wavesrv.Snapshot) {
	if a.Client == nil || snap == nil || snap.Layout == nil || snap.Layout.OID == "" {
		return
	}
	obj := layoutObject(snap, cloneLayoutNode(snap.Layout.RootNode))
	uiCtx := wavesrv.NewUIContext(snap.WindowID, snap.TabID)
	a.mu.Lock()
	if a.closed {
		a.mu.Unlock()
		return
	}
	a.layoutPersistSeq++
	seq := a.layoutPersistSeq
	if a.layoutPersistTimer != nil {
		a.layoutPersistTimer.Stop()
	}
	a.layoutPersistTimer = time.AfterFunc(250*time.Millisecond, func() {
		a.mu.Lock()
		stale := a.closed || seq != a.layoutPersistSeq
		a.mu.Unlock()
		if stale {
			return
		}
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = a.Client.Service(ctx, "object", "UpdateObject", uiCtx, nil, obj, false)
	})
	a.mu.Unlock()
}
