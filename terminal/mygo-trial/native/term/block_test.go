// SPDX-License-Identifier: Apache-2.0

package term

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"
)

func TestBlockPassesScrollbackImageLimitAndOnExit(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
	}))
	defer server.Close()

	conn, err := NewConn(ConnConfig{
		HTTPClient:    server.Client(),
		FileURL:       server.URL + "/wave/file?name=term&zoneid=block-1",
		BlockID:       "block-1",
		PollDelay:     time.Millisecond,
		RetryDelay:    time.Millisecond,
		MaxRetryDelay: 2 * time.Millisecond,
	})
	if err != nil {
		t.Fatal(err)
	}
	exited := make(chan int, 1)
	block, err := NewBlock(BlockOptions{
		Conn:                conn,
		Scrollback:          4321,
		DisableInlineImages: true,
		NoExitMessage:       true,
		OnExit:              func(code int) { exited <- code },
	})
	if err != nil {
		_ = conn.Close()
		lower := strings.ToLower(err.Error())
		if strings.Contains(lower, "ghostty") || strings.Contains(lower, "natives") || strings.Contains(lower, "not supported") {
			t.Skipf("native VT library unavailable: %v", err)
		}
		t.Fatal(err)
	}
	defer block.Close()
	options := block.Options()
	if options.Scrollback != 4321 {
		t.Errorf("Scrollback = %d, want 4321", options.Scrollback)
	}
	if !options.DisableInlineImages {
		t.Error("DisableInlineImages not kept in block options")
	}
	select {
	case code := <-exited:
		if code != 0 {
			t.Errorf("exit code = %d, want 0 for a Conn disconnect", code)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("OnExit was not called when the Conn failed")
	}
}

func TestBlockCapabilitiesAreHonestAboutPinnedMyGoAPI(t *testing.T) {
	var nilBlock *Block
	if caps := nilBlock.Capabilities(); caps.ClipboardMenu || caps.Paste || caps.Clear || caps.CopyOnSelect {
		t.Fatalf("nil block capabilities = %+v, want all false", caps)
	}
	block := &Block{}
	caps := block.Capabilities()
	if !caps.ClipboardMenu || !caps.Paste || !caps.Clear || !caps.CopyOnSelect {
		t.Fatalf("supported capabilities = %+v, want clipboard menu/paste/clear/copy-on-select", caps)
	}
	if caps.SelectionText || caps.CopySelection {
		t.Fatalf("selection capabilities = %+v, want false: pinned MyGo exports no selection accessor", caps)
	}
	if caps.TrimTrailingWhitespace {
		t.Fatalf("TrimTrailingWhitespace = true, want false: plugin copy has no transform hook")
	}
	if text, ok := block.Selection(); ok || text != "" {
		t.Fatalf("Selection = %q, %v; want empty/false", text, ok)
	}
	if block.HasSelection() {
		t.Fatal("HasSelection = true, want false without MyGo selection API")
	}
	if block.CopySelection() {
		t.Fatal("CopySelection = true, want false without MyGo copy API")
	}
	// Unsupported operations must stay safe to call with no terminal or view.
	block.Paste("ignored")
	block.Send([]byte("ignored"))
	block.SetCopyOnSelect(true)
	if block.Clear() {
		t.Fatal("Clear on a block without a terminal returned true")
	}
}

func TestBlockPasteSendClearAndOptionsWithVT(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	defer server.Close()

	rpc := &fakeRPC{}
	conn, err := NewConn(ConnConfig{
		HTTPClient:    server.Client(),
		FileURL:       server.URL + "/wave/file?name=term&zoneid=block-1",
		BlockID:       "block-1",
		RPC:           rpc,
		PollDelay:     time.Millisecond,
		RetryDelay:    time.Millisecond,
		MaxRetryDelay: 2 * time.Millisecond,
	})
	if err != nil {
		t.Fatal(err)
	}
	keybinds := []Keybind{{Mods: ui.Ctrl | ui.Shift, Key: ui.KeyC, Action: ActionCopy}}
	block, err := NewBlock(BlockOptions{
		Conn:          conn,
		CopyOnSelect:  true,
		Keybinds:      keybinds,
		NoExitMessage: true,
		OnKey: func(mods ui.Modifiers, key ui.Key) bool {
			return mods == ui.Shift && key == ui.KeyEnter
		},
	})
	if err != nil {
		_ = conn.Close()
		lower := strings.ToLower(err.Error())
		if strings.Contains(lower, "ghostty") || strings.Contains(lower, "natives") || strings.Contains(lower, "not supported") {
			t.Skipf("native VT library unavailable: %v", err)
		}
		t.Fatal(err)
	}
	defer block.Close()
	if opts := block.Options(); !opts.CopyOnSelect || len(opts.Keybinds) != 1 || opts.OnKey == nil {
		t.Fatalf("block options lost user interaction settings: %+v", opts)
	}
	if !block.Capabilities().Paste || !block.Capabilities().Clear {
		t.Fatalf("unexpected capabilities: %+v", block.Capabilities())
	}
	waitInput := func(want string) {
		t.Helper()
		deadline := time.Now().Add(2 * time.Second)
		for time.Now().Before(deadline) {
			rpc.mu.Lock()
			got := string(rpc.inputs)
			rpc.mu.Unlock()
			if strings.Contains(got, want) {
				return
			}
			time.Sleep(5 * time.Millisecond)
		}
		rpc.mu.Lock()
		got := string(rpc.inputs)
		rpc.mu.Unlock()
		t.Fatalf("terminal input %q never contained %q", got, want)
	}

	block.Paste("hello")
	waitInput("hello")
	block.Send([]byte("\n"))
	waitInput("\n")
	if !block.Clear() {
		t.Fatal("Clear on a main-screen terminal returned false")
	}
	block.SetCopyOnSelect(false)
}
