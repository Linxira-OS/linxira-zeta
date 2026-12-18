// SPDX-License-Identifier: Apache-2.0

package main

import (
	"context"
	"slices"
	"testing"
	"time"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

func TestBackendTabOrderRPC(t *testing.T) {
	dist, bin, profile := testBackendPaths(t)
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	b, err := startBackend(ctx, bin, dist, profile)
	if err != nil {
		t.Fatal(err)
	}
	defer b.close()
	view, err := b.initialView(ctx)
	if err != nil {
		t.Fatal(err)
	}
	c := wavesrv.NewClient(b.web, b.ws, b.key)
	rpc, err := c.Dial(ctx, "tab:"+view.TabID)
	if err != nil {
		t.Fatal(err)
	}
	defer rpc.Close()
	initial, err := c.InitialView(ctx)
	if err != nil {
		t.Fatal(err)
	}
	ws, err := c.GetWorkspace(ctx, initial.WorkspaceID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := c.CreateTab(ctx, ws.OID, "Reorder", true); err != nil {
		t.Fatal(err)
	}
	ws, err = c.GetWorkspace(ctx, ws.OID)
	if err != nil {
		t.Fatal(err)
	}
	if len(ws.TabIDs) < 2 {
		t.Fatalf("tabs = %v, want at least 2", ws.TabIDs)
	}
	want := append([]string(nil), ws.TabIDs...)
	slices.Reverse(want)
	if err := rpc.UpdateWorkspaceTabIDs(ctx, ws.OID, want); err != nil {
		t.Fatalf("updateworkspacetabids: %v", err)
	}
	ws, err = c.GetWorkspace(ctx, ws.OID)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(ws.TabIDs, want) {
		t.Fatalf("tab ids = %v, want %v", ws.TabIDs, want)
	}
}
