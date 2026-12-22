// SPDX-License-Identifier: Apache-2.0

// This VT-backed test lives in a file ordered after the tests that force
// MYGO_GHOSTTY_VT to a missing library path: once the pinned MyGo plugin
// loads its native library, later tests in the same package process reuse it.

package shell

import (
	"strings"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"
)

func TestTerminalShiftEnterAndCopyOnSelectWiring(t *testing.T) {
	srv, fake := newTermRPCFake(t)
	fake.setFullConfig(map[string]any{
		"settings": map[string]any{"term:copyonselect": true},
	})
	app := newShellTestApp(t, srv.URL)
	rpc := dialTermRPC(t, srv.URL)
	defer rpc.Close()
	app.mu.Lock()
	app.rpc = rpc
	app.mu.Unlock()

	snap := testSnapshot("term", map[string]any{"title": "Terminal", "view": "term", "controller": "shell"})
	block := snap.Blocks["block-1"]
	tb, _, _, err := app.ensureTerminal(snap, block)
	if err != nil {
		lower := strings.ToLower(err.Error())
		if strings.Contains(lower, "ghostty") || strings.Contains(lower, "natives") || strings.Contains(lower, "not supported") {
			t.Skipf("native VT library unavailable: %v", err)
		}
		t.Fatalf("ensureTerminal: %v", err)
	}
	if opts := tb.Options(); !opts.CopyOnSelect || len(opts.Keybinds) == 0 || opts.OnKey == nil {
		t.Fatalf("terminal options did not receive keyboard/copy-on-select config: %+v", opts)
	}
	before := 0
	if !app.handleTerminalKey(block, tb, ui.Shift, ui.KeyEnter) {
		t.Fatal("Shift+Enter was not consumed with default term:shiftenternewline")
	}
	waitForTermRPC(t, "Shift+Enter newline input", func() bool {
		return fake.has("input:block-1=\n")
	})
	block.Meta["term:shiftenternewline"] = false
	if app.handleTerminalKey(block, tb, ui.Shift, ui.KeyEnter) {
		t.Fatal("Shift+Enter was consumed despite term:shiftenternewline=false")
	}
	time.Sleep(20 * time.Millisecond)
	fake.mu.Lock()
	after := 0
	for _, event := range fake.events {
		if strings.HasPrefix(event, "input:block-1=") {
			after++
		}
	}
	fake.mu.Unlock()
	if after != before+1 {
		t.Fatalf("terminal input events = %d, want exactly one newline event", after)
	}
}
