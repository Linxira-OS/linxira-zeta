// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"
	"golang.org/x/net/websocket"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

type termRPCFake struct {
	mu         sync.Mutex
	events     []string
	fullConfig map[string]any
}

func (f *termRPCFake) setFullConfig(cfg map[string]any) {
	f.mu.Lock()
	f.fullConfig = cfg
	f.mu.Unlock()
}

func (f *termRPCFake) getFullConfig() map[string]any {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.fullConfig
}

func newTermRPCFake(t *testing.T) (*httptest.Server, *termRPCFake) {
	t.Helper()
	fake := &termRPCFake{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/wave/file":
			w.WriteHeader(http.StatusNoContent)
		case "/ws":
			websocket.Handler(func(ws *websocket.Conn) {
				defer ws.Close()
				for {
					var env struct {
						WSCommand string          `json:"wscommand"`
						Message   json.RawMessage `json:"message"`
					}
					if err := websocket.JSON.Receive(ws, &env); err != nil {
						return
					}
					var msg struct {
						Command string          `json:"command"`
						ReqID   string          `json:"reqid"`
						Data    json.RawMessage `json:"data"`
					}
					if err := json.Unmarshal(env.Message, &msg); err != nil {
						return
					}
					if msg.Command == "routeannounce" {
						continue
					}
					fake.record(msg.Command, msg.Data)
					if msg.ReqID == "" {
						continue
					}
					reply := map[string]any{"command": msg.Command, "resid": msg.ReqID, "source": "wavesrv"}
					if msg.Command == "getfullconfig" {
						if cfg := fake.getFullConfig(); cfg != nil {
							reply["data"] = cfg
						}
					}
					raw, err := json.Marshal(reply)
					if err != nil {
						return
					}
					if err := websocket.JSON.Send(ws, map[string]any{
						"eventtype": "rpc", "data": json.RawMessage(raw),
					}); err != nil {
						return
					}
				}
			}).ServeHTTP(w, r)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)
	return srv, fake
}

func (f *termRPCFake) record(command string, raw json.RawMessage) {
	var event string
	switch command {
	case "controllerinput":
		var payload struct {
			BlockID     string `json:"blockid"`
			InputData64 string `json:"inputdata64"`
			TermSize    *struct {
				Cols int `json:"cols"`
				Rows int `json:"rows"`
			} `json:"termsize"`
		}
		if json.Unmarshal(raw, &payload) != nil {
			return
		}
		if payload.InputData64 != "" {
			decoded, err := base64.StdEncoding.DecodeString(payload.InputData64)
			if err != nil {
				return
			}
			event = "input:" + payload.BlockID + "=" + string(decoded)
		}
		if payload.TermSize != nil {
			event = fmt.Sprintf("size:%s:%dx%d", payload.BlockID, payload.TermSize.Cols, payload.TermSize.Rows)
		}
	case "controllerresync":
		var payload struct {
			TabID   string `json:"tabid"`
			BlockID string `json:"blockid"`
			RTOpts  struct {
				TermSize struct {
					Cols int `json:"cols"`
					Rows int `json:"rows"`
				} `json:"termsize"`
			} `json:"rtopts"`
		}
		if json.Unmarshal(raw, &payload) != nil {
			return
		}
		event = fmt.Sprintf("resync:%s|%s|%dx%d",
			payload.TabID, payload.BlockID, payload.RTOpts.TermSize.Cols, payload.RTOpts.TermSize.Rows)
	}
	if event == "" {
		return
	}
	f.mu.Lock()
	f.events = append(f.events, event)
	f.mu.Unlock()
}

func (f *termRPCFake) has(want string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, event := range f.events {
		if event == want {
			return true
		}
	}
	return false
}

func (f *termRPCFake) hasSubstr(want string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, event := range f.events {
		if strings.Contains(event, want) {
			return true
		}
	}
	return false
}

func waitForTermRPC(t *testing.T, what string, pred func() bool) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if pred() {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", what)
}

func dialTermRPC(t *testing.T, srvURL string) *wavesrv.RPC {
	t.Helper()
	web, err := url.Parse(srvURL)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	rpc, err := wavesrv.NewClient(web, web, "key").Dial(ctx, "tab:tab-1")
	if err != nil {
		t.Fatalf("dial %s: %v", srvURL, err)
	}
	return rpc
}

const testTSPHello = "\x1b_tsp;q;{\"q\":\"hello\",\"v\":[1],\"app\":\"native-fixture\"}\x1b\\"

func TestTerminalRPCReconnectRoutesInputResyncAndTSP(t *testing.T) {
	srv1, fake1 := newTermRPCFake(t)
	srv2, fake2 := newTermRPCFake(t)
	rpc1 := dialTermRPC(t, srv1.URL)
	rpc2 := dialTermRPC(t, srv2.URL)

	web, _ := url.Parse(srv1.URL)
	app := NewApp(wavesrv.NewClient(web, web, "key"))
	defer app.Close()
	app.mu.Lock()
	app.rpc = rpc1
	app.mu.Unlock()

	snap := testSnapshot("term", map[string]any{"title": "Terminal", "view": "term"})
	block := snap.Blocks["block-1"]
	host, _, conn, err := app.newTerminalTransport(block, true)
	if err != nil {
		t.Fatalf("newTerminalTransport: %v", err)
	}
	defer conn.Close()
	app.maybeResyncTerminal(block.OID, snap.TabID)
	waitForTermRPC(t, "initial resync", func() bool {
		return fake1.has("resync:tab-1|block-1|80x24")
	})
	if _, err := conn.Write([]byte("before")); err != nil {
		t.Fatalf("write before reconnect: %v", err)
	}
	waitForTermRPC(t, "input on first RPC", func() bool {
		return fake1.has("input:block-1=before")
	})
	app.rememberTermSize(block.OID, 132, 43)

	// Simulate a wavesrv reconnect: the old RPC closes and the app attaches a
	// fresh connection. The existing terminal must not keep using rpc1.
	_ = rpc1.Close()
	app.mu.Lock()
	app.rpc = rpc2
	app.mu.Unlock()
	app.maybeResyncTerminal(block.OID, snap.TabID)
	waitForTermRPC(t, "resync on reconnect", func() bool {
		return fake2.has("resync:tab-1|block-1|132x43")
	})
	if _, err := conn.Write([]byte("after")); err != nil {
		t.Fatalf("write after reconnect: %v", err)
	}
	waitForTermRPC(t, "input on second RPC", func() bool {
		return fake2.has("input:block-1=after")
	})
	if fake1.has("input:block-1=after") {
		t.Fatal("stale RPC received input after reconnect")
	}
	if err := conn.Resize(120, 40); err != nil {
		t.Fatalf("resize after reconnect: %v", err)
	}
	waitForTermRPC(t, "resize on second RPC", func() bool {
		return fake2.has("size:block-1:120x40")
	})

	host.Accept([]byte(testTSPHello))
	waitForTermRPC(t, "TSP hello reply on second RPC", func() bool {
		return fake2.hasSubstr(`"r":"hello"`)
	})
	if fake1.hasSubstr(`"r":"hello"`) {
		t.Fatal("stale RPC received TSP reply after reconnect")
	}
}

func TestEnsureTerminalTSPReplyUsesLateRPC(t *testing.T) {
	t.Setenv("MYGO_GHOSTTY_VT", filepath.Join(t.TempDir(), "missing-ghostty-vt.dll"))
	srv, fake := newTermRPCFake(t)
	web, _ := url.Parse(srv.URL)
	app := NewApp(wavesrv.NewClient(web, web, "key"))
	defer app.Close()
	snap := testSnapshot("term", map[string]any{"title": "Terminal", "view": "term"})
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	ui.NewTester(app.View, 900, 600)
	host := app.tspHosts["block-1"]
	if host == nil {
		t.Fatal("terminal TSP host was not created")
	}
	rpc := dialTermRPC(t, srv.URL)
	defer rpc.Close()
	app.mu.Lock()
	app.rpc = rpc
	app.mu.Unlock()
	host.Accept([]byte(testTSPHello))
	waitForTermRPC(t, "TSP reply after late RPC", func() bool {
		return fake.hasSubstr(`"r":"hello"`)
	})
}

func TestTerminalCreatedBeforeRPCConnectsUsesCurrentRPC(t *testing.T) {
	srv, fake := newTermRPCFake(t)
	web, _ := url.Parse(srv.URL)
	app := NewApp(wavesrv.NewClient(web, web, "key"))
	defer app.Close()

	snap := testSnapshot("term", map[string]any{"title": "Terminal", "view": "term"})
	block := snap.Blocks["block-1"]
	host, _, conn, err := app.newTerminalTransport(block, true)
	if err != nil {
		t.Fatalf("newTerminalTransport: %v", err)
	}
	defer conn.Close()
	// Typing before wavesrv connects is buffered rather than failing: MyGo's
	// input queue would otherwise close permanently on this first error.
	if _, err := conn.Write([]byte("too-early")); err != nil {
		t.Fatalf("early input was surfaced instead of buffered: %v", err)
	}
	app.maybeResyncTerminal(block.OID, snap.TabID)
	if fake.has("resync:tab-1|block-1|80x24") {
		t.Fatal("resync ran without a wavesrv connection")
	}

	rpc := dialTermRPC(t, srv.URL)
	defer rpc.Close()
	app.mu.Lock()
	app.rpc = rpc
	app.mu.Unlock()

	if _, err := conn.Write([]byte("late")); err != nil {
		t.Fatalf("write after RPC connected: %v", err)
	}
	waitForTermRPC(t, "buffered and late input", func() bool {
		return fake.has("input:block-1=too-earlylate")
	})
	if err := conn.Resize(90, 30); err != nil {
		t.Fatalf("resize after RPC connected: %v", err)
	}
	waitForTermRPC(t, "late resize", func() bool {
		return fake.has("size:block-1:90x30")
	})
	host.Accept([]byte(testTSPHello))
	waitForTermRPC(t, "late TSP reply", func() bool {
		return fake.hasSubstr(`"r":"hello"`)
	})
	app.maybeResyncTerminal(block.OID, snap.TabID)
	waitForTermRPC(t, "late resync", func() bool {
		return fake.has("resync:tab-1|block-1|80x24")
	})
}
