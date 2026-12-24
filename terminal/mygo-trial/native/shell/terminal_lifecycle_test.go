// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"net/http"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

// snapWithoutBlock returns a snapshot of the same tab where blockID is gone,
// as after a pane tab close or a block delete.
func snapWithoutBlock(snap *wavesrv.Snapshot, blockID string) *wavesrv.Snapshot {
	next := *snap
	next.Blocks = make(map[string]*wavesrv.Block, len(snap.Blocks))
	for id, block := range snap.Blocks {
		if id != blockID {
			next.Blocks[id] = block
		}
	}
	next.Tab = &wavesrv.Tab{OID: snap.TabID, Name: "Work"}
	for id := range next.Blocks {
		next.Tab.BlockIDs = append(next.Tab.BlockIDs, id)
	}
	next.Layout = &wavesrv.LayoutState{RootNode: &wavesrv.LayoutNode{
		ID: "root", FlexDirection: "row", Size: 10,
		Children: []*wavesrv.LayoutNode{{ID: "leaf", FlexDirection: "row", Size: 10}},
	}}
	for id := range next.Blocks {
		next.Layout.RootNode.Children[0].Data = &wavesrv.LayoutData{BlockID: id}
		break
	}
	return &next
}

// TestTerminalBlockRemovalStopsStream pins the transport leak: a block that
// leaves the workspace must stop polling its `/wave/file` stream and release
// its connection, instead of leaving the poll goroutine running for the rest
// of the app's life.
func TestTerminalBlockRemovalStopsStream(t *testing.T) {
	var requests atomic.Int64
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		return nil, nil
	})
	fake.setFileHandler(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		w.WriteHeader(http.StatusNoContent)
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	seedTermConfigForTest(app, rpc, map[string]any{}, map[string]map[string]any{})

	snap := testSnapshot("term", map[string]any{"title": "Terminal", "view": "term", "controller": "shell"})
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 900, 600)
	defer tt.Close()
	tt.Frame()
	if app.termBlocks["block-1"] == nil {
		t.Skip("native VT library unavailable")
	}
	waitForShellTestUI(t, tt, "terminal stream polling", func() bool {
		return requests.Load() >= 3
	})

	app.Snapshot.Set(snapWithoutBlock(snap, "block-1"))
	waitForShellTestUI(t, tt, "removed terminal transport release", func() bool {
		return app.termBlocks["block-1"] == nil && app.tspHosts["block-1"] == nil
	})

	// Let any request already in flight settle, then verify the stream is
	// closed: no new /wave/file request may arrive.
	time.Sleep(60 * time.Millisecond)
	settled := requests.Load()
	time.Sleep(150 * time.Millisecond)
	if got := requests.Load(); got != settled {
		t.Fatalf("removed terminal kept polling: %d requests before the drain, %d after", settled, got)
	}
}

// TestTerminalRestartResetsTransport pins the restart contract: destroying and
// resyncing the block controller must also drop the native transport, so the
// next attachment opens a new stream at offset 0 with a fresh TSP host instead
// of replaying the previous session's offset and surfaces.
func TestTerminalRestartResetsTransport(t *testing.T) {
	var mu sync.Mutex
	var offsets []string
	served := false
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		return nil, nil
	})
	fake.setFileHandler(func(w http.ResponseWriter, r *http.Request) {
		offset := r.URL.Query().Get("offset")
		mu.Lock()
		offsets = append(offsets, offset)
		first := !served && (offset == "" || offset == "0")
		if first {
			served = true
		}
		mu.Unlock()
		if first {
			w.Header().Set("Content-Length", "5")
			_, _ = w.Write([]byte("prior"))
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	seedTermConfigForTest(app, rpc, map[string]any{}, map[string]map[string]any{})

	snap := testSnapshot("term", map[string]any{"title": "Terminal", "view": "term", "controller": "shell"})
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 900, 600)
	defer tt.Close()
	tt.Frame()
	tb := app.termBlocks["block-1"]
	if tb == nil {
		t.Skip("native VT library unavailable")
	}
	oldConn := tb.Conn()
	oldHost := app.tspHosts["block-1"]
	if oldHost == nil {
		t.Fatal("terminal host was not created")
	}
	waitForShellTestUI(t, tt, "prior session output", func() bool {
		return oldConn.Offset() == int64(len("prior"))
	})
	acceptTSP(t, oldHost, "q", map[string]any{"q": "hello", "v": []int{1}, "app": "fixture"})
	acceptTSP(t, oldHost, "o", map[string]any{"id": "prior", "mode": "screen", "title": "Prior"})
	if surfaces := oldHost.Snapshot().Surfaces; len(surfaces) != 1 {
		t.Fatalf("prior session surfaces = %d, want 1", len(surfaces))
	}

	mu.Lock()
	from := len(offsets)
	mu.Unlock()
	resyncBefore := len(fake.callsOf("controllerresync"))
	app.restartTerminalBlock("block-1")
	waitForShellTest(t, "controller restart", func() bool {
		return len(fake.callsOf("controllerdestroy")) > 0 &&
			len(fake.callsOf("controllerresync")) > resyncBefore
	})
	waitForShellTestUI(t, tt, "terminal transport reset", func() bool {
		current := app.termBlocks["block-1"]
		return current != nil && current.Conn() != oldConn
	})
	tb = app.termBlocks["block-1"]
	if tb.Conn().Offset() != 0 {
		t.Fatalf("restarted terminal offset = %d, want 0", tb.Conn().Offset())
	}
	host := app.tspHosts["block-1"]
	if host == nil || host == oldHost {
		t.Fatalf("restarted terminal host = %p, want a fresh host (old %p)", host, oldHost)
	}
	if surfaces := host.Snapshot().Surfaces; len(surfaces) != 0 {
		t.Fatalf("restarted terminal kept %d surface(s) from the prior session", len(surfaces))
	}
	waitForShellTestUI(t, tt, "fresh stream at offset 0", func() bool {
		mu.Lock()
		defer mu.Unlock()
		for _, offset := range offsets[from:] {
			if offset == "" || offset == "0" {
				return true
			}
		}
		return false
	})
}

// TestTermSizeConcurrentUse pins the termSizes map contract: the UI thread
// records sizes while the TSP host's Cols callback and async actions read them,
// so the map must never be accessed unlocked. Run under -race.
func TestTermSizeConcurrentUse(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	var wg sync.WaitGroup
	for i := range 6 {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			for range 200 {
				app.rememberTermSize("block-1", 80+i, 24+i)
			}
		}(i)
		wg.Add(1)
		go func() {
			defer wg.Done()
			for range 200 {
				cols, rows := app.termSize("block-1")
				if cols <= 0 || rows <= 0 {
					t.Errorf("termSize returned %dx%d", cols, rows)
					return
				}
			}
		}()
	}
	wg.Wait()
}
